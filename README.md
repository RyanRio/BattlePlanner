# BattlePlanner

Local-first damage calculator and battle-sequence planner for Pokémon Masters EX.

The project is deliberately split into three layers:

1. **Data ingestion** preserves raw source material and converts it into a versioned, language-neutral schema.
2. **Rules engine** calculates an auditable damage range from an explicit battle state.
3. **Planner** searches legal three-pair teams and move sequences under gauge, countdown, duration, and usage constraints.

This is an independent tool. Upstream sites are research references and validation targets, not runtime dependencies.

## Current status

The repository now imports 660 structured sync pairs, joins SyncPairsTracker roster IDs and move levels, validates the move-level grid cap (`60 + 2 × move level`, up to 70), resolves max-level Team Skills, and evaluates a team-aware attack with a replayable rounding trace. A deterministic grid beam search can rank legal builds; it reports when pruning means the result is not proven globally optimal.

Grass reports read editable build and gear preconditions from `config/grass-3v3.json`. See `docs/CONFIGURATION.md`; pair overrides can also import selected sync-grid cells directly from PoMaTools share links.

Run `npm.cmd run dev` for the local stateful battle simulator. It supports a Teambuilder with reusable sync pair builds and teams that follow shared build updates, PoMaTools grid links, action-by-action damage previews, explicit chance-proc choices, persistent battle state, a cumulative timeline, and undo. See `docs/SIMULATOR.md`.

Refresh pair data, regenerate the supported mechanics catalog, and run compilation plus tests from PowerShell:

```powershell
npm.cmd run update:data
```

Pair data comes from Brybry's copy of the game data: moves, passives, stats, grids, Superawakening and in-battle forms. Pair ids stay SyncPairsTracker's; a pair it does not list yet gets the id its numbering gives, and the import stops if any pair's id would change. `data/normalized/pair-catalog.json` is the pair list GVGPlanner builds its catalog from.

The command stops if any step fails and does not start the dev server. New mechanic families still require decoder/engine support; review `data/normalized/structured-import-report.json` and `data/normalized/mechanics-import-report.json` after refreshing. Run `npm.cmd run dev` separately when ready to use the simulator.

Use `npm.cmd run mechanics:queue` to inventory unsupported passive families for the current GVG's curated pairs. `npm.cmd run mechanics:spec` writes mechanic specs for them with Claude sessions on your Claude plan; see [docs/MECHANIC-SPEC.md](docs/MECHANIC-SPEC.md). The older Codex worker (`mechanics:agent`, [docs/MECHANICS_AGENT.md](docs/MECHANICS_AGENT.md)) is frozen.

Run the older research snapshot refresh from PowerShell:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ./scripts/fetch-research-sources.ps1
```

See [docs/ROADMAP.md](docs/ROADMAP.md) for delivery slices and [docs/OPEN-QUESTIONS.md](docs/OPEN-QUESTIONS.md) for mechanics that need validation.

## Design principles

- Every result includes assumptions and a calculation trace.
- Raw files remain immutable; normalized data is reproducibly generated.
- Mechanics use stable IDs and structured effects, never localized display text as logic.
- Unknown mechanics are represented explicitly rather than silently approximated.
- “Maximum damage” always states its horizon, enemy, upgrades, grid, gear, and RNG policy.

## Legal / attribution note

Pokémon and Pokémon Masters EX are owned by their respective rights holders. Research snapshots are retained for private interoperability analysis with source URLs and timestamps. Before publishing or redistributing copied data/assets, review each source's terms and replace snapshots with a user-run importer where appropriate.
