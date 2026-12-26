import type { StructuredPair } from '../domain/structured-pair.js';

export interface GridValidation {
  valid: boolean;
  energy: number;
  errors: string[];
}

export function gridEnergyLimit(moveLevel: 1 | 2 | 3 | 4 | 5): number {
  return 60 + 2 * Math.min(5, moveLevel);
}

/** Moves an Academy pair can learn besides the one it starts with (serebii.net, Academy Events: "You can only unlock 3 moves per Sync Pair"). */
export const LEARNED_MOVES = 3;

/** Cells that turn on by themselves once they are connected. A cell that teaches a move costs nothing either, but only three can be chosen. */
export const isFreeCell = (cell: StructuredPair['grid'][number]): boolean => cell.energyCost === 0 && cell.learnsMoveId === undefined;

const adjacent = (a: StructuredPair['grid'][number], b: StructuredPair['grid'][number]): boolean =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.z - b.z)) === 1;

/** The six cells around the center (and a center cell, where the data has one) need no active neighbour. */
const touchesCenter = (cell: StructuredPair['grid'][number]): boolean => Math.max(Math.abs(cell.x), Math.abs(cell.y), Math.abs(cell.z)) <= 1;

/**
 * Ids of the cells that are on: selected or free (0 energy), unlocked at the move level, and joined to the center through other
 * cells that are on. In the game data every cell outside the first ring, free or not, has the condition that a neighbour is active.
 */
export function connectedGridCells(pair: StructuredPair, selectedCellIds: Iterable<number>, moveLevel: number): Set<number> {
  const selected = new Set(selectedCellIds);
  // Every damage calculation asks this for all three pairs, so the last answers are kept.
  const known = connections.get(pair) ?? new Map<string, readonly number[]>(), key = `${moveLevel}:${[...selected].join()}`;
  connections.set(pair, known);
  if (known.size >= KEPT_SELECTIONS) known.clear();
  if (!known.has(key)) known.set(key, walkConnections(pair, selected, moveLevel));
  return new Set(known.get(key)!);
}

const KEPT_SELECTIONS = 200;
const connections = new WeakMap<StructuredPair, Map<string, readonly number[]>>();

function walkConnections(pair: StructuredPair, selected: ReadonlySet<number>, moveLevel: number): number[] {
  const waiting = new Set(pair.grid.filter((cell) => cell.requiredMoveLevel <= moveLevel && (isFreeCell(cell) || selected.has(cell.cellId))));
  const on = [...waiting].filter(touchesCenter);
  for (const cell of on) waiting.delete(cell);
  // `on` grows while it is walked.
  for (const cell of on) for (const next of waiting) if (adjacent(cell, next)) { waiting.delete(next); on.push(next); }
  return on.map((cell) => cell.cellId);
}

export function validateGridSelection(
  pair: StructuredPair,
  selectedCellIds: number[],
  moveLevel: 1 | 2 | 3 | 4 | 5,
  energyLimit = gridEnergyLimit(moveLevel),
): GridValidation {
  const errors: string[] = [];
  const unique = new Set(selectedCellIds);
  if (unique.size !== selectedCellIds.length) errors.push('Grid selection contains duplicate cells.');
  const byId = new Map(pair.grid.map((cell) => [cell.cellId, cell]));
  const selected = [...unique].flatMap((id) => {
    const cell = byId.get(id);
    if (!cell) { errors.push(`Unknown grid cell ${id}.`); return []; }
    return [cell];
  });
  for (const cell of selected) if (cell.requiredMoveLevel > moveLevel) {
    errors.push(`Grid cell ${cell.cellId} requires move level ${cell.requiredMoveLevel}.`);
  }
  const energy = selected.reduce((sum, cell) => sum + cell.energyCost, 0);
  if (energy > energyLimit) errors.push(`Grid uses ${energy} energy; limit is ${energyLimit}.`);

  const learned = selected.filter((cell) => cell.learnsMoveId !== undefined).length;
  if (learned > LEARNED_MOVES) errors.push(`Grid teaches ${learned} moves; limit is ${LEARNED_MOVES}.`);

  const reachable = connectedGridCells(pair, unique, moveLevel);
  for (const cell of selected) if (cell.requiredMoveLevel <= moveLevel && !reachable.has(cell.cellId)) errors.push(`Grid cell ${cell.cellId} is disconnected from the center.`);
  return { valid: errors.length === 0, energy, errors };
}

export function availableGridCells(pair: StructuredPair, moveLevel: 1 | 2 | 3 | 4 | 5): number[] {
  return pair.grid.filter((cell) => cell.requiredMoveLevel <= moveLevel).map((cell) => cell.cellId);
}

/**
 * The cells that count for a build: selected and unlocked, plus the free ones that are connected. A selected cell without a
 * connection still counts here; validateGridSelection reports it.
 */
export function activeGridCells(pair: StructuredPair, selectedCellIds: readonly number[], moveLevel: 1 | 2 | 3 | 4 | 5): StructuredPair['grid'] {
  const selected = new Set(selectedCellIds), connected = connectedGridCells(pair, selected, moveLevel);
  return pair.grid.filter((cell) => connected.has(cell.cellId) || (selected.has(cell.cellId) && cell.requiredMoveLevel <= moveLevel));
}
