import type { EnemyState } from './scenario.js';
import type { TimedField } from './battle-state.js';
export interface SavedPairLoadout {
  id: string;
  name: string;
  pairId: string;
  level?: number;
  potential?: number;
  moveLevel: 1 | 2 | 3 | 4 | 5;
  superawakeningLevel: 0 | 1 | 2 | 3 | 4 | 5;
  luckySkillId?: number | null;
  isEx: boolean;
  exRoleUnlocked: boolean;
  gridUrl: string;
  gear: { attack: number; specialAttack: number; moveDamagePercent: number; syncDamagePercent: number };
  typeRebuffRanks?: Record<number, number>;
  statusConditions?: string[];
  superEffectiveUpNext?: boolean;
  ranks: { currentHPPercent?: number; evasiveness?: number; attack: number; specialAttack: number; speed?: number; criticalRate: number; physicalNext: number; specialNext: number; syncNext: number };
}

export interface SavedTeamSlot {
  pairId: string;
  activeLoadoutId: string;
  loadouts: SavedPairLoadout[];
}

export interface SavedTeam {
  id: string;
  name: string;
  updatedAt: string;
  slots: [SavedTeamSlot, SavedTeamSlot, SavedTeamSlot];
  battle: {
    enemy: EnemyState;
    initialFields?: TimedField[];
    moveGauge?: number;
    weaknessTypeId: number;
    opponentCount: 1 | 3;
    syncCountdown: number;
    syncBuffRanks: number;
    enforceGauge: boolean;
    initialTerrain: 'none' | 'normal-grass' | 'ex-grass';
  };
}

export interface TeamLibrary {
  schemaVersion: 1;
  teams: SavedTeam[];
}

export const emptyTeamLibrary = (): TeamLibrary => ({ schemaVersion: 1, teams: [] });
export const createLibraryId = (prefix: 'team' | 'loadout'): string =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function parseTeamLibrary(value: string): TeamLibrary {
  const parsed = JSON.parse(value) as Partial<TeamLibrary>;
  if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.teams)) throw new Error('Unsupported team-library file.');
  for (const team of parsed.teams) {
    if (!team || typeof team.id !== 'string' || typeof team.name !== 'string' || !Array.isArray(team.slots) || team.slots.length !== 3) {
      throw new Error('Team-library file contains an invalid team.');
    }
  }
  return parsed as TeamLibrary;
}

export function upsertTeam(library: TeamLibrary, team: SavedTeam): TeamLibrary {
  const teams = library.teams.filter((candidate) => candidate.id !== team.id);
  return { schemaVersion: 1, teams: [...teams, team].sort((a, b) => a.name.localeCompare(b.name)) };
}
