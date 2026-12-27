# Stateful battle simulator

Start the local browser app from the BattlePlanner directory:

```powershell
npm.cmd install
npm.cmd run dev
```

Open the local URL printed by Vite, normally `http://localhost:5173`.

## Current workflow

1. Choose three different sync pairs.
2. Set move levels, Superawakening rank, EX/EX Role state, flat gear stats, move/sync gear boosts (manual numbers; builds may instead carry a resolved team gear set whose conditional effects are checked on every action, see GEAR.md), and optional PoMaTools grid links.
3. Set the enemies: 1–3 opponents sharing defenses, ranks, rebuffs, weakness, starting conditions and protections
   (critical-hit protection, damage reduction %, Enduring, "can make our moves miss"), each with an optional max HP.
   Also set the initial sync countdown/buffs and terrain.
4. Start the battle, pick the **Target** enemy, and select an action from any team member.
5. Review its damage range and choose which chance-based outcomes proc. Single-target moves hit the target; all-target
   moves, EX strike syncs and expanded targeting hit every enemy on the field, each with its own damage calculation and
   roll (the preview lists each enemy's range). Move effects are listed per enemy hit; passive procs and random picks
   are listed as "Passive …" choices.
6. Commit the action. The next action uses the resulting countdown, buffs, Next effects, MP, fields, WTZ duration ledger, enemy debuffs, and conditions.
7. Use Undo to restore the complete prior allied and enemy state.

Each enemy card shows its rebuffs, conditions (click one to clear it: conditions never expire on their own), Move
Breaks and the damage dealt so far against its HP. **Fainted / left the field** takes an enemy out of targeting and of
the opponents-on-field count. Each ally card records HP changes (passives with HP thresholds react), form changes the
passives do not cover, statuses and interference. The enemy actions card records enemy attacks on an ally and lists
which of your pairs bypass the enemy's protections.

Each action preview also accepts optional observed damage, measured duration in seconds, and a free-form note. Duration advances the battle clock and decrements active WTZ timers. The browser autosaves every committed turn and offers **Resume autosaved battle** on the setup screen.

Choose **GVG tickets** in setup or in the live **Battle** card: 1 ticket starts with 0 sync buffs, 2 tickets with 2, and 3 tickets with 5. Changing this during a battle recalculates every recorded damage roll, the calculated total, and the pending preview. Sync buffs earned by using sync moves remain in addition to the selected starting amount. Actions, proc choices, recorded events, duration, and observed damage stay intact; Undo uses the recalculated snapshots. The selected starting amount and updated results are included in autosaves and exported references. Setup also accepts custom starting sync buffs.

The battle log displays calculated damage as its main value and shows any observed damage separately, so measured results do not hide ticket comparisons.

Use **Export reference** to download a versioned JSON fixture (version 2; version 1 files still load). It contains stable pair/action IDs, builds and grids, selected proc outcomes, the target enemy and damage per enemy, predicted and observed damage, duration, notes, and complete before/after snapshots of the battle and every enemy. This is the preferred format for sharing a real battle back for optimizer calibration.

## Teambuilder and shared sync pair builds

Open **Teambuilder** from the simulator header (or `#/teambuilder`). The **Sync pair builds** tab saves named variations of individual sync pairs, including level, potential, move level, Superawakening, lucky skill, EX settings, gear, PoMaTools grid, and starting pair state. Search by build name or sync pair; edit or duplicate a build to create variations.

The **Teams** tab assembles three different sync pairs using those saved builds. Teams store references, so **Save shared build** updates every team that uses it. The editor lists the affected teams. Duplicated builds are independent; duplicated teams continue to share their selected builds until you select alternatives. Builds used by saved teams cannot be deleted until replaced in those teams.

Use **Use in simulator** on a team to load all three builds and its saved battle conditions into setup. On an individual build, choose a simulator slot and use the same action. Existing battles retain their state; loading a team or build opens a fresh setup.

In simulator setup, choose a saved build for each pair. **Update shared build** saves changes to that build across all teams. **Save as new** creates an independent variation. **Save team** saves the selected build references and enemy/field conditions; save build edits first. Unsaved slots receive new builds when the team is saved.

Libraries stay in this browser. **Export library** backs up all builds, teams, and references as versioned JSON. **Import library** adds the incoming library; colliding IDs are remapped so existing builds and teams are preserved. Older team libraries migrate automatically, retaining all slot variations and battle conditions. The original browser storage key is retained as a migration backup.

Damage previews show all eleven discrete rolls from 90% through 100%. Entering observed damage highlights an exact matching roll in green, or the nearest calculated roll in gold. The complete roll table is retained in exported fixtures.

The battle log currently scores the maximum damage roll, matching the optimizer reports. A roll-policy selector and real animation-time consumption are planned.

## Battle session module

All battle logic (start, preview, commit, explicit events, undo, ticket changes, references) lives in
`src/engine/battle-session.ts` as pure functions over a `BattleSession`; the browser UI in `src/ui/main.ts` only renders
and calls it. Other front ends (GVGPlanner) drive the same module.

## Rotation search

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

Ordering the cells takes longer than a short search itself. When only the damage matters, `rankCells: false` skips it.

### Trying every third pair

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

### Attacks with two and three tickets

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
- `enemyTurns: enemyTurnLimits(tickets)` makes the enemies act too (`src/search/turn-order.ts`; Ryan, 2026-12-25). Between two enemy turns each
  pair makes at most one move, three in all, and a sync move can go in front, whose user may move as well (the quad queue). Only after the
  first sync move of an Arc Suit pair that pair has to wait for the enemies. When all enemies flinch, their turn is lost and the pairs go
  on, except the pair whose move made them flinch: the enemies still have trainer moves. A flinch from a passive (Staggering) lets that pair
  go on too. One enemy turn per three actions is included in `maxActions`; each further one takes half an action, and there are at most four
  per ticket. Ryan's Rock order needs 7 enemy turns, his Bug order 10, the published Rock runs 10 and 12. Without this option a pair can use its strongest
  attack ten times in a row, which is what most rotations found before 2026-12-25 17:00 UTC do. Use it in every search.
- Also with `enemyTurns`: a move that only heals, used before the enemies first act, fails because everyone is at full HP. It takes no action
  from `maxActions` and no field time, but still counts for the sync countdown (Red (1996)'s "... ... ...!"; Ryan, 2026-12-26).
- `luck` is the number of MP refreshes the order may count on (Ryan's Rock order needs two, both 30%). `RotationResult.chance` says how
  likely they are together, and `RotationStep.lucky` which outcome to tick when the step is replayed.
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

Type rebuff stays on the enemies between the runs of a conga (Ryan, 2026-12-24), so a later run starts with
`enemy.typeRebuffRanks` set to what the runs before it left.

`tests/rotation-search.test.ts` replays the two electric rotations Ryan typed out (2026-12-23) and checks Glorious Thunder against
the damage seen in game. The repeat run is still 10% below his video (`docs/OPEN-QUESTIONS.md`).

## Exactness boundary

The GUI shares the existing engine with reports and search. Mechanics already decoded by the engine carry forward automatically. The initial optional-outcome adapter recognizes move-text stat drops plus paralysis, sleep, trapping, and flinching. Unsupported passive and grid outcome families still need typed decoders; the interface should not be read as claiming those mechanics are complete.
