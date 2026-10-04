# Furious Brain

Passive 13014901 maps to the existing `stat-rank-scaled-damage-boost`:
user, specialAttack, raised, move scope, table `[0,0.05,0.1,0.15,0.2,0.25,0.3]`.
There are no child effects in the supplied source. This is a personal additive
power boost, not a stat buff; nonpositive ranks give zero, ranks saturate at six,
and sync attacks are excluded. No execution, validation or UI extension is needed.
Decoder guards require the verified ID, name and entire description, rejecting
unverified variants, changed clauses and children rather than dropping behavior.

Calculator reference snapshot fetched 2026-10-04T05:49:35.817Z:

- Model 13014901: https://pomatools.site/data/generated_passive_models.json
  SHA-256 `d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756`.
  `PowerBoost`, personal `Move`, `SingleStatScaling`, self Sp. Atk raised;
  `boost.value: 0` is a dynamic placeholder and `isStatBoost: false` excludes a buff.
- Bundle: https://pomatools.site/assets/index-C82dByet.js
  SHA-256 `56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54`.
  Focused observations of `getPassiveMultipliers`, `getPassiveScalingMultiplier`,
  `SINGLE_STAT_MOVE_MULTIPLIERS`, and `resolvePassiveSum` establish scope filtering,
  positive-rank table indexing capped at six and additive power grouping.

These are calculator observations, not independent proof of all game behavior.
The local research guide was read; upstream implementation was not copied.

`tests/furious-brain.test.ts` covers decoder guards, override validation and grid
resolution through replay damage evaluation for relevant pair IDs 10008410000,
10004000001, 10089000003 and 10357100000. Their special moves are isolated with
100 base power; synthetic physical category variants verify general move scope.
Independent expected powers are 100, 105, 110, 115, 120, 125 and 130. Tests also
cover negative ranks, saturation, unrelated user/ally ranks, unselected grids,
sync exclusion, unchanged attacking stats and additive stacking (30% + 20% = 50%).

Tests and catalog regeneration are pending local controller verification. Neither
was executed in this workspace.
