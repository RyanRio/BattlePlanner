# First successful move MP and Paldea Circle extension

`1st Move: Restore MP 1` (16021201), on Dawn (Champion) & Palkia and
Lucas (Champion) & Dialga, restores one MP of each move on that move's first
successful use each battle. Failed attempts do not consume the trigger. The
shared action executor stores consumption per actor, mechanic and underlying
move ID (target variants share the same move). Restoration respects the existing
MP cap and grid move binding. It is deterministic, separate from selectable
chance-based `mp-refresh` outcomes and from `first-mp-exhaustion`.

`Paldea C (Spec) Extension 3` (19061003), on Drayton & Archaludon, uses the
existing `field-duration-extension` kind for allied Paldea Circle (Special)
applications. The user confirmed extension ranks add rank × 10 seconds, hence
30 seconds here. The full description supplies the field and allied-side scope.
Reapplication receives the same extension rather than accumulating old duration.

Both descriptions are matched as complete clauses. No supplied parent contexts
or child effects require attribution. Build collection expands grid references
once; no additional parent/child execution path was added. Tests use real selected
pair grid references and verify unrelated baseline mechanics remain present.
No clauses in these two descriptions remain unsupported.

Evidence: local upstream description references 16021201 → p997678 and
19061003 → p998608 agree with the supplied descriptions. The PoMaTools models
supplied for both IDs are null; no calculator coefficient or dynamic evaluator
is claimed as evidence for these rules. The local PoMaTools research guide was
read. Reference URL: https://pomatools.site/data/generated_passive_models.json,
SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756.
No upstream implementation was copied.

Execution symbols: `mechanicsForBuild`, `applyActionWithTriggers`,
`applyActionWithTeamTriggers`, `applyTeamEntryMechanics`; mechanic language
validation: `parseMechanicList`. Tests cover decoding, negative/compound text,
rank parameters, success/failure, separate moves/actors, snapshot isolation,
battle reset, binding, MP caps, duplicate references, selectable refresh
outcomes, and allied matching-circle duration and reapplication. Controller
verification is pending; tests and catalog regeneration were not run here.
