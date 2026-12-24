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

/** Flat stats added by an unlocked EX role, by role ID. */
const EX_ROLE_STATS: Record<number, Partial<Stats>> = {
  0: { hp: 60, attack: 40, specialAttack: 40 },
  1: { hp: 60, attack: 40, specialAttack: 40 },
  2: { hp: 60, defense: 40, specialDefense: 40 },
  3: { hp: 60, attack: 20, defense: 20, specialAttack: 20, specialDefense: 20 },
  4: { hp: 60, attack: 20, specialAttack: 20, speed: 40 },
  5: { hp: 60, defense: 20, specialDefense: 20, speed: 40 },
};

export interface StatBonuses {
  exRoleUnlocked?: boolean;
  /** Superawakening's stat multiplier; it applies to the level stat only, before the EX, potential and EX role bonuses. */
  superawakeningMultiplier?: number;
}

/** The pair's stats before gear, its in-battle form's scaling, grid and Team Skills. */
export function buildStats(pair: StructuredPair, level = 200, potential = 0, isEx = false, bonuses: StatBonuses = {}): Stats {
  // Going 6★ EX takes 20/20 potential at every rarity below it, and that is the whole bonus: +40 (HP +100) for a 5★ pair. The game data
  // also has 20 power-ups for the 6★ tier, but pairs don't have them (user and Brybry, 2026-12-24: Red (1996) has 484 Sp. Atk).
  const boundedPotential = isEx ? 0 : Math.max(0, Math.min(20, Math.floor(potential)));
  const baseRarity = Number.isFinite(pair.rarity) ? pair.rarity : 5;
  const currentRarity = isEx ? 6 : Math.max(5, baseRarity);
  const raritySteps = Math.max(0, currentRarity - baseRarity);
  const baseFiveStar = baseRarity === 5;
  const exRoleStats = bonuses.exRoleUnlocked && pair.exRoleId !== null ? EX_ROLE_STATS[pair.exRoleId] ?? {} : {};
  const result = {} as Stats;
  for (const stat of ['hp', 'attack', 'defense', 'specialAttack', 'specialDefense', 'speed'] as const) {
    const progression = pair.stats.rawProgression?.[stat];
    const levelStat = progression?.length ? statAtLevel(progression, level) : pair.stats.maxLevel[stat];
    const base = Math.floor(levelStat * (bonuses.superawakeningMultiplier ?? 1) + 1e-9);
    const hp = stat === 'hp';
    const rarityBonus = raritySteps * (baseFiveStar ? (hp ? 100 : 40) : (hp ? 40 : 20));
    const potentialBonus = boundedPotential * (baseFiveStar ? (hp ? 5 : 2) : (hp ? 2 : 1));
    result[stat] = base + rarityBonus + potentialBonus + (exRoleStats[stat] ?? 0);
  }
  return result;
}

/** What the pair's in-battle form (Mega etc.) adds to a stat that already includes gear. */
export function formStatBonus(pair: StructuredPair, stat: keyof Stats, statWithGear: number): number {
  return Math.floor((statWithGear * (pair.stats.formScale?.[stat] ?? 100)) / 100) - statWithGear;
}
