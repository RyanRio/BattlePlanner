# Power Play reference and implementation

Passive 16014201 is decoded only for its complete supplied description, matching ID/name and no children. The reusable `total-stat-rank-scaled-damage-boost` adds a sync power bonus from the sum of negative target ranks. Raised ranks do not cancel lowered ranks. Missing ranks default to zero. The literal 19-entry table saturates at total 18 (120%); it is not interpolated. HP is excluded; the reference includes Attack, Defense, Sp. Atk, Sp. Def, Speed, accuracy, evasiveness and critical rate. This membership is a calculator reference observation, not independent confirmation of game rules.

Existing `stat-rank-scaled-damage-boost` remains user single-stat scaling; `damage-boost` remains fixed conditional scaling. Neither could execute this family alone. Enemy setup now exposes all contributing ranks, preserves Attack/Sp. Atk at simulator startup and passes them through the existing enemy context/replay snapshots. No new debuff-producing skills or chance guarantees are inferred. Existing selected outcomes still control probabilistic debuffs; other target ranks can be set explicitly in setup.

Read `data/raw/upstream/pomatools-reference/research-guide.md`. Model 16014201 has PowerBoost, Sync scope, target/lowered TotalStatScaling. Its zero boost.value is a dynamic placeholder. Focused bundle observations: STATS, getPassiveScalingMultiplier, getPassiveMultipliers and resolvePassiveSum establish rank membership, directional sum, table saturation and additive grouping.

- Models: https://pomatools.site/data/generated_passive_models.json — SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756.
- Bundle: https://pomatools.site/assets/index-C82dByet.js — SHA-256 56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54.

Tests cover complete-description rejection, validation, each aggregate index, each contributing rank, positive-rank nonactivation, saturation, missing/invalid ranks, sync-only activation and additive stacking using the relevant Sygna Suit Leaf pair. Tests and catalog regeneration are pending controller verification; no tests were executed in the sandbox.
