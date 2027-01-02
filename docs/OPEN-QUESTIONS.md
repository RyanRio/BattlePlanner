# Open questions

What the engine or the search assumes without a confirmation, and what isn't known. When Ryan answers one, move it to
[USER_CONFIRMED_RANK_RULES.md](USER_CONFIRMED_RANK_RULES.md). What the engine can't read at all is in [DAMAGE-COVERAGE.md](DAMAGE-COVERAGE.md).

## Differences to the game

- Electric conga, repeat run: Ryan's video shows a neutral critical Glorious Thunder of 6,867,262 at the highest roll. Ryan confirms 6 sync
  buffs, 10 ranks of Special Moves ↑ Next, Special Break the 50% cheer and the gear; −2 Electric rebuff is left from the opener. With all
  of that the engine gives about 6.2M, a missing factor of 1.108. Not adjusted. Not known: Hilbert's grid, the exact % of two gear lines.
- Def / Sp. Def drops and status conditions also stay on Gym Battle enemies between runs. Seen in a video, not yet confirmed by Ryan: at the
  start of a [second run on Misty's circuit 7](https://youtu.be/fa9ApNtHiS4), before any pair acts, all three enemies have paralysis, Def −6 and
  Sp. Def −5. Their own entry passive then raises Sp. Def by 2. The No. 5 reports fit it: attacks after a setup did 1.6 to 1.9 times as much.
- Real orders come out 10 to 15% low: the Rock C15 video, and Ryan's 3-ticket Bug order (about 108M calculated at 5/5 on fully weakened
  enemies with a cheer, 122.5M reported). Grids and gear of both are assumed.
- Another gym's No. 5 clears with the same teams match the 2-ticket Ghost, Psychic and Rock totals. The physical Electric team (Red (1996),
  Hilbert, Arc Suit Hau) did 86M in 3 tickets, in the first of two attacks. A full search finds 48 to 61M on fresh enemies and up to 80M on
  weakened ones. Arc Suit Hau's hits don't look too low: in the video above, the first moves are within 7% of the engine's without
  gear. Whether another player had weakened the enemies first isn't known, and that team's own order isn't public.

## Entry passives the data leaves open

- Leg Up, Lucky Entry, Team Lucky Entry, Entry: Team Stat ↓ and The Die Has Been Cast! are read, but the simulator has nowhere to pick what
  happened on entry, so nothing of theirs applies yet.
- Dynamic Entry: Sure Hit Next. The engine doesn't roll for misses, so damage is the same either way.

Read from Pomatools' app on December 24, 2026, not checked in game: Time Flows over Hisui (13019205) +50% to moves in sun; Seeing Is Believing
(99020301) moves ×1.5; Top Champion's Talent (99016401) Mortal Spin and Blooming Mortal Spin ×2. Pomatools has none of the passives above.

## Fields, not checked in game

- The field of a Field EX pair is up before its first sync move hits, so that hit has it too. Source: the game's [notice on the Field
  role](https://pokemonmasters-game.com/en-US/announcements/Update_5070_3W_1). Passives that react to a field being set still do so after the hit.
- An EX field that takes the place of the normal one of its type starts at 50 seconds.

## Readings of December 25, 2026, not checked in game

- Supereffective ↑ Next stays until a supereffective attack. Source: [Bulbapedia's status list](https://bulbapedia.bulbagarden.net/wiki/Draft:Status_condition_(Masters)).
- "When the user's stats are raised / lowered" counts once per pair and action, however many stats changed.
- "Lands a critical hit" is a choice unless the critical hit is certain.
- Hilbert & Genesect's Normal moves are Bug moves, except against Fire, Water, Electric or Ice weakness, where they take that type.
- "by one to four ranks at random" on two effects at once: each effect has its own pick.
- "If the remaining MP for the user's Sunny Day is one or more …, reduces those MP by one and …" needs MP left and uses it on every use of the move.
- "Raises the chance of …" without an amount (Selene & Nihilego, May & Latias, Brendan & Latios, Emmet & Eelektross) stays unread: by how much is
  not stated.
- "The smaller the user's HP / the more the target's stats are lowered, the more it reduces the countdown (up to four)": the steps in between are
  not stated, so these stay unread.
- "Increases the amount of damage an opponent takes from special attack moves …": ×1.2, PoMaTools' value.
- Cuprite Tera Blast's "used two times or less" is counted before the use, so the first three are ×10 (PoMaTools).

## Enemy turns in the rotation search, not checked in game

- The enemies always have a trainer move left. Ryan: once they have none, the pair that made them flinch can move again at once. Which enemies
  run out, and when, isn't known, so the search never counts on it.
- All enemies flinch only once per battle: the session keeps the condition, so a second flinch isn't counted.
- A flinch of an enemy whose attack isn't due (a side at the start) costs the enemies no turn. Ryan's examples are all with the center, whose attack was queued.
- An enemy turn beyond the usual ones costs half an action. Ryan: enemy turns are quicker, because buddy moves take the time. The size is a guess.
- At most four enemy turns per ticket: the most seen in real orders is 12 with three tickets.
- The enemies' moves decide when a Move Break runs out (`src/engine/turn-order.ts`). One moves for every three pair moves (`ENEMY_PACE`; two Japanese
  guides say the same: t-pokeiku.com on the basics, hinadan21.hatenablog.com on flinching). Order and flinches are Ryan's, seen in
  youtu.be/rGB6FhJrdWg. Assumed: the center is first again in each attack; with one side left, it and the center take turns; a flinched side is
  out for two moves of the others, as the center is; an enemy flinches only once.
- When all three flinch, the move that was due is lost and the next enemy moves twice, first with a trainer move. That happened once in that video.

## MP trick, not checked in game

- Each pair can queue one move. So the trick is also over once another pair, the one that used the sync move included, moves a second time.
- "The first time the remaining MP is zero" is set off by any passive that takes the last MP after a sync move, and every passive with that condition then
  acts, such as Arc Misty's three off the sync countdown. MP that is taken by a hit or by lost HP doesn't set it off.
- Restore and MP Refresh on the same ordinary use of the last MP (1 to 0 to 2), outside a trick, don't stop the sync passive.

## Max moves

- A max move takes nothing off the sync countdown itself. Seen once: in the [Damage Challenge run](https://youtu.be/zFWARStFDI8) Sygna Suit Ball Guy's took 3 off, as much
  as the passive does.
- In the order of moves it counts as the pair's next move, and as an action of ordinary length, though the battle timer stands still during it. That is on the
  safe side for a search.
- It uses up Supereffective ↑ Next and Critical Hit Next, as a sync move does.

## Move Gauge Acceleration

- Quick Tempo and Catalyst: Move Gauge Acceleration never runs out here. It only decides whether Love Dazzling Gleam can be used, not how fast the gauge fills.
