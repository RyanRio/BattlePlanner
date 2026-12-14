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
    /** Set for a form whose stats are known only at max level (Mega forms): other levels are refused. */
    formStatsAtMaxLevelOnly?: true;
  };
  moves: StructuredMove[];
  syncMove: StructuredMove | null;
  passiveSkillIds: number[];
  /** In-battle forms (Mega, Primal, Tera, sync-move variants) and the starting one; see data/normalized/pair-forms.json. */
  forms?: import('../importers/pair-forms.js').PairForm[];
  baseForm?: string;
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
