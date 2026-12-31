// Spec writer: turns unsupported passive families into mechanic specs with `claude -p` sessions
// (your Claude plan's usage limits; no API key). Pure helpers live here; the CLI loop is
// scripts/run-spec-writer.ts. See docs/MECHANIC-SPEC.md.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MECHANIC_SPEC_SCHEMA, validateMechanicSpec, type MechanicSpec } from '../domain/mechanic-spec.js';
import type { StructuredPair } from '../domain/structured-pair.js';
import type { MechanicFamily } from './mechanics-queue.js';
import { userMechanicEvidence } from './user-mechanic-evidence.js';

/** Loose shape for --json-schema; the real gate is validateMechanicSpec. */
export const SPEC_BATCH_JSON_SCHEMA = {
  type: 'object',
  properties: {
    specs: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          schema: { const: MECHANIC_SPEC_SCHEMA }, family: { type: 'string' },
          passives: { type: 'array', items: { type: 'object' } },
          clauses: { type: 'array', items: { type: 'object' } },
          questions: { type: 'array', items: { type: 'object' } },
        },
        required: ['schema', 'family', 'passives', 'clauses', 'questions'],
      },
    },
  },
  required: ['specs'],
} as const;

/** Why a family is not sent to the spec writer (null = eligible). */
export function specIneligibility(family: MechanicFamily): string | null {
  // Parents resolve through their children (resolvePassiveMechanics), so spec the children instead.
  if (family.passives.some((p) => p.childIds.length)) return 'parent passive; its child passives get their own specs';
  return null;
}

/** Up to `limit` example specs, one per distinct shape (rule kinds, events, modifiers, ignores) first. */
export function pickExamples(specTexts: string[], limit = 8): string[] {
  const shape = (text: string) => {
    const spec = JSON.parse(text) as MechanicSpec;
    return spec.clauses.map((c) => c.rule ? `${c.rule.kind}:${c.rule.kind === 'trigger' ? c.rule.on.kind : c.rule.modifier.kind}`
      : c.ignored ? `ignored:${c.ignored.category}` : 'gap').sort().join('+');
  };
  const seen = new Set<string>();
  const distinct = specTexts.filter((t) => { const k = shape(t); if (seen.has(k)) return false; seen.add(k); return true; });
  return [...distinct, ...specTexts.filter((t) => !distinct.includes(t))].slice(0, limit);
}

const section = (title: string, body: string) => `\n## ${title}\n\n${body.trim()}\n`;

