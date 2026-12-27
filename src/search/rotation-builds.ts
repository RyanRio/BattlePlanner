// Finds a move order together with the sync grids that suit it. The best grid depends on the order (a grid for one big sync is not
// the grid for five moves) and the best order on the grids, so the two are improved in turns: search an order, change cells while
// they add damage to that order, search again with the new grids and the order found so far.
import type { PlannerAction } from '../domain/battle-state.js';
import type { PairBuildSelection } from '../domain/scenario.js';
import type { StructuredPair } from '../domain/structured-pair.js';
import { resolveVariableGaugeAction } from '../engine/battle-state.js';
import { startSession, type BattleSession, type Builds, type SessionSetup } from '../engine/battle-session.js';
import { connectedGridCells, gridEnergyLimit, isFreeCell, LEARNED_MOVES, validateGridSelection } from '../engine/grid.js';
import type { TypedMechanic } from '../domain/mechanics.js';
import type { MechanicsLookup } from '../engine/scenario.js';
import { byPairId, orderValue, randomNumbers, searchRotation, type RotationResult, type RotationSearchOptions, type RotationStep } from './rotation-search.js';

export interface RotationBuildOptions extends RotationSearchOptions {
  /** Turns of a quick order search and grid changes, between a full search on the given grids and one on the best grids found. */
  rounds?: number;
  /** Grid changes tried per turn, over all pairs. */
  gridTries?: number;
  /** Another number gives another search: the best of several gets further than one long one. */
  seed?: number;
  /** false: leave the cells in no particular order. Ranking them takes hundreds of replays, more than a quick search itself. */
  rankCells?: boolean;
  /** Lucky skills the search may give a pair instead of the one it has: the same for every pair, or by pair. Left out: every pair keeps what it has. */
  luckySkills?: readonly number[] | ((pair: StructuredPair) => readonly number[]);
}
export interface RotationWithBuilds extends RotationResult { builds: Builds }

type Cell = StructuredPair['grid'][number];
type MoveLevel = PairBuildSelection['moveLevel'];
const neighbours = (pair: StructuredPair, cell: Cell) =>
  pair.grid.filter((other) => Math.max(Math.abs(cell.x - other.x), Math.abs(cell.y - other.y), Math.abs(cell.z - other.z)) === 1);
/** Cells changed at random before an order is searched afresh. */
const SHAKE = 4;
/** Most turns of order and grid for an idea that is held on, and how many ideas get more than the first two turns. */
const TRIAL_ROUNDS = 4;
const FINALISTS = 3;
/** How often `tune` changes a lucky skill instead of a grid, when it may. */
const LUCKY_SHARE = 0.05;
/** Ways to make room for a cell that are compared. */
const WAYS_IN = 12;
/** How often `tune` repeats an order's strongest attack after it. */
const REPEATS = 6;
const sum = (list: readonly number[]) => list.reduce((total, value) => total + value, 0);
const shuffled = <T>(list: readonly T[], random: () => number): T[] => list.map((value) => ({ value, at: random() })).sort((a, b) => a.at - b.at).map(({ value }) => value);
const isCentral = (cell: Cell) => Math.max(Math.abs(cell.x), Math.abs(cell.y), Math.abs(cell.z)) <= 1;

/**
 * Cells that make sync moves come sooner (Head Start, Adrenaline, "1st T-Move: Sync CD ↓"). In a finished order every sync already
 * fits the countdown, so such a cell adds nothing until the order is searched again with it.
 */
