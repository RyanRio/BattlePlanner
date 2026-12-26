import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { activeGridCells, validateGridSelection } from '../src/engine/grid.js';
import { withLearnedMoves } from '../src/engine/learned-moves.js';
import { changeGrid } from '../src/search/rotation-builds.js';
import { randomNumbers } from '../src/search/rotation-search.js';

const { pairs } = JSON.parse(readFileSync('data/normalized/structured-pairs.json', 'utf8')) as { pairs: StructuredPair[] };
const victor = pairs.find((pair) => pair.trackerPairId === '157|0892|2')!;
const cellOf = (moveId: number) => victor.grid.find((cell) => cell.learnsMoveId === moveId)!.cellId;
const CLOSE_COMBAT = 370, SUPER_EFFECTIVE = 19160, OFFENSE = 17504, SCALD = 503;
const build = (cells: number[]) => ({ pair: victor, moveLevel: 1, selectedGridCellIds: cells }) as unknown as PairBuildSelection;

test('an Academy pair has the moves chosen in its grid, and only those', () => {
  assert.deepEqual(withLearnedMoves(build([])).pair.moves.map((move) => move.name), ['Surging Strikes']);
  const learned = withLearnedMoves(build([cellOf(CLOSE_COMBAT), cellOf(SUPER_EFFECTIVE)])).pair;
  assert.deepEqual(learned.moves.map((move) => move.id).sort((a, b) => a - b), [CLOSE_COMBAT, 818, SUPER_EFFECTIVE]);
  assert.equal(withLearnedMoves(build([cellOf(SUPER_EFFECTIVE), cellOf(CLOSE_COMBAT)])).pair, learned);
  const again = withLearnedMoves({ ...build([cellOf(CLOSE_COMBAT)]), pair: learned });
  assert.equal(again.pair, learned);
});

test('cells beyond a move are on only when the move is learned', () => {
  const power = victor.grid.find((cell) => cell.abilityId === '2100370100')!.cellId;
  const on = (cells: number[]) => activeGridCells(victor, cells, 1).some((cell) => cell.cellId === power);
  assert.equal(on([]), false);
  assert.equal(on([cellOf(CLOSE_COMBAT)]), true);
});

test('at most three moves are learned, and a grid search keeps to that', () => {
  const three = [CLOSE_COMBAT, SUPER_EFFECTIVE, OFFENSE].map(cellOf);
  assert.equal(validateGridSelection(victor, three, 1).valid, true);
  assert.match(validateGridSelection(victor, [...three, cellOf(SCALD)], 1).errors.join(' '), /teaches 4 moves/);
  const random = randomNumbers(3);
  let cells: number[] = [];
  const seen = new Set<number>();
  for (let i = 0; i < 200; i++) {
    cells = changeGrid(victor, cells, 1, random) ?? cells;
    assert.equal(validateGridSelection(victor, cells, 1).valid, true);
    for (const id of cells) seen.add(id);
  }
  assert.equal(seen.size, 8);
});

test('every pair that starts with one move can learn others', () => {
  const short = pairs.filter((pair) => pair.moves.length < 3);
  assert.equal(short.length, 10);
  assert.ok(short.every((pair) => pair.learnableMoves?.length === 8));
});
