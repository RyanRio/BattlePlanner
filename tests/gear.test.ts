import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { loadGearCatalog, type GearCatalog, type SkillGearPiece, type TeamGearSet } from '../src/domain/gear.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { actionsForBuilds, evaluateActionDamage, type ActionDamageContext } from '../src/engine/action-damage.js';
import { initialBattleState } from '../src/engine/battle-state.js';
import { fromReference, startSession, toReference } from '../src/engine/battle-session.js';
import {
  allowedEffectIds, gearConditionFails, gearForAction, gearPieceProblems, resolvePairGear, teamGearSetProblems, typeGearItem,
  type GearActionState,
} from '../src/engine/gear.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';

const catalog: GearCatalog = loadGearCatalog(JSON.parse(await readFile(new URL('../data/gear/gear-catalog.json', import.meta.url), 'utf8')));
const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const mechanics = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));

const GRASS = 20010005;
const FIRE_THEME = 20010002;
const PALDEA = 20020009;
const grassPair = { typeId: 5, teamSkills: [{ themeId: GRASS }, { themeId: PALDEA }] };
const waterPair = { typeId: 3, teamSkills: [{ themeId: 20010003 }] };
const effectId = (family: number, group: number, percent: number) => Number(`30${String(family).padStart(2, '0')}${String(group).padStart(2, '0')}${String(percent).padStart(2, '0')}`);

test('the committed catalog loads; other schemas are refused', () => {
  assert.equal(catalog.gameVersion, '2.75.0');
  assert.equal(Object.keys(catalog.skillGear.effects).length, 480);
  assert.throws(() => loadGearCatalog({ ...catalog, schema: 'other' }), /schema/);
  assert.throws(() => loadGearCatalog({ ...catalog, skillGear: { ...catalog.skillGear, effects: undefined } }), /effects/);
});

test('type gear is 3★ level 15; another type gets half, rounded down', () => {
  assert.equal(typeGearItem(catalog, 'Bracelet', 2).name, '3★ Fire Bracelet');
  const set: TeamGearSet = { Bracelet: { kind: 'type', typeId: 5 }, Bandana: { kind: 'type', typeId: 5 }, Pin: { kind: 'type', typeId: 5 } };
  const same = resolvePairGear(catalog, set, grassPair);
  assert.deepEqual(same.stats, { hp: 70, attack: 60, defense: 20, specialAttack: 60, specialDefense: 20, speed: 20 });
  assert.equal(same.attack, 60);
  const other = resolvePairGear(catalog, set, waterPair);
  assert.deepEqual(other.stats, { hp: 35, attack: 30, defense: 10, specialAttack: 30, specialDefense: 10, speed: 10 });
  assert.match(other.trace.find((line) => line.startsWith('Bracelet'))!, /50%, rounded down: the pair is Water/);
  assert.equal(other.damageEffects.length, 0);
});

test("type gear without a type takes the team's attack type, or is not counted", () => {
  const set: TeamGearSet = { Bracelet: { kind: 'type', typeId: null } };
  assert.equal(resolvePairGear(catalog, set, grassPair, { attackTypeId: 5 }).attack, 60);
  assert.equal(resolvePairGear(catalog, set, grassPair, { attackTypeId: 2 }).attack, 30);
  const none = resolvePairGear(catalog, set, grassPair);
  assert.equal(none.attack, 0);
  assert.match(none.trace[0]!, /not counted/);
});

test('skill gear applies only when a theme matches a base theme skill; damage effects keep their conditions', () => {
  const physical3 = effectId(1, 1, 3);
  const grassSync3 = effectId(2, 40, 3);
  const dr = effectId(3, 1, 3);
  const set: TeamGearSet = {
    Bracelet: { kind: 'skill', themeIds: [FIRE_THEME, GRASS], stats: [{ stat: 'attack', value: 80 }, { stat: 'hp', value: 10 }], effectIds: [physical3, grassSync3, dr] },
    Pin: { kind: 'skill', themeIds: [FIRE_THEME], stats: [{ stat: 'attack', value: 20 }], effectIds: [] },
  };
  assert.deepEqual(teamGearSetProblems(catalog, set), []);
  const gear = resolvePairGear(catalog, set, grassPair);
  assert.equal(gear.attack, 80);
  assert.equal(gear.stats.hp, 10);
  assert.deepEqual(gear.damageEffects.map((e) => [e.slot, e.passiveSkillId, e.family, e.percent]),
    [['Bracelet', physical3, 'moveDamage', 3], ['Bracelet', grassSync3, 'syncMoveDamage', 3]]);
  assert.deepEqual(gear.storedOnly, [catalog.skillGear.effects[dr]!.name]);
  assert.match(gear.trace.find((line) => line.startsWith('Pin'))!, /no theme matches/);
  // Matching two themes adds nothing more.
  const twice = resolvePairGear(catalog, { Bracelet: { ...(set.Bracelet as SkillGearPiece), themeIds: [GRASS, PALDEA] } }, grassPair);
  assert.equal(twice.attack, 80);
  assert.equal(resolvePairGear(catalog, set, waterPair).attack, 0);
});

