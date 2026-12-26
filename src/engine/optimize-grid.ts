import type { AttackEvaluation, AttackScenario, PairBuildSelection } from '../domain/scenario.js';
import type { StructuredPair } from '../domain/structured-pair.js';
import { evaluateAttack, type MechanicsLookup } from './scenario.js';
import { connectedGridCells, gridEnergyLimit, isFreeCell } from './grid.js';

export interface GridOptimizationOptions {
  energyLimit?: number;
  beamWidth?: number;
  maxSelections?: number;
}

export interface GridOptimizationResult {
  selection: number[];
  energy: number;
  evaluation: AttackEvaluation;
  exploredSelections: number;
  exhaustive: boolean;
}

const adjacent = (a: StructuredPair['grid'][number], b: StructuredPair['grid'][number]): boolean =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.z - b.z)) === 1;
const key = (ids: number[]): string => [...ids].sort((a, b) => a - b).join(',');

/**
 * Deterministic beam search over legal, connected grid selections. It is intentionally
 * labelled non-exhaustive whenever the beam or selection cap prunes the search.
 */
export function optimizeDamageGrid(
  scenario: AttackScenario,
  mechanics: MechanicsLookup,
  options: GridOptimizationOptions = {},
): GridOptimizationResult {
  const energyLimit = options.energyLimit ?? gridEnergyLimit(scenario.focal.moveLevel);
  const beamWidth = options.beamWidth ?? 750;
  const maxSelections = options.maxSelections ?? 50_000;
  const pair = scenario.focal.pair;
  const available = pair.grid.filter((cell) => cell.requiredMoveLevel <= scenario.focal.moveLevel && cell.energyCost > 0);
  const byId = new Map(pair.grid.map((cell) => [cell.cellId, cell]));
  const evaluate = (selection: number[]): AttackEvaluation => evaluateAttack({
    ...scenario,
    focal: { ...scenario.focal, selectedGridCellIds: selection },
  }, mechanics);
  const score = (evaluation: AttackEvaluation): number => evaluation.scoreRolls.at(-1)?.damage ?? 0;
  let bestSelection: number[] = [];
  let bestEvaluation = evaluate(bestSelection);
  let frontier: number[][] = [[]];
  const seen = new Set<string>(['']);
  let pruned = false;

  while (frontier.length && seen.size < maxSelections) {
    const next: Array<{ selection: number[]; evaluation: AttackEvaluation }> = [];
    for (const selection of frontier) {
      const connected = connectedGridCells(pair, selection, scenario.focal.moveLevel);
      const active = pair.grid.filter((cell) => connected.has(cell.cellId));
      const energy = selection.reduce((sum, id) => sum + (byId.get(id)?.energyCost ?? 0), 0);
      for (const cell of available) {
        if (selection.includes(cell.cellId) || energy + cell.energyCost > energyLimit) continue;
        if (!active.some((candidate) => adjacent(candidate, cell))) continue;
        const candidate = [...selection, cell.cellId].sort((a, b) => a - b);
        const candidateKey = key(candidate);
        if (seen.has(candidateKey)) continue;
        seen.add(candidateKey);
        const evaluation = evaluate(candidate);
        next.push({ selection: candidate, evaluation });
        if (score(evaluation) > score(bestEvaluation)
          || (score(evaluation) === score(bestEvaluation) && key(candidate) < key(bestSelection))) {
          bestSelection = candidate;
          bestEvaluation = evaluation;
        }
        if (seen.size >= maxSelections) { pruned = true; break; }
      }
      if (seen.size >= maxSelections) break;
    }
    next.sort((a, b) => score(b.evaluation) - score(a.evaluation) || key(a.selection).localeCompare(key(b.selection)));
    if (next.length > beamWidth) pruned = true;
    frontier = next.slice(0, beamWidth).map((entry) => entry.selection);
  }
  return {
    selection: bestSelection,
    energy: bestSelection.reduce((sum, id) => sum + (byId.get(id)?.energyCost ?? 0), 0),
    evaluation: bestEvaluation,
    exploredSelections: seen.size,
    exhaustive: !pruned,
  };
}

/** At most this many cells are weighed against each other; the rest only fill up left-over energy. */
const MAX_TARGET_CELLS = 9;

/**
 * The grid that scores highest, for any score that only grows with cells (damage of one attack, or a partner's team-wide boosts).
 *
 * The cells that raise the score most on their own are the targets. For every combination of them the cheapest connected
 * selection is computed (Dreyfus-Wagner over the grid's node costs), every affordable combination is scored, and the best one
 * is filled up with whatever still helps. Unlike `optimizeDamageGrid`, a strong cell behind cells that do nothing is never missed.
 */
