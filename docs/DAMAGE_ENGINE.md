# Damage-engine research and implementation

Checked against PoMaTools on 2026-12-23; see [POMATOOLS_COMPARISON.md](POMATOOLS_COMPARISON.md) for the results and the remaining differences.

## Observed calculation stages

Behavioral inspection of the current and legacy PoMaTools calculators, cross-checked against community formula research, produced this initial pipeline:

1. Calculate level/stat progression and permanent build additions.
2. Calculate move-level power with an inner floor: `base + floor(base × (moveLevel - 1) × 0.05)`. Superawakening's power bonus is added to that
   percentage. Then apply the Tech EX sync ×1.5 (rounded up) and base-power multipliers such as Hit the Gas (rounded down).
3. Add active grid move-power nodes.
4. Apply additive passive/configuration power boosts and floor.
5. Apply a move-specific conditional power multiplier and floor.
6. Apply offensive stat rank and floor; apply passive stat multipliers in their own floored stages.
7. Apply the defensive rank and floor. A critical hit ignores positive defensive ranks.
8. Multiply environment factors such as field, circle, rebuff, super-effective, critical, AoE decay, and sync buffs.
9. Produce eleven results with rolls from `0.90` through `1.00`, flooring each final result.

The currently observed main damage expression is:

```text
floor(movePower × (effectiveAttack × 0.5 / effectiveDefense)
      × environment × gearDamageMultiplier × randomRoll)
```

`gearDamageMultiplier` is `1 + percent/100`: with a team gear set (`PairBuildSelection.resolvedGear`) the percent is the sum of the gear effects whose conditions hold for this action, else the build's manual move / sync gear %; see [GEAR.md](GEAR.md) "How it's computed".

This is an implementation hypothesis until golden cases cover each modifier family. The engine exposes every intermediate value so a disagreement identifies a stage instead of only producing a different final number.

### Displayed power versus pre-passive power

Calculator UIs may show power after applicable passive boosts. For example, 5/5 Sand Tomb has move-level power 45; with the minimum 10% Earth Myth boost its displayed/final power becomes `floor(45 × 1.10) = 49`. That `49` must not be treated as pre-passive power and boosted again.

The verified Arc Suit Cynthia fixture uses 510 Attack, +40 gear, +6 Attack, 114 target Defense, a critical hit, and one Ground pair. It matches the observed PoMaTools output of 287–319.

## Modifier groups observed in PoMaTools

- Additive passive power boosts, with special multiplicative exceptions such as gauge-cost scaling.
- Physical Moves ↑ Next / Special Moves ↑ Next: 40% per rank.
- Sync Move ↑ Next: 10% per rank, at most ten ranks.
- Weather, terrain, and zone: normally ×1.5.
- Critical hit: ×1.5.
- Super-effective: ×2, with Super Effective ↑ Next multiplying that by ×1.5.
- Sync buff: `1 + 0.5 × ranks`.
- Type rebuff multipliers: ×1.3, ×1.5, and ×1.6 for one through three lowered ranks.
- Multi-target decay factors observed as 1, 2/3, and 1/2 depending on target scope, with non-decay exceptions.

## Typed-mechanics status

- All observed numeric sync-grid ability types are decoded structurally: six stats, passive reference, additional move effect, move power, accuracy, and learned move.
- Passive names/descriptions are reconstructed from Brybry's parameter arrays and localized message fragments.
- Only mechanically verified passive families become executable. Everything else remains an `unsupported` mechanic with its resolved text.
- Initial executable families include Critical Strike, Weathered Warrior, direct percentage move boosts, Arc-style team-scaled damage boosts, entry rebuff changes, and guaranteed critical attacks.

This conservative coverage rule is intentional: a result involving an unsupported relevant passive cannot be labeled exact.

## Team Skills

Team Skills are fixed at level 4. A theme activates when at least two distinct team members share it. Each member then contributes its own role-specific maximum bonus for that active theme, so mixed-role teams do not contribute equal amounts.

Type Team Skill Attack/Sp. Atk applies only when the calculated attack matches that type. HP and other stats still apply. Region, trainer-category, fashion, and descriptive themes apply their bonuses without a move-type condition.

The resolver returns:

- the complete active-theme list and number of matching members;
- accumulated HP, Attack, Defense, Sp. Atk, Sp. Def, and Speed;
- one trace contribution per pair and theme;
- the conditional attack type for type-based contributions.

These flat stats enter the damage pipeline before in-battle rank multiplication.
