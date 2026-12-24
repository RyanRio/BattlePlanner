# Open questions and validation ledger

## Define “maximum” for each query

- Single hit, first sync, fixed actions/time, or whole battle?
- Legal setup or arbitrary fully-buffed snapshot?
- Which enemy defenses, passives, parameters, weakness, and target count?
- Owned roster or every released pair?
- Which level, potential, move level, EX/role, superawakening, grid energy, lucky skill, and gear limits?
- Maximum roll, expected damage, minimum roll, or clear probability?
- Are resets and probabilistic refreshes allowed?

Recommended default: **legal setup; all available pairs; standard fully upgraded builds; neutral single target; all eleven rolls shown; rank by expected damage**. Always repeat assumptions in the result.

Resolved: Team Skills always use level 4 and therefore do not need an owned-roster field or calculation option.

## Mechanics requiring golden tests

- Integer truncation/rounding order for each modifier bucket.
- Critical hits versus defensive ranks, screens, sync moves, and max moves.
- AoE reduction and exceptions.
- Move-level power rounding and grid additions.
- Modifier grouping for skills, fields, circles, rebuff, Next effects, super-effective, sync, and stage parameters.
- Multi-hit rolls and effects between hits.
- Fixed/HP-derived and field/status damage.
- Transformations and form-specific stats/skills.
- Trigger timing: entry, before move, on hit, after move, after sync, and first-only.
- Real-time/action timing for fields and move gauge.
- Enemy action queues and scripts.
- Electric conga, repeat run: Ryan's video shows a neutral critical Glorious Thunder of 6,867,262 at the highest roll. Ryan confirms 6 sync
  buffs, 10 ranks of Special Moves ↑ Next, Special Break and the gear; −2 Electric rebuff is left from the opener. With all of that the engine
  gives 5,698,531, a missing factor of 1.205. Not adjusted. Candidates: a Gym Battle cheer (+50% power would leave 1.108), Hilbert's grid.
- Whether Def / Sp. Def drops and status conditions also stay on Gym Battle enemies between runs. Only type rebuff is confirmed.
- Whether Arc Suit Kieran's Paldea Circle (Special) from the first sync already counts for that sync. Assumed not.

## Data/provider questions

- Can Brybry provide a stable structured export and permission for automated use?
- Can PoMaTools provide documented test vectors or a licensed engine/data export?
- Which SyncPairsTracker field is canonical across alternate costumes and forms?
- How should monthly data diffs be reviewed rather than silently replacing mechanics?
