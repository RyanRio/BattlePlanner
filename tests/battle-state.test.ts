import assert from 'node:assert/strict';
import test from 'node:test';
import { advanceBattleTime, applyAction, applyActionWithTeamTriggers, applyActionWithTriggers, applyTeamEntryMechanics, initialBattleState } from '../src/engine/battle-state.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import type { PlannerAction } from '../src/domain/battle-state.js';

test('max-move field activates after owner use, replaces zones and extends its own by 30 seconds', () => {
  const mechanic = { kind: 'max-move-field', field: { kind: 'zone', id: 'Dark Zone' } } as const;
  const mechanics = new Map<string, readonly TypedMechanic[]>([['a', [mechanic, mechanic]], ['b', [mechanic]]]);
  const action: PlannerAction = { id: 'max', label: 'Max move', actorPairId: 'a', kind: 'max', gaugeCost: 0,
    effects: [{ kind: 'apply-field', field: { kind: 'zone', id: 'Fairy Zone', side: 'allies', remainingActions: null } }] };
  const initial = initialBattleState(['a', 'b', 'c']);
  const state = applyActionWithTeamTriggers(initial, action, mechanics, []);
  assert.equal(initial.fields.length, 0);
  assert.equal(state.fields.length, 1);
  assert.equal(state.fields[0]?.id, 'Dark Zone');
  assert.equal(state.fields[0]?.remainingDurationSeconds, 50);
  assert.equal(state.fields[0]?.applications, 1);
  assert.equal(state.history.filter(item => item.startsWith('max-move:field:')).length, 1);
  // Once per battle; the second use here only checks what the field does.
  assert.throws(() => applyActionWithTeamTriggers(state, action, mechanics, []), /no uses remaining/);
  const later = advanceBattleTime(state, 10);
  delete later.pairStates.a!.maxMoveUsed;
  const refreshed = applyActionWithTeamTriggers(later, { ...action, effects: [], successful: false }, mechanics, []);
  assert.equal(refreshed.fields.length, 1);
  assert.equal(refreshed.fields[0]?.remainingDurationSeconds, 70);
  assert.equal(refreshed.fields[0]?.applications, 2);
  assert.equal(refreshed.history.filter(item => item.startsWith('max-move:field:')).length, 2);
  for (const kind of ['move', 'trainer-move', 'sync'] as const) {
    const ready = { ...initial, syncCountdown: 0 };
    assert.equal(applyActionWithTeamTriggers(ready, { ...action, kind, effects: [] }, mechanics, []).fields.length, 0);
  }
  assert.equal(applyActionWithTeamTriggers(initial, { ...action, actorPairId: 'c', effects: [] }, mechanics, []).fields.length, 0);
  assert.equal(applyActionWithTeamTriggers(initial, { ...action, effects: [] }, new Map(), []).fields.length, 0);
  const ex = { ...initial, fields: [{ kind: 'zone' as const, id: 'Dark Zone', side: 'allies' as const,
    remainingActions: null, variant: 'ex' as const, remainingDurationSeconds: 50, totalDurationSeconds: 50 }] };
  const extendedEx = applyActionWithTeamTriggers(ex, { ...action, effects: [] }, mechanics, []);
  assert.equal(extendedEx.fields.length, 1);
  assert.equal(extendedEx.fields[0]?.remainingDurationSeconds, 80);
  assert.equal(extendedEx.fields[0]?.applications, 2);
});

test('max-move field reuses duration extensions and validates its field parameters', () => {
  const mechanic = { kind: 'max-move-field', field: { kind: 'zone', id: 'Dark Zone' } } as const;
  const mechanics = new Map<string, readonly TypedMechanic[]>([
    ['a', [mechanic]], ['b', [{ kind: 'field-duration-extension', field: 'Dark Zone', seconds: 10 }]],
    ['c', [{ kind: 'field-duration-extension', field: 'Dark Zone', seconds: 20 }]],
  ]);
  const action: PlannerAction = { id: 'max', label: 'Max move', actorPairId: 'a', kind: 'max', gaugeCost: 0, effects: [] };
  const initial = initialBattleState(['a', 'b', 'c']);
  const state = applyActionWithTeamTriggers(initial, action, mechanics, []);
  assert.equal(state.fields[0]?.extensionSeconds, 30);
  assert.equal(state.fields[0]?.totalDurationSeconds, 80);
  assert.equal(advanceBattleTime(state, 80).fields.length, 0);
  const invalid = { ...mechanic, field: { kind: 'zone', id: 'Fairy Zone' } } as unknown as TypedMechanic;
  assert.throws(() => applyActionWithTeamTriggers(initial, action, new Map([['a', [invalid]]]), []), /Invalid max-move field/);
});

