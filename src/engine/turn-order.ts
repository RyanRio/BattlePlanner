// When the enemies act in a gym battle (Ryan, 2026-12-25): once every pair has queued a move, the enemies' next action comes before the
// pairs' next moves. So between two enemy turns each pair makes at most one move, three in all, and a sync move can go in front of them.
// Only flinching stops the enemies: their attack is lost and the pairs go on. The pair that made them flinch is held up all the same,
// because the enemies still have trainer moves to use, unless the flinch comes from one of its passives (Staggering).
// It is enough that the enemy flinches whose attack is due (Ryan, 2027-01-01): left, center, right makes the center flinch, left, center, and only
// then the right enemy attacks. With Staggering the right pair goes once more before that too. A sync move can come in that time as well, but after a
// flinch without Staggering only when the countdown was at 0 before the move that flinched: the enemies' trainer move comes before that move
// takes one off the countdown, so the sync move can't be queued in time.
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
  /** The enemies lose their next turn, because all of them flinch or (`one`) the one whose move is due; `held` is the pair that can't use that, or null. */
  flinch: { held: string | null; one?: boolean; /** No sync move was ready when the move hit, so none can use that turn. */ late?: boolean } | null;
  /** Times the enemies have acted. */
  enemyTurns: number;
}
export const battleStart: TurnOrder = { moved: [], moves: 0, synced: false, free: false, flinch: null, enemyTurns: 0 };

export interface TurnStep { actorPairId: string; sync: boolean; /** Whether the enemies lose a turn to a flinch from this action, by its own text or by a passive of the user. */ flinch?: 'move' | 'passive' | null;
  /** With `flinch`: not all enemies flinch, but the one whose move is due. */ one?: boolean;
  /** With `flinch: 'move'`: the sync countdown wasn't at 0 before this move. */ late?: boolean;
  /** The first sync move of an Arc Suit pair: its passives keep the pair from queueing a move right after it (Ryan, 2026-12-26). */
  busy?: boolean }

/** The flinch once the enemies acted for the pair that was held up. With `one`, another enemy has moved instead of the one that flinches, so it is used up. */
const afterTurn = (flinch: TurnOrder['flinch']): TurnOrder['flinch'] => (flinch && !flinch.one ? { held: null } : null);

/** The state after an action, and whether the enemies act or lose their turn right before it. */
export function nextInOrder(order: TurnOrder, step: TurnStep): { order: TurnOrder; before: 'enemy-turn' | 'lost-turn' | null } {
  const { actorPairId: actor, sync, busy } = step;
  const full = sync ? order.synced || (order.moves > 0 && !order.free) : order.moves === MOVES_PER_TURN || order.moved.includes(actor);
  let now = order, before: 'enemy-turn' | 'lost-turn' | null = null;
  if (full) {
    before = order.flinch && order.flinch.held !== actor && !(sync && order.flinch.late) ? 'lost-turn' : 'enemy-turn';
    now = { ...battleStart, enemyTurns: order.enemyTurns + (before === 'enemy-turn' ? 1 : 0),
      ...(before === 'lost-turn' ? { free: !order.flinch!.late, moved: order.flinch!.held ? [order.flinch!.held] : [] }
        // A trainer move for the pair that was held up; the lost attack is still to come.
        : { flinch: afterTurn(order.flinch) }) };
  }
  const flinch = step.flinch ? { held: step.flinch === 'move' ? actor : null, ...(step.one ? { one: true } : {}), ...(step.flinch === 'move' && step.late ? { late: true } : {}) } : now.flinch;
  return { before, order: sync ? { ...now, moved: busy ? [...now.moved, actor] : now.moved, synced: true, flinch } : { ...now, moved: [...now.moved, actor], moves: now.moves + 1, flinch } };
}

const flinching = (s: Pick<BattleSession, 'enemies'>) => { const alive = s.enemies.filter((enemy) => !enemy.fainted); return alive.length > 0 && alive.every((enemy) => enemy.conditions.some((c) => c.toLowerCase() === 'flinching')); };

/** Whether this is the first sync move of an Arc Suit pair. */
export const busyAfterSync = (s: BattleSession, action: PlannerAction): boolean => action.kind === 'sync' && s.battle.pairStates[action.actorPairId]!.syncsUsed === 0
  && s.context.builds.some(({ pair }) => pair.id === action.actorPairId && pair.displayName.startsWith('Arc Suit'));

const flinches = (s: Pick<BattleSession, 'enemies'>, id: string) => s.enemies.find((enemy) => enemy.id === id)!.conditions.some((c) => c.toLowerCase() === 'flinching');

