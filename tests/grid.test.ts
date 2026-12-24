import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { activeGridCells, connectedGridCells, gridEnergyLimit, validateGridSelection } from '../src/engine/grid.js';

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

test('a free cell away from the center is off, and connects nothing, until a path reaches it', () => {
  // 1 (first ring) - 2 - 3 (free, move level 4) - 4 in a line.
  const line = { grid: [1, 2, 3, 4].map((x) => ({ cellId: x, energyCost: x % 2 ? 0 : 5, requiredMoveLevel: x === 3 ? 4 : 1, x, y: 0, z: -x })) } as StructuredPair;
  assert.deepEqual([...connectedGridCells(line, [], 5)], [1]);
  assert.match(validateGridSelection(line, [4], 5).errors.join(' '), /cell 4 is disconnected/);
  assert.deepEqual(activeGridCells(line, [2], 5).map((cell) => cell.cellId), [1, 2, 3]);
  assert.equal(validateGridSelection(line, [2, 4], 5).valid, true);
  // Locked by move level, it is no path either.
  assert.equal(validateGridSelection(line, [2, 4], 3).valid, false);
});

test("Red (1996)'s sides connect only through paid cells", () => {
  const { pairs } = JSON.parse(readFileSync('data/normalized/structured-pairs.json', 'utf8')) as { pairs: StructuredPair[] };
  const red = pairs.find((entry) => entry.id === '10365000000')!;
  const free = red.grid.filter((cell) => cell.energyCost === 0);
  assert.equal(free.length - activeGridCells(red, [], 5).length, 2);
  // "Circle: S-Moves" hangs on the free "1st S-Move" cell only.
  const island = red.grid.find((cell) => cell.energyCost > 0 && Math.max(Math.abs(cell.x + 4), Math.abs(cell.y - 5), Math.abs(cell.z + 1)) === 1)!;
  assert.equal(validateGridSelection(red, [island.cellId], 5).valid, false);
});
