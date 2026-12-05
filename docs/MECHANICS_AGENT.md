# Codex mechanics worker (frozen)

New passive families are handled as mechanic specs written by Claude sessions
(`npm.cmd run mechanics:spec`); see [MECHANIC-SPEC.md](MECHANIC-SPEC.md). This Codex SDK worker still
runs as described below but is not being extended; the follow-up for it is in `AGENTS.md`.

## Run from the simulator

Batch startup automatically merges any pending verified commits for the same
selection under the batch lock before rebuilding the queue. Failed or running
attempts still require resolution. Merge conflicts stop the run and preserve the
Git state for resolution; resolved cherry-picks retain provenance so subsequent
runs do not try to apply them again.

Start BattlePlanner with `npm.cmd run dev`, select or create a team, then open
**Active mechanics → Run agent for team**. The local server starts the existing
batch runner for those pairs and displays its output. You can close and reopen
the inspector to reconnect to the current run. One run is allowed per server.
This endpoint is unavailable on static hosting and production preview.

The site defaults to **3 families per prompt** (adjustable from 1 to 5), sharing
context within each workspace. Its default workspace token limit is 2,000,000;
the batch-wide limit remains 3,000,000. Grouping can reduce repeated context,
but uncertain mechanics can hold up an entire group.

For failed attempts with a saved thread, the inspector shows **Resume saved
attempt and merge**, the mechanic name, and cumulative token usage. Set the
token limit above that usage and click Resume to continue the original thread
and partial diff, then merge verified work. Resume operates on the saved task,
regardless of the current group-size setting, and uses the cumulative session
limit rather than the fresh batch-wide cap. After it completes, run the team
batch again for the remaining families.

Research-only results appear as **Research answers needed** in Active mechanics.
The saved-task selector includes historical questions from archived sessions
referenced by the team's ledger, not just the latest workspace. Normal runs skip
unchanged deferred research. **Retry deferred mechanics** explicitly revisits
those families using the current scope policy; it consumes API tokens and may
defer them again. A zero-work batch is not a claim that every mechanic is decoded.
Answer every saved question, then click **Submit answers and continue**. Answers
are retained under `.mechanics-agent/answers` as user-provided game-rule evidence.
The controller starts a fresh batch scoped to that group's original source
families, retries deferred research with those answers, and merges verified work.
This also works after the research-only checkout has been removed. It does not
require guessing rules or silently treating unanswered questions as resolved.

The selection covers each pair's full kit (all grid tiles and Superawakening),
not just the equipped loadout or browser overrides. The queue only schedules
undecoded passive families, includes other-effect families, and retains explicit
scope exclusions. Lucky Skills outside those kits are not part of the pair queue.
The runner uses the local `.env` API key, automatically merges verified work,
and defers research questions without interactive input. Existing failed work
and merge checks can stop the run; details appear in the output. Batch defaults
still cap the run at 60 minutes and 3,000,000 reported tokens, so a finished run
does not guarantee every mechanic was decoded. The inspector refreshes generated
mechanics when opened and after a completed run; **Refresh decoded mechanics**
also reloads them without resetting the team. The summary lists unresolved active
passive names. This count covers the equipped loadout, while the batch queue
covers full kits. Start a new battle to use refreshed mechanics in simulation.


The local worker groups unsupported passive descriptions into reusable families and
prioritizes those shared by the most selected pairs in the current GVG. Selection comes
from GVGPlanner's current challenge: important attackers, rebuff pairs, and every shared
setup category (breaks, support & debuff, off-type, cheer). BattlePlanner reads it from
GVGPlanner's challenge export file, `../GVGPlanner/exports/gvg-challenge.json`, and never
connects to GVGPlanner's database. Refresh that file from GVGPlanner before a run:

```powershell
# in GVGPlanner; drop --remote to export the local Supabase challenge instead
npm.cmd run agent -- challenge-export --remote
```

`--snapshot PATH` reads a different export file.
Stable SyncPairsTracker IDs join selections to BattlePlanner's imported pair catalog.

