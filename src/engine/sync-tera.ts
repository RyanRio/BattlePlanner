import type { TypedMechanic } from '../domain/mechanics.js';
import type { PairBuildSelection } from '../domain/scenario.js';

/** Verified effects of Drayton's automatic entry Sync Terastallization.
 * Source: https://pokemonmasters-game.com/en-US/announcements/Other_8030_5W_1
 * The base Trainer export omits the separate effects granted on Sync Tera.
 * Keep these pair-specific: Debut: Dragon S-Tera is shared by other pairs.
 */
export function syncTeraEntryMechanics(build: PairBuildSelection): TypedMechanic[] {
  if (build.pair.id !== '10360000000' || !build.pair.passiveSkillIds.includes(33011501)) return [];
  return [
    { kind: 'entry-field', field: { kind: 'circle', id: 'Paldea Circle (Special)' }, extensionSeconds: 0 },
    { kind: 'entry-self-stat', stat: 'specialAttack', ranks: 4 },
    { kind: 'entry-self-stat', stat: 'criticalRate', ranks: 3 },
  ];
}