/** The shared, stable context: identical across sessions so it stays cached. */
export async function buildSpecContext(root: string): Promise<string> {
  const specSource = await readFile(join(root, 'src/domain/mechanic-spec.ts'), 'utf8');
  const mechanicsSource = await readFile(join(root, 'src/domain/mechanics.ts'), 'utf8');
  // Shared engine types the spec vocabulary refers to (DamageScope, MechanicCondition).
  const engineTypes = mechanicsSource.slice(mechanicsSource.indexOf('export type DamageScope'), mechanicsSource.indexOf('export type TypedMechanic'));
  const vocabulary = `${engineTypes.trim()}\n\n${specSource.slice(specSource.indexOf('export type AmountSource'), specSource.indexOf('const TYPE_NAMES'))}`;
  const design = await readFile(join(root, 'docs/MECHANIC-SPEC.md'), 'utf8');
  const answerDir = join(root, '.mechanics-agent/answers');
  const answers = await readdir(answerDir).catch(() => [] as string[]);
  const answerText = (await Promise.all(answers.filter((f) => f.endsWith('.txt')).sort()
    .map(async (f) => `### answers/${f}\n${(await readFile(join(answerDir, f), 'utf8')).trim()}`))).join('\n\n');
  const specDir = join(root, 'data/mechanics/specs');
  const specFiles = (await readdir(specDir).catch(() => [] as string[])).filter((f) => f.endsWith('.json')).sort();
  const exampleText = pickExamples(await Promise.all(specFiles.map(async (f) => (await readFile(join(specDir, f), 'utf8')).trim()))).join('\n\n');
  return [
    `You write mechanic specs for BattlePlanner, a Pokémon Masters EX damage calculator.
A spec describes one passive-skill family as data that a fixed interpreter executes.
Correctness beats coverage: an honest gap is always better than a plausible guess.`,
    section('Rules', `
- Map each clause of the passive text to a rule, an allowed ignore, "needs" (a missing building block) or "unsupported".
  Never stretch a building block to approximate a clause it does not express exactly.
- Clause quotes must be exact substrings of every passive in the family (numbers may differ: "one rank" and "two ranks"
  match the same quote) and together cover the whole text except parenthetical reminders.
- Numbers: use \`fromText\` when the text states them, \`perPassive\` with source "pomatools" and a ref
  ("passive-models.json#<id> <field> <value>") when a PoMaTools model gives them, and \`perRank\` (source "rank-rule")
  only when no PoMaTools model exists and the rank × 10% convention plausibly applies. PoMaTools wins over the
  convention automatically. If none applies, ask a question.
- Damage boosts are fractions: +30% is 0.3. Rebuff/stat "ranks" in effects are positive amounts (lower-* lowers by them).
- "The first time … each battle" is \`limit: { perBattle: 1 }\` on the trigger and must be covered by the same clause's quote.
  "The first time … against that target … each battle" adds \`perTarget: true\`: once per opponent (user rule).
- Ignore (category healing / move-gauge / status) pure healing, standalone move-gauge and status clauses about our own
  side (user policy). Clauses that touch damage, stats, rebuffs, fields, countdown or Next effects stay in scope.
  Inflicting a status condition (poisoned, burned, asleep …) on opponents is also inflict-opponent-condition (user rule:
  statuses applied to opponents are modelled; only poison damage over time is ignored). Status clauses that only concern
  our side (immunities, cures) stay ignored as status.
  Inflicting flinching/confusion/trapping/restraint on opponents is NOT a status clause: use inflict-opponent-condition
  (it stays until the user clears it; never model when it ends). "Restrained" is its own condition, never trapped.
  Move Break on opponents raises our damage
  (apply-opponent-break), never incoming-damage. "Free Move Next" (next move costs no gauge) is ignored as move-gauge.
  Clauses that stop our own stats from being lowered are ignored as incoming-damage; clauses that change opponents'
  stats are always modelled ("lowers the Attack of an opponent that attacked the user … when the user is hit by an
  attack move" is hit-by-opponent-attack with lower-opponent-stat attack-targets).
  Also ignore (category incoming-damage) clauses that only protect our side: damage reduction, critical-hit
  immunity, protection from weather damage (user policy).
- Weather fields are applied and extended with ids sun / rain / sandstorm / hail. Damage fields are "<Type> Damage Field"
  in field-applied events; the opponent-damage-field condition takes the type ("Rock").
- Team modifiers (holder all-allies) are evaluated for each attacking ally: conditions on that ally's own stats use
  attacker-stat-rank; user conditions are rejected there.
- "namedMoves" in a request lists the move ids for move names the passive text quotes (including trainer moves such
  as Booster Energy); use them for moveId.
- "An ally" includes the user itself (any-ally). "Powers up the user's moves and sync move during X" with no amount
  is +50% (user rule). A clause "This effect can activate only once per battle" restates the limit of the clause
  before it: quote it together with that clause.
- "Restores one MP of the user's buddy move" is restore-mp buddy; "Restores one MP of the user's <move> the first
  time it uses that move" is restore-mp used-move on move-used with that moveId. "Restores one MP for the user" is
  restore-mp all-moves (every move of its Pokémon); "… for the user's Trainer" is restore-mp trainer-moves (user rule).
- "Has a chance (N%) of …" is the trigger's \`chance\` (percent, fromText); the simulator user picks whether it happened.
  A chance on a "first time … each battle" trigger is not supported: mark it needs.
- "One of the following stats … at random" is choose-one with one option per listed stat; "Grants the following effect
  N times" is its \`times\`. sameForAllTargets is true only when the text says the same one applies to all ("The same
  stat is lowered for all targets"). "Raises the chance of …" (changing proc chances) is needs.
- "When an ally activates a weather, terrain, or zone effect" is field-applied by any-ally with field
  ["weather","terrain","zone"] and id "any". "Applies <Type> Damage Field to the opponents' field of play" is apply-field
  damage-field with id "<Type> Damage Field". A damage-field or other field extension with no stated seconds uses
  rank × 10 seconds (user rule).
- "(except its buddy move)" is excludeBuddyMove; "while the remaining MP for its buddy move is zero" is buddy-move-mp-zero;
  "while it is asleep" is user-status; "while its team does not have a sync buff" is team-sync-buff max 0.
- "The first time its <Physical/Special> Moves ↑ Next effect is rank N or higher each battle" is next-rank-reached with
  limit perBattle 1. "X or Y—or both" is choose-one whose third option is all-of [X, Y].
- "A move that has the quick move effect tag" is move-used effectTag quick-move; "Restores one MP for the user's moves
  that have the Quick Move effect tag" is restore-mp quick-moves. Other effect tags cannot be read yet: mark them needs.
- "The first time it is in a pinch each battle" is hp-at-or-below 25 with limit perBattle 1 (pinch = HP at or below
  25%, per Bulbapedia's Super Desperate / Survivor Mentality pages).
- "Raises the chance of lowering stat values / inflicting the flinching, confused, or trapped condition" is a self
  proc-chance-boost (stat-lowering / interference) with multiplier 1 + rank (perRank 1 plus 1: use perPassive values,
  source user-answer); The Bridge Between Pokémon and Humans is certain (user rule). "The power of the user's <move> is tripled" is
  damage-boost with moveIds (+200%, as PoMaTools models it); "lowered by N times the stat ranks" is move-stat-drop-multiplier.
- "Ignores the target's passive skills that would reduce the damage of attacks / … protect the target against a
  critical hit / Ignores the target's Enduring effect" and "(The user's) moves never miss" are one self modifier
  bypass-target-protection listing what is ignored (user rule: never ignore these clauses).
- "Only one Pokémon on the opponent's field" is the trigger condition opponents-on-field count 1. "For each hit" of a
  Multistrike move is move-used perHit (the first clause, "when the user's attack move … hits", is the same trigger; it also counts each opponent hit, user rule).
- "When its HP drops to half or below" is the event hp-at-or-below 50.
- "Restores one MP of the user's move the first time the remaining MP for that move is zero each battle" is
  move-mp-depleted without moveId, restore-mp used-move, limit perBattle 1 perMove. "Restores one MP of the user's
  <move>" for a named move is restore-mp move-id with that moveId.
- "The first time the remaining MP for the user's <move> is zero each battle" is move-mp-depleted (moveId) with limit 1.
  "A move, sync move, or max move used by the user's Pokémon" is move-used with includeSyncAndMax. "Depending on how many
  opponents were hit after using the user's sync move" is one sync-used trigger per count with opponents-hit. "Returns
  the user's lowered stats to normal" is reset-lowered-stats. "Applies the No Stat Increases effect to the opponents'
  field of play" is apply-opponent-field-effect. "Only one of these effects can activate once per battle" is limit
  perBattle 1 with the same group on each clause. "An opponent with the No Evasion effect applied" is target-condition
  "no evasion". "The power of the user's sync move is doubled the first time its sync move is used each battle" is a
  sync damage-boost of 1.0 (PoMaTools) while first-sync-use.
- Damage from poison over time is not modelled (user rule): "Increases the amount of damage an opponent takes from being
  poisoned" is ignored as status.
- "Reduces the MP for the user's <move> by one and grants all of the following effects when …" is one trigger with the
  condition move-mp-left (that moveId) and the effects reduce-mp plus the granted effects, no limit (user rule: fires
  every time while MP is left).
- Targeting changes ("… the target becomes all opposing/allied sync pairs", "… power … not lowered even if there are
  multiple targets") are one self modifier target-expansion; quote all their sentences together.
- "The user's <Type>-type attack move" is move-used moveType. "Removes all weather conditions and terrains" is
  remove-fields.
- "Removes all of the user's <stat> increases, and increases its <X> Next effect by the same amount" is
  convert-stat-raises-to-next. "When it takes on a shadow presence" is move-used effectTag shadow-presence (Shadow Force).
  Redirecting enemy attacks onto the user (Take Next "All" Move) only protects allies: ignore as incoming-damage.
- "When a move used by the user's Pokémon lowers an opponent's stat, lowers the same stat for all opposing sync pairs
  instead" is spread-move-effects stat-drops (moves all); "When the user's status move … inflicted a status condition on an
  opponent, inflicts the same status condition on all opposing sync pairs" is spread-move-effects status-conditions
  (moves status).
- Stellar is a Tera type ("Sync Terastallizes into Stellar type": sync-terastallize Stellar) with its own rebuff
  ("Lowers the target's Stellar Type Rebuff": lower-opponent-rebuff Stellar).
- "The user Sync Terastallizes into <Type> type" is sync-terastallize (it also moves the pair into its listed
  "Tera Type: <Type>" form). "Become <form> until the end of battle" / "The user changes to <form>" is change-form with the
  exact form name from pairForms. "Grants … when the user Sync Terastallizes" / "after it Mega Evolves" is the event
  form-changed (to tera / mega). "Replaces some of the user's passive skills and sync move … just before using its
  <Type>-type moves" is the self modifier swap-form-before-move-type. Mega Evolution itself needs no spec (the engine
  switches to the Mega form on the first sync). "Normal-type moves become <Type>-type moves" is a
  self modifier move-type-change from "Normal". A random stat for several pairs at once is the same stat for all
  (sameForAllTargets true, user rule). "A move targeting that opponent" means the user's moves (by self).
- \`user-answer\` amounts cite the user answer in their ref.
- Field ids use the game's names: "<Type> Zone" (e.g. "Dragon Zone"), "<Name> Terrain" (e.g. "Electric Terrain"),
  circle names as written in the text. Weather conditions use sun / rain / sandstorm / hail.
- Modifier conditions: \`{kind:"weather", weather:"any"}\`, \`{kind:"terrain", terrain:"any"}\` and \`{kind:"zone", zone:"any"}\`
  mean "any is active"; terrain/zone otherwise take a type name ("Electric", "Bug"). \`while\` is all-of; use
  \`{kind:"any-of", conditions:[...]}\` for "A, B, or C". Flinching/confused/trapped/restrained targets use
  \`{kind:"target-condition-any", conditions:[...]}\`.
- If a game rule is uncertain (stacking, which target, timing), add a short concrete question naming the passive;
  a spec with questions is saved for the user and not used.
- Output: one spec per requested family, family id exactly as given. Copy passive id, name and text verbatim.`),
    section('Spec vocabulary (TypeScript; the validator rejects anything else)', vocabulary),
    section('Design notes', design.slice(design.indexOf('## Shape'))),
    section('User-confirmed game rules (outrank inference)', userMechanicEvidence),
    answerText ? section('User answers to earlier questions (outrank inference)', answerText) : '',
    exampleText ? section('Accepted example specs', exampleText) : '',
  ].join('\n');
}

