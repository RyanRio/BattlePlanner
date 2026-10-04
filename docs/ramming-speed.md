# Ramming Speed

Passive 13012301 scales the user's ordinary move power with the user's raised
Speed rank. It does not raise Speed, affect allies, or power up sync moves.
The complete imported description has no trigger, chance, duration or child effects.
Decode only the verified ID/name and complete description; changed clauses remain unsupported.

The reusable `stat-rank-scaled-damage-boost` mechanic now accepts `stat: speed`.
Use `scope: move`, `subject: user`, `direction: raised` and the literal table
`[0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3]`. Zero and negative ranks give no boost;
positive ranks cap at six. This boost adds to other power boosts. It applies to
physical and special ordinary moves and is separate from offensive stat ranks.
Grid passive references resolve through the existing grid selection path.
No specific-move binding is present in this family's source model or description.

Replay forwards the acting pair's Speed rank into attack evaluation. Direct
scenarios and older saved loadouts without Speed default to zero. The setup UI
allows Speed ranks and preserves them in saved loadouts and replay snapshots.
Existing Attack and Sp. Atk scaling retain their parameters and behavior.

## Evidence

The local raw description maps `13012301` to description part `p999585`, which
matches the supplied English description. The local PoMaTools research guide
was read; its historical statement that no dynamic mechanic exists is superseded
by this checkout's Attack/Sp. Atk scaling implementation.

PoMaTools model **13012301** specifies `PowerBoost`, `Move`, no party targeting,
Speed/self/raised and `SingleStatScaling`. `boost.value: 0` is a dynamic
placeholder, and `statBoost.isStatBoost: false` excludes a Speed buff.
Focused local bundle inspection shows `getPassiveMultipliers` delegates to
`getPassiveScalingMultiplier`; its single-stat branch selects
`SINGLE_STAT_MOVE_MULTIPLIERS`, reads the named user's rank, ignores ranks in
the wrong direction and caps at six. `isScopeMatch` distinguishes Move from
Sync and Max. `resolvePassiveSum` groups this PowerBoost additively.
This is calculator reference evidence, not independent proof of every game rule.
The implementation is independent; no upstream implementation was copied.

- Model URL: https://pomatools.site/data/generated_passive_models.json
  SHA-256: `d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756`
- Bundle URL: https://pomatools.site/assets/index-C82dByet.js
  SHA-256: `56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54`
- Supplied snapshot fetched: `2026-10-04T05:49:35.817Z`.

Regression tests use relevant Barry/Heracross and Holiday Lillie/Primarina
fixtures with isolated grid effects and explicit numerical powers for every
rank. They cover unselected grids, negative/missing ranks, rank capping,
independent offensive/ally ranks, sync exclusion, additive stacking, override
validation, compound-clause rejection and loadout persistence. Brainpower and
Haymaker's old assertions rejecting Speed are replaced with HP rejection:
Speed is now executable, while HP remains invalid. Controller test execution
and catalog regeneration are pending.
