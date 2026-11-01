import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { mechanicsForBuild } from '../src/engine/pair-mechanics.js';
import { mechanicsByTeam } from '../src/engine/pair-mechanics.js';
import { applyActionWithTeamTriggers, applyTeamEntryMechanics, initialBattleState } from '../src/engine/battle-state.js';
import type { PlannerAction } from '../src/domain/battle-state.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';

const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const mechanics = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));

test('selected Dawn, Lucas and Drayton grid builds execute MP restoration and circle extension exactly once', () => {
  for (const [pairId, passiveId, name, description] of [
    ['10116900000', 16021201, '1st Move: Restore MP 1', 'Restores one MP of the user\u2019s move the first time that move is successful each battle.'],
    ['10162900000', 16021201, '1st Move: Restore MP 1', 'Restores one MP of the user\u2019s move the first time that move is successful each battle.'],
    ['10360000000', 19061003, 'Paldea C (Spec) Extension 3', 'Extends the duration of Paldea Circle (Special) when Paldea Circle (Special) is applied to the allied field of play.'],
  ] as const) {
    const pair = data.pairs.find(p => p.id === pairId)!;
    assert.ok(pair);
    const cells = pair.grid.filter(cell => {
      const m = mechanics.gridAbilities.get(cell.abilityId);
      return (m?.kind === 'passive-reference' || m?.kind === 'additional-move-effect') && m.passiveSkillId === passiveId;
    });
    assert.ok(cells.length > 0, `${pair.displayName}: target grid exists`);
    const passives = new Map(mechanics.passives);
    passives.set(passiveId, decodeKnownDamagePassive({ id: passiveId, name, description, childIds: [] }));
    const lookup = { ...mechanics, passives };
    for (const cell of cells) {
      const build = { pair, moveLevel: 5 as const, selectedGridCellIds: [cell.cellId], gear: { attack: 0, specialAttack: 0 } };
      const expanded = mechanicsForBuild(build, lookup);
      const baseline = mechanicsForBuild({ ...build, selectedGridCellIds: [] }, lookup);
      for (const sibling of baseline) assert.ok(expanded.some(m => JSON.stringify(m) === JSON.stringify(sibling)));
      const targetKind = passiveId === 16021201 ? 'first-move-mp-restore' : 'field-duration-extension';
      const targets = expanded.filter(m => m.kind === targetKind
        && (m.kind !== 'field-duration-extension' || m.field === 'Paldea Circle (Special)'));
      assert.equal(targets.length, 1, `${pair.displayName}: one expansion`);
      const action: PlannerAction = { id: '999', actorPairId: pair.id, label: 'Limited move', kind: 'move', gaugeCost: 0, maximumUses: 3, effects: [] };
      const team = new Map([[pair.id, expanded]]);
      if (passiveId === 16021201) {
        const target = targets[0]!;
        assert.equal(target.kind, 'first-move-mp-restore');
        const grid = mechanics.gridAbilities.get(cell.abilityId)!;
        if (grid.kind === 'additional-move-effect') {
          assert.ok(target.kind === 'first-move-mp-restore' && target.moveId === grid.moveId);
          action.id = String(grid.moveId);
        }
        const first = applyActionWithTeamTriggers(initialBattleState([pair.id]), action, team, []);
        assert.equal(first.pairStates[pair.id]!.remainingUses[action.id], 3);
        const second = applyActionWithTeamTriggers(first, action, team, []);
        assert.equal(second.pairStates[pair.id]!.remainingUses[action.id], 2);
        assert.equal(second.pairStates[pair.id]!.firstMoveMpRestoreUsed?.length, 1);
      } else {
        action.effects = [{ kind: 'apply-field', field: { kind: 'circle', id: 'Paldea Circle (Special)', side: 'allies', baseDurationSeconds: 45, remainingActions: null } }];
        const state = applyActionWithTeamTriggers(initialBattleState([pair.id]), action, team, []);
        assert.equal(state.fields.find(f => f.id === 'Paldea Circle (Special)')?.totalDurationSeconds, 75);
      }
    }
  }
});