export function optimizeGridForScore(pair: StructuredPair, moveLevel: PairBuildSelection['moveLevel'], score: (selection: number[]) => number,
  energyLimit = gridEnergyLimit(moveLevel)): { selection: number[]; energy: number; score: number } {
  const cells = pair.grid.filter((cell) => cell.requiredMoveLevel <= moveLevel && cell.learnsMoveId === undefined);
  const free = cells.map(isFreeCell);
  // Free cells away from the center (Red (1996), Arc Suits, …) only turn on once a path of other cells reaches them.
  const always = connectedGridCells(pair, [], moveLevel);
  const start = cells.map((cell) => always.has(cell.cellId));
  const neighbours = cells.map((cell) => cells.flatMap((other, j) => adjacent(cell, other) ? [j] : []));
  /** Free cells turn on by themselves, so a selection lists only the paid ones. */
  const ids = (selected: ReadonlySet<number>) => [...selected].filter((i) => !free[i]).map((i) => cells[i]!.cellId).sort((a, b) => a - b);
  const energyOf = (selected: ReadonlySet<number>) => [...selected].reduce((sum, i) => sum + cells[i]!.energyCost, 0);
  const base = score([]);
  const cheapestPath = (to: number): ReadonlySet<number> | null => {
    const best = new Map<number, { cost: number; cells: ReadonlySet<number> }>();
    const open = new Set(cells.flatMap((_, i) => start[i] ? [i] : []));
    for (const i of open) best.set(i, { cost: 0, cells: new Set() });
    while (open.size) {
      const v = [...open].reduce((low, w) => best.get(w)!.cost < best.get(low)!.cost ? w : low);
      if (v === to) return best.get(v)!.cells;
      open.delete(v);
      for (const w of neighbours[v]!) {
        const next = best.get(v)!.cost + cells[w]!.energyCost;
        if (next > energyLimit || (best.has(w) && best.get(w)!.cost <= next)) continue;
        best.set(w, { cost: next, cells: free[w] ? best.get(v)!.cells : new Set([...best.get(v)!.cells, w]) });
        open.add(w);
      }
    }
    return null;
  };
  // What a cell is worth: its cheapest path with and without the cell itself, so that every scored selection is a legal grid.
  const targets = cells.flatMap((_, i) => {
    const path = start[i] ? null : cheapestPath(i);
    if (!path?.size) return [];
    // The last cell of the path is the cell itself, or for a free cell the one that connects it.
    const before = new Set([...path].slice(0, -1));
    return [{ i, gain: score(ids(path)) - score(ids(before)) }];
  }).filter((target) => target.gain > 0).sort((a, b) => b.gain - a.gain || a.i - b.i).slice(0, MAX_TARGET_CELLS).map((target) => target.i);

  // tree[S][v]: cheapest set of paid cells that joins the targets in S and cell v; v = root stands for all cells that are always on together.
  const size = cells.length;
  type Tree = { cost: number; cells: ReadonlySet<number> };
  const trees: Array<Array<Tree | undefined>> = Array.from({ length: 1 << targets.length }, () => new Array(size + 1));
  const root = size;
  const node = (i: number): number => start[i] ? root : i;
  const cost = (v: number): number => v === root ? 0 : cells[v]!.energyCost;
  const links = new Map<number, Set<number>>();
  cells.forEach((_, i) => { const from = node(i); links.set(from, new Set([...(links.get(from) ?? []), ...neighbours[i]!.map(node)])); });
  const union = (...sets: ReadonlySet<number>[]) => new Set(sets.flatMap((set) => [...set]));
  for (let S = 1; S < trees.length; S++) {
    const row = trees[S]!;
    if ((S & (S - 1)) === 0) { const v = targets[Math.log2(S)]!; row[v] = { cost: cost(v), cells: new Set([v]) }; }
    for (let part = (S - 1) & S; part > (S ^ part); part = (part - 1) & S) for (let v = 0; v <= size; v++) {
      const a = trees[part]![v], b = trees[S ^ part]![v];
      if (!a || !b) continue;
      const joined = union(a.cells, b.cells), joinedCost = energyOf(joined);
      if (!row[v] || joinedCost < row[v]!.cost) row[v] = { cost: joinedCost, cells: joined };
    }
    const open = new Set(row.flatMap((tree, v) => tree ? [v] : []));
    while (open.size) {
      const v = [...open].reduce((best, w) => row[w]!.cost < row[best]!.cost ? w : best);
      open.delete(v);
      for (const w of links.get(v) ?? []) {
        const next = row[v]!.cells.has(w) || w === root ? row[v]!.cost : row[v]!.cost + cost(w);
        if (next > energyLimit || (row[w] && row[w]!.cost <= next)) continue;
        row[w] = { cost: next, cells: w === root ? row[v]!.cells : union(row[v]!.cells, new Set([w])) };
        open.add(w);
      }
    }
  }
  let best = { selected: new Set<number>() as ReadonlySet<number>, score: base };
  const candidates = trees.flatMap((row) => row[root] && row[root]!.cost <= energyLimit ? [row[root]!.cells] : [])
    .map((selected) => ({ selected, score: score(ids(selected)) })).sort((a, b) => b.score - a.score).slice(0, 12);
  for (const candidate of [best, ...candidates]) {
    const selected = new Set(candidate.selected);
    let value = candidate.score;
    for (;;) {
      const left = energyLimit - energyOf(selected);
      const on = connectedGridCells(pair, ids(selected), moveLevel);
      const reachable = cells.flatMap((cell, i) => free[i] || selected.has(i) || cell.energyCost > left
        || !neighbours[i]!.some((j) => on.has(cells[j]!.cellId)) ? [] : [i]);
      const gains = reachable.map((i) => ({ i, value: score(ids(new Set([...selected, i]))) })).filter((option) => option.value > value)
        .sort((a, b) => (b.value - value) / cells[b.i]!.energyCost - (a.value - value) / cells[a.i]!.energyCost || a.i - b.i);
      if (!gains.length) break;
      selected.add(gains[0]!.i); value = gains[0]!.value;
    }
    if (value > best.score) best = { selected, score: value };
  }
  return { selection: ids(best.selected), energy: energyOf(best.selected), score: best.score };
}
