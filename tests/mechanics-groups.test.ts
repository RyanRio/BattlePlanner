import assert from 'node:assert/strict';
import test from 'node:test';
import { groupMechanicFamilies, mechanicTaskIds } from '../src/development/mechanics-groups.js';
import { mechanicFamilyPrompt } from '../src/development/mechanics-agent.js';
import type { MechanicFamily, MechanicsQueue } from '../src/development/mechanics-queue.js';

const family = (id: string, passiveId: number, category: string): MechanicFamily => ({
  id, pattern: id, passives: [{ id: passiveId, name: id, description: `Damage rule ${id}`,
    childIds: [], mechanics: [{ kind: 'unsupported', sourceId: String(passiveId), reason: 'New' }] }],
  pairs: [{ id: 'pair', trackerPairId: 'tracker', name: 'Pair', categories: [category], leaders: [id] }],
  sources: [category], damagePriority: 'direct-damage',
});

test('grouping keeps queue order, a short final task, and single-family compatibility', () => {
  const families = [family('a', 1, 'base'), family('b', 2, 'grid'), family('c', 3, 'base')];
  const tasks = groupMechanicFamilies(families, 2);
  assert.equal(tasks.length, 2);
  assert.deepEqual(mechanicTaskIds(tasks[0]!), ['a', 'b']);
  assert.equal(tasks[1], families[2]);
  assert.deepEqual(groupMechanicFamilies(families, 1), families);
  assert.deepEqual(groupMechanicFamilies([], 3), []);
  for (const size of [0, -1, 1.5, NaN]) assert.throws(() => groupMechanicFamilies(families, size), /positive integer/);
});

test('group identities survive reordering and preserve passive coverage and pair usage', () => {
  const a = family('a', 1, 'base'), b = family('b', 2, 'grid');
  b.passives.push(a.passives[0]!);
  const task = groupMechanicFamilies([a, b], 2)[0]!;
  assert.equal(task.id, groupMechanicFamilies([b, a], 2)[0]!.id);
  assert.deepEqual(task.passives.map((passive) => passive.id), [1, 2]);
  assert.equal(task.pairs.length, 1);
  assert.deepEqual(task.pairs[0]!.categories, ['base', 'grid']);
  assert.deepEqual(task.pairs[0]!.leaders, ['a', 'b']);
  assert.deepEqual(task.sources, ['base', 'grid']);
  assert.deepEqual(a.pairs[0]!.categories, ['base']);
});

test('group implementation prompt includes each source family and requires complete verification', () => {
  const task = groupMechanicFamilies([family('a', 1, 'base'), family('b', 2, 'grid')], 2)[0]!;
  const prompt = mechanicFamilyPrompt({ challenge: { name: 'Selected pairs' } } as MechanicsQueue, task);
  assert.match(prompt, /contains 2 families/);
  assert.match(prompt, /verifies every passive/);
  assert.match(prompt, /do not return a partially implemented group/);
  assert.match(prompt, /"memberFamilies"/);
  assert.match(prompt, /Damage rule a/);
  assert.match(prompt, /Damage rule b/);
});
