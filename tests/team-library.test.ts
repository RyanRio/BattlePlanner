import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyTeamLibrary, parseTeamLibrary, upsertTeam, upsertBuild, resolveTeamBuilds, deleteBuild, mergeTeamLibraries, type SavedTeam, type SavedPairLoadout } from '../src/domain/team-library.js';

const loadout = { id: 'l1', name: 'Damage', pairId: 'a', moveLevel: 5 as const, superawakeningLevel: 0 as const,
  isEx: true, exRoleUnlocked: true, gridUrl: 'grid', gear: { attack: 40, specialAttack: 0, moveDamagePercent: 3, syncDamagePercent: 0 },
  ranks: { attack: 6, specialAttack: 0, criticalRate: 3, physicalNext: 0, specialNext: 0, syncNext: 0 } };
const team = { id: 't1', name: 'Grass', updatedAt: '2026-08-30T00:00:00Z',
  slots: [0, 1, 2].map((index) => ({ pairId: `${index}`, activeLoadoutId: 'l1', loadouts: [{ ...loadout, pairId: `${index}` }] })),
  battle: { enemy: { defense: 83, specialDefense: 83, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, statReductionMitigation: 0.5 },
    weaknessTypeId: 5, opponentCount: 3 as const, syncCountdown: 9, syncBuffRanks: 0, enforceGauge: false, initialTerrain: 'none' as const },
} as unknown as Omit<SavedTeam, 'slots'> & { slots: Array<{ pairId: string; activeLoadoutId: string; loadouts: SavedPairLoadout[] }> };

const legacyLibrary = (value = team) => parseTeamLibrary(JSON.stringify({ schemaVersion: 1, teams: [value] }));

test('empty build and team collections round-trip', () => {
  assert.deepEqual(parseTeamLibrary(JSON.stringify(emptyTeamLibrary())), emptyTeamLibrary());
});

test('team library round-trips named teams with multiple slot loadouts', () => {
  team.slots[0]!.loadouts.push({ ...team.slots[0]!.loadouts[0]!, id: 'l2', name: 'Sync' });
  const saved = legacyLibrary();
  const restored = parseTeamLibrary(JSON.stringify(saved));
  assert.equal(restored.builds.filter(b => b.pairId === '0').length, 2);
  assert.equal(restored.builds.find(b => b.id === 'l2')?.name, 'Sync');
});

test('upsert replaces a team without duplicating it', () => {
  const first = legacyLibrary();
  const second = upsertTeam(first, { ...first.teams[0]!, name: 'Grass Revised' });
  assert.deepEqual(second.teams.map((entry) => entry.name), ['Grass Revised']);
});

test('rejects incompatible library documents', () => {
  assert.throws(() => parseTeamLibrary('{"schemaVersion":3,"teams":[]}'), /Unsupported/);
});


test('starting conditions survive team export and import without changing older defaults', () => {
  const configured = structuredClone(team);
  configured.battle.enemy = { ...configured.battle.enemy, attackRank: -4, speedRank: -6,
    conditions: ['Paralyzed', 'Trapped'], typeRebuffRanks: { 2: -3, 5: -1, 18: 2 } };
  configured.battle.moveGauge = 2;
  configured.battle.initialFields = [{ kind: 'weather', id: 'Rain', variant: 'ex', side: 'allies', remainingActions: null, remainingDurationSeconds: 50 }];
  const loadout = configured.slots[0]!.loadouts[0]!;
  loadout.typeRebuffRanks = { 2: 1, 18: -2 };
  loadout.statusConditions = ['Burned', 'Confused'];
  loadout.superEffectiveUpNext = true;
  loadout.ranks.currentHPPercent = 35;
  const migrated = legacyLibrary(configured);
  const restored = migrated.teams[0]!;
  assert.deepEqual(restored.battle, configured.battle);
  assert.deepEqual(resolveTeamBuilds(migrated, restored)[0], loadout);
  const legacy = parseTeamLibrary(JSON.stringify(legacyLibrary())).teams[0]!;
  assert.equal(legacy.battle.initialTerrain, 'none');
  assert.equal(legacy.battle.initialFields, undefined);
});


test('shared build updates reach every team while duplicate variations stay independent', () => {
  let library = legacyLibrary();
  const original = library.teams[0]!;
  library = upsertTeam(library, { ...original, id: 'second', name: 'Second' });
  const shared = resolveTeamBuilds(library, original)[0]!;
  library = upsertBuild(library, { ...shared, id: 'variation', name: 'Variation' });
  library = upsertBuild(library, { ...shared, luckySkillId: 15010101, gridUrl: 'changed-grid' });
  for (const saved of library.teams) assert.equal(resolveTeamBuilds(library, saved)[0]!.luckySkillId, 15010101);
  assert.equal(library.builds.find(b => b.id === 'variation')!.luckySkillId, undefined);
  assert.equal('loadouts' in library.teams[0]!.slots[0], false);
  const resolved = resolveTeamBuilds(library, original);
  resolved[0]!.name = 'Temporary simulator edit';
  assert.equal(library.builds.find(b => b.id === shared.id)!.name, shared.name);
  assert.throws(() => deleteBuild(library, shared.id), /used by a saved team/);
  assert.throws(() => upsertBuild(library, { ...shared, pairId: 'different' }), /same sync pair/);
  assert.equal(deleteBuild(library, 'variation').builds.some(b => b.id === 'variation'), false);
});

test('imports remap colliding IDs without overwriting existing shared builds', () => {
  const library = legacyLibrary();
  const incoming = structuredClone(library);
  incoming.builds[0]!.name = 'Imported variation';
  const merged = mergeTeamLibraries(library, incoming);
  assert.equal(merged.teams.length, 2);
  assert.equal(resolveTeamBuilds(merged, merged.teams.find(t => t.id !== 't1')!)[0]!.name, 'Imported variation');
  assert.equal(resolveTeamBuilds(merged, merged.teams.find(t => t.id === 't1')!)[0]!.name, library.builds[0]!.name);
  assert.deepEqual(parseTeamLibrary(JSON.stringify(merged)), merged);
});

test('rejects dangling references and malformed builds before importing', () => {
  const library = legacyLibrary();
  library.teams[0]!.slots[0].activeLoadoutId = 'missing';
  assert.throws(() => parseTeamLibrary(JSON.stringify(library)), /missing/);
  assert.throws(() => parseTeamLibrary(JSON.stringify({ schemaVersion: 2, teams: [], builds: [{}] })), /invalid sync pair/);
});
