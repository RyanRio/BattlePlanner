import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { BRYBRY_FILES, localStructuredFilename } from '../src/importers/brybry-sources.js';
import { normalizeStructuredPairs, type Dataset } from '../src/importers/structured-brybry.js';

test('joins stable IDs, raw stats, moves, and grid records', async () => {
  const input = resolve('data/raw/brybry-structured');
  const dataset: Dataset = {};
  for (const path of BRYBRY_FILES) {
    const json = JSON.parse(await readFile(join(input, localStructuredFilename(path)), 'utf8')) as { entries?: Record<string, unknown>[] } | Record<string, string>;
    const key = path.split('/').at(-1)!.replace(/_en\.json$|\.json$/g, '');
    dataset[key] = 'entries' in json && Array.isArray(json.entries) ? json.entries : json as Record<string, string>;
  }
  const cynthia = normalizeStructuredPairs(dataset, 'test').find((pair) => pair.trainerId === '10091900000');
  assert.equal(cynthia?.displayName, 'Arc Suit Cynthia & Garchomp');
  assert.equal(cynthia?.stats.maxLevel.attack, 510);
  assert.equal(cynthia?.stats.maxLevelFiveStarPlus.attack, 550);
  assert.equal(cynthia?.gridNodeCount, 52);
  assert.equal(cynthia?.moves.find((move) => move.id === 6076)?.basePower, 250);
  assert.match(cynthia?.moves.find((move) => move.id === 6076)?.description ?? '', /When a sandstorm is caused/);
  assert.equal(cynthia?.syncMove?.id, 64400);
});
