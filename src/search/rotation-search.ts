// Finds a strong move order for a team: a beam search, then many small changes, over the same battle session the simulator records, so passives, move
// effects on each opponent, forms and circles all count. How many actions a team gets before time runs out or it falls, and whether
// the gauge keeps up, are the caller's assumptions (maxActions, maxGauge). With secondsPerAction the battle clock runs, so weather,
// zones and damage fields end in long battles. Chance effects are left out, except MP refreshes when the caller allows some (luck).
import type { PlannerAction } from '../domain/battle-state.js';
import { effectiveAttackGaugeCost, isMpTrick, mpRefreshOutcomes, resolveVariableGaugeAction } from '../engine/battle-state.js';
import { aliveEnemies, commitAction, damagePreview, defaultSelection, mechanicsForAction, previewAction, type BattleSession } from '../engine/battle-session.js';
import { attacksAtOnce, moveActive } from '../engine/move-activation.js';
import type { GaugeGainOf } from './gauge-gain.js';
import { battleStart, extraTime, nextInOrder, turnStep, type EnemyTurnLimits, type TurnOrder } from './turn-order.js';

/** The game's cap on one hit's damage to one opponent. */
export const DAMAGE_CAP = 9_999_999;

/**
 * Battle time per action in a Pasio Gym Battle, syncs included: 90, 180 and 270 seconds with one, two and three tickets give 9, 18 and
 * 27 actions. Real rotations: 9 actions with one ticket (electric opener), and 24, 26, 29 (Rock) and 30 (Bug) with three.
 * It is an average: trainer moves and items are quicker than attacks, and a team that falls early gets fewer.
 */
export const SECONDS_PER_ACTION = 10;
/**
 * How much of a field's duration an action uses up. Less than the battle timer. Only 6.25 to 6.7 fits two recorded Rock rotations (No. 5,
 * Blaine): a 50 s sun was gone after 8 actions, an 80 s Rock Damage Field still held after 11, and the extended EX Rock Zone after 20.
 */
export const FIELD_SECONDS_PER_ACTION = 6.5;
export const actionsInTime = (seconds: number): number => Math.floor(seconds / SECONDS_PER_ACTION);

/**
 * Move gauge a team has for its moves in that time. Three real 3-ticket Rock rotations spent 32, 35 and 41, 1-ticket electric ones 8 and 9.
 * Without a limit the search only repeats the strongest attack. `returnsCounted`: the search has `gaugeGain`. Free moves then cost nothing
 * in those runs either (27, 30 and 37 spent), so the budget is smaller.
 */
export const gaugeInTime = (seconds: number, returnsCounted = false): number => Math.floor(seconds * (returnsCounted ? 0.139 : 0.15));

/**
 * A battle timer with a move gauge that refills. Without it an order may spend its gauge in one go, four 4-gauge attacks in a row;
 * with it an action waits until the gauge is there, and the wait costs battle time and field duration.
 */
export interface BattleClock {
  /** Battle time. An action still counts when it starts by then (one queued in time lands after 0:00). */
  seconds: number;
  /** The least an action takes, without waiting for gauge. */
  secondsPerAction: number;
  gaugePerSecond: number;
  startGauge: number;
  /** Seconds a field loses per second of battle time. */
  fieldRate: number;
}
/** The gauge bar holds six slots. */
const GAUGE_SLOTS = 6;
/** The clock that goes with actionsInTime and gaugeInTime: the same gauge in all, but not before it has filled. Start and minimum are estimates. */
export const battleClock = (seconds: number, returnsCounted = false): BattleClock =>
  ({ seconds, secondsPerAction: 8, gaugePerSecond: gaugeInTime(270, returnsCounted) / 270, startGauge: 3, fieldRate: FIELD_SECONDS_PER_ACTION / SECONDS_PER_ACTION });