test('Lucas team offense entry grid executes both boosts once and preserves other build effects', () => {
  const pair = data.pairs.find(pair => pair.id === '10162900000')!;
  assert.ok(pair);
  const cells = pair.grid.filter(cell => {
    const effect = mechanics.gridAbilities.get(cell.abilityId);
    return effect?.kind === 'passive-reference' && effect.passiveSkillId === 18129802;
  });
  assert.ok(cells.length > 0, 'Lucas has the team offense entry grid reference');
  const passives = new Map(mechanics.passives);
  passives.set(18129802, decodeKnownDamagePassive({ id: 18129802,
    name: 'Entry: Team Attack \u2191 & Sp. Atk \u2191 2', childIds: [],
    description: 'Raises the Attack and Sp. Atk of all allied sync pairs by two stat ranks when the user enters a battle.' }));
  const lookup = { ...mechanics, passives };
  for (const cell of cells) {
    const build = { pair, moveLevel: 5 as const, selectedGridCellIds: [cell.cellId], gear: { attack: 0, specialAttack: 0 } };
    const selected = mechanicsForBuild(build, lookup);
    const baseline = mechanicsForBuild({ ...build, selectedGridCellIds: [] }, lookup);
    for (const sibling of baseline) assert.ok(selected.some(effect => JSON.stringify(effect) === JSON.stringify(sibling)));
    for (const stat of ['attack', 'specialAttack'] as const) {
      const count = (effects: typeof selected) => effects.filter(effect => effect.kind === 'entry-team-stat' && effect.stat === stat && effect.ranks === 2).length;
      assert.equal(count(selected) - count(baseline), 1);
    }
    const members = (effects: typeof selected) => [
      { pairId: pair.id, themes: [], mechanics: effects },
      { pairId: 'ally', themes: [], mechanics: [] },
    ];
    const without = applyTeamEntryMechanics(initialBattleState([pair.id, 'ally']), members(baseline));
    const entered = applyTeamEntryMechanics(initialBattleState([pair.id, 'ally']), members(selected));
    const entryRanks = new Map([pair.id, 'ally'].map(id => [id, {
      attackRank: entered.pairStates[id]!.attackRank,
      specialAttackRank: entered.pairStates[id]!.specialAttackRank,
    }]));
    const repeated = applyTeamEntryMechanics(entered, members(selected));
    for (const id of [pair.id, 'ally']) {
      for (const rank of ['attackRank', 'specialAttackRank'] as const) {
        assert.equal(entered.pairStates[id]![rank], Math.min(6, without.pairStates[id]![rank] + 2));
        assert.equal(repeated.pairStates[id]![rank], entryRanks.get(id)![rank]);
      }
      assert.equal(entered.pairStates[id]!.speedRank, without.pairStates[id]!.speedRank);
      assert.equal(entered.pairStates[id]!.specialMovesUpNext, without.pairStates[id]!.specialMovesUpNext);
    }
  }
});

test('Lucas Team Safe Start selected grid expands and executes once while other entry effects survive', () => {
  const lucas = data.pairs.find(pair => pair.id === '10162900000')!;
  assert.ok(lucas);
  const cells = lucas.grid.filter(cell => {
    const effect = mechanics.gridAbilities.get(cell.abilityId);
    return effect?.kind === 'passive-reference' && effect.passiveSkillId === 17061101;
  });
  assert.ok(cells.length > 0, 'Lucas has a Team Safe Start grid reference');
  const passives = new Map(mechanics.passives);
  passives.set(17061101, decodeKnownDamagePassive({ id: 17061101, name: 'Team Safe Start', childIds: [],
    description: 'Applies the Enduring effect to all allied sync pairs the first time the user enters a battle each battle.' }));
  // A separate entry clause exercises the build pipeline alongside the new effect.
  passives.set(-17061101, [{ kind: 'entry-team-stat', stat: 'speed', ranks: 2 }]);
  const lookup = { ...mechanics, passives };
  const build = { pair: { ...lucas, passiveSkillIds: [...lucas.passiveSkillIds, -17061101] },
    moveLevel: 5 as const, selectedGridCellIds: cells.map(cell => cell.cellId), gear: { attack: 0, specialAttack: 0 } };
  const effects = mechanicsForBuild(build, lookup);
  assert.equal(effects.filter(effect => effect.kind === 'entry-enduring').length, cells.length);
  const without = mechanicsForBuild({ ...build, selectedGridCellIds: [] }, lookup);
  assert.equal(without.some(effect => effect.kind === 'entry-enduring'), false);
  const team = [{ pairId: lucas.id, themes: [], mechanics: effects },
    { pairId: 'ally', themes: [], mechanics: [] }];
  const state = applyTeamEntryMechanics(initialBattleState([lucas.id, 'ally']), team);
  const owner = state.pairStates[lucas.id];
  assert.ok(owner);
  assert.ok(state.pairStates.ally);
  assert.equal(owner.enduring, true);
  assert.equal(state.pairStates.ally.enduring, true);
  assert.equal(state.pairStates.ally.speedRank, 2);
  assert.equal(state.history.filter(item => item === `entry:enduring:${lucas.id}`).length, 1);
  const repeated = applyTeamEntryMechanics(state, team);
  assert.ok(repeated.pairStates.ally);
  assert.equal(repeated.pairStates.ally.speedRank, 2);
  assert.equal(repeated.history.filter(item => item === `entry:enduring:${lucas.id}`).length, 1);
});

