# Architecture

## Data flow

```text
Brybry sheets / approved exports / manual mechanics fixtures
                         |
                  source adapters
                         |
            raw snapshot + provenance manifest
                         |
             normalized domain JSON
                         |
    rules engine <---- scenario and roster inputs
         |                       |
  calculation trace       team/sequence search
         |                       |
         +---------- UI / query API ---------+
```

TypeScript is the recommended first implementation language so one pure engine can serve browser UI, Node import/tests, and a future local API. Keep the engine free of framework and DOM dependencies.

## Proposed modules

- `src/importers`: decoding, BBCode/table parsing, source mapping, validation, and parse reports.
- `src/domain`: source-independent pair, build, move, effect, enemy, and battle-state types.
- `src/engine`: pure transitions, conditions, modifier buckets, rounding, targets, and damage rolls.
- `src/search`: team enumeration, sequence search, pruning, caching, and objectives.
- `src/app`: local UI and structured query surface.

## Key entities

- `SyncPair`: stable source IDs, localized names, forms, role/EX role, types, themes, and release metadata.
- `Build`: level, potential, move level, EX, superawakening, grid, lucky skill, gear, and skill gear.
- `Move`: category, type, power, gauge, uses, targets, accuracy, tags, conditions, and structured effects.
- `Skill`: trigger, timing, condition, target, effects, stacking group, cap, duration, and source.
- `BattleState`: time/action, combatants, HP, ranks, gauge, countdown/buffs, fields, status, rebuff, Next effects, uses, queues, and history.
- `DamageTrace`: effective stats, power, modifier buckets, rounding points, random roll, final damage, and assumptions.

## Effect representation

Never execute English or French prose. Map known mechanics to typed operations such as:

```text
raiseStat(target=self, stat=attack, ranks=6)
applyField(kind=groundZone, duration=standard)
modifyDamage(scope=allAllies, moveKinds=[regular], amount=0.30, condition=...)
lowerRebuff(target=opponents, type=ground, ranks=1)
```

Keep original text for auditing. Unknown text becomes `unsupportedEffect` and prevents an exact-result claim when relevant.

## Search model

Move ordering is a finite-horizon planning problem. Actions are legal moves/targets, transitions resolve queued actions and triggers, and an objective scores damage or outcome. Start with exact enumeration for small tests and beam search for interaction; add state-key caching and dominance pruning. Every optimizer result must include a replayable action list and trace.

Partner ranking must run through this transition model. Static support scores are insufficient: countdown acceleration can create an additional sync buff inside the horizon, while one action may simultaneously establish a circle and grant Super Effective Up Next and Sync Move Up Next. Those effects compound, but they also consume an action and may expire. A candidate is therefore scored from its best legal replay at a stated horizon—not by adding isolated skill percentages.

## Owned-roster builds

BattlePlanner accepts raw SyncPairsTracker exports and GVGPlanner roster snapshots. Structured Brybry trainer records are bridged to the existing Tracker ID (`trainer number|Pokédex number`), while the Brybry trainer ID remains the battle-data identity.

Move level affects two independent inputs:

1. move and sync-move power progression;
2. which sync-grid cells are selectable—grid release conditions of type 6/7 provide the required move level. Type 1 is on every cell outside the first ring, free (0 energy) cells included: a neighbour must be active. So free cells turn on only once a path joins them to the center (`connectedGridCells`).

Team search supports three useful combinations:

- unrestricted theoretical teams and 5/5 builds;
- owned-roster teams using each saved move level and EX state;
- a custom focal build (including an unowned/new pair) supported by teammates whose real builds come from the owned roster.

A future build profile can override grid, lucky skill, gear, EX role, and superawakening without changing ownership data. Every result must label which policy was used.

Team Skills are invariant at level 4. They are not stored in roster builds or exposed as a user setting. The selected three-pair team determines which shared themes activate, and the resolver applies the corresponding maximum flat stat bonuses automatically.