export function countdownCells(pair: StructuredPair, moveLevel: MoveLevel, lookup: MechanicsLookup): number[] {
  return pair.grid.filter((cell) => {
    const grid = !isFreeCell(cell) && cell.requiredMoveLevel <= moveLevel ? lookup.gridAbilities.get(cell.abilityId) : undefined;
    return (grid?.kind === 'passive-reference' || grid?.kind === 'additional-move-effect') && (lookup.passives.get(grid.passiveSkillId) ?? []).some(countsDown);
  }).map((cell) => cell.cellId);
}
const countsDown = (mechanic: TypedMechanic): boolean => mechanic.kind === 'countdown-reduction' || mechanic.kind === 'team-scaled-countdown-reduction'
  || mechanic.kind === 'first-status-move-countdown' || (mechanic.kind === 'spec-rule' && JSON.stringify(mechanic.rule).includes('"reduce-sync-countdown"'));

/** Free cells with a passive that are off with this selection because no neighbour is on (Red (1996)'s circles on his first sync move). */
export function freeCellsOff(pair: StructuredPair, selected: readonly number[], moveLevel: MoveLevel, lookup: MechanicsLookup): number[] {
  const on = connectedGridCells(pair, selected, moveLevel);
  return pair.grid.filter((cell) => isFreeCell(cell) && cell.requiredMoveLevel <= moveLevel && !on.has(cell.cellId)
    && ['passive-reference', 'additional-move-effect'].includes(lookup.gridAbilities.get(cell.abilityId)?.kind ?? '')).map((cell) => cell.cellId);
}

/** The selected cells that are a choice; free ones turn on by themselves. */
const paidCells = (pair: StructuredPair, cellIds: readonly number[]) => {
  const free = new Set(pair.grid.filter(isFreeCell).map((cell) => cell.cellId));
  return cellIds.filter((id) => !free.has(id));
};

/**
 * The selection with one cell (`wanted`, or one picked at random) turned off, or on with the shortest way to it. Whatever then is over the
 * energy or over the learned moves, or lost its connection, goes too, picked at random. Null when nothing changes.
 */
export function changeGrid(pair: StructuredPair, selected: readonly number[], moveLevel: MoveLevel, random: () => number, wanted?: number): number[] | null {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const usable = pair.grid.filter((cell) => cell.requiredMoveLevel <= moveLevel);
  const on = connectedGridCells(pair, selected, moveLevel);
  // A free cell is a target too while it is off: it only needs a neighbour.
  const targets = usable.filter((cell) => !isFreeCell(cell) || !on.has(cell.cellId));
  if (!targets.length) return null;
  const byId = new Map(pair.grid.map((cell) => [cell.cellId, cell]));
  const connected = (ids: readonly number[]) => { const left = connectedGridCells(pair, ids, moveLevel); return ids.filter((id) => left.has(id)); };
  const target = targets.find((cell) => cell.cellId === wanted) ?? pick(targets);
  if (selected.includes(target.cellId)) return connected(selected.filter((id) => id !== target.cellId));

  // From the target towards the first cell that is on or in the first ring.
  const cameFrom = new Map<Cell, Cell | null>([[target, null]]);
  let end: Cell | null = null;
  for (const cell of cameFrom.keys()) {
    const around = neighbours(pair, cell);
    if (isCentral(cell) || around.some((next) => on.has(next.cellId))) { end = cell; break; }
    for (const next of shuffled(around, random)) if (next.requiredMoveLevel <= moveLevel && !cameFrom.has(next)) cameFrom.set(next, cell);
  }
  if (!end) return null;
  const way: number[] = [];
  for (let cell: Cell | null = end; cell; cell = cameFrom.get(cell) ?? null) if (!isFreeCell(cell) && !selected.includes(cell.cellId)) way.push(cell.cellId);
  let next = [...selected, ...way];
  const energy = (ids: readonly number[]) => ids.reduce((sum, id) => sum + byId.get(id)!.energyCost, 0);
  const learned = (ids: readonly number[]) => ids.filter((id) => byId.get(id)!.learnsMoveId !== undefined).length;
  while (energy(next) > gridEnergyLimit(moveLevel) || learned(next) > LEARNED_MOVES) {
    const without = next.filter((id) => !way.includes(id)).map((id) => connected(next.filter((other) => other !== id))).filter((ids) => way.every((id) => ids.includes(id)) && connectedGridCells(pair, ids, moveLevel).has(target.cellId));
    if (!without.length) return null;
    next = pick(without);
  }
  return next;
}

