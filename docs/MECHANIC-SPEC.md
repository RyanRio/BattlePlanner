# Mechanic specs

A **mechanic spec** describes one passive family as data: what triggers it, under which
conditions, who it affects, what it does and how often. The engine interprets specs with a fixed
set of building blocks, so a new family that only combines existing blocks needs no code. Only a
family that needs a new block (a new event, condition, effect or modifier) goes to a coding agent.

Code: `src/domain/mechanic-spec.ts` (types, validator, compiler), `runSpecTriggers` in
`src/engine/battle-state.ts`, spec modifiers in `src/engine/scenario.ts`, the writer in
`src/development/spec-writer.ts` + `scripts/run-spec-writer.ts`. Specs: `data/mechanics/specs/`.

This replaces the one-kind-per-family `TypedMechanic` union (~60 kinds such as
`first-move-next; next: 'special'; ranks: 1`) for new work. Existing kinds keep working and are
converted gradually (see Migration).

## Shape

```ts
interface MechanicSpec {
  schema: 'battleplanner.mechanic-spec.v1';
  family: string;                                   // queue family id
  passives: Array<{ id: number; name: string; text: string }>;   // source text, verbatim
  clauses: Clause[];                                // must cover the whole text (see Validation)
  questions: Question[];                            // any open question keeps the family unsupported
  provenance: { author: 'claude' | 'user' | 'migration'; model?: string; session?: string; createdAt: string };
}

interface Clause {                                  // exactly one of rule / ignored / unsupported / needs
  quote: string;                                    // substring of every passive's text (numbers may differ)
  rule?: Rule;
  ignored?: { category: 'healing' | 'move-gauge' | 'status' | 'incoming-damage'; reason: string };   // simulation policy
  unsupported?: string;                             // honest gap; blocks exact-result claims
  needs?: { block: string; why: string };           // a building block the engine lacks
}

type Rule =
  // Always on while the conditions hold (read when damage is computed).
  | { kind: 'modifier'; holder: Holder; while: Condition[]; modifier: Modifier }
  // Fires on a battle event (changes battle state).
  | { kind: 'trigger'; on: BattleEvent; when: TriggerCondition[]; limit?: { perBattle: number }; effects: Effect[] };
```

A clause with `ignored` covers text the simulation deliberately skips; `unsupported` and `needs` keep the
whole family out of the catalog until resolved.

### Building blocks (v1)

The authoritative list is the TypeScript in `src/domain/mechanic-spec.ts`; the validator rejects anything else.

- **Modifier holder**: `self`, `all-allies`. **Effect targets**: `self`, `all-allies`, `acting-ally` (the ally whose
  action fired the trigger), `targeted-ally` (the ally a `targets: ally` move aimed at); opponent effects: `attack-targets` (opponents the action hit) or `all-opponents`
  (every opponent supplied with the action, hit or not).
