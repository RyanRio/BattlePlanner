# Insult to Injury

Passive 13013801 applies a personal additive move-power boost based solely on the
target's lowered Defense rank. Ranks 0, -1, -2, -3, -4, -5, -6 yield respectively
0%, 5%, 10%, 15%, 20%, 25%, 30%. Raised ranks contribute zero; scaling saturates
at six lowered ranks. This is not a Defense buff, a team effect, or a sync boost.

Calculator reference model 13013801 supplies PowerBoost, Move scope,
SingleStatScaling, opponent Defense, lowered direction and applyToParty false.
The zero boost.value is a placeholder. Focused local app.js inspection of
getPassiveMultipliers, getPassiveScalingMultiplier, SINGLE_STAT_MOVE_MULTIPLIERS
and resolvePassiveSum establishes the dynamic lookup and additive grouping.
The local research-guide.md was consulted. These are calculator observations,
not independent proof of game behavior; no upstream code is copied.

- Models: https://pomatools.site/data/generated_passive_models.json
  SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
- Bundle: https://pomatools.site/assets/index-C82dByet.js
  SHA-256 56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54
- Supplied snapshot fetched at 2026-10-04T05:49:35.817Z.

The reusable total-stat-rank-scaled-damage-boost now accepts move or sync scope.
A singleton stats array implements this skill through the existing evaluator.
Its decoder requires the verified ID, name, complete description and no children.
Existing user-only stat-rank-scaled-damage-boost and boolean damage-boost remain
unchanged. The existing generic grid passive-reference activates the effect only
for the selecting user; this source specifies all user moves, not a bound move.

Regression fixtures use only the four supplied relevant pairs, isolating their
unrelated passives. Both physical and special fixture moves exercise every rank,
unrelated ranks, missing/nonfinite ranks, saturation, scope, additive stacking,
grid activation and personal targeting. Decoder tests reject extra clauses,
unverified IDs, children and changed targets/stats/scope. Validation tests cover
the new scope and invalid parameters. Power Play's old rejection of move scope
was replaced with max scope because move is now an executable parameter.
Controller test execution and catalog regeneration are pending.
