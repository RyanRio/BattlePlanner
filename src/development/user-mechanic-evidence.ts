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
for the user's Trainer" restores one MP to every trainer move (Trainer Sync Redemption).

User answers, December 13, 2026:
Inflicting flinching, confusion, trapping or restraint on opponents is modelled, because other passives power up
against such targets. When the condition ends is not modelled: it stays until the user clears it in the simulator.
"Restrained" is its own condition, separate from trapped; some passives refer to restrained targets specifically.
Free Move Next (the next move costs no gauge) is ignored as a move-gauge effect.
Hail Alert 5 (19025205) extends a hailstorm by 50 seconds (rank x 10 seconds).
Clauses that stop our own stats from being lowered (Sand Fortress, Acuity) are ignored as protection. Clauses that
change opponents' stats are modelled, including lowering the stats of an opponent that attacked us
(Touch at Your Own Peril, 99017401).

User answers, December 14, 2026:
Sync Terastallization into a type gives the Pokémon an additional ×1.5 to its moves of that type (the same rule as
Debut: Dragon S-Tera: ordinary moves, not sync or max moves; it lasts the battle).
"Normal-type moves become <Type>-type moves" (Psychic/Fairy/Flying/Poison Shift) changes the move's type for every type
check (weakness, weather, terrain, zone, rebuffs, type boosts) with no power bonus.
When a random stat is raised or lowered for several pairs at once, the same random stat applies to all of them (Ally
Sets WTZ: Team 1 of 5 Stats ↑2; 1st S-Move: Team Stat ↓ (10 Times), each repetition picks one stat for all).
"When a move targeting that opponent is successful" means the user's moves only, unless the text says ally moves are
also affected (Flabbergast 4).
"Raises the chance of …" passives (On a Roll, Aggravation) are modelled, so pairs can be compared on how well they apply
effects.
"Raises the chance of …" (On a Roll, Aggravation): chance × (1 + skill rank), capped at 100% (On a Roll 1 ×2, 2 ×3,
9 ×10); it applies to moves, sync moves and passive "Has a chance (N%)" procs of that kind. The Bridge Between Pokémon
and Humans makes those stat-lowering chances 100%. Drayton's on-Tera effects come from his Tera-form passive "Life
Strolling on the Scenic Path" (entering, Sync Terastallizing, then that passive), which replaces the passive that made
him Terastallize.
Enemy passives that prevent or reduce our damage (critical-hit protection, damage reduction, Enduring) and effects that
make our moves miss are modelled or recorded, because event and gym opponents have them; passives that bypass them
(Piercing Blows, Working Man's Methods, Piercing Gaze, "The user's moves never miss") are modelled, so pairs can be
compared on what they get past. Protection on our own side stays ignored.

User answers, December 14, 2026 (later):
Every hit of a Multistrike move is a full damage calculation (Leaf & Beedrill's two-hit move does huge damage); Triple
Axel's second and third hits are ×2 and ×3 power. Enemy damage-reduction passives multiply with each other.
"Reduces the MP for the user's <move> by one and grants all of the following effects when <event>" fires every time the
event happens while that move has MP left, using one MP each time (Warm Moonlight, Terastal Shell, Rock-Solid Will and
Bonds, Team MZ's Secret Weapon). "In a pinch" is HP at or below 25% (confirmed). Lunge Power ×3 follows PoMaTools
(+200% in the additive power group).
Mega Evolution happens on the pair's first sync move. Pairs that evolve outside battle (Gauntlet-style evolutions such
as Piplup → Empoleon) are always fully evolved: use the final form's passive list. Poison damage over time is not
modelled for now (Potent Toxin is ignored), only that poison is applied.
In-battle forms change passives and stats: Mega Evolution on the first sync; Greninja/Cinderace swap to the sync-move
variant form just before using a move of that type, back and forth, with that form's passives.
A Mega Evolving sync move already hits in Mega form. Status conditions applied to opponents are modelled (other passives
check them); poison damage over time is not. Debut: Dragon S-Tera works like every other Sync Terastallize (Drayton's
on-Tera effects come from his Tera-form passive). Rainbow Jewel Tera Starstorm is Terapagos's Tera move; its sync move
is Ancient Indigo Disk Tera Starstorm. In Stellar form Terapagos's moves are Stellar type and get bonuses from both the
Normal and the Stellar rebuff: their multipliers multiply. Stellar moves also get the Tera ×1.5, still count as Normal
for zones, Normal weakness and Normal-type boosts, and are never super effective as Stellar. Stellar rebuff is lowered by
Stellar-form Terapagos's buddy move. A target with a status condition cannot get another until it is gone.
"Status change" in Hit: Team Apply Status Change means status conditions (burned, poisoned …), not stat changes.

User answers, December 31, 2026:
Critical Hit Next is used up by one attack; that attack is a critical hit on every opponent and with every hit of a
Multistrike move (Twineedle). "The first time the user's attack move against that target is successful each battle"
(Hilbert's Aim) counts once per opponent: limit perBattle 1 with perTarget. Unrivaled Giga Impact takes one off the sync
countdown per sync buff, plus one for the attack itself.`;
