# Codex mechanics worker (frozen)

An older worker that let an OpenAI Codex model write decoder and engine code for unread passives, each family in its own Git worktree. New passives are
handled with specs: [MECHANIC-SPEC.md](MECHANIC-SPEC.md). It still runs, but isn't extended. What to know before touching it is in
[AGENTS.md](../AGENTS.md); the long guide with every option is in this file's history before December 29, 2026.

| Command | |
| --- | --- |
| `npm.cmd run mechanics:queue` | Lists unread passive families of the current Gym Battle's pairs, most shared first. No key, no model. **Also used for specs.** |
| `npm.cmd run mechanics:agent` | Works on one family, or up to `--max-families`, and leaves the change in its own checkout |
| `npm.cmd run mechanics:batch` | Several groups one after the other, merging what passes. `--dry-run` shows the groups |
| `npm.cmd run mechanics:batch:status`, `mechanics:context` | What a batch did, and what a session was given |
| `npm.cmd run mechanics:merge` | Merges a finished checkout |
| `npm.cmd run mechanics:reference` | Fetches PoMaTools' passive models; `mechanics:reference:refresh` fetches them again. **Also used for specs.** |

- The pairs come from `../GVGPlanner/exports/gvg-challenge.json`, or from `--snapshot <file>`, or name them: `--pair "Drayton" --pair "084|0025|2"`.
- The worker needs `OPENAI_API_KEY` in `.env`, which costs money per run. `--max-minutes` and `--max-tokens` limit it.
- The simulator's **Active mechanics › Run agent for team** starts the same batch, only with the local server.
- `.mechanics-agent/` holds its sessions, branches, questions and answers. Never delete or rewrite it: the spec writer reads `.mechanics-agent/answers/` as
  confirmed rules.
