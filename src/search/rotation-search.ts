// Finds a strong move order for a team: a beam search, then many small changes, over the same battle session the simulator records, so passives, move
// effects on each opponent, forms and circles all count. It ignores chance effects and has no clock: how many actions a team
// gets before it falls, and whether the gauge keeps up, are the caller's assumptions (maxActions, maxGauge).
import type { PlannerAction } from '../domain/battle-state.js';
import { effectiveAttackGaugeCost, resolveVariableGaugeAction } from '../engine/battle-state.js';
import { aliveEnemies, commitAction, damagePreview, defaultSelection, previewAction, type BattleSession } from '../engine/battle-session.js';
import { moveActive } from '../engine/move-activation.js';

/** The game's cap on one hit's damage to one opponent. */
export const DAMAGE_CAP = 9_999_999;

export interface RotationSearchOptions {
  maxActions: number;
  /** States kept after each action. More finds better orders and takes longer. */
  beamWidth?: number;
  /** Rotations of the first stage that the second stage works on, and how many changes it tries in all. */
  starts?: number;
  tries?: number;
  /** Move gauge the whole rotation may spend (the engine has no gauge refill). */
  maxGauge?: number;
  /** HP per opponent, in the session's order: damage beyond it does not count. */
  enemyHp?: readonly number[];
  allow?: (action: PlannerAction) => boolean;
  /** Orders already known to be good, which the second stage works on too. */
  from?: ReadonlyArray<readonly PlannerAction[]>;
  /**
   * Marks the opponents that are down as fainted, given the average damage each has taken so far (in the session's order). Called after
   * every action; the rotation ends when nobody is left standing. Left out: opponents never faint.
   */
  settle?: (session: BattleSession, perEnemy: readonly number[]) => BattleSession;
}
export interface RotationStep { action: PlannerAction; damage: number[]; gauge: number }
export interface RotationResult {
  session: BattleSession;
  steps: RotationStep[];
  /** Average damage to each opponent, after the cap. */
  perEnemy: number[];
  total: number;
  gauge: number;
}

interface Node { s: BattleSession; steps: RotationStep[]; perEnemy: number[]; total: number; value: number; gauge: number; promise: number }

/** Once every opponent is down, each action left over is worth this share of the damage: of two orders that win, the shorter one is better. */
const SPARE_ACTION = 0.01;

const credited = (perEnemy: readonly number[], hp: readonly number[] | undefined) =>
  perEnemy.reduce((sum, damage, index) => sum + (hp?.[index] ? Math.min(damage, hp[index]!) : damage), 0);

/** What the next actions depend on; the order that led here does not matter. */
function stateKey(node: Node): string {
  const { history: _history, fieldApplications: _applications, specChoices: _choices, elapsedSeconds: _elapsed, actionIndex: _index, fields, ...battle } = node.s.battle;
  return JSON.stringify([battle, fields.map((field) => [field.kind, field.id, field.variant, field.side]).sort(), node.s.enemies.map((enemy) => [enemy.typeRebuffRanks, enemy.conditions, enemy.fainted === true]), node.gauge]);
}

/** Average capped damage of an action to each opponent, in the session's enemy order. */
function damageOf(s: BattleSession, preview: ReturnType<typeof damagePreview>): number[] {
  return s.enemies.map((enemy) => {
    const rolls = preview.across?.perEnemy.find((hit) => hit.targetId === enemy.id)?.rolls;
    return rolls ? rolls.reduce((sum, roll) => sum + Math.min(DAMAGE_CAP, roll.damage), 0) / rolls.length : 0;
  });
}

const gaugeCost = (s: BattleSession, action: PlannerAction) => effectiveAttackGaugeCost(action, s.mechanicsByPair.get(action.actorPairId) ?? [], s.battle);

/** Whether the action is possible now: unlocked, sync countdown at 0, uses left, enough gauge. */
function canUse(s: BattleSession, action: PlannerAction): boolean {
  if (action.kind === 'sync' && s.battle.syncCountdown > 0) return false;
  if (s.battle.enforceGauge && gaugeCost(s, action) > s.battle.moveGauge) return false;
  const left = s.battle.pairStates[action.actorPairId]!.remainingUses[action.id.split('@')[0]!];
  return (!action.maximumUses || (left ?? action.maximumUses) > 0) && moveActive(s, action) === true;
}

/** Actions possible now, with "uses up to N slots" moves at their maximum; none once every opponent has fainted. */
export const rotationMoves = (s: BattleSession): PlannerAction[] => (aliveEnemies(s).length ? s.actions : []).filter((action) => canUse(s, action))
  .map((action) => action.variableGauge ? resolveVariableGaugeAction(action, action.variableGauge.maximum) : action);

