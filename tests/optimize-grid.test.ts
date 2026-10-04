import assert from 'node:assert/strict';
import test from 'node:test';
import type { AttackScenario } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { optimizeDamageGrid } from '../src/engine/optimize-grid.js';

const focal = {
  id: 'focal', displayName: 'Grid Tester', roleId: 0, typeId: 9, passiveSkillIds: [], teamSkills: [],
  stats: { maxLevel: { hp: 500, attack: 200, defense: 100, specialAttack: 100, specialDefense: 100, speed: 100 } },
  moves: [{ id: 10, name: 'Test Move', category: 'Physical', typeId: 9, basePower: 100 }], syncMove: null,
  grid: [
    { cellId: 1, abilityId: 'root', energyCost: 0, requiredMoveLevel: 1, x: 0, y: 0, z: 0 },
    { cellId: 2, abilityId: 'attack', energyCost: 5, requiredMoveLevel: 1, x: 1, y: 0, z: -1 },
    { cellId: 3, abilityId: 'power', energyCost: 5, requiredMoveLevel: 1, x: 2, y: 0, z: -2 },
    { cellId: 4, abilityId: 'expensive', energyCost: 63, requiredMoveLevel: 1, x: 0, y: 1, z: -1 },
  ],
} as unknown as StructuredPair;
const partner = (id: string) => ({ id, displayName: id, roleId: 2, teamSkills: [], grid: [], passiveSkillIds: [] }) as unknown as StructuredPair;
const scenario = {
  focal: { pair: focal, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } },
  partners: [
    { pair: partner('p1'), moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } },
    { pair: partner('p2'), moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } },
  ],
  moveId: 10,
  enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} },
  state: { attackRank: 0, specialAttackRank: 0, critical: false, syncBuffRanks: 0, weather: 'none', terrainTypeId: null,
    zoneTypeId: null, superEffective: false, superEffectiveUpNext: false, physicalMovesUpNext: 0, specialMovesUpNext: 0,
    syncMoveUpNext: 0, targetCount: 1, ignoreAoeDecay: false },
} as AttackScenario;

test('optimizer includes required path cells and rejects over-budget cells', () => {
  const result = optimizeDamageGrid(scenario, {
    gridAbilities: new Map([
      ['attack', { kind: 'stat-add', stat: 'attack', value: 10 }],
      ['power', { kind: 'move-power-add', moveId: 10, value: 20 }],
      ['expensive', { kind: 'move-power-add', moveId: 10, value: 1000 }],
    ]),
    passives: new Map(),
  });
  assert.deepEqual(result.selection, [2, 3]);
  assert.equal(result.energy, 10);
  assert.equal(result.evaluation.damage.movePower, 120);
});
