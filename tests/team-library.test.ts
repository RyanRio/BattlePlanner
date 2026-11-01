import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyTeamLibrary, parseTeamLibrary, upsertTeam, type SavedTeam } from '../src/domain/team-library.js';

const loadout = { id: 'l1', name: 'Damage', pairId: 'a', moveLevel: 5 as const, superawakeningLevel: 0 as const,
  isEx: true, exRoleUnlocked: true, gridUrl: 'grid', gear: { attack: 40, specialAttack: 0, moveDamagePercent: 3, syncDamagePercent: 0 },
  ranks: { attack: 6, specialAttack: 0, criticalRate: 3, physicalNext: 0, specialNext: 0, syncNext: 0 } };
const team = { id: 't1', name: 'Grass', updatedAt: '2026-08-30T00:00:00Z',
  slots: [0, 1, 2].map((index) => ({ pairId: `${index}`, activeLoadoutId: 'l1', loadouts: [{ ...loadout, pairId: `${index}` }] })),
  battle: { enemy: { defense: 83, specialDefense: 83, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, statReductionMitigation: 0.5 },
    weaknessTypeId: 5, opponentCount: 3 as const, syncCountdown: 9, syncBuffRanks: 0, enforceGauge: false, initialTerrain: 'none' as const },
} as SavedTeam;

test('team library round-trips named teams with multiple slot loadouts', () => {
  team.slots[0].loadouts.push({ ...team.slots[0].loadouts[0]!, id: 'l2', name: 'Sync' });
  const saved = upsertTeam(emptyTeamLibrary(), team);
  const restored = parseTeamLibrary(JSON.stringify(saved));
  assert.equal(restored.teams[0]?.slots[0].loadouts.length, 2);
  assert.equal(restored.teams[0]?.slots[0].loadouts[1]?.name, 'Sync');
});

test('upsert replaces a team without duplicating it', () => {
  const first = upsertTeam(emptyTeamLibrary(), team);
  const second = upsertTeam(first, { ...team, name: 'Grass Revised' });
  assert.deepEqual(second.teams.map((entry) => entry.name), ['Grass Revised']);
});

test('rejects incompatible library documents', () => {
  assert.throws(() => parseTeamLibrary('{"schemaVersion":2,"teams":[]}'), /Unsupported/);
});


test('starting conditions survive team export and import without changing older defaults', () => {
  const configured = structuredClone(team);
  configured.battle.enemy = { ...configured.battle.enemy, attackRank: -4, speedRank: -6,
    conditions: ['Paralyzed', 'Trapped'], typeRebuffRanks: { 2: -3, 5: -1, 18: 2 } };
  configured.battle.moveGauge = 2;
  configured.battle.initialFields = [{ kind: 'weather', id: 'Rain', variant: 'ex', side: 'allies', remainingActions: null, remainingDurationSeconds: 50 }];
  const loadout = configured.slots[0].loadouts[0]!;
  loadout.typeRebuffRanks = { 2: 1, 18: -2 };
  loadout.statusConditions = ['Burned', 'Confused'];
  loadout.superEffectiveUpNext = true;
  loadout.ranks.currentHPPercent = 35;
  const restored = parseTeamLibrary(JSON.stringify(upsertTeam(emptyTeamLibrary(), configured))).teams[0]!;
  assert.deepEqual(restored.battle, configured.battle);
  assert.deepEqual(restored.slots[0].loadouts[0], loadout);
  const legacy = parseTeamLibrary(JSON.stringify(upsertTeam(emptyTeamLibrary(), team))).teams[0]!;
  assert.equal(legacy.battle.initialTerrain, 'none');
  assert.equal(legacy.battle.initialFields, undefined);
});
