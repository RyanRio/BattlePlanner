import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { mechanicsForBuild } from '../src/engine/pair-mechanics.js';
import { initialBattleState, applyTeamEntryMechanics } from '../src/engine/battle-state.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';

const passive = { id: 99052301, name: 'No Chance of Losing!', childIds: [15010103, 17085605],
  description: 'Reduces the user’s sync move countdown by three the first time it enters a battle each battle. Increases the user’s Sync Move ↑ Next effect by five ranks the first time it enters a battle each battle.' };

test('No Chance of Losing decodes both complete clauses and rejects partial variants', () => {
  const effects = decodeKnownDamagePassive(passive);
  assert.deepEqual(effects, [
    { kind: 'countdown-reduction', trigger: 'entry', ranks: 3, sourceName: passive.name },
    { kind: 'entry-next', next: 'sync', ranks: 5 },
  ]);
  assert.deepEqual(decodeKnownDamagePassive({ ...passive, id: 1 }), effects);
  for (const description of [passive.description.replace('by three', 'by two'),
    `${passive.description} Raises the user’s Attack by one stat rank.`]) {
    assert.equal(decodeKnownDamagePassive({ ...passive, description })[0]?.kind, 'unsupported');
    assert.equal(decodeKnownDamagePassive({ ...passive, id: 1, description })[0]?.kind, 'unsupported');
  }
});

test('Dawn actual automatic move-level-five tile applies three countdown and five sync next exactly once', async () => {
  const pairs = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')).pairs as StructuredPair[];
  const dawn = pairs.find((pair) => pair.trackerPairId === '094|0484')!;
  assert.ok(dawn);
  const lookup = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));
  const build = { pair: dawn, moveLevel: 5 as const, superawakeningLevel: 0 as const,
    selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  const effects = mechanicsForBuild(build, lookup);
  assert.equal(effects.filter((effect) => effect.kind === 'countdown-reduction' && effect.ranks === 3).length, 1);
  const team = [{ pairId: dawn.id, themes: [], mechanics: effects }];
  const battle = applyTeamEntryMechanics(initialBattleState([dawn.id]), team);
  assert.equal(battle.syncCountdown, 6);
  assert.equal(battle.pairStates[dawn.id]!.syncMoveUpNext, 5);
  const again = applyTeamEntryMechanics(battle, team);
  assert.equal(again.syncCountdown, 6);
  assert.equal(again.pairStates[dawn.id]!.syncMoveUpNext, 5);
  const locked = mechanicsForBuild({ ...build, moveLevel: 4 as const }, lookup);
  assert.equal(locked.some((effect) => effect.kind === 'countdown-reduction' && effect.ranks === 3), false);
});
