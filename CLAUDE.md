# BattlePlanner — Claude instructions

Read `README.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, and `docs/OPEN-QUESTIONS.md` before engine work.
For mechanics work also read `docs/MECHANICS_AGENT.md` and `docs/USER_CONFIRMED_RANK_RULES.md`.

## Principles (non-negotiable)
- Never execute or approximate prose. Map passives to typed mechanics; unknown clauses stay `unsupported`.
- Every damage result carries assumptions + a replayable trace.
- User-confirmed game rules (`.mechanics-agent/answers/`, `docs/USER_CONFIRMED_RANK_RULES.md`) outrank inference. If a rule is uncertain, ask the user a short, concrete question naming the pair and skill — don't guess.
- Simulation policy: pure healing and standalone gauge/status passives are intentionally ignored; mixed clauses that touch damage/stats/SMUN stay in scope.

## Environment
- Windows host; use `npm.cmd`. `npm.cmd run check` = tsc + tests. `npm.cmd run import:mechanics` regenerates the catalog after decoder changes.
- `.mechanics-agent/` (gitignored) holds the OpenAI Codex worker's sessions, branches and ledgers. Don't delete or rewrite it; `codex-home/` is Codex SDK state.
- Reads GVGPlanner's current challenge from local Supabase read-only (`--gvg-root ../GVGPlanner`).

## Verification
- After decoder/engine edits: `npm.cmd run import:mechanics` then `npm.cmd run check`. A mechanic counts as supported only when the regenerated catalog decodes every variant in its family.
