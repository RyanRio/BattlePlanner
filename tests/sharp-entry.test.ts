import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { initialBattleState, applyTeamEntryMechanics, applyActionWithTriggers } from '../src/engine/battle-state.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { mechanicsForBuild } from '../src/engine/pair-mechanics.js';

const description = (rank: string) => `Raises the user\u2019s critical-hit rate by ${rank} stat ranks when it enters a battle.`;
const decode = (text = description('one'), childIds: number[] = []) => decodeKnownDamagePassive({
  id: 18041901, name: 'Sharp Entry 1', description: text, childIds,
});
const mechanic: TypedMechanic = { kind: 'entry-self-stat', stat: 'criticalRate', ranks: 1 };

test('Sharp Entry decodes every fixed rank from the complete description', () => {
  for (const [id, word, ranks] of [[18041901, 'one', 1], [18041903, 'three', 3], [18041902, 'two', 2]] as const) {
    assert.deepEqual(decodeKnownDamagePassive({ id, name: 'Unrelated name', description: description(word), childIds: [] }),
      [{ ...mechanic, ranks }]);
  }
  assert.deepEqual(decode(description('1').replace('stat ranks', 'stat rank').replace('\u2019', "'")), [mechanic]);
  for (const text of [description('one') + ' Restores one MP.', 'Powers up moves. ' + description('one'),
    description('one').replace('user\u2019s', 'target\u2019s'), description('one').replace('enters a battle', 'uses a sync move'),
    description('one').replace('when it', 'the first time it'), description('one').replace('Raises', 'Has a chance of raising'),
    description('zero'), description('four'), description('0'), description('1.5')]) {
    assert.equal(decode(text)[0]?.kind, 'unsupported', text);
  }
  assert.equal(decode(description('one'), [123])[0]?.kind, 'unsupported');
});

test('entry boosts affect only each owner, add to prior ranks and cap at three', () => {
  const state = initialBattleState(['user', 'ally', 'other']);
  state.pairStates.user!.criticalRateRank = 1;
  applyTeamEntryMechanics(state, [
    { pairId: 'user', themes: [], mechanics: decode() },
    { pairId: 'ally', themes: [], mechanics: decode(description('three')) },
  ]);
  assert.deepEqual(['user', 'ally', 'other'].map(id => state.pairStates[id]?.criticalRateRank), [2, 3, 0]);
  assert.equal(state.pairStates.user?.speedRank, 0);
  const stacked = applyTeamEntryMechanics(initialBattleState(['user', 'ally']), [
    { pairId: 'user', themes: [], mechanics: [mechanic, { ...mechanic, ranks: 3 }] },
  ]);
  assert.equal(stacked.pairStates.user?.criticalRateRank, 3);
  assert.equal(stacked.pairStates.ally?.criticalRateRank, 0);
});

test('moves, syncs and absent mechanics do not activate entry boosts', () => {
  for (const kind of ['move', 'trainer-move', 'sync'] as const) {
    const initial = initialBattleState(['user', 'ally']);
    initial.syncCountdown = 0;
    const state = applyActionWithTriggers(initial, { id: 'move', label: 'Move', actorPairId: 'user', kind,
      gaugeCost: 0, effects: [] }, decode());
    assert.equal(state.pairStates.user?.criticalRateRank, 0);
    assert.equal(state.pairStates.ally?.criticalRateRank, 0);
  }
  const inactive = applyTeamEntryMechanics(initialBattleState(['user']), [{ pairId: 'user', themes: [], mechanics: [] }]);
  assert.equal(inactive.pairStates.user?.criticalRateRank, 0);
});

test('Wally Sharp Entry grid tile activates only when selected and unlocked', async () => {
  const pairs = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')).pairs as StructuredPair[];
  const pair = pairs.find(p => p.id === '10128100000')!;
  assert.ok(pair);
  const lookup = { passives: new Map([[18041901, decode()]]), gridAbilities: new Map<string, TypedMechanic>([
    ['1804190100000', { kind: 'passive-reference', passiveSkillId: 18041901 }],
  ]) };
  const build = { pair, moveLevel: 3 as const, selectedGridCellIds: [1012810022], gear: { attack: 0, specialAttack: 0 } };
  const effects = mechanicsForBuild(build, lookup);
  assert.deepEqual(effects.filter(m => m.kind === 'entry-self-stat'), [mechanic]);
  const state = applyTeamEntryMechanics(initialBattleState([pair.id, 'ally']), [{ pairId: pair.id, themes: [], mechanics: effects }]);
  assert.equal(state.pairStates[pair.id]?.criticalRateRank, 1);
  assert.equal(state.pairStates.ally?.criticalRateRank, 0);
  for (const inactive of [{ ...build, selectedGridCellIds: [] }, { ...build, moveLevel: 2 as const }]) {
    assert.equal(mechanicsForBuild(inactive, lookup).some(m => m.kind === 'entry-self-stat'), false);
  }
});

test('entry self stat language rejects unsupported parameters', () => {
  assert.deepEqual(parseMechanicList(JSON.stringify([mechanic, { ...mechanic, ranks: 3 }])), [mechanic, { ...mechanic, ranks: 3 }]);
  for (const invalid of [{ ranks: 0 }, { ranks: 4 }, { ranks: 1.5 }, { ranks: '1' }, { stat: 'speed' },
    { target: 'all-allies' }, { chance: 0.5 }, { moveId: 13010 }, { trigger: 'move-success' }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([{ ...mechanic, ...invalid }])), /invalid entry self stat/);
  }
});
