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
  buffs, 10 ranks of Special Moves ↑ Next, Special Break the 50% cheer and the gear; −2 Electric rebuff is left from the opener. With all
  of that the engine gives about 6.2M, a missing factor of 1.108. Not adjusted. Not known: Hilbert's grid, the exact % of two gear lines.
- Whether Def / Sp. Def drops and status conditions also stay on Gym Battle enemies between runs. Only type rebuff is confirmed.

## Entry passives the data leaves open

These act when a pair enters the battle and stay `unsupported`, because the game text doesn't state what the engine needs:

- Burst In (17041201), Party Crashers (17042701): Critical Hit Next. Not stated: whether a sync or max move uses it up. Pomatools doesn't
  settle it: a critical hit is a checkbox there.
- Dynamic Entry (17042001): Sure Hit Next. The engine doesn't roll for misses, so damage is the same either way.
- Leg Up 1 and 2 (15010501, 15010502): a 20% or 30% chance on entry. Lucky Entry 2 (18090602), Team Lucky Entry 1 (18091401), Entry: Team
  Stat ↓ 1 (18112301), The Die Has Been Cast! (99027401): a random stat or rank on entry. The text is clear, but the simulator has nowhere
  to pick the outcome of an entry passive.

Read from Pomatools' app on December 24, 2026, not checked in game: Time Flows over Hisui (13019205) +50% to moves in sun; Seeing Is Believing
(99020301) moves ×1.5; Top Champion's Talent (99016401) Mortal Spin and Blooming Mortal Spin ×2. Pomatools has none of the passives above.

## Data/provider questions

- Can Brybry provide a stable structured export and permission for automated use?
- Can PoMaTools provide documented test vectors or a licensed engine/data export?
- Which SyncPairsTracker field is canonical across alternate costumes and forms?
- How should monthly data diffs be reviewed rather than silently replacing mechanics?