test('countdown acceleration reaches sync earlier and sync grants a buff', () => {
  let state = initialBattleState();
  state = applyAction(state, { id: 'quick', label: 'Quick move', actorPairId: 'a', kind: 'move', gaugeCost: 0,
    effects: [{ kind: 'reduce-sync-countdown', ranks: 2 }] });
  assert.equal(state.syncCountdown, 6);
  for (let index = 0; index < 6; index++) state = applyAction(state, {
    id: `move-${index}`, label: 'Move', actorPairId: 'a', kind: 'move', gaugeCost: 0, effects: [],
  });
  state = applyAction(state, { id: 'sync', label: 'Sync Move', actorPairId: 'a', kind: 'sync', gaugeCost: 0, effects: [] });
  assert.equal(state.syncCountdown, 9);
  assert.equal(state.syncBuffRanks, 1);
});

test('target variants share trainer move MP', () => {
  const move = (targetPairId: string) => ({ id: `tm@${targetPairId}`, label: 'Buff ally', actorPairId: 'support',
    targetPairId, kind: 'trainer-move' as const, gaugeCost: 0, maximumUses: 1, effects: [] });
  const state = applyAction(initialBattleState(['support', 'a', 'b']), move('a'));
  assert.throws(() => applyAction(state, move('b')), /no uses remaining/);
});

test('setting a WTZ that is already up extends it by 30 seconds, normal and EX, and an EX one replaces a normal one', () => {
  const normal = { id: 'grass', label: 'Grassy Terrain', actorPairId: 'a', kind: 'trainer-move' as const, gaugeCost: 0,
    effects: [{ kind: 'apply-field' as const, field: { kind: 'terrain' as const, id: 'Grassy Terrain', side: 'allies' as const,
      remainingActions: null, variant: 'normal' as const, baseDurationSeconds: 50 } }] };
  const ex = { ...normal, id: 'ex-grass', effects: [{ kind: 'apply-field' as const, field: { ...normal.effects[0]!.field, variant: 'ex' as const } }] };
  let state = applyAction(initialBattleState(['a']), normal);
  assert.equal(state.fields[0]?.remainingDurationSeconds, 50);
  state = applyAction(state, normal);
  assert.equal(state.fields[0]?.remainingDurationSeconds, 80);
  assert.equal(state.fields[0]?.totalDurationSeconds, 80);
  assert.equal(state.fields[0]?.applications, 2);
  state = applyAction(state, ex);
  assert.equal(state.fields[0]?.variant, 'ex');
  assert.equal(state.fields[0]?.remainingDurationSeconds, 50);
  state = applyAction(state, normal);
  assert.equal(state.fields[0]?.variant, 'ex');
  assert.equal(state.fields[0]?.remainingDurationSeconds, 80);
  assert.equal(state.fields[0]?.applications, 2);
  assert.equal(state.fields[0]?.actionsSinceApplication, 0);
});

test('real elapsed time decrements and expires WTZ fields', () => {
  const state = { ...initialBattleState(['a']), fields: [{ kind: 'terrain' as const, id: 'Grassy Terrain', side: 'allies' as const,
    remainingActions: null, variant: 'ex' as const, remainingDurationSeconds: 50, totalDurationSeconds: 50 }] };
  const afterTwenty = advanceBattleTime(state, 20);
  assert.equal(afterTwenty.elapsedSeconds, 20);
  assert.equal(afterTwenty.fields[0]?.remainingDurationSeconds, 30);
  const expired = advanceBattleTime(afterTwenty, 30);
  assert.equal(expired.elapsedSeconds, 50);
  assert.equal(expired.fields.length, 0);
  assert.throws(() => advanceBattleTime(state, -1), /Invalid elapsed time/);
});

