import type { AttackEvaluation, AttackScenario } from '../domain/scenario.js';
import type { StructuredPair } from '../domain/structured-pair.js';
import { evaluateAttack, type MechanicsLookup } from './scenario.js';
import { gridEnergyLimit } from './grid.js';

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
  const roots = pair.grid.filter((cell) => cell.energyCost === 0);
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
      const active = [...roots, ...selection.map((id) => byId.get(id)!).filter(Boolean)];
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
