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
  physical/special/attack/status, `moveId`, `buddyMove`, `targets` ally/opponent, `requiresSuccess`); `sync-used`;
  `max-used`; `trainer-move-used` (optional `moveId`, e.g. Booster Energy);
  `field-applied` (`by`, field kind weather/terrain/zone/circle/damage-field, id or `any`): fires for every field
  application in order, including fields set by other spec triggers (Paldea Circle → Ice Zone).
  `limit: { perBattle: n }` is "the first time … each battle".
- **Trigger conditions**: `field-active` (weather/terrain/zone/circle, specific id or `any`), `opponent-damage-field`
  (type), `target-condition` (move-used only: a hit target has one of the listed statuses / interference conditions;
  `attack-targets` effects then reach only those targets).
- **Modifier conditions**: the engine's `MechanicCondition` set (weather, terrain, zone, circle active, HP below full,
  critical hit, super-effective, target status / interference, target rebuff lowered, user stat rank, team theme
  count; weather/terrain/zone also accept `any`) plus `target-stat-lowered` for any target stat and `any-of`
  (at least one of its conditions holds), `attacker-stat-rank` (the attacking ally's own stat), `allied-circle` (a specific
  circle such as "Johto Circle (Defensive)") and `opponent-damage-field` (type). All conditions in `while` must hold.
  Damage is evaluated for the attacking ally, so `all-allies` modifiers may not use user conditions (`stat-rank`,
  `user-hp-below-full`): the validator asks for `attacker-stat-rank` instead.
- **Effects**: `raise-stat`, `grant-next`, `grant-super-effective-next`, `reduce-sync-countdown`,
  `raise-type-rebuff`, `apply-field` (duration extensions apply), `lower-opponent-rebuff` (fixed type or
  `target-weakness`), `lower-opponent-stat`, `apply-opponent-break` (Physical/Special Move Break: ×1.5 for the
  opponent's next two moves), `restore-mp` (the owner's `buddy` move, the `used-move`, `all-moves` of its
  Pokémon or its `trainer-moves`, capped at each maximum; a move never used is still full). `raise-stat` includes evasiveness. On `entry`, opponent effects must target `all-opponents`; the caller
  supplies the opponents to `applyTeamEntryMechanics` (the simulator passes its enemy), and the engine throws without them.
- **Modifiers**: `damage-boost` (scope, amount as a fraction, optional move types), `guaranteed-critical`,
  `rank-scaled-damage-boost` ("the more X is raised/lowered": ranks 0–6 in the direction × `perRank`, of the attacker or
  the target), `field-extension` (seconds added when that field is applied; compiled to the engine's
  `field-duration-extension`).

Not in v1, so the writer must mark them `needs`: chance-based procs, random choices, targeting changes, inflicting
conditions on opponents, per-hit (Multistrike) triggers, move-gauge effects.
Damage fields are tracked as fields on the opponents' side, set by moves that "Apply <Type> Damage Field to the
opponents' field of play"; they last 50 seconds and only one is active at a time (user-confirmed). Protection clauses for our side (damage reduction, critical-hit immunity, weather damage) are ignored
with category `incoming-damage` (user policy). Each becomes
available once a coding session adds the block to the vocabulary, validator and interpreter together.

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