test('Normal Zone debut applies at entry and replaces the zone; a second one extends it', () => {
  const entry = { kind: 'entry-field', field: { kind: 'zone', id: 'Normal Zone' }, extensionSeconds: 0 } as const;
  const initial = initialBattleState(['a', 'b']);
  assert.equal(initial.fields.length, 0);
  initial.fields.push({ kind: 'zone', id: 'Fairy Zone', side: 'allies', remainingActions: null });
  const state = applyTeamEntryMechanics(initial, [
    { pairId: 'a', themes: [], mechanics: [entry] },
    { pairId: 'b', themes: [], mechanics: [entry] },
  ]);
  assert.deepEqual(state.fields, [{
    kind: 'zone', id: 'Normal Zone', side: 'allies', remainingActions: null, extensionSeconds: 0,
    variant: 'normal', baseDurationSeconds: 50, totalDurationSeconds: 80, remainingDurationSeconds: 80,
    appliedAtActionIndex: 0, appliedAtElapsedSeconds: 0, lastAppliedActionIndex: 0,
    applications: 2, actionsSinceApplication: 0,
  }]);
  const after = applyActionWithTriggers(state, {
    id: 'wait', label: 'Wait', actorPairId: 'a', kind: 'trainer-move', gaugeCost: 0, effects: [],
  }, [entry]);
  assert.equal(after.history.filter(item => item === 'entry:field:Normal Zone').length, 2);
});

test('entry countdown scales by team theme and same-name skills do not stack', () => {
  const rush = { kind: 'team-scaled-countdown-reduction', trigger: 'entry', theme: 'Paldea', base: 1,
    perAdditionalPair: 1, maximum: 3, stackingKey: 'Paldea Rush' } as const;
  const state = applyTeamEntryMechanics(initialBattleState(), [
    { pairId: 'a', themes: ['Paldea'], mechanics: [rush] },
    { pairId: 'b', themes: ['Paldea'], mechanics: [rush] },
    { pairId: 'c', themes: ['Paldea'], mechanics: [] },
  ]);
  assert.equal(state.syncCountdown, 6);
  assert.ok(state.history.includes('entry:countdown:Paldea Rush:3'));
});

test('setting a circle triggers the actor passive in the same action', () => {
  const state = applyActionWithTriggers(initialBattleState(['drayton']), {
    id: 'analysis', label: 'Paldea Analysis', actorPairId: 'drayton', kind: 'trainer-move', gaugeCost: 0,
    effects: [{ kind: 'grant-next', next: 'special', ranks: 1, target: 'all-allies' },
      { kind: 'apply-field', field: { kind: 'circle', id: 'Paldea Circle (Special)', side: 'allies', remainingActions: null } }],
  }, [{ kind: 'field-triggered-next', field: 'Paldea Circle (Special)', next: 'special', ranks: 1, target: 'all-allies' }]);
  assert.equal(state.pairStates.drayton?.specialMovesUpNext, 2);
});

test('an active entry-field grid passive applies its circle before the first action', () => {
  const state = applyTeamEntryMechanics(initialBattleState(['gloria']), [{ pairId: 'gloria', themes: ['Galar'], mechanics: [{
    kind: 'entry-field', field: { kind: 'circle', id: 'Galar Circle (Defensive)' }, extensionSeconds: 50,
  }] }]);
  assert.deepEqual(state.fields, [{ kind: 'circle', id: 'Galar Circle (Defensive)', side: 'allies', remainingActions: null,
    extensionSeconds: 50, baseDurationSeconds: 50, totalDurationSeconds: 100, remainingDurationSeconds: 100, appliedAtActionIndex: 0, appliedAtElapsedSeconds: 0 }]);
  assert.ok(state.history.includes('entry:field:Galar Circle (Defensive)'));
});

test('Adrenaline reduces the post-sync countdown only on the owner first sync', () => {
  const sync = { id: 'sync', label: 'Sync', actorPairId: 'ball', kind: 'sync' as const, gaugeCost: 0, effects: [] };
  const mechanics = new Map([['ball', [{ kind: 'countdown-reduction', trigger: 'first-sync', ranks: 1,
    sourceName: 'Adrenaline 1' } as const]]]);
  let state = applyActionWithTeamTriggers({ ...initialBattleState(['ball']), syncCountdown: 0 }, sync, mechanics, [sync]);
  assert.equal(state.syncCountdown, 8);
  state = applyActionWithTeamTriggers({ ...state, syncCountdown: 0 }, sync, mechanics, [sync]);
  assert.equal(state.syncCountdown, 9);
});

test('Pep Rally raises team Speed after each owner move', () => {
  const action = { id: 'move', label: 'Move', actorPairId: 'ball', kind: 'trainer-move' as const, gaugeCost: 0, effects: [] };
  const mechanics = new Map([['ball', [{ kind: 'move-success-team-stat', stat: 'speed', ranks: 2 } as const]]]);
  const state = applyActionWithTeamTriggers(initialBattleState(['ball', 'florian', 'gloria']), action, mechanics, [action]);
  assert.deepEqual(Object.values(state.pairStates).map((pair) => pair.speedRank), [2, 2, 2]);
});

