import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMechanicsQueue, restoreAttemptFamily, type ChallengeSelection, type MechanicsCatalog, type PassiveRecord } from '../src/development/mechanics-queue.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';

const selection: ChallengeSelection = { id: 'current-gvg', name: 'Current GVG', significantPairs: [
  { pairId: '001|0001', label: 'Selected A', category: 'important', leaderName: 'Leader A' },
  { pairId: '002|0002', label: 'Selected B', category: 'rebuff', leaderName: 'Leader B' },
  { pairId: '001|0001', label: 'Selected A', category: 'off_type', leaderName: '' },
] };
const pair = (id: string, passives: number[]): StructuredPair => ({
  id, trackerPairId: id, displayName: id, passiveSkillIds: passives, grid: [],
} as unknown as StructuredPair);
const unsupported = (id: number, description: string, childIds: number[] = []): PassiveRecord => ({
  id, name: `Skill ${id}`, description, childIds,
  mechanics: [{ kind: 'unsupported', sourceId: String(id), reason: 'Unknown family' }],
});

test('unnamed shared children retain both named parents, siblings and pair attribution', () => {
  const child = { ...unsupported(28030401, ''), name: 'Passive 28030401' };
  const siblingA = unsupported(17097809, 'Raises Special Moves Up Next when an ally applies a circle.');
  const siblingB = unsupported(19027905, 'Extends Sinnoh Circle duration.');
  const parentA = { ...unsupported(28041401, 'Shared Sinnoh boost. Raises Special Moves Up Next.', [child.id, siblingA.id]), name: 'Sinnoh’s Shining Pearl' };
  const parentB = { ...unsupported(28041501, 'Shared Sinnoh boost. Extends Sinnoh Circle.', [child.id, siblingB.id]), name: 'Sinnoh’s Unbreakable Brilliance' };
  // A parent can already contain a partial typed decode while a child remains unknown.
  parentA.mechanics = [{ kind: 'damage-boost', scope: 'all', additive: 0.2, condition: { kind: 'always' } }];
  const pairs = [pair('001|0001', [parentA.id]), pair('002|0002', [parentB.id])];
  const catalog = { passives: [child, parentA, parentB, siblingA, siblingB], gridAbilities: [] };
  const queue = buildMechanicsQueue(selection, pairs, catalog);
  const family = queue.families.find((family) => family.passives.some((record) => record.id === child.id))!;
  assert.equal(family.parentContexts?.length, 2);
  assert.deepEqual(family.parentContexts!.map((context) => context.parent.name), [parentA.name, parentB.name]);
  assert.deepEqual(family.parentContexts!.map((context) => context.siblings.map((record) => record.id)), [[siblingA.id], [siblingB.id]]);
  assert.deepEqual(family.parentContexts!.map((context) => context.pairId), ['001|0001', '002|0002']);
  assert.equal(family.parentContexts![0]!.parent.description, parentA.description);
  assert.equal(family.parentContexts![0]!.parent.mechanics[0]!.kind, 'damage-boost');
  assert.equal(child.description, '');
  child.mechanics = [{ kind: 'damage-boost', scope: 'all', additive: 0.2, condition: { kind: 'always' } }];
  assert.equal(restoreAttemptFamily(selection, pairs, catalog, family.id)!.parentContexts?.length, 2);
});

test('nested children retain the correct branch and unrelated pairs supply no parent evidence', () => {
  const root = unsupported(1, 'Visible parent', [2, 4]);
  const nested = unsupported(2, 'Nested component', [3]);
  const child = unsupported(3, 'Unknown child');
  const sibling = unsupported(4, 'Other root effect');
  const unrelated = unsupported(5, 'Unselected parent', [3]);
  const queue = buildMechanicsQueue(selection, [pair('001|0001', [1]), pair('unselected', [5])], {
    passives: [root, nested, child, sibling, unrelated], gridAbilities: [],
  });
  const contexts = queue.families.find((family) => family.passives.some((record) => record.id === 3))!.parentContexts!;
  assert.deepEqual(contexts.map((context) => [context.parent.id, context.referencedChildId]), [[1, 2], [2, 3]]);
  assert.deepEqual(contexts[0]!.siblings.map((record) => record.id), [4]);
  assert.deepEqual(contexts[1]!.siblings, []);
});

