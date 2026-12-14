import type { PlannerAction } from '../domain/battle-state.js';
import type { StructuredPair } from '../domain/structured-pair.js';

export type ExRole = 'strike' | 'support' | 'tech' | 'sprint' | 'field';

export function roleForId(roleId: number): ExRole | null {
  if (roleId <= 1) return 'strike';
  if (roleId === 2) return 'support';
  if (roleId === 3) return 'tech';
  if (roleId === 4) return 'sprint';
  if (roleId === 5) return 'field';
  return null;
}

export interface SyncActionBuild {
  isEx: boolean;
  exRoleUnlocked: boolean;
}

export function createSyncAction(pair: StructuredPair, build: SyncActionBuild): PlannerAction {
  if (!pair.syncMove) throw new Error(`${pair.displayName} has no sync move.`);
  const syncRoles: ExRole[] = [];
  const baseRole = roleForId(pair.roleId);
  if (build.isEx && baseRole) syncRoles.push(baseRole);
  const exRole = pair.exRoleId === null ? null : roleForId(pair.exRoleId);
  if (build.exRoleUnlocked && exRole && !syncRoles.includes(exRole)) syncRoles.push(exRole);
  const grassField = syncRoles.includes('field') && pair.syncMove.typeId === 5
    ? { kind: 'terrain' as const, id: 'Grassy Terrain', side: 'allies' as const, remainingActions: null,
      variant: 'normal' as const, baseDurationSeconds: 50, extensionSeconds: 50 }
    : undefined;
  return {
    id: String(pair.syncMove.id), label: pair.syncMove.name, actorPairId: pair.id, kind: 'sync', gaugeCost: 0,
    damageCategory: pair.syncMove.category === 'Physical' ? 'physical' : 'special',
    syncRoles,
    moveTarget: pair.syncMove.target,
    typeId: pair.syncMove.typeId,
    ...(/Become Mega/i.test(pair.syncMove.description ?? '') ? { transformsActor: true } : {}),
    ...(grassField ? { syncField: grassField } : {}),
    effects: [],
  };
}

export function syncDamageMultiplier(action: PlannerAction): number {
  return action.kind === 'sync' && action.syncRoles?.includes('tech') ? 1.5 : 1;
}

export function syncTargetCount(action: PlannerAction, opponentCount: number): number {
  return action.kind === 'sync' && action.syncRoles?.includes('strike') ? opponentCount : 1;
}
