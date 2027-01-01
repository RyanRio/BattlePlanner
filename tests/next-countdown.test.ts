import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { applyAction, initialBattleState } from '../src/engine/battle-state.js';
import { decodeMoveBattleEffects } from '../src/engine/decode-move-effects.js';
import { readMoveText } from '../src/engine/move-text.js';

const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const ethan = pairs.find((pair) => pair.id === '10112900000')!;
const move = ethan.moves.find((own) => own.name === 'Shining Soul!')!;
const shiningSoul = decodeMoveBattleEffects(move, ethan.id);
const use = (syncMoveUpNext: number, syncCountdown = 9) => {
  const state = initialBattleState([ethan.id, 'ally']);
  Object.assign(state.pairStates[ethan.id]!, { syncMoveUpNext });
  Object.assign(state.pairStates.ally!, { syncMoveUpNext: 10 });
  return applyAction({ ...state, enforceGauge: false, syncCountdown }, shiningSoul);
};

test('Shining Soul! takes one off the sync countdown per two Sync Move ↑ Next ranks of its user, four at most, besides the action itself', () => {
  assert.deepEqual(shiningSoul.effects, [{ kind: 'reduce-sync-countdown-per-next', next: 'sync', max: 4 }]);
  assert.deepEqual(readMoveText(move.description).unread, []);
  for (const [ranks, left] of [[0, 8], [1, 8], [2, 7], [4, 6], [6, 5], [8, 4], [10, 4]] as const)
    assert.equal(use(ranks).syncCountdown, left, `${ranks} ranks`);
  assert.equal(use(10, 3).syncCountdown, 0);
  assert.equal(use(8).pairStates[ethan.id]!.syncMoveUpNext, 8, 'the ranks stay for the sync move');
});