/**
 * The action as the turn order sees it; `outcomes` = those that happened. The session keeps the flinching condition for good, so only an
 * enemy's first flinch counts. Whose move is due is known only with an enemy clock.
 */
export function turnStep(before: BattleSession, { action, outcomes }: Pick<ActionPreview, 'action' | 'outcomes'>, after: BattleSession): TurnStep {
  const own = outcomes.some((o) => o.apply?.kind === 'enemy-condition' && o.apply.condition === 'Flinching');
  const all = flinching(after) && !flinching(before);
  const hit = all ? [] : after.enemies.filter((enemy) => !enemy.fainted && flinches(after, enemy.id) && !flinches(before, enemy.id));
  const due = hit.length ? dueEnemy(enemiesActBefore(before, action)) : null, one = hit.some(({ id }) => id === due);
  return { actorPairId: action.actorPairId, sync: action.kind === 'sync', busy: busyAfterSync(before, action), flinch: all || one ? (own ? 'move' : 'passive') : null, ...(one ? { one } : {}), ...((all || one) && own && before.battle.syncCountdown > 0 ? { late: true } : {}) };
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

/** What an enemy did when the enemies could act, as seen in the battle; `enemyId` null = none of them moved. */
export interface EnemyMove { enemyId: string | null; /** It used a trainer move, which ages a Break like any other. */ trainer?: boolean }
/** Those moves by the number of the enemies' turn, from 1. Turns lost to a flinch count too, as a trainer move is still possible in them. */
export type EnemyMoves = Readonly<Record<number, EnemyMove>>;

/** Lets the enemies move in a session, so that Move Breaks run out (PlannerBattleState.enemyClock). */
export interface EnemyClock {
  pace: EnemyPace;
  order: TurnOrder;
  /** Share of a move that is saved up, with a pace that isn't whole. */
  due: number;
  /** Enemies whose Move Breaks don't run out by themselves: whoever plays the battle says when (endBreak). */
  byHand?: readonly string[];
  /** What the enemies did where that was seen; the other turns are calculated, going on from there. */
  seen?: EnemyMoves;
  /** The enemies' turns so far, with those lost to a flinch; left out: none yet. */
  turns?: number;
  /** Whose move is next, as a place in ENEMY_ORDER. One that fell or flinches is passed over, and nobody moves twice in a row while another can. */
  next: number;
  /** The enemy that moved last. */
  last?: string;
  /** Enemies that flinch, and for how many more moves of the others. */
  flinching?: Readonly<Record<string, number>>;
  /** The enemies had a turn right before the action that comes now or came last: what it was before that, for undo, and what they did. */
  since?: { clock: EnemyClock; breaks: PlannerBattleState['opponentBreaks']; turn: number; /** Lost to a flinch by the rule. */ lost: boolean;
    /** Who moves by the calculation; more than one with a pace above 1. */ calculated: readonly string[]; /** What was seen instead. */ seen?: EnemyMove };
}
export const startClock = (pace: EnemyPace, byHand: readonly string[] = [], seen: EnemyMoves = {}): EnemyClock => {
  if (!Number.isFinite(pace) || pace <= 0) throw new Error('The enemies need a pace above 0.');
  return { pace, order: battleStart, due: 0, next: 0, ...(byHand.length ? { byHand: [...byHand] } : {}), ...(Object.keys(seen).length ? { seen: { ...seen } } : {}) };
};

type Breaks = NonNullable<PlannerBattleState['opponentBreaks']>;
/** Move Breaks after a move of the enemy that has them. */
export const breaksAfterMove = (breaks: Breaks[string]): Breaks[string] => Object.fromEntries(Object.entries(breaks).flatMap(([category, effect]) =>
  effect && effect.remainingMoves > 1 ? [[category, { ...effect, remainingMoves: effect.remainingMoves - 1 }]] : []));

/** The enemy at a place of ENEMY_ORDER, which goes round; fewer than three enemies leave places empty. */
const enemyAt = (s: BattleSession, place: number): string => s.enemies[ENEMY_ORDER[place % ENEMY_ORDER.length]!]?.id ?? '';

type Turn = { next: number; last?: string | undefined; flinching?: Readonly<Record<string, number>> | undefined };
/** The place in ENEMY_ORDER whose enemy moves next, or null when none of them can. */
function duePlace(s: BattleSession, { next, last, flinching = {} }: Turn): number | null {
  const able = s.enemies.filter((enemy) => !enemy.fainted && !flinching[enemy.id]).map(({ id }) => id), others = able.filter((id) => id !== last);
  const from = others.length ? others : able;
  if (!from.length) return null;
  while (!from.includes(enemyAt(s, next))) next++;
  return next;
}
/** The enemy whose move is due. */
const dueEnemy = (s: BattleSession): string | null => { const clock = s.battle.enemyClock, place = clock ? duePlace(s, clock) : null; return place === null ? null : enemyAt(s, place); };

/** The clock after an action: whose turn it is, and which enemies it made flinch. As in TurnOrder, only an enemy's first flinch counts. */
export function clockAfter(clock: EnemyClock, before: BattleSession, preview: Pick<ActionPreview, 'action' | 'outcomes'>, after: BattleSession): EnemyClock {
  const { since: _, ...now } = clock, step = turnStep(before, preview, after), order = nextInOrder(clock.order, step).order;
  const standing = after.enemies.filter((enemy) => !enemy.fainted).map(({ id }) => id);
  let hit = standing.filter((id) => flinches(after, id) && !flinches(before, id)), { next } = clock;
  if (step.flinch && !step.one) {
    // All of them: the move that was due is lost, and the one after it is the first to move again.
    const following = (id?: string) => { while (!standing.includes(enemyAt(after, next)) || enemyAt(after, next) === (id ?? clock.last) && standing.length > 1) next++; return enemyAt(after, next); };
    const first = standing.length > 1 ? following(following()) : standing[0];
    hit = standing.filter((id) => id !== first);
  }
  return { ...now, order, next: next % ENEMY_ORDER.length, ...(hit.length ? { flinching: { ...now.flinching, ...Object.fromEntries(hit.map((id) => [id, FLINCH_MOVES])) } } : {}) };
}

/**
 * The session as the action finds it: when the enemies act first, they have, and Move Breaks are nearer their end. Without a clock, or when
 * the enemies have no turn before this action, it is the same session. Doing it twice changes nothing more.
 */
export function enemiesActBefore(s: BattleSession, action: Pick<PlannerAction, 'actorPairId' | 'kind'>): BattleSession {
  const clock = s.battle.enemyClock;
  if (!clock || clock.since) return s;
  const { before } = nextInOrder(clock.order, { actorPairId: action.actorPairId, sync: action.kind === 'sync' });
  if (!before) return s;
  const lost = before === 'lost-turn', turn = (clock.turns ?? 0) + 1, standing = s.enemies.filter((enemy) => !enemy.fainted).map((enemy) => enemy.id);
  const told = clock.seen?.[turn], seen = told && (told.enemyId === null || standing.includes(told.enemyId)) ? told : undefined;
  const saved = clock.due + (lost ? 0 : clock.pace) + 1e-9, moves = lost ? 0 : Math.min(standing.length, Math.floor(saved));
  const breaks: Breaks = { ...s.battle.opponentBreaks };
  /** After a move of this enemy (none: a move nobody could make). */
  const moved = (now: Turn, id: string | null): Turn => {
    const flinching = Object.fromEntries(Object.entries(now.flinching ?? {}).flatMap(([other, left]) => (left > 1 && other !== id ? [[other, left - 1]] : [])));
    if (id === null) return { ...now, flinching };
    let { next } = now;
    while (enemyAt(s, next) !== id) next++;
    return { next: next + 1, last: id, flinching };
  };
  const start: Turn = { next: clock.next, last: clock.last, flinching: clock.flinching }, calculated: string[] = [];
  let now = start;
  for (let move = 0; move < moves; move++) {
    const place = duePlace(s, now), id = place === null ? null : enemyAt(s, place);
    if (id) calculated.push(id);
    now = moved(now, id);
  }
  // Nobody moved: the order waits where it is.
  if (seen) now = seen.enemyId === null ? start : moved(start, seen.enemyId);
  for (const id of seen ? (seen.enemyId === null ? [] : [seen.enemyId]) : calculated) if (breaks[id] && !clock.byHand?.includes(id)) breaks[id] = breaksAfterMove(breaks[id]);
  const { order, last: _last, flinching: _flinching, ...rest } = clock, { next, last, flinching = {} } = now;
  return { ...s, battle: { ...s.battle, ...(s.battle.opponentBreaks ? { opponentBreaks: breaks } : {}), enemyClock: { ...rest, turns: turn, due: saved - Math.floor(saved), next: next % ENEMY_ORDER.length, ...(last ? { last } : {}), ...(Object.keys(flinching).length ? { flinching } : {}),
    // The action itself passes over a lost turn in the order.
    order: lost ? order : { ...battleStart, enemyTurns: order.enemyTurns + 1, flinch: afterTurn(order.flinch) },
    since: { clock, breaks: s.battle.opponentBreaks, turn, lost, calculated, ...(seen ? { seen } : {}) } } } };
}
