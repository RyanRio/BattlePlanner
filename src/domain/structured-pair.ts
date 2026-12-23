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
    /**
     * Set for a pair in an in-battle form (Mega etc.): each stat's percentage of the base form's stat. It applies at every
     * level, after the EX, potential, EX role, superawakening and gear bonuses, and before grid and Team Skill bonuses.
     */
    formScale?: Stats;
  };
  moves: StructuredMove[];
  syncMove: StructuredMove | null;
  passiveSkillIds: number[];
  /** In-battle forms (Mega, Primal, Tera, sync-move variants) and the starting one; see data/normalized/pair-forms.json. */
  forms?: import('../importers/pair-forms.js').PairForm[];
  baseForm?: string;
  /** Set on a pair returned by pairInForm: the in-battle form it is in. Omitted = the base form. */
  currentForm?: string;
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
