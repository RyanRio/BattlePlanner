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

- With a lowered Attack or Sp. Atk rank and no critical hit, PoMaTools ignores the lowered rank. We apply it. Not checked in game.
- PoMaTools rounds 2/3 to 0.6666 for two targets, and floating-point error makes some of its defenses 1 lower.
- PoMaTools expects you to enter critical hits and lowered rebuffs yourself. We apply them when a passive guarantees them.
- Terapagos (Stellar) follows the user-confirmed rules instead.

Not modelled yet: attacks whose own text raises their power ("The more the user's Speed is raised, the greater the power of this attack").
They carry an `unsupported-move-power` warning, so they are never called exact.
