import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { LUCKY_SKILLS, luckySkillName } from '../src/domain/lucky-skills.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { mechanicsForBuild } from '../src/engine/pair-mechanics.js';
import { applyAction, applyActionWithTeamTriggers, applyTeamEntryMechanics, initialBattleState } from '../src/engine/battle-state.js';

const catalog = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));
const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const pair = { ...data.pairs[0]!, passiveSkillIds: [] };
const build: PairBuildSelection = { pair, level: 200, potential: 20, moveLevel: 5,
  superawakeningLevel: 0, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 }, isEx: false, exRoleUnlocked: false };

test('every selectable lucky skill is named and has executable catalog mechanics', () => {
  for (const skill of LUCKY_SKILLS) {
    assert.equal(luckySkillName(skill.id), skill.name);
    const mechanics = mechanicsForBuild({ ...build, luckySkillId: skill.id }, catalog);
    assert.ok(mechanics.length, skill.name);
    assert.ok(mechanics.every(m => m.kind !== 'unsupported'), skill.name);
  }
});

test('Supreme Entry grants only its owner a consumable effect once per battle', () => {
  const mechanics = mechanicsForBuild({ ...build, luckySkillId: 17043701 }, catalog);
  const team = [{ pairId: pair.id, themes: [], mechanics }];
  const state = applyTeamEntryMechanics(initialBattleState([pair.id, 'ally']), team);
  assert.equal(state.pairStates[pair.id]!.superEffectiveUpNext, true);
  assert.equal(state.pairStates.ally!.superEffectiveUpNext, false);
  const afterTrainer = applyAction(state, { id: 'tm', label: 'Trainer', actorPairId: pair.id, kind: 'trainer-move', gaugeCost: 0, effects: [] });
  assert.equal(afterTrainer.pairStates[pair.id]!.superEffectiveUpNext, true);
  const afterAttack = applyAction(afterTrainer, { id: 'attack', label: 'Attack', actorPairId: pair.id,
    kind: 'move', damageCategory: 'physical', gaugeCost: 0, effects: [] });
  assert.equal(afterAttack.pairStates[pair.id]!.superEffectiveUpNext, false);
  assert.equal(applyTeamEntryMechanics(afterAttack, team).pairStates[pair.id]!.superEffectiveUpNext, false);
});

test('selected Head Start and Adrenaline apply at their distinct triggers', () => {
  for (const [id, entryCountdown, postSyncCountdown] of [[15010101, 8, 9], [15010301, 9, 8]] as const) {
    const mechanics = mechanicsForBuild({ ...build, luckySkillId: id }, catalog);
    const state = applyTeamEntryMechanics(initialBattleState([pair.id]), [{ pairId: pair.id, themes: [], mechanics }]);
    assert.equal(state.syncCountdown, entryCountdown);
    const action = { id: 'sync', label: 'Sync', actorPairId: pair.id, kind: 'sync' as const, gaugeCost: 0, effects: [] };
    const lookup = new Map([[pair.id, mechanics]]);
    const first = applyActionWithTeamTriggers({ ...state, syncCountdown: 0 }, action, lookup, []);
    assert.equal(first.syncCountdown, postSyncCountdown);
    assert.equal(applyActionWithTeamTriggers({ ...first, syncCountdown: 0 }, action, lookup, []).syncCountdown, 9);
  }
});

test('selected Critical Strike ranks retain their critical-only damage boosts', () => {
  for (const [id, additive] of [[13010602, 0.2], [13010603, 0.3]] as const) {
    assert.deepEqual(mechanicsForBuild({ ...build, luckySkillId: id }, catalog).filter(m => m.kind === 'damage-boost'), [
      { kind: 'damage-boost', scope: 'all', additive, condition: { kind: 'critical-hit' } },
    ]);
  }
});
