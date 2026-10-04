Quick Cure (17030301) decodes to `interference-cleanse`, with self target,
`interference-inflicted` trigger, `confused-flinching-trapped` scope and one use
per battle. The full description is present at `p999917` in the raw English
passive description parts; the raw passive description table links 17030301
to that entry.

The user confirmed in-game that all three conditions share one activation
budget. Execution therefore uses one per-pair flag, separate from Natural
Remedy's status-cleanse flag. New battles reset it; duplicate mechanic sources
do not grant more uses. Infliction clears all three interference states, leaving
ordinary status conditions and other battle state intact.

The simulator records confirmed individual inflictions and observed endings.
Existing flinch attempts are recorded after the chance roll; flinch immunity
prevents an infliction and does not spend the cleanse. Confusion and trapping
have dedicated controls. No duration, action restriction, damage, probability,
or simultaneous-infliction resolution is inferred. The user's statement about
simultaneous infliction was tentative; that behavior remains unspecified.

Regression tests cover full-description matching, rejected altered/compound
clauses and child IDs, the user-confirmed shared budget, reset, non-activation,
status/immunity interactions, validation and Penny's relevant Quick Cure grid
cell (1029300009). Existing grid lookup activates the mechanic through passive
references without pair-name exceptions. Tests and catalog regeneration are
pending local controller verification.
