# Devastation (16012801)

The complete supplied description powers up the user's sync move according to the
target's lowered Sp. Atk. Decode it as `total-stat-rank-scaled-damage-boost` with
sync scope, target subject, lowered direction and singleton `specialAttack` stats.
Existing execution, validation and UI support this representation.

PoMaTools model 16012801 specifies personal `PowerBoost`, `Sync` scope and
`SingleStatScaling`; `boost.value: 0` is a dynamic placeholder, and
`statBoost.isStatBoost: false` excludes a stat buff. Focused local bundle inspection
of `getPassiveScalingMultiplier`, `getPassiveMultipliers`, `isScopeMatch` and
`resolvePassiveSum` confirms target selection, lowered-only ranks, saturation at
six, sync-only scope and additive power stacking. `SINGLE_STAT_SYNC_MULTIPLIERS`
is `[0,0.17,0.33,0.5,0.67,0.84,1]`. This is calculator reference evidence, not
independent proof of game behavior. The local research guide was read.

- Model URL: https://pomatools.site/data/generated_passive_models.json
  SHA-256: `d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756`
- Bundle URL: https://pomatools.site/assets/index-C82dByet.js
  SHA-256: `56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54`

Regression fixtures exercise selected grids on Diantha (10158000000), Summer
Marnie (10245400000) and Sygna Suit Wally (10128100000). They isolate the family
and assert literal sync powers at every rank, non-activation, stat independence,
additive stacking and strict rejection of changed or compound descriptions.
No pair-specific engine exceptions are introduced. Tests and catalog regeneration
remain pending for the local controller.