To process specific pairs independently of the current GVG, repeat `--pair`. Names
resolve against the imported local catalog; exact display names, trainer names,
internal IDs and SyncPairsTracker IDs are accepted. `Neo Champion Dawn` / `NC Dawn`
resolve to `Dawn (Champion)` (and the same aliases work for Lucas). Ambiguous or
unknown names fail before any worker calls. This mode requires no GVG credentials.

```powershell
npm.cmd run mechanics:queue -- --pair "Neo Champion Dawn" --pair "Neo Champion Lucas" --pair "Drayton"
npm.cmd run mechanics:agent -- --pair "Neo Champion Dawn" --pair "Neo Champion Lucas" --pair "Drayton" --max-families 3
```

The same flags work with `mechanics:batch` (including `--dry-run`) and
`mechanics:merge`. Pair selections have their own resumable sessions; repeat the
same selection when checking status or resuming. Do not combine `--pair` with
`--snapshot`. Damage and setup families keep their normal priority;
known non-damage effects remain deferred. The queue covers unsupported families,
so this is not a new audit of already supported passives. The single-worker command
leaves verified changes in its isolated checkout for `mechanics:merge`; batch mode
uses its existing automatic merge workflow.

Prepare the queue without an OpenAI key or model calls:

```powershell
npm.cmd run mechanics:queue
```

After `npm.cmd run update:data`, create a gitignored `.env` in BattlePlanner containing
`OPENAI_API_KEY=...`. Optionally set `OPENAI_MODEL` to an API model available to your
project; the default is `gpt-6.1-sol`. The key is used only by the local worker. It is
never copied to the worker checkout or embedded in the frontend.

Run one family (the default) or a bounded batch:

```powershell
npm.cmd run mechanics:agent
npm.cmd run mechanics:agent -- --max-families 3 --max-minutes 15 --max-tokens 100000
```

For several families in the same prompt/thread, use `--families-per-prompt`:

```powershell
npm.cmd run mechanics:agent -- --pair "Neo Champion Dawn" --pair "Neo Champion Lucas" --pair "Drayton" --families-per-prompt 3 --max-families 12
```

With `--pair`, this starts a batch of up to twelve source families in groups of
three, preserving queue priority. Each group gets a fresh workspace and agent
thread. Its three families share one planning turn, implementation context,
controller check and commit. Groups run sequentially, merge verified work locally,
and remove completed checkouts while retaining branches and session evidence.
Failed groups retain their checkout and stop the batch. Add `--dry-run` to preview
the workspaces without model calls or Git changes.

For forty total families, five per prompt, use `--max-families 40
--families-per-prompt 5`: up to eight workspaces, fewer when the eligible queue is
smaller. `--max-families` counts source families, not workspaces.
`--max-minutes` and `--max-tokens` apply per workspace; `--max-total-tokens` and
`--max-batch-minutes` bound the entire batch. Repairs stay in the group's thread.
Without a pair selection, `mechanics:agent` retains its shared session behavior;
use `mechanics:batch` explicitly for fresh grouped workspaces with GVG selections.
Every passive in the group must pass regenerated catalog checks and regression
tests before it is committed. A group that needs research leaves no code changes
and names the missing evidence; partial groups are not committed. Smaller groups
reduce the chance that one uncertain family holds up the others.

`mechanics:queue` accepts the same grouping and family-limit flags to preview task
IDs without model calls. Saved groups retain their source families and are resumed,
retried or verified using their printed `group-...` ID, without specifying
`--families-per-prompt` again. Retry/resume/verify can discover the active session
by its task ID, or accept an explicit `--session PATH`.
`mechanics:batch` accepts `--families-per-prompt` directly for both pair and GVG
selections. Its default remains one family per workspace.

`--max-minutes` limits each family, including planning and repairs. `--max-tokens` limits cumulative session usage
before each model turn, including cached input; a running turn can exceed it. This is not
a dollar cap. Configure your OpenAI project spending controls separately if needed.
Failed/aborted turns may incur usage that is unavailable in the SDK completion event.

Optional flags:

