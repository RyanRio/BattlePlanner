import type { Stats } from './pair.js';

export interface StructuredMove {
  id: number;
  name: string;
  description: string | null;
  category: string;
  group: string;
  typeId: number;
  target: string;
  gauge: number;
  basePower: number;
  accuracy: number;
  uses: number;
  tags: string;
  parameters: Array<string | null>;
}

export interface StructuredPair {
  schemaVersion: 2;
  id: string;
  trainerId: string;
  trackerPairId: string;
  trainerBaseId: number;
  monsterId: string;
  monsterBaseId: number;
  displayName: string;
  trainerName: string;
  pokemonName: string;
  roleId: number;
  typeId: number;
  weaknessTypeId: number;
  rarity: number;
  scheduleId: string;
  exAvailable: boolean;
  exRoleId: number | null;
  superawakening?: {
    maxLevel: 5;
    passiveId: number;
    passiveSkillIds: number[];
  };
  stats: {
    maxLevel: Stats;
    maxLevelFiveStarPlus: Stats;
    rawProgression: Record<keyof Stats, number[]>;
  };
  moves: StructuredMove[];
  syncMove: StructuredMove | null;
  passiveSkillIds: number[];
  teamSkillIds: number[];
  teamSkills: Array<{
    id: number;
    themeId: number;
    theme: string;
    group: 'type' | 'category' | 'description';
  }>;
  gridNodeCount: number;
  grid: Array<{
    cellId: number;
    abilityId: string;
    energyCost: number;
    orbCost: number;
    requiredMoveLevel: number;
    x: number;
    y: number;
    z: number;
  }>;
  source: {
    provider: 'brybry-structured';
    sourceVersion: string;
  };
}
