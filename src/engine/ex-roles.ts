import { moveTextRules } from './decode-move-effects.js';
import { readMoveText } from './move-text.js';
import type { PlannerAction } from '../domain/battle-state.js';
import { POKEMON_TYPES } from '../domain/pokemon-types.js';
import { SET_AGAIN_SECONDS, TERRAIN_TYPE_IDS } from './terrain.js';
import type { StructuredMove, StructuredPair } from '../domain/structured-pair.js';

export type ExRole = 'strike' | 'support' | 'tech' | 'sprint' | 'field' | 'multi';

export function roleForId(roleId: number): ExRole | null {
  if (roleId <= 1) return 'strike';
  if (roleId === 2) return 'support';
  if (roleId === 3) return 'tech';
  if (roleId === 4) return 'sprint';
  if (roleId === 5) return 'field';
  if (roleId === 6) return 'multi';
  return null;
}

/** A Field EX sync sets its field and extends it (user-confirmed): 50 + 30 seconds, or 60 more when it is already up. */
const FIELD_ROLE_EXTENSION_SECONDS = 30;

/** The weather, terrain or zone that goes with the type of a Field EX pair's sync move. */
function fieldOfType(typeId: number): Pick<NonNullable<PlannerAction['syncField']>, 'kind' | 'id'> | null {
  const name = POKEMON_TYPES.find(([id]) => id === typeId)?.[1];
  if (!name) return null;
  if (name === 'Fire') return { kind: 'weather', id: 'sun' };
  if (name === 'Water') return { kind: 'weather', id: 'rain' };
  const terrain = Object.entries(TERRAIN_TYPE_IDS).find(([, id]) => id === typeId)?.[0];
  return terrain ? { kind: 'terrain', id: terrain } : { kind: 'zone', id: `${name} Zone` };
}

export interface SyncActionBuild {
  isEx: boolean;
  exRoleUnlocked: boolean;
}

export function createSyncAction(pair: StructuredPair, build: SyncActionBuild, syncMove: StructuredMove | null = pair.syncMove): PlannerAction {
  if (!syncMove) throw new Error(`${pair.displayName} has no sync move.`);
  const text = readMoveText(syncMove.description);
  const own = moveTextRules(syncMove, text, pair.moves), unread = [...text.unread, ...own.unread];
  const syncRoles: ExRole[] = [];
  const baseRole = roleForId(pair.roleId);
  if (build.isEx && baseRole) syncRoles.push(baseRole);
  const exRole = pair.exRoleId === null ? null : roleForId(pair.exRoleId);
  if (build.exRoleUnlocked && exRole && !syncRoles.includes(exRole)) syncRoles.push(exRole);
  const field = syncRoles.includes('field') ? fieldOfType(syncMove.typeId) : null;
  return {
    id: String(syncMove.id), label: syncMove.name, actorPairId: pair.id, kind: 'sync', gaugeCost: 0,
    damageCategory: syncMove.category === 'Physical' ? 'physical' : 'special',
    syncRoles,
    moveTarget: syncMove.target,
    typeId: syncMove.typeId,
    ...(/Become Mega/i.test(syncMove.description ?? '') ? { transformsActor: true } : {}),
    ...(field ? { syncField: { ...field, side: 'allies' as const, remainingActions: null, variant: 'normal' as const,
      baseDurationSeconds: 50, extensionSeconds: FIELD_ROLE_EXTENSION_SECONDS,
      setAgainSeconds: SET_AGAIN_SECONDS + FIELD_ROLE_EXTENSION_SECONDS } } : {}),
    effects: text.effects,
    ...(text.firstUseEffects.length ? { firstUseEffects: text.firstUseEffects } : {}),
    ...(own.rules.length ? { textRules: own.rules } : {}),
    ...(unread.length ? { unreadText: unread } : {}),
  };
}

export function syncDamageMultiplier(action: PlannerAction): number {
  return action.kind === 'sync' && action.syncRoles?.includes('tech') ? 1.5 : 1;
}

export function syncTargetCount(action: PlannerAction, opponentCount: number): number {
  return action.kind === 'sync' && action.syncRoles?.includes('strike') ? opponentCount : 1;
}