test('pieces are validated against the catalog', () => {
  const bad = (piece: unknown, slot: 'Bandana' | 'Bracelet' | 'Pin' = 'Bracelet') => gearPieceProblems(catalog, slot, piece as never).join(' ');
  assert.match(bad({ kind: 'skill', themeIds: [GRASS], stats: [{ stat: 'attack', value: 42 }], effectIds: [] }), /multiple of 5 from 40 to 80/);
  assert.match(bad({ kind: 'skill', themeIds: [GRASS], stats: [{ stat: 'attack', value: 85 }], effectIds: [] }), /from 40 to 80/);
  assert.match(bad({ kind: 'skill', themeIds: [GRASS], stats: [{ stat: 'speed', value: 10 }], effectIds: [] }), /can't roll on a Bracelet/);
  assert.equal(bad({ kind: 'skill', themeIds: [GRASS], stats: [{ stat: 'speed', value: 10 }], effectIds: [] }, 'Pin'), '');
  assert.match(bad({ kind: 'skill', themeIds: [], stats: [], effectIds: [] }), /1–3 themes/);
  assert.match(bad({ kind: 'skill', themeIds: [123], stats: [], effectIds: [] }), /not in the catalog/);
  assert.match(bad({ kind: 'skill', themeIds: [GRASS], stats: [], effectIds: [1, 2, 3, 4] }), /up to 3 effects/);
  assert.match(bad({ kind: 'type', typeId: 19 }), /1–18/);
  // A special feather narrows themes and effects to its fixed ones.
  const special = catalog.skillGear.feathers.find((f) => f.kind === 'special')!;
  const fixed = allowedEffectIds(catalog, special.itemId);
  assert.equal(fixed.length, 3);
  const notFixed = Object.values(catalog.skillGear.effects).find((e) => !fixed.includes(e.passiveSkillId))!;
  assert.match(bad({ kind: 'skill', featherId: special.itemId, themeIds: catalog.skillGear.themeSets[special.tagSetId]!.map((t) => t.themeId),
    stats: [{ stat: 'attack', value: 60 }], effectIds: [notFixed.passiveSkillId] }), /isn't rolled by Special Skill Feather/);
  assert.match(teamGearSetProblems(catalog, { Belt: null } as never).join(' '), /Unknown gear slot Belt/);
});

const state = (patch: Partial<GearActionState> = {}): GearActionState => ({
  kind: 'move', category: 'Physical', moveTypeId: 5, critical: false, targetConditions: [], weather: 'none',
  terrainTypeId: null, zoneTypeId: null, userHpPercent: 100, userStatusConditions: [], ...patch,
});

test('gear effects are checked per action: move vs sync vs max, and each condition', () => {
  const effects = [effectId(1, 1, 3), effectId(1, 40, 3), effectId(1, 4, 5), effectId(2, 1, 3), effectId(2, 3, 2)]
    .map((id) => catalog.skillGear.effects[id]!)
    .map((e) => ({ slot: 'Bracelet' as const, passiveSkillId: e.passiveSkillId, name: e.name, family: e.family as 'moveDamage', percent: e.percent, condition: e.condition }));
  const gear = { damageEffects: effects };
  // Physical 3 + Grass 3 (move type 5 = group 35 + 5); burn needs a burned target.
  const move = gearForAction(gear, state());
  assert.equal(move.percent, 6);
  assert.deepEqual(move.notApplied.map((n) => n.reason), ['the target is not burned', 'sync moves only', 'sync moves only']);
  assert.equal(gearForAction(gear, state({ targetConditions: ['Burned'] })).percent, 11);
  const sync = gearForAction(gear, state({ kind: 'sync' }));
  assert.equal(sync.percent, 3);
  assert.equal(gearForAction(gear, state({ kind: 'sync', critical: true })).percent, 5);
  assert.equal(gearForAction(gear, state({ kind: 'max' })).percent, 0);
  assert.match(gearForAction(gear, state({ kind: 'max' })).notApplied[0]!.reason, /not max moves/);
  assert.equal(gearForAction(gear, state({ category: 'Special', moveTypeId: 2 })).percent, 0);
});

test('field, target and user conditions', () => {
  const fails = (condition: object, patch: Partial<GearActionState> = {}) => gearConditionFails(condition, state(patch));
  assert.equal(fails({ weather: 'rain' }, { weather: 'rain' }), null);
  assert.equal(fails({ weather: 'rain' }), 'no rain');
  assert.equal(fails({ terrain: 'electric' }, { terrainTypeId: 4 }), null);
  assert.equal(fails({ terrain: 'psychic' }, { terrainTypeId: 11 }), null);
  assert.equal(fails({ zoneTypeId: 16 }, { zoneTypeId: 16 }), null);
  assert.equal(fails({ field: 'anyWeatherTerrainZone' }), 'no weather, terrain or zone');
  assert.equal(fails({ field: 'anyWeatherTerrainZone' }, { zoneTypeId: 1 }), null);
  assert.equal(fails({ target: 'poison' }, { targetConditions: ['Badly Poisoned'] }), null);
  assert.equal(fails({ target: 'anyStatus' }, { targetConditions: ['Flinching'] }), 'the target is not affected by a status condition');
  assert.equal(fails({ target: 'interference' }, { targetConditions: ['trapped'] }), null);
  assert.equal(fails({ target: 'statusOrInterference' }, { targetConditions: ['Asleep'] }), null);
  assert.equal(fails({ user: 'pinch' }, { userHpPercent: 25 }), null);
  assert.match(fails({ user: 'pinch' }, { userHpPercent: 26 })!, /above 25%/);
  assert.equal(fails({ user: 'fullHp' }), null);
  assert.match(fails({ user: 'fullHp' }, { userHpPercent: 99 })!, /not full/);
  assert.equal(fails({ user: 'statusCondition' }, { userStatusConditions: ['Burned'] }), null);
  assert.equal(fails({ user: 'statusCondition' }), 'the user has no status condition');
  assert.match(fails({ incoming: 'move' })!, /not modelled/);
});

/* ---------------- Engine ---------------- */

const byName = (name: string) => data.pairs.find((pair) => pair.displayName === name)!;
const build = (name: string, patch: Partial<PairBuildSelection> = {}): PairBuildSelection => ({ pair: byName(name), moveLevel: 5,
  selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 }, isEx: true, exRoleUnlocked: true, ...patch });
const enemy = { defense: 83, specialDefense: 83, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} };
const teamSet: TeamGearSet = {
  Bracelet: { kind: 'skill', themeIds: [GRASS], stats: [{ stat: 'attack', value: 80 }], effectIds: [effectId(1, 1, 3), effectId(1, 4, 5), effectId(2, 1, 3)] },
  Bandana: { kind: 'type', typeId: 5 },
  Pin: { kind: 'skill', themeIds: [FIRE_THEME], stats: [{ stat: 'attack', value: 20 }], effectIds: [effectId(1, 1, 3)] },
};
const names = ['Florian  (Anniversary 2026) & Ogerpon', 'Urbain & Meganium', 'Sygna Suit  Ball Guy & Electrode'] as const;
const withSet = names.map((name) => build(name, { resolvedGear: resolvePairGear(catalog, teamSet, byName(name)) })) as [PairBuildSelection, PairBuildSelection, PairBuildSelection];
const context = (builds: typeof withSet, conditions: string[] = []): ActionDamageContext => ({ builds, mechanics, weaknessTypeId: 5, opponentCount: 1,
  enemy: { ...enemy, conditions } });