/** One step, without keeping the battle's history (the search only needs the state). */
function step(node: Node, action: PlannerAction, { enemyHp: hp, settle, maxActions }: RotationSearchOptions): Node {
  const preview = previewAction(node.s, action);
  const committed = commitAction(node.s, preview, { selected: defaultSelection(preview) });
  const damage = damageOf(node.s, preview);
  const gauge = gaugeCost(node.s, action);
  const perEnemy = node.perEnemy.map((sum, index) => sum + damage[index]!);
  const after: BattleSession = { ...committed, history: [], battle: { ...committed.battle, history: [], fieldApplications: [] } };
  const s = settle ? settle(after, perEnemy) : after;
  const steps = [...node.steps, { action, damage, gauge }], total = credited(perEnemy, hp);
  const spare = aliveEnemies(s).length ? 0 : Math.max(0, maxActions - steps.length);
  return { s, steps, perEnemy, total, value: total * (1 + SPARE_ACTION * spare), gauge: node.gauge + gauge, promise: 0 };
}

/**
 * How much the team's three strongest attacks would do from here. Setup moves deal no damage themselves, so the beam ranks by this
 * too. Attacks not possible yet (sync countdown, locked, or replacing a move still to be used) count for less.
 */
function promiseOf(s: BattleSession, actionsLeft: number, allow: (action: PlannerAction) => boolean): number {
  if (!actionsLeft || !aliveEnemies(s).length) return 0;
  const hits: number[] = [];
  for (const action of s.actions) {
    if (!action.damageCategory || !allow(action)) continue;
    const state = s.battle.pairStates[action.actorPairId]!;
    if (action.onlyInForms && !action.onlyInForms.includes(state.form ?? '') || action.notInForms?.includes(state.form ?? '')) continue;
    if (state.remainingUses[action.id.split('@')[0]!] === 0) continue;
    const waiting = action.kind === 'sync' ? 1 / (1 + s.battle.syncCountdown / 4) : moveActive(s, action) === true ? 1 : 0.6;
    hits.push(waiting * damageOf(s, damagePreview(s, s.battle, action)).reduce((sum, damage) => sum + damage, 0));
  }
  return hits.sort((a, b) => b - a).slice(0, Math.min(3, actionsLeft)).reduce((sum, damage) => sum + damage, 0);
}

/** Which pairs have used sync moves, and how often: rotations differ most in this, so the beam keeps some of each kind. */
const syncPlan = (node: Node) => Object.values(node.s.battle.pairStates).map((state) => state.syncsUsed).join('-');

