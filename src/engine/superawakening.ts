import type { PairBuildSelection } from '../domain/scenario.js';
import { roleForId } from './ex-roles.js';

export interface SuperawakeningDamageBonuses {
  statMultiplier: number;
  /** Percentage points added to the move-level power bonus (5/5 is +20%), summed over the unlocked ranks. */
  movePowerPercent: number;
  syncPowerPercent: number;
  passiveSkillIds: number[];
}

export function superawakeningBonuses(build: PairBuildSelection): SuperawakeningDamageBonuses {
  const level = build.superawakeningLevel ?? 0;
  if (!Number.isInteger(level) || level < 0 || level > 5) {
    throw new Error(`${build.pair.displayName} has invalid Superawakening level ${level}.`);
  }
  if (level > 0 && !build.pair.superawakening) {
    throw new Error(`${build.pair.displayName} does not have Superawakening data.`);
  }

  const role = roleForId(build.pair.roleId);
  const strikeTrack = role === 'strike' || role === 'sprint';
  const techTrack = role === 'tech' || role === 'field';
  // Rank 2 gives +10 and rank 4 a further +30 on the role's main track; rank 3 gives +20 on the other.
  const twoStep = (level >= 2 ? 10 : 0) + (level >= 4 ? 30 : 0);
  const oneStep = level >= 3 ? 20 : 0;
  return {
    statMultiplier: level >= 1 ? 1.1 : 1,
    movePowerPercent: strikeTrack ? twoStep : techTrack ? oneStep : 0,
    syncPowerPercent: techTrack ? twoStep : strikeTrack ? oneStep : 0,
    passiveSkillIds: level >= 5 ? [...(build.pair.superawakening?.passiveSkillIds ?? [])] : [],
  };
}
