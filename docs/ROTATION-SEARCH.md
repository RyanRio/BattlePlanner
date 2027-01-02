# Rotation search

How the search for the best move order works, what to pass to it, and what was measured. GVGPlanner's *Find a rotation* uses it. In short:

- Always pass `enemyTurns`, the action and gauge budgets of the table below, and a `clock` or `secondsPerAction`. Without them it finds orders that nobody can play.
- Search orders and grids together, with several `seed`s. A single search varies by 10 to 30%, so gaps under 10% are a tie.
- Rotations found before December 26, 2026 are too high or can't be played: circles never ran out, and enemies never acted.

`searchRotation(session, options)` in `src/search/rotation-search.ts` looks for the move order with the most damage. It plays the
same battle session as the simulator, so passives, move effects per enemy, in-battle moves, circles and sync buffs all count.

1. A beam search adds one action at a time. It keeps states with different sync orders side by side, because a rotation that syncs
   another pair first often looks worse until the end. It stops once an order brings every opponent down: that order is the shortest.
   With `enemyTurns` the quickest ways to the first two sync moves are tried as well, one for each first and second user (`fastOpenings`).
   They deal little damage at first, so the beam drops them, but they can pay off: Ryan's opening with Red (1996) and Arc Suit Korrina reached 87M
   with two tickets where the search had stopped at 81M. With this step it finds 93M by itself. A search with grids takes about twice as long.
2. The best few are then improved by many small changes (replace, insert, remove or move an action), together with orders the
   caller already knows (`from`). Of two orders that bring everyone down, the shorter one is better.

`searchRotationAndGrids(setup, options)` in `src/search/rotation-builds.ts` also looks for the three sync grids. What the work on the
grass conga taught (2026-12-24, six teams and situations with 13 actions):

- With the right grids the order search finds the best known order by itself. With the gym's grids it ends 5 to 15% lower, and trying
  more orders hardly helps. So orders and grids are improved in turns.
