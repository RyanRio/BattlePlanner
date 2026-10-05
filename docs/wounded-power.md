Wounded Power 3 (13018803) and 9 (13018809) map to existing `damage-boost`, with move scope, self targeting, additive 0.3/0.9 and a new `user-hp-below-full` condition.

Calculator reference models use `HPDecreased`; the focused local calculation checks user HP percentage below 100. The boosts are fixed, not proportional to missing HP. These observations are calculator references, not independent game verification.

Sources supplied with the task:
- https://pomatools.site/data/generated_passive_models.json — SHA256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756; models 13018803 and 13018809.
- https://pomatools.site/assets/index-C82dByet.js — SHA256 56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54; HPDecreased predicate.

HP percentage is an explicit per-user input (0–100, default 100), exposed in team setup and passed from planner state to damage evaluation. It remains unchanged across actions: automatic damage, recoil and healing transitions are not inferred. Zero satisfies the reference predicate; this change does not introduce fainting/action eligibility rules. Existing saves without the input retain full-HP behavior.

Regression coverage includes both ranks and relevant pair fixtures, fixed numerical boosts, full/reduced HP boundaries, missing and invalid HP, selected grid activation, self-only move scope, additive stacking, state retention and negative decoder/validation matches. Tests and checks are deferred to the controller; catalog regeneration is also deferred.
