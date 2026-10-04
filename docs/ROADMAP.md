# Product roadmap

## Goal

- Find a selected pair's maximum single-hit or sync-move damage with any two existing teammates.
- Find the best team from a user's owned roster.
- Find the legal move order that maximizes damage by a chosen turn, sync, or time limit.
- Explain which assumptions and effects created the result.

## Slice 0 — mechanics laboratory

- Import the downloaded duo sheets into normalized JSON with parse warnings.
- Build a pair browser.
- Implement the core formula with integer rounding at documented boundaries.
- Provide a manual battle-state calculator covering builds, enemy defenses, buffs/debuffs, fields, passives, and grid.
- Emit all eleven random rolls (0.90 through 1.00).
- Reproduce a small golden set of PoMaTools results.

**Exit condition:** representative physical, special, sync, max, buddy, multi-hit, and AoE cases match trusted references.

## Slice 1 — team damage explorer

- Select one focal pair and search all eligible two-partner combinations.
- Resolve team/master/arc skills, circles, weather, terrain, zones, rebuff, Next effects, and sync buffs.
- Filter by the existing SyncPairsTracker roster export.
- Rank by maximum hit, first-sync damage, fixed-turn total, or expected total.
- Show the required setup and causal breakdown for every result.

## Slice 2 — move-order planner

- Represent combat as a state-transition system.
- Enforce move gauge/points, sync countdown, conditions, transformations, durations, target state, and once-per-battle effects.
- Start with beam search, then add branch-and-bound and transposition caching.
- Return the best sequence, near-optimal alternatives, and RNG sensitivity.

**Exit condition:** engine replay reproduces the score and every action is legal.

## Slice 3 — battle-specific optimization

- Model enemy teams, scripts, passives, phases, HP bars, weaknesses, parameters, and stage rules.
- Optimize clear probability, damage before wipe, remaining HP, or resource use.
- Add scenario presets for major game modes as data permits.

## First-slice non-goals

- Pixel-perfect cloning of PoMaTools.
- Scraping on every app load.
- Executing natural-language passive descriptions as if they were exact rules.
- A global “best pair” score without an enemy and optimization horizon.
