import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { applyActionWithTeamTriggers, applyTeamEntryMechanics, initialBattleState } from '../src/engine/battle-state.js';

const passive = {
  id: 18129802, name: 'Entry: Team Attack \u2191 & Sp. Atk \u2191 2', childIds: [],
  description: 'Raises the Attack and Sp. Atk of all allied sync pairs by two stat ranks when the user enters a battle.',
};

test('team offense entry preserves both stats and ranks without relying on the skill name', () => {
  assert.deepEqual(decodeKnownDamagePassive(passive), [
    { kind: 'entry-team-stat', stat: 'attack', ranks: 2 },
    { kind: 'entry-team-stat', stat: 'specialAttack', ranks: 2 },
  ]);
  assert.deepEqual(decodeKnownDamagePassive({ ...passive, name: 'Different label' }), decodeKnownDamagePassive(passive));
  for (const description of [
    passive.description.replace('all allied sync pairs', 'the user'),
    passive.description.replace('enters a battle', 'uses a sync move'),
    passive.description.replace('Raises', 'Lowers'),
    passive.description.replace('two', 'random'),
    passive.description + ' Also raises the user\u2019s Speed by one stat rank.',
  ]) {
    const decoded = decodeKnownDamagePassive({ ...passive, description });
    assert.ok(decoded.some(effect => effect.kind === 'unsupported'), description);
    assert.equal(decoded.some(effect => effect.kind === 'entry-team-stat'), false, description);
  }
});

test('team offense entry affects owner and allies once, stacks across owners and caps ranks', () => {
  const effects = decodeKnownDamagePassive(passive);
  const team = [
    { pairId: 'owner', themes: [], mechanics: effects },
    { pairId: 'ally', themes: [], mechanics: effects },
    { pairId: 'third', themes: [], mechanics: [] },
  ];
  const initial = initialBattleState(team.map(member => member.pairId));
  initial.pairStates.third!.attackRank = 5;
  initial.pairStates.third!.specialAttackRank = -3;
  const action = { id: 'move', label: 'Move', actorPairId: 'owner', kind: 'move' as const, gaugeCost: 0, effects: [] };
  const beforeEntry = applyActionWithTeamTriggers(initial, action, new Map([['owner', effects]]), []);
  assert.equal(beforeEntry.pairStates.owner!.attackRank, 0);
  assert.equal(beforeEntry.pairStates.owner!.specialAttackRank, 0);
  const entered = applyTeamEntryMechanics(initial, team);
  for (const id of ['owner', 'ally']) {
    assert.equal(entered.pairStates[id]!.attackRank, 4);
    assert.equal(entered.pairStates[id]!.specialAttackRank, 4);
    assert.equal(entered.pairStates[id]!.speedRank, 0);
  }
  assert.equal(entered.pairStates.third!.attackRank, 6);
  assert.equal(entered.pairStates.third!.specialAttackRank, 1);
  const entryRanks = new Map(team.map(member => [member.pairId, {
    attackRank: entered.pairStates[member.pairId]!.attackRank,
    specialAttackRank: entered.pairStates[member.pairId]!.specialAttackRank,
  }]));
  const repeated = applyTeamEntryMechanics(entered, team);
  for (const member of team) {
    assert.equal(repeated.pairStates[member.pairId]!.attackRank, entryRanks.get(member.pairId)!.attackRank);
    assert.equal(repeated.pairStates[member.pairId]!.specialAttackRank, entryRanks.get(member.pairId)!.specialAttackRank);
  }
  const freshBattle = applyTeamEntryMechanics(initialBattleState(team.map(member => member.pairId)), team);
  assert.equal(freshBattle.pairStates.owner!.attackRank, 4);
  assert.equal(freshBattle.pairStates.owner!.specialAttackRank, 4);
});
