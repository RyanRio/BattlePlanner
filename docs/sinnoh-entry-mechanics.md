# Sinnoh and Dragon entry mechanic evidence

The five target records cover Dauntless on Dawn (Champion) & Palkia and Drayton & Archaludon, the unnamed shared component of Sinnoh's Shining Pearl on Dawn and Sinnoh's Unbreakable Brilliance on Lucas (Champion) & Dialga, Debut: Dragon S-Tera on Drayton, and Lucas's two Debut: Team Defense & Sp. Def rank variants.

## Rules and attribution

- Dauntless (18020301): the source protects owner Sp. Atk from reductions. Positive changes and other stats remain effective.
- Shared unnamed component (28030401): inferred from both full named Sinnoh parents, subtracting only their explicitly described distinct circle-boost and duration-extension siblings. All allies receive ordinary/sync move power bonuses of 20%, 35%, 50%, and incoming attack-move/sync reductions of 25%, 28%, 31%, for one/two/three Sinnoh pairs. Max moves are excluded. No child name or description is invented.
- Debut: Dragon S-Tera (33011501): user-confirmed independent x1.5 multiplier for Dragon ordinary moves, excluding sync/max; lasts the battle and changes neither weakness nor other behavior. Scenario calculations assume battle entry, as for existing entry effects; entry replay records the activated type multiplier.
- Defensive variants (18126704, 18126702): both allied defensive stats receive four or two ranks at first entry, with independent state and a six-rank cap. Incoming events still accept explicit base damage rather than inventing enemy attacks or recomputing that input from defensive ranks.
- Extension 5 adds 50 seconds, from the user-confirmed rank x10-second rule. Explicitly timed circle applications use the simulator clock. Untimed circle inputs retain extension parameters and remain caller-managed; no base circle duration is invented. The 60-second base in a regression is explicit input, not a game coefficient.

## Full parent audit

The catalog resolver executes supported parent mechanics instead of adding their children. This policy is retained; affected parents now decode every clause together. Child-only references share the same canonical execution. No parent/child effects are appended twice.

| Parent | Clauses accounted for |
| --- | --- |
| Sinnoh's Shining Pearl | Team outgoing/incoming scaling; self Special Moves Next +2 for each actual allied circle application, including entry and first-use fields. |
| Sinnoh's Unbreakable Brilliance | Team outgoing/incoming scaling; matching circle extension +50 seconds. Automatic expiry requires an explicitly timed input; untimed inputs have no inferred base duration. |
| Total Control of Time | First-entry EX Dragon Zone, Sinnoh Circle (Defensive), and both allied defensive stats +4. Existing field semantics are preserved. |
| Our World's Flowing Time | First-entry countdown -3 and both allied defensive stats +2. |

Changed/additional clauses on these known records return unsupported rather than a partial generic match. Healing-only 17070801, "Heals" Move: Team Gradual Healing, remains intentionally excluded; no new decode or no-op is introduced and it is not claimed supported.

## Calculator reference

The supplied models for 18020301, 28030401, 33011501, 18126704 and 18126702 are null; no family scaling tables were supplied. The local research guide was read. Focused bundle searches found terastal image assets and separate BattleCircle/ATK_CIRCLE_MULTIPLIERS/DEF_CIRCLE_MULTIPLIERS calculator behavior. These establish neither additional Tera rules nor a base circle duration. Implementation is independent; no upstream calculation code was copied.

- https://pomatools.site/data/generated_passive_models.json
  SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
- https://pomatools.site/assets/index-C82dByet.js
  SHA-256 56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54
- https://pomatools.site/data/core/passive_database.json
  SHA-256 40921c280cc5384cc0e43228b7a7505a31f9e44df12e36a72e7953d4cd86e782

## Verification

Tests in tests/sinnoh-entry-families.test.ts decode all targets and parents, load fixtures through the actual resolver, and use real selected pair builds and grids. Numerical/state expectations cover theme counts, scope exclusions, independent Tera stacking, immunity, entry limits, defensive caps, circle reapplication/first-use effects, validation, and changed-description rejection.

Tests and catalog regeneration are left to the controller. Application TypeScript compilation is not evidence that regression tests passed.

## Controller repair: real-build activation gates

The controller reported two incorrect fixture expectations. Lucas's Our World's Flowing Time node has zero energy cost and unlocks at move level 5, so it activates automatically even with no selected grid cells. The innate +4 regression now uses real move-level-4 Dawn/Lucas builds. The move-level-5 regression verifies automatic activation, the level gate, and equivalence of automatic versus explicit selection. Drayton's Paldea Rush independently contributes one countdown rank: the real team begins at eight without Lucas's grid countdown and five with it. Dawn's existing Total Control of Space and Lucas's Total Control of Time each apply a circle, so Shining Pearl grants four Special Moves Next ranks across both applications. An isolated real Lucas entry starting at defensive rank -2 proves the +4 and +2 clauses each execute once without caps hiding duplicates, and checks the returned repeated-entry state. Production mechanics remain unchanged by this repair. Controller rerun is pending; no tests or catalog import were run in the repair turn.