export interface RotationSearchOptions {
  maxActions: number;
  /** States kept after each action. More finds better orders and takes longer. */
  beamWidth?: number;
  /** Rotations of the first stage that the second stage works on, and how many changes it tries in all. */
  starts?: number;
  tries?: number;
  /** Move gauge the whole rotation may spend (the engine has no gauge refill). */
  maxGauge?: number;
  /** Move gauge and free moves the team's own passives give back (gauge-gain.ts). Left out: they give nothing, so maxGauge must cover them. */
  gaugeGain?: GaugeGainOf;
  /** What each action takes off the duration of fields (FIELD_SECONDS_PER_ACTION in a gym battle). Left out: fields never run out. */
  secondsPerAction?: number;
  /** Battle timer with a gauge that refills; it replaces secondsPerAction. */
  clock?: BattleClock;
  /** The enemies act too (turn-order.ts): how often they can, and what their turns take off `maxActions`. Left out: a pair may move again and again. */
  enemyTurns?: EnemyTurnLimits;
  /** How many MP refreshes (moves with a chance to get their MP back) the order may count on. The result says how likely they are. */
  luck?: number;
  /** HP per opponent, in the session's order: damage beyond it does not count. */
  enemyHp?: readonly number[];
  /** What damage to each opponent is worth, in the session's order (1 each when left out): more for the center when it falls last. */
  enemyWeights?: readonly number[];
  /**
   * What the enemies' state is worth to the attacks that follow, in damage: rebuffs, stat drops and a Break that is still on. For setup attacks.
   * Gets the average damage each enemy has taken so far too. `damageAfter` (follow-ups.ts) makes one from the attacks that follow.
   */
  leaves?: (session: BattleSession, perEnemy: readonly number[]) => number;
  allow?: (action: PlannerAction) => boolean;
  /** Also try the quickest ways to two early sync moves (fastOpenings). Left out: with `enemyTurns` only. It about doubles the time of the first stage. */
  openings?: boolean;
  /** Orders already known to be good, which the second stage works on too. */
  from?: ReadonlyArray<readonly PlannerAction[]>;
  /**
   * Marks the opponents that are down as fainted, given the average damage each has taken so far (in the session's order). Called after
   * every action; the rotation ends when nobody is left standing. Left out: opponents never faint.
   */
  settle?: (session: BattleSession, perEnemy: readonly number[]) => BattleSession;
}
export interface RotationStep {
  action: PlannerAction; damage: number[]; gauge: number;
  /** The MP refresh this use may bring (its id depends on the user's form at that moment). */
  refresh?: { id: string; chance: number };
  /** Chance outcomes the order counts on (MP refreshes), as commitAction's `selected`, with their chance. */
  lucky?: { id: string; chance: number };
  /** The enemies act right before this action, or would have if they didn't flinch. Only with `enemyTurns`. */
  before?: 'enemy-turn' | 'lost-turn';
  /** What this action took off the duration of fields, when a clock ran. */
  fieldSeconds?: number;
}
export interface RotationResult {
  session: BattleSession;
  steps: RotationStep[];
  /** Average damage to each opponent, after the cap. */
  perEnemy: number[];
  /** Their sum up to `enemyHp`, with `enemyWeights` and `leaves` when those were given. */
  total: number;
  gauge: number;
  /** Chance that every MP refresh the order counts on happens; 1 without any. */
  chance: number;
  /** Times the enemies act during the order; 0 when the search had no `enemyTurns`. */
  enemyTurns: number;
}

interface Node { s: BattleSession; steps: RotationStep[]; perEnemy: number[]; total: number; value: number; gauge: number; promise: number; luck: number; time: number; stored: number; order: TurnOrder; /** Actions that took no time. */ quick: number }

/** Once every opponent is down, each action left over is worth this share of the damage: of two orders that win, the shorter one is better. */
const SPARE_ACTION = 0.01;

const credited = (perEnemy: readonly number[], hp: readonly number[] | undefined, weights?: readonly number[]) =>
  perEnemy.reduce((sum, damage, index) => sum + (weights?.[index] ?? 1) * (hp?.[index] ? Math.min(damage, hp[index]!) : damage), 0);

