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
  ranks: { currentHPPercent?: number; evasiveness?: number; attack: number; specialAttack: number; defense?: number; specialDefense?: number; speed?: number; criticalRate: number; physicalNext: number; specialNext: number; syncNext: number };
}

export interface SavedTeamSlot {
  pairId: string;
  activeLoadoutId: string;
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
    opponentCount: 1 | 2 | 3;
    syncCountdown: number;
    syncBuffRanks: number;
    enforceGauge: boolean;
    initialTerrain: 'none' | 'normal-grass' | 'ex-grass';
  };
}

export interface TeamLibrary {
  schemaVersion: 2;
  builds: SavedPairLoadout[];
  teams: SavedTeam[];
}

type LegacyTeam = Omit<SavedTeam, 'slots'> & { slots: Array<SavedTeamSlot & { loadouts: SavedPairLoadout[] }> };
export const emptyTeamLibrary = (): TeamLibrary => ({ schemaVersion: 2, builds: [], teams: [] });
export const createLibraryId = (prefix: 'team' | 'loadout'): string =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function validateBuild(build: SavedPairLoadout): void {
  if (!build || typeof build.id !== 'string' || !build.id || typeof build.name !== 'string' || !build.name.trim()
    || typeof build.pairId !== 'string' || !build.pairId || ![1, 2, 3, 4, 5].includes(build.moveLevel)
    || ![0, 1, 2, 3, 4, 5].includes(build.superawakeningLevel) || typeof build.gridUrl !== 'string'
    || typeof build.isEx !== 'boolean' || typeof build.exRoleUnlocked !== 'boolean'
    || !build.gear || !build.ranks
    || !['attack', 'specialAttack', 'moveDamagePercent', 'syncDamagePercent'].every(key =>
      typeof (build.gear as Record<string, unknown>)[key] === 'number')
    || !['attack', 'specialAttack', 'criticalRate', 'physicalNext', 'specialNext', 'syncNext'].every(key =>
      typeof (build.ranks as Record<string, unknown>)[key] === 'number')
    || (build.level !== undefined && (!Number.isInteger(build.level) || build.level < 1 || build.level > 200))
    || (build.potential !== undefined && (!Number.isInteger(build.potential) || build.potential < 0 || build.potential > 20))
    || (build.statusConditions !== undefined && (!Array.isArray(build.statusConditions) || !build.statusConditions.every(s => typeof s === 'string')))
    || !Object.values(build.gear).every(v => typeof v === 'number' && Number.isFinite(v))
    || !Object.values(build.ranks).every(v => typeof v === 'number' && Number.isFinite(v))) {
    throw new Error('Library contains an invalid sync pair build.');
  }
}

export function parseTeamLibrary(value: string): TeamLibrary {
  const parsed = JSON.parse(value);
  if (!parsed || ![1, 2].includes(parsed.schemaVersion) || !Array.isArray(parsed.teams)
    || (parsed.schemaVersion === 2 && !Array.isArray(parsed.builds))) throw new Error('Unsupported team-library file.');
  const library: TeamLibrary = { schemaVersion: 2, builds: parsed.schemaVersion === 2 ? parsed.builds : [], teams: [] };
  for (const team of parsed.teams) {
    if (!team || typeof team.id !== 'string' || !team.id || typeof team.name !== 'string'
      || !Array.isArray(team.slots) || team.slots.length !== 3 || !team.battle || !team.battle.enemy) {
      throw new Error('Team-library file contains an invalid team.');
    }
    const slots = team.slots.map((slot: LegacyTeam['slots'][number]) => {
      if (!slot || typeof slot.pairId !== 'string' || typeof slot.activeLoadoutId !== 'string') throw new Error('Invalid team slot.');
      let activeLoadoutId = slot.activeLoadoutId;
      if (parsed.schemaVersion === 1) {
        if (!Array.isArray(slot.loadouts) || !slot.loadouts.length) throw new Error('Invalid legacy team slot.');
        const ids = new Map<string, string>();
        for (const build of slot.loadouts) {
          validateBuild(build);
          if (build.pairId !== slot.pairId) throw new Error('Build does not match its team slot.');
          const existing = library.builds.find(b => b.id === build.id);
          const id = existing && JSON.stringify(existing) !== JSON.stringify(build) ? createLibraryId('loadout') : build.id;
          ids.set(build.id, id);
          if (!library.builds.some(b => b.id === id)) library.builds.push({ ...build, id });
        }
        activeLoadoutId = ids.get(slot.activeLoadoutId) ?? ids.values().next().value!;
      }
      return { pairId: slot.pairId, activeLoadoutId };
    }) as SavedTeam['slots'];
    library.teams.push({ ...team, slots });
  }
  for (const build of library.builds) validateBuild(build);
  if (new Set(library.builds.map(b => b.id)).size !== library.builds.length
    || new Set(library.teams.map(t => t.id)).size !== library.teams.length) throw new Error('Duplicate library IDs.');
  for (const team of library.teams) for (const slot of team.slots) {
    if (!library.builds.some(b => b.id === slot.activeLoadoutId && b.pairId === slot.pairId)) throw new Error('Team references a missing or mismatched build.');
  }
  return library;
}

export function upsertBuild(library: TeamLibrary, build: SavedPairLoadout): TeamLibrary {
  validateBuild(build);
  const previous = library.builds.find(b => b.id === build.id);
  if (previous && previous.pairId !== build.pairId && library.teams.some(t => t.slots.some(s => s.activeLoadoutId === build.id))) {
    throw new Error('A build used by a team must keep the same sync pair. Duplicate it to choose another pair.');
  }
  return { ...library, builds: [...library.builds.filter(b => b.id !== build.id), structuredClone(build)].sort((a, b) => a.name.localeCompare(b.name)) };
}

export function resolveTeamBuilds(library: TeamLibrary, team: SavedTeam): SavedPairLoadout[] {
  return team.slots.map(slot => {
    const build = library.builds.find(b => b.id === slot.activeLoadoutId && b.pairId === slot.pairId);
    if (!build) throw new Error('Team references a missing build.');
    return structuredClone(build);
  });
}

export function deleteBuild(library: TeamLibrary, id: string): TeamLibrary {
  if (library.teams.some(t => t.slots.some(s => s.activeLoadoutId === id))) throw new Error('This build is used by a saved team. Replace it in those teams first.');
  return { ...library, builds: library.builds.filter(b => b.id !== id) };
}

export function upsertTeam(library: TeamLibrary, team: SavedTeam): TeamLibrary {
  if (team.slots.length !== 3 || !team.name.trim()) throw new Error('A team needs a name and three builds.');
  resolveTeamBuilds(library, team);
  return { ...library, teams: [...library.teams.filter(t => t.id !== team.id), structuredClone(team)].sort((a, b) => a.name.localeCompare(b.name)) };
}

/** Import as an independent copy so existing teams never change due to an ID collision. */
export function mergeTeamLibraries(library: TeamLibrary, incoming: TeamLibrary): TeamLibrary {
  let merged = library;
  const ids = new Map<string, string>();
  for (const build of incoming.builds) {
    const id = merged.builds.some(b => b.id === build.id) ? createLibraryId('loadout') : build.id;
    ids.set(build.id, id);
    merged = upsertBuild(merged, { ...build, id });
  }
  for (const team of incoming.teams) {
    const id = merged.teams.some(t => t.id === team.id) ? createLibraryId('team') : team.id;
    merged = upsertTeam(merged, { ...team, id, slots: team.slots.map(s => ({ ...s, activeLoadoutId: ids.get(s.activeLoadoutId)! })) as SavedTeam['slots'] });
  }
  return merged;
}
