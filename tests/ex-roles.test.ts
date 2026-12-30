import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { applyAction, applyActionWithTeamTriggers, initialBattleState } from '../src/engine/battle-state.js';
import { actionsForBuilds, evaluateActionDamage, type ActionDamageContext } from '../src/engine/action-damage.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import { createSyncAction, syncDamageMultiplier, syncTargetCount } from '../src/engine/ex-roles.js';

const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const get = (name: string) => data.pairs.find((pair) => pair.displayName === name)!;

test('Florian EX Strike and Support EX Role combine AoE with two first-sync buffs', () => {
  const pair = get('Florian  (Anniversary 2026) & Ogerpon');
  const action = createSyncAction(pair, { isEx: true, exRoleUnlocked: true });
  assert.equal(syncTargetCount(action, 3), 3);
  const ready = { ...initialBattleState([pair.id]), syncCountdown: 0 };
  assert.equal(applyAction(ready, action).syncBuffRanks, 2);
});

test('Urbain EX Strike and Tech EX Role combine AoE with the tech multiplier', () => {
  const action = createSyncAction(get('Urbain & Meganium'), { isEx: true, exRoleUnlocked: true });
  assert.equal(syncTargetCount(action, 3), 3);
  assert.equal(syncDamageMultiplier(action), 1.5);
});

test('SS Ball Guy Field EX and Sprint EX Role set Grassy Terrain and reset countdown to six', () => {
  const pair = get('Sygna Suit  Ball Guy & Electrode');
  const action = createSyncAction(pair, { isEx: true, exRoleUnlocked: true });
  const state = applyAction({ ...initialBattleState([pair.id]), syncCountdown: 0 }, action);
  assert.equal(state.syncCountdown, 6);
  assert.equal(state.fields[0]?.id, 'Grassy Terrain');
  assert.equal(state.fields[0]?.variant, 'normal');
  assert.equal(state.fields[0]?.remainingDurationSeconds, 80, '50 s + 30 s extension');
});

const fieldAfter = (pair: StructuredPair, fields: ReturnType<typeof initialBattleState>['fields'] = []) => {
  const action = createSyncAction(pair, { isEx: true, exRoleUnlocked: true });
  return applyAction({ ...initialBattleState([pair.id]), syncCountdown: 0, fields }, action).fields.filter((field) => field.kind !== 'circle');
};

test('every Field EX pair sets the field of its sync move type', () => {
  const fieldPairs = data.pairs.filter((pair) => pair.syncMove && (pair.roleId === 5 || pair.exRoleId === 5));
  assert.ok(fieldPairs.length > 100);
  for (const pair of fieldPairs) assert.equal(fieldAfter(pair).length, 1, pair.displayName);
  const setBy = (type: number) => { const [field] = fieldAfter(fieldPairs.find((pair) => pair.syncMove!.typeId === type)!); return `${field!.kind} ${field!.id}`; };
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 11, 13, 17].map(setBy), ['zone Normal Zone', 'weather sun', 'weather rain', 'terrain Electric Terrain', 'terrain Grassy Terrain',
    'zone Ice Zone', 'zone Fighting Zone', 'terrain Psychic Terrain', 'zone Rock Zone', 'zone Steel Zone']);
});

test('a Field EX sync adds 60 seconds to its field when that is already up, and only on the first sync', () => {
  const pair = get('Poppy  (New Year\'s 2025) & Steelix');
  const zone = { kind: 'zone' as const, id: 'Steel Zone', side: 'allies' as const, remainingActions: null, totalDurationSeconds: 50, remainingDurationSeconds: 40 };
  const total = (fields: ReturnType<typeof fieldAfter>) => fields.map((f) => [f.id, f.variant ?? 'normal', f.totalDurationSeconds, f.remainingDurationSeconds]);
  assert.deepEqual(total(fieldAfter(pair, [{ ...zone, variant: 'normal' }])), [['Steel Zone', 'normal', 110, 100]]);
  assert.deepEqual(total(fieldAfter(pair, [{ ...zone, variant: 'ex' }])), [['Steel Zone', 'ex', 110, 100]]);
  assert.deepEqual(total(fieldAfter(pair, [{ ...zone, id: 'Rock Zone', variant: 'ex' }])), [['Rock Zone', 'ex', 50, 40]], 'a normal one does not end an EX one');
  const action = createSyncAction(pair, { isEx: true, exRoleUnlocked: true });
  const once = applyAction({ ...initialBattleState([pair.id]), syncCountdown: 0 }, action);
  assert.equal(applyAction({ ...once, syncCountdown: 0 }, action).fields[0]!.totalDurationSeconds, 80);
});

test('the field of a Field EX pair is up for its first sync move already', () => {
  const build = (name: string): PairBuildSelection => ({ pair: get(name), moveLevel: 5, isEx: true, exRoleUnlocked: true, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } });
  const builds: ActionDamageContext['builds'] = [build('Poppy  (New Year\'s 2025) & Steelix'), build('Urbain & Meganium'), build('Cyrus & Weavile')];
  const context: ActionDamageContext = { builds, mechanics: { passives: new Map(), gridAbilities: new Map() }, weaknessTypeId: 17, opponentCount: 1,
    enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, statReductionMitigation: 0.5 } };
  const sync = actionsForBuilds(builds).find((action) => action.kind === 'sync' && action.actorPairId === builds[0].pair.id)!;
  const before = initialBattleState(builds.map((b) => b.pair.id));
  const { syncField: _field, ...plain } = sync;
  const ground = (action: typeof sync) => evaluateActionDamage(before, action, context)!.damage.environmentMultiplier;
  assert.equal(ground(sync), ground(plain) * 1.5);
  assert.deepEqual(before.fields, [], 'the state itself is left alone');
});

test('extension passives count when the field is first set, not when a Field EX sync sets it again', () => {
  const pair = get('Poppy  (New Year\'s 2025) & Steelix');
  const action = createSyncAction(pair, { isEx: true, exRoleUnlocked: true });
  const mechanics = new Map([[pair.id, [{ kind: 'field-duration-extension' as const, field: 'Steel Zone', seconds: 30 }]]]);
  const total = (fields: ReturnType<typeof fieldAfter>) => applyActionWithTeamTriggers({ ...initialBattleState([pair.id]), syncCountdown: 0, fields }, action, mechanics, [action]).fields[0]!.totalDurationSeconds;
  assert.equal(total([]), 110);
  assert.equal(total([{ kind: 'zone', id: 'Steel Zone', side: 'allies', remainingActions: null, totalDurationSeconds: 80, remainingDurationSeconds: 80 }]), 140);
});