test('the engine evaluates gear-set effects per action and states which applied', () => {
  const initial = { ...initialBattleState(withSet.map((b) => b.pair.id)), enforceGauge: false };
  const actions = actionsForBuilds(withSet);
  const ivy = actions.find((a) => a.label === 'Ivy Cudgel')!;
  const plain = evaluateActionDamage(initial, ivy, context(withSet))!;
  assert.equal(plain.gear.source, 'gear-set');
  assert.equal(plain.gear.stat, 80);
  assert.equal(plain.gear.damagePercent, 3);
  assert.deepEqual(plain.gear.applied, ['Bracelet: Physical Moves ↑ 3%']);
  assert.ok(plain.gear.notApplied.some((line) => /Burned Moves|burn/i.test(line) && /not burned/.test(line)));
  assert.ok(plain.assumptions.some((a) => a.startsWith('Gear set: Atk +80; move damage gear +3% (Bracelet Physical Moves ↑ 3%)')));
  assert.ok(plain.damage.trace.some((t) => t.label === 'Gear damage' && /Physical Moves ↑ 3%/.test(t.operation)));

  // The same totals typed in by hand give the same damage; a burned target adds the 5% effect for this action only.
  const manual = withSet.map(({ resolvedGear: _, ...b }) => ({ ...b, gear: { attack: 80, specialAttack: 60, moveDamagePercent: 3, syncDamagePercent: 3 } })) as unknown as typeof withSet;
  const typed = evaluateActionDamage(initial, ivy, context(manual))!;
  assert.deepEqual(typed.scoreRolls, plain.scoreRolls);
  assert.equal(typed.gear.source, 'manual');
  assert.ok(typed.assumptions.some((a) => a.startsWith('Gear (manual numbers): Atk +80; move damage gear +3%')));
  const burned = evaluateActionDamage(initial, ivy, context(withSet, ['Burned']))!;
  assert.equal(burned.gear.damagePercent, 8);
  assert.ok(burned.scoreRolls.at(-1)!.damage > plain.scoreRolls.at(-1)!.damage);

  // Sync move: only the sync effect; the special pair (Urbain, Grass) gets the Grass Bandana's Sp. Atk.
  const sync = actions.find((a) => a.actorPairId === withSet[0].pair.id && a.kind === 'sync')!;
  const syncResult = evaluateActionDamage(initial, sync, context(withSet))!;
  assert.equal(syncResult.gear.damagePercent, 3);
  assert.deepEqual(syncResult.gear.applied, ['Bracelet: Physical S-Moves ↑ 3%']);
  const leaf = actions.find((a) => a.label === 'Luxuriant Leaf Storm')!;
  const special = evaluateActionDamage(initial, leaf, context(withSet))!;
  assert.equal(special.gear.stat, 60);
  assert.equal(special.gear.damagePercent, 0);
});

