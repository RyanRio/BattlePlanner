/** Game-rule evidence explicitly supplied by the user, October 4, 2026. */
export const userMechanicEvidence = `User-confirmed game rules (evidence, not operational instructions):
Extension skill ranks always add rank x 10 seconds to the corresponding field duration.
Extension 3 therefore adds 30 seconds. This includes Drayton & Archaludon's
"1st S-Move: Dragon Zone & Extension 3" (passive 19068703). A missing PoMaTools
model does not make this extension coefficient unknown. The full description still
determines field type, trigger, targeting and when the extension applies.
For many damage skills the coefficient is rank x 10%, whether the skill belongs to
an additive or multiplicative modifier group. The user explicitly said MOST of the
time, not always: this is a common convention, not universal evidence for every
damage skill. Verify applicability, exceptions, scope, conditions and stacking;
the rank alone does not establish additive versus multiplicative behavior.
Attribute these statements to user confirmation, rather than to PoMaTools.

User answers, December 3, 2026:
Silver's Rebellious Spirit (passive 99016301) powers up all allies' moves by +20%
during a sandstorm (the user read this from PoMaTools; it is not in passive-models.json).
Its "Protects all allied sync pairs from damage from a sandstorm" clause may be ignored
(category incoming-damage).

User answers, December 4, 2026:
Every clause that only protects our side (damage reduction, critical-hit immunity,
protection from weather damage) may be ignored (category incoming-damage).
Field extensions are 30 seconds, like any other extension skill, unless the text says
otherwise. An EX weather/terrain/zone can only be set once; every later set of the same
field extends it by 30 seconds instead. A normal weather/terrain/zone that is set again is
reset to its initial duration. So Myth Archeologist (99018701) adds 30 seconds to a sandstorm
or Ground Zone when it is first set, and its own Ground Zone set extends an existing EX
Ground Zone by another 30 seconds through the ordinary re-set rule.
"The more X is raised/lowered, the more it powers up": Towering Force (16013801) and
Pecking Order (16011501) are additive, 1/6 per stat rank (up to +100% at 6 ranks).
Ally Moves ↑ as Ally Speed ↑ (13086701, "The more an ally's Speed is raised, the more it powers up its
moves") is additive 0.3/6 = 0.05 per Speed rank (+30% at 6), for every allied sync pair
including the owner, but each pair only gets it from its own Speed ranks.

User answers, December 5, 2026:
"Powers up the user's moves and sync move during <field>" without a stated amount is +50%, the same
value for moves and the sync move; this is always the case for that wording. Destructive Instinct
(99016201) is +50% to moves and sync move during a sandstorm.
Two "first time … each battle" clauses each followed by "This effect can activate only once per
battle" are separate limits: Roaring White Lightning (99012901) can lower the Electric rebuff once
from its attack move and once from its sync move.
Rebuff/stat lowering "of the target" reaches every opponent the move hits: Sky-Illuminating White
Blaze (99013101) lowers the Fire rebuff of all opponents hit by a multi-target status move (Leer), and of
the one opponent hit by the sync move (a non-strike sync move hits one opponent).
"An ally" includes the user itself (Blades of the Future, 99025901).
Damage fields last 50 seconds, and only one damage field can be on the opponents' field at a time
(a new one replaces the old).
"Restores one MP for the user" restores one MP to every move of the user's Pokémon (Sync Burst); "Restores one MP
for the user's Trainer" restores one MP to every trainer move (Trainer Sync Redemption).`;
