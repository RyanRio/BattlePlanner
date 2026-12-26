// Parts of a move's own text with a condition, a chance or a random pick (engine/move-text.ts: rules).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { PlannerAction } from '../src/domain/battle-state.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { commitAction, defaultSelection, previewAction, startSession, type BattleSession, type Builds } from '../src/engine/battle-session.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { readMoveText } from '../src/engine/move-text.js';

const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const lookup = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));
const find = (name: RegExp) => pairs.find((pair) => name.test(pair.displayName))!;
const quiet = pairs.filter((p) => p.syncMove && !p.forms && p.moves.some((m) => m.basePower > 0)
  && !p.passiveSkillIds.some((id) => /all-allies|any-ally|all allied|opposing/.test(JSON.stringify(lookup.passives.get(id))))).slice(0, 2);
/** The pair's own passives are left out: these tests are about the move alone. */
const battle = (pair: StructuredPair, setup: { conditions?: string[]; opponents?: 1 | 2 | 3; field?: string } = {}): BattleSession => {
  const s = startSession({ lookup, builds: [pair, ...quiet].map((p): PairBuildSelection => ({ pair: { ...p, passiveSkillIds: [] }, moveLevel: 5, selectedGridCellIds: [],
    gear: { attack: 0, specialAttack: 0 } })) as Builds, enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, conditions: setup.conditions ?? [] },
  enemyHp: [1e6, 1e6, 1e6], opponentCount: setup.opponents ?? 1, weaknessTypeId: 1, syncCountdown: 9, syncBuffRanks: 0, enforceGauge: false,
  ...(setup.field ? { initialFields: [{ kind: 'weather', id: setup.field, side: 'allies', remainingActions: null }] } : {}) });
  return s;
};
const action = (s: BattleSession, label: RegExp): PlannerAction => s.actions.find((a) => a.actorPairId === s.builds[0].pair.id && label.test(a.label))!;
const use = (s: BattleSession, label: RegExp, pick: (label: string) => boolean = () => false): BattleSession => {
  const preview = previewAction(s, action(s, label));
  return commitAction(s, preview, { selected: [...defaultSelection(preview), ...preview.outcomes.filter((o) => o.optional && pick(o.label)).map((o) => o.id)] });
};
const own = (s: BattleSession) => s.battle.pairStates[s.builds[0].pair.id]!;

test('a condition on the weather, and "instead" adds only what is missing', () => {
  const lyra = find(/^Lyra & Chikorita/);
  assert.equal(own(use(battle(lyra), /Sunny Side Up/)).attackRank, 1);
  assert.equal(own(use(battle(lyra, { field: 'sun' }), /Sunny Side Up/)).attackRank, 2);
});

test('"If the remaining MP for the user’s Sunny Day is one or more" uses that MP, and its list stops with it', () => {
  const juliana = find(/^Juliana & Koraidon/);
  let s = battle(juliana);
  for (const [uses, next] of [[1, 2], [2, 2], [3, 0]] as const) {
    s = use(s, /^S Collision Course/);
    const left = own(s).remainingUses['241'];
    if (left === undefined || uses > 2 && left > 0) assert.fail(`Sunny Day MP after ${uses}: ${left}`);
    assert.equal(own(s).physicalMovesUpNext, next, `use ${uses}`);
  }
});

