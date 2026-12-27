# User-confirmed rank conventions

Confirmed by the user on October 4, 2026:

- Extension skill ranks always add **rank × 10 seconds** to the corresponding field
  duration. Extension 3 adds **30 seconds**. This includes Drayton & Archaludon's
  **1st S-Move: Dragon Zone & Extension 3** (passive ID `19068703`). A missing
  PoMaTools model is not a blocker for this coefficient. Preserve the skill's
  full field, trigger, targeting and extension conditions.
- Many damage skills use **rank × 10%**, whether their modifier is additive or
  multiplicative. This is a common convention, **not a universal rule**. Verify
  applicability and exceptions. The rank does not determine modifier grouping,
  scope, conditions, stacking or dynamic scaling.

The controller supplies these statements as user-confirmed evidence in planning
and full implementation/resume prompts. Normal implementation continuations retain
the planning context. They do not require independent corroboration for the
explicitly confirmed Extension coefficient.

For an existing research-only attempt, repeat the original pair selection and use
`--retry-family 4677ff82bfe951e9`. Older research results remain unchanged until
retried. This document can also be passed with `--clarification-file` to explicitly
attach this evidence to the saved attempt.

## Pasio Gym Battle bosses (confirmed December 22, 2026)

- Physical and Special Damage Reduction on the field: 50% each.
- Sunscreen 5: 50% while sunny.
- A boss's endless sun ends when a pair makes it sunny (Paxton's Sunny Day): that sun runs out like any other (confirmed December 27, 2026).
  Whoever plays it can mark the weather as only there to wear off (`weatherWearsOff`), and then no damage counts it.
- Trained Mind 3: undoes 30% of a lowered Sp. Def.
- The rule "Increases the damage allies deal with supereffective attacks by 50%" is an additive power boost. PoMaTools adds
  its Gym Battle +50% (`gvg_cheer_up`) to the same sum as passive boosts.
- Type rebuff stays on the enemies between runs of the same battle, so the next team starts with it (confirmed December 24, 2026).
- An Arc Suit pair's entry passive (Meadow Judgment and the other Judgments) lowers the enemies' rebuff as soon as the battle starts, for
  every pair's attacks (Arc Suit Kieran, confirmed December 24, 2026).
- A circle that a sync move puts up (Arc Suit Kieran's Paldea Circle) counts only after that sync's damage (confirmed December 24, 2026).
- Team passives that grow with a theme (Flag Bearer, Pride, Spirit, Teamwork, Myth, the EX Master Fair ones): when two pairs have the same one, only
  one counts (confirmed December 26, 2026). "The same one" means the same name: Sky Myth twice counts once, but Another Kanto Origin and Kanto's Wings
  of Mercy both count. The part about names is from t-pokeiku.com and note.com/gayagayagaya, and PoMaTools does the same; not from the user.
- 6★ EX already includes 20/20 potential: together they add 40 to each stat (HP 100) once, not twice (confirmed December 24, 2026; Red (1996)
  at level 200 with EX and EX role has 484 Sp. Atk).

## Openings (2026-12-26)

- After a sync move the same pair can move too before the enemies act (sync, two moves, quad queue), but not after the first sync move of an
  Arc Suit pair: its passives prevent that.
- A move that fails, such as Red (1996)'s "... ... ...!" at full HP, takes almost no time and still brings the sync countdown down.
- A circle lasts 50 seconds plus its extensions.
- Lucky skills on supporting pairs: Head Start 1 brings the first sync sooner; Adrenaline 1 saves an enemy turn when the next sync is one short.

## Buddy moves that end when used (2026-12-25)

"Activation Condition: When your team's sync pair uses a sync move once. Deactivation Condition: When this move is used." (Sygna Suit Kieran's
Courage to Continue Ice Beam, Sygna Suit Lear's Precious Make It Rain and others): two syncs in a row don't allow two uses. It goes sync, use, sync,
use. What happens while the move is already active is not saved up.

An attack that a battle's rule cuts to zero damage still lowers the sync countdown and triggers its effects.

## Academy pairs (Victor & Urshifu and eight others)

Confirmed by the user 2026-12-26: such a pair has four moves, the one it starts with and three of the eight its own free grid teaches
(`src/engine/learned-moves.ts`). The rest of that grid can be fully opened, so every other reachable cell counts as on.

## Mega Evolution counts as entering the battle again

Confirmed by the user 2026-12-26: when a pair Mega Evolves, its passives that say "when the user enters a battle" trigger again; those that say "the
first time ... each battle" don't. Seen in youtu.be/g_ydCBXa6zU: after Arc Suit Diantha's first sync the countdown reads 6 instead of 9 and her
Supereffective Up Next is back; after her second sync neither happens.

## A move's own condition counts for passives on the same hit

Confirmed by the user 2026-12-27, checked in game: Arc Suit Blue's Sacred Hurricane confuses an opponent that wasn't confused, then his grid cell "Hit
Inter Opp: Supereffective ↑ Next" sees an attack on a confused opponent and can proc. The calculator applies this to every passive that acts when an
attack move is successful against an opponent with a condition; the others were not checked in game. The hit's own damage doesn't change.

## "When its attack move hits" counts every opponent hit

Confirmed by the user 2026-12-27: with "Strike: Sync Move Boost ↑1", Arc Suit Blue's Sacred Hurricane gives Sync Move ↑ Next +3 against three opponents,
his Almighty Air Slash (one target) +1. The calculator applies this to every passive worded "when its attack move hits" (the Strike passives) and to
moves that say "for each hit". Passives worded "when its attack move is successful" still act once per move.
