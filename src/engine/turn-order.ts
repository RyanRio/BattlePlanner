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

/** How many moves the enemies make each time they act: 1 = one after the other, 0.5 = one every second time. */
export type EnemyPace = number;
/** One enemy for every three pair moves, in ENEMY_ORDER. */
export const ENEMY_PACE: EnemyPace = 1;

/** Places in the session's enemies (center, left, right): the center moves every other time (Ryan, 2026-12-30). */
const ENEMY_ORDER = [0, 2, 0, 1];
/**
 * A flinch takes the move an enemy is about to make, and keeps it from moving while the others move this often: a flinched center comes after
 * the right and the left side. A trainer move is a move too, and one enemy can use it although all of them flinch.
 */
const FLINCH_MOVES = 2;

/** Lets the enemies move in a session, so that Move Breaks run out (PlannerBattleState.enemyClock). */
export interface EnemyClock {
  pace: EnemyPace;
  order: TurnOrder;
  /** Share of a move that is saved up, with a pace that isn't whole. */
  due: number;
  /** Enemies whose Move Breaks don't run out by themselves: whoever plays the battle says when (endBreak). */
  byHand?: readonly string[];
  /** Whose move is next, as a place in ENEMY_ORDER. One that fell or flinches is passed over, and nobody moves twice in a row while another can. */
  next: number;
  /** The enemy that moved last. */
  last?: string;
  /** Enemies that flinch, and for how many more moves of the others. */
  flinching?: Readonly<Record<string, number>>;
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

/** The enemy at a place of ENEMY_ORDER, which goes round; fewer than three enemies leave places empty. */
const enemyAt = (s: BattleSession, place: number): string => s.enemies[ENEMY_ORDER[place % ENEMY_ORDER.length]!]?.id ?? '';

/** The clock after an action: whose turn it is, and which enemies it made flinch. As in TurnOrder, only an enemy's first flinch counts. */
export function clockAfter(clock: EnemyClock, before: BattleSession, preview: Pick<ActionPreview, 'action' | 'outcomes'>, after: BattleSession): EnemyClock {
  const { since: _, ...now } = clock, step = turnStep(before, preview, after), order = nextInOrder(clock.order, step).order;
  const has = (s: BattleSession, id: string) => s.enemies.find((enemy) => enemy.id === id)!.conditions.some((c) => c.toLowerCase() === 'flinching');
  const standing = after.enemies.filter((enemy) => !enemy.fainted).map(({ id }) => id);
  let hit = standing.filter((id) => has(after, id) && !has(before, id)), { next } = clock;
  if (step.flinch) {
    // All of them: the move that was due is lost, and the one after it is the first to move again.
    const following = (id?: string) => { while (!standing.includes(enemyAt(after, next)) || enemyAt(after, next) === (id ?? clock.last) && standing.length > 1) next++; return enemyAt(after, next); };
    const first = standing.length > 1 ? following(following()) : standing[0];
    hit = standing.filter((id) => id !== first);
  }
  return { ...now, order, next: next % ENEMY_ORDER.length, ...(hit.length ? { flinching: { ...now.flinching, ...Object.fromEntries(hit.map((id) => [id, FLINCH_MOVES])) } } : {}) };
}

/**
 * The session as the action finds it: when the enemies act first, they have, and Move Breaks are nearer their end. Without a clock, or when
 * the enemies don't act before this action, it is the same session. Doing it twice changes nothing more.
 */
export function enemiesActBefore(s: BattleSession, action: Pick<PlannerAction, 'actorPairId' | 'kind'>): BattleSession {
  const clock = s.battle.enemyClock;
  if (!clock || nextInOrder(clock.order, { actorPairId: action.actorPairId, sync: action.kind === 'sync' }).before !== 'enemy-turn') return s;
  const standing = s.enemies.filter((enemy) => !enemy.fainted).map((enemy) => enemy.id);
  const breaks: Breaks = { ...s.battle.opponentBreaks }, saved = clock.due + clock.pace + 1e-9, moves = Math.min(standing.length, Math.floor(saved));
  let { next, last, flinching = {} } = clock;
  for (let move = 0; move < moves; move++) {
    const able = standing.filter((id) => !flinching[id]), others = able.filter((id) => id !== last), from = others.length ? others : able;
    flinching = Object.fromEntries(Object.entries(flinching).flatMap(([id, left]) => (left > 1 ? [[id, left - 1]] : [])));
    if (!from.length) continue;
    while (!from.includes(enemyAt(s, next))) next++;
    const id = last = enemyAt(s, next);
    if (breaks[id] && !clock.byHand?.includes(id)) breaks[id] = breaksAfterMove(breaks[id]);
    next++;
  }
  const { since: _, ...was } = clock, { order, last: _last, flinching: _flinching, ...rest } = was;
  return { ...s, battle: { ...s.battle, opponentBreaks: breaks, enemyClock: { ...rest, due: saved - Math.floor(saved), next: next % ENEMY_ORDER.length, ...(last ? { last } : {}), ...(Object.keys(flinching).length ? { flinching } : {}),
    order: { ...battleStart, enemyTurns: order.enemyTurns + 1, flinch: order.flinch && { held: null } }, since: { clock: was, breaks: s.battle.opponentBreaks } } } };
}