/** Deterministic random numbers in [0, 1), so the same search always gives the same rotation (mulberry32). */
export function randomNumbers(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const emptyNode = (start: BattleSession): Node => ({ s: { ...start, history: [] }, steps: [], perEnemy: start.enemies.map(() => 0), total: 0, value: 0, gauge: 0, promise: 0 });

export function searchRotation(start: BattleSession, options: RotationSearchOptions): RotationResult {
  const allow = options.allow ?? (() => true);
  const beamWidth = options.beamWidth ?? 40;
  const maxGauge = options.maxGauge ?? Infinity;
  const empty = emptyNode(start);
  let frontier = [empty];
  const found: Node[] = [empty];
  /** Orders after which nobody is left standing. The first ones are the shortest, so the beam stops there. */
  const won: Node[] = [];
  for (let depth = 1; depth <= options.maxActions && frontier.length && !won.length; depth++) {
    const next = new Map<string, Node>();
    for (const node of frontier) for (const action of rotationMoves(node.s)) {
      if (!allow(action)) continue;
      const reached = step(node, action, options);
      if (reached.gauge > maxGauge) continue;
      const key = stateKey(reached);
      if (!aliveEnemies(reached.s).length) won.push(reached);
      else if ((next.get(key)?.total ?? -1) < reached.total) next.set(key, reached);
    }
    const groups = new Map<string, Node[]>();
    for (const node of next.values()) {
      node.promise = node.total + promiseOf(node.s, options.maxActions - depth, allow);
      const plan = syncPlan(node);
      groups.set(plan, [...groups.get(plan) ?? [], node]);
    }
    // Take turns between the sync plans, best first, so a slow start is not dropped too early.
    const ranked = [...groups.values()].map((group) => group.sort((a, b) => b.promise - a.promise)).sort((a, b) => b[0]!.promise - a[0]!.promise);
    frontier = [];
    for (let rank = 0; frontier.length < beamWidth && ranked.some((group) => group[rank]); rank++)
      frontier.push(...ranked.flatMap((group) => group[rank] ?? []).slice(0, beamWidth - frontier.length));
    // The best of each plan is a starting point for the second stage.
    if (depth === options.maxActions || !frontier.length) found.push(...ranked.map((group) => group.reduce((a, b) => b.total > a.total ? b : a)));
  }
  const known = (options.from ?? []).map((actions) => pathOf(empty, actions, 0, [empty], options, maxGauge).at(-1)!);
  const best = improve(empty, [...known, ...[...won, ...found].sort((a, b) => b.value - a.value).slice(0, options.starts ?? 4)], options, allow, maxGauge);
  return { session: replay(start, best.steps.map((entry) => entry.action), options.settle), steps: best.steps, perEnemy: best.perEnemy, total: best.total, gauge: best.gauge };
}

/**
 * Second stage: change one or two actions of a rotation at a time (replace, insert, remove, swap) and keep what does more damage.
 * Now and then it accepts a slightly weaker rotation, so it can get past orders that only pay off after two changes.
 */
function improve(empty: Node, starts: readonly Node[], options: RotationSearchOptions, allow: (action: PlannerAction) => boolean, maxGauge: number): Node {
  const tries = Math.floor((options.tries ?? 3_000) / Math.max(1, starts.length));
  const random = randomNumbers(1);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const pool = empty.s.actions.filter(allow).map((action) => action.variableGauge ? resolveVariableGaugeAction(action, action.variableGauge.maximum) : action);
  let best = empty;
  for (const from of starts) {
    if (from.value > best.value) best = from;
    let current = from.steps.map((entry) => entry.action);
    let nodes = pathOf(empty, current, 0, [empty], options, maxGauge);
    let score = nodes.at(-1)!.value;
    for (let attempt = 0; attempt < tries && pool.length; attempt++) {
      const changed = [...current];
      let first = changed.length;
      for (let edits = random() < 0.4 ? 2 : 1; edits > 0; edits--) {
        const kind = random(), at = Math.floor(random() * (changed.length + 1));
        first = Math.min(first, at);
        if (kind < 0.35 && at < changed.length) changed[at] = pick(pool);
        else if (kind < 0.6) changed.splice(at, 0, pick(pool));
        else if (kind < 0.7) changed.splice(at, 1);
        else if (at < changed.length) { // move one action elsewhere
          const to = Math.floor(random() * changed.length);
          changed.splice(to, 0, ...changed.splice(at, 1));
          first = Math.min(first, to);
        }
      }
      const path = pathOf(empty, changed, first, nodes, options, maxGauge);
      const reached = path.at(-1)!;
      const heat = 0.06 * (1 - attempt / tries);
      if (reached.value >= score || random() < Math.exp((reached.value / Math.max(1, score) - 1) / Math.max(1e-6, heat))) {
        nodes = path; current = reached.steps.map((entry) => entry.action); score = reached.value;
        if (score > best.value) best = reached;
      }
    }
  }
  return best;
}

/** Plays the actions, leaving out those that are not possible when their turn comes. `known` holds the states of an unchanged beginning. */
function pathOf(empty: Node, actions: readonly PlannerAction[], unchanged: number, known: readonly Node[], options: RotationSearchOptions, maxGauge: number): Node[] {
  const path = known.slice(0, Math.min(unchanged, known.length - 1) + 1);
  if (!path.length) path.push(empty);
  for (const action of actions.slice(path.length - 1)) {
    if (path.length > options.maxActions) break;
    const node = path.at(-1)!;
    if (!aliveEnemies(node.s).length) break;
    if (!canUse(node.s, action)) continue;
    const reached = step(node, action, options);
    if (reached.gauge <= maxGauge) path.push(reached);
  }
  return path;
}

/** What the search thinks of an order: its damage, and more when every opponent is down sooner. Actions that are not possible when their turn comes are left out. */
export function orderValue(start: BattleSession, actions: readonly PlannerAction[], options: RotationSearchOptions): number {
  return pathOf(emptyNode(start), actions, 0, [], options, options.maxGauge ?? Infinity).at(-1)!.value;
}

/** The same actions on the full session, with history: what the simulator shows and saves. */
export function replay(start: BattleSession, actions: readonly PlannerAction[], settle?: RotationSearchOptions['settle']): BattleSession {
  let perEnemy = start.enemies.map(() => 0);
  return actions.reduce((s, action) => {
    const preview = previewAction(s, action);
    const after = commitAction(s, preview, { selected: defaultSelection(preview) });
    if (!settle) return after;
    const damage = damageOf(s, preview);
    perEnemy = perEnemy.map((sum, index) => sum + damage[index]!);
    return settle(after, perEnemy);
  }, start);
}
