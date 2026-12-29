# BattlePlanner — Claude instructions

`README.md` lists the guides. Read `docs/ARCHITECTURE.md`, `docs/USER_CONFIRMED_RANK_RULES.md` and `docs/OPEN-QUESTIONS.md` before engine work,
`docs/ROTATION-SEARCH.md` before searching rotations, and `docs/MECHANIC-SPEC.md` for mechanics work. New passive families become
specs (`data/mechanics/specs/`, written with `npm.cmd run mechanics:spec`); only missing building blocks need engine code.
The older Codex worker (`docs/MECHANICS_AGENT.md`) is frozen; see `AGENTS.md`.

## Principles (non-negotiable)
- Never execute or approximate prose. Map passives to typed mechanics; unknown clauses stay `unsupported`.
- Every damage result carries assumptions + a replayable trace.
- User-confirmed game rules (`.mechanics-agent/answers/`, `docs/USER_CONFIRMED_RANK_RULES.md`) outrank inference. If a rule is uncertain, ask the user a short, concrete question naming the pair and skill — don't guess.
- Simulation policy: pure healing and standalone gauge/status passives are intentionally ignored; mixed clauses that touch damage/stats/SMUN stay in scope.

## Environment
- Windows host; use `npm.cmd`. `npm.cmd run check` = tsc + tests. `npm.cmd run import:mechanics` regenerates the catalog after decoder changes.
- `.mechanics-agent/` (gitignored) holds the OpenAI Codex worker's sessions, branches and ledgers. Don't delete or rewrite it; `codex-home/` is Codex SDK state.
- `.spec-agent/` (gitignored) holds the spec writer's context, pending questions, failures and usage log.
- Reads GVGPlanner's current challenge from its export file `../GVGPlanner/exports/gvg-challenge.json` (contract `gvgplanner.challenge.v1`, types in `src/domain/gvg-challenge.ts`). Refresh it in GVGPlanner with `npm.cmd run agent -- challenge-export --remote`. BattlePlanner never connects to GVGPlanner's database.

## Verification
- After decoder/engine edits: `npm.cmd run import:mechanics` then `npm.cmd run check`. A mechanic counts as supported only when the regenerated catalog decodes every variant in its family.
- A cloud copy has no `data/raw/`: `import:mechanics` can't run there and about 11 tests fail for that reason only. Say so instead of calling the check green.

## Documentation
- Write how things are now, in the guide for the subject, together with the code. No receipt per passive: a spec's own evidence, the tests and the pull request hold that.
- A rule Ryan confirms goes in `docs/USER_CONFIRMED_RANK_RULES.md` with its date, an assumption in `docs/OPEN-QUESTIONS.md`.
- `tests/docs.test.ts` checks links, files and npm scripts named in the guides, and that the README lists every guide.