Pure healing passives intentionally do nothing under the user's simulation policy.
Standalone move-gauge and status-condition passives (including Clearheaded and
Antitoxin) likewise use a persistent `ignored-passive` marker and are skipped
locally, without model calls. Existing decoder/engine primitives remain available
for mixed damage effects and explicit overrides. Mixed damage, SMUN, or stat
clauses stay in scope even if the same skill also heals or mentions gauge/status.
Exclusion audit records remain local and are stripped from worker task payloads.
The local filter may report an omission count; that message is not model activity.
Recognized full leaf descriptions decode to `ignored-healing`, are labeled as
intentionally ignored, and never consume agent tokens researching HP amounts,
thresholds, timing or rounding. This includes First Aid and gradual healing.
Unknown or compound descriptions remain in scope for agent judgment. Mixed skills
that also affect damage, SMUN, stats, resources or other effects must retain those
effects, with research questions where needed. Never claim ignored healing is simulated.
Groups previously deferred because of now-ignored healing can retry their remaining
non-healing members without requiring new external reference evidence.

- In batch mode, `--retry-researched` revisits deferred research families even if
  reference evidence is unchanged, allowing interactive questions. Each family
  is attempted at most once per batch invocation. Failed work still requires
  resume/verification first; verified unmerged work must be merged before batching.

- Research questions are interactive by default in a terminal. The worker asks short
  questions naming the skill and pair, saves your answers as user-confirmed evidence,
  and continues planning/implementation in the same thread. Press Enter to defer
  the whole task. Human answer time is excluded from the worker time limit; the
  overall batch wall-clock limit still includes it. Normal token limits still apply.
- `--no-input`: defer research without prompting, for unattended runs. Noninteractive
  stdin/output also defers automatically and prints the questions. This works with
  both `mechanics:agent` and `mechanics:batch`.

- `--session PATH`: select an existing session for `--retry-family`, `--resume-family`
  or `--verify-family`. Omit pair and GVG selection flags when using this option.
  Without selection flags, these operations find the active saved session containing
  the family ID automatically. If several sessions contain it, choose a path explicitly.
  They never create a new session. Legacy sessions recover the recorded task's pairs;
  new sessions save the complete original selection.

- `--model MODEL`: override the API model.
- `--prepare-only`: create/install/check the isolated checkout without any API calls or key.
- `--env-file PATH`: read the key/model from a different file (environment values take precedence).
- `--gvg-root PATH`: location of GVGPlanner (default `../GVGPlanner`); its `exports/gvg-challenge.json` is read.
- `--new-session`: start from the main checkout's latest code/data, archiving an existing
  session record and preserving its branch and checkout.
- `--retry-family ID`: retry a failed/research family after resolving its unfinished diff;
  the prior attempt record is archived.
- `--resume-family ID`: continue a failed worker's recorded thread with its existing partial
  diff. Only engine/domain/UI, test and documentation changes are allowed. The prior attempt
  is archived; token usage remains cumulative. If the session has exceeded its token limit,
  the runner stops before a model call until a larger `--max-tokens` is explicitly supplied.
- `--verify-family ID`: verify a failed worker's saved patch locally, regenerate its catalog,
  require all passive variants in that family to be supported, and commit only if compilation
  and regression tests pass. This performs no API calls and does not require a key. Use it
  when the implementation is complete but sandboxed test subprocesses were blocked.
- `--snapshot ../GVGPlanner/gym-roster-browser/public/data/rosters.json`: use the static
  browser's curated selection offline. Its recorded timestamp is printed; it may be stale.
  There is no silent fallback from the live database to a snapshot.

The queue includes base passives, grid passive references, additional move effect passives,
Superawakening passives, and compound children. All grid nodes and Superawakening levels
are considered; these are possible builds, not assertions that everyone owns them.