- **BattleEvent**: `entry`; `move-used` (`by` self / other-ally / any-ally, optional `category`
  physical/special/attack/status, `moveId`, `buddyMove` or `excludeBuddyMove`, `targets` ally/opponent,
  `requiresSuccess`); `sync-used`; `next-rank-reached` (the owner's Physical/Special/Sync Next is at a rank or higher,
  checked after every action and on entry; needs a per-battle limit); `hp-at-or-below` (the owner's recorded HP crosses
  down to a percent; HP changes are explicit events, `applyHpChange`; "in a pinch" is 25%); `move-used` `moveType` (the move's own type), `effectTag` quick-move (data tag bit 2); `perHit` fires
  once per hit: per hit of a Multistrike move (tag Continues; a "two to five" range is the user's pick, otherwise its minimum), and per
  opponent hit when the effect is for the user's side ("when its attack move hits", user-confirmed);
  `max-used`; `form-changed` (the owner just changed form, optional `to` kind: its new form's passives react);
  `move-mp-depleted` (moveId: the owner's move just used its last MP); `trainer-move-used` (optional `moveId`, e.g. Booster Energy); `hit-by-opponent-attack` (`by`: an
  opponent's damaging move, sync or max move hit that ally; opponent effects then reach the attacker via `attack-targets`);
  `field-applied` (`by`, field kind weather/terrain/zone/circle/damage-field or a list of kinds with id `any`, id or `any`): fires for every field
  application in order, including fields set by other spec triggers (Paldea Circle → Ice Zone).
  `limit: { perBattle: n }` is "the first time … each battle"; clauses whose limits share a `group` share one count.
  `move-used` `includeSyncAndMax` also counts sync and max moves. `chance` (percent) is "Has a chance (N%) of …": the
  effects apply only when the user picks the proc in the simulator (no limit allowed with it yet).
- **Trigger conditions**: `field-active` (weather/terrain/zone/circle, specific id or `any`), `opponent-damage-field`
  (type), `user-status` (the owner has one of the statuses), `user-hp-full` (entry only; a pair
  whose HP isn't recorded is at full HP), `buddy-move-mp-zero` (the owner's buddy move was used down
  to 0 MP), `team-sync-buff` (min/max sync buff ranks), `opponents-on-field` (count; the battle's target count), `opponents-hit` (sync-used only: 1, or every opponent on
  the field when the sync hits all — OpponentAll, EX strike, target-expansion), `move-mp-left` (moveId; unused moves are at their maximum,
  recorded up front with `recordMoveMaximums`), `target-condition` (move-used only: a hit target has one of the listed statuses / interference conditions; those the move itself just left count too;
  `attack-targets` effects then reach only those targets).
- **Modifier conditions**: the engine's `MechanicCondition` set (weather, terrain, zone, circle active, HP below full,
  HP in a pinch (at or below 25%), none of the target's stats raised,
  critical hit, super-effective, target status / interference, target rebuff lowered, user stat rank, team theme
  count; weather/terrain/zone also accept `any`) plus `target-stat-lowered` for any target stat and `any-of`
  (at least one of its conditions holds), `attacker-stat-rank` (the attacking ally's own stat), `allied-circle` (a specific
  circle such as "Johto Circle (Defensive)") and `opponent-damage-field` (type). All conditions in `while` must hold.
  Damage is evaluated for the attacking ally, so `all-allies` modifiers may not use user conditions (`stat-rank`,
  `user-hp-below-full`, `user-hp-in-pinch`): the validator asks for `attacker-stat-rank` instead.
- **Effects**: `raise-stat`, `grant-next`, `grant-super-effective-next`, `reduce-sync-countdown`,
  `raise-type-rebuff`, `apply-field` (duration extensions apply; `damage-field` puts "<Type> Damage Field" on the
  opponents' side), `double-next` (each pair's current ranks × 2, at most 10), `raise-sync-buff` (no cap, like the engine's own sync buffs), `reduce-mp` (moveId, amount), `change-form` (exact form name), `remove-fields` (weather / terrain / zone), `reset-lowered-stats`, `apply-opponent-field-effect` (No Stat Increases, recorded on
  the opponents' side until cleared), `sync-terastallize` (×1.5 to the owner's ordinary moves of
  that type for the rest of the battle; user-confirmed), `lower-opponent-rebuff` (fixed type or
  `target-weakness`), `lower-opponent-stat`, `apply-opponent-break` (Physical/Special Move Break: ×1.5 for the
  opponent's next two moves), `inflict-opponent-condition` (flinching / confused / trapped / restrained, or a status, on opponents; one status at a
  time; it
  stays until the user clears it in the simulator, since when it ends is not modelled), `restore-mp` (the owner's `buddy` move, the `used-move`, `all-moves` of its
  Pokémon or its `trainer-moves` or its `quick-moves`, capped at each maximum; a move never used is still full), `choose-one` ("one of the following … at random": options,
  optional `times`, `sameForAllTargets`; an option may be `all-of` several effects for "X or Y—or both"; the user picks which option happened for each repetition, nothing applies
  until picked; without `sameForAllTargets` every opponent it reaches has a pick of its own). `raise-stat` includes accuracy and evasiveness. On
  `entry`, opponent effects must target `all-opponents`; the caller supplies the opponents to
  `applyTeamEntryMechanics` (the simulator passes its enemy), and the engine throws without them.
- **Modifiers**: `damage-boost` (scope, amount as a fraction, optional move types or move ids), `guaranteed-critical`, `proc-chance-boost` (self; chances of the user's stat-lowering or interference procs — moves, sync moves and passive
  `chance` triggers — × (1 + rank), several sources adding their ranks, capped at 100%; `certain` = 100%; at 100% a proc
  is no longer offered, it happens), `move-stat-drop-multiplier` (stat
  drops from the user's own move effects ×N, optionally one move), `bypass-target-protection` (self; what the user's attacks get past: the target's damage-reduction passives,
  damage-reduction effects on the target's field of play (`damage-reduction-fields`, Unhindered),
  critical-hit protection, Enduring, anything that makes them miss; the simulator lists these per pair, and enemy
  critical-hit protection blocks crits unless bypassed), `swap-form-before-move-type` (self; Greninja/Cinderace switch to their "Sync Move: <Type>" form just before a move of
  that type), `spread-move-effects` (self; the user's move stat drops or status-move status conditions reach every enemy;
  applied where the simulator lists move effects), `target-expansion` (self; which of the user's moves become all-target: Pokémon `moves` none/attack/all —
  opponent-targeted ones hit every opponent with no multi-target decay, self/ally-targeted ones apply their own effects
  to every ally — plus `syncMove` / `maxMove` hitting every opponent), `move-type-change` (self; "Normal-type moves become Psychic-type": every type check uses the new
  type, no power change; super-effectiveness is recomputed from the opponent weakness),
  `opponent-damage-taken` (all-allies; category and amount: damage of that category × (1 + amount), its own factor),
  `rank-scaled-damage-boost` ("the more X is raised/lowered": ranks 0–6 in the direction × `perRank`, of the attacker or
  the target), `attack-gauge-cost` (slots) and `move-power-multiplier` (self, optional move ids; the two halves of "increases the amount of
  move gauge slots needed … and powers up moves"; compiled to the engine's own mechanics), `field-extension` (seconds added when that field is applied, damage fields included; compiled to the engine's
  `field-duration-extension`).

Chance procs and random picks are never assumed: an action records every choice its triggers reached in
`state.specChoices` (stable ids). The simulator offers them as outcome checkboxes (the options of one pick are
exclusive; choices on an enemy hit sit on the Enemy action form), and the engine applies only ids in
`selectedOutcomeIds`.

Not in v1, so the writer must mark them `needs`: anything without a block above. Move-gauge effects (including Free Move Next) are ignored. Damage fields are tracked as fields on the
opponents' side, set by moves that "Apply <Type> Damage Field to the opponents' field of play"; they last 50 seconds and
only one is active at a time (user-confirmed). Protection clauses for our side (damage reduction, critical-hit
immunity, weather damage, immunity to our stats being lowered) are ignored with category `incoming-damage` (user
policy). Each missing block becomes available once a coding session adds it to the vocabulary, validator and
interpreter together.

#### Added December 25, 2026

- **Events**: `fainted`, `opponent-attack-avoided` (missed / nullified), `stats-changed` (raised / lowered; once per pair and step);
  `max-used` `moveType`; `move-mp-depleted` also for a group of moves (`berry`, `status`, `heals`, `trainer`, `buddy`).
- **Trigger conditions**: `critical-hit` (certain at +3 critical-hit rate or with a guarantee, otherwise the user's pick), `super-effective`,
  `target-weakness`, `target-no-raised-stats`, `moves-mp`, `user-form` (the form at the start of the event), `user-hp`, `user-interference`,
  `observed` (only the player sees it, such as a knock-out: a choice, never assumed).
- **Effects**: `grant-critical-next`, `double-lowered-stats`, `toggle-form`, `reduce-moves-mp`, `convert-stat-raises-to-next`; `lower-opponent-rebuff`
  type `move-type`.
- **Modifiers**: `move-type-to-weakness`, `poison-upgrade`, `stat-raise-multiplier`, `stat-drop-flip`, `share-own-stat-raises`, `multistrike-minimum`,
  `stat-multiplier`, and the scaled boosts (`total-rank-`, `next-`, `sync-buff-`, `hp-`, `gauge-scaled-…`).

#### Move texts

A move's own text is read by `engine/move-text.ts`, one whole sentence at a time. Parts with a condition, a chance on the user's side or a random
pick become triggers of that move (`textRules` on the action) and run before the passives that react to the move. All parts of one text look at the
battle after the move's unconditional effects and before any of the other parts. A sentence no pattern covers is listed in `unreadText`.

### Every number says where it came from

A family groups passives that differ only in numbers ("by one rank" / "by two ranks"; "Solar Flare 3" / "9"), so
an amount is a per-passive formula, compiled to a number for each passive at import:

- `value`: the same for every passive;
- `perPassive`: by passive id, e.g. PoMaTools values (`source: 'pomatools'`, `ref` required);
- `fromText`: the n-th number in that passive's text (`source: 'text'`);
- `perRank`: the name's trailing rank × factor (`source: 'rank-rule'`, rank × 10% convention in
  `USER_CONFIRMED_RANK_RULES.md`).

**PoMaTools wins** over the rank convention automatically (user decision, 2026-12-03): use `perRank` only when no
PoMaTools model exists. `user-answer` amounts cite a user answer: the December 2026 answers are in
`src/development/user-mechanic-evidence.ts`, older ones in `.mechanics-agent/answers/`.

`ignored` with category `incoming-damage` covers clauses that only protect our side (user policy).

## Validation (a spec is accepted only if all pass)

1. Exhaustive shape check: unknown kinds or fields are rejected, not ignored.
2. **Coverage**: every clause `quote` occurs in every passive of the family (numbers and their plural are
   normalized, so "by one rank" and "by two ranks" share a quote), and the quotes together cover the whole
   text apart from punctuation and parenthetical reminders such as "(A dark zone powers up dark-type
   attacks.)". Leftover text fails the spec.
3. No open `questions` and no `needs` / `unsupported` clauses; otherwise the spec is kept for the user, unused.
4. Resolved amounts are range-checked per passive; `import:mechanics` fails if a spec's quoted passive text no
   longer matches the data (re-check the spec after a data refresh).
5. `npm.cmd run check` passes (it includes `tests/mechanic-spec.test.ts`, which validates every committed spec).

## Writing specs: `mechanics:spec`

```powershell
npm.cmd run mechanics:spec -- --dry-run                 # preview the next families, no sessions
npm.cmd run mechanics:spec -- --max-families 10         # Sonnet, 5 families per session
npm.cmd run mechanics:spec -- --pair "Drayton" --max-families 20
npm.cmd run mechanics:spec -- --retry                   # revisit pending/failed families with Opus
npm.cmd run mechanics:spec -- --family 4a70f0f2056d9dbd # specific families
```

Selection is the same as the queue (`--pair`, `--snapshot`, or GVGPlanner's challenge export). Families that already
have a spec, or that are pending/failed from an earlier run, are skipped unless `--retry`. Parent passives are
skipped: the engine resolves them through their children, which get their own specs.

Each session is a read-only `claude -p` call with no tools, a structured-output schema, and a shared system prompt
(`.spec-agent/context.md`: rules, the vocabulary above, user-confirmed rules, answers, accepted examples). It runs on
your Claude plan's usage limits, without an API key; if a limit is hit, the run stops and keeps what it finished.
Passive ids, names and texts are taken from BattlePlanner's data, not from the model.
Invalid specs get one repair turn in the same session.

Outcomes: accepted specs go to `data/mechanics/specs/`; specs with questions or missing building blocks go to
`.spec-agent/pending/` for you; malformed ones to `.spec-agent/failed/`. After a run with new specs, the command runs
`import:mechanics` and `check`; if either fails, that run's specs move to `.spec-agent/rejected/` and the catalog is
regenerated. Nothing is committed. Usage per session is appended to `.spec-agent/runs.jsonl`.

Models: Sonnet for bulk writing, Opus for `--retry` and families that need new building blocks (user decision,
2026-12-03); override with `--model`.

## Migration

The interpreter runs alongside the legacy dispatch; no big-bang rewrite.

1. Done: the interpreter for `trigger` and `modifier` rules is built on the existing `applyEffect` and
   damage-modifier code paths.
2. Next: convert legacy kinds one at a time to specs (`provenance.author: 'migration'`). For each, an
   equivalence test replays the existing tests and a battery of generated states through both
   paths and requires identical state/damage. Then the legacy branch is deleted.
3. New families only ever become specs.

Kinds with unusual behavior (`team-sync-follow-up`, `first-status-opponent-effects`,
`sync-mp-power`) may stay as named blocks rather than being forced into the generic shape.

## Forms

In-battle forms come from the game's own tables (`src/importers/game-forms.ts`; part of `import:brybry`), which writes
`data/normalized/pair-forms.json` and puts `forms` / `baseForm` on the structured pairs. A form lists the passives it
replaces and its stats as percentages of the base form's (the import fails on a kind of form it does not know). Kinds: `mega`, `primal`, `tera`,
`sync-variant` (Greninja/Cinderace), `alternate` (same-species forms such as Aegislash Blade Forme), and `other` for
evolution stages: pairs that evolve outside battle always fight fully evolved, so their stats are the final stage's
(full level curve from the game data). Forms without their own level curve (Megas) have exact stats at level 200 only;
other levels are refused.

`mechanicsByTeam` adds a `form-mechanics` entry with every other form's mechanics; the engine (`src/engine/forms.ts`)
uses each pair's current form (`PairBattleState.form`) at every step. Form changes: Mega on the first sync,
`sync-terastallize` into the listed "Tera Type: X" form, `change-form`, `swap-form-before-move-type`, or a manual switch
in the simulator (`applyFormChange`). Damage uses the form the actor has when the move lands (a Mega sync counts as Mega).
Stellar Tera (Terapagos): the pair's ordinary moves are Stellar as well as their own type: Tera ×1.5, their own type's
zone/weakness/boosts and rebuff, and the Stellar rebuff (type id 19, `STELLAR_TYPE_ID`) multiplied on top; never super
effective as Stellar. Form-specific moves and sync moves are not in our data yet (Greninja's Water sync move, Rainbow Jewel Tera Starstorm).