/** The selection with as many cells of `other` as the energy allows, first come first served. */
export function fillGrid(pair: StructuredPair, selected: readonly number[], other: readonly number[], moveLevel: MoveLevel): number[] {
  const cells = [...selected];
  for (let added = true; added;) {
    added = false;
    for (const id of paidCells(pair, other)) if (!cells.includes(id) && validateGridSelection(pair, [...cells, id], moveLevel).valid) { cells.push(id); added = true; }
  }
  return cells;
}

/** Cells from most to least important for `score`: a pair with a lower move level keeps the front of the list. */
function byImportance(pair: StructuredPair, selected: readonly number[], moveLevel: MoveLevel, score: (cellIds: number[]) => number): number[] {
  const order: number[] = [];
  let left = [...selected];
  while (left.length) {
    const options = left.map((id) => ({ id, rest: left.filter((other) => other !== id) }))
      .filter(({ rest }) => { const on = connectedGridCells(pair, rest, moveLevel); return rest.every((id) => on.has(id)); });
    if (!options.length) return [...left, ...order];
    const drop = options.map((option) => ({ ...option, value: score(option.rest) })).reduce((a, b) => (b.value > a.value ? b : a));
    order.unshift(drop.id);
    left = drop.rest;
  }
  return order;
}

/** The same actions in a session with other grids, which can change a move's MP, power or gauge cost. */
export function sameActions(session: BattleSession, actions: readonly PlannerAction[]): PlannerAction[] {
  return actions.flatMap((wanted) => {
    const action = session.actions.find((a) => a.id === wanted.id && a.actorPairId === wanted.actorPairId);
    return action ? [action.variableGauge ? resolveVariableGaugeAction(action, action.variableGauge.maximum) : action] : [];
  });
}

/** What a trial keeps: cells that stay on, and pairs that keep their lucky skill. */
interface Held { cells: Set<number>; lucky: ReadonlySet<number> }
/** Cells to turn on and lucky skills to give, by the pair's place in the team. */
interface Idea { cells: Record<number, number[]>; lucky: Record<number, number> }

/**
 * searchRotation with the grids of all three pairs left open. It starts from the grids in `setup`, and returns the builds it ends with, in
 * the order of `setup`. The search itself takes the pairs in a fixed order, so the same three pairs always get the same result.
 */