Compound child families include `parentContexts`: named parent records with full
descriptions and decoded mechanics, sibling records, owning pairs and source paths.
The worker compares parent descriptions and evidenced sibling effects before asking
about an unnamed child. It may infer shared component behavior when the sources
support attribution, but must identify the inference and preserve any ambiguity.
It must test execution through the real parent builds, preserve sibling effects,
avoid duplicate parent/child application, and report remaining unsupported clauses.
Existing saved retry/resume tasks have this context refreshed from their checkout's
catalog; standalone missing names/descriptions alone are not a research blocker.
The worker's initial scope is unsupported passive families. Move-text decoding has no
complete unsupported-clause inventory yet and is not claimed as covered by this queue.
An already typed passive can also contain a previously dropped clause; this worker does
not constitute a full correctness audit of existing support.

## Changes and resuming

Each selected scope has a resumable session under `.mechanics-agent/sessions/`. The worker
uses a separate git worktree and branch under `.mechanics-agent/workspaces/`. It snapshots
the current application code, including local uncommitted changes, and imported data;
credentials and other ignored files are excluded. Dependencies install in that checkout.
Later data refreshes in the main checkout do not refresh an existing worker session.

The controller uses an isolated Codex configuration and API authentication, disables
worker network access, and permits workspace writes. It asks the worker to edit only
engine/domain code, simulator UI, tests, and documentation. Before accepting a result, it checks the
changed paths, regenerates mechanics, runs compilation and tests, and checks reported
passive IDs are actually decoded. Successful changes are committed only on the worker
branch. Passing these checks is not independent proof of game-rule accuracy; review
the evidence and tests before incorporating a worker commit.

Verified families and families needing research are skipped on the next invocation.
Failures preserve the diff and stop the batch. Review that checkout before rerunning;
the runner never discards an unfinished diff. The session records thread IDs, completed
turn token usage, returned evidence, and research questions. The SDK also retains local
thread history under `.mechanics-agent/codex-home/`.

Inspect `queue.json`, `worker-queue.json`, and the session file to see coverage and progress.
Review/cherry-pick the individual mechanic commits when ready; the initial baseline commit
only snapshots your existing changes. Nothing is merged, pushed, or deployed automatically.
Keep the main checkout available: git worktrees share its git metadata.

