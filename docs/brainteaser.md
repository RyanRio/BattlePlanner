# Brainteaser

Passive 13013901 decodes to the existing target `total-stat-rank-scaled-damage-boost` with move scope and only `specialDefense`. Target Sp. Def drops from zero through six supply additive power boosts of 0%, 5%, 10%, 15%, 20%, 25%, and 30%. Positive or absent ranks contribute zero. This personal effect applies to physical and special moves, excludes sync attacks, and requires the user's selected grid when granted by a grid node.

The supplied description states the target stat, direction and personal move scope. PoMaTools model 13013901 supplies `PowerBoost`, `Move`, opponent Sp. Def decrease and `SingleStatScaling`; its zero boost value is a dynamic placeholder. Focused bundle observations of `getPassiveScalingMultiplier` and `resolvePassiveSum` establish the move table, negative-rank magnitude capped at six, and additive grouping. These are calculator observations, not independent proof of additional game rules.

Reference snapshot fetched 2026-10-04T05:49:35.817Z:

- https://pomatools.site/data/generated_passive_models.json — SHA-256 `d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756`.
- https://pomatools.site/assets/index-C82dByet.js — SHA-256 `56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54`.

Regression coverage uses pairs 10158900000 and 10011100000, every rank, wrong stats/direction, absent/nonfinite ranks, personal grid activation, sync exclusion, additive stacking and decoder rejection of extra clauses or changed identity. Tests and catalog regeneration are left to the controller.
