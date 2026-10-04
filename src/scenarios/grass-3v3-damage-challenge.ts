import type { DamageChallengeStage } from '../domain/damage-challenge.js';

/** Current user-observed rotation, captured separately from permanent rules. */
export const GRASS_3V3_DAMAGE_CHALLENGE_2026_08_29: DamageChallengeStage = {
  id: 'damage-challenge-grass-3v3-2026-08-29',
  label: 'Grass-weak 3v3 Damage Challenge',
  capturedOn: '2026-08-29',
  durationSeconds: 180,
  opponentCount: 3,
  weaknessTypeId: 5,
  infiniteHp: true,
  nonSuperEffectiveDamage: 'zero',
  enemy: {
    stats: { hp: 83, attack: 83, defense: 83, specialAttack: 83, specialDefense: 83, speed: 83 },
    enlightenmentRank: 5,
  },
  candidatePairIds: [
    '10286400000', // Florian (Anniversary 2026) & Ogerpon
    '10367000000', // Urbain & Meganium
    '10282100000', // Sygna Suit Ball Guy & Electrode
  ],
  exactnessNotes: [
    'The current rotation and Grass weakness are user-observed.',
    'The 83 base stats and Enlightenment 5 are currently recorded from user-provided stage knowledge.',
    'Real-time optimization requires measured move, sync, and animation durations.',
  ],
};
