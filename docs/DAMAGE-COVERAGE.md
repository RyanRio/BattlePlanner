# Damage coverage: what is missing and what it costs

Ranking of boss effects and pair passives by how much they change damage and how many units or pairs have them
(December 23, 2026, Pasio Gym Battle No. 5: 144 battles, 288 boss units; 684 sync pairs). It decides what to add next.

"Unsupported" pairs here have at least one passive, base or on the sync grid, that the catalog does not decode.

| | before | after |
|---|---|---|
| Unsupported passives in the catalog (of 3,275) | 2,018 | 1,708 |
| Pairs with an unsupported base passive | 508 | 434 |
| Pairs with an unsupported base or grid passive | 643 | 594 |
| Unsupported passives summed over pairs | 4,110 | 2,410 |

## State on December 25, 2026

| | December 23 | December 25 |
|---|---|---|
| Passives in the catalog that are not fully read | 1,708 | 333 |
| of those, single passives with nothing read (the rest are bundles of others) | – | 80 |
| Pairs with an unread base passive | 434 of 684 | 81 of 690 |
| Sentences in move texts that are skipped (the first count is from December 25, before the work) | 174 | 29 |

What is left, by reason:

- **No text in the data**: 13086401, 13086501, 17097701, 19063503, 19071503, 280301xx to 280309xx.
- **Extra damage outside the damage formula**: Shared Nightmare, Extra Special Ghost Damage, 2 P-Moves: Doom Desire, Last Word.
- **Amount not stated**: Power Flux (its Pomatools values look implausible for moves), Power Chain, Bulk Buster, "Raises the chance of …" without a rank,
  "Critical hits land more easily".
- **Needs a new building block**: Double Drop, Postwick Perseverance, Ripple Effect with a chance, Unfortunate Strike and Strike: Stat ↑ (per-hit
  random picks), Expand Reach after a sync, S-Move: Team Stat ↑ Flip, Stat ↓ Reflection, Cinderace's swap after a max move, Darmanitan's form
  changes, Berry use when hit (Greedent, Mabosstiff).
- **Move texts**: effects scaled by remaining HP, enemy stat drops or move level; Shell Side Arm's category change; Meteor Beam's raise
  while getting ready; anything about the enemy's sync buff (so Hop & Zacian's MP restore too); Summer 2026 Arezu's MP restore with two or more
  Pokémon left.

## Boss side

| Rank | Effect | Where | Effect on damage | State |
|---|---|---|---|---|
| 1 | Rule: only Normal-type or super-effective attacks deal damage | 96 battles | ×0 otherwise | `damageRules` |
| 1 | Rule: super-effective attacks +50% | 96 battles | +50% power, added to other boosts | `damageRules`; additive is user-confirmed (2026-12-22) |
| 2 | Rule: no damage from special attacks | 40 battles | ×0 | `damageRules` |
| 2 | Rule: no damage without a status condition or interference | 40 battles | ×0 until one lands | `damageRules` |
| 3 | Physical / Special Damage Reduction on the field | 17 / 16 battles, center unit, covers the sides | −50% | `damageReductions` with `source: 'field'`; amount user-confirmed (2026-12-22) |
| 4 | Sunscreen 5 (less attack damage in sun) | 32 units | −50% on moves in sun | `damageReductions` with `weather` and `scope: 'move'`; amount user-confirmed (2026-12-22) |
| 5 | Unbending (Defense cannot be lowered) | 36 units | up to ×2+ on physical attacks after setup | `statDropImmunities` |
| 6 | Trained Mind 3 (Sp. Def drops mitigated) | 33 units | 30% of the drop undone | `statReductionMitigations`; amount user-confirmed (2026-12-22) |
| 7 | Lithe, Flameproof, Antitoxin, Unflappable, Escape Artist, Clearheaded | 36 units each | turns off boosts and the status rule | `conditionImmunities` |
| – | The rest | | only our side's bulk or the boss's own damage | not needed for damage dealt |

## Pair side

Most of the gain was finishing about 100 families whose spec existed but covered only some ranks (Staggering 40
pairs, Aggravation 32, Paralysis Synergy 31, Ramp Up 30, Berserker 25, On a Roll 23, Solar Flare 21, Fleet Feet 21,
Berserk Bunch 18). New families with a direct damage effect, by pairs touched:

Double Down 54, Power Reserves 36, Hunter's Instinct 23, Charging Sun 20, Shower Power 18, Raging Rain 17, Surging
Sand 16, Tough Cookie 14, Power Posture 13, Invigorating Hail 12, Stationary Target 12, Flood Alert 11, Harry 10, and
23 more that touch 4 to 9 pairs. Common stat, chance and "Next" triggers on 10 or more pairs were added with them.

Values: every fixed boost comes from the PoMaTools model of that passive id. "The more … is raised/lowered" move boosts
use its 5%-per-rank table. Flood Alert and Sand Alert use the confirmed rank × 10 seconds.

Corrected at the same time: the nine regional Pride and nine regional Spirit passives (25 pairs) counted as supported but
gave a flat +15% to the user's own moves. They now give the whole team's physical or special attack moves 20%, plus 15%
per extra themed pair, up to 50%.

Passives that only heal, protect our side or charge the move gauge are recorded as ignored, following the
standing policy, so they no longer make a result inexact (Vigilance 108 pairs, Healthy Healing 76, Sync Damage Guard 33).

## Next, in order (as planned on December 23; 2 to 5 are done)

1. Power Flux and Sync Power Flux (boost depends on the move gauge).
2. HP Advantage and HP Trade-Off (boost depends on remaining HP).
3. Rising Tide, Power Loving, Good Form (total of all raised or lowered stats).
4. Blind Spot, Brute Wits (single-stat scaling of the sync move; the 1/6-per-rank table is confirmed only for Towering
   Force and Pecking Order).
5. Type Shifts and the team-wide conditional boosts, 2 to 3 pairs each; these need specs only, no engine work.

Max-move families are skipped: no pair in the data has a max move.
