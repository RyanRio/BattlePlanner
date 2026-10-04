import assert from 'node:assert/strict';
import test from 'node:test';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { gridEnergyLimit, validateGridSelection } from '../src/engine/grid.js';

const pair = { grid: [
  { cellId: 1, energyCost: 0, requiredMoveLevel: 1, x: 1, y: 0, z: -1 },
  { cellId: 2, energyCost: 5, requiredMoveLevel: 1, x: 2, y: 0, z: -2 },
  { cellId: 3, energyCost: 10, requiredMoveLevel: 3, x: 3, y: 0, z: -3 },
  { cellId: 4, energyCost: 63, requiredMoveLevel: 1, x: 1, y: -1, z: 0 },
] } as StructuredPair;

test('validates energy, move-level gates, and connectivity', () => {
  assert.deepEqual(validateGridSelection(pair, [2], 1), { valid: true, energy: 5, errors: [] });
  assert.equal(validateGridSelection(pair, [3], 3).valid, false);
  assert.match(validateGridSelection(pair, [3], 2).errors.join(' '), /requires move level 3/);
  assert.match(validateGridSelection(pair, [4], 1).errors.join(' '), /limit is 62/);
});

test('grid energy cap gains two energy per move level through level five', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map((level) => gridEnergyLimit(level as 1 | 2 | 3 | 4 | 5)), [62, 64, 66, 68, 70]);
  assert.equal(validateGridSelection(pair, [4], 2).valid, true);
});