test('a trainer move can combine SEUN, SMUN, and a circle', () => {
  const state = applyAction(initialBattleState(['drayton']), {
    id: 'tm', label: 'Trainer Move', actorPairId: 'drayton', kind: 'trainer-move', gaugeCost: 0,
    effects: [
      { kind: 'grant-super-effective-up-next', target: 'self' },
      { kind: 'grant-next', next: 'sync', ranks: 2, target: 'self' },
      { kind: 'apply-field', field: { kind: 'circle', id: 'unova-circle', side: 'allies', remainingActions: 5 } },
    ],
  });
  assert.equal(state.pairStates.drayton?.superEffectiveUpNext, true);
  assert.equal(state.pairStates.drayton?.syncMoveUpNext, 2);
  assert.equal(state.fields[0]?.id, 'unova-circle');
});

test('a damaging move consumes only the acting pair next effects', () => {
  let state = initialBattleState(['florian', 'support']);
  state = applyAction(state, { id: 'boost', label: 'Boost', actorPairId: 'support', kind: 'trainer-move', gaugeCost: 0,
    effects: [{ kind: 'grant-next', next: 'physical', ranks: 2, target: 'all-allies' },
      { kind: 'grant-super-effective-up-next', target: { pairId: 'florian' } }] });
  state = applyAction(state, { id: 'attack', label: 'Attack', actorPairId: 'florian', kind: 'move', damageCategory: 'physical',
    gaugeCost: 0, effects: [] });
  assert.equal(state.pairStates.florian?.physicalMovesUpNext, 0);
  assert.equal(state.pairStates.florian?.superEffectiveUpNext, false);
  assert.equal(state.pairStates.support?.physicalMovesUpNext, 2);
});

test('limited-use moves cannot be replayed after their MP is exhausted', () => {
  let state = initialBattleState(['a']);
  const action = { id: 'tm', label: 'TM', actorPairId: 'a', kind: 'trainer-move' as const, gaugeCost: 0, maximumUses: 1, effects: [] };
  state = applyAction(state, action);
  assert.throws(() => applyAction(state, action), /no uses remaining/);
});

test('Florian reacts to ally attacks and restores his buddy move after a team sync', () => {
  const actions = [
    { id: 'lush', label: 'Lush Ivy Cudgel', actorPairId: 'florian', kind: 'move' as const, damageCategory: 'physical' as const, gaugeCost: 0, maximumUses: 1, effects: [] },
    { id: 'terrain', label: 'Grassy Terrain', actorPairId: 'florian', kind: 'trainer-move' as const, gaugeCost: 0, maximumUses: 2, effects: [] },
    { id: 'ally-hit', label: 'Ally Hit', actorPairId: 'ally', kind: 'move' as const, damageCategory: 'physical' as const, gaugeCost: 0, effects: [] },
    { id: 'sync', label: 'Sync', actorPairId: 'ally', kind: 'sync' as const, gaugeCost: 0, effects: [] },
  ];
  const mechanics = new Map([['florian', [
    { kind: 'ally-attack-next', physical: 1, special: 0, sync: 2 } as const,
    { kind: 'team-sync-follow-up', restoreMoveName: 'Lush Ivy Cudgel', consumeMoveName: 'Grassy Terrain', countdown: 3,
      field: { kind: 'terrain' as const, id: 'Grassy Terrain' }, selfPhysicalNext: 0, selfSpecialNext: 0, selfSyncNext: 0,
      teamPhysicalNext: 0, teamSpecialNext: 0, teamSyncNext: 0 } as const,
  ]]] as const);
  let state = initialBattleState(['florian', 'ally']);
  state = applyActionWithTeamTriggers(state, actions[0]!, mechanics, actions);
  state = applyActionWithTeamTriggers(state, actions[2]!, mechanics, actions);
  assert.equal(state.pairStates.florian?.physicalMovesUpNext, 1);
  assert.equal(state.pairStates.florian?.syncMoveUpNext, 2);
  state = { ...state, syncCountdown: 0 };
  state = applyActionWithTeamTriggers(state, actions[3]!, mechanics, actions);
  assert.equal(state.pairStates.florian?.remainingUses.lush, 1);
  assert.equal(state.pairStates.florian?.remainingUses.terrain, 1);
  assert.equal(state.syncCountdown, 6);
  assert.ok(state.fields.some((field) => field.id === 'Grassy Terrain'));
});

