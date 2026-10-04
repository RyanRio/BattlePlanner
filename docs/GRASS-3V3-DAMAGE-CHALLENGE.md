# Grass 3v3 Damage Challenge fixture

Captured on 2026-08-29 from the current user-observed rotation. Permanent rules are a 180-second battle, infinite-HP opponents, and zero damage from attacks that are not super effective. This fixture has three Grass-weak targets.

## Initial candidates

- Florian (Anniversary 2026) & Ogerpon: physical Grass Strike, no-decay all-target Buddy move, EX Strike sync hitting all targets, repeated Grassy Terrain after team sync, and ally-hit Physical/Sync Move Up Next accumulation.
- Urbain & Meganium: special Grass Strike, two no-decay all-target Buddy moves, Kalos Circle, Special Moves Up Next, entry countdown reduction, and a move that doubles when both damage-reduction fields are active.
- Sygna Suit Ball Guy & Electrode: Field pair with EX Sprint, Grass attacks, Galar Rush, Max Countdown 3, and the potential to establish Grassy Terrain through the Field EX sync effect.

The third slot must remain searchable. Useful candidates may contribute more through countdown acceleration, extra sync buffs, Grass rebuff, defense reduction, circles, Next effects, field extension, animation speed, or gauge efficiency than through their own direct damage.

## Exactness boundary

Lush Ivy Cudgel's structured base power is 100. PoMaTools' move 6183 handler verifies that its move-power multiplier is `100% + 50%` for each positive rank of the user's Grass Type Rebuff (150% at +1, 200% at +2, and 250% at +3). This is distinct from—and can multiply with—the normal damage multiplier from lowering an opponent's Grass Type Rebuff.

The working stage fixture uses 83 for all six enemy stats and Enlightenment 5, based on user-provided stage knowledge. Enlightenment 5 mitigates 50% of the effect of negative stat ranks: for example, the normal −6 multiplier of 0.55 becomes 0.775. Action-animation durations still need verification, so a real-time 180-second ranking remains provisional.
