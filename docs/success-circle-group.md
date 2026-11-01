# Successful moves and circle protection

The supplied descriptions establish all three rules implemented here:

- Dawn (Champion) & Palkia's **Move: MG ↑2 9** (18117209) restores two gauge units after each successful move. The decoder emits `move-gauge-refresh` with chance 1. `applyActionWithTriggers` restores guaranteed outcomes automatically once; lower chances still require explicit outcome selection. Move-specific grid binding and the six-unit cap remain in force.
- Dawn's **Move: Sinnoh C (Spec) on Field 9** (19071809) applies allied Sinnoh Circle (Special) after each successful move. `move-success-field` now admits this circle in the mechanic language. `applyActionWithTeamTriggers` uses the existing field application and allied-circle reaction path. The existing circle damage calculation supplies its benefit; the passive does not add a second damage boost.
- Lucas (Champion) & Dialga's **Circle: Team Crit Immunity** (21011201) protects all allies while an allied circle is active. `applyOpponentAction` checks current circle lifetime and team mechanics for each incoming event, including moves, sync moves and max moves. It does not persist immunity after circle expiration or removal.

## Parent audit

**Move: Dragon Zone & Sinnoh C (Spec) on Field** (19072101), on Dawn, explicitly describes two effects with the same successful-move trigger: Dragon Zone and allied Sinnoh Circle (Special). The supplied sibling **Move: Dragon Zone** (19071901) establishes the first clause. The circle child's own description explicitly establishes the second; no invented child description is needed.

`resolvePassiveMechanics` falls back to children when the parent has no supported direct mechanics. This parent stays on that path, resolving each child once. No partial direct parent mechanic is added. The parent-build regression checks both fields, one circle application event, preserved Dragon Zone damage and a single circle multiplier. No clauses in this supplied parent remain unsupported.

## Explicit simulator inputs

Enemy damage remains an explicit input rather than an inferred enemy-stat calculation. `OpponentAction.baseDamage` is the corresponding noncritical damage; `criticalDamage` supplies damage for the selected critical outcome. Both are before additive reductions. A critical event with numerical damage requires both values, so immunity can choose the noncritical result without guessing a multiplier or reversing defense-rank bypass. The UI exposes these inputs. HP remains caller-controlled.

Circle application retains the existing caller-controlled lifetime for untimed circles. Existing explicitly timed circles expire through the battle clock. No duration coefficient is inferred from these descriptions. Critical immunity consults both action and time expiration and does not require the immunity owner to have applied the circle.

## Reference and verification

The supplied PoMaTools observations have null models for 18117209, 19071809 and 21011201. They supply no additional coefficients or dynamic calculations. The local research guide was reviewed; no upstream code was copied.

- Model URL: https://pomatools.site/data/generated_passive_models.json
- Model snapshot SHA-256: `d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756`
- Bundle URL: https://pomatools.site/assets/index-C82dByet.js
- Supplied bundle SHA-256: `56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54`

`tests/success-circle-group.test.ts` covers each family, validation, nonmatches, failed and unrelated moves, resource capping, explicit chance selection, grid binding, parent resolution, field damage and circle immunity activation/expiration. Tests, builds and catalog regeneration are left to the controller; verification is pending.
