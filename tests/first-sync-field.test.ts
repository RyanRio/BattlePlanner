import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { PlannerAction } from '../src/domain/battle-state.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { advanceBattleTime, applyActionWithTeamTriggers, initialBattleState } from '../src/engine/battle-state.js';
import { actionsForBuilds, evaluateActionDamage, type ActionDamageContext } from '../src/engine/action-damage.js';

for (const zoneType of ['Rock', 'Poison'] as const) {
const zoneId = `${zoneType} Zone` as const;
const typeId = zoneType === 'Poison' ? 8 : 13;
const description = `Turns the field of play\u2019s zone into a ${zoneId} the first time the user\u2019s sync move is used each battle. (A ${zoneId} powers up ${zoneType}-type attacks.)`;
const passive = { id: zoneType === 'Poison' ? 19026501 : 19051901, name: `1st S-Move: ${zoneId}`, description, childIds: [] };
const field: TypedMechanic = { kind: 'first-sync-field', field: { kind: 'zone', id: zoneId }, usesPerBattle: 1 };
const sync: PlannerAction = { id: 'sync', label: 'Sync', actorPairId: 'owner', kind: 'sync', gaugeCost: 0, effects: [] };
const mechanics = new Map<string, readonly TypedMechanic[]>([['owner', [field]], ['ally', []]]);
const apply = (state: ReturnType<typeof initialBattleState>, action: PlannerAction = sync) =>
  applyActionWithTeamTriggers(state, action, mechanics, [action]);

test(`first sync ${zoneId} preserves all clauses and rejects unsupported variants`, () => {
  assert.deepEqual(decodeKnownDamagePassive(passive), [field]);
  assert.deepEqual(decodeKnownDamagePassive({ ...passive, description: description.replaceAll('\u2019', "'") }), [field]);
  for (const text of [description + ' Raises Speed by one rank.', description.replace('first time', 'every time'),
    description.replace('sync move', 'attack move'), description.replace(`${zoneType}-type`, 'Dragon-type'),
    description.replaceAll(zoneId, 'Fire Zone'), description.replace('each battle', 'each turn')]) {
    assert.ok(decodeKnownDamagePassive({ ...passive, description: text }).some(m => m.kind === 'unsupported'));
  }
  assert.ok(decodeKnownDamagePassive({ ...passive, childIds: [1] }).some(m => m.kind === 'unsupported'));
});

test(`first sync ${zoneId} validates zone, usage limit and extra parameters`, () => {
  assert.deepEqual(parseMechanicList(JSON.stringify([field])), [field]);
  for (const value of [{ ...field, usesPerBattle: 2 }, { ...field, target: 'opponents' },
    { ...field, field: { kind: 'weather', id: zoneId } },
    { ...field, field: { kind: 'zone', id: 'Dragon Zone' } },
    { ...field, field: { kind: 'zone', id: zoneId, ranks: 1 } }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([value])), /invalid first sync field/);
  }
});

test(`${zoneId}: only owner first sync applies; usage resets with battle, not field expiry`, () => {
  const initial = { ...initialBattleState(['owner', 'ally']), syncCountdown: 0 };
  const ally = apply(initial, { ...sync, actorPairId: 'ally' });
  assert.equal(ally.fields.length, 0);
  const move = apply(initial, { ...sync, kind: 'move', damageCategory: 'physical' });
  assert.equal(move.fields.length, 0);
  const trainer = apply(initial, { ...sync, kind: 'trainer-move' });
  assert.equal(trainer.fields.length, 0);
  const after = apply({ ...ally, syncCountdown: 0 });
  assert.equal(after.fields[0]?.id, zoneId);
  assert.equal(after.fields[0]?.remainingDurationSeconds, 50);
  assert.equal(after.pairStates.owner?.syncsUsed, 1);
  assert.equal(initial.pairStates.owner?.syncsUsed, 0);
  assert.equal(initial.fields.length, 0);
  const expired = advanceBattleTime(after, 51);
  assert.equal(apply({ ...expired, syncCountdown: 0 }).fields.length, 0);
  assert.equal(apply(initial).fields[0]?.id, zoneId);
});

