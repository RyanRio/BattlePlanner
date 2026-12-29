# BattlePlanner

Damage engine, battle simulator and rotation search for Pokémon Masters EX. [GVGPlanner](https://github.com/RyanRio/GVGPlanner), a planner for Pasio Gym Battles, uses it on its website and in its Discord bot; here it runs on its own as a local simulator.

- **Engine**: damage of any move of a three-pair team in a given battle state, with its assumptions and a trace. All sync pairs of the game, with grids, gear, Team Skills, Superawakening and in-battle forms.
- **Simulator**: play a battle move by move, with undo, saved builds and PoMaTools grid links.
- **Search**: the best move order and grids for a team, and the best third pair for two others.

## Start

```powershell
npm.cmd install
npm.cmd run dev          # the simulator, normally http://localhost:5173
npm.cmd run check        # types and tests
npm.cmd run update:data  # after a game update: new data, catalogs, then the checks
```

`check` needs the raw game data that `update:data` fetches. Without it about 11 tests fail.

## Documentation

| For | Read |
| --- | --- |
| Where things are, where the data comes from | [ARCHITECTURE.md](docs/ARCHITECTURE.md), [DECISIONS.md](docs/DECISIONS.md) |
| Game rules Ryan confirmed, and what is only assumed | [USER_CONFIRMED_RANK_RULES.md](docs/USER_CONFIRMED_RANK_RULES.md), [OPEN-QUESTIONS.md](docs/OPEN-QUESTIONS.md) |
| The damage formula | [DAMAGE_ENGINE.md](docs/DAMAGE_ENGINE.md), checked in [POMATOOLS_COMPARISON.md](docs/POMATOOLS_COMPARISON.md) |
| Which passives and boss effects are read | [DAMAGE-COVERAGE.md](docs/DAMAGE-COVERAGE.md) |
| Teaching it a new passive | [MECHANIC-SPEC.md](docs/MECHANIC-SPEC.md), [POMATOOLS_MECHANIC_REFERENCE.md](docs/POMATOOLS_MECHANIC_REFERENCE.md) |
| Gear | [GEAR.md](docs/GEAR.md) |
| The simulator | [SIMULATOR.md](docs/SIMULATOR.md) |
| Searching rotations | [ROTATION-SEARCH.md](docs/ROTATION-SEARCH.md) |
| Older tools | [CONFIGURATION.md](docs/CONFIGURATION.md) (grass challenge reports), [MECHANICS_AGENT.md](docs/MECHANICS_AGENT.md) (frozen Codex worker) |

Pokémon and Pokémon Masters EX belong to their respective rights holders. Raw downloads stay out of this repository; check a source's terms before redistributing its data.
