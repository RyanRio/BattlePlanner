import assert from 'node:assert/strict';
import test from 'node:test';
import { ignoredPassiveCategory, ignoredPassiveMechanics } from '../src/domain/passive-scope.js';
import { workerScopedFamily } from '../src/development/damage-scope.js';
import type { MechanicFamily, PassiveRecord } from '../src/development/mechanics-queue.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';

test('pure gauge and status effects are deterministically ignored while mixed damage effects remain', () => {
  const examples = [
    ['move-gauge', 'Quickly charges the move gauge when the zone is a Dragon Zone.'],
    ['move-gauge', 'Charges the user’s move gauge by two when its move is successful.'],
    ['move-gauge', 'Has a chance (30%) of charging the user’s move gauge by one when its move is successful.'],
    ['status', 'Prevents the user from becoming confused.'],
    ['status', 'Prevents the user from getting poisoned or badly poisoned.'],
    ['status', 'Prevents the user from falling asleep.'],
    ['status', 'Removes all status conditions from the user the first time it is inflicted by any status condition each battle.'],
  ];
  for (const [category, description] of examples) {
    const record = { description: description!, childIds: [] };
    assert.equal(ignoredPassiveCategory(record), category);
    assert.deepEqual(parseMechanicList(JSON.stringify(ignoredPassiveMechanics(record))), ignoredPassiveMechanics(record));
    assert.equal(ignoredPassiveCategory({ ...record, description: `${description} Powers up the user’s moves.` }), undefined);
    assert.equal(ignoredPassiveCategory({ ...record, description: `${description} Increases the user’s Special Moves ↑ Next effect by one rank.` }), undefined);
    assert.equal(ignoredPassiveCategory({ ...record, childIds: [1] }), undefined);
  }
  assert.equal(ignoredPassiveCategory({ description: 'Powers up the user’s moves when the target is poisoned.', childIds: [] }), undefined);
  assert.equal(ignoredPassiveCategory({ description: 'Increases the gauge cost and powers up the user’s moves.', childIds: [] }), undefined);
});

test('ignored saved members and audit metadata are stripped before model input', () => {
  const record = (id: number, name: string, description: string): PassiveRecord => ({ id, name, description, childIds: [],
    mechanics: [{ kind: 'unsupported', sourceId: String(id), reason: 'Unknown' }] });
  const ignored = record(1, 'NEVER_SEND_GAUGE', 'Quickly charges the move gauge when the zone is a Dragon Zone.');
  const damage = record(2, 'Damage', 'Powers up moves.');
  const member = (id: string, passives: PassiveRecord[]): MechanicFamily => ({ id, pattern: id, passives, pairs: [], sources: [] });
  const family = { ...member('group', [ignored, damage]), memberFamilies: [member('gauge', [ignored]), member('damage', [damage])] };
  const scoped = workerScopedFamily(family);
  assert.deepEqual(scoped.passives.map((record) => record.id), [2]);
  assert.deepEqual(scoped.memberFamilies?.map((record) => record.id), ['damage']);
  assert.equal(JSON.stringify(scoped).includes('NEVER_SEND_GAUGE'), false);
  assert.equal(JSON.stringify(scoped).includes('excludedPassives'), false);
});