test('mechanics import includes every referenced Superawakening passive and child', () => {
  const awakened = data.pairs.filter((pair) => pair.superawakening);
  assert.ok(awakened.length > 0);
  for (const pair of awakened) {
    for (const id of [pair.superawakening!.passiveId, ...pair.superawakening!.passiveSkillIds]) {
      assert.ok(mechanics.passives.has(id), `${pair.displayName}: missing Superawakening passive ${id}`);
    }
  }
});

test('real Florian and Urbain builds expose their sequence-trigger mechanics', () => {
  const build = (name: string) => ({ pair: data.pairs.find((pair) => pair.displayName === name)!, moveLevel: 5 as const,
    selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } });
  const florian = mechanicsForBuild(build('Florian  (Anniversary 2026) & Ogerpon'), mechanics);
  assert.ok(florian.some((effect) => effect.kind === 'ally-attack-next'));
  assert.ok(florian.some((effect) => effect.kind === 'team-sync-follow-up'));
  assert.ok(florian.some((effect) => effect.kind === 'entry-next' && effect.next === 'sync' && effect.ranks === 5));
  assert.ok(florian.some((effect) => effect.kind === 'entry-type-rebuff' && effect.typeId === 5 && effect.ranks === 1));
  const urbain = mechanicsForBuild(build('Urbain & Meganium'), mechanics);
  assert.ok(urbain.some((effect) => effect.kind === 'team-sync-follow-up'));
  assert.ok(urbain.some((effect) => effect.kind === 'circle-applies-damage-reduction'));
});

test('SS Ball Guy Galar Rush counts Anniversary Gloria as the additional Galar pair', () => {
  const names = ['Sygna Suit  Ball Guy & Electrode', 'Gloria  (Anniversary 2025) & Cinderace',
    'Florian  (Anniversary 2026) & Ogerpon'];
  const builds = names.map((name) => ({ pair: data.pairs.find((pair) => pair.displayName === name)!, moveLevel: 5 as const,
    superawakeningLevel: name.startsWith('Sygna Suit  Ball Guy') ? 5 as const : 0 as const,
    selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } })) as unknown as [PairBuildSelection, PairBuildSelection, PairBuildSelection];
  const byPair = mechanicsByTeam(builds, mechanics);
  const state = applyTeamEntryMechanics(initialBattleState(builds.map((build) => build.pair.id)), builds.map((build) => ({
    pairId: build.pair.id, themes: build.pair.teamSkills.map((skill) => skill.theme), mechanics: [...(byPair.get(build.pair.id) ?? [])],
  })));
  assert.equal(state.syncCountdown, 6);
  assert.ok(state.history.includes('entry:countdown:Galar Rush:2'));
  assert.ok(state.history.includes('entry:countdown:Head Start 1:1'));
  assert.equal(state.pairStates[builds[2].pair.id]?.syncMoveUpNext, 5);
  assert.equal(state.pairStates[builds[2].pair.id]?.typeRebuffRanks[5], 1);
  const speedyBall = { ...builds[0], selectedGridCellIds: [1028210040] };
  const speedyByPair = mechanicsByTeam([speedyBall, builds[1], builds[2]], mechanics);
  const speedyState = applyTeamEntryMechanics(initialBattleState(builds.map((build) => build.pair.id)),
    [speedyBall, builds[1], builds[2]].map((build) => ({ pairId: build.pair.id,
      themes: build.pair.teamSkills.map((skill) => skill.theme), mechanics: [...(speedyByPair.get(build.pair.id) ?? [])] })));
  assert.equal(speedyState.pairStates[builds[2].pair.id]?.speedRank, 2);
});

test('Gloria real ML4 automatic grid tile applies Galar Circle on entry', () => {
  const gloria = data.pairs.find((pair) => pair.displayName.includes('Anniversary 2025') && pair.pokemonName === 'Cinderace')!;
  const build = { pair: gloria, moveLevel: 4 as const, superawakeningLevel: 0 as const,
    selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  const decoded = mechanicsForBuild(build, mechanics);
  assert.ok(decoded.some((effect) => effect.kind === 'entry-field' && effect.field.id === 'Galar Circle (Defensive)'));
  const state = applyTeamEntryMechanics(initialBattleState([gloria.id]), [{ pairId: gloria.id,
    themes: gloria.teamSkills.map((skill) => skill.theme), mechanics: decoded }]);
  assert.ok(state.fields.some((field) => field.id === 'Galar Circle (Defensive)' && field.extensionSeconds === 50));
});
