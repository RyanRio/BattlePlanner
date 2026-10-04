# Brainpower (16014401)

The full supplied description scales the user's sync power with raised Sp. Atk.
It decodes to the existing `stat-rank-scaled-damage-boost`: sync scope, user
subject, specialAttack stat, raised direction, and additive values
`[0, 0.17, 0.33, 0.5, 0.67, 0.84, 1]`. No stat buff, chance, duration or
additional effect is stated. Extra clauses and child effects remain unsupported.

Calculator reference model 16014401 uses PowerBoost, Sync and SingleStatScaling,
with self Sp. Atk raised. Its zero boost.value is a dynamic placeholder and
statBoost.isStatBoost is false. The local research guide and focused bundle
inspection during planning established that getPassiveMultipliers delegates to
getPassiveScalingMultiplier, which reads the named rank, ignores negative ranks,
caps at six and indexes SINGLE_STAT_SYNC_MULTIPLIERS. resolvePassiveSum groups
this boost additively. These are calculator observations, not independent proof
of game behavior. Implementation uses existing BattlePlanner execution.

Snapshot fetched 2026-10-04T05:49:35.817Z:

- https://pomatools.site/data/generated_passive_models.json
  SHA-256: d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
- https://pomatools.site/assets/index-C82dByet.js
  SHA-256: 56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54

Regression tests use relevant Diantha & Gardevoir with isolated passive inputs,
cover every rank, wrong-direction ranks, cap, ordinary-move exclusion, Attack
independence and additive stacking. Decoder and override-validation tests cover
the entire description, apostrophes and invalid parameters. Existing Haymaker
tests are unchanged. Tests and catalog regeneration await controller verification.
