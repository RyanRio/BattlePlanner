// Spec writer: turns unsupported passive families into mechanic specs with `claude -p` sessions
// (your Claude plan's usage limits; no API key). Pure helpers live here; the CLI loop is
// scripts/run-spec-writer.ts. See docs/MECHANIC-SPEC.md and docs/MECHANICS_AGENT.md.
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
- Ignore (category healing / move-gauge / status) pure healing, standalone move-gauge and standalone status clauses
  (user policy). Clauses that touch damage, stats, rebuffs, fields, countdown or Next effects stay in scope.
  Inflicting flinching/confusion/trapping on opponents is NOT a status clause: mark it needs. Move Break on opponents
  raises our damage (apply-opponent-break), never incoming-damage.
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
- \`user-answer\` amounts cite the user answer in their ref.
- Field ids use the game's names: "<Type> Zone" (e.g. "Dragon Zone"), "<Name> Terrain" (e.g. "Electric Terrain"),
  circle names as written in the text. Weather conditions use sun / rain / sandstorm / hail.
- Modifier conditions: \`{kind:"weather", weather:"any"}\`, \`{kind:"terrain", terrain:"any"}\` and \`{kind:"zone", zone:"any"}\`
  mean "any is active"; terrain/zone otherwise take a type name ("Electric", "Bug"). \`while\` is all-of; use
  \`{kind:"any-of", conditions:[...]}\` for "A, B, or C". Flinching/confused/trapped targets use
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
    return {
      family: f.id,
      pattern: f.pattern,
      passives: f.passives.map((p) => ({ id: p.id, name: p.name, text: p.description,
        pomatools: pomatools[String(p.id)] ?? null })),
      pairs: f.pairs.slice(0, 6).map((p) => p.name),
      ...(moves.length ? { namedMoves: moves } : {}),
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
