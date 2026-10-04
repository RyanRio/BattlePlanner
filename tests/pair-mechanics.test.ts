import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { mechanicsForBuild } from '../src/engine/pair-mechanics.js';
import { mechanicsByTeam } from '../src/engine/pair-mechanics.js';
import { applyTeamEntryMechanics, initialBattleState } from '../src/engine/battle-state.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';

const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const mechanics = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));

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
