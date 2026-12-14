import type { Stats } from '../domain/pair.js';
import type { StructuredPair } from '../domain/structured-pair.js';

const BREAKPOINT_LEVELS = [1, 30, 45, 100, 120, 140, 200] as const;

/** Matches PoMaTools' piecewise-linear StatValueCalculator, including flooring. */
export function statAtLevel(values: readonly number[], level: number): number {
  const bounded = Math.max(1, Math.min(200, Math.floor(level)));
  let upper = BREAKPOINT_LEVELS.findIndex((point) => bounded <= point);
  if (upper <= 0) return Math.floor(values[0] ?? 0);
  if (upper < 0) upper = BREAKPOINT_LEVELS.length - 1;
  const lower = upper - 1;
  const lowerLevel = BREAKPOINT_LEVELS[lower]!;
  const upperLevel = BREAKPOINT_LEVELS[upper]!;
  const lowerValue = values[lower] ?? values.at(-1) ?? 0;
  const upperValue = values[upper] ?? values.at(-1) ?? lowerValue;
  return Math.floor(lowerValue + (upperValue - lowerValue) * (bounded - lowerLevel) / (upperLevel - lowerLevel));
}

export function buildStats(pair: StructuredPair, level = 200, potential = 0, isEx = false): Stats {
  const boundedPotential = isEx ? 20 : Math.max(0, Math.min(20, Math.floor(potential)));
  const baseRarity = Number.isFinite(pair.rarity) ? pair.rarity : 5;
  const currentRarity = isEx ? 6 : Math.max(5, baseRarity);
  const raritySteps = Math.max(0, currentRarity - baseRarity);
  const baseFiveStar = baseRarity === 5;
  if (pair.stats.formStatsAtMaxLevelOnly && level !== 200)
    throw new Error(`${pair.displayName}'s current form has stats only for level 200.`);
  const result = {} as Stats;
  for (const stat of ['hp', 'attack', 'defense', 'specialAttack', 'specialDefense', 'speed'] as const) {
    const progression = pair.stats.rawProgression?.[stat];
    const base = progression?.length ? statAtLevel(progression, level) : pair.stats.maxLevel[stat];
    const hp = stat === 'hp';
    const rarityBonus = raritySteps * (baseFiveStar ? (hp ? 100 : 40) : (hp ? 40 : 20));
    const potentialBonus = boundedPotential * (baseFiveStar ? (hp ? 5 : 2) : (hp ? 2 : 1));
    result[stat] = base + rarityBonus + potentialBonus;
  }
  return result;
}
