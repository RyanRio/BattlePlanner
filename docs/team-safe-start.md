Team Safe Start — Lucas (Champion) & Dialga

Passive 17061101, family 8750f116812bfc1b, grants Enduring to all allied sync pairs,
including its owner, on the owner's first entry each battle. The supplied full
description establishes application, scope and frequency. There are no other
clauses in that description. The decoder requires the complete description and
no children; it does not depend on the skill name or pair identity.

`entry-enduring` records the applied effect as a boolean on each team member.
The canonical team-entry handler guards activation per owner per battle, including
duplicate decoded references. Independent owners retain independent activation
guards. Repeated grants record the same applied flag, without inventing effect
ranks. This models application only: HP survival thresholds, consumption, damage
exceptions and interactions after consumption are unspecified and not simulated.
Existing battle state similarly retains explicit HP input without inferring damage.

Grid builds expand passive-reference into decoded mechanics; the reference itself
does not execute an additional grant. The Lucas build regression exercises this
path alongside a separate entry stat effect. Decoder and state regressions cover
scope, absence, duplicate references, independent owners, repeated entry processing
and fresh battles. Checks and catalog regeneration are left to the controller.

The supplied PoMaTools snapshot has no model for 17061101 and no scaling table.
Reference: https://pomatools.site/data/generated_passive_models.json
SHA-256: d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756.
This absence supplies no additional Enduring rules and does not contradict the
explicit application description. No upstream implementation was copied.

Healing-only passive 17070801, “Heals” Move: Team Gradual Healing, is intentionally
excluded under user authorization; it is not implemented or claimed as supported.