/** Moves of the family's pairs whose names the passive text mentions, e.g. “Rainbow Jewel Tera Starstorm”, Booster Energy. */
function quotedMoves(family: MechanicFamily, pairs: readonly StructuredPair[]): Array<{ pair: string; moveId: number; name: string }> {
  const texts = family.passives.map((p) => p.description.toLowerCase());
  const ids = new Set(family.pairs.map((p) => p.id));
  const isLetter = (ch: string | undefined) => !!ch && /[a-z]/.test(ch);
  const named = (name: string) => texts.some((t) => {
    const needle = name.toLowerCase();
    for (let at = t.indexOf(needle); at >= 0; at = t.indexOf(needle, at + 1))
      if (!isLetter(t[at - 1]) && !isLetter(t[at + needle.length])) return true;
    return false;
  });
  const found = pairs.filter((p) => ids.has(p.id)).flatMap((p) => [...p.moves, ...(p.syncMove ? [p.syncMove] : [])]
    .filter((m) => m.name.length > 3 && named(m.name)).map((m) => ({ pair: p.displayName, moveId: m.id, name: m.name })));
  // "Energy" inside "Booster Energy" is not a separate mention.
  return found.filter((m) => !found.some((o) => o.name.length > m.name.length && o.name.toLowerCase().includes(m.name.toLowerCase())));
}

