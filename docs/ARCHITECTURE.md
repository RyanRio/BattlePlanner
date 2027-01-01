# Architecture

```text
Brybry's copy of the game data ──> src/importers ──> data/normalized/ (pairs, mechanics, pair list)
data/mechanics/specs/ ───────────────────┘                    │
                                                      src/engine (rules)
                                                              │
                                    ┌─────────────────────────┼──────────────────┐
                              src/ui (simulator)      src/search (rotations)   GVGPlanner (site and bot)
```

| Folder | |
| --- | --- |
| `src/importers` | Fetches and decodes the game data, joins SyncPairsTracker's ids, builds the catalogs |
| `src/domain` | Types: pairs, builds, moves, mechanics, specs, gear, battle state |
| `src/engine` | The rules, as pure functions: stats, damage, passives, state after each action, a battle session with undo |
| `src/search` | The best move order, grids and third pair: [ROTATION-SEARCH.md](ROTATION-SEARCH.md) |
| `src/ui` | The local simulator: [SIMULATOR.md](SIMULATOR.md) |
| `src/development` | The spec writer, the frozen Codex worker and the comparison with PoMaTools |
| `src/scenarios`, `src/report`, `src/config` | The grass damage challenge reports: [CONFIGURATION.md](CONFIGURATION.md) |

## Rules for the code

- The engine has no browser, framework or Node dependency: GVGPlanner's site, workers and bot load it.
- Text is never executed. A passive or move effect becomes a typed mechanic, from the decoder or from a spec; anything else stays `unsupported` with its
  text, and the result says so.
- Every damage result has its assumptions and a trace that can be replayed.
- Rules that several callers need live in the engine: which moves a pair has now, what replaces a move, how often it can be used. A caller that
  works that out itself gets it wrong for the next pair.
- Chance effects are choices, never assumed.
- `src/engine/battle-session.ts` is the way in: start, preview, commit, undo and export. The simulator, the search and GVGPlanner all use it.

Why it is built like this: [DECISIONS.md](DECISIONS.md).

## Pair ids

A pair's battle data has Brybry's trainer id (`10021900001`). Rosters and GVGPlanner use SyncPairsTracker's (`065|0145`), kept as `trackerPairId`. Names are
never keys. The import stops if any pair's id would change.

## Builds

- Move level sets the power of moves and which grid cells are open. Energy is `60 + 2 × move level`, 62 to 70.
- A cell needs an active neighbour. Free cells do too, so they turn on only once a path joins them to the center (`connectedGridCells`).
- Team Skills are always at level 4: a theme counts when two pairs share it, and each pair adds its own role's bonus.

## Data

`npm.cmd run update:data` fetches Brybry's data to `data/raw/` (not in Git), rebuilds `data/normalized/`, which is committed, and runs the checks. It stops at
the first step that fails. Then look at `data/normalized/structured-import-report.json` for what changed, and at `npm.cmd run mechanics:queue` for passives that
nothing reads yet. In GVGPlanner, `npm.cmd run battleplanner:update` does all of it and pins the result.

A copy without `data/raw/`, such as a new cloud session, can't rebuild the catalog, and about 10 tests that need it fail there. Where pokemon.brybry.ch is reachable,
`fetch:brybry` gets it; the import also needs SyncPairsTracker's `syncpairs.json`.

| Source | Used for |
| --- | --- |
| [Brybry](https://pokemon.brybry.ch/masters/duo.html) | Pairs, moves, passives, grids, forms, gear |
| SyncPairsTracker | Pair ids already in use |
| [PoMaTools](https://pomatools.site/#/sync) | Reference for formulas and passive values, never copied code: [POMATOOLS_COMPARISON.md](POMATOOLS_COMPARISON.md), [POMATOOLS_MECHANIC_REFERENCE.md](POMATOOLS_MECHANIC_REFERENCE.md) |
| [Formula research](https://www.reddit.com/r/PokemonMasters/comments/fva3eb/damage_calculation_formularevamped_a_guide_and/), [Bulbapedia](https://bulbapedia.bulbagarden.net/wiki/Pok%C3%A9mon_battle_%28Masters%29) | Cross-checks |
