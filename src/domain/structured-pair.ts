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

/** A move the pair gets during battle (another form's move, a Tera Terastal move, a move that turns into another one). */
export interface InBattleMove {
  move: StructuredMove;
  /** Move or sync move whose place it takes; null for an additional move (Tera moves). */
  replaces: number | null;
  /** In-battle forms that have it; null = every form, once the replaced move has been used ("Replaces this move with …"). */
  forms: string[] | null;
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
  /** Moves an Academy pair can learn in its grid, three at most; see engine/learned-moves.ts. */
  learnableMoves?: StructuredMove[];
  syncMove: StructuredMove | null;
  /** What the pair can use as its max move, once per battle in all (each of its moves turns into one of these). Omitted = it can't Dynamax. */
  maxMoves?: StructuredMove[];
  inBattleMoves?: InBattleMove[];
  passiveSkillIds: number[];
  /** Lucky skills only this pair can get (Tower, Gym Battle and its own cookies). Omitted = it has none. */
  luckyCookies?: import('./lucky-skills.js').LuckyCookieSkill[];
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
    /** The move this cell teaches. It costs no energy, but is a choice and never on by itself. */
    learnsMoveId?: number;
  }>;
  source: {
    provider: 'brybry-structured';
    sourceVersion: string;
  };
}
