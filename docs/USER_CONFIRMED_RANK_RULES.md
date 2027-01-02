# Game rules confirmed by Ryan

Rules Ryan confirmed, some of them checked in game. They outrank PoMaTools and any inference. Specs cite this file, so its name stays although it covers more
than ranks. What is only assumed is in [OPEN-QUESTIONS.md](OPEN-QUESTIONS.md). The spec writer gets `src/development/user-mechanic-evidence.ts`, which has
the wording of the December 2026 answers about single passives; add new answers about passives there too.

## Skill ranks and wording

- Extension skills always add **rank × 10 seconds** to their field, so Extension 3 adds **30 seconds**, also for Drayton & Archaludon's *1st S-Move: Dragon
  Zone & Extension 3* (`19068703`). Without a number, an extension is 30 seconds. (October 4, December 4)
- Many damage skills are **rank × 10%**. This is a common convention, **not a universal rule**: the rank says nothing about additive or multiplicative,
  scope, conditions or stacking. (October 4)
- "Powers up the user's moves and sync move during a field" without a number is +50% for both. (December 5)
- "Raises the chance of …": the chance × (1 + rank), at most 100%. (December 14)
- "In a pinch" is 25% HP or less. (December 14)
- "An ally" includes the user. "When a move is successful" means the user's own moves, unless the text says allies' too. (December 5 and 14)
- Two "first time … each battle" clauses that each end with "This effect can activate only once per battle" have separate limits. (December 5)
- Towering Force and Pecking Order add 1/6 per rank, up to +100%. Ally Moves ↑ as Ally Speed ↑ adds 5% per Speed rank, each pair from its own. (December 4)

## Hits and critical hits

- The cap of 9,999,999 is per enemy, not for the total of a hit on several. (December 27)
- "When its attack move hits" (the Strike passives) and "for each hit" count every opponent hit: Arc Suit Blue's Sacred Hurricane gives Sync Move ↑ Next
  +3 against three. "When its attack move is successful" acts once per move. (December 27)
- A move's own condition counts for passives on the same hit: Sacred Hurricane confuses an opponent, and "Hit Inter Opp: Supereffective ↑ Next" then sees an
  attack on a confused opponent. Checked in game for this pair; the calculator applies it to every such passive. The hit's own damage doesn't
  change. (December 27)
- Every hit of a Multistrike move is a full damage calculation. Triple Axel's second and third hits have ×2 and ×3 power. (December 14)
- Soften Up guarantees that a sync move is a critical hit. +3 critical rate alone doesn't. (December 14)
- Critical Hit Next is used up by one attack, but counts for all of it: every opponent it hits and every hit of a Multistrike move such as Twineedle.
  (December 31, 2026)
- An attack that a battle rule cuts to zero damage still lowers the sync countdown and triggers its effects. (December 25)

## Rebuffs, breaks and conditions

- Lowering a rebuff or stat "of the target" reaches every opponent the move hits. Rebuff Reducing Hit counts from the next attack, not for the one that
  triggers it.
