import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import type { AttackScenario, PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { circleMultiplier } from '../src/engine/action-damage.js';
import { activeGridCells, validateGridSelection } from '../src/engine/grid.js';
import { optimizeDamageGrid, optimizeGridForScore } from '../src/engine/optimize-grid.js';
import { resolvePassiveMechanics } from '../src/engine/resolve-passives.js';
import { evaluateAttack, type MechanicsLookup } from '../src/engine/scenario.js';
import { namedTerrainTypeId } from '../src/engine/terrain.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';

const read = async (name: string) => JSON.parse(await readFile(new URL(`../data/normalized/${name}`, import.meta.url), 'utf8'));
const { pairs } = await read('structured-pairs.json') as { pairs: StructuredPair[] };
const catalog = await read('mechanics-catalog.json') as { passives: Array<{ id: number; childIds: number[]; mechanics: TypedMechanic[]; name: string; description: string }>;
  gridAbilities: Array<{ abilityId: string; mechanic: TypedMechanic }> };
const mechanics: MechanicsLookup = { passives: resolvePassiveMechanics(catalog.passives),
  gridAbilities: new Map(catalog.gridAbilities.map((ability) => [ability.abilityId, ability.mechanic])) };
const byTracker = (id: string) => pairs.find((pair) => pair.trackerPairId === id)!;
const kieran = byTracker('234|1019|2'), ballGuy = byTracker('165|0101'), red = byTracker('084|0025|2'), sabi = byTracker('247|0464');
const build = (pair: StructuredPair, selectedGridCellIds: number[] = []): PairBuildSelection => ({ pair, level: 200, potential: 20, moveLevel: 5,
  selectedGridCellIds, gear: { attack: 0, specialAttack: 0 }, isEx: true, exRoleUnlocked: true });
const scenario = (pair: StructuredPair, state: Partial<AttackScenario['state']> = {}): AttackScenario => ({
  focal: build(pair), partners: [build(ballGuy), build(red)], moveId: pair.syncMove!.id,
  enemy: { defense: 83, specialDefense: 83, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} },
  state: { attackRank: 6, specialAttackRank: 6, critical: true, syncBuffRanks: 0, weather: 'none', terrainTypeId: 5, zoneTypeId: null, superEffective: true,
    superEffectiveUpNext: false, physicalMovesUpNext: 0, specialMovesUpNext: 0, syncMoveUpNext: 0, targetCount: 1, ignoreAoeDecay: false, ...state },
});
const damage = (s: AttackScenario, selectedGridCellIds: number[]) =>
  evaluateAttack({ ...s, focal: { ...s.focal, selectedGridCellIds } }, mechanics).scoreRolls.at(-1)!.damage;

test('active circles of different regions and kinds multiply; the wrong category and duplicates do not count', () => {
  const team = [sabi, red, byTracker('201|0984')];
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
  near(circleMultiplier(['Sinnoh Circle (Physical)'], 'physical', team), 1.2);
  near(circleMultiplier(['Sinnoh Circle (Physical)', 'Kanto Circle (Physical)', 'Kanto Circle (Special)', 'Kanto Circle (Defensive)'], 'physical', team), 1.2 * 1.2 * 1.1);
  near(circleMultiplier(['Kanto Circle (Physical)', 'Kanto Circle (Physical)'], 'physical', team), 1.2);
  near(circleMultiplier(['Kanto Circle (Physical)'], 'physical', [red, red, red]), 1.4);
  near(circleMultiplier([], 'special', team), 1);
});

test('Big Attack Snack adds 200% to the sync move only while Sitrus Berry has MP', () => {
  const source = catalog.passives.find((passive) => passive.id === 99053401)!;
  assert.deepEqual(decodeKnownDamagePassive(source), [{ kind: 'sync-mp-power', moveName: 'Sitrus Berry', amount: 1, additive: 2 }]);
  assert.equal(decodeKnownDamagePassive({ ...source, description: source.description.replace('30%', '40%') })[0]!.kind, 'unsupported');
  const power = (uses: number) => evaluateAttack(scenario(kieran, { moveUsesByName: { 'Sitrus Berry': uses } }), mechanics)
    .damage.trace.find((step) => step.label === 'Additive power boosts')?.operation ?? '';
  assert.match(power(1), /Sync MP \(Sitrus Berry\) \+200%/);
  assert.doesNotMatch(power(0), /Sitrus/);
});

