import assert from 'node:assert/strict';
import test from 'node:test';
import type { AttackScenario } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { evaluateAttack } from '../src/engine/scenario.js';
import { GRASS_3V3_DAMAGE_CHALLENGE_2026_08_29 as stage } from '../src/scenarios/grass-3v3-damage-challenge.js';

test('Grass 3v3 preset preserves the scoring rules without inventing enemy defenses', () => {
  assert.equal(stage.durationSeconds, 180);
  assert.equal(stage.opponentCount, 3);
  assert.equal(stage.weaknessTypeId, 5);
  assert.equal(stage.enemy.stats.defense, 83);
  assert.equal(stage.enemy.stats.specialDefense, 83);
  assert.equal(stage.enemy.enlightenmentRank, 5);
});

test('no-decay all-target move scores three times its per-target damage', () => {
  const focal = { id: 'f', displayName: 'Focal', roleId: 0, typeId: 5, passiveSkillIds: [], teamSkills: [],
    stats: { maxLevel: { hp: 1, attack: 200, defense: 1, specialAttack: 1, specialDefense: 1, speed: 1 } }, grid: [], syncMove: null,
    moves: [{ id: 1, name: 'AoE', category: 'Physical', typeId: 5, target: 'OpponentAll', basePower: 100,
      description: 'The power of this move is not lowered even if there are multiple targets.' }] } as unknown as StructuredPair;
  const blank = (id: string) => ({ id, displayName: id, roleId: 2, teamSkills: [], passiveSkillIds: [], grid: [] }) as unknown as StructuredPair;
  const scenario = { focal: { pair: focal, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } },
    partners: [{ pair: blank('a'), moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } },
      { pair: blank('b'), moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } }], moveId: 1,
    enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} },
    state: { attackRank: 0, specialAttackRank: 0, critical: false, syncBuffRanks: 0, weather: 'none', terrainTypeId: null,
      zoneTypeId: null, superEffective: true, superEffectiveUpNext: false, physicalMovesUpNext: 0, specialMovesUpNext: 0,
      syncMoveUpNext: 0, targetCount: 3, ignoreAoeDecay: false } } as AttackScenario;
  const result = evaluateAttack(scenario, { passives: new Map(), gridAbilities: new Map() });
  assert.equal(result.targetsHit, 3);
  assert.equal(result.scoreRolls.at(-1)!.damage, result.damage.rolls.at(-1)!.damage * 3);
});

test('an unlocked Tech EX Role multiplies sync damage by 1.5', () => {
  const focal = { id: 'f', displayName: 'Strike + Tech', roleId: 1, exRoleId: 3, typeId: 5, passiveSkillIds: [], teamSkills: [], grid: [], moves: [],
    stats: { maxLevel: { hp: 1, attack: 1, defense: 1, specialAttack: 200, specialDefense: 1, speed: 1 } },
    syncMove: { id: 2, name: 'Sync', category: 'Special', typeId: 5, target: 'OpponentSingle', basePower: 100, description: '' } } as unknown as StructuredPair;
  const blank = (id: string) => ({ id, displayName: id, roleId: 2, teamSkills: [], passiveSkillIds: [], grid: [] }) as unknown as StructuredPair;
  const base = { focal: { pair: focal, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 }, isEx: true },
    partners: [{ pair: blank('a'), moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } },
      { pair: blank('b'), moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } }], moveId: 2,
    enemy: { defense: 83, specialDefense: 83, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} },
    state: { attackRank: 0, specialAttackRank: 0, critical: false, syncBuffRanks: 0, weather: 'none', terrainTypeId: null,
      zoneTypeId: null, superEffective: true, superEffectiveUpNext: false, physicalMovesUpNext: 0, specialMovesUpNext: 0,
      syncMoveUpNext: 0, targetCount: 3, ignoreAoeDecay: false } } as AttackScenario;
  const mechanics = { passives: new Map(), gridAbilities: new Map() };
  const normal = evaluateAttack(base, mechanics);
  const tech = evaluateAttack({ ...base, focal: { ...base.focal, exRoleUnlocked: true } }, mechanics);
  assert.equal(tech.damage.movePower, Math.floor(normal.damage.movePower * 1.5));
});