/** Per-session request: the families, their PoMaTools models and any moves their text names. */
export function familyRequest(families: MechanicFamily[], pomatools: Record<string, unknown>, pairs: readonly StructuredPair[] = []): string {
  const items = families.map((f) => {
    const moves = quotedMoves(f, pairs);
    const ids = new Set(f.pairs.map((p) => p.id));
    const forms = pairs.filter((p) => ids.has(p.id) && p.forms?.length)
      .map((p) => ({ pair: p.displayName, baseForm: p.baseForm, forms: p.forms!.map((form) => `${form.name} (${form.kind})`) }));
    return {
      family: f.id,
      pattern: f.pattern,
      passives: f.passives.map((p) => ({ id: p.id, name: p.name, text: p.description,
        pomatools: pomatools[String(p.id)] ?? null })),
      pairs: f.pairs.slice(0, 6).map((p) => p.name),
      ...(moves.length ? { namedMoves: moves } : {}),
      ...(forms.length ? { pairForms: forms } : {}),
    };
  });
  return `Write one mechanic spec for each family below. Return {"specs": [...]}.\n\n${JSON.stringify(items, null, 1)}`;
}

export type SpecOutcome =
  | { status: 'accepted'; spec: MechanicSpec }
  | { status: 'pending'; spec: MechanicSpec; reason: string }
  | { status: 'invalid'; spec: unknown; errors: string[] }
  | { status: 'missing' };