test('GVG queue deduplicates shared rank families and excludes unselected pairs', () => {
  const catalog: MechanicsCatalog = { passives: [
    unsupported(1, 'Raises Defense by one stat rank.'),
    unsupported(2, 'Raises Defense by two stat ranks.'),
    unsupported(3, 'An unrelated mechanic.'),
  ], gridAbilities: [] };
  const queue = buildMechanicsQueue(selection, [pair('001|0001', [1]), pair('002|0002', [2]), pair('999|0999', [3])], catalog);
  assert.equal(queue.selectedPairCount, 2);
  assert.equal(queue.matchedPairCount, 2);
  assert.equal(queue.families.length, 1);
  assert.deepEqual(queue.families[0]!.passives.map((passive) => passive.id), [1, 2]);
  assert.equal(queue.families[0]!.pairs.length, 2);
  assert.deepEqual(queue.families[0]!.pairs[0]!.categories, ['important', 'off_type']);
});

test('GVG queue includes grid, additional move effects and Superawakening children', () => {
  const selectedPair = pair('001|0001', []);
  selectedPair.grid = [{ abilityId: 'grid' }, { abilityId: 'move-effect' }] as StructuredPair['grid'];
  selectedPair.superawakening = { maxLevel: 5, passiveId: 10, passiveSkillIds: [11] };
  const catalog: MechanicsCatalog = {
    passives: [unsupported(10, 'Compound wrapper', [11]), unsupported(11, 'New entry effect.'),
      unsupported(12, 'New grid effect.'), unsupported(13, 'Additional move effect.')],
    gridAbilities: [{ abilityId: 'grid', mechanic: { kind: 'passive-reference', passiveSkillId: 12 } },
      { abilityId: 'move-effect', mechanic: { kind: 'additional-move-effect', moveId: 1, passiveSkillId: 13 } }],
  };
  const queue = buildMechanicsQueue(selection, [selectedPair], catalog);
  assert.deepEqual(queue.families.flatMap((family) => family.passives.map((passive) => passive.id)).sort(), [11, 12, 13]);
  assert.equal(queue.unmatchedPairs[0]!.pairId, '002|0002');
  assert.equal(queue.families.find((family) => family.passives[0]!.id === 11)!.sources[0], 'superawakening');
});

test('GVG queue detects missing records, handles cycles and excludes resolved compounds', () => {
  const supported: PassiveRecord = { id: 2, name: 'Head Start 1', description: '', childIds: [],
    mechanics: [{ kind: 'countdown-reduction', trigger: 'entry', ranks: 1, sourceName: 'Head Start 1' }] };
  const queue = buildMechanicsQueue(selection, [pair('001|0001', [1, 3, 99])], {
    passives: [unsupported(1, 'Resolved wrapper', [2]), supported,
      unsupported(3, 'Cycle A', [4]), unsupported(4, 'Cycle B', [3])], gridAbilities: [],
  });
  assert.equal(queue.families.length, 0);
  assert.deepEqual(queue.missingPassiveIds, [99]);
});

test('GVG queue keeps partially decoded clauses and distinguishes targets and triggers', () => {
  const partial = unsupported(1, 'Raises Defense by one rank when entering battle.');
  partial.mechanics.unshift({ kind: 'entry-team-stat', stat: 'speed', ranks: 1 });
  const queue = buildMechanicsQueue(selection, [pair('001|0001', [1, 2, 3])], {
    passives: [partial, unsupported(2, 'Raises Defense by one rank after attacking.'),
      unsupported(3, 'Raises ally Defense by one rank when entering battle.')], gridAbilities: [],
  });
  assert.equal(queue.families.length, 3);
});

test('saved failed family can be restored after its decoder disappears from the unsupported queue', () => {
  const source = unsupported(1, 'Powers up sync moves when a circle is active.');
  const selectedPairs = [pair('001|0001', [1])];
  const catalog: MechanicsCatalog = { passives: [source], gridAbilities: [] };
  const original = buildMechanicsQueue(selection, selectedPairs, catalog).families[0]!;
  source.mechanics = [{ kind: 'damage-boost', scope: 'sync', additive: 0.2, condition: { kind: 'always' } }];
  assert.equal(buildMechanicsQueue(selection, selectedPairs, catalog).families.length, 0);
  const restored = restoreAttemptFamily(selection, selectedPairs, catalog, original.id)!;
  assert.equal(restored.id, original.id);
  assert.deepEqual(restored.pairs, original.pairs);
  assert.equal(restored.passives[0], source);
  assert.equal(restored.passives[0]!.mechanics[0]!.kind, 'damage-boost');
  assert.equal(buildMechanicsQueue(selection, selectedPairs, catalog).families.length, 0);
  assert.equal(restoreAttemptFamily(selection, [pair('999|0999', [1])], catalog, original.id), undefined);
});
