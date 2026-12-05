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
including the owner, but each pair only gets it from its own Speed ranks.`;