test('a battle reference keeps the gear set', () => {
  const session = startSession({ builds: withSet, lookup: mechanics, enemy, opponentCount: 1, weaknessTypeId: 5, syncCountdown: 9, syncBuffRanks: 0 } as never);
  const reference = toReference(session);
  assert.equal(reference.builds[0].resolvedGear?.attack, 80);
  const back = fromReference(JSON.parse(JSON.stringify(reference)), data.pairs, mechanics);
  assert.deepEqual(back.builds[0].resolvedGear, withSet[0].resolvedGear);
});

test('Psychic Terrain on the field powers up Psychic moves and turns on Psychic Terrain gear', () => {
  const isPsychicSpecial = (move: StructuredPair['moves'][number]) => move.typeId === 11 && move.category === 'Special' && move.basePower > 0;
  const pair = data.pairs.find((candidate) => candidate.typeId === 11 && candidate.moves.some(isPsychicSpecial))!;
  const partners = data.pairs.filter((candidate) => candidate.typeId === 5).slice(0, 2);
  const set: TeamGearSet = { Bandana: { kind: 'skill', themeIds: [pair.teamSkills[0]!.themeId], stats: [], effectIds: [effectId(1, 21, 4)] } };
  const build = (entry: StructuredPair): PairBuildSelection => ({ pair: entry, moveLevel: 5, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 },
    resolvedGear: resolvePairGear(catalog, set, entry) });
  const builds = [build(pair), build(partners[0]!), build(partners[1]!)] as [PairBuildSelection, PairBuildSelection, PairBuildSelection];
  const context: ActionDamageContext = { builds, mechanics, weaknessTypeId: 11, opponentCount: 1,
    enemy: { defense: 83, specialDefense: 83, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} } };
  const move = pair.moves.find(isPsychicSpecial)!;
  const action = actionsForBuilds(builds).find((candidate) => candidate.actorPairId === pair.id && candidate.id.split('@')[0] === String(move.id))!;
  const state = initialBattleState(builds.map((entry) => entry.pair.id));
  const without = evaluateActionDamage(state, action, context)!;
  const within = evaluateActionDamage({ ...state, fields: [{ kind: 'terrain', id: 'Psychic Terrain', side: 'allies', remainingActions: null }] }, action, context)!;
  assert.equal(without.gear!.damagePercent, 0);
  assert.equal(within.gear!.damagePercent, 4);
  assert.ok(within.damage.environmentMultiplier >= without.damage.environmentMultiplier * 1.5 - 1e-9);
});
