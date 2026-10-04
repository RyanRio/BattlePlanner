Opp Rebuff team move boosts
==========================

Passives 16017702 and 16017703 decode to `damage-boost`, move scope,
all-allies targeting, additive 0.2 and 0.3 respectively, with the reusable
`target-rebuff-lowered` condition. Any negative target Type Rebuff activates
the condition, even for a type unrelated to the attack. Multiple negative
types and deeper reductions do not increase this fixed boost. Sync attacks
are excluded. Extra clauses, children, mismatched names and unknown ranks
remain unsupported. Existing selected-grid move bindings are preserved.

Execution reads effective enemy ranks, resolving existing opponent entry
rebuff changes before evaluating conditions. The same effective ranks drive
ordinary attack-type rebuff damage scaling. This condition does not introduce
new rebuff application triggers or opponent runtime state.

Calculator reference: supplied models 16017702/16017703 have PowerBoost,
Move, applyToParty, Rebuff-any and fixed values 0.2/0.3. Their inactive
statBoost field is not an Attack buff. No scaling table is required.
https://pomatools.site/data/generated_passive_models.json
SHA-256: d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756

Focused local bundle observations: checkCondition's Rebuff branch tests any
negative target rank; getPassiveMultipliers gates the fixed value;
resolvePassiveSum adds ordinary PowerBoost values.
https://pomatools.site/assets/index-C82dByet.js
SHA-256: 56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54
These are calculator observations, not independent proof of game behavior.

Regression fixtures use only Arc Suit N, Brassius and Larry from the supplied
relevant pairs. Verification and catalog regeneration are pending with the
local controller; tests have not been executed in the sandbox.
