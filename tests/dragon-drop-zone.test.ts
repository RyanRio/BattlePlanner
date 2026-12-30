import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { advanceBattleTime, applyActionWithTeamTriggers, applyTeamEntryMechanics, initialBattleState } from '../src/engine/battle-state.js';
import { actionsForBuilds, evaluateActionDamage, type ActionDamageContext } from '../src/engine/action-damage.js';

// Source passive 19023301: Dragon Drop Zone (base-passive and grid).
// Calculator model 19023301 is absent; the supplied description establishes the entry trigger.
// https://pomatools.site/data/generated_passive_models.json
// SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
const description = 'Turns the field of play\u2019s zone into a Dragon Zone the first time the user enters a battle each battle. (A Dragon Zone powers up Dragon-type attacks.)';
const passive = { id: 19023301, name: 'Dragon Drop Zone', description, childIds: [] };
const field: TypedMechanic = { kind: 'entry-field', field: { kind: 'zone', id: 'Dragon Zone' }, extensionSeconds: 0 };

test('Dragon Drop Zone preserves the full entry clause and rejects partial semantics', () => {
  assert.deepEqual(decodeKnownDamagePassive(passive), [field]);
  assert.deepEqual(decodeKnownDamagePassive({ ...passive, name: 'Renamed', description: description.replaceAll('\u2019', "'") }), [field]);
  assert.deepEqual(parseMechanicList(JSON.stringify([field])), [field]);
  for (const change of [
    { description: description + ' Raises the Speed of all allied sync pairs by two stat ranks when the user enters a battle.' },
    { description: description.replace('first time', 'every time') },
    { description: description.replace('enters a battle', 'uses a sync move') },
    { description: description.replace('Dragon-type', 'Fairy-type') },
    { description: description.replace('(A Dragon Zone', '(A Fairy Zone') },
    { description: description.replace(' each battle', '') },
    { childIds: [1] },
  ]) assert.ok(decodeKnownDamagePassive({ ...passive, ...change }).some(m => m.kind === 'unsupported'));
  // Preserve the distinct existing first-successful-attack family.
  assert.deepEqual(decodeKnownDamagePassive({ ...passive, description: description.replace(
    'the user enters a battle', 'the user\u2019s attack move is successful') }), [
    { kind: 'first-attack-field', field: { kind: 'zone', id: 'Dragon Zone' }, usesPerBattle: 1 },
  ]);
});

test('Dragon entry replaces zones, is extended by a second one, does not reactivate on attacks, and resets each battle', () => {
  const team = [{ pairId: 'owner', themes: [], mechanics: [field] },
    { pairId: 'ally', themes: [], mechanics: [field] }];
  const initial = initialBattleState(['owner', 'ally']);
  initial.fields.push({ kind: 'zone', id: 'Fairy Zone', side: 'allies', remainingActions: null });
  const entered = applyTeamEntryMechanics(initial, team);
  assert.equal(entered.fields.length, 1);
  assert.equal(entered.fields[0]?.id, 'Dragon Zone');
  assert.equal(entered.fields[0]?.remainingDurationSeconds, 80);
  const expired = advanceBattleTime(entered, 81);
  const attack = { id: '1', label: 'Attack', actorPairId: 'owner', kind: 'move' as const,
    gaugeCost: 0, damageCategory: 'special' as const, effects: [] };
  assert.equal(applyActionWithTeamTriggers(expired, attack, new Map([['owner', [field]]]), [attack]).fields.length, 0);
  assert.equal(applyTeamEntryMechanics(initialBattleState(['owner', 'ally']), team).fields[0]?.remainingDurationSeconds, 80);
  assert.equal(applyTeamEntryMechanics(initialBattleState(['owner']), [{ ...team[0]!, mechanics: [] }]).fields.length, 0);
});

test('Dragon Zone numerically boosts allied Dragon moves and syncs once, with inactive and other-type controls', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const build = (id: string, actorId = id): PairBuildSelection => {
    const original = data.pairs.find(pair => pair.id === id);
    assert.ok(original);
    const pair = structuredClone(original);
    pair.id = actorId;
    // Controlled move types isolate the zone's type scope for both supplied pairs.
    pair.moves = pair.moves.map(move => ({ ...move, typeId: 15 }));
    if (pair.syncMove) pair.syncMove = { ...pair.syncMove, typeId: 15 };
    return { pair, moveLevel: 5, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  };
  const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [
    build('10116900000'), build('10000400000'), build('10000400000', 'control'),
  ];
  const context: ActionDamageContext = { builds, mechanics: { passives: new Map(), gridAbilities: new Map() }, weaknessTypeId: 0, opponentCount: 1,
    enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, statReductionMitigation: 0.5 } };
  const ids = builds.map(b => b.pair.id);
  const base = initialBattleState(ids);
  const active = applyTeamEntryMechanics(initialBattleState(ids), builds.map(b => ({ pairId: b.pair.id, themes: [], mechanics: [field] })));
  assert.equal(active.fields.length, 1);
  const expired = advanceBattleTime(active, 111);
  const otherType = (b: PairBuildSelection): PairBuildSelection => ({ ...b, pair: { ...b.pair,
    moves: b.pair.moves.map(move => ({ ...move, typeId: 1 })),
    syncMove: b.pair.syncMove ? { ...b.pair.syncMove, typeId: 1 } : b.pair.syncMove } });
  const control: ActionDamageContext = { ...context, builds: [otherType(builds[0]), otherType(builds[1]), otherType(builds[2])] };
  for (const pairId of ids) for (const kind of ['move', 'sync']) {
    const action = actionsForBuilds(builds).find(a => a.actorPairId === pairId && a.kind === kind && a.damageCategory);
    assert.ok(action, `${pairId} lacks ${kind} coverage`);
    const normal = evaluateActionDamage(base, action, context);
    const boosted = evaluateActionDamage(active, action, context);
    const ended = evaluateActionDamage(expired, action, context);
    const normalControl = evaluateActionDamage(base, action, control);
    const activeControl = evaluateActionDamage(active, action, control);
    assert.ok(normal && boosted && ended && normalControl && activeControl);
    assert.equal(boosted.damage.environmentMultiplier, normal.damage.environmentMultiplier * 1.5);
    assert.equal(ended.damage.environmentMultiplier, normal.damage.environmentMultiplier);
    assert.equal(activeControl.damage.environmentMultiplier, normalControl.damage.environmentMultiplier);
  }
});
