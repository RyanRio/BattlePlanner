import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { actionsForBuilds, evaluateActionDamage } from '../src/engine/action-damage.js';
import { initialBattleState } from '../src/engine/battle-state.js';

const source = { id: 16011301, name: 'Cakewalk', description:
  'The more the target\u2019s Speed is lowered, the more it powers up the user\u2019s sync move.', childIds: [] as number[] };
const effects = decodeKnownDamagePassive(source);

test('Cakewalk decodes only the complete sourced personal sync rule', () => {
  assert.deepEqual(effects, [{ kind: 'total-stat-rank-scaled-damage-boost', scope: 'sync', subject: 'target',
    direction: 'lowered', stats: ['speed'], multipliers: [0, .17, .33, .5, .67, .84, 1] }]);
  assert.deepEqual(parseMechanicList(JSON.stringify(effects)), effects);
  assert.deepEqual(decodeKnownDamagePassive({ ...source, description: source.description.replaceAll('\u2019', "'") }), effects);
  for (const description of [source.description + ' Raises Attack by one rank.',
    source.description.replace('target', 'user'), source.description.replace('lowered', 'raised'),
    source.description.replace('sync move', 'moves'), source.description.replace('Speed', 'Defense'),
    source.description.replace('Speed is', 'stats are'), source.description.replace('user', 'team')]) {
    assert.equal(decodeKnownDamagePassive({ ...source, description })[0]?.kind, 'unsupported');
  }
  for (const change of [{ id: 123 }, { name: 'Cakewalk 2' }, { childIds: [123] }]) {
    assert.equal(decodeKnownDamagePassive({ ...source, ...change })[0]?.kind, 'unsupported');
  }
});

for (const pairId of ['10014900000', '10004000001']) {
test('Cakewalk grid replay uses target Speed, sync scope and additive power stacking: ' + pairId, async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const original = data.pairs.find(pair => pair.id === pairId)!;
  assert.ok(original, 'relevant Tornadus pair exists');
  assert.ok(original.syncMove);
  const pair: StructuredPair = { ...original, passiveSkillIds: [], teamSkills: [],
    syncMove: { ...original.syncMove, basePower: 100, description: null },
    grid: [{ cellId: 1, abilityId: 'center-fixture', energyCost: 0, orbCost: 0, requiredMoveLevel: 1, x: 0, y: 0, z: 0 },
      { cellId: 2, abilityId: 'cakewalk-fixture', energyCost: 10, orbCost: 0, requiredMoveLevel: 1, x: 1, y: -1, z: 0 }] };
  delete pair.superawakening; delete pair.forms;
  const build: PairBuildSelection = { pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  const partner = (id: string): PairBuildSelection => ({ ...build, pair: { ...pair, id } });
  const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [build, partner('fixture-partner-1'), partner('fixture-partner-2')];
  const actions = actionsForBuilds(builds);
  const sync = actions.find(action => action.kind === 'sync')!;
  const move = actions.find(action => action.kind === 'move' && Number(action.id) === pair.moves.find(m => m.basePower > 0)?.id)!;
  assert.ok(sync); assert.ok(move);
  const state = { ...initialBattleState([pair.id]), syncCountdown: 0, enforceGauge: false };
  const evaluate = (ranks: Partial<import('../src/domain/scenario.js').EnemyState> = {}, action = sync,
    enabled = true, extra: TypedMechanic[] = []) => {
    const ranked = structuredClone(state);
    ranked.pairStates[pair.id]!.attackRank = -6;
    ranked.pairStates[pair.id]!.specialAttackRank = -6;
    ranked.pairStates[pair.id]!.speedRank = -6;
    return evaluateActionDamage(ranked, action, { builds: [{ ...build, selectedGridCellIds: enabled ? [2] : [] }, builds[1], builds[2]],
      mechanics: { gridAbilities: new Map<string, TypedMechanic>([
        ['center-fixture', { kind: 'stat-add', stat: 'hp', value: 0 }],
        ['cakewalk-fixture', { kind: 'passive-reference', passiveSkillId: 16011301 }]]),
        passives: new Map([[16011301, [...effects, ...extra]]]) },
      weaknessTypeId: 5, opponentCount: 1,
      enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, ...ranks } })!;
  };
  const base = evaluate({}, sync, false).damage.movePower;
  assert.equal(base, 100);
  const expectedPowers = [100, 117, 133, 150, 167, 184, 200];
  for (let rank = 0; rank <= 6; rank++) {
    assert.equal(evaluate({ speedRank: -rank }).damage.movePower, expectedPowers[rank]);
    assert.equal(evaluate({ speedRank: -rank }).exact, true);
    assert.equal(evaluate({ speedRank: rank }).damage.movePower, base);
  }
  for (const key of ['attackRank', 'specialAttackRank', 'specialDefenseRank', 'defenseRank', 'accuracyRank', 'evasivenessRank', 'criticalRateRank']) {
    assert.equal(evaluate({ [key]: -6 }).damage.movePower, base, key);
  }
  assert.equal(evaluate({ speedRank: -6 }, sync, false).damage.movePower, base);
  assert.equal(evaluate({ speedRank: -9 }).damage.movePower, base * 2);
  assert.equal(evaluate({ speedRank: Number.NaN }).damage.movePower, base);
  assert.equal(evaluate({ speedRank: -6 }, move).damage.movePower, evaluate({ speedRank: -6 }, move, false).damage.movePower);
  assert.equal(evaluate({ speedRank: -6 }, sync, true, [{ kind: 'damage-boost', scope: 'sync', additive: .3,
    condition: { kind: 'always' } }]).damage.movePower, 230);
});

}
