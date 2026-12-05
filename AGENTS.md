# BattlePlanner — notes for Codex

Read `CLAUDE.md` first; its principles apply to every agent.

## Follow-up for Codex: the Codex mechanics worker is frozen

As of 2026-12-03 the main mechanics workflow is **mechanic specs** written by Claude sessions
(`npm.cmd run mechanics:spec`, see `docs/MECHANIC-SPEC.md`). The Codex SDK worker
(`mechanics:agent`, `mechanics:batch`, `mechanics:merge`, the simulator's **Run agent for team**) still works
on its own terms, but it has not been updated for specs. When you next work on it:

1. **Prefer specs over decoder code.** A family that combines existing building blocks should become
   `data/mechanics/specs/<family>.json`, validated by `validateMechanicSpec` in `src/domain/mechanic-spec.ts`,
   not a new `TypedMechanic` kind plus regex in `decode-mechanics.ts`. Only add engine code for a missing
   building block, then extend the spec vocabulary, validator and interpreter (`runSpecTriggers` in
   `src/engine/battle-state.ts`, spec modifiers in `src/engine/scenario.ts`) together.
2. **Skip families that already have a spec.** `import:mechanics` lets specs outrank the decoder, so a regex
   decode for a spec'd passive is dead code.
3. **Keep the ledgers readable.** `.mechanics-agent/` sessions, branches and answers stay as they are; answers in
   `.mechanics-agent/answers/` are also fed to the spec writer as user-confirmed rules.
4. The spec writer's own state is in `.spec-agent/` (gitignored): `pending/` (questions and missing building
   blocks for the user), `failed/`, `rejected/`, `runs.jsonl` (usage per session).