test(`${zoneId}: duplicate sources apply once and team duration extensions stack`, () => {
  const initial = { ...initialBattleState(['owner', 'ally']), syncCountdown: 0 };
  const effects: TypedMechanic[] = [field, field, { kind: 'field-duration-extension', field: zoneId, seconds: 20 }];
  const after = applyActionWithTeamTriggers(initial, sync, new Map([
    ['owner', effects], ['ally', [{ kind: 'field-duration-extension', field: zoneId, seconds: 10 } as TypedMechanic]],
  ]), [sync]);
  assert.equal(after.fields[0]?.remainingDurationSeconds, 80);
  assert.equal(after.fields[0]?.applications, 1);
  assert.equal(after.history.filter(entry => entry.startsWith('first-sync:field:')).length, 1);
  assert.equal(advanceBattleTime(after, 81).fields.length, 0);
});

test(`${zoneId} replaces an existing zone and boosts only ${zoneType} attacks until expiry`, async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const ids = ['10337000000', '10243410000', '10000400000'];
  const build = (id: string): PairBuildSelection => {
    const pair = data.pairs.find(pair => pair.id === id);
    assert.ok(pair, `Missing relevant pair ${id}`);
    return { pair, moveLevel: 5, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  };
  const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [build(ids[0]!), build(ids[1]!), build(ids[2]!)];
  const actions = actionsForBuilds(builds);
  const attack = actions.find(action => action.kind === 'move' && action.damageCategory && !action.requiresPriorActions && !action.requiresFieldPrefix)!;
  assert.ok(attack);
  const context = (typeId: number): ActionDamageContext => ({
    builds: builds.map(entry => ({ ...entry, pair: { ...entry.pair, moves: entry.pair.moves.map(move =>
      entry.pair.id === attack.actorPairId && String(move.id) === attack.id ? { ...move, typeId } : move) } })) as [PairBuildSelection, PairBuildSelection, PairBuildSelection],
    mechanics: { passives: new Map(), gridAbilities: new Map() }, weaknessTypeId: 0, opponentCount: 1,
    enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, statReductionMitigation: 0.5 },
  });
  const before = { ...initialBattleState(ids), syncCountdown: 0 };
  const ownerSync = { ...sync, actorPairId: ids[0]! };
  const after = applyActionWithTeamTriggers(before, ownerSync, new Map([[ids[0]!, [field]]]), [ownerSync]);
  const rock = context(typeId);
  const normal = context(1);
  // Keep the sync buff and every other post-sync state value identical so
  // these controls measure only the field's type-specific contribution.
  const withoutZone = { ...after, fields: [] };
  assert.equal(evaluateActionDamage(after, attack, rock)!.damage.environmentMultiplier,
    evaluateActionDamage(withoutZone, attack, rock)!.damage.environmentMultiplier * 1.5);
  assert.equal(evaluateActionDamage(after, attack, normal)!.damage.environmentMultiplier,
    evaluateActionDamage(withoutZone, attack, normal)!.damage.environmentMultiplier);
  assert.equal(evaluateActionDamage(advanceBattleTime(after, 51), attack, rock)!.damage.environmentMultiplier,
    evaluateActionDamage(withoutZone, attack, rock)!.damage.environmentMultiplier);
  const prior = applyActionWithTeamTriggers(before, { ...ownerSync, kind: 'move', effects: [{ kind: 'apply-field',
    field: { kind: 'zone', id: 'Dragon Zone', side: 'allies', remainingActions: null } }] }, new Map(), []);
  const replaced = applyActionWithTeamTriggers({ ...prior, syncCountdown: 0 }, ownerSync, new Map([[ids[0]!, [field]]]), [ownerSync]);
  assert.deepEqual(replaced.fields.filter(entry => entry.kind === 'zone').map(entry => entry.id), [zoneId]);
});

}