test('Urbain consumes Kalos Analysis MP after a team sync and grants self plus team SMUN', () => {
  const actions = [
    { id: 'analysis', label: 'Kalos Analysis', actorPairId: 'urbain', kind: 'trainer-move' as const, gaugeCost: 0, maximumUses: 2, effects: [] },
    { id: 'sync', label: 'Sync', actorPairId: 'ally', kind: 'sync' as const, gaugeCost: 0, effects: [] },
  ];
  const mechanics = new Map([['urbain', [{ kind: 'team-sync-follow-up', consumeMoveName: 'Kalos Analysis', countdown: 0,
    field: { kind: 'circle' as const, id: 'Kalos Circle (Special)' }, selfPhysicalNext: 0, selfSpecialNext: 2, selfSyncNext: 0,
    teamPhysicalNext: 0, teamSpecialNext: 1, teamSyncNext: 0 } as const,
    { kind: 'circle-applies-damage-reduction', circle: 'Kalos Circle (Special)', physical: true, special: true } as const]]]);
  const state = applyActionWithTeamTriggers({ ...initialBattleState(['urbain', 'ally']), syncCountdown: 0 }, actions[1]!, mechanics, actions);
  assert.equal(state.pairStates.urbain?.remainingUses.analysis, 1);
  assert.equal(state.pairStates.urbain?.specialMovesUpNext, 3);
  assert.equal(state.pairStates.ally?.specialMovesUpNext, 1);
  assert.ok(state.fields.some((field) => field.id === 'Kalos Circle (Special)'));
  assert.ok(state.fields.some((field) => field.id === 'Physical Damage Reduction'));
  assert.ok(state.fields.some((field) => field.id === 'Special Damage Reduction'));
});

test('Buddy activation and first-use effects remain legal after MP restoration', () => {
  const actor = 'florian';
  const setup = { id: 'ivy', label: 'Ivy Cudgel', actorPairId: actor, kind: 'move' as const, damageCategory: 'physical' as const, gaugeCost: 0, effects: [] };
  const buddy = { id: 'lush', label: 'Lush Ivy Cudgel', actorPairId: actor, kind: 'move' as const, damageCategory: 'physical' as const,
    gaugeCost: 0, maximumUses: 1, requiresPriorActions: 1,
    firstUseEffects: [{ kind: 'reduce-sync-countdown' as const, ranks: 3 }],
    effects: [{ kind: 'raise-type-rebuff' as const, typeId: 5, ranks: 1, target: 'self' as const }] };
  let state = initialBattleState([actor]);
  assert.throws(() => applyAction(state, buddy), /requires the user to act first/);
  state = applyAction(state, setup);
  state = applyAction(state, buddy);
  assert.equal(state.syncCountdown, 4);
  assert.equal(state.pairStates[actor]?.typeRebuffRanks[5], 1);
  state.pairStates[actor]!.remainingUses.lush = 1;
  state = applyAction(state, buddy);
  assert.equal(state.syncCountdown, 3);
  assert.equal(state.pairStates[actor]?.typeRebuffRanks[5], 2);
});

test('a pair\'s weather replaces a boss\'s endless one, so it runs out (Sunny Day on No. 5 Blaine, seen in game)', () => {
  const initial = initialBattleState(['a', 'b', 'c']);
  for (const [kind, boss, own] of [['weather', 'Sun', 'sun'], ['zone', 'Ghost Zone', 'Fairy Zone'], ['terrain', 'Grassy Terrain', 'Electric Terrain']] as const) {
    const endless = { ...initial, fields: [{ kind, id: boss, side: 'opponents' as const, remainingActions: null }] };
    const state = applyAction(endless, { id: 'set', label: 'Set', actorPairId: 'a', kind: 'trainer-move', gaugeCost: 0,
      effects: [{ kind: 'apply-field', field: { kind, id: own, side: 'allies', remainingActions: null } }] });
    assert.deepEqual(state.fields.map(({ id, side }) => [id, side]), [[own, 'allies']]);
    assert.equal(advanceBattleTime(endless, 300).fields.length, 1);
    assert.equal(advanceBattleTime(state, 49).fields.length, 1);
    assert.equal(advanceBattleTime(state, 50).fields.length, 0);
  }
});
