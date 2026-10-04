# Rebuff Reducing Hit (Weakness)

Passive 17063101 is decoded from the complete supplied description into
`first-attack-target-rebuff`: attack target, target weakness type, minus one rank,
once per owner per battle. No pair-name exceptions are used.

The existing entry-only `type-rebuff-change` and `entry-type-rebuff` cannot
represent this trigger or dynamic target type. `first-attack-field` supplies the
closest successful-attack and usage precedent, but its effect is a field.

`applyActionWithTeamTriggers` accepts an explicit opponent context. It returns
the target's updated rebuff snapshot without mutating the caller's enemy ranks.
The simulator commits that snapshot to its existing shared enemy state; later
damage calculations therefore use the new rebuff. Failed attacks, ally-targeted
variants, status moves, trainer moves, sync moves and other owners do not consume
the effect. Independent owners stack; duplicate references share an activation.
The existing rebuff range of minus three through plus three is retained.

An unknown weakness is rejected rather than replaced with the move's type.
Opponent snapshots are keyed by target ID. The simulator retains its existing
single shared enemy representation; this change does not infer separate rules
for multi-target hits. The successful-hit transition follows the engine's
existing post-action trigger order. The supplied evidence does not establish
additional within-hit timing or special handling for multi-target attacks.

Evidence: the supplied base-passive description for 17063101 specifies the
target, weakness type, rank, successful attack trigger and battle limit.
The supplied PoMaTools observation lists model 17063101 as null and no scaling
tables; it supplies no additional execution rules or coefficients.

Reference: https://pomatools.site/data/generated_passive_models.json
(SHA-256 `d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756`).

Regression tests cover decoding negatives, parameter validation, numerical
rebuff states, activation and nonactivation, target/type scope, immutable state,
stacking, caps and battle reset. Checks and catalog regeneration are left to
the controller.