/** Check what the model returned for one family. Passive identity comes from our data, not the model. */
export function reviewSpec(returned: unknown, family: MechanicFamily, provenance: MechanicSpec['provenance']): SpecOutcome {
  if (!returned || typeof returned !== 'object') return { status: 'missing' };
  const spec = { ...(returned as Record<string, unknown>), schema: MECHANIC_SPEC_SCHEMA, family: family.id,
    passives: family.passives.map((p) => ({ id: p.id, name: p.name, text: p.description })), provenance } as MechanicSpec;
  delete (spec as unknown as Record<string, unknown>).example;
  const result = validateMechanicSpec(spec);
  if (!result.ok) return { status: 'invalid', spec, errors: result.errors };
  if (!result.supported) {
    const reasons = [
      ...spec.questions.map((q) => `question: ${q.question}`),
      ...spec.clauses.flatMap((c) => c.needs ? [`needs ${c.needs.block}: ${c.needs.why}`] : c.unsupported ? [`unsupported: ${c.unsupported}`] : []),
    ];
    return { status: 'pending', spec, reason: reasons.join(' | ') };
  }
  return { status: 'accepted', spec };
}

export function repairRequest(invalid: Array<{ family: string; errors: string[] }>): string {
  return `These specs failed validation. Return corrected specs for exactly these families as {"specs": [...]}. `
    + `If a clause cannot be expressed exactly, mark it "needs" or "unsupported" instead of forcing it.\n\n`
    + invalid.map((i) => `${i.family}:\n${i.errors.map((e) => `- ${e}`).join('\n')}`).join('\n\n');
}
