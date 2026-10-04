import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { applyActionWithTriggers, applyTeamEntryMechanics, initialBattleState } from '../src/engine/battle-state.js';

const description = (rank: string) => `Raises the critical-hit rate of all allied sync pairs by ${rank} stat ranks when the user enters a battle.`;
const decode = (text: string, childIds: number[] = []) => decodeKnownDamagePassive({
  id: 18096101, name: 'Team Sharp Entry 1', description: text, childIds,
});

test('Team Sharp Entry decodes source ranks without relying on the name', () => {
  for (const [id, name, word, ranks] of [
    [18096101, 'Team Sharp Entry 1', 'one', 1],
    [18096103, 'Team Sharp Entry 3', 'three', 3],
  ] as const) {
    assert.deepEqual(decodeKnownDamagePassive({ id, name, description: description(word), childIds: [] }),
      [{ kind: 'entry-team-stat', stat: 'criticalRate', ranks }]);
  }
  assert.deepEqual(decode(description('two')), [{ kind: 'entry-team-stat', stat: 'criticalRate', ranks: 2 }]);
  assert.deepEqual(decode(description('1').replace('stat ranks', 'stat rank')),
    [{ kind: 'entry-team-stat', stat: 'criticalRate', ranks: 1 }]);
});

test('Team Sharp Entry rejects incomplete semantics and invalid ranks', () => {
  for (const text of [
    description('one') + ' Restores one MP.',
    description('one') + ' Raises the Speed of all allied sync pairs by one stat rank when the user enters a battle.',
    description('one').replace('all allied sync pairs', 'the user'),
    description('one').replace('enters a battle', 'uses a move'),
    description('one').replace('when the user', 'the first time the user'),
    description('one').replace('Raises', 'Has a chance of raising'),
    description('zero'), description('four'), description('0'),
  ]) {
    assert.equal(decode(text)[0]?.kind, 'unsupported', text);
  }
  assert.equal(decode(description('one'), [123])[0]?.kind, 'unsupported');
});

test('decoded entry boosts affect the user and every ally, stack and cap at three', () => {
  const ids = ['user', 'ally', 'other'];
  for (const [word, expected] of [['one', 1], ['three', 3]] as const) {
    const state = applyTeamEntryMechanics(initialBattleState(ids), [
      { pairId: 'user', themes: [], mechanics: decode(description(word)) },
    ]);
    assert.deepEqual(ids.map((id) => state.pairStates[id]?.criticalRateRank), [expected, expected, expected]);
    assert.deepEqual(ids.map((id) => state.pairStates[id]?.speedRank), [0, 0, 0]);
  }
  const stacked = applyTeamEntryMechanics(initialBattleState(ids), ids.map((pairId) => ({
    pairId, themes: [], mechanics: decode(description('two')),
  })));
  assert.deepEqual(ids.map((id) => stacked.pairStates[id]?.criticalRateRank), [3, 3, 3]);
});

test('entry boosts do not activate on move success or when absent from active mechanics', () => {
  const state = applyActionWithTriggers(initialBattleState(['user', 'ally']), {
    id: 'move', label: 'Move', actorPairId: 'user', kind: 'move', gaugeCost: 0, effects: [],
  }, decode(description('one')));
  assert.equal(state.pairStates.user?.criticalRateRank, 0);
  assert.equal(state.pairStates.ally?.criticalRateRank, 0);
  const inactive = applyTeamEntryMechanics(initialBattleState(['user']), [{ pairId: 'user', themes: [], mechanics: [] }]);
  assert.equal(inactive.pairStates.user?.criticalRateRank, 0);
});
