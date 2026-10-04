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

const description = 'Turns the field of play\u2019s zone into a Fairy Zone the first time the user enters a battle each battle. (A Fairy Zone powers up Fairy-type attacks.)';
const passive = { id: 19023201, name: 'Ethereal Entrance', description, childIds: [] };
const field: TypedMechanic = { kind: 'entry-field', field: { kind: 'zone', id: 'Fairy Zone' }, extensionSeconds: 0 };

test('entry zone uses full semantics rather than a skill name or partial clause', () => {
  assert.deepEqual(decodeKnownDamagePassive(passive), [field]);
  assert.deepEqual(decodeKnownDamagePassive({ ...passive, name: 'Renamed', description: description.replaceAll('\u2019', "'") }), [field]);
  for (const text of [description + ' Raises the Speed of all allied sync pairs by two stat ranks when the user enters a battle.',
    description.replace('first time', 'every time'), description.replace('enters a battle', 'uses a sync move'),
    description.replace('Fairy-type', 'Dragon-type'), description.replace('Fairy Zone', 'Dragon Zone')]) {
    assert.ok(decodeKnownDamagePassive({ ...passive, description: text }).some(m => m.kind === 'unsupported'));
  }
  assert.ok(decodeKnownDamagePassive({ ...passive, childIds: [1] }).some(m => m.kind === 'unsupported'));
});

test('entry field parameters preserve the trigger and reject unsupported options', () => {
  assert.deepEqual(parseMechanicList(JSON.stringify([field])), [field]);
  for (const value of [{ ...field, extensionSeconds: -1 }, { ...field, extensionSeconds: '0' },
    { ...field, chance: 0.5 }, { ...field, target: 'opponents' }, { ...field, usesPerBattle: 2 },
    { ...field, field: { kind: 'effect', id: 'Fairy Zone' } }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([value])), /invalid entry field/);
  }
});

test('entry zone replaces ordinary zone, expires without attack reactivation, and resets next battle', () => {
  const team = [{ pairId: 'owner', themes: [], mechanics: [field] }];
  const initial = initialBattleState(['owner']);
  initial.fields.push({ kind: 'zone', id: 'Dragon Zone', side: 'allies', remainingActions: null });
  const entered = applyTeamEntryMechanics(initial, team);
  assert.equal(entered.fields.length, 1);
  assert.equal(entered.fields[0]?.id, 'Fairy Zone');
  assert.equal(entered.fields[0]?.remainingDurationSeconds, 50);
  const expired = advanceBattleTime(entered, 51);
  const attack = { id: '1', label: 'Attack', actorPairId: 'owner', kind: 'move' as const, gaugeCost: 0, damageCategory: 'special' as const, effects: [] };
  assert.equal(applyActionWithTeamTriggers(expired, attack, new Map([['owner', [field]]]), [attack]).fields.length, 0);
  assert.equal(applyTeamEntryMechanics(initialBattleState(['owner']), team).fields[0]?.remainingDurationSeconds, 50);
  assert.equal(applyTeamEntryMechanics(initialBattleState(['owner']), [{ ...team[0]!, mechanics: [] }]).fields.length, 0);
});

test('relevant team replay boosts Fairy moves and syncs only while zone is active', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const ids = ['10284410000', '10158900000', '10128100000'];
  const build = (id: string): PairBuildSelection => {
    const pair = data.pairs.find(pair => pair.id === id);
    assert.ok(pair, `Missing relevant pair ${id}`);
    return { pair, moveLevel: 5, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  };
  const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [build(ids[0]!), build(ids[1]!), build(ids[2]!)];
  const context: ActionDamageContext = { builds, mechanics: { passives: new Map(), gridAbilities: new Map() }, weaknessTypeId: 0, opponentCount: 1,
    enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, statReductionMitigation: 0.5 } };
  const actions = actionsForBuilds(builds);
  assert.ok(actions.some(action => action.damageCategory && action.id.includes('@')),
    'Relevant actions must cover target-suffixed damaging move IDs');
  const base = initialBattleState(ids);
  const active = applyTeamEntryMechanics(initialBattleState(ids), [{ pairId: ids[0]!, themes: [], mechanics: [field] }]);
  const expired = advanceBattleTime(active, 51);
  let fairyMoves = 0;
  let fairySyncs = 0;
  for (const action of actions.filter(action => action.damageCategory)) {
    const pair = builds.find(build => build.pair.id === action.actorPairId)!.pair;
    const moveId = Number(action.id.split('@')[0]);
    const move = pair.moves.find(move => move.id === moveId)
      ?? (pair.syncMove?.id === moveId ? pair.syncMove : null);
    assert.ok(move);
    const expected = move.typeId === 18 ? 1.5 : 1;
    if (move.typeId === 18) action.kind === 'sync' ? fairySyncs++ : fairyMoves++;
    const activeDamage = evaluateActionDamage(active, action, context);
    const baseDamage = evaluateActionDamage(base, action, context);
    const expiredDamage = evaluateActionDamage(expired, action, context);
    assert.ok(activeDamage, `Active damage missing for ${action.id}`);
    assert.ok(baseDamage, `Base damage missing for ${action.id}`);
    assert.ok(expiredDamage, `Expired damage missing for ${action.id}`);
    assert.equal(activeDamage.damage.environmentMultiplier, baseDamage.damage.environmentMultiplier * expected);
    assert.equal(expiredDamage.damage.environmentMultiplier, baseDamage.damage.environmentMultiplier);
    // Independent non-Fairy control retains every other parameter.
    const controlBuild = (build: PairBuildSelection): PairBuildSelection => ({ ...build, pair: { ...build.pair,
      moves: build.pair.moves.map(move => ({ ...move, typeId: 1 })),
      syncMove: build.pair.syncMove ? { ...build.pair.syncMove, typeId: 1 } : build.pair.syncMove,
    } });
    const control: ActionDamageContext = { ...context, builds: [controlBuild(builds[0]), controlBuild(builds[1]), controlBuild(builds[2])] };
    const activeControl = evaluateActionDamage(active, action, control);
    const baseControl = evaluateActionDamage(base, action, control);
    assert.ok(activeControl, `Active control missing for ${action.id}`);
    assert.ok(baseControl, `Base control missing for ${action.id}`);
    assert.equal(activeControl.damage.environmentMultiplier, baseControl.damage.environmentMultiplier);
  }
  assert.ok(fairyMoves > 0);
  assert.ok(fairySyncs > 0);
});
