# What the damage engine reads

"Unread" means that the catalog has no typed mechanic for a passive or a sentence, so its effect is missing and the result says so.
`npm.cmd run mechanics:queue` counts them for the current Gym Battle's pairs; how to add one is in [MECHANIC-SPEC.md](MECHANIC-SPEC.md).

On December 25, 2026: 333 of about 3,450 passives aren't fully read (80 single ones, the rest are bundles of others), 81 of 690 pairs have an unread
base passive, and 29 sentences of move texts are skipped.

## Not read, by reason

- **No text in the data**: 17097701, 19063503, 19071503, 280301xx to 280309xx.
- **Extra damage outside the damage formula**: Shared Nightmare, Extra Special Ghost Damage, 2 P-Moves: Doom Desire, Last Word.
- **Amount not stated**: Power Flux (its Pomatools values look implausible for moves), Power Chain, Bulk Buster, "Raises the chance of …" without a rank,
  "Critical hits land more easily".
- **Needs a new building block**: Double Drop, Postwick Perseverance, Ripple Effect with a chance, Unfortunate Strike and Strike: Stat ↑ (per-hit
  random picks), Expand Reach after a sync, S-Move: Team Stat ↑ Flip, Stat ↓ Reflection, Cinderace's swap after a max move, Darmanitan's form
  changes, Berry use when hit (Greedent, Mabosstiff).
- **Move texts**: effects scaled by remaining HP, enemy stat drops or move level; Shell Side Arm's category change; Meteor Beam's raise
  while getting ready; anything about the enemy's sync buff (so Hop & Zacian's MP restore too); Summer 2026 Arezu's MP restore with two or more
  Pokémon left.

## Boss effects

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

Ranked by how many of No. 5's 144 battles and 288 boss units have them.

## Values

- Every fixed boost comes from the PoMaTools model of that passive id. Move boosts of "The more … is raised/lowered" use its table of 5% per rank.
- Regional Pride and Spirit passives give the whole team's physical or special attack moves 20%, plus 15% per extra themed pair, up to 50%.
- Passives that only heal, protect our side or charge the move gauge are recorded as ignored, so they don't make a result inexact.

## Max moves

- 49 pairs have them (`maxMoves` in `structured-pairs.json`, from the game's Dynamax and Gigantamax rows). A pair uses one per battle in all, whichever it is;
  it costs no gauge. Source: the game's [notice on Dynamax](https://pokemonmasters-game.com/en-US/announcements/BSearch_3070_3W_2).
- Boosted by: move level and Superawakening (as the sync move), stats, sync buffs, weather, terrain and zones, rebuffs, critical and supereffective hits,
  and passives that name max moves or "attacks". Not by: "moves" or "moves and sync moves" passives, Physical / Special Moves ↑ Next (kept for the next move), circles,
  Move Breaks and gear. This is PoMaTools' model, and the passives' texts name max moves apart from moves.
- Checked with a [Damage Challenge run](https://youtu.be/zFWARStFDI8): Max Overgrowth did 361,335, the engine gives 309,000 to 343,000 with a partly guessed grid. With Next
  and every "moves" passive it would be about 1.1 million.
- "All opposing sync pairs" in a max move's text reaches every enemy, though its damage hits one.
- A move's own "Ignores passive skills that would reduce the damage" counts, also for ordinary moves (Sunsteel Strike).