/** What the next actions depend on; the order that led here does not matter. */
function stateKey(node: Node): string {
  const { history: _history, fieldApplications: _applications, specChoices: _choices, elapsedSeconds: _elapsed, actionIndex: _index, enemyClock, fields, ...battle } = node.s.battle;
  return JSON.stringify([battle, fields.map((field) => [field.kind, field.id, field.variant, field.side, field.remainingDurationSeconds]).sort(), node.s.enemies.map((enemy) => [enemy.typeRebuffRanks, enemy.conditions, enemy.fainted === true]), node.gauge, node.luck, Math.round(node.time), Math.round(node.stored * 2), { ...node.order, moved: [...node.order.moved].sort() },
    ...(enemyClock ? [enemyClock.next, enemyClock.last, enemyClock.flinching, enemyClock.due, { ...enemyClock.order, moved: [...enemyClock.order.moved].sort() }] : [])]);
}

/** Average capped damage of an action to each opponent, in the session's enemy order. */
function damageOf(s: BattleSession, preview: ReturnType<typeof damagePreview>): number[] {
  return s.enemies.map((enemy) => {
    const rolls = preview.across?.perEnemy.find((hit) => hit.targetId === enemy.id)?.rolls;
    return rolls ? rolls.reduce((sum, roll) => sum + Math.min(DAMAGE_CAP, roll.damage), 0) / rolls.length : 0;
  });
}

const gaugeCost = (s: BattleSession, action: PlannerAction) => effectiveAttackGaugeCost(action, s.mechanicsByPair.get(action.actorPairId) ?? [], s.battle);

const moveKey = (action: PlannerAction) => action.id.split('@')[0]!;
/** Uses left of a move, one for an MP trick; a pair's max moves share one use per battle. */
const usesLeft = (s: BattleSession, action: PlannerAction) => isMpTrick(s.battle, action) ? Math.max(1, s.battle.pairStates[action.actorPairId]!.remainingUses[moveKey(action)] ?? 1) : action.kind === 'max' ? (s.battle.pairStates[action.actorPairId]!.maxMoveUsed ? 0 : 1) : s.battle.pairStates[action.actorPairId]!.remainingUses[moveKey(action)] ?? action.maximumUses ?? Infinity;

/**
 * Whether something other than using the move takes its MP: a passive (Diantha & Gardevoir's syncs spend Fairy Wish), or another move's
 * text, which shows as MP gone without a use. A refresh would then have changed what happened in between, so the order can't count on one.
 */
function spentOtherwise(node: Node, action: PlannerAction): boolean {
  const key = moveKey(action), uses = node.steps.filter((step) => step.action.actorPairId === action.actorPairId && moveKey(step.action) === key).length;
  return uses < action.maximumUses! || (node.s.mechanicsByPair.get(action.actorPairId) ?? []).some((mechanic) => mechanic.kind === 'team-sync-follow-up'
    ? mechanic.consumeMoveName !== undefined && mechanic.consumeMoveName === (action.moveName ?? action.label) : mechanic.kind === 'spec-rule'
    && 'effects' in mechanic.rule && mechanic.rule.effects.some((effect) => effect.kind === 'reduce-moves-mp' || effect.kind === 'reduce-mp' && String(effect.moveId) === key));
}

/** The latest use of this move that can have brought its MP back, when the order may still count on luck; -1 if there is none. */
function refreshedBy(node: Node, action: PlannerAction, luck: number): number {
  if (node.luck >= luck || !action.maximumUses || usesLeft(node.s, action) > 0 || spentOtherwise(node, action)) return -1;
  return node.steps.reduce((last, step, index) => step.refresh && step.action.actorPairId === action.actorPairId && moveKey(step.action) === moveKey(action) && !step.lucky ? index : last, -1);
}

/** The node with one MP back for a move without any, from a refresh on an earlier use. */
function withRefresh(node: Node, action: PlannerAction, at: number): Node {
  const { s } = node, state = s.battle.pairStates[action.actorPairId]!, used = node.steps[at]!;
  return { ...node, luck: node.luck + 1, steps: node.steps.map((step, index) => (index === at ? { ...used, lucky: used.refresh! } : step)),
    s: { ...s, battle: { ...s.battle, pairStates: { ...s.battle.pairStates, [action.actorPairId]: { ...state, remainingUses: { ...state.remainingUses, [moveKey(action)]: 1 } } } } } };
}

