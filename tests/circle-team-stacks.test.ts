import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { PlannerAction } from '../src/domain/battle-state.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { mechanicsByTeam } from '../src/engine/pair-mechanics.js';
import { initialBattleState, applyTeamEntryMechanics, applyActionWithTeamTriggers, applyAction } from '../src/engine/battle-state.js';
import { actionsForBuilds } from '../src/engine/action-damage.js';

const ids = ['10360000000', '10116900000', '10162900000']; // Drayton, Dawn, Lucas.

for (const directory of ['data/normalized', 'dist-web']) {
  test(`${directory}: real team Circle and Zone reactions preserve Dawn's extra stacks`, async () => {
    const root = new URL(`../${directory}/`, import.meta.url);
    const pairs = JSON.parse(await readFile(new URL('structured-pairs.json', root), 'utf8')).pairs as StructuredPair[];
    const lookup = await loadMechanicsCatalog(fileURLToPath(new URL('mechanics-catalog.json', root)));
    const builds = ids.map(id => ({ pair: pairs.find(p => p.id === id)!, moveLevel: 5,
      selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } } satisfies PairBuildSelection));
    const byPair = mechanicsByTeam(builds, lookup);
    const initial = { ...initialBattleState(ids), enforceGauge: false };
    const entry = applyTeamEntryMechanics(initial, builds.map(b => ({ pairId: b.pair.id,
      themes: b.pair.teamSkills.map(t => t.theme), mechanics: [...byPair.get(b.pair.id)!] })));
    assert.equal(entry.pairStates[ids[0]!]!.specialAttackRank, 4);
    assert.equal(entry.pairStates[ids[0]!]!.criticalRateRank, 3);
    const stacks = (state: typeof entry) => ids.map(id => state.pairStates[id]!.specialMovesUpNext);
    assert.deepEqual(stacks(entry), [6, 10, 6]);
    assert.equal(entry.history.filter(e => e.startsWith('circle-applied:')).length, 3);
    assert.equal(entry.history.filter(e => e.startsWith('wtz-activated:')).length, 2);
    assert.deepEqual(entry.fields.filter(f => f.kind === 'circle').map(f => f.id).sort(), [
      'Paldea Circle (Special)', 'Sinnoh Circle (Defensive)', 'Sinnoh Circle (Special)',
    ]);
    const repeated = applyTeamEntryMechanics(structuredClone(entry), builds.map(b => ({ pairId: b.pair.id,
      themes: b.pair.teamSkills.map(t => t.theme), mechanics: [...byPair.get(b.pair.id)!] })));
    assert.deepEqual(stacks(repeated), [6, 10, 6], 'entry cannot be replayed to gain stacks');
    assert.equal(repeated.history.filter(e => e.startsWith('circle-applied:')).length, 3);
    const reversed = applyTeamEntryMechanics({ ...initialBattleState(ids), enforceGauge: false }, [...builds].reverse().map(b => ({
      pairId: b.pair.id, themes: b.pair.teamSkills.map(t => t.theme), mechanics: [...byPair.get(b.pair.id)!],
    })));
    assert.deepEqual(stacks(reversed), [6, 10, 6], 'entry reactions do not depend on team order');

    // A later reapplication repeats each Circle reaction once without replaying entry.
    const circle: PlannerAction = { id: 'circle-only', label: 'Paldea Circle application', actorPairId: ids[0]!,
      kind: 'trainer-move', gaugeCost: 0, effects: [{ kind: 'apply-field', field: {
        kind: 'circle', id: 'Paldea Circle (Special)', side: 'allies', remainingActions: null,
      } }] };
    const applied = applyActionWithTeamTriggers(entry, circle, byPair, []);
    assert.deepEqual(stacks(applied), [8, 10, 8]);
    assert.deepEqual(ids.map(id => applied.pairStates[id]!.physicalMovesUpNext), [6, 6, 6]);
    assert.deepEqual(stacks(entry), [6, 10, 6], 'the prior state remains available for Undo');

    // The actual move also grants one team SMUN directly, separately from those passives.
    const actions = actionsForBuilds(builds);
    const analysis = actions.find(a => a.actorPairId === ids[0] && a.label === 'Paldea Analysis')!;
    assert.ok(analysis);
    assert.deepEqual(stacks(applyActionWithTeamTriggers(entry, analysis, byPair, actions)), [9, 10, 9]);
  });
}

test('physical and special Next effects stop at ten and consume only the matching category', () => {
  const initial = initialBattleState(['owner']);
  initial.pairStates.owner!.physicalMovesUpNext = 9;
  initial.pairStates.owner!.specialMovesUpNext = 9;
  const action: PlannerAction = { id: 'boost', label: 'Boost', actorPairId: 'owner', kind: 'trainer-move', gaugeCost: 0,
    effects: ['physical', 'special'].map(next => ({ kind: 'grant-next', next: next as 'physical' | 'special', ranks: 3, target: 'self' })) };
  const boosted = applyAction(initial, action);
  assert.equal(boosted.pairStates.owner!.physicalMovesUpNext, 10);
  assert.equal(boosted.pairStates.owner!.specialMovesUpNext, 10);
  const consumed = applyAction(boosted, { ...action, kind: 'move', damageCategory: 'special', effects: [] });
  assert.equal(consumed.pairStates.owner!.specialMovesUpNext, 0);
  assert.equal(consumed.pairStates.owner!.physicalMovesUpNext, 10);
});
