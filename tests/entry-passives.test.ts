import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { PlannerBattleState } from '../src/domain/battle-state.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import type { PlannerAction } from '../src/domain/battle-state.js';
import { applyActionWithTeamTriggers, applyTeamEntryMechanics, effectiveAttackGaugeCost, initialBattleState } from '../src/engine/battle-state.js';
import { resolveMovePowerMultiplier } from '../src/engine/move-power-multiplier.js';

interface Passive { id: number; name: string; description: string; childIds: number[]; mechanics: TypedMechanic[] }
const catalog = JSON.parse(await readFile(new URL('../data/normalized/mechanics-catalog.json', import.meta.url), 'utf8')) as { passives: Passive[] };
const passive = (id: number): Passive => catalog.passives.find((p) => p.id === id)!;
const opponents = ['center', 'left', 'right'].map((targetId) => ({ targetId, weaknessTypeId: 5, typeRebuffRanks: {}, statRanks: {} }));

/** The battle right after the owner and one partner enter, with only this passive on the owner. */
function enter(id: number, hp?: number): PlannerBattleState {
  const start = initialBattleState(['owner', 'ally']);
  if (hp !== undefined) start.pairStates.owner!.currentHPPercent = hp;
  return applyTeamEntryMechanics(start, [{ pairId: 'owner', themes: [], mechanics: passive(id).mechanics },
    { pairId: 'ally', themes: [], mechanics: [] }], opponents);
}

test('entry passives raise the stats and Next ranks their text states', () => {
  assert.equal(enter(18045606).pairStates.owner!.defenseRank, 6, 'Sentry Entry 6');
  const team = enter(18101202);
  assert.deepEqual([team.pairStates.owner!.defenseRank, team.pairStates.ally!.defenseRank], [2, 2], 'Team Sentry Entry 2');
  assert.equal(enter(17087305).pairStates.ally!.syncMoveUpNext, 5, 'Debut: Team Sync Move Boost 5');
  const crit = enter(18126803).pairStates.owner!;
  assert.deepEqual([crit.attackRank, crit.criticalRateRank], [6, 3], 'Entry: Attack ↑6 & Crit Rate ↑3');
});

test('entry passives reach every opponent', () => {
  const lowered = enter(18046702);
  for (const { targetId } of opponents) assert.equal(lowered.opponentStatRanks?.[targetId]?.specialDefense, -2, `Befuddle 2, ${targetId}`);
  const asleep = enter(17072201);
  for (const { targetId } of opponents) assert.deepEqual(asleep.opponentConditions?.[targetId], ['Asleep'], `Debut: Team Sleep, ${targetId}`);
});

test('entry passives put up their weather, terrain, zone, circle or damage field', () => {
  const fields = (id: number) => enter(id).fields.map((f) => [f.kind, f.id, f.side, f.variant ?? 'normal']);
  assert.deepEqual(fields(19020701), [['weather', 'rain', 'allies', 'normal']]);
  assert.deepEqual(fields(19069901), [['zone', 'Flying Zone', 'allies', 'ex']]);
  assert.deepEqual(fields(19071601), [['circle', 'Kanto Circle (Physical)', 'allies', 'normal']]);
  assert.deepEqual(fields(19051801), [['damage-field', 'Poison Damage Field', 'opponents', 'normal']]);
  // These four were read as an extension only: the terrain or sun never came up.
  for (const [id, field] of [[19024205, 'Electric Terrain'], [19024405, 'Grassy Terrain'], [19024505, 'Psychic Terrain'], [19065505, 'sun']] as const)
    assert.deepEqual(enter(id).fields.map((f) => [f.id, f.extensionSeconds]), [[field, 50]], passive(id).name);
});

test('Kyogre enters in its Primal form', () => {
  assert.equal(enter(99022701).pairStates.owner!.form, 'Primal Kyogre');
});

test('Healthy Superhit needs full HP on entry', () => {
  assert.equal(enter(13015001).pairStates.owner!.superEffectiveUpNext, true);
  assert.equal(enter(13015001, 99).pairStates.owner!.superEffectiveUpNext, false);
});

test('no supported passive leaves out what it does on entry', () => {
  const missing = catalog.passives.filter((p) => /enters? (?:a|the) battle/i.test(p.description) && !p.childIds.length
    && !p.mechanics.some((m) => m.kind === 'unsupported' || m.kind === 'ignored-healing' || m.kind === 'ignored-passive')
    && !/"(?:trigger|kind)":"entry[^"]*"/.test(JSON.stringify(p.mechanics)));
  assert.deepEqual(missing.map((p) => `${p.id} ${p.name}`), []);
});

test('moves that cost more gauge and hit harder: Seeing Is Believing on every attack, Top Champion\u2019s Talent on two', () => {
  const attack = (moveId: number): PlannerAction => ({ id: String(moveId), label: 'Attack', actorPairId: 'owner', kind: 'move', gaugeCost: 2,
    damageCategory: 'physical', effects: [] });
  const read = (id: number, moveId: number) => [effectiveAttackGaugeCost(attack(moveId), passive(id).mechanics),
    resolveMovePowerMultiplier(passive(id).mechanics, false, undefined, false, moveId)];
  assert.deepEqual(read(99020301, 94), [3, 1.5]);
  assert.deepEqual(read(99016401, 866), [4, 2], 'Mortal Spin');
  assert.deepEqual(read(99016401, 6049), [4, 2], 'Blooming Mortal Spin');
  assert.deepEqual(read(99016401, 157), [2, 1], 'Rock Slide is unchanged');
  assert.equal(enter(99020301).pairStates.owner!.specialAttackRank, 4);
});

test('partners for Arc Suit Kieran: what Palentine\u2019s Marley and Bede & Inteleon give', () => {
  const act = (effects: PlannerAction['effects'] = []): PlannerAction => ({ id: '1', label: 'm', actorPairId: 'owner', kind: 'move', gaugeCost: 0, effects });
  const use = (id: number, actions: PlannerAction[]) => actions.reduce((s, a) => applyActionWithTeamTriggers(s, a, new Map([['owner', passive(id).mechanics], ['ally', []]]), []),
    { ...initialBattleState(['owner', 'ally']), enforceGauge: false, syncCountdown: 9 });
  const field = (kind: 'circle' | 'weather', id: string) => act([{ kind: 'apply-field', field: { kind, id, side: 'allies', remainingActions: null } }]);
  const circle = field('circle', 'Sinnoh Circle (Special)');

  const kindness = use(99022001, [circle, circle]);
  assert.deepEqual([kindness.syncCountdown, kindness.pairStates.owner!.specialAttackRank], [9 - 2 - 3, 4], 'Conveying Kindness: the first circle only');
  const talent = use(99022101, [act(), act()]).pairStates.owner!;
  assert.deepEqual([talent.criticalRateRank, talent.accuracyRank], [2, 2], 'Blossoming Talent');
  assert.equal(use(17080409, [act()]).pairStates.ally!.superEffectiveUpNext, true, 'Move: Team Supereffective ↑ Next 9');
  const rain = (id: string) => use(19053601, [field('weather', id)]).fields.some((f) => f.id === 'Galar Circle (Special)');
  assert.deepEqual([rain('rain'), rain('sun')], [true, false], 'User Sets Rain: Galar C (Spec) on Field');
  const bede = enter(99021001).pairStates.owner!;
  assert.deepEqual([bede.specialAttackRank, bede.criticalRateRank], [6, 3], 'Gentleman\u2019s Combo');
});