/** The node an action can be taken from: this one, or one with an MP refresh it counts on. Null when the action is not possible. */
function ready(node: Node, action: PlannerAction, options: RotationSearchOptions): Node | null {
  const at = refreshedBy(node, action, options.luck ?? 0);
  const from = at < 0 ? node : withRefresh(node, action, at);
  return canUse(from.s, action) && inTime(from, action, options.clock) ? from : null;
}

/** Whether the action is possible now: unlocked, sync countdown at 0, uses left, enough gauge. */
function canUse(s: BattleSession, action: PlannerAction): boolean {
  if (action.kind === 'sync' && s.battle.syncCountdown > 0) return false;
  if (s.battle.enforceGauge && gaugeCost(s, action) > s.battle.moveGauge) return false;
  return usesLeft(s, action) > 0 && moveActive(s, action) === true && attacksAtOnce(s, action);
}

/** Actions possible now, with "uses up to N slots" moves at their maximum; none once every opponent has fainted. */
export const rotationMoves = (s: BattleSession): PlannerAction[] => allActions(s).filter((action) => canUse(s, action));

/** Every action of the team, possible or not. */
const allActions = (s: BattleSession): PlannerAction[] => (aliveEnemies(s).length ? s.actions : [])
  .map((action) => action.variableGauge ? resolveVariableGaugeAction(action, action.variableGauge.maximum) : action);

/** One step, without keeping the battle's history (the search only needs the state). */
function step(node: Node, action: PlannerAction, options: RotationSearchOptions): Node {
  const { enemyHp: hp, enemyWeights, leaves, settle, maxActions, secondsPerAction, gaugeGain, clock, enemyTurns } = options;
  const cost = gaugeCost(node.s, action);
  const quick = !!enemyTurns && node.order.enemyTurns === 0 && onlyHeals(node.s, action);
  const spent = quick ? 0 : clock ? waitFor(node, cost, clock) + clock.secondsPerAction : 0;
  const fieldSeconds = quick ? 0 : clock ? spent * clock.fieldRate : secondsPerAction ?? 0;
  const preview = previewAction(node.s, action);
  const committed = commitAction(node.s, preview, { selected: defaultSelection(preview), durationSeconds: fieldSeconds, record: false });
  const turn = enemyTurns ? nextInOrder(node.order, turnStep(node.s, { action, outcomes: preview.outcomes.filter((o) => !o.optional) }, committed)) : undefined;
  const damage = damageOf(node.s, preview);
  const gain = gaugeGain?.(node.s, action);
  const gauge = cost - (gain?.slots ?? 0);
  for (const id of gain?.freeNext ?? []) committed.battle.pairStates[id]!.freeMoveNext = true;
  const perEnemy = node.perEnemy.map((sum, index) => sum + damage[index]!);
  const after: BattleSession = { ...committed, battle: { ...committed.battle, history: [], fieldApplications: [] } };
  const s = settle ? settle(after, perEnemy) : after;
  // Read from the passives of the form at this moment, as the engine does when it applies the outcome.
  const refresh = options.luck && action.maximumUses ? mpRefreshOutcomes(action, mechanicsForAction(node.s, action).get(action.actorPairId) ?? [])[0] : undefined;
  const steps = [...node.steps, { action, damage, gauge, ...(refresh ? { refresh: { id: refresh.id, chance: refresh.chance } } : {}), ...(turn?.before ? { before: turn.before } : {}), ...(clock || quick ? { fieldSeconds } : {}) }];
  const total = credited(perEnemy, hp, enemyWeights) + (leaves && aliveEnemies(s).length ? leaves(s, perEnemy) : 0);
  const spare = aliveEnemies(s).length ? 0 : Math.max(0, maxActions - steps.length + node.quick + (quick ? 1 : 0));
  return { s, steps, perEnemy, total, value: total * (1 + SPARE_ACTION * spare), gauge: Math.max(0, node.gauge + gauge), promise: 0, luck: node.luck,
    time: node.time + spent, stored: clock ? Math.min(GAUGE_SLOTS, node.stored + spent * clock.gaugePerSecond - gauge) : 0, order: turn?.order ?? node.order, quick: node.quick + (quick ? 1 : 0) };
}

