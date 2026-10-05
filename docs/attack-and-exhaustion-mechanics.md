These mechanics support Hit Paralyzed Opp: Attack ↓2 9 and Afflicter’s Fervor 1
on Drayton & Archaludon, Defense Crush 9 on Lucas (Champion) & Dialga,
the first Berry MP-exhaustion restoration on Dawn (Champion) & Palkia, and
Drayton & Archaludon’s first Paldea Analysis MP-exhaustion restoration.

Full supplied descriptions establish the deterministic amounts: Attack -2
against a paralyzed opponent, Defense -1, countdown -1, and MP +1. Attack
effects require a successful ordinary Pokémon attack and explicit opponent
targets. Opponent stat ranks persist separately by target and feed later damage
evaluation; effects do not retroactively change damage from the triggering hit.
Pokémon status moves are identified separately from Trainer moves by the
imported category and Pokémon type. Lum Berry (move 18501) has imported tag
33554432 and three MP. Named selection retains the original move name even
when the UI adds an ally-target suffix. Grid move bindings remain attached.

User-confirmed evidence: spending the last MP can activate both the first
exhaustion restoration and an MP Refresh proc. A move with two maximum MP can
go from one to zero to two. Exhaustion is therefore recorded before any
selected MP Refresh restoration, and both restorations respect maximum MP.
Optional refreshes still require explicit outcome selection. Exhaustion and
status-countdown consumption persist in the actor’s battle state, with a new
battle resetting them. Target variants share the underlying move’s MP.

The supplied PoMaTools models for 18118709, 15012001, 18040709, 13062101,
and 13063401 are null, and no numeric scaling tables were supplied. The local
research guide was inspected; there is no dynamic coefficient to extract.
These calculator omissions do not override the supplied descriptions or the
user-confirmed restoration rule. A focused bundle lookup for 13062101 found
no handler by that ID. Implementation is independent of upstream code.

References:

- https://pomatools.site/data/generated_passive_models.json — SHA-256
  d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
- https://pomatools.site/assets/index-C82dByet.js — SHA-256
  56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54

The simulator UI continues to represent opponents with one shared enemy
snapshot. The engine accepts separate explicit targets and successful-hit
flags for per-target execution. This change does not infer new status
inflictions or random hit results. Controller verification is pending; tests
and catalog regeneration were not run in this workspace. The allowed
`npm.cmd run build` TypeScript build passed after type-shape corrections.
