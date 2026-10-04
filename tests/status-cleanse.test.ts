import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { initialBattleState, applyStatusInfliction } from '../src/engine/battle-state.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';

const description = 'Removes all status conditions from the user the first time it is inflicted by any status condition each battle.';
const mechanic: TypedMechanic = { kind: 'status-cleanse', trigger: 'status-inflicted', target: 'self', scope: 'all-status-conditions', usesPerBattle: 1 };
const decode = (text = description, childIds: number[] = []) => decodeKnownDamagePassive({ id: 17030501, name: 'Natural Remedy', description: text, childIds });
const team = new Map([['user', [mechanic, mechanic]], ['ally', []]]);

test('raw source confirms full description and reusable decoding', async () => {
  const raw = await readFile(new URL('../data/raw/brybry-structured/data__lsd__passive_skill_description_parts_en.json', import.meta.url), 'utf8');
  assert.ok(raw.includes(description));
  assert.deepEqual(decode(), [mechanic]);
  assert.deepEqual(decodeKnownDamagePassive({ id: 17030501, name: 'Unrelated', description, childIds: [] }), [mechanic]);
});

test('partial, compound, different target and timing, and child clauses stay unsupported', () => {
  for (const text of [description.replace('the user', 'all allied sync pairs'), description.replace('the first time', 'every time'),
    description.replace('all status conditions', 'one status condition'), description.replace('each battle', 'each turn'),
    `${description} Raises the Speed of all allied sync pairs by two stat ranks when the user\u2019s move is successful.`]) {
    assert.equal(decode(text)[0]!.kind, 'unsupported', text);
  }
  assert.equal(decode(description, [123])[0]!.kind, 'unsupported');
});

test('first infliction clears every condition, later events remain, duplicates do not stack, new battles reset', () => {
  const initial = initialBattleState(['user', 'ally']);
  initial.pairStates.user!.statusConditions = ['burned', 'poisoned'];
  const first = applyStatusInfliction(initial, 'user', 'paralyzed', team);
  assert.deepEqual(first.pairStates.user!.statusConditions, []);
  assert.equal(first.pairStates.user!.statusCleanseUsed, true);
  assert.deepEqual(initial.pairStates.user!.statusConditions, ['burned', 'poisoned']);
  assert.equal(first.history.filter(e => e === 'status-cleanse:user').length, 1);
  const second = applyStatusInfliction(first, 'user', 'asleep', team);
  assert.deepEqual(second.pairStates.user!.statusConditions, ['asleep']);
  assert.equal(applyStatusInfliction(second, 'user', 'asleep', team), second);
  assert.deepEqual(applyStatusInfliction(initialBattleState(['user']), 'user', 'burned', team).pairStates.user!.statusConditions, []);
  assert.equal(first.syncCountdown, 9);
  assert.equal(first.actionIndex, 0);
  assert.equal(first.moveGauge, 6);
});

test('unselected grid mechanic and other targets cannot cleanse; invalid events fail', () => {
  const initial = initialBattleState(['user', 'ally']);
  const ally = applyStatusInfliction(initial, 'ally', 'burned', team);
  assert.deepEqual(ally.pairStates.ally!.statusConditions, ['burned']);
  assert.equal(ally.pairStates.user!.statusCleanseUsed, false);
  assert.deepEqual(applyStatusInfliction(initial, 'user', 'burned', new Map()).pairStates.user!.statusConditions, ['burned']);
  assert.throws(() => applyStatusInfliction(initial, 'user', ' ', team));
  assert.throws(() => applyStatusInfliction(initial, 'unknown', 'burned', team));
});

test('mechanic language rejects unsupported parameters', () => {
  assert.deepEqual(parseMechanicList(JSON.stringify([mechanic])), [mechanic]);
  for (const change of [{ target: 'all-allies' }, { usesPerBattle: 2 }, { trigger: 'entry' }, { scope: 'interference' }, { chance: 0.5 }, { moveId: 123 }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([{ ...mechanic, ...change }])));
  }
});