test('Lurantis: the MP left picks one of the lists, and spending it does not make the "zero" line true', () => {
  const s = battle(find(/^Erika +\(Palentine's 2025\)/));
  const preview = previewAction(s, action(s, /Energy Ball/));
  assert.ok(!preview.outcomes.some((o) => /10%/.test(o.label)));
  const after = use(s, /Energy Ball/);
  assert.equal(own(after).remainingUses['18501'], 0);
  assert.equal(after.enemies[0]!.specialDefenseRank, -3);
  assert.ok(previewAction(after, action(after, /Energy Ball/)).outcomes.some((o) => /10%/.test(o.label)));
});

test('Drill Run gives back double the ranks it used, once', () => {
  const s = battle(find(/^Sabi & Rhyperior/));
  own(s).physicalMovesUpNext = 3;
  const once = use(s, /Drill Run/);
  assert.equal(own(once).physicalMovesUpNext, 6);
  assert.equal(own(use(once, /Drill Run/)).physicalMovesUpNext, 0);
});

test('"for each hit" counts the picked hits', () => {
  const s = battle(find(/^Serena +\(Anniversary 2026\)/));
  const ready = use(s, new RegExp(`^${s.actions.find((a) => a.actorPairId === s.builds[0].pair.id && !a.requiresPriorActions && a.kind !== 'sync')!.label}`));
  assert.equal(own(use(ready, /Water Shuriken/)).physicalMovesUpNext, 2, 'at least two hits');
  assert.equal(own(use(ready, /Water Shuriken/, (label) => /Hits: 5$/.test(label))).physicalMovesUpNext, 5);
});

test('random picks: nothing until picked, one pick for each enemy the move hits', () => {
  const s = battle(find(/^Lacey & Granbull/), { opponents: 3 });
  s.battle.fields.push({ kind: 'effect', id: 'Move Gauge Acceleration', side: 'allies', remainingActions: null });
  const outcomes = previewAction(s, action(s, /^Love Dazzling Gleam/)).outcomes.filter((o) => /Random/.test(o.label));
  assert.equal(new Set(outcomes.map((o) => o.group)).size, 18, 'six for each of three enemies');
  assert.equal(use(s, /^Love Dazzling Gleam/).enemies[0]!.specialDefenseRank, 0);
  const picked = use(s, /^Love Dazzling Gleam/, (label) => label.includes(`(${s.enemies[1]!.label})`) && /Random [12]\/6.*Sp\. Def/.test(label));
  assert.deepEqual(picked.enemies.map((e) => e.specialDefenseRank), [0, -2, 0]);
});

test('what the text leaves open stays unread', () => {
  assert.equal(readMoveText('The smaller the user’s percentage of remaining HP, the more it raises the user’s Sp. Atk (can be raised by up to six stat ranks maximum).').unread.length, 1);
  assert.equal(readMoveText('Reduces the user’s sync move countdown by two when the target has a sync buff.').unread.length, 1);
  assert.deepEqual(readMoveText('If the moon is full, grants all of the following effects: Raises the user’s Attack by one stat rank.').effects, []);
});

test('I’ll Tell You! restores Almighty Air Slash once Pidgeot has Mega Evolved, never above its one use', () => {
  const blue = find(/^Arc Suit Blue & Pidgeot/);
  let s = battle(blue);
  const slash = String(blue.inBattleMoves![0]!.move.id), left = () => own(s).remainingUses[slash];
  own(s).specialAttackRank = 1; // Almighty Air Slash needs a raised Sp. Atk.
  s.battle.syncCountdown = 0;
  s = use(s, /^Blue Beyond/);
  s = use(s, /^Almighty Air Slash/);
  assert.equal(left(), 0);
  s = use(s, /^I’ll Tell You!/);
  assert.equal(left(), 1);
  s = use(s, /^Almighty Air Slash/);
  assert.equal(left(), 0, 'a second use, then no more');
  // Before Mega Evolution, or with the use still there, nothing is gained.
  s = use(battle(blue), /^I’ll Tell You!/);
  s.battle.syncCountdown = 0;
  own(s).specialAttackRank = 1;
  s = use(s, /^Blue Beyond/);
  s = use(s, /^Almighty Air Slash/);
  assert.equal(left(), 0);
  // The rule itself needs the Mega form.
  const early = battle(blue);
  own(early).remainingUses[slash] = 0;
  assert.equal(own(use(early, /^I’ll Tell You!/)).remainingUses[slash], 0);
});

test('moves restore the buddy move or the quick moves; a restore with an unknown condition is reported', () => {
  const restores = (description: string) => {
    const text = readMoveText(description);
    return { effects: text.rules.flatMap((rule) => rule.effects), unread: text.unread.length };
  };
  assert.deepEqual(restores('If the user’s Scizor has Mega Evolved, also restores one MP of its buddy move.'),
    { effects: [{ kind: 'restore-mp', move: 'buddy', amount: 1 }], unread: 0 });
  assert.deepEqual(restores('Restores three MP of the user’s moves that have the quick move effect tag.'),
    { effects: [{ kind: 'restore-mp', move: 'quick-moves', amount: 3 }], unread: 0 });
  assert.deepEqual(restores('Restores one MP of the user’s buddy move when the target does not have a sync buff.'), { effects: [], unread: 1 });
  assert.deepEqual(restores('Restores one MP for this move when you have two or more Pokémon on your team.'), { effects: [], unread: 1 });
});
