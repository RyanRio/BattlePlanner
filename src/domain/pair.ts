export interface PowerRange {
  min: number;
  max: number;
}

export interface Stats {
  hp: number;
  attack: number;
  defense: number;
  specialAttack: number;
  specialDefense: number;
  speed: number;
}

export interface PairForm {
  name: string;
  stats: {
    fiveStar: Stats;
    fiveStarPlus: Stats;
  };
  passiveSkills: TextEffect[];
  moves: Move[];
}

export interface TextEffect {
  name: string;
  description: string;
  structured: false;
}

export interface Move {
  name: string;
  type: string | null;
  category: 'physical' | 'special' | 'status' | 'unknown';
  power: PowerRange | null;
  accuracy: number | null;
  gauge: number | null;
  target: string;
  description: string;
  uses: number | null;
}

export interface SyncMove extends Omit<Move, 'accuracy' | 'gauge' | 'uses'> {
  exEffect: string | null;
  exRoleEffect: string | null;
}

export interface ImportWarning {
  code: string;
  message: string;
  source: string;
}

export interface NormalizedPair {
  schemaVersion: 1;
  id: string;
  displayName: string;
  trainerName: string;
  pokemonNames: string[];
  role: string | null;
  type: string | null;
  weakness: string | null;
  forms: PairForm[];
  syncMove: SyncMove | null;
  gridNodeCount: number;
  source: {
    provider: 'brybry-sheet';
    file: string;
  };
  warnings: ImportWarning[];
}
