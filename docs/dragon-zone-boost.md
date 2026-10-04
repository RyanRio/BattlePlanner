Dragon Zone: P-Moves & S-Moves ranks 3 and 5 (13084303, 13084305)
decode into two personal `damage-boost` mechanics: `move` and `sync`,
with additive 0.3 and 0.5 respectively and `{kind: 'zone', zone: 'Dragon'}`.
The decoder checks the ID, rank name, complete description and absence of children.
Extra clauses remain unsupported. There are no chance or duration clauses.

Zone conditions now match the active numeric type against a canonical Pokemon
type name; `any` explicitly matches any active zone. Validation rejects unknown
types and extra condition fields. Replay already excludes expired zone fields.
The skill applies regardless of the user's attack type, independently of the
ordinary Dragon-type zone environment multiplier. Other allies do not inherit it.
Existing additional-move-effect grid bindings remain limited to that move.

Calculator evidence: supplied and local PoMaTools models 13084303/13084305,
`PowerBoost`, `MoveAndSync`, `applyToParty: false`, `condition.logic: Zone`,
fixed `boost.value` 0.3/0.5. No dynamic table is involved.
https://pomatools.site/data/generated_passive_models.json
SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756.
This is calculator reference evidence, not independent proof of all game behavior.
Implementation uses BattlePlanner's `conditionApplies`, `scopeApplies` and
`evaluateActionDamage`; no upstream code was copied.

Tests cover both ranks, full-clause guards, validation, selected grid activation,
self-only application, normal/EX Dragon Zone, Fairy/no/expired zone controls,
expiry, additive stacking and move-bound grids on the two relevant pairs.
Decoded scopes exclude `max`; the existing simulator has no separate Max attack
evaluation path, so no Max execution claim is made. Tests and catalog regeneration
are pending local-controller verification; neither was run in the workspace.
