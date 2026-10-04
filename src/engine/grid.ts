import type { StructuredPair } from '../domain/structured-pair.js';

export interface GridValidation {
  valid: boolean;
  energy: number;
  errors: string[];
}

export function gridEnergyLimit(moveLevel: 1 | 2 | 3 | 4 | 5): number {
  return 60 + 2 * Math.min(5, moveLevel);
}

const adjacent = (a: StructuredPair['grid'][number], b: StructuredPair['grid'][number]): boolean =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.z - b.z)) === 1;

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

  const active = [...pair.grid.filter((cell) => cell.energyCost === 0), ...selected];
  const reachable = new Set(active.filter((cell) => cell.energyCost === 0).map((cell) => cell.cellId));
  let changed = true;
  while (changed) {
    changed = false;
    for (const cell of active) if (!reachable.has(cell.cellId) && active.some((other) => reachable.has(other.cellId) && adjacent(cell, other))) {
      reachable.add(cell.cellId);
      changed = true;
    }
  }
  for (const cell of selected) if (!reachable.has(cell.cellId)) errors.push(`Grid cell ${cell.cellId} is disconnected from the center.`);
  return { valid: errors.length === 0, energy, errors };
}

export function availableGridCells(pair: StructuredPair, moveLevel: 1 | 2 | 3 | 4 | 5): number[] {
  return pair.grid.filter((cell) => cell.requiredMoveLevel <= moveLevel).map((cell) => cell.cellId);
}

export function activeGridCells(pair: StructuredPair, selectedCellIds: readonly number[], moveLevel: 1 | 2 | 3 | 4 | 5): StructuredPair['grid'] {
  const selected = new Set(selectedCellIds);
  return pair.grid.filter((cell) => cell.requiredMoveLevel <= moveLevel && (selected.has(cell.cellId) || cell.energyCost === 0));
}
