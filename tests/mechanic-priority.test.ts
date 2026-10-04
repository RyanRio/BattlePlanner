import assert from 'node:assert/strict';
import test from 'node:test';
import { mechanicDamagePriority } from '../src/development/mechanic-priority.js';
import { buildMechanicsQueue, type PassiveRecord } from '../src/development/mechanics-queue.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';

test('prioritizes move/sync power, critical hits, and rebuffs', () => {
  for (const description of ['Powers up sync moves when the target is trapped.',
    'Increases the damage of moves.', 'Raises the critical-hit rate.',
    'Lowers the target type rebuff by one rank.', 'Applies Special Moves Up Next.']) {
    assert.equal(mechanicDamagePriority(description).priority, 'direct-damage', description);
  }
});

test('keeps offensive setup and resources ahead of defensive maintenance', () => {
  for (const description of ['Raises Attack by two stat ranks.', 'Lowers all opponents Defense.',
    'Applies Grassy Terrain.', 'Reduces the sync move countdown.', 'Restores one MP.',
    'Charges the move gauge.', 'Raises accuracy.', 'Leaves the target poisoned.']) {
    assert.equal(mechanicDamagePriority(description).priority, 'damage-setup', description);
  }
  for (const description of ['Removes all status conditions the first time they are inflicted.',
    'Restores the user HP after an attack.', 'Raises Defense by two ranks.',
    'Reduces damage taken.', 'Protects the user against critical hits.']) assert.equal(mechanicDamagePriority(description).priority, 'other', description);
});

test('compound offensive clauses remain prioritized and unknown clauses stay visible', () => {
  assert.equal(mechanicDamagePriority('Restores HP. Powers up sync moves.').priority, 'direct-damage');
  assert.equal(mechanicDamagePriority('Removes status conditions. Applies Grassy Terrain.').priority, 'damage-setup');
  assert.equal(mechanicDamagePriority('Restores HP. Applies an unfamiliar effect.').priority, 'uncertain');
});

test('damage priority precedes pair coverage while retaining original family identities', () => {
  const records = ['Restores HP.', 'Powers up sync moves.', 'Raises Attack.', 'An unfamiliar effect.'].map((description, index): PassiveRecord => ({
    id: index + 1, name: `Skill ${index}`, description, childIds: [],
    mechanics: [{ kind: 'unsupported', sourceId: String(index), reason: 'unknown' }],
  }));
  const pairs = ['a', 'b'].map((id, index) => ({ id, trackerPairId: id, displayName: id,
    passiveSkillIds: index ? [1] : [1, 2, 3, 4], grid: [] } as unknown as StructuredPair));
  const queue = buildMechanicsQueue({ id: 'gvg', name: 'Current', significantPairs: pairs.map((pair) => ({
    pairId: pair.id, label: pair.id, category: 'important', leaderName: '',
  })) }, pairs, { passives: records, gridAbilities: [] });
  assert.deepEqual(queue.families.map((family) => family.passives[0]!.id), [2, 3, 4, 1]);
  assert.equal(queue.families[3]!.pairs.length, 2);
});
