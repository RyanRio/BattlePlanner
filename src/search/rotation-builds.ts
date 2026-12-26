// Finds a move order together with the sync grids that suit it. The best grid depends on the order (a grid for one big sync is not
// the grid for five moves) and the best order on the grids, so the two are improved in turns: search an order, change cells while
// they add damage to that order, search again with the new grids and the order found so far.
import type { PlannerAction } from '../domain/battle-state.js';
import type { PairBuildSelection } from '../domain/scenario.js';
import type { StructuredPair } from '../domain/structured-pair.js';
import { resolveVariableGaugeAction } from '../engine/battle-state.js';
import { startSession, type BattleSession, type Builds, type SessionSetup } from '../engine/battle-session.js';
import { connectedGridCells, gridEnergyLimit, isFreeCell, LEARNED_MOVES } from '../engine/grid.js';
import { orderValue, randomNumbers, searchRotation, type RotationResult, type RotationSearchOptions, type RotationStep } from './rotation-search.js';

export interface RotationBuildOptions extends RotationSearchOptions {
  /** Turns of a quick order search and grid changes, between a full search on the given grids and one on the best grids found. */
  rounds?: number;
  /** Grid changes tried per turn, over all pairs. */
  gridTries?: number;
  /** Another number gives another search: the best of several gets further than one long one. */
  seed?: number;
  /** false: leave the cells in no particular order. Ranking them takes hundreds of replays, more than a quick search itself. */
  rankCells?: boolean;
}
export interface RotationWithBuilds extends RotationResult { builds: Builds }

type Cell = StructuredPair['grid'][number];
type MoveLevel = PairBuildSelection['moveLevel'];
const neighbours = (pair: StructuredPair, cell: Cell) =>
  pair.grid.filter((other) => Math.max(Math.abs(cell.x - other.x), Math.abs(cell.y - other.y), Math.abs(cell.z - other.z)) === 1);
/** Cells changed at random before an order is searched afresh. */
const SHAKE = 4;
/** How often `tune` repeats an order's strongest attack after it. */
const REPEATS = 6;
const sum = (list: readonly number[]) => list.reduce((total, value) => total + value, 0);
const isCentral = (cell: Cell) => Math.max(Math.abs(cell.x), Math.abs(cell.y), Math.abs(cell.z)) <= 1;

/** The selected cells that are a choice; free ones turn on by themselves. */
const paidCells = (pair: StructuredPair, cellIds: readonly number[]) => {
  const free = new Set(pair.grid.filter(isFreeCell).map((cell) => cell.cellId));
  return cellIds.filter((id) => !free.has(id));
};

/**
 * The selection with one cell turned off, or on with the shortest way to it. Whatever then is over the energy or over the learned moves,
 * or lost its connection, goes too, picked at random. Null when nothing changes.
 */
