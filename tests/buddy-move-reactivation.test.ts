// "Activation Condition: When your team's sync pair uses a sync move one time. Deactivation Condition: When this move is used."
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { startSession, type Builds, type SessionSetup } from '../src/engine/battle-session.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { moveActive } from '../src/engine/move-activation.js';
import { replay } from '../src/search/rotation-search.js';

const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const lookup = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));

test('syncs while Precious Make It Rain is already active are not saved up for a second use', () => {
  const builds = ['136|1000', '204|0990', '084|0025|2'].map((id) => ({ pair: pairs.find((pair) => pair.trackerPairId === id)!, level: 200, potential: 20, moveLevel: 5, superawakeningLevel: 0,
    luckySkillId: null, selectedGridCellIds: [], isEx: true, exRoleUnlocked: true, gear: { attack: 0, specialAttack: 0 } })) as unknown as Builds;
  let session = startSession({ builds, lookup, opponentCount: 3, weaknessTypeId: 17, syncCountdown: 0, syncBuffRanks: 0, enforceGauge: false,
    enemy: { defense: 83, specialDefense: 83, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} } } as SessionSetup);
  const move = (name: string) => session.actions.find((action) => action.label === name)!, precious = move('Precious Make It Rain');
  const sync = (name: string) => { session = replay({ ...session, battle: { ...session.battle, syncCountdown: 0 } }, [move(name)]); };
  assert.equal(moveActive(session, precious), false);
  sync('Super Tough Steel Beam from the Future');
  sync('King’s Golden Authority Make It Rain');
  assert.equal(moveActive(session, precious), true);
  session = replay(session, [precious]);
  assert.equal(moveActive(session, precious), false);
  sync('King’s Golden Authority Make It Rain');
  assert.equal(moveActive(session, precious), true);
});
