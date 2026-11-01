import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { applyTeamEntryMechanics, initialBattleState } from '../src/engine/battle-state.js';

const passive = { id: 17061101, name: 'Team Safe Start', childIds: [],
  description: 'Applies the Enduring effect to all allied sync pairs the first time the user enters a battle each battle.' };

test('Team Safe Start decodes the full application rule without a name or pair exception', () => {
  const expected = [{ kind: 'entry-enduring', target: 'all-allies', usesPerBattle: 1 }];
  assert.deepEqual(decodeKnownDamagePassive(passive), expected);
  assert.deepEqual(decodeKnownDamagePassive({ ...passive, id: 123, name: 'Other name' }), expected);
  for (const description of [
    passive.description.replace('all allied sync pairs', 'the user'),
    passive.description.replace('the first time', 'every time'),
    `${passive.description} Raises the user's Attack by one stat rank.`,
  ]) assert.equal(decodeKnownDamagePassive({ ...passive, description })[0]?.kind, 'unsupported');
  assert.equal(decodeKnownDamagePassive({ ...passive, description: passive.description.replace('Enduring', 'Gradual Healing') })[0]?.kind, 'ignored-healing');
  assert.equal(decodeKnownDamagePassive({ ...passive, childIds: [123] })[0]?.kind, 'unsupported');
});

test('Team Safe Start applies once to the allied team, includes its owner and resets each battle', () => {
  const decoded = decodeKnownDamagePassive(passive);
  const team = [
    { pairId: 'owner', themes: [], mechanics: [...decoded, ...decoded] },
    { pairId: 'ally', themes: [], mechanics: [] },
    { pairId: 'third', themes: [], mechanics: [] },
  ];
  const initial = initialBattleState(['owner', 'ally', 'third', 'outside-team']);
  assert.ok(initial.pairStates.owner);
  assert.equal(initial.pairStates.owner.enduring, undefined);
  const state = applyTeamEntryMechanics(initial, team);
  for (const id of ['owner', 'ally', 'third']) {
    const member = state.pairStates[id];
    assert.ok(member);
    assert.equal(member.enduring, true);
  }
  assert.ok(state.pairStates['outside-team']);
  assert.equal(state.pairStates['outside-team'].enduring, undefined);
  assert.equal(state.history.filter(item => item === 'entry:enduring:owner').length, 1);
  // An observed removal must not allow the same entry source to apply again.
  assert.ok(state.pairStates.ally);
  state.pairStates.ally.enduring = false;
  const repeated = applyTeamEntryMechanics(state, team);
  assert.ok(repeated.pairStates.ally);
  assert.equal(repeated.pairStates.ally.enduring, false);
  assert.equal(repeated.history.filter(item => item === 'entry:enduring:owner').length, 1);
  const fresh = applyTeamEntryMechanics(initialBattleState(), team);
  assert.ok(fresh.pairStates.ally);
  assert.equal(fresh.pairStates.ally.enduring, true);
  assert.equal(fresh.history.filter(item => item === 'entry:enduring:owner').length, 1);
});

test('Enduring is a flag, independent entry sources each activate once, and absence does nothing', () => {
  const decoded = decodeKnownDamagePassive(passive);
  const absent = applyTeamEntryMechanics(initialBattleState(['a']), [{ pairId: 'a', themes: [], mechanics: [] }]);
  assert.ok(absent.pairStates.a);
  assert.equal(absent.pairStates.a.enduring, undefined);
  assert.equal(absent.history.some(item => item.startsWith('entry:enduring:')), false);
  const team = ['a', 'b'].map(pairId => ({ pairId, themes: [], mechanics: decoded }));
  const state = applyTeamEntryMechanics(initialBattleState(), team);
  assert.ok(state.pairStates.a);
  assert.ok(state.pairStates.b);
  assert.equal(state.pairStates.a.enduring, true);
  assert.equal(state.pairStates.b.enduring, true);
  assert.equal(state.history.filter(item => item.startsWith('entry:enduring:')).length, 2);
  const repeated = applyTeamEntryMechanics(state, team);
  assert.equal(repeated.history.filter(item => item.startsWith('entry:enduring:')).length, 2);
});