- "The first time the user's attack move against that target is successful each battle" (Sygna Suit Hilbert & Genesect's rebuff) counts once per enemy.
  (December 31, 2026)
- Move Break makes damage of its category ×1.5. It ends after two moves of the opponent; sync moves don't count, and setting it again starts over.
- Special Break stays on Gym Battle enemies for the next attack on the same battle, unless it ran out before: in a 1-2-2 the last attack no longer
  has it. (December 27) Seen in youtu.be/O6s8E_7HQms: the second attack of a 1-3-3 starts with Special Break on the enemies.
- Each enemy's Break runs out on its own: the center has to move twice before it ends on the center. It ends as the
  second one begins, and a trainer move counts: seen in youtu.be/rGB6FhJrdWg on the right side (X Speed All, then Poison Jab). (December 30, 2026)
- The enemies move in this order: center, right, center, left, and again. When the center flinches, the right side uses a trainer move if it has one,
  else a move; the flinch normally lasts until the left side has moved too, then the center goes on. (December 30, 2026, with that video)
- Physical Break follows the same rules as Special Break. (December 30, 2026)
- Drayton & Archaludon's first status move aimed at an opponent sets Special Break and Dragon Zone even when the move fails.
- A target keeps one status condition at a time. "Restrained" is not the same as trapped. (December 13 and 14)
- Quick Cure: confusion, flinching and trapping share its one use per battle. Several at once wasn't confirmed.

## Fields and circles

- A weather, terrain or zone lasts 50 seconds, plus extensions, when it is first set. Setting one that is already up counts as an extension: it adds 30
  seconds, for normal and EX ones. Extension passives count only when it is first set. (December 4 for EX, December 30, 2026 for all)
- The first sync move of a pair with the Field role or EX role sets the field of its type and extends it: 50 + 30 seconds, or 60 in total more when
  it is already up. Fire sets sun, Water rain, Electric, Grass and Psychic a terrain, every other type its zone. (December 30, 2026)
- Damage fields last 50 seconds, and a new one replaces the old. (December 5)
- A circle lasts 50 seconds plus its extensions. (December 26)
- A circle that a sync move puts up, such as Arc Suit Kieran's Paldea Circle, counts only after that sync's damage. (December 24)
- *Circle: Attack Move DR 2* takes 20% off attack moves, added to other reductions, and once however many circles are up.

## Sync moves, Mega Evolution and Terastallizing

- Mega Evolution happens on the pair's first sync move, which already hits in Mega form. (December 14)
- It counts as entering the battle: passives that say "when the user enters a battle" trigger again, "the first time ... each battle" ones don't. Seen
  in youtu.be/g_ydCBXa6zU: after Arc Suit Diantha's first sync the countdown reads 6 instead of 9. (December 26)
- Sync Terastallizing makes the pair's moves of that type ×1.5 for the rest of the battle, not its sync or max moves. (December 14)
  Nor its Tera move, such as Green Jasper Tera Blast: PoMaTools leaves it out, and both hits in youtu.be/zFWARStFDI8 fit only without it. Terapagos
  in Stellar Form is the exception. (December 31, 2026)
- Unrivaled Giga Impact (Anniversary 2026 Blue & Dragonite) takes one off the sync countdown per sync buff, nine at most, plus one for the attack
  itself. (December 31, 2026)
- Shining Soul! (Arc Suit Ethan & Lugia) takes this off the sync countdown by the user's Sync Move ↑ Next: 1 at ranks 0 to 2, 2 at 4 to 6, 3 at 8,
  4 at 10. Not stated, so read as the lower step: ranks 3, 7 and 9. The move itself takes off one more, like any move. (January 1, 2027)
- Pairs that evolve outside battle always count as fully evolved. (December 14)
- Buddy moves with "Activation Condition: When your team's sync pair uses a sync move once. Deactivation Condition: When this move is used." can't be
  used twice after two syncs in a row. It goes sync, use, sync, use; what happens while the move is active isn't saved up. (December 25)

## MP and berries

- "Restores one MP for the user" restores one for every move of its Pokémon, "for the user's Trainer" one for every trainer move. (December 5)
- Using the last MP can trigger both a first-time restore and an MP Refresh, so a move with 2 MP can go from 1 to 0 to 2.
- "Reduces the MP for the user's <move> by one and grants all of the following effects when …" does so every time, as long as that move has MP. (December 14)
- MP trick: choose a pair's sync move, then another pair's move whose MP that other pair's own passive takes after an ally's sync move (Arc Misty's
  Kanto Analysis, Summer 2026 Akari's Sitrus Berry). If that was its last MP, the passive still acts and the queued move is still carried out. Its MP stays at 0,
  and an MP Refresh then makes it 1. It isn't possible behind the pair's own sync move. (January 1, 2027)
- A third pair's move can go in between. The chance is over once the move's own pair uses another move. (January 1, 2027)
- With a passive that restores MP the first time it is zero, the sync that takes the last MP sets that off: the move has 1 MP, and the trick still costs none.
  An MP Refresh in the trick then makes it 2, and from there on the passive that takes MP after an ally's sync move no longer acts in this battle; the move itself
  can still be used. The restore alone doesn't stop it. True for every pair with both passives. (January 1, 2027)
- Shared Positivity adds +200% to the current sync move and takes one Lum Berry after the hit.

## Teams and builds

- Team passives that grow with a theme (Flag Bearer, Pride, Spirit, Teamwork, Myth, the EX Master Fair ones): when two pairs have the same one, only one
  counts. "The same one" means the same name, so Another Kanto Origin and Kanto's Wings of Mercy both count. The part about names is from t-pokeiku.com,
  note.com/gayagayagaya and PoMaTools. (December 26)
- 6★ EX already includes 20/20 potential: together they add 40 to each stat (HP 100) once. Red (1996) at level 200 with EX and EX role has 484 Sp. Atk.
  (December 24)
- Victor (Academy) & Urshifu and the eight others like it have four moves: the first one and three of the eight its own free grid teaches
  (`src/engine/learned-moves.ts`). The rest of that grid can be fully opened. (December 26)
- Gear: each effect gives 5% to moves or to sync moves, never both, with up to three on a piece: 45% over three pieces, shared between the two (December 26).
  The other gear rules are in [GEAR.md](GEAR.md).

## Turn order

- The enemies act after every three pair moves, one of each pair. No pair moves twice in between, unless the enemies flinch. (December 25)
- When all enemies flinch, their turn is lost and the pairs go on, but the pair whose move did it waits, unless a passive did it or the enemies have no
  trainer move left.
- The same goes when only the enemy flinches whose attack is due: left, center, right makes the center flinch, left, center, then the right enemy
  attacks. With Staggering the right pair goes once more before that. A sync move can use that time too: Power Gem, Head Smash with a flinch
  from Staggering on the center, then Lusamine's sync move. (January 1, 2027)
- After a flinch without Staggering, of one enemy or all of them, another pair's sync move can use that time only when the countdown was at 0 before
  the move that flinched. Otherwise the enemies use a trainer move before the countdown goes down. (January 1, 2027)
- Flinching an enemy whose attack isn't queued yet doesn't cost the enemies a turn. (January 1, 2027)
- After a sync move the same pair can also move before the enemies act (sync, two moves, quad queue), but not after the first sync move of an Arc Suit pair.
  (December 26)
- A move that fails, such as Red (1996)'s "... ... ...!" at full HP, takes almost no time and still brings the sync countdown down. (December 26)
- An attack still finishes when the timer is at 0. Most buddy moves take well over the average; Meteor Quick Attack takes about 15 seconds. (December 25)
- Head Start 1 on a supporter brings the first sync sooner. Adrenaline 1 saves an enemy turn when the next sync is one short. (December 26)

## Gym Battle bosses

- Physical and Special Damage Reduction on the field: 50% each. GVGPlanner leaves them out of its figures for now, by Ryan's decision of December 27.
- Sunscreen 5: 50% in sun.
- Trained Body 5 and Trained Mind 5: every boss undoes 50% of a lowered Def and Sp. Def, unless its adjustments say otherwise. Trained Mind 3
  undoes 30%. (December 22)
- "Increases the damage allies deal with supereffective attacks by 50%" is added to the other power boosts, as PoMaTools does. (December 22)
- Type rebuffs stay on the enemies for the next attack of the same battle. (December 24)
- An Arc Suit pair's entry passive (Meadow Judgment and the other Judgments) lowers the rebuff as soon as the battle starts, for every pair's
  attacks. (December 24)
- A boss's endless sun ends when a pair makes it sunny (Paxton's Sunny Day); that sun runs out like any other. Whoever plays it can mark the weather as
  only there to wear off (`weatherWearsOff`), and then no damage counts it. (December 27)

## What is left out on purpose

- Healing, protection of our own side and move gauge effects on their own. Damage over time from poison. (December 4 to 14)
- When an enemy's condition ends: it stays until the user clears it in the simulator. (December 13)
