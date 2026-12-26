# Comparing damage with PoMaTools

`tests/pomatools-comparison.test.ts` replays attacks recorded from the PoMaTools calculator and requires identical damage. The recording is
`tests/fixtures/pomatools-attacks.json` (taken 2026-12-23, game data 2.75.0).

To compare again, for example after a game update:

1. Open <https://pomatools.site/#/sync> and paste `scripts/pomatools-compare/collect.js` into the browser console. It builds random legal
   builds and teams, runs them through the site's own calculator functions, and returns JSON. Save it to a file outside the repo.
2. `npx tsx scripts/pomatools-compare/compare.ts <file>` lists every attack that differs, first with all passives off, then with passives.

If the site has been rebuilt, the short export names at the top of `collect.js` may need updating.

## What was learned (2026-12-23)

Matched to PoMaTools:

- An unlocked EX role adds flat stats: Strike +40 Attack and Sp. Atk; Tech and Sprint +20.
- Superawakening multiplies the level stat only. EX, potential, EX role and gear are added afterwards. Its move or sync power bonuses add to the
  5/5 bonus and to each other (rank 4 on the main track makes 160% of base power).
- Mega and other in-battle forms scale the stat after EX, potential, EX role, Superawakening and gear; grid and Team Skills are added after.
- The Tech EX ×1.5 applies to the move-level power, rounded up, before grid power is added. So do "Hit the Gas"-style multipliers, rounded down.
- "The power and chance of applying additional effects of this move are not lowered…" also removes multi-target decay.

Left different on purpose:

- PoMaTools can add 20/20 potential on top of 6★ EX (+40 to each stat, HP +100). In game a 6★ EX pair has that bonus once
  (Ryan and Brybry, 2026-12-24), so set its potential to 0 there when comparing EX pairs.
- With a lowered Attack or Sp. Atk rank and no critical hit, PoMaTools ignores the lowered rank. We apply it. Not checked in game.
- PoMaTools rounds 2/3 to 0.6666 for two targets, and floating-point error makes some of its defenses 1 lower.
- PoMaTools expects you to enter critical hits and lowered rebuffs yourself. We apply them when a passive guarantees them.
- Terapagos (Stellar) follows the user-confirmed rules instead.

## Attacks whose own text changes their power

`src/engine/move-text-power.ts` turns text such as "The more the user's Speed is raised, the greater the power of this attack" into one
multiplier on the move's power. Where the text gives a number, that number is used. Where it does not, the size is what PoMaTools showed when each
attack was run at every rank and condition (2026-12-23):

- Sync moves that scale with one stat: +17, 33, 50, 67, 84, 100% at 1 to 6 ranks. With all stats: a fifteenth of the power per rank (critical-hit rate
  included), up to +120%. With a condition: doubled.
- Ordinary and buddy moves have their own size, listed by move id in that file.
- Dendra & Medicham's Amber Tera Blast (4062) was missed in that recording, which left out in-battle forms' moves. Read from the PoMaTools rules on
  2026-12-24: +20% per Attack rank, as on the pair's Searing Spirit Focus Blast.

None of these sizes has been checked in game. Where PoMaTools and the text disagree, the text wins:

- "Poisoned or badly poisoned" sync moves count both; PoMaTools counts only badly poisoned.
- "Poisoned, badly poisoned, paralyzed, or burned" (Facade) leaves out frozen; PoMaTools counts it.
- "At half or below" includes exactly 50%, and "in a pinch" is 25% (user-confirmed); PoMaTools leaves both limits out.
- Lisia & Altaria's sync, Sygna Suit Ingo & Chandelure's Rising Flames Hex and Hop & Zamazenta's sync get their bonus; PoMaTools ignores it.

Still not calculated, with an `unsupported-move-power` warning: power that depends on earlier moves or on damage taken (Fury Cutter, Ceaseless Edge,
Fighting Spirit Icicle Crash, Stomping Tantrum, Rage Fist of Friendship, the counterattacks), Terapagos's Tera Starstorm, HP-scaled moves (Eruption and
similar) below full HP, and anything that needs the target's sync buffs or remaining HP when the scenario does not give them.

## Circles and Big Attack Snack (2026-12-23)

- Several allied circles multiply, each by its own number of matching pairs (`circleMultiplier` in `action-damage.ts`), as PoMaTools does. Before,
  only the first active circle counted.
- Only circles on the allies' side that are still running count. Before, an expired circle or one on the opponents' side could also boost our damage,
  which was a mistake. Skills that need an allied circle already followed this rule.
- Arc Suit Kieran's "Big Attack Snack" is +200% sync power while the Sitrus Berry has uses left, PoMaTools's model for it.
- PoMaTools has no model for the grid skill "Grassy Terrain: P-Moves & S-Moves ↑3" (13087203). We use the usual 10% per rank, so 30%. Until 2026-12-23 the engine ignored it (and 12 other passives for one terrain), because specs name a terrain by its type ("Grass").

None of these has been checked in game.

## Every hit of the saved rotations (2026-12-26)

All 148 rotations saved on the site were replayed and each hit calculated again with PoMaTools' own page code, with the same grid, ranks, fields,
rebuffs, breaks and buffs. Of 2,027 different hits, 1,777 are identical now (1,641 before) and all but about 40 of the rest are within 0.3%.

Fixed on the way, none checked in game:

- Sync Move ↑ Next stops at ten ranks. It had no limit here, so a pair that saved up ranks got a sync move, or an Almighty Moonblast, that was too
  strong (up to 32 ranks in the saved orders). Bulbapedia's page on status conditions gives ten ranks as the maximum, and PoMaTools does the same.
- A type's Team Skill counts for every attack of that type, also from a pair of another type (Victor (Academy)'s Close Combat).
- "Increases the amount of damage an opponent takes from special (physical) attack moves …" (SSA Lysandre & Chi-Yu, SS Ghetsis & Chien-Pao) is its own
  ×1.2 for the whole team. The size is PoMaTools'.
- Champion Elio & Necrozma: one more gauge slot per attack and ×1.5 move power were not read.
- Passives of which only one half was read: field and extension in one ("1st Hit: Rock Zone & Extension 3"), countdown and stats in one (Juliana
  (Anniversary 2026)'s Sp. Atk +6), The Will to Protect. The decoder now refuses a partial reading.
- "Based on the target's Defense rather than Sp. Def", the ×10 of Cuprite Tera Blast, and moves that need fewer gauge slots in a form or on a field.

Left different on purpose:

- Terapagos (Stellar) follows the user-confirmed rules: Rainbow Jewel is 0.84 times PoMaTools, Kaleidoscopic 1.5 times, Tera Starstorm 2.4 times.
- Two pairs with the same Myth passive: see docs/OPEN-QUESTIONS.md.
- PoMaTools rounds after the Tera ×1.5 and the Mega form at another point (at most 0.3%), and shows one hit of Surging Strikes where we count three.
