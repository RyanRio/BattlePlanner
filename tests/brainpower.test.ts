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

const source = { id: 16014401, name: 'Brainpower', description:
  'The more the user\u2019s Sp. Atk is raised, the more it powers up its sync move.', childIds: [] as number[] };
const effects = decodeKnownDamagePassive(source);

test('Brainpower decodes the entire verified source, not additional clauses or different stats/scopes', () => {
  assert.deepEqual(effects, [{ kind: 'stat-rank-scaled-damage-boost', scope: 'sync', subject: 'user', stat: 'specialAttack',
    direction: 'raised', multipliers: [0, 0.17, 0.33, 0.5, 0.67, 0.84, 1] }]);
  assert.deepEqual(decodeKnownDamagePassive({ ...source, description: source.description.replaceAll('\u2019', "'") }), effects);
  for (const description of [source.description + ' Raises Attack by one rank.',
    source.description.replace('Sp. Atk', 'Speed'), source.description.replace('Sp. Atk', 'Attack'),
    source.description.replace('user', 'target'), source.description.replace('sync move', 'moves'),
    source.description.replace('raised', 'lowered')]) {
    assert.equal(decodeKnownDamagePassive({ ...source, description })[0]?.kind, 'unsupported');
  }
  assert.equal(decodeKnownDamagePassive({ ...source, childIds: [123] })[0]?.kind, 'unsupported');
});

test('rank scaling override validation rejects incomplete or unexecutable parameters', () => {
  assert.deepEqual(parseMechanicList(JSON.stringify(effects)), effects);
  for (const change of [{ scope: 'max' }, { subject: 'target' }, { stat: 'hp' }, { direction: 'any' },
    { multipliers: [0, 1] }, { multipliers: [1, 1, 1, 1, 1, 1, 1] },
    { multipliers: [0, -1, 0, 0, 0, 0, 0] }, { multipliers: [0, null, 0, 0, 0, 0, 0] }, { chance: 1 }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([{ ...effects[0], ...change }])), /invalid stat rank/);
  }
});

test('Brainpower replay uses Sp. Atk ranks, caps at six, excludes moves and stacks additively', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const original = data.pairs.find(pair => pair.id === '10158000000')!;
  assert.ok(original, 'relevant Diantha pair exists');
  const pair: StructuredPair = { ...original, passiveSkillIds: [16014401], teamSkills: [] };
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
  const evaluate = (rank: number, attackRank: number, action = sync, extra: TypedMechanic[] = []) => {
    const ranked = structuredClone(state);
    ranked.pairStates[pair.id]!.attackRank = attackRank;
    ranked.pairStates[pair.id]!.specialAttackRank = rank;
    return evaluateActionDamage(ranked, action, { builds,
      mechanics: { gridAbilities: new Map(), passives: new Map([[16014401, [...effects, ...extra]]]) },
      weaknessTypeId: 5, opponentCount: 1,
      enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} } })!;
  };
  const base = evaluate(0, 0).damage.movePower;
  // Independent expected powers from the reference table, including its literal +5 = 84%.
  const multipliers = [1, 1.17, 1.33, 1.5, 1.67, 1.84, 2];
  for (let rank = 0; rank <= 6; rank++) assert.equal(evaluate(rank, 0).damage.movePower, Math.floor(base * multipliers[rank]!));
  assert.equal(evaluate(5, 0).damage.movePower, Math.floor(base * 1.84), '+5 uses 84%, not 83%');
  assert.equal(evaluate(-6, 6).damage.movePower, base);
  assert.equal(evaluate(9, 0).damage.movePower, base * 2);
  assert.equal(evaluate(0, 6).damage.movePower, base);
  assert.equal(evaluate(6, 0, move).damage.movePower, evaluate(0, 0, move).damage.movePower);
  assert.equal(evaluate(6, 0, sync, [{ kind: 'damage-boost', scope: 'sync', additive: 0.3,
    condition: { kind: 'always' } }]).damage.movePower, Math.floor(base * 2.3));
});
