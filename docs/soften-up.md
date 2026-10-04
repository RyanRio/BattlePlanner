Soften Up 1 (18050901) decodes to `guaranteed-critical` with `scope: sync`.
The user explicitly confirmed that Soften Up guarantees a sync critical hit and
that +3 critical rate alone does not guarantee a sync critical hit. This is the
behavioral evidence; unspecified probabilities and exceptions are not inferred.
The simulator's boolean critical state represents the selected critical outcome,
not a probability calculation. Without an explicit guarantee, sync replay uses
the noncritical outcome even at +3 critical rate.

The local raw description resolves `p999510` to the supplied description:
“Critical hits land more easily when the user attacks with a sync move.”
Only the confirmed ID, rank, complete description and empty child list decode.
Other ranks and compound descriptions remain unsupported.

The supplied PoMaTools model for 18050901 is null, with no scaling tables.
The local `data/raw/upstream/pomatools-reference/research-guide.md` was read.
Reference: https://pomatools.site/data/generated_passive_models.json,
SHA-256 `d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756`.
This snapshot does not independently establish Soften Up's behavior; no upstream
calculation symbols or coefficients were used and no upstream code was copied.

`evaluateAttack` resolves scoped guarantees before critical-hit boost conditions.
Base and selected grid passives share this evaluation; move-bound grid references
are included only for their specified move. `evaluateActionDamage` no longer
assumes +3 critical rate guarantees sync critical hits. Validation and developer
language documentation accept sync and move-and-sync scopes.

`tests/soften-up.test.ts` covers activation, exclusion, targeting, grid binding,
critical-rate behavior, explicit critical selection, boost ordering, duplicate
guarantees, existing scope compatibility and strict decoding/validation.
Controller test execution and catalog regeneration are pending.