- A cell can be worthless in every order found so far (Drayton & Archaludon's Supereffective Up Next for an ally), so every other
  turn changes a few cells at random and searches a new order from nothing.
- Cells that make sync moves come sooner (Head Start, Adrenaline, "1st T-Move: Sync CD ↓") add nothing to a finished order, because its
  syncs already fit the countdown, so changing one cell at a time never kept them. `countdownCells` finds them, and the search gives each
  pair's, and then all together, a few turns of their own in which they stay on. Measured on 2026-12-26 on eight saved rotations: 0 to 15%
  more, 5% on average, where running the old search once more gave 1%. The search takes about 1.6 times as long.
- Free cells that only need a neighbour (Red (1996)'s "1st S-Move: Kanto Circle", which also extends circles by 30 s) get such turns too.
- `luckySkills` lets the search change the pairs' lucky skills. Those that bring sync moves sooner (Head Start 1, Adrenaline 1) get turns of
  their own on the two pairs that deal less damage; every other one is tried once at the end. It takes a list, or a function that gives each pair's
  list (`luckySkillsFor` in `src/domain/lucky-skills.ts`: its own Gym Battle, named and Tower cookies, then the ones for every pair). Without the
  option every pair keeps the one it has.
- At the end, cells that add nothing to the order are taken out and the energy goes to cells that do. Before, a grid could keep cells such as
  the enemies' Sp. Atk drop, which only cost energy.
- Measured on 2026-12-26 with Red (1996), Alt Bea and Arc Suit Korrina, from the version that was live and without Ryan's order: 93M with two tickets
  and 127 to 132M with three (62M and 103M before, once circles run out), with Red's circle cell. Starting from Ryan's opening and grids: 126M.
- One search can get stuck. The best of four with different `seed`s matched or beat the best known result every time; run them side by side.
- The order of the three pairs in a team changes no damage: 162 move orders of 54 teams gave the same hits in all six team orders (2026-12-27).
  The searches take the pairs by pair id whatever order they are given in, so the same team always gets the same rotation. Before, the
  team order decided between equal finds and random changes, and a short search could end up to a quarter lower for the same three pairs.
- The cells it returns are ordered from most to least important for that rotation, so a pair with a lower move level can keep the first ones.
- A quick draft can end a third too low, so don't compare one with a real attack. Rock with two tickets (Arc Suit Brock, Perrin, Paxton, No. 5's
  rules, a cheer, 40% gear) gave 25M as a draft; three full searches (`beamWidth: 14, tries: 1200, rounds: 4, gridTries: 200`, about four
  minutes each) gave 37, 38 and 42M, where another gym did 37M. Measured on December 29, 2026.

Ordering the cells takes longer than a short search itself. When only the damage matters, `rankCells: false` skips it.

## Trying every third pair

`screenTeams(teams, options, known)` in `src/search/screen-teams.ts` compares many teams that share a core. Every team gets a short
search, and only those with at least 55% of the best result, or among the best 50, get a longer one. Several processes can share the
work with `lookAt` and `keepsUp`, as long as each stage's results are compared together. Measured on 2026-12-25, about 190 third pairs
each, 2 tickets, against longer searches of every pair:

- **A short look can be too short.** The best partner of Arc Suit Blue and Arc Suit Ethan (Anniversary 2025 Gloria) came 80th of 188 in a
  look of about 4 seconds, with half the best damage. No cut would have kept it and still saved anything.
- **Setup first.** Starting from a known order of the core with the new pair's setup moves in front (`setupFirst`), 7 seconds a pair, puts
  Gloria 5th and all ten best partners in the first 42. That is what the rule is set to.
- **Checked on another core** (Arc Suit Diantha and Lacey, 172 pairs), which the rule was not chosen on: the ten best partners were all in the
  first 31, and the best four in the first four. The 11th best came 72nd and would be dropped.
- **One known order is not enough.** On Rock special (Sygna Suit Lusamine (Alt.) and Perrin, 391 third pairs, 3 tickets), Anniversary 2026
  Juliana ended at 70M but showed 36M after both stages, and Arc Suit Kieran (67M) showed 41M. From Juliana's order the same short search
  gave Arc Suit Kieran 55M. So `known` takes several orders: give two or three good ones that differ, which takes longer in proportion.
- **After the stages**, search the best 50 to 70 again, not only the top few, and repeat the best over several rounds, each starting from the
  best orders so far. One search still varies by 10 to 30%, so use several `seed`s.

It only uses moves that are possible at that point: activation conditions (`src/engine/move-activation.ts`), remaining uses, sync
countdown and, if the session enforces it, gauge. A condition the battle state can't answer counts as not met. Damage is the average
roll with the 9,999,999 cap per hit, optionally limited to each enemy's HP. Chance effects never happen.

The result is a strong rotation, not a proven best one. `maxActions` and `maxGauge` stand for how long the team survives and how much
gauge it gets, and both are the caller's assumptions. All single-target attacks go to the session's target.

## Attacks with two and three tickets

A 3-ticket attack isn't a 1-ticket attack with more sync buffs: it has three times the actions. The numbers below come from real
3-ticket runs (2026-12-25): Ryan's Rock rotation (24 actions) and Bug rotation (30), and two published Rock runs (26 and 29).

| Tickets | Seconds | Sync buffs at the start | `maxActions: actionsInTime(seconds)` | `maxGauge: gaugeInTime(seconds)` |
| --- | --- | --- | --- | --- |
| 1 | 90 | 0 | 9 | 13 |
| 2 | 180 | 2 | 18 | 27 |
| 3 | 270 | 5 | 27 | 40 |

- `secondsPerAction: FIELD_SECONDS_PER_ACTION` lets weather, zones and damage fields run out. A field uses up 6.5 s of its duration per
  action, less than the 10 s of battle timer. The boss's endless sun or rain goes too when the team replaces it with its own.
- `clock: battleClock(seconds)` replaces `secondsPerAction` and also makes the gauge refill (0.15 a second, 3 at the start, at least 8 s per
  action). Without it an order can use several 4-gauge attacks in a row that the gauge would not allow yet. The start gauge and the 8 s are
  estimates.
- `enemyTurns: enemyTurnLimits(tickets)` makes the enemies act too (`src/engine/turn-order.ts`; Ryan, 2026-12-25). Between two enemy turns each
  pair makes at most one move, three in all, and a sync move can go in front, whose user may move as well (the quad queue). Only after the
  first sync move of an Arc Suit pair that pair has to wait for the enemies. When all enemies flinch, their turn is lost and the pairs go
  on, except the pair whose move made them flinch: the enemies still have trainer moves. A flinch from a passive (Staggering) lets that pair
  go on too. With `enemyPace`, where it is known whose move is due, a flinch of only that enemy counts the same.
  Without Staggering, a sync move can use the lost turn only if the countdown was at 0 before the move that flinched. Chance flinches are never assumed by a search. One enemy turn per three actions is included in `maxActions`; each further one takes half an action, and there are at most four
  per ticket. Ryan's Rock order needs 7 enemy turns, his Bug order 10, the published Rock runs 10 and 12. Without this option a pair can use its strongest
  attack ten times in a row, which is what most rotations found before 2026-12-25 17:00 UTC do. Use it in every search.
- Move Breaks run out when the session was started with `enemyPace: ENEMY_PACE` (`SessionSetup`): the enemies then move in the order above, one
  each time (center, right, center, left), and a Break ends after two moves of its enemy. `searchRotationAndGrids` takes it from its setup. Without it a Break
  stays to the end. A search may assume that (Ryan, 2026-12-30), because flinches change the enemies' order.
  Then replay what it found with the pace too, and give both totals. `breaksByHand` keeps the Break of the enemies it names until `endBreak`,
  and `enemyMoves` says what the enemies really did in a turn (another enemy, a trainer move, nobody); the order goes on from there.
- For a later attack on the same battle, `SessionSetup` takes what the one before left: `opponentBreaks` (with the moves each Break still
  lasts), `faintedEnemies`, and the HP that is left in `enemyHp`. Without the Breaks the search undervalues hits made right at the start;
  without the enemies that are down it expects hits on three where only the center stands.
- A search at `enemyPace: 3` gives orders that also hold at 1: an enemy never moves more often at 1, so no Break ends sooner. The other way
  round it isn't so.
- `enemyWeights` makes damage to one enemy count more. The center has twice the HP of a side and falls last, so for an attack that isn't the
  last one, more weight on the center gives fewer tickets. `leaves` adds what the enemies' state is worth to the attacks that follow, for a
  setup attack: rebuffs, stat drops, a Break that is still on (see *Attacks that prepare for the next ones*).
- Also with `enemyTurns`: a move that only heals, used before the enemies first act, fails because everyone is at full HP. It takes no action
  from `maxActions` and no field time, but still counts for the sync countdown (Red (1996)'s "... ... ...!"; Ryan, 2026-12-26).
- `luck` is the number of MP refreshes the order may count on (Ryan's Rock order needs two, both 30%). `RotationResult.chance` says how
  likely they are together, and `RotationStep.lucky` which outcome to tick when the step is replayed.
- An MP trick (`isMpTrick`, [USER_CONFIRMED_RANK_RULES.md](USER_CONFIRMED_RANK_RULES.md)) is tried like any other action. `luck` never counts on an MP Refresh
  of a move whose MP a passive takes, so what a refresh after a trick would add is left out.
- Without a gauge limit the search only repeats the strongest all-target attack.
- `gaugeGain: gaugeGains(lookup, catalog.passives)` (`src/search/gauge-gain.ts`) counts the move gauge and free moves a team's own passives and
  grid cells give back. The battle engine ignores those passives, so without it an attack such as Arc Suit Blue's Sacred Hurricane (four slots,
  two back with its grid) costs twice too much, and the team came out at 24M where recorded runs did 38 to 40M; with it one quick search gives
  38M. Chances count as averages. Faster charging (`… Acceleration`) and critical-hit conditions are not in it. The search doesn't use it unless asked.
  With it, use `gaugeInTime(seconds, true)` (12, 25 and 37): the recorded runs had free moves too, which the other budget counts as paid.
- The 9,999,999 cap counts for the damage done, not only for the number shown: the hits of the C15 run add up to its score only with it.
  So power beyond the cap is wasted, and an attack on three targets is worth more than its number suggests.

Checked against those runs (`tests/three-ticket-rotation.test.ts`): sync buffs match at every step, single hits to about a third, and
the total of the C15 run comes out 12% low with grids that were guessed.

## Attacks that prepare for the next ones

Type rebuff stays on the enemies between the runs of a conga (Ryan, 2026-12-24), so a later run starts with what the runs before it left:
`startAfter(setup, session)` in `src/search/follow-ups.ts`. Pairs without a rebuff of their own often have their strength elsewhere
(Anniversary 2026 Blue), and gain the most from one that is already there.

`damageAfter(followUps, { enemyHp })` makes the `leaves` of a search from the attacks that come next: it plays them on the enemies as each
order leaves them. The search then finds the first attack with which all of them together do the most. Pairs that lower the rebuff
themselves gain little, so nothing pushes them towards such a start. Afterwards search the follow-ups again from what the found attack leaves.

Measured on January 1, 2027 against No. 6's assumed enemies, 5/5, in millions over three enemies with their defenses already down, without a rebuff and with -3:

| Attack, 3 tickets | No rebuff | Rebuff -3 |
| --- | --- | --- |
| Flying, Anniversary 2026 Blue, Red (1996), Paxton | 81 | 129 |
| Steel, Champion Elio, Poppy, Paxton | 74 | 117 |
| Poison, Sygna Suit Carmine, Irida, Neo Champion Lucas | 71 | 113 |
| Ice, Sygna Suit Kieran, Neo Champion Hilbert, Iris | 53 | 85 |
| Fairy, Arc Suit Diantha, Lacey, Sygna Suit Lysandre (Alt.), which lowers it itself | 73 | 78 |

`tests/rotation-search.test.ts` replays the two electric rotations Ryan typed out (2026-12-23) and checks Glorious Thunder against
the damage seen in game. The repeat run is still 10% below his video ([OPEN-QUESTIONS.md](OPEN-QUESTIONS.md)).
