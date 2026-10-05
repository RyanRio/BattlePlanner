import assert from 'node:assert/strict';
import test from 'node:test';
import { applyDamageScope, damageScopeExclusion } from '../src/development/damage-scope.js';
import { buildMechanicsQueue, type MechanicFamily, type PassiveRecord } from '../src/development/mechanics-queue.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';

const healing: PassiveRecord = { id: 17070801, name: '“Heals” Move: Team Gradual Healing',
  description: 'Applies the Gradual Healing effect to all allied sync pairs when the user uses a move that has the heals effect tag.',
  childIds: [], mechanics: [{ kind: 'unsupported', sourceId: '17070801', reason: 'Unknown healing' }] };
const damage: PassiveRecord = { id: 1, name: 'Damage', description: 'Powers up Dragon moves.',
  childIds: [], mechanics: [{ kind: 'unsupported', sourceId: '1', reason: 'Unknown damage' }] };
const family = (id: string, passives: PassiveRecord[]): MechanicFamily => ({ id, pattern: id, passives, pairs: [], sources: [] });

test('approved healing is excluded from scheduling without changing catalog support', () => {
  const pair = { id: 'pair', trackerPairId: 'tracker', displayName: 'Lucas', passiveSkillIds: [healing.id, damage.id], grid: [] } as unknown as StructuredPair;
  const queue = buildMechanicsQueue({ id: 'scope', name: 'Scope', significantPairs: [{ pairId: 'tracker', label: 'Lucas', category: 'explicit', leaderName: '' }] }, [pair], { passives: [healing, damage], gridAbilities: [] });
  assert.deepEqual(queue.families.flatMap((family) => family.passives.map((record) => record.id)), [1]);
  assert.equal(queue.excludedPassives?.[0]?.passiveId, healing.id);
  assert.match(queue.excludedPassives![0]!.reason, /not simulated or claimed supported/);
  assert.equal(healing.mechanics[0]!.kind, 'unsupported');
});

test('legacy grouped tasks preserve identity and real work while recording healing exclusion', () => {
  const original = { ...family('saved-group', [healing, damage]), memberFamilies: [family('heal', [healing]), family('damage', [damage])] };
  const scoped = applyDamageScope(original);
  assert.equal(scoped.id, 'saved-group');
  assert.deepEqual(scoped.passives.map((record) => record.id), [1]);
  assert.deepEqual(scoped.memberFamilies?.map((member) => member.id), ['damage']);
  assert.equal(scoped.excludedPassives?.[0]?.passiveId, healing.id);
  assert.deepEqual(applyDamageScope(scoped), scoped);
  assert.equal(original.passives.length, 2);
});

test('mixed clauses, compound children, other IDs and unknown records remain in scope', () => {
  for (const record of [{ ...healing, description: `${healing.description} Powers up attacks.` },
    { ...healing, childIds: [1] }, { ...healing, id: 123 }, { ...healing, description: '' }]) {
    assert.equal(damageScopeExclusion(record), undefined);
    assert.equal(applyDamageScope(family('test', [record])).passives.length, 1);
  }
});
