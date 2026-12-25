// Arc Suit Geeta (and Irida's grid cell) poison every opponent on entry, and an opponent keeps the status it already has.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { commitAction, defaultSelection, previewAction, startSession, type SessionSetup } from '../src/engine/battle-session.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';

const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const lookup = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));
const CARMINE = '233|1025', IRIDA = '167|0157', GEETA = '196|0970|2', RED = '084|0025|2', POISON = 8;
const start = (ids: string[], conditions: string[] = [], cells: Record<string, number[]> = {}) => startSession({
  builds: ids.map((id) => { const pair = pairs.find((entry) => entry.trackerPairId === id)!;
    return { pair, level: 200, potential: 20, moveLevel: 5, superawakeningLevel: 0, luckySkillId: null, selectedGridCellIds: cells[id] ?? [], isEx: true, exRoleUnlocked: true, gear: { attack: 0, specialAttack: 0 } }; }),
  lookup, opponentCount: 3, weaknessTypeId: POISON, syncCountdown: 9, syncBuffRanks: 0, enforceGauge: false,
  enemy: { defense: 83, specialDefense: 83, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, conditions } } as unknown as SessionSetup);

test('Incapable of Holding Back leaves all opponents badly poisoned on entry', () => {
  assert.deepEqual(start([CARMINE, IRIDA, GEETA]).enemies.map((enemy) => enemy.conditions), Array(3).fill(['Badly Poisoned']));
  assert.deepEqual(start([CARMINE, IRIDA, RED]).enemies.map((enemy) => enemy.conditions), Array(3).fill([]));
});

test('an opponent that is already paralyzed keeps that status: neither an entry passive nor a move poisons it', () => {
  const session = start([CARMINE, IRIDA, GEETA], ['paralyzed']);
  assert.deepEqual(session.enemies[0]!.conditions, ['paralyzed']);
  // Leaves the target badly poisoned and confused: only the confusion lands.
  const use = (s: typeof session, name: string) => { const preview = previewAction(s, s.actions.find((action) => action.label === name)!); return commitAction(s, preview, { selected: defaultSelection(preview) }); };
  const after = use(use(session, 'I’m Gonna Crush You!'), 'Corrosive Malignant Chain');
  assert.deepEqual(after.enemies[0]!.conditions.map((condition) => condition.toLowerCase()), ['paralyzed', 'confused']);
});