export function searchRotationAndGrids(given: SessionSetup, options: RotationBuildOptions): RotationWithBuilds {
  const places = [0, 1, 2].sort((a, b) => byPairId(given.builds[a]!.pair, given.builds[b]!.pair));
  const setup: SessionSetup = { ...given, builds: places.map((place) => given.builds[place]!) as Builds,
    ...(given.pairStarts ? { pairStarts: places.map((place) => given.pairStarts![place] ?? {}) } : {}) };
  const { rounds = 5, gridTries = 300, seed = 1, rankCells = true, luckySkills = [], ...search } = options;
  const luckyFor = setup.builds.map(({ pair }) => (typeof luckySkills === 'function' ? luckySkills(pair) : luckySkills));
  const random = randomNumbers(seed);
  const startWith = (builds: Builds) => startSession({ ...setup, builds });
  const withLucky = (builds: Builds, index: number, luckySkillId: number) => builds.map((build, i) => (i === index ? { ...build, luckySkillId } : build)) as Builds;
  const withGrid = (builds: Builds, index: number, selectedGridCellIds: number[]) => builds.map((build, i) => (i === index ? { ...build, selectedGridCellIds } : build)) as Builds;
  /** What the order is worth with these grids: its damage, and more when it is over sooner. */
  const valueOf = (builds: Builds, actions: readonly PlannerAction[]) => { const session = startWith(builds); return orderValue(session, sameActions(session, actions), search); };
  const shake = (from: Builds, held?: Held): Builds => {
    let shaken = from;
    for (let change = 0; change < SHAKE; change++) {
      const index = Math.floor(random() * 3), build = shaken[index]!, cells = changeGrid(build.pair, build.selectedGridCellIds, build.moveLevel, random);
      if (cells && !drops(build, cells, held)) shaken = withGrid(shaken, index, cells);
    }
    return shaken;
  };
  /** The lucky skills that bring the sync move sooner, without those another one includes (Head Start 1 in "Debut or 1st S-Move: Sync CD ↓ 1"). */
  const quickest = (ids: readonly number[]): number[] => {
    const own = ids.map((id) => ({ id, countdown: (setup.lookup.passives.get(id) ?? []).filter(countsDown).map((mechanic) => JSON.stringify(mechanic)) })).filter(({ countdown }) => countdown.length);
    return own.filter((a, i) => !own.some((b, j) => i !== j && a.countdown.every((mechanic) => b.countdown.includes(mechanic)) && (b.countdown.length > a.countdown.length || j < i))).map(({ id }) => id);
  };
  /**
   * Things that add nothing to a finished order, so changing one at a time never keeps them: cells that bring the sync move sooner, lucky
   * skills that do, and free cells that only need a neighbour. Each is held on for a few turns, so the other cells and the order can adapt.
   */
  const ideas = (from: Builds, steps: readonly RotationStep[]): Idea[] => {
    const missing = from.map(({ pair, moveLevel, selectedGridCellIds: ids }) => ({
      countdown: countdownCells(pair, moveLevel, setup.lookup).filter((id) => !ids.includes(id)), free: freeCellsOff(pair, ids, moveLevel, setup.lookup) }));
    const list: Idea[] = missing.flatMap(({ countdown, free }, index) => [countdown, free].filter((ids) => ids.length).map((ids) => ({ cells: { [index]: ids }, lucky: {} })));
    // The pair that deals the most damage has better use for its lucky skill.
    const dealt = from.map(({ pair }) => sum(steps.filter((step) => step.action.actorPairId === pair.id).map((step) => sum(step.damage))));
    const helpers = from.flatMap((_build, index) => (dealt[index] === Math.max(...dealt) ? [] : [index]));
    const quicker = luckyFor.map(quickest);
    for (const index of helpers) for (const id of quicker[index]!) if (from[index]!.luckySkillId !== id) list.push({ cells: {}, lucky: { [index]: id } });
    // Together: every countdown cell, with each of those lucky skills on both helpers.
    const cells = Object.fromEntries(missing.flatMap(({ countdown }, index) => (countdown.length ? [[index, countdown]] : [])));
    if (Object.keys(cells).length > 1) list.push({ cells, lucky: {} });
    for (const id of new Set(helpers.flatMap((index) => quicker[index]!)))
      list.push({ cells, lucky: Object.fromEntries(helpers.flatMap((index) => { const own = quicker[index]!; return own.length ? [[index, own.includes(id) ? id : own[0]!]] : []; })) });
    return list;
  };
  const tryIdeas = (steps: readonly RotationStep[]) => {
    const known = best;
    const trials = ideas(known.builds, steps).map(({ cells, lucky }) => {
      let trial = { builds: known.builds, actions: known.actions, value: -1 };
      const held: Held = { cells: new Set<number>(), lucky: new Set(Object.keys(lucky).map(Number)) };
      for (const [index, id] of Object.entries(lucky)) trial = { ...trial, builds: withLucky(trial.builds, Number(index), id) };
      for (const [key, wanted] of Object.entries(cells)) {
        const index = Number(key), { pair, moveLevel, selectedGridCellIds } = trial.builds[index]!;
        const ways = Array.from({ length: WAYS_IN }, () => wanted.reduce((ids, id) => (connectedGridCells(pair, ids, moveLevel).has(id) ? ids : changeGrid(pair, ids, moveLevel, random, id) ?? ids), [...selectedGridCellIds]))
          .map((ids) => { const on = connectedGridCells(pair, ids, moveLevel), builds = withGrid(trial.builds, index, ids); return { on: wanted.filter((id) => on.has(id)), builds, value: valueOf(builds, known.actions) }; });
        const way = ways.reduce((a, b) => (b.on.length > a.on.length || (b.on.length === a.on.length && b.value > a.value) ? b : a));
        trial = { ...trial, builds: way.builds };
        way.on.forEach((id) => held.cells.add(id));
      }
      return { ...trial, held };
    });
    const turns = (trial: (typeof trials)[number], from: number, to: number) => {
      for (let round = from; round < Math.min(rounds, to); round++) {
        const afresh = round % 2 === 1, start = afresh ? shake(trial.builds, trial.held) : trial.builds, session = startWith(start);
        const tuned = tune(start, searchRotation(session, { ...quick, openings: openings && !round, ...(afresh ? {} : { from: [sameActions(session, trial.actions)] }) }).steps, trial.held);
        if (tuned.value > trial.value) Object.assign(trial, tuned);
      }
    };
    trials.forEach((trial) => turns(trial, 0, 2));
    trials.sort((a, b) => b.value - a.value).slice(0, FINALISTS).forEach((trial) => turns(trial, 2, TRIAL_ROUNDS));
  };
  const startingCells = setup.builds.map((build) => new Set(build.selectedGridCellIds));
  const kept = (build: PairBuildSelection, index: number) => build.selectedGridCellIds.filter((id) => startingCells[index]!.has(id)).length;

  /** Whether a change of cells would turn off one that is held on. */
  const drops = ({ pair, moveLevel, selectedGridCellIds }: PairBuildSelection, cells: readonly number[], held?: Held) => {
    if (!held?.cells.size) return false;
    const before = connectedGridCells(pair, selectedGridCellIds, moveLevel), after = connectedGridCells(pair, cells, moveLevel);
    return [...held.cells].some((id) => before.has(id) && !after.has(id));
  };

  let builds = setup.builds.map((build) => ({ ...build, selectedGridCellIds: paidCells(build.pair, build.selectedGridCellIds) })) as Builds;
  let best = { builds, actions: [] as PlannerAction[], value: -1 };
  /** Changes cells of `from` for the order; among grids that do equally well it stays near the grids it was given. What is `held` stays. */
  const tune = (from: Builds, found: readonly RotationStep[], held?: Held) => {
    // A cell that gives move gauge back is worth nothing to an order that already fits the gauge, only to a longer one. So the order's
    // strongest attack that can be repeated follows a few more times, where time and gauge allow it; what doesn't fit is left out.
    const repeated = search.gaugeGain ? found.filter((step) => step.action.kind === 'move' && !step.action.maximumUses)
      .sort((a, b) => sum(b.damage) - sum(a.damage))[0]?.action : undefined;
    const actions = [...found.map((step) => step.action), ...(repeated ? Array<PlannerAction>(REPEATS).fill(repeated) : [])];
    return tuneOrder(from, actions, held);
  };
  const tuneOrder = (from: Builds, actions: readonly PlannerAction[], held?: Held) => {
    builds = from;
    let value = valueOf(builds, actions);
    for (let attempt = 0; attempt < gridTries; attempt++) {
      const index = Math.floor(random() * 3), build = builds[index]!;
      const choices = luckyFor[index]!;
      if (choices.length && random() < LUCKY_SHARE) {
        const id = choices[Math.floor(random() * choices.length)]!;
        if (held?.lucky.has(index) || id === build.luckySkillId) continue;
        const changed = withLucky(builds, index, id), reached = valueOf(changed, actions);
        if (reached > value) { builds = changed; value = reached; }
        continue;
      }
      const cells = changeGrid(build.pair, build.selectedGridCellIds, build.moveLevel, random);
      if (!cells || drops(build, cells, held)) continue;
      const changed = withGrid(builds, index, cells), reached = valueOf(changed, actions);
      if (reached > value || (reached === value && kept(changed[index]!, index) >= kept(build, index))) { builds = changed; value = reached; }
    }
    if (value > best.value) best = { builds, actions: [...actions], value };
    return { builds, actions: [...actions], value };
  };
  /** The builds without the cells that add nothing to the order, and the energy that frees spent on cells that do. */
  const tidy = (from: typeof best): typeof best => {
    const strip = (start: Builds) => start.reduce<Builds>((all, { pair, moveLevel }, index) => {
      let value = valueOf(all, from.actions);
      for (let again = true; again;) {
        again = false;
        for (const id of all[index]!.selectedGridCellIds) {
          const ids = all[index]!.selectedGridCellIds.filter((other) => other !== id), on = connectedGridCells(pair, ids, moveLevel);
          if (!ids.every((other) => on.has(other))) continue;
          const changed = withGrid(all, index, ids), reached = valueOf(changed, from.actions);
          if (reached >= value) { all = changed; value = reached; again = true; }
        }
      }
      return all;
    }, start);
    const tuned = tuneOrder(strip(from.builds), from.actions);
    // A supporter can end with an almost empty grid. What is left over goes to the grid it came with, which can't hurt.
    const full = strip(tuned.builds).map((build, index) => ({ ...build, selectedGridCellIds: fillGrid(build.pair, build.selectedGridCellIds, setup.builds[index]!.selectedGridCellIds, build.moveLevel) })) as Builds;
    const value = valueOf(full, from.actions);
    return value >= tuned.value ? { ...tuned, builds: full, value } : tuned;
  };
  // A full search on the given grids comes first, so the result is never worse than keeping them.
  const first = searchRotation(startWith(builds), search).steps;
  tune(builds, first);
  // They take as long as a quick search itself, so not every one tries them.
  const openings = search.openings ?? search.enemyTurns !== undefined;
  const quick = { ...search, beamWidth: Math.ceil((search.beamWidth ?? 40) / 3), tries: Math.ceil((search.tries ?? 3_000) / 6), openings: false };
  tryIdeas(first);
  for (let round = 0; round <= rounds; round++) {
    const last = round === rounds;
    // Every other turn a few cells change at random and the order starts afresh: a cell can be worthless in every order found so far.
    const afresh = !last && round % 2 === (seed % 2);
    const from = afresh ? shake(best.builds) : best.builds;
    const session = startWith(from);
    const found = searchRotation(session, { ...(last ? search : { ...quick, openings: openings && afresh }), ...(best.actions.length && !afresh ? { from: [sameActions(session, best.actions)] } : {}) });
    tune(from, found.steps);
  }
  // Too many lucky skills to count on chance: each is tried once on the best order before the grids are tidied.
  luckyFor.forEach((ids, index) => ids.forEach((id) => {
    const changed = withLucky(best.builds, index, id), value = valueOf(changed, best.actions);
    if (value > best.value) best = { ...best, builds: changed, value };
  }));
  best = tidy(best);
  builds = best.builds;
  if (rankCells) builds.forEach((build, index) => {
    builds = withGrid(builds, index, byImportance(build.pair, build.selectedGridCellIds, build.moveLevel, (cells) => valueOf(withGrid(builds, index, cells), best.actions)));
  });
  builds = given.builds.map((_build, place) => builds[places.indexOf(place)]!) as Builds;
  const session = startSession({ ...given, builds });
  const end = searchRotation(session, { ...search, beamWidth: 1, starts: 0, tries: 0, from: [sameActions(session, best.actions)] });
  return { ...end, builds };
}
