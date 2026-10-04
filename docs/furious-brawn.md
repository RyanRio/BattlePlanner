Furious Brawn (13013401) uses the existing `stat-rank-scaled-damage-boost`
mechanic: user Attack, raised ranks, move scope, additive multipliers
`[0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3]`.

The supplied full description specifies personal move power scaling without a
category restriction. PoMaTools model 13013401 has personal Move PowerBoost,
SingleStatScaling, and no stat buff. Its zero boost value is a placeholder.
Focused inspection of `getPassiveScalingMultiplier` confirmed positive user
Attack ranks index `SINGLE_STAT_MOVE_MULTIPLIERS`, capped at six; zero/negative
ranks contribute zero. `isScopeMatch` excludes sync and max attacks, while
`resolvePassiveSum` combines this power boost additively. These observations are
calculator reference evidence, not independent proof of game behavior.

Snapshot fetched 2026-10-04T05:49:35.817Z:

- Model: https://pomatools.site/data/generated_passive_models.json
  SHA-256: d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
- Bundle: https://pomatools.site/assets/index-C82dByet.js
  SHA-256: 56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54

The decoder requires the verified ID, name, full description and empty child
list; altered and compound clauses remain unsupported. No engine, validation,
or UI extension is needed. Regression fixtures cover only supplied relevant
pairs 10102900000, 10327000000 and 10302000002, with isolated grid selection,
physical/special moves, replay ranks, self-only activation, sync exclusion,
no stat buff and additive stacking. Synthetic category variants isolate scope.

Tests and catalog regeneration are pending local controller verification.