const HEALING = /^(?:Fully restores|Restores) [^.]*HP[^.]*\.$|^Removes all status conditions[^.]*\.$/;
/** Whether all the move does is heal. While everyone is at full HP it fails, which takes almost no time, but the sync countdown still goes down (Ryan, 2026-12-26). */
function onlyHeals(s: BattleSession, action: PlannerAction): boolean {
  if (action.kind === 'sync' || action.damageCategory) return false;
  const move = s.context.builds.find(({ pair }) => pair.id === action.actorPairId)?.pair.moves.find((each) => String(each.id) === moveKey(action));
  const sentences = move?.description?.match(/[^.]+\./g)?.map((sentence) => sentence.trim());
  return !!sentences?.length && sentences.every((sentence) => HEALING.test(sentence));
}

/** Whether the order so far keeps to the gauge and to the time, enemy turns included. */
const fits = (node: Node, { maxActions, enemyTurns }: RotationSearchOptions, maxGauge: number) => node.gauge <= maxGauge
  && (!enemyTurns || (node.order.enemyTurns <= enemyTurns.most && node.steps.length - node.quick + extraTime(node.order.enemyTurns, enemyTurns) <= maxActions));

/** Seconds until the gauge is enough for a move. */
const waitFor = (node: Node, cost: number, clock: BattleClock) => Math.max(0, (cost - node.stored) / clock.gaugePerSecond);
/** Whether the action can still start before the battle timer ends. */
const inTime = (node: Node, action: PlannerAction, clock: BattleClock | undefined) =>
  !clock || node.time + waitFor(node, gaugeCost(node.s, action), clock) <= clock.seconds;

/**
 * How much the team's three strongest attacks would do from here. Setup moves deal no damage themselves, so the beam ranks by this
 * too. Attacks not possible yet (sync countdown, locked, or replacing a move still to be used) count for less.
 */
