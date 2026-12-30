// Mega Evolution counts as entering the battle again, and Quick Tempo readies Love Dazzling Gleam at the start. Both seen in a recorded
// Gym Battle (youtu.be/g_ydCBXa6zU): Arc Suit Diantha's sync leaves the countdown at 6, and Lacey plays the move right after it.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { commitAction, defaultSelection, previewAction, startSession, type BattleSession, type Builds } from '../src/engine/battle-session.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { moveActive } from '../src/engine/move-activation.js';

const file = (name: string) => new URL(`../data/normalized/${name}`, import.meta.url);
const { pairs } = JSON.parse(await readFile(file('structured-pairs.json'), 'utf8')) as { pairs: StructuredPair[] };
const lookup = await loadMechanicsCatalog(file('mechanics-catalog.json').pathname.replace(/^\/(\w:)/, '$1'));
const SUPREME_ENTRY = 17043701, QUICK_TEMPO = [1800100778, 1800100779, 1800100795];

const start = (laceyGrid: number[]) => startSession({
  builds: ['120|0282|2', '227|0210', '245|1018'].map((id, index) => ({ pair: pairs.find((pair) => pair.trackerPairId === id)!, level: 200, potential: 20,
    moveLevel: 5, selectedGridCellIds: index === 1 ? laceyGrid : [], ...(index ? {} : { luckySkillId: SUPREME_ENTRY }), gear: { attack: 0, specialAttack: 0 } })) as unknown as Builds,
  lookup, opponentCount: 3, weaknessTypeId: 18, syncCountdown: 5, syncBuffRanks: 0, enforceGauge: false, enemy: { defense: 83, specialDefense: 83 } as never });
const play = (s: BattleSession, label: string) => {
  const preview = previewAction(s, s.actions.find((action) => action.label === label)!);
  return commitAction(s, preview, { selected: defaultSelection(preview) });
};
const SYNC = 'Sudden Light Divine Moonblast';

test('Mega Evolution triggers "when it enters a battle" again, once', () => {
  const diantha = (s: BattleSession) => s.battle.pairStates[s.builds[0].pair.id]!;
  let s = play(start([]), SYNC);
  assert.equal(s.battle.syncCountdown, 6, 'Opening Night on a Noble Silver Screen takes three off again');
  assert.equal(diantha(s).superEffectiveUpNext, true, 'Supreme Entry comes back after the sync move used it');
  s = play({ ...s, battle: { ...s.battle, syncCountdown: 0 } }, SYNC);
  assert.equal(s.battle.syncCountdown, 9, 'already Mega Evolved: the second sync move does not trigger it');
});

test('"The first time it enters a battle" passives do not come back', () => {
  const s = start([]);
  assert.deepEqual(play(s, SYNC).enemies.map((enemy) => enemy.typeRebuffRanks[18]), s.enemies.map((enemy) => enemy.typeRebuffRanks[18]), 'Pixie Judgment');
});

test('Quick Tempo makes Love Dazzling Gleam ready without Share the Cuteness!', () => {
  const ready = (s: BattleSession) => moveActive(s, s.actions.find((action) => action.label === 'Love Dazzling Gleam')!);
  assert.equal(ready(start([])), false);
  assert.equal(ready(start(QUICK_TEMPO)), true);
});
