// Academy pairs start with one move and learn up to three more in their grid. The cells beyond such a cell improve the learned move.
import type { PairBuildSelection } from '../domain/scenario.js';
import type { StructuredPair } from '../domain/structured-pair.js';
import { activeGridCells } from './grid.js';

const known = new WeakMap<StructuredPair, Map<string, StructuredPair>>();

/** The build with the moves its grid teaches among the pair's own moves. The same choice always gives the same pair object. */
export function withLearnedMoves<T extends PairBuildSelection>(build: T): T {
  const { pair } = build;
  if (!pair.learnableMoves?.length) return build;
  const learned = new Set(activeGridCells(pair, build.selectedGridCellIds, build.moveLevel).flatMap((cell) => cell.learnsMoveId ?? []));
  const added = pair.learnableMoves.filter((move) => learned.has(move.id) && !pair.moves.some((own) => own.id === move.id));
  if (!added.length) return build;
  const choices = known.get(pair) ?? new Map<string, StructuredPair>(), key = added.map((move) => move.id).join();
  known.set(pair, choices);
  if (!choices.has(key)) choices.set(key, { ...pair, moves: [...pair.moves, ...added] });
  return { ...build, pair: choices.get(key)! };
}
