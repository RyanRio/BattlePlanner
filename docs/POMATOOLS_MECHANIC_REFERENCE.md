# PoMaTools mechanic research

Use PoMaTools as a calculator behavior reference, with independent BattlePlanner
implementations and tests. Its published passive models provide numeric parameters but
are not proof that every clause is simulated correctly. Identify skills by numeric passive
ID, compare the full imported description, and inspect execution for dynamic/special rules.

The local controller downloads a snapshot under
`data/raw/upstream/pomatools-reference/`. `manifest.json` records URLs, retrieval time and
SHA-256 hashes. `passive-models.json` holds `/data/generated_passive_models.json`;
`passive-database.json` holds compound links. `app.js` is the current application bundle
discovered from the site's index, rather than a hardcoded old asset URL.
Raw upstream files are ignored and are not copied into the application or redistributed.

The worker receives only its family's passive models and relevant numeric scaling tables
in both planning and implementation prompts. This guide is also copied to the ignored
snapshot as `research-guide.md` for older worker checkouts. Fetching is done by the local
controller; the worker can inspect these local files without network access.

## Research procedure

1. Look up each passive ID in the supplied `passiveModels`, including all rank variants.
2. Read `effect`, `boost.scope`, `boost.value`, `condition`, party targeting and any extra
   fields. Dynamic effects can have `boost.value: 0`; that does not make them no-ops.
3. For dynamic behavior, search targeted bundle snippets for the condition logic and its
   evaluator. Useful symbols include `getPassiveMultipliers`, `isScopeMatch`,
   `checkCondition`, `getPassiveScalingMultiplier`, `resolvePassiveSum`, and
   `resolveIndependentPassiveMultiplier`. The minified bundle is one very long line:
   use a string search and print a small character window, not an entire matching line.
4. Read the relevant scope/target and modifier grouping. A `PowerBoost` and a
   `DamageMultiplier` can combine differently; a table must not be treated as linear
   interpolation unless execution actually does so. Special handlers need separate study.
5. Cite the passive ID, source URL/hash, named symbols and observed numeric behavior in
   evidence and tests. Implement reusable behavior independently; do not copy upstream code.
6. Missing models, differing descriptions, opaque handlers, incomplete clauses or conflicts
   remain `needs-research`. User clarifications can supply rules PoMaTools does not cover.

## Inertia: investigated on October 3, 2026

Passive ID `16010501` has `effect: PowerBoost`, `boost.scope: Sync`, and
`condition.logic: SingleStatScaling`. Its condition refers to the user's Speed being raised
(the model uses Chinese `速度` for Speed and `自身` for self). `boost.value: 0` is a dynamic
placeholder. The `statBoost` object's `isStatBoost: false` means this is not a Speed buff.

The current `getPassiveMultipliers` delegates this logic to
`getPassiveScalingMultiplier`. That evaluator selects the sync table for sync attacks,
reads the named stat rank, ignores ranks in the wrong direction, caps at six and indexes
the table. `resolvePassiveSum` includes its result with other additive power passives.

| Raised Speed rank | Additive sync power boost |
|---|---|
| 0 or negative | 0% |
| +1 | 17% |
| +2 | 33% |
| +3 | 50% |
| +4 | 67% |
| +5 | 84% |
| +6 | 100% |

Use the snapshot's literal `SINGLE_STAT_SYNC_MULTIPLIERS`, rather than assuming rank/6
or rounding +5 to 83%. This powers up syncs only; it is not the Speed stat multiplier.
The separate ordinary-move single-stat table is 0%, 5%, 10%, 15%, 20%, 25%, 30%.

BattlePlanner currently has a boolean `stat-rank` damage condition and no dynamic stat-rank
boost type. Also, `scenario.ts`'s user stat lookup treats every non-Attack stat as Sp. Atk;
that must be corrected for Speed and Speed must pass from replay state to attack evaluation.
The Inertia implementation therefore needs reusable dynamic rank scaling, validation and
tests for every rank, zero/negative ranks, sync-only scope, stacking with fixed boosts,
and replay Speed independent of Sp. Atk. Other scaling skills may reuse the same machinery
only after their own source model and all clauses are verified.

## Toxic Power: investigated on October 3, 2026

The published models for `13012701`, `13012702`, `13012703`, `13012705` use `PowerBoost`,
`Move` scope, an opponent poison condition and boost values 0.1, 0.2, 0.3, 0.5 respectively.
`checkCondition` explicitly accepts badly poisoned opponents for a poison condition.
These are additive move power boosts of 10%, 20%, 30%, and 50%; sync attacks are excluded.
BattlePlanner can reuse `damage-boost` with `scope: move`, the sourced additive value,
and a poisoned target condition. Cover both poison states, no poison, sync exclusion,
rank variants, stacking and additional-clause rejection in tests.

Primary reference URLs: [passive models](https://pomatools.site/data/generated_passive_models.json)
and [calculator](https://pomatools.site/#/sync). The manifest records the exact bundle URL
used for the above investigation. Refreshing numeric tables does not automatically verify
that future bundle execution still uses them the same way; inspect changed upstream logic.
