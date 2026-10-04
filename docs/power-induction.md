Power Induction 1 (13013701) powers up the owner's ordinary moves only while
Electric Terrain is active. The complete imported description is required; compound
clauses, child references and unverified ranks remain unsupported.

Calculator reference model 13013701 reports PowerBoost, Move scope, value 0.1,
applyToParty false and condition.logic Terrain. This is a fixed additive 10% power
boost, not a stat increase or dynamic table. Reference observations are not independent
proof of omitted game rules.

- Model URL: https://pomatools.site/data/generated_passive_models.json
- Model snapshot SHA-256: d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
- Bundle URL: https://pomatools.site/assets/index-C82dByet.js
- Bundle SHA-256: 56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54
- Snapshot fetched: 2026-10-04T05:49:35.817Z

The local research guide was reviewed. Focused bundle observations of
getPassiveMultipliers, isScopeMatch and resolvePassiveSum confirm Move scope filtering
and additive PowerBoost grouping. checkCondition's Terrain branch compares the named
terrain with the current terrain. Implementation is independent of upstream code.

Existing damage-boost and terrain conditions are reused. Terrain conditions now check
identity; replay propagates active Electric or Grassy Terrain and excludes expired
fields. Override validation and the mechanic language UI expose the supported names.
No pair exceptions or additional rank coefficients are introduced.

Tests isolate the selected grid effect on Red (1996) & Pikachu and Sygna Suit Roxie &
Toxtricity. They expect power 100 without activation, 110 with activation and 130 with
an additional 20% additive boost. Coverage includes other terrain, expiration, sync
exclusion, owner-only targeting, unselected grids, direct scenarios, validation and
compound source rejection. Tests and catalog regeneration await controller verification.