Implementation uses the [OpenAI Codex TypeScript SDK](https://developers.openai.com/codex/sdk).

On native Windows the isolated worker explicitly selects the `unelevated` sandbox,
which requires no administrator setup. Before any family model call, a local sandbox
probe verifies it can read the checkout and write an ignored temporary file. A failed
probe stops before spending API tokens. Worker-reported policy/access failures are
recorded as failures, rather than skipped as game-rule research. Retry a previously
misclassified attempt with `--retry-family ID`; its old record and token usage are retained.
See [Windows sandbox documentation](https://developers.openai.com/codex/windows).
Windows worker instructions use `npm.cmd` rather than the execution-policy-sensitive
`npm.ps1` entry point, and tell the worker to discover ignored raw data explicitly.
Test execution and catalog regeneration run in the local controller after the worker
returns its code and tests; they are not required inside the Windows sandbox, where
Node/esbuild test subprocesses can fail with `EPERM`. A worker's `implemented` result
means ready for those checks, not already verified.
# Planning and automatic repairs

Worker context is kept small by passing family evidence once during planning and using a
short implementation continuation in the same thread. Planning omits existing unsupported
decoder boilerplate and receives at most six example pair identities plus the full relevant
pair count; all passive IDs, descriptions, child IDs and PoMaTools models remain supplied.
Resumes retain their full source prompt to support older sessions. A bounded UTF-8 reader is
copied into each worker's ignored `.mechanics-agent/read-context.mjs`, including old resumed
checkouts. It supports literal snippet searches and line ranges, with a 6,000-character cap,
and clips long minified lines. Workers are instructed to use focused reads, reuse visible
unchanged code, and expand only when correctness requires it. Shell tools remain available;
the read cap does not constrain every shell command or guarantee a particular token saving.

Inspect completed and unfinished batch work with `npm.cmd run mechanics:batch:status`.
This checks worker session records, patch-equivalent commits on main, retained checkouts,
and failure messages rather than treating worker verification alone as a completed merge.
It writes `.mechanics-agent/reports/latest-batch-status.json`. Supply `--ledger PATH` to
inspect a specific batch ledger instead of the most recently modified one.

Export recorded worker context with `npm.cmd run mechanics:context`. The readable file is
`.mechanics-agent/reports/latest-batch-context.md`; use `--family ID` to narrow it or
`--output PATH` for a different destination. It includes recorded runtime instructions,
actual task prompts, evidence, tool calls, tool outputs and visible replies, with character
counts and deduplicated per-response usage. It excludes reasoning/encrypted records and
redacts recognizable API keys and bearer tokens. No credential files or APIs are read.
The trace cannot reproduce invisible tool definitions, platform metadata, compaction or
truncation exactly, so it is not an exact serialized request dump. New attempts also save
the exact controller prompts and output schemas in `contextTurns` before each model turn.

The installed CLI's `turn.completed` usage was observed to contain cumulative thread totals
(despite the SDK declaration describing per-turn usage). The controller now adds only the
increment after each turn and when resuming. Older ledger/session totals remain historical
and may double-count earlier turns; the context report's per-response trace usage is a
better inspection source, including usage from failed turns where recorded. Cached input
is already included in total input and must not be added again. These are token counts,
not a billing estimate.

## Fresh-session batches

Run the full sequential cycle with:

```powershell
npm.cmd run mechanics:batch
```

Preview the next families with `npm.cmd run mechanics:batch -- --dry-run`. The command
pins the current GVG selection, checks main, creates a fresh worker for exactly one family,
verifies it, automatically cherry-picks its verified commit and checks main again, then
removes that clean Git worktree before selecting the next family from updated main.
It retains worker branches, session evidence and a ledger under `.mechanics-agent/batches/`.
Research-only results are saved and their untouched checkouts removed; those families are
skipped in subsequent batches unless new PoMaTools evidence is available. Damage ordering
and non-damage deferral still apply (`--include-other-effects` overrides deferral).

Defaults: five total families, one family per workspace, 1,000,000 tokens per workspace,
3,000,000 tokens per batch, 15 minutes per workspace, 60 minutes per batch, two
verification repairs. Override group size with `--families-per-prompt`, and limits with `--max-families`,
`--max-tokens`, `--max-total-tokens`, `--max-minutes`, `--max-batch-minutes`, `--max-repairs`.
Token budgets are soft between model turns; batch time is checked between families, while
the worker limits its model time. Setup and local checks add time outside the model limit.
The command supports `--model`, `--env-file`, `--snapshot` and `--gvg-root`.

Commit or stash local changes before running. Existing failed/running work or verified
commits awaiting merge must be resolved first. Failures retain the checkout and stop the
batch: resume the saved family or resolve Git conflicts, then merge and check before
restarting. Nothing is pushed. A lock prevents another worker from joining an active batch.
If a process is forcibly interrupted, confirm no worker is running before removing the
stale `.mechanics-agent/batch.lock`. Branches are kept for recovery; cleanup never uses force.

Resume and verification operate on the saved family, even if catalog regeneration has
already removed it from the unsupported queue. A decoder match is not controller
verification. New attempts retain their full source family; older sessions reconstruct it
from the worker catalog and current GVG selection without changing generated data.

PoMaTools reference evidence is loaded automatically when a local snapshot exists. Refresh
it with `npm.cmd run mechanics:reference:refresh`; inspect one skill with
`npm.cmd run mechanics:reference -- --passive-id 16010501`. The controller passes focused
models and relevant numeric tables into both worker turns and copies the ignored snapshot
into existing worker checkouts. Source URLs, timestamps and hashes are preserved in the
attempt's `pomaToolsEvidence`. See [the research guide](POMATOOLS_MECHANIC_REFERENCE.md).

To revisit research-only attempts now that reference evidence is available, run:

```powershell
npm.cmd run mechanics:agent -- --retry-researched --max-families 5
```

This includes eligible `needs-research` families when they have new, nonempty reference
models, alongside unattempted families, using the current damage priority ordering. It
archives previous research results, respects normal family/time/session token limits, and
does not repeatedly retry unchanged evidence. Explicit `--retry-family ID` still works
for a specific family. An already running process receives the new evidence on its next
invocation; no paid model call is made by the reference refresh command.

Cherry-pick all verified commits from the current GVG session into main with:

```powershell
npm.cmd run mechanics:merge
```

Preview with `npm.cmd run mechanics:merge -- --dry-run`. To select an older session,
pass `--session .mechanics-agent/sessions/<session-file>.json`; this also works offline.
The command requires a clean main checkout, applies verified commits in branch history
order, skips already-applied or patch-equivalent commits, then regenerates the mechanics
catalog and runs checks. It never merges baseline snapshots, failed work, or research-only
attempts. No model calls or pushes are made. If a conflict occurs, Git preserves its
sequencer: resolve and run `git cherry-pick --continue`, or `git cherry-pick --abort` to
undo the batch. After manually continuing, rerun `import:mechanics` and `check`.

Normal batches prioritize damage mechanics: direct move/sync power, critical hits, next-hit
boosts and type rebuffs first; offensive stats, enemy defense debuffs, fields, resources,
sync timing, accuracy and inflicted conditions next. Within each tier, families affecting
more current-GVG pairs come first. Source-description heuristics classify priority only;
they never establish game rules or mark mechanics supported. Unknown descriptions remain
eligible after recognized damage effects so unusual offensive mechanics are not lost.
Recognized healing, defensive buffs and condition cures/protection are deferred by default.
Use `--include-other-effects` to include them after damage work, or target a family explicitly
with retry/resume to override deferral. Queue JSON records each family's priority and reason.
An already running batch retains its selection; this ordering applies on the next run.

For a family awaiting game-rule evidence, write your clarification in a UTF-8 text or
Markdown file and pass it with `--retry-family ID --clarification-file PATH` (or
`--resume-family ID --clarification-file PATH` for a failed implementation). For example:

```powershell
npm.cmd run mechanics:agent -- --retry-family d71c894c7c8bd13a --clarification-file .mechanics-agent/quick-cure.md --max-tokens 1500000
```

Choose an explicit cumulative token limit above current session usage. This targets only
the named family. State the confirmed rule, edge cases, and how you know it. The worker
receives the text during planning and implementation as user-confirmed game-rule evidence;
unspecified behavior remains uncertain. The session records the exact text for review and
preserves it when resuming. Do not include API keys or other secrets in clarification files.

Run `npm.cmd run mechanics:agent -- --status` to inspect the current selection's saved
session without a model call. The runner also prints this summary after a batch or failure:
family IDs, statuses, verified commit hashes with review/cherry-pick commands, and resume
commands for failed attempts. Verified commits are listed in implementation order because
later families may depend on earlier ones. Review each commit from main before cherry-picking.
`needs-research` requires additional source evidence and is not eligible for `--resume-family`.
A token limit reached between families requires a regular run with an explicitly higher
cumulative `--max-tokens`; there is no failed family to resume in that case.

Each new family starts with a focused, non-editing planning turn in the same worker thread.
The worker checks existing typed mechanics and relevant decoder/execution snippets first.
It selects `decoder-only` when existing mechanics cover every clause, or `engine-extension`
when simulation behavior is missing. Decoder-only changes are restricted to the decoder,
tests, and documentation by the controller. Insufficient evidence stops as `needs-research`.
Selection remains limited to the current GVG's relevant sync pairs.

The controller regenerates the catalog and runs compilation and tests. Compilation, test,
and incomplete-catalog failures feed diagnostics back to the same thread with its diff
preserved. The default is two repairs per family; use `--max-repairs 0` to disable this or
`--max-repairs N` to change it. Safety, access, process timeout, and branch-history failures
stop immediately. Repairs cannot weaken tests or change TypeScript settings.

All planning, implementation, and repair turns count toward the session token budget.
The controller checks the budget before each model turn; one turn can exceed the limit.
The per-family time limit includes planning and repairs. Session records retain each turn's
usage, the plan, and repair diagnostics. Saved failures can be resumed with
`--resume-family <id>`; the previous diagnostics are included in the continuation prompt.
`--verify-family <id>` still validates a manually fixed saved diff without an API call.
