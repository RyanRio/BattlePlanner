// Arc Suit Hau's Sweet Smell of Pancakes: what every ally sync move gives while Electric Terrain has uses left.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { commitAction, previewAction, startSession, type BattleSession, type Builds } from '../src/engine/battle-session.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';

const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const lookup = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));
const TERRAIN = '604', SPARK = '6243';
const hau = pairs.find((pair) => pair.trackerPairId === '054|0026|2')!;
const others = pairs.filter((pair) => pair !== hau && pair.syncMove && !pair.forms).slice(0, 2).map((pair) => ({ ...pair, passiveSkillIds: [], teamSkillIds: [], teamSkills: [] }));

test('each ally sync move spends one Electric Terrain use for −3 countdown, the terrain and Physical Moves ↑ Next, until none is left', () => {
  // Move level 3: no grid cell gives Electric Terrain a use back.
  let s: BattleSession = startSession({ lookup, builds: [hau, ...others].map((pair): PairBuildSelection => ({ pair, moveLevel: 3, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } })) as Builds,
    enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} }, enemyHp: [1e9], opponentCount: 1, weaknessTypeId: 4, syncCountdown: 9, syncBuffRanks: 0, enforceGauge: false });
  const ally = s.builds[1].pair.id, own = () => s.battle.pairStates[hau.id]!;
  const act = (pair: string, wanted: (action: BattleSession['actions'][number]) => boolean) => { s = commitAction(s, previewAction(s, s.actions.find((a) => a.actorPairId === pair && wanted(a))!), { selected: [] }); };
  const allySync = () => { s = { ...s, battle: { ...s.battle, syncCountdown: 0 } }; act(ally, (a) => a.kind === 'sync'); };
  act(hau.id, (a) => a.kind === 'move' && a.id !== SPARK && a.id !== TERRAIN && /Punch/.test(a.label));
  act(hau.id, (a) => a.id === SPARK);
  assert.equal(own().remainingUses[SPARK], 0);
  for (const [left, countdown, next] of [[1, 6, 2], [0, 6, 4], [0, 9, 4]] as const) {
    allySync();
    assert.equal(own().remainingUses[TERRAIN], left);
    assert.equal(s.battle.syncCountdown, countdown);
    assert.equal(own().physicalMovesUpNext, next);
    assert.equal(own().remainingUses[SPARK], 1);
    assert.ok(s.battle.fields.some((field) => field.id === 'Electric Terrain'));
  }
});
