# Max Move: Dark Zone

Passive 19063601 decodes to `max-move-field` with Dark Zone. The complete source description specifies application after the user's max move; it does not specify a successful-hit condition or a first-use restriction. Ordinary moves, trainer moves, sync moves and another actor's max move do not activate the owner's mechanic.

Call `applyActionWithTeamTriggers` with an explicitly identified `PlannerAction.kind: 'max'` to record the use. Application occurs after action effects. Duplicate sources apply once per actor/action. Normal zone replacement, refresh, EX interactions and duration extensions reuse the engine's existing field rules. Dark Zone is mapped to type 16 in action damage, using the existing matching-zone multiplier of 1.5. These numerical field rules are inherited engine behavior, not new coefficients derived from the supplied calculator evidence.

This change supplies an explicit max-use action contract; it does not infer max actions from pair names, invent max-move damage, or add max-move records to the catalog. Callers must supply the explicit action kind. Existing build action generation is unchanged.

Evidence: base-passive description for ID 19063601 (family 0163db275f386e28). The supplied PoMaTools observation has `models: null` for ID 19063601 and no scaling tables. It provides no independent confirmation or extra coefficients:

- https://pomatools.site/data/generated_passive_models.json — SHA-256 `d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756`.
- https://pomatools.site/assets/index-C82dByet.js — SHA-256 `56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54` (supplied reference provenance; bundle not consulted for this static field trigger).

Regression tests cover exact decoding and negative matches, activation and actor scope, post-action ordering, repeated use, duplicate sources, duration extension and expiry, field validation, and matching versus nonmatching damage for the owner and allies. Tests and checks are left to the controller.
