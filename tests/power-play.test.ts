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

const source = { id: 16014201, name: 'Power Play', description:
  'The more the target\u2019s stats are lowered, the more it powers up the user\u2019s sync move.', childIds: [] as number[] };
const effects = decodeKnownDamagePassive(source);

test('Power Play requires the complete verified description and ID', () => {
  assert.equal(effects[0]?.kind, 'total-stat-rank-scaled-damage-boost');
  assert.deepEqual(decodeKnownDamagePassive({ ...source, description: source.description.replaceAll('\u2019', "'") }), effects);
  for (const description of [source.description + ' Raises Attack by one rank.',
    source.description.replace('target', 'user'), source.description.replace('lowered', 'raised'),
    source.description.replace('sync move', 'moves'), source.description.replace('stats', 'Defense')]) {
    assert.equal(decodeKnownDamagePassive({ ...source, description })[0]?.kind, 'unsupported');
  }
  assert.equal(decodeKnownDamagePassive({ ...source, childIds: [123] })[0]?.kind, 'unsupported');
  assert.equal(decodeKnownDamagePassive({ ...source, id: 123 })[0]?.kind, 'unsupported');
});

test('total-rank override validation rejects unexecutable parameters', () => {
  assert.deepEqual(parseMechanicList(JSON.stringify(effects)), effects);
  for (const change of [{ scope: 'max' }, { subject: 'user' }, { direction: 'raised' },
    { stats: ['hp'] }, { stats: [] }, { stats: ['attack', 'attack'] },
    { multipliers: [0] }, { multipliers: [1, 2] }, { multipliers: [0, -1] },
    { multipliers: [0, null] }, { chance: 1 }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([{ ...effects[0], ...change }])), /invalid total stat rank/);
  }
});
test('Power Play replay scales target totals, saturates, excludes moves and stacks additively', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const original = data.pairs.find(pair => pair.id === '10017100000')!;
  assert.ok(original, 'relevant Sygna Suit Leaf pair exists');
  const pair: StructuredPair = { ...original, passiveSkillIds: [16014201], teamSkills: [] };
  delete pair.superawakening; delete pair.forms;
  const build: PairBuildSelection = { pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  const partner = (id: string): PairBuildSelection => ({ ...build,
    pair: { ...pair, id, passiveSkillIds: [] } });
  const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [build, partner('fixture-partner-1'), partner('fixture-partner-2')];
  const actions = actionsForBuilds(builds);
  const sync = actions.find(action => action.kind === 'sync')!;
  const move = actions.find(action => action.kind === 'move' && Number(action.id) === pair.moves.find(m => m.basePower > 0)?.id)!;
  assert.ok(sync); assert.ok(move);
  const state = { ...initialBattleState([pair.id]), syncCountdown: 0, enforceGauge: false };
  const evaluate = (ranks: Partial<import('../src/domain/scenario.js').EnemyState> = {}, action = sync, extra: TypedMechanic[] = []) => {
    const ranked = structuredClone(state);
    ranked.pairStates[pair.id]!.attackRank = -6;
    return evaluateActionDamage(ranked, action, { builds,
      mechanics: { gridAbilities: new Map(), passives: new Map([[16014201, [...effects, ...extra]]]) },
      weaknessTypeId: 5, opponentCount: 1,
      enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, ...ranks } })!;
  };
  const base = evaluate().damage.movePower;
  const bonuses = [0, .07, .13, .2, .27, .33, .4, .47, .53, .6, .67, .73, .8, .87, .93, 1, 1.07, 1.13, 1.2];
  for (let total = 0; total <= 18; total++) {
    const ranks = { attackRank: -Math.min(total, 6), speedRank: -Math.min(Math.max(total - 6, 0), 6),
      accuracyRank: -Math.max(total - 12, 0), specialAttackRank: 6 };
    assert.equal(evaluate(ranks).damage.movePower, Math.floor(base * (1 + bonuses[total]!)));
  }
  for (const key of ['attackRank', 'defenseRank', 'specialAttackRank', 'specialDefenseRank', 'speedRank',
    'accuracyRank', 'evasivenessRank', 'criticalRateRank']) {
    assert.equal(evaluate({ [key]: -1 }).damage.movePower, Math.floor(base * 1.07), key);
    assert.equal(evaluate({ [key]: 1 }).damage.movePower, base, key);
  }
  const capped = { attackRank: -6, specialAttackRank: -6, speedRank: -6, accuracyRank: -6 };
  assert.equal(evaluate(capped).damage.movePower, Math.floor(base * 2.2));
  assert.equal(evaluate({ attackRank: Number.NaN }).damage.movePower, base);
  assert.equal(evaluate(capped, move).damage.movePower, evaluate({}, move).damage.movePower);
  assert.equal(evaluate(capped, sync, [{ kind: 'damage-boost', scope: 'sync', additive: .3,
    condition: { kind: 'always' } }]).damage.movePower, Math.floor(base * 2.5));
});