test("Arc Suit Kieran's sync has no unsupported passive, on any grid", () => {
  const all = kieran.grid.flatMap((cell) => { const ability = mechanics.gridAbilities.get(cell.abilityId)!; return ability.kind === 'passive-reference' ? [ability.passiveSkillId] : []; });
  for (const id of [...kieran.passiveSkillIds, ...all])
    assert.ok(mechanics.passives.get(id)!.every((mechanic) => mechanic.kind !== 'unsupported'), catalog.passives.find((passive) => passive.id === id)!.name);
});

test('the score optimizer returns legal grids and finds strong cells behind cells that do nothing', () => {
  for (const pair of [kieran, sabi]) {
    const s = scenario(pair, { moveUsesByName: { 'Sitrus Berry': 3 } });
    const best = optimizeGridForScore(pair, 5, (selection) => damage(s, selection));
    const check = validateGridSelection(pair, best.selection, 5);
    assert.deepEqual(check.errors, []);
    assert.equal(best.energy, check.energy);
    assert.equal(best.score, damage(s, best.selection));
    assert.ok(best.score >= optimizeDamageGrid(s, mechanics, { beamWidth: 40, maxSelections: 2500 }).evaluation.scoreRolls.at(-1)!.damage);
  }
  const names = (selection: number[]) => selection.map((id) => mechanics.gridAbilities.get(kieran.grid.find((cell) => cell.cellId === id)!.abilityId)!)
    .flatMap((ability) => ability.kind === 'passive-reference' ? [catalog.passives.find((passive) => passive.id === ability.passiveSkillId)!.name] : []);
  const s = scenario(kieran);
  assert.ok(names(optimizeGridForScore(kieran, 5, (selection) => damage(s, selection)).selection).includes('Brainpower'));
  assert.deepEqual(optimizeGridForScore(kieran, 5, () => 1).selection, []);
});

test('a free cell behind paid ones is reached on a legal path', () => {
  const red = pairs.find((entry) => entry.id === '10365000000')!;
  // Glorious Thunder's +500 power: free, but on the far right of the grid.
  const cell = red.grid.find((entry) => entry.energyCost === 0 && entry.requiredMoveLevel === 4)!.cellId;
  const best = optimizeGridForScore(red, 5, (selection) => (activeGridCells(red, selection, 5).some((entry) => entry.cellId === cell) ? 2 : 1));
  assert.equal(best.score, 2);
  assert.ok(best.energy > 0 && !best.selection.includes(cell));
  assert.deepEqual(validateGridSelection(red, best.selection, 5).errors, []);
});

test('a terrain skill written as a spec counts on its terrain only', () => {
  // "Grassy Terrain: P-Moves & S-Moves ↑ 3" is grid cell 1035790018.
  const sync = scenario(kieran);
  const boosts = (state: Partial<AttackScenario['state']>) => {
    const s = { ...sync, state: { ...sync.state, ...state } };
    const cells = optimizeGridForScore(kieran, 5, (selection) => (selection.includes(1035790018) ? 2 : 1)).selection;
    return evaluateAttack({ ...s, focal: { ...s.focal, selectedGridCellIds: cells } }, mechanics).damage.trace.find((t) => t.label === 'Additive power boosts')!.operation;
  };
  assert.match(boosts({ terrainTypeId: 5 }), /Spec fbac60ad1a5fe170 \+30%/);
  assert.doesNotMatch(boosts({ terrainTypeId: 4 }), /Spec fbac60ad1a5fe170/);
  assert.doesNotMatch(boosts({ terrainTypeId: null }), /Spec fbac60ad1a5fe170/);
});
test('every terrain a passive names is one the engine knows', () => {
  const named = new Set<string>();
  const visit = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    const v = value as Record<string, unknown>;
    if (v.kind === 'terrain' && typeof v.terrain === 'string') named.add(v.terrain);
    Object.values(v).forEach(visit);
  };
  catalog.passives.forEach((passive) => visit(passive.mechanics));
  named.delete('any');
  assert.ok(named.size >= 3);
  for (const name of named) assert.notEqual(namedTerrainTypeId(name), undefined, name);
});
