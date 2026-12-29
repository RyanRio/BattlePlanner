# Open questions

What the engine or the search assumes without a confirmation, and what isn't known. When Ryan answers one, move it to
[USER_CONFIRMED_RANK_RULES.md](USER_CONFIRMED_RANK_RULES.md). What the engine can't read at all is in [DAMAGE-COVERAGE.md](DAMAGE-COVERAGE.md).

## Differences to the game

- Electric conga, repeat run: Ryan's video shows a neutral critical Glorious Thunder of 6,867,262 at the highest roll. Ryan confirms 6 sync
  buffs, 10 ranks of Special Moves ↑ Next, Special Break the 50% cheer and the gear; −2 Electric rebuff is left from the opener. With all
  of that the engine gives about 6.2M, a missing factor of 1.108. Not adjusted. Not known: Hilbert's grid, the exact % of two gear lines.
- Whether Def / Sp. Def drops and status conditions also stay on Gym Battle enemies between runs. Only type rebuff is confirmed.
  The No. 5 reports fit it: attacks after a setup did 1.6 to 1.9 times what they can on fresh enemies, about what −6 and a −3 rebuff add.
- Real orders come out 10 to 15% low: the Rock C15 video, and Ryan's 3-ticket Bug order (about 108M calculated at 5/5 on fully weakened
  enemies with a cheer, 122.5M reported). Grids and gear of both are assumed.
- Another gym's No. 5 clears with the same teams match the 2-ticket Ghost, Psychic and Rock totals. The physical Electric team (Red (1996),
  Hilbert, Arc Suit Hau) did 86M in 3 tickets, in the first of two attacks, and a full search finds 48 to 61M. Their fight isn't public, so
  whether the enemies were fresh, and whether the order or the engine falls short, isn't known.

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
- "The more the user's sync buff is raised, the more its sync move countdown is reduced (maximum nine)" (Anniversary 2026 Blue & Dragonite's
  Unrivaled Giga Impact): one per sync buff, on the first use each battle. The text gives only the maximum. Read December 26, 2026.
- "The smaller the user's HP / the more the target's stats are lowered, the more it reduces the countdown (up to four)": the steps in between are
  not stated, so these stay unread.

- "Increases the amount of damage an opponent takes from special attack moves …": ×1.2, PoMaTools' value.
- Cuprite Tera Blast's "used two times or less" is counted before the use, so the first three are ×10 (PoMaTools).

## Enemy turns in the rotation search, not checked in game

- The enemies always have a trainer move left. Ryan: once they have none, the pair that made them flinch can move again at once. Which enemies
  run out, and when, isn't known, so the search never counts on it.
- All enemies flinch only once per battle: the session keeps the condition, so a second flinch isn't counted.
- An enemy turn beyond the usual ones costs half an action. Ryan: enemy turns are quicker, because buddy moves take the time. The size is a guess.
- At most four enemy turns per ticket: the most seen in real orders is 12 with three tickets.

## Move Gauge Acceleration

- Quick Tempo and Catalyst: Move Gauge Acceleration never runs out here. It only decides whether Love Dazzling Gleam can be used, not how fast the gauge fills.
