// When the enemies act in a gym battle (Ryan, 2026-12-25): once every pair has queued a move, the enemies' next action comes before the
// pairs' next moves. So between two enemy turns each pair makes at most one move, three in all, and a sync move can go in front of them.
// Only flinching stops the enemies: their attack is lost and the pairs go on. The pair that made them flinch is held up all the same,
// because the enemies still have trainer moves to use, unless the flinch comes from one of its passives (Staggering).
import type { PlannerAction, PlannerBattleState } from '../domain/battle-state.js';
import type { ActionPreview, BattleSession } from './battle-session.js';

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

const flinching = (s: Pick<BattleSession, 'enemies'>) => { const alive = s.enemies.filter((enemy) => !enemy.fainted); return alive.length > 0 && alive.every((enemy) => enemy.conditions.some((c) => c.toLowerCase() === 'flinching')); };

/** Whether this is the first sync move of an Arc Suit pair. */
export const busyAfterSync = (s: BattleSession, action: PlannerAction): boolean => action.kind === 'sync' && s.battle.pairStates[action.actorPairId]!.syncsUsed === 0
  && s.context.builds.some(({ pair }) => pair.id === action.actorPairId && pair.displayName.startsWith('Arc Suit'));

/** The action as the turn order sees it. The session keeps the flinching condition for good, so only a battle's first flinch of all enemies counts. */
export function turnStep(before: BattleSession, { action, outcomes }: Pick<ActionPreview, 'action' | 'outcomes'>, after: BattleSession): TurnStep {
  const own = outcomes.some((o) => !o.optional && o.apply?.kind === 'enemy-condition' && o.apply.condition === 'Flinching');
  return { actorPairId: action.actorPairId, sync: action.kind === 'sync', busy: busyAfterSync(before, action), flinch: flinching(after) && !flinching(before) ? (own ? 'move' : 'passive') : null };
}

/** How many enemies move each time the enemies act: 1 = one after the other, 3 = all of them, 0.5 = one every second time. */
export type EnemyPace = number;
/** One enemy for every three pair moves, and the enemies take turns (docs/OPEN-QUESTIONS.md: which one starts is assumed). */
export const ENEMY_PACE: EnemyPace = 1;

/** Lets the enemies move in a session, so that Move Breaks run out (PlannerBattleState.enemyClock). */
export interface EnemyClock {
  pace: EnemyPace;
  order: TurnOrder;
  /** Share of a move that is saved up, with a pace that isn't whole. */
  due: number;
  /** Enemies whose Move Breaks don't run out by themselves: whoever plays the battle says when (endBreak). */
  byHand?: readonly string[];
  /** Whose move is next, as a place in the session's enemies; one that fell is passed over. */
  next: number;
  /** The enemies acted right before the last action: what it was before that, for undo. */
  since?: { clock: EnemyClock; breaks: PlannerBattleState['opponentBreaks'] };
}
export const startClock = (pace: EnemyPace, byHand: readonly string[] = []): EnemyClock => {
  if (!Number.isFinite(pace) || pace <= 0) throw new Error('The enemies need a pace above 0.');
  return { pace, order: battleStart, due: 0, next: 0, ...(byHand.length ? { byHand: [...byHand] } : {}) };
};

type Breaks = NonNullable<PlannerBattleState['opponentBreaks']>;
/** Move Breaks after a move of the enemy that has them. */
export const breaksAfterMove = (breaks: Breaks[string]): Breaks[string] => Object.fromEntries(Object.entries(breaks).flatMap(([category, effect]) =>
  effect && effect.remainingMoves > 1 ? [[category, { ...effect, remainingMoves: effect.remainingMoves - 1 }]] : []));

/**
 * The session as the action finds it: when the enemies act first, they have, and Move Breaks are nearer their end. Without a clock, or when
 * the enemies don't act before this action, it is the same session. Doing it twice changes nothing more.
 */
export function enemiesActBefore(s: BattleSession, action: Pick<PlannerAction, 'actorPairId' | 'kind'>): BattleSession {
  const clock = s.battle.enemyClock;
  if (!clock || nextInOrder(clock.order, { actorPairId: action.actorPairId, sync: action.kind === 'sync' }).before !== 'enemy-turn') return s;
  const standing = s.enemies.filter((enemy) => !enemy.fainted).length;
  const breaks: Breaks = { ...s.battle.opponentBreaks }, saved = clock.due + clock.pace + 1e-9, moves = Math.min(standing, Math.floor(saved));
  let next = clock.next;
  for (let move = 0; move < moves; move++) {
    while (s.enemies[next % s.enemies.length]!.fainted) next++;
    const { id } = s.enemies[next % s.enemies.length]!;
    if (breaks[id] && !clock.byHand?.includes(id)) breaks[id] = breaksAfterMove(breaks[id]);
    next++;
  }
  const { since: _, ...was } = clock, { order } = clock;
  return { ...s, battle: { ...s.battle, opponentBreaks: breaks, enemyClock: { ...was, due: saved - Math.floor(saved), next: next % s.enemies.length,
    order: { ...battleStart, enemyTurns: order.enemyTurns + 1, flinch: order.flinch && { held: null } }, since: { clock: was, breaks: s.battle.opponentBreaks } } } };
}
