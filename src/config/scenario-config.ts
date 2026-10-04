import { readFile } from 'node:fs/promises';
import type { PairBuildSelection } from '../domain/scenario.js';
import type { StructuredPair } from '../domain/structured-pair.js';
import { importPomaToolsGrid } from '../importers/pomatools-link.js';
import { validateGridSelection } from '../engine/grid.js';

export interface BuildConfig {
  level?: number;
  potential?: number;
  moveLevel?: number;
  superawakeningLevel?: number;
  luckySkillId?: number | null;
  isEx?: boolean;
  exRoleUnlocked?: boolean;
  selectedGridCellIds?: number[];
  pomaToolsGridUrl?: string;
  gear?: {
    attack?: number;
    specialAttack?: number;
    moveDamagePercent?: number;
    syncDamagePercent?: number;
  };
}

export interface PlannerScenarioConfig {
  battle: { maxActions: number; beamWidth: number; enforceGauge: boolean };
  defaults: Required<Pick<BuildConfig, 'level' | 'potential' | 'moveLevel' | 'superawakeningLevel' | 'isEx' | 'exRoleUnlocked'>> & { gear: Required<NonNullable<BuildConfig['gear']>> };
  pairs: Record<string, BuildConfig>;
}

const DEFAULT_CONFIG: PlannerScenarioConfig = {
  battle: { maxActions: 12, beamWidth: 10_000, enforceGauge: false },
  defaults: { level: 200, potential: 0, moveLevel: 5, superawakeningLevel: 0, isEx: true, exRoleUnlocked: true,
    gear: { attack: 0, specialAttack: 0, moveDamagePercent: 0, syncDamagePercent: 0 } },
  pairs: {},
};

export async function loadScenarioConfig(path: string): Promise<PlannerScenarioConfig> {
  const raw = JSON.parse(await readFile(path, 'utf8')) as Partial<PlannerScenarioConfig>;
  return {
    battle: { ...DEFAULT_CONFIG.battle, ...raw.battle },
    defaults: { ...DEFAULT_CONFIG.defaults, ...raw.defaults,
      gear: { ...DEFAULT_CONFIG.defaults.gear, ...raw.defaults?.gear } },
    pairs: raw.pairs ?? {},
  };
}

export function buildFromConfig(
  pair: StructuredPair,
  catalog: readonly StructuredPair[],
  config: PlannerScenarioConfig,
): PairBuildSelection {
  const override = config.pairs[pair.id] ?? {};
  let level = override.level ?? config.defaults.level;
  let potential = override.potential ?? config.defaults.potential;
  let isEx = override.isEx ?? config.defaults.isEx;
  let exRoleUnlocked = override.exRoleUnlocked ?? config.defaults.exRoleUnlocked;
  let moveLevel = override.moveLevel ?? config.defaults.moveLevel;
  if (![1, 2, 3, 4, 5].includes(moveLevel)) throw new Error(`${pair.displayName} has invalid move level ${moveLevel}.`);
  let superawakeningLevel = override.superawakeningLevel ?? config.defaults.superawakeningLevel;
  if (![0, 1, 2, 3, 4, 5].includes(superawakeningLevel)) throw new Error(`${pair.displayName} has invalid Superawakening level ${superawakeningLevel}.`);
  let selectedGridCellIds = override.selectedGridCellIds ?? [];
  if (override.pomaToolsGridUrl) {
    const imported = importPomaToolsGrid(override.pomaToolsGridUrl, catalog);
    const matching = imported.find((entry) => entry.pairId === pair.id);
    if (!matching) throw new Error(`PoMaTools grid link does not contain ${pair.displayName}.`);
    selectedGridCellIds = matching.selectedGridCellIds;
    level = matching.level; potential = matching.potential; isEx = matching.rarity === 6;
    exRoleUnlocked = matching.exRoleEnabled; moveLevel = matching.moveLevel;
    superawakeningLevel = matching.superawakeningLevel;
  }
  if (!Number.isInteger(level) || level < 1 || level > 200) throw new Error(`${pair.displayName} has invalid level ${level}.`);
  if (!Number.isInteger(potential) || potential < 0 || potential > 20) throw new Error(`${pair.displayName} has invalid potential ${potential}.`);
  if (isEx) potential = 20;
  const validation = validateGridSelection(pair, selectedGridCellIds, moveLevel as 1 | 2 | 3 | 4 | 5);
  if (!validation.valid) throw new Error(`Invalid grid for ${pair.displayName}: ${validation.errors.join(' ')}`);
  return {
    pair,
    level,
    potential,
    moveLevel: moveLevel as 1 | 2 | 3 | 4 | 5,
    superawakeningLevel: superawakeningLevel as 0 | 1 | 2 | 3 | 4 | 5,
    luckySkillId: override.luckySkillId ?? null,
    selectedGridCellIds,
    gear: { ...config.defaults.gear, ...override.gear },
    isEx,
    exRoleUnlocked,
  };
}
