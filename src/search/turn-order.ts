// When the enemies act in a gym battle (Ryan, 2026-12-25): once every pair has queued a move, the enemies' next action comes before the
// pairs' next moves. So between two enemy turns each pair makes at most one move, three in all, and a sync move can go in front of them.
// Only flinching stops the enemies: their attack is lost and the pairs go on. The pair that made them flinch is held up all the same,
// because the enemies still have trainer moves to use, unless the flinch comes from one of its passives (Staggering).
import type { PlannerAction } from '../domain/battle-state.js';
import { aliveEnemies, type ActionPreview, type BattleSession } from '../engine/battle-session.js';

const MOVES_PER_TURN = 3;

/** What the pairs did since the enemies last acted (or lost their turn). */
export interface TurnOrder {
  /** Pairs that can't move again before the enemies act. */
  moved: readonly string[];
  moves: number;
  synced: boolean;
  /** The enemies lost their turn before this stretch, so a sync move doesn't have to wait for them. */
  free: boolean;
  /** All enemies flinch and lose their next turn; `held` is the pair that can't use that, or null. */
  flinch: { held: string | null } | null;
  /** Times the enemies have acted. */
  enemyTurns: number;
}
export const battleStart: TurnOrder = { moved: [], moves: 0, synced: false, free: false, flinch: null, enemyTurns: 0 };

export interface TurnStep { actorPairId: string; sync: boolean; /** Whether all enemies flinch from this action, by its own text or by a passive of the user. */ flinch?: 'move' | 'passive' | null;
  /** The first sync move of an Arc Suit pair: its passives keep the pair from queueing a move right after it (Ryan, 2026-12-26). */
  busy?: boolean }

/** The state after an action, and whether the enemies act or lose their turn right before it. */
export function nextInOrder(order: TurnOrder, step: TurnStep): { order: TurnOrder; before: 'enemy-turn' | 'lost-turn' | null } {
  const { actorPairId: actor, sync, busy } = step;
  const full = sync ? order.synced || (order.moves > 0 && !order.free) : order.moves === MOVES_PER_TURN || order.moved.includes(actor);
  let now = order, before: 'enemy-turn' | 'lost-turn' | null = null;
  if (full) {
    before = order.flinch && order.flinch.held !== actor ? 'lost-turn' : 'enemy-turn';
    now = { ...battleStart, enemyTurns: order.enemyTurns + (before === 'enemy-turn' ? 1 : 0),
      ...(before === 'lost-turn' ? { free: true, moved: order.flinch!.held ? [order.flinch!.held] : [] }
        // A trainer move for the pair that was held up; the lost attack is still to come.
        : { flinch: order.flinch && { held: null } }) };
  }
  const flinch = step.flinch ? { held: step.flinch === 'move' ? actor : null } : now.flinch;
  return { before, order: sync ? { ...now, moved: busy ? [...now.moved, actor] : now.moved, synced: true, flinch } : { ...now, moved: [...now.moved, actor], moves: now.moves + 1, flinch } };
}

const flinching = (s: BattleSession) => { const alive = aliveEnemies(s); return alive.length > 0 && alive.every((enemy) => enemy.conditions.some((c) => c.toLowerCase() === 'flinching')); };

/** Whether this is the first sync move of an Arc Suit pair. */
export const busyAfterSync = (s: BattleSession, action: PlannerAction): boolean => action.kind === 'sync' && s.battle.pairStates[action.actorPairId]!.syncsUsed === 0
  && s.context.builds.some(({ pair }) => pair.id === action.actorPairId && pair.displayName.startsWith('Arc Suit'));

/** The action as the turn order sees it. The session keeps the flinching condition for good, so only a battle's first flinch of all enemies counts. */
export function turnStep(before: BattleSession, { action, outcomes }: Pick<ActionPreview, 'action' | 'outcomes'>, after: BattleSession): TurnStep {
  const own = outcomes.some((o) => !o.optional && o.apply?.kind === 'enemy-condition' && o.apply.condition === 'Flinching');
  return { actorPairId: action.actorPairId, sync: action.kind === 'sync', busy: busyAfterSync(before, action), flinch: flinching(after) && !flinching(before) ? (own ? 'move' : 'passive') : null };
}

/** How the enemies' turns count in a search. */
export interface EnemyTurnLimits {
  /** Enemy turns the number of actions already allows for; each one more takes `cost` of an action from it. */
  usual: number;
  cost: number;
  /** The enemies don't act more often than this, so an order that needs more can't be played. */
  most: number;
}
/**
 * Limits for an attack of so many tickets. One enemy turn per three actions is usual. An enemy turn is quicker than a buddy move (Ryan), so
 * one more counts as half an action. Played orders have 1 or 2 enemy turns with one ticket, 5 with two and 7 to 12 with three.
 */
export const enemyTurnLimits = (tickets: number): EnemyTurnLimits => ({ usual: 3 * tickets, cost: 0.5, most: 4 * tickets });
/** Actions used up by an order's enemy turns beyond the usual ones. */
export const extraTime = (enemyTurns: number, limits: EnemyTurnLimits): number => Math.max(0, enemyTurns - limits.usual) * limits.cost;
