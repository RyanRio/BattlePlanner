The supported group covers Drayton & Archaludon's **1st Use Status P-Move on Opp: Special Break & Dragon Zone**, Lucas (Champion) & Dialga's **Debut: EX Dragon Zone**, Dawn (Champion) & Palkia's **Move: Dragon Zone** and **Shared Positivity**, and all three pairs' **Circle: Attack Move DR 2**.

The decoder matches complete descriptions and refuses altered or additional clauses. Execution uses structured mechanics rather than pair names. Move-bound grid effects retain their move ID. Other Circle DR ranks remain unverified; the common rank convention is not treated as coefficient evidence.

The first opponent-targeted Pokémon status move applies Special Move Break and Dragon Zone even if unsuccessful. Explicit opponent targets are required; allied and self-targeted status moves do not activate it. Break multiplies ordinary special attack damage by 1.5. Its target state refreshes to two opponent moves, excludes sync from expiration, and is independent of field duration. `applyOpponentAction` advances that counter for the acting opponent only.

EX entry fields retain their EX variant and apply once per battle. Successful ordinary Pokémon and Trainer moves apply the move-success field after the action. The shared field executor handles replacement, ordinary duration, extensions, and refresh of an existing matching EX zone.

Shared Positivity snapshots Lum Berry MP before sync damage. At least one MP grants +200% additive power to that sync; the owner's action transition consumes one MP afterwards. No MP gives neither boost nor consumption. A partner's sync does not consume the owner's Berry. The ordinary MP snapshot defaults to the resource action's maximum uses until explicitly spent.

`applyOpponentAction` accepts explicit incoming damage, category, allied target, success, and other additive reductions. Circle DR adds 20% once for the target's skill while any allied circle is live; it excludes sync and max damage. Other reductions, including a circle's ordinary defensive contribution, are supplied explicitly and add before applying damage. The transition reports reduced damage; it retains the simulator's explicit HP input rather than guessing enemy stats or modifying HP percentages. The simulator's Enemy card records enemy actions and optional incoming damage, shows Break's remaining enemy moves, and records reduced incoming damage in history without adding it to the allied damage score. The allied sequence search does not synthesize enemy turns.

Evidence comes from the supplied descriptions, user confirmations, and the local calculator snapshot. Generated models for 19065401, 19070401, 19071901, 99046701 and 13022402 were null, with no supplied scaling tables. The bundle nevertheless contains model 99046701: `PowerBoost`, Sync scope, value 2, personal `LogicType.Berry`; `checkCondition` checks nonzero Berry and `resolvePassiveSum` establishes additive grouping. `resolveEnvMultipliers` supplies the category-specific ordinary attack Break multiplier of 1.5. User confirmation supplies failed-use activation, refresh, two-opponent-move expiration, current-sync Berry boost with post-hit consumption, and additive 20% personal circle reduction.

References:

- https://pomatools.site/assets/index-C82dByet.js — SHA-256 `56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54`.
- https://pomatools.site/data/generated_passive_models.json — SHA-256 `d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756`.
- Local research guide: `data/raw/upstream/pomatools-reference/research-guide.md`.

Regression tests cover all five decoder outputs, invalid parameters and compound descriptions, activation and nonactivation, numerical power and damage expectations, owner isolation, repeated field applications, grid binding, MP exhaustion, Break refresh and expiration, and additive reduction independent of circle count. Test execution and catalog regeneration are reserved for the controller.
