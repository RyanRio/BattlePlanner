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

- Leg Up, Lucky Entry, Team Lucky Entry, Entry: Team Stat ↓ and The Die Has Been Cast! are read, but the simulator has nowhere to pick what
  happened on entry, so nothing of theirs applies yet.
- Dynamic Entry: Sure Hit Next. The engine doesn't roll for misses, so damage is the same either way.

Read from Pomatools' app on December 24, 2026, not checked in game: Time Flows over Hisui (13019205) +50% to moves in sun; Seeing Is Believing
(99020301) moves ×1.5; Top Champion's Talent (99016401) Mortal Spin and Blooming Mortal Spin ×2. Pomatools has none of the passives above.

## Readings of December 25, 2026, not checked in game

- Critical Hit Next is used up by the next damaging move, sync move or max move. Supereffective ↑ Next stays until a supereffective attack.
  Source: [Bulbapedia's status list](https://bulbapedia.bulbagarden.net/wiki/Draft:Status_condition_(Masters)).
- "When the user's stats are raised / lowered" counts once per pair and action, however many stats changed.
- "Lands a critical hit" is a choice unless the critical hit is certain.
- "The first time … against that target each battle" (Hilbert & Genesect's rebuff) counts once per battle, not once per target.
- Hilbert & Genesect's Normal moves are Bug moves, except against Fire, Water, Electric or Ice weakness, where they take that type.
- "by one to four ranks at random" on two effects at once: each effect has its own pick.
- "If the remaining MP for the user's Sunny Day is one or more …, reduces those MP by one and …" needs MP left and uses it on every use of the move.
- "Raises the chance of …" without an amount (Selene & Nihilego, May & Latias, Brendan & Latios, Emmet & Eelektross) stays unread: by how much is
  not stated.
- "The smaller the user's HP / the more the target's stats are lowered, the more it reduces the countdown (up to four)": the steps in between are
  not stated, so these stay unread.

## Data/provider questions

- Can Brybry provide a stable structured export and permission for automated use?
- Can PoMaTools provide documented test vectors or a licensed engine/data export?
- Which SyncPairsTracker field is canonical across alternate costumes and forms?
- How should monthly data diffs be reviewed rather than silently replacing mechanics?
- **Buddy moves with "Deactivation Condition: When this move is used"** (Sygna Suit Lear's Precious Make It Rain, Sygna Suit Kieran's Courage to
  Continue Ice Beam, Sygna Suit Lysandre (Alt.)'s Firescourge Inferno and others): do two sync moves in a row allow two uses? The engine says no since
  2026-12-25: the move is active or not, and the count starts again after a use. The
  [game's announcement](https://pokemonmasters-game.com/en-US/announcements/Update_4080_1W_8) describes one counter that runs down until the
  move can be used. Not checked in game; before that, unused syncs were saved up.