function promiseOf(s: BattleSession, actionsLeft: number, allow: (action: PlannerAction) => boolean, weights?: readonly number[]): number {
  if (!actionsLeft || !aliveEnemies(s).length) return 0;
  const hits: number[] = [];
  for (const action of s.actions) {
    if (!action.damageCategory || !allow(action)) continue;
    const state = s.battle.pairStates[action.actorPairId]!;
    if (action.onlyInForms && !action.onlyInForms.includes(state.form ?? '') || action.notInForms?.includes(state.form ?? '')) continue;
    if (usesLeft(s, action) === 0 || action.makesWayOnceUsed && state.actionUses[action.id.split('@')[0]!]) continue;
    const waiting = action.kind === 'sync' ? 1 / (1 + s.battle.syncCountdown / 4) : moveActive(s, action) === true ? 1 : 0.6;
    hits.push(waiting * credited(damageOf(s, damagePreview(s, s.battle, action)), undefined, weights));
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

const emptyNode = (start: BattleSession, clock?: BattleClock): Node => ({ s: { ...start, history: [] }, steps: [], perEnemy: start.enemies.map(() => 0), total: 0, value: 0, gauge: 0, promise: 0, luck: 0, time: 0, stored: clock?.startGauge ?? 0, order: battleStart, quick: 0 });

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/**
 * The one order a search goes through pairs in, whatever order the team is given in: by pair id. The order of a team changes no damage, but a
 * search that picks at random or keeps the first of two equals would end elsewhere, and the same three pairs would get two results.
 */
export const byPairId = (a: { id: string }, b: { id: string }): number => compare(a.id, b.id);
/** The same for actions, which also go by the ally they are used on. */
const inFixedOrder = (actions: readonly PlannerAction[]): PlannerAction[] => [...actions].sort((a, b) =>
  compare(a.actorPairId, b.actorPairId) || compare(a.id, b.id) || compare(a.targetPairId ?? '', b.targetPairId ?? ''));

export function searchRotation(start: BattleSession, options: RotationSearchOptions): RotationResult {
  const allow = options.allow ?? (() => true);
  const beamWidth = options.beamWidth ?? 40;
  const maxGauge = options.maxGauge ?? Infinity;
  const empty = emptyNode({ ...start, actions: inFixedOrder(start.actions) }, options.clock);
  const beam = (from: Node, width: number): { won: Node[]; found: Node[]; longest: Node } => {
    let frontier = [from];
    const found: Node[] = [from];
    /** Orders after which nobody is left standing. The first ones are the shortest, so the beam stops there. */
    const won: Node[] = [];
    /** The best order of any length: one that used up its enemy turns ends before the others. */
    let longest = from;
    for (let depth = from.steps.length + 1; depth <= options.maxActions + from.quick && frontier.length && !won.length; depth++) {
      const next = new Map<string, Node>();
      for (const node of frontier) for (const action of allActions(node.s)) {
        const from = allow(action) ? ready(node, action, options) : null;
        if (!from) continue;
        const reached = step(from, action, options);
        if (!fits(reached, options, maxGauge)) continue;
        if (reached.total > longest.total) longest = reached;
        const key = stateKey(reached);
        if (!aliveEnemies(reached.s).length) won.push(reached);
        else if ((next.get(key)?.total ?? -1) < reached.total) next.set(key, reached);
      }
      // Nothing is possible any more (gauge or uses ran out): the orders so far end here.
      if (!next.size) found.push(...frontier);
      const groups = new Map<string, Node[]>();
      for (const node of next.values()) {
        node.promise = node.total + promiseOf(node.s, options.maxActions - depth, allow, options.enemyWeights);
        const plan = syncPlan(node);
        groups.set(plan, [...groups.get(plan) ?? [], node]);
      }
      // Take turns between the sync plans, best first, so a slow start is not dropped too early.
      const ranked = [...groups.values()].map((group) => group.sort((a, b) => b.promise - a.promise)).sort((a, b) => b[0]!.promise - a[0]!.promise);
      frontier = [];
      for (let rank = 0; frontier.length < width && ranked.some((group) => group[rank]); rank++)
        frontier.push(...ranked.flatMap((group) => group[rank] ?? []).slice(0, width - frontier.length));
      // The best of each plan is a starting point for the second stage.
      if (depth === options.maxActions + from.quick || !frontier.length) found.push(...ranked.map((group) => group.reduce((a, b) => b.total > a.total ? b : a)));
    }
    return { won, found, longest };
  };
  const wide = beam(empty, beamWidth), won = [...wide.won], found = [...wide.found];
  if (options.enemyTurns) found.push(wide.longest);
  if (options.openings ?? options.enemyTurns !== undefined) {
    // A short look at what each opening leads to, and a longer one at the best.
    const looked = fastOpenings(empty, options, allow, maxGauge).map((opening) => ({ opening, reached: beam(opening, OPENING_LOOK) })).sort((a, b) => b.reached.longest.value - a.reached.longest.value);
    looked.push(...looked.slice(0, OPENINGS_KEPT).map(({ opening }) => ({ opening, reached: beam(opening, Math.max(OPENING_LOOK, Math.ceil(beamWidth / 3))) })));
    for (const { reached } of looked) { won.push(...reached.won); found.push(reached.longest); }
  }
  const orders = (options.from ?? []).flatMap((actions) => (options.enemyTurns ? [actions, takingTurns(actions)] : [actions]));
  const known = orders.map((actions) => pathOf(empty, actions, 0, [empty], options, maxGauge).at(-1)!);
  const best = improve(empty, [...known, ...[...won, ...found].sort((a, b) => b.value - a.value).slice(0, options.starts ?? 4)], options, allow, maxGauge);
  return { session: replay(start, best.steps, options.settle, options.secondsPerAction), steps: best.steps, perEnemy: best.perEnemy, total: best.total, gauge: best.gauge,
    chance: best.steps.reduce((chance, entry) => chance * (entry.lucky?.chance ?? 1), 1), enemyTurns: best.order.enemyTurns };
}

/** Actions within which the second sync move has to come, and states kept after each action for every order of syncs. */
const OPENING_ACTIONS = 9;
const OPENING_WIDTH = 6;
/** Beam widths and numbers for what follows an opening. */
const OPENING_LOOK = 2;
const OPENINGS_KEPT = 3;

/**
 * The quickest way to the first two sync moves, for each first and second user. These openings deal little damage at first, so the beam drops
 * them, but two early syncs can be worth it (Ryan's opening with Red (1996), then Arc Suit Korrina, 2026-12-26).
 */
function fastOpenings(empty: Node, options: RotationSearchOptions, allow: (action: PlannerAction) => boolean, maxGauge: number): Node[] {
  const time = (node: Node) => node.steps.length - node.quick + node.order.enemyTurns;
  const users = (node: Node) => node.steps.flatMap(({ action }) => (action.kind === 'sync' ? [action.actorPairId] : [])).join(' ');
  const promise = (node: Node) => { node.promise = node.total + promiseOf(node.s, options.maxActions, allow, options.enemyWeights); return node; };
  const quickest = new Map<string, Node>();
  let frontier = [empty];
  for (let depth = 0; depth < OPENING_ACTIONS && frontier.length; depth++) {
    const next = new Map<string, Node>();
    for (const node of frontier) for (const action of allActions(node.s)) {
      const from = allow(action) ? ready(node, action, options) : null;
      if (!from) continue;
      const reached = step(from, action, options);
      if (!fits(reached, options, maxGauge) || !aliveEnemies(reached.s).length) continue;
      if (action.kind === 'sync' && node.steps.some((entry) => entry.action.kind === 'sync')) {
        promise(reached);
        const known = quickest.get(users(reached));
        if (!known || time(reached) < time(known) || (time(reached) === time(known) && reached.promise > known.promise)) quickest.set(users(reached), reached);
      } else next.set(stateKey(reached), reached);
    }
    const groups = new Map<string, Node[]>();
    for (const node of next.values()) groups.set(users(node), [...groups.get(users(node)) ?? [], node]);
    const far = (node: Node) => time(node) + node.s.battle.syncCountdown;
    frontier = [...groups.values()].flatMap((group) => {
      // The promise takes long to work out, so only for those it can decide on.
      const limit = far(group.sort((a, b) => far(a) - far(b))[Math.min(OPENING_WIDTH, group.length) - 1]!);
      return group.filter((node) => far(node) <= limit).map(promise).sort((a, b) => far(a) - far(b) || b.promise - a.promise).slice(0, OPENING_WIDTH);
    });
  }
  return [...quickest.values()];
}

/**
 * The order with the pairs taking turns: each pair keeps the order of its own actions, but one that would have to wait for the enemies
 * lets the next action of another pair go first.
 */
function takingTurns(actions: readonly PlannerAction[]): PlannerAction[] {
  const left = [...actions], order: PlannerAction[] = [];
  let turn = battleStart;
  while (left.length) {
    // The first action left of each pair, in the order they were given.
    const next = left.filter((action, index) => left.findIndex((other) => other.actorPairId === action.actorPairId) === index);
    const free = next.find((action) => nextInOrder(turn, { actorPairId: action.actorPairId, sync: action.kind === 'sync' }).before === null) ?? next[0]!;
    turn = nextInOrder(turn, { actorPairId: free.actorPairId, sync: free.kind === 'sync' }).order;
    order.push(free);
    left.splice(left.indexOf(free), 1);
  }
  return order;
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
  /**
   * With enemy turns: an action for a pair that didn't move although it could have before the enemies did, which costs no enemy turn.
   * Either its next action comes forward, or it gets a new one. Returns where the order changes, or -1 when nobody missed a move.
   */
  const fillGap = (changed: PlannerAction[], steps: readonly RotationStep[]): number => {
    const gaps: Array<{ at: number; pair: string }> = [];
    let moved = new Set<string>();
    [...steps, null].forEach((entry, at) => {
      if (!entry || entry.before) {
        for (const pair of pairIds) if (at && !moved.has(pair)) gaps.push({ at, pair });
        moved = new Set();
      }
      if (entry && entry.action.kind !== 'sync') moved.add(entry.action.actorPairId);
    });
    if (!gaps.length) return -1;
    const { at, pair } = pick(gaps);
    const later = changed.findIndex((action, index) => index >= at && action.actorPairId === pair && action.kind !== 'sync');
    if (later >= 0 && random() < 0.5) changed.splice(at, 0, ...changed.splice(later, 1));
    else changed.splice(at, 0, pick(pool.filter((action) => action.actorPairId === pair && action.kind !== 'sync')));
    return at;
  };
  const pairIds = [...new Set(pool.filter((action) => action.kind !== 'sync').map((action) => action.actorPairId))];
  let best = empty;
  for (const from of starts) {
    if (from.value > best.value) best = from;
    let current = from.steps.map((entry) => entry.action);
    let nodes = pathOf(empty, current, 0, [empty], options, maxGauge);
    let score = nodes.at(-1)!.value;
    for (let attempt = 0; attempt < tries && pool.length; attempt++) {
      const changed = [...current];
      let first = changed.length;
      const filled = options.enemyTurns && random() < 0.35 ? fillGap(changed, nodes.at(-1)!.steps) : -1;
      if (filled >= 0) first = filled;
      for (let edits = filled >= 0 ? (random() < 0.5 ? 1 : 0) : random() < 0.4 ? 2 : 1; edits > 0; edits--) {
        const kind = random(), at = Math.floor(random() * (changed.length + 1));
        first = Math.min(first, at);
        if (kind < 0.35 && at < changed.length) changed[at] = pick(pool);
        else if (kind < 0.6) changed.splice(at, 0, pick(pool));
        else if (kind < 0.7) changed.splice(at, 1);
        else if (at < changed.length) { // move one action elsewhere, or up to four that belong together (a setup move and the attack it is for)
          const block = random() < 0.4 ? 2 + Math.floor(random() * 3) : 1;
          const taken = changed.splice(at, block), to = Math.floor(random() * (changed.length + 1));
          changed.splice(to, 0, ...taken);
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
    const node = path.at(-1)!;
    if (node.steps.length - node.quick >= options.maxActions) break;
    if (!aliveEnemies(node.s).length) break;
    const from = ready(node, action, options);
    if (!from) continue;
    const reached = step(from, action, options);
    if (fits(reached, options, maxGauge)) path.push(reached);
  }
  return path;
}

/** What the search thinks of an order: its damage, and more when every opponent is down sooner. Actions that are not possible when their turn comes are left out. */
export function orderValue(start: BattleSession, actions: readonly PlannerAction[], options: RotationSearchOptions): number {
  return pathOf(emptyNode(start, options.clock), actions, 0, [], options, options.maxGauge ?? Infinity).at(-1)!.value;
}

/** What an order does when it is played, without searching. Actions that aren't possible, or don't fit the limits, are left out. */
export function playOrder(start: BattleSession, actions: readonly PlannerAction[], options: RotationSearchOptions): Pick<RotationResult, 'session' | 'steps' | 'perEnemy'> {
  const { s: session, steps, perEnemy } = pathOf(emptyNode(start, options.clock), actions, 0, [], options, options.maxGauge ?? Infinity).at(-1)!;
  return { session, steps, perEnemy };
}

/** The same actions on the full session, with history: what the simulator shows and saves. */
export function replay(start: BattleSession, actions: ReadonlyArray<PlannerAction | RotationStep>, settle?: RotationSearchOptions['settle'], secondsPerAction?: number): BattleSession {
  let perEnemy = start.enemies.map(() => 0);
  return actions.reduce<BattleSession>((s, entry) => {
    const { action, lucky, fieldSeconds } = 'action' in entry ? entry : { action: entry, lucky: undefined, fieldSeconds: undefined };
    const preview = previewAction(s, action);
    const after = commitAction(s, preview, { selected: [...defaultSelection(preview), ...(lucky ? [lucky.id] : [])], durationSeconds: fieldSeconds ?? secondsPerAction ?? 0 });
    if (!settle) return after;
    const damage = damageOf(s, preview);
    perEnemy = perEnemy.map((sum, index) => sum + damage[index]!);
    return settle(after, perEnemy);
  }, start);
}
