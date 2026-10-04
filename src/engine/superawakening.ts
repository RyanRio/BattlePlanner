import type { PairBuildSelection } from '../domain/scenario.js';
import { roleForId } from './ex-roles.js';

export interface SuperawakeningDamageBonuses {
  statMultiplier: number;
  movePowerMultiplier: number;
  syncPowerMultiplier: number;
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
  return {
    statMultiplier: level >= 1 ? 1.1 : 1,
    movePowerMultiplier: strikeTrack
      ? (level >= 4 ? 1.3 : level >= 2 ? 1.1 : 1)
      : techTrack && level >= 3 ? 1.2 : 1,
    syncPowerMultiplier: techTrack
      ? (level >= 4 ? 1.3 : level >= 2 ? 1.1 : 1)
      : strikeTrack && level >= 3 ? 1.2 : 1,
    passiveSkillIds: level >= 5 ? [...(build.pair.superawakening?.passiveSkillIds ?? [])] : [],
  };
}
