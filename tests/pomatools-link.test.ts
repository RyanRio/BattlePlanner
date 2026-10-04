import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { decodePomaToolsSnapshot, importPomaToolsGrid } from '../src/importers/pomatools-link.js';
import { buildFromConfig, loadScenarioConfig } from '../src/config/scenario-config.js';

const link = 'https://pomatools.site#/sync?data=_QEBAAJZhixgyAUAoAAAAADMzMzGAAAAZAAAAABkACgAKAAoACgAKAUACg4QCw';
const ballGuyLink = 'https://pomatools.site#/sync?data=_QEBAAJk3GUgjAoAoADGhqvMzMzGAAAAZAAAAABkACgAKAAoACgAKBUDBAUtLzIzDxETAAwBAiAiJSQmIyg';
const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };

test('decodes the Arc Suit Cynthia PoMaTools link binary snapshot', () => {
  const decoded = decodePomaToolsSnapshot(link)[0]!;
  assert.equal(decoded.trainerId, '10091900000');
  assert.equal(decoded.level, 200);
  assert.equal(decoded.moveLevel, 5);
  assert.equal(decoded.bonusLevel, 5);
  assert.equal(decoded.superawakeningLevel, 0);
  assert.equal(decoded.exRoleEnabled, false);
  assert.deepEqual(decoded.gear, { hp: 100, attack: 40, defense: 40, specialAttack: 40, specialDefense: 40, speed: 40 });
  assert.deepEqual(decoded.selectedGridIndices, [0, 10, 14, 16, 11]);
});

test('maps PoMaTools grid positions to stable local grid cell ids', () => {
  const imported = importPomaToolsGrid(link, data.pairs)[0]!;
  assert.equal(imported.pairName, 'Arc Suit Cynthia & Garchomp');
  assert.deepEqual(imported.selectedGridCellIds, [0, 10, 14, 16, 11].map((index) =>
    data.pairs.find((pair) => pair.id === '10091900000')!.grid[index]!.cellId));
});

test('SS Ball Guy link carries Superawakening 5 and Team Speedy Entry 2', () => {
  const imported = importPomaToolsGrid(ballGuyLink, data.pairs)[0]!;
  assert.equal(imported.moveLevel, 5);
  assert.equal(imported.bonusLevel, 10);
  assert.equal(imported.superawakeningLevel, 5);
  const pair = data.pairs.find((candidate) => candidate.id === imported.pairId)!;
  assert.ok(imported.selectedGridCellIds.some((id) => pair.grid.find((cell) => cell.cellId === id)?.abilityId === '1809030200000'));
});

test('scenario config accepts a PoMaTools grid URL as a pair override', async () => {
  const config = await loadScenarioConfig(new URL('../config/pomatools-grid-example.json', import.meta.url).pathname.slice(1));
  const cynthia = data.pairs.find((pair) => pair.id === '10091900000')!;
  const build = buildFromConfig(cynthia, data.pairs, config);
  assert.deepEqual(build.selectedGridCellIds, importPomaToolsGrid(link, data.pairs)[0]!.selectedGridCellIds);
});
