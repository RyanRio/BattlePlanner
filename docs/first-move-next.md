Drayton & Archaludon's “1st Move Use: Team Special Boost 1” (17082801,
family 91e4268e03aa0268) grants all allies, including the user, one Special
Moves ↑ Next rank after the user's first move use each battle. The supplied
description establishes the rank, team scope and use trigger. It does not
require a successful attack. Ordinary moves and Trainer moves qualify;
sync and max moves do not. The shared team action executor grants the ranks
after existing move consumption, tracks usage per owner, and prevents duplicate
resolved references from granting twice. Independent owners can each grant a rank.

The decoder matches the complete description and rejects children or extra
clauses. Existing grant-next handling supplies rank stacking and consumption.
The regression fixture uses Drayton's build with a controlled grid/reference
lookup, so it does not depend on regenerated catalogs. It also checks a sibling
effect independently; it does not claim full support for Drayton's other skills.
No supplied clause of this leaf passive remains unsupported.

Source: supplied passive 17082801 description. PoMaTools reference model
17082801 is null at https://pomatools.site/data/generated_passive_models.json
(SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756).
That missing calculator model does not override the supplied explicit rules.

Healing-only passive 17070801, “Heals” Move: Team Gradual Healing, is intentionally
excluded from damage calculations by user authorization, not implemented or
reported as supported by this change.

Tests and checks are left to the controller; catalogs were not regenerated.
