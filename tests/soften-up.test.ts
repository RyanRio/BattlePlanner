import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import { actionsForBuilds, evaluateActionDamage, type ActionDamageContext } from '../src/engine/action-damage.js';
import { initialBattleState } from '../src/engine/battle-state.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';

const passive = { id: 18050901, name: 'Soften Up 1', childIds: [],
  description: 'Critical hits land more easily when the user attacks with a sync move.' };
const decoded = decodeKnownDamagePassive(passive);
const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
// Only relevant family pairs; isolate other passives and grid bonuses.
function build(id: string): PairBuildSelection {
  const source = data.pairs.find(p => p.id === id);
  assert.ok(source, `Missing relevant family pair ${id}`);
  const pair = structuredClone(source);
  pair.passiveSkillIds = [];
  pair.grid = [
    { cellId: 0, abilityId: 'center', energyCost: 0, orbCost: 0, requiredMoveLevel: 1, x: 0, y: 0, z: 0 },
    { cellId: 1, abilityId: 'soften', energyCost: 1, orbCost: 0, requiredMoveLevel: 1, x: 1, y: 0, z: -1 },
  ];
  return { pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
}
const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [
  build('10360000000'), build('10367000000'), build('10263000000'),
];
const actions = actionsForBuilds(builds);
const sync = actions.find(a => a.actorPairId === builds[0].pair.id && a.kind === 'sync')!;
const move = actions.find(a => a.actorPairId === builds[0].pair.id && a.kind !== 'sync' && a.damageCategory)!;
function context(localBuilds = structuredClone(builds), effects = decoded): ActionDamageContext {
  return { builds: localBuilds, weaknessTypeId: -1, opponentCount: 1,
    enemy: { defense: 83, specialDefense: 83, defenseRank: 6, specialDefenseRank: 6, typeRebuffRanks: {} },
    mechanics: { passives: new Map([[18050901, effects]]),
      gridAbilities: new Map<string, TypedMechanic>([
        ['center', { kind: 'stat-add', stat: 'hp', value: 0 }],
        ['soften', { kind: 'passive-reference', passiveSkillId: 18050901 }],
      ]) } };
}
const state = initialBattleState(builds.map(b => b.pair.id));

test('Soften Up exact decoding rejects unknown ranks, children and extra clauses', () => {
  assert.deepEqual(decoded, [{ kind: 'guaranteed-critical', scope: 'sync' }]);
  for (const candidate of [
    { ...passive, name: 'Soften Up 2', id: 18050902 },
    { ...passive, childIds: [1] },
    { ...passive, description: passive.description + ' Powers up moves by 20%.' },
    { ...passive, description: passive.description.replace('sync move', 'move') },
  ]) assert.equal(decodeKnownDamagePassive(candidate)[0]!.kind, 'unsupported');
});

test('base and selected grid guarantees affect sync only; inactive grid and ally do not', () => {
  for (const activation of ['base', 'grid', 'inactive', 'ally']) {
    const ctx = context();
    if (activation === 'base') ctx.builds[0].pair.passiveSkillIds = [18050901];
    if (activation === 'grid') ctx.builds[0].selectedGridCellIds = [1];
    if (activation === 'ally') ctx.builds[1].pair.passiveSkillIds = [18050901];
    const syncDamage = evaluateActionDamage(state, sync, ctx)!.damage;
    if (activation === 'base' || activation === 'grid') assert.equal(syncDamage.defense, 83);
    else assert.ok(syncDamage.defense > 83);
    assert.ok(evaluateActionDamage(state, { ...move, guaranteedCritical: false }, ctx)!.damage.defense > 83);
  }
});

test('+3 crit alone does not guarantee sync; explicit critical outcome still applies', () => {
  const ranked = structuredClone(state);
  ranked.pairStates[builds[0].pair.id]!.criticalRateRank = 3;
  const ctx = context();
  assert.ok(evaluateActionDamage(ranked, sync, ctx)!.damage.defense > 83);
  assert.equal(evaluateActionDamage(ranked, move, ctx)!.damage.defense, 83);
  assert.equal(evaluateActionDamage(ranked, { ...sync, guaranteedCritical: true }, ctx)!.damage.defense, 83);
});

test('move-bound grid effect preserves binding and existing move-and-sync guarantee', () => {
  const ctx = context();
  ctx.builds[0].selectedGridCellIds = [1];
  const map = new Map(ctx.mechanics.gridAbilities);
  map.set('soften', { kind: 'additional-move-effect', moveId: Number(move.id), passiveSkillId: 18050901 });
  ctx.mechanics = { ...ctx.mechanics, gridAbilities: map };
  assert.ok(evaluateActionDamage(state, sync, ctx)!.damage.defense > 83);
  map.set('soften', { kind: 'additional-move-effect', moveId: Number(sync.id), passiveSkillId: 18050901 });
  assert.equal(evaluateActionDamage(state, sync, ctx)!.damage.defense, 83);
  const both = context(undefined, [{ kind: 'guaranteed-critical', scope: 'move-and-sync' }]);
  both.builds[0].pair.passiveSkillIds = [18050901];
  for (const action of [move, sync]) assert.equal(evaluateActionDamage(state, action, both)!.damage.defense, 83);
});

test('critical-hit power boosts see the guarantee independent of order and duplicates', () => {
  const boost: TypedMechanic = { kind: 'damage-boost', scope: 'all', additive: 0.2, condition: { kind: 'critical-hit' } };
  const plain = context(); plain.builds[0].pair.passiveSkillIds = [18050901];
  const base = evaluateActionDamage(state, sync, plain)!.damage.movePower;
  for (const effects of [[boost, ...decoded], [...decoded, boost], [...decoded, ...decoded, boost]]) {
    const ctx = context(undefined, effects); ctx.builds[0].pair.passiveSkillIds = [18050901];
    assert.equal(evaluateActionDamage(state, sync, ctx)!.damage.movePower, Math.floor(base * 1.2));
  }
});

test('guaranteed-critical validation accepts defined scopes only', () => {
  for (const scope of ['sync', 'move-and-sync']) assert.equal(parseMechanicList(JSON.stringify([{ kind: 'guaranteed-critical', scope }]))[0]!.kind, 'guaranteed-critical');
  for (const fields of [{}, { scope: 'move' }, { scope: 'sync', chance: 0.5 }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([{ kind: 'guaranteed-critical', ...fields }])), /invalid guaranteed critical/);
  }
});
