export interface DamageChallengeStage {
  id: string;
  label: string;
  capturedOn: string;
  durationSeconds: 180;
  opponentCount: 1 | 3;
  weaknessTypeId: number;
  infiniteHp: true;
  nonSuperEffectiveDamage: 'zero';
  enemy: {
    stats: { hp: number; attack: number; defense: number; specialAttack: number; specialDefense: number; speed: number };
    enlightenmentRank: number;
  };
  candidatePairIds: string[];
  exactnessNotes: string[];
}
