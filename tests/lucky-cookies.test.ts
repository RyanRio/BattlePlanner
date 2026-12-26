import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { LUCKY_SKILLS, luckySkillName, luckySkillsFor } from '../src/domain/lucky-skills.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { actionsForBuilds, evaluateActionDamage, type ActionDamageContext } from '../src/engine/action-damage.js';
import { initialBattleState } from '../src/engine/battle-state.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { pairLuckyCookies } from '../src/importers/lucky-cookies.js';

const lookup = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));
const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const pairOf = (id: string) => pairs.find((pair) => pair.trackerPairId === id)!;
const ARC_BLUE = '065|0018|2', BLUES_SENIORITY = 99043201, SYNC_BUFF_FAMILY = 'e77aeadaca75fafa', CRITICAL_STRIKE_3 = 13010603;

test('a pair is offered its own cookies first, and no other pair\'s', () => {
  const skills = luckySkillsFor(pairOf(ARC_BLUE));
  assert.deepEqual(skills.slice(0, 5).map(({ name, cookie }) => [name, cookie]), [
    ['Blue’s Sense of Seniority', 'gym-battle'], ['Entry: Special Boost 1', 'own'], ['Move Gauge Refresh 9', 'tower'],
    ['Critical Strike 3', 'tower'], ['Debut: Team Sync Move Boost 3', 'tower']]);
  assert.equal(luckySkillName(BLUES_SENIORITY, pairOf(ARC_BLUE)), 'Blue’s Sense of Seniority');
  const without = pairs.find((pair) => !pair.luckyCookies)!;
  assert.deepEqual(luckySkillsFor(without), LUCKY_SKILLS);
  assert.ok(!luckySkillsFor(without).some((skill) => skill.id === CRITICAL_STRIKE_3), 'Critical Strike 3 comes from Tower cookies only');
  assert.equal(pairs.filter((pair) => pair.luckyCookies?.some((skill) => skill.cookie === 'gym-battle')).length, 25);
});

test('the engine reads every lucky skill, except the one it is known not to', () => {
  const unread = new Set<string>();
  for (const pair of [{}, ...pairs]) for (const skill of luckySkillsFor(pair)) {
    const mechanics = lookup.passives.get(skill.id) ?? [];
    if (!mechanics.length || mechanics.some((mechanic) => mechanic.kind === 'unsupported')) unread.add(skill.name);
  }
  assert.deepEqual([...unread], ['Sandstorm: P-Moves & S-Moves EZ Crit 1']);
});

test('a Gym Battle cookie adds 10% to moves per sync buff, at most 50%, and nothing to the sync move', () => {
  const builds = [pairOf(ARC_BLUE), ...pairs.filter((pair) => pair.trackerPairId !== ARC_BLUE).slice(0, 2)].map((pair) => ({ pair, moveLevel: 5, selectedGridCellIds: [],
    luckySkillId: pair.trackerPairId === ARC_BLUE ? BLUES_SENIORITY : null, gear: { attack: 0, specialAttack: 0 }, isEx: true, exRoleUnlocked: true })) as unknown as ActionDamageContext['builds'];
  const context: ActionDamageContext = { builds, mechanics: lookup, weaknessTypeId: 1, opponentCount: 3,
    enemy: { defense: 83, specialDefense: 83, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} } };
  const boost = (kind: 'move' | 'sync', syncBuffRanks: number) => {
    const action = actionsForBuilds(builds).find((candidate) => candidate.actorPairId === builds[0].pair.id && candidate.kind === kind && candidate.damageCategory)!;
    const state = { ...initialBattleState(builds.map(({ pair }) => pair.id)), enforceGauge: false, syncBuffRanks, syncCountdown: 0 };
    const label = JSON.stringify(evaluateActionDamage(state, action, context)).match(new RegExp(`Spec ${SYNC_BUFF_FAMILY} \\+(\\d+)%`));
    return label ? Number(label[1]) : 0;
  };
  assert.deepEqual([0, 1, 3, 5, 8].map((ranks) => boost('move', ranks)), [0, 10, 30, 50, 50]);
  assert.equal(boost('sync', 5), 0);
});

test('cookies are read by pair, each skill once', () => {
  const names = { 540000000139: '[Name] Tower Lucky Cookie 1', 540000000647: '[Name] Gym Battle Lucky Cookie 1', 1: 'Blue Lucky Cookie 1' };
  const items = [{ itemId: '1', trainerId: '7', potentialLotId: 1, potentialItemName: '' }, { itemId: '2', trainerId: '7', potentialLotId: 2, potentialItemName: '540000000139' },
    { itemId: '3', trainerId: '7', potentialLotId: 3, potentialItemName: '540000000647' }, { itemId: '4', trainerId: '-1', potentialLotId: 1, potentialItemName: '' }];
  const lots = [{ potentialLotId: 1, potentialId: 11 }, { potentialLotId: 2, potentialId: 11 }, { potentialLotId: 2, potentialId: 12 }, { potentialLotId: 3, potentialId: 13 }];
  assert.deepEqual([...pairLuckyCookies(items, lots, (id) => `Skill ${id}`, names)], [['7', [
    { id: 13, name: 'Skill 13', cookie: 'gym-battle' }, { id: 11, name: 'Skill 11', cookie: 'own' }, { id: 12, name: 'Skill 12', cookie: 'tower' }]]]);
  assert.throws(() => pairLuckyCookies(items, [], String, names), /no lucky skills/);
});