export function changeGrid(pair: StructuredPair, selected: readonly number[], moveLevel: MoveLevel, random: () => number): number[] | null {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const usable = pair.grid.filter((cell) => cell.requiredMoveLevel <= moveLevel);
  const paid = usable.filter((cell) => !isFreeCell(cell));
  if (!paid.length) return null;
  const byId = new Map(pair.grid.map((cell) => [cell.cellId, cell]));
  const connected = (ids: readonly number[]) => { const on = connectedGridCells(pair, ids, moveLevel); return ids.filter((id) => on.has(id)); };
  const target = pick(paid);
  if (selected.includes(target.cellId)) return connected(selected.filter((id) => id !== target.cellId));

  const on = connectedGridCells(pair, selected, moveLevel);
  // From the target towards the first cell that is on or in the first ring.
  const cameFrom = new Map<Cell, Cell | null>([[target, null]]);
  let end: Cell | null = null;
  for (const cell of cameFrom.keys()) {
    const around = neighbours(pair, cell);
    if (isCentral(cell) || around.some((next) => on.has(next.cellId))) { end = cell; break; }
    for (const next of around) if (next.requiredMoveLevel <= moveLevel && !cameFrom.has(next)) cameFrom.set(next, cell);
  }
  if (!end) return null;
  const way: number[] = [];
  for (let cell: Cell | null = end; cell; cell = cameFrom.get(cell) ?? null) if (!isFreeCell(cell) && !selected.includes(cell.cellId)) way.push(cell.cellId);
  let next = [...selected, ...way];
  const energy = (ids: readonly number[]) => ids.reduce((sum, id) => sum + byId.get(id)!.energyCost, 0);
  const learned = (ids: readonly number[]) => ids.filter((id) => byId.get(id)!.learnsMoveId !== undefined).length;
  while (energy(next) > gridEnergyLimit(moveLevel) || learned(next) > LEARNED_MOVES) {
    const without = next.filter((id) => !way.includes(id)).map((id) => connected(next.filter((other) => other !== id))).filter((ids) => way.every((id) => ids.includes(id)));
    if (!without.length) return null;
    next = pick(without);
  }
  return next;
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

/** searchRotation with the grids of all three pairs left open. It starts from the grids in `setup`, and returns the builds it ends with. */
export function searchRotationAndGrids(setup: SessionSetup, options: RotationBuildOptions): RotationWithBuilds {
  const { rounds = 5, gridTries = 300, seed = 1, rankCells = true, ...search } = options;
  const random = randomNumbers(seed);
  const startWith = (builds: Builds) => startSession({ ...setup, builds });
  const withGrid = (builds: Builds, index: number, selectedGridCellIds: number[]) => builds.map((build, i) => (i === index ? { ...build, selectedGridCellIds } : build)) as Builds;
  /** What the order is worth with these grids: its damage, and more when it is over sooner. */
  const valueOf = (builds: Builds, actions: readonly PlannerAction[]) => { const session = startWith(builds); return orderValue(session, sameActions(session, actions), search); };
  const given = setup.builds.map((build) => new Set(build.selectedGridCellIds));
  const kept = (build: PairBuildSelection, index: number) => build.selectedGridCellIds.filter((id) => given[index]!.has(id)).length;

  let builds = setup.builds.map((build) => ({ ...build, selectedGridCellIds: paidCells(build.pair, build.selectedGridCellIds) })) as Builds;
  let best = { builds, actions: [] as PlannerAction[], value: -1 };
  /** Changes cells of `from` for the order; among grids that do equally well it stays near the grids it was given. */
  const tune = (from: Builds, found: readonly RotationStep[]) => {
    builds = from;
    // A cell that gives move gauge back is worth nothing to an order that already fits the gauge, only to a longer one. So the order's
    // strongest attack that can be repeated follows a few more times, where time and gauge allow it; what doesn't fit is left out.
    const repeated = search.gaugeGain ? found.filter((step) => step.action.kind === 'move' && !step.action.maximumUses)
      .sort((a, b) => sum(b.damage) - sum(a.damage))[0]?.action : undefined;
    const actions = [...found.map((step) => step.action), ...(repeated ? Array<PlannerAction>(REPEATS).fill(repeated) : [])];
    let value = valueOf(builds, actions);
    for (let attempt = 0; attempt < gridTries; attempt++) {
      const index = Math.floor(random() * 3), build = builds[index]!;
      const cells = changeGrid(build.pair, build.selectedGridCellIds, build.moveLevel, random);
      if (!cells) continue;
      const changed = withGrid(builds, index, cells), reached = valueOf(changed, actions);
      if (reached > value || (reached === value && kept(changed[index]!, index) >= kept(build, index))) { builds = changed; value = reached; }
    }
    if (value > best.value) best = { builds, actions: [...actions], value };
  };
  // A full search on the given grids comes first, so the result is never worse than keeping them.
  tune(builds, searchRotation(startWith(builds), search).steps);
  for (let round = 0; round <= rounds; round++) {
    const last = round === rounds;
    // Every other turn a few cells change at random and the order starts afresh: a cell can be worthless in every order found so far.
    const afresh = !last && round % 2 === (seed % 2);
    let from = best.builds;
    if (afresh) for (let change = 0; change < SHAKE; change++) {
      const index = Math.floor(random() * 3), cells = changeGrid(from[index]!.pair, from[index]!.selectedGridCellIds, from[index]!.moveLevel, random);
      if (cells) from = withGrid(from, index, cells);
    }
    const session = startWith(from);
    const effort = last ? {} : { beamWidth: Math.ceil((search.beamWidth ?? 40) / 3), tries: Math.ceil((search.tries ?? 3_000) / 6) };
    const found = searchRotation(session, { ...search, ...effort, ...(best.actions.length && !afresh ? { from: [sameActions(session, best.actions)] } : {}) });
    tune(from, found.steps);
  }
  builds = best.builds;
  if (rankCells) builds.forEach((build, index) => {
    builds = withGrid(builds, index, byImportance(build.pair, build.selectedGridCellIds, build.moveLevel, (cells) => valueOf(withGrid(builds, index, cells), best.actions)));
  });
  const session = startWith(builds);
  const end = searchRotation(session, { ...search, beamWidth: 1, starts: 0, tries: 0, from: [sameActions(session, best.actions)] });
  return { ...end, builds };
}
