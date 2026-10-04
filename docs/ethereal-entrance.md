# Ethereal Entrance

Passive 19023201 uses the supplied full description: Fairy Zone is set on the
user's first battle entry each battle, and powers up Fairy attacks. It decodes to
`entry-field`, zone `Fairy Zone`, extensionSeconds `0`. No chance, additional
extension, or damage passive is inferred. Child links and extra clauses are rejected.

The UI applies team entry mechanics once when initializing each replay. Existing
`applyTeamEntryMechanics` and `applyEffect` handle zone replacement and duration;
ordinary attacks do not reactivate this mechanic. `evaluateActionDamage` now passes
Fairy type 18 as well as Dragon type 15 to `fieldMultiplier`, reusing the existing
normal-zone 1.5 multiplier. This coefficient and default duration are existing engine
behavior, not newly sourced from the absent PoMaTools model. No other zones were added.
Damage evaluation resolves the move portion of target-suffixed action IDs, retaining
the action target. The relevant Wally move exercises this path; regression assertions
require non-null damage for every generated damaging action, including these variants.

Calculator reference snapshot (2026-10-04): model 19023201 is null, with no scaling
table. The local research guide was read and focused app bundle searches for the
ID, Ethereal Entrance and Fairy Zone found no matches. This is not independent
proof of game behavior and supplies no additional coefficients or special rules.

- https://pomatools.site/data/generated_passive_models.json — SHA-256
  d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
- https://pomatools.site/assets/index-C82dByet.js — SHA-256
  56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54

Regression tests cover exact decoding, compound/trigger rejection, validation,
entry/reset, replacement, expiry, and numerical replay expectations for moves and
syncs on the three supplied relevant pairs, plus non-Fairy controls.
TypeScript build passed; test execution and catalog regeneration remain pending
for the local controller.
