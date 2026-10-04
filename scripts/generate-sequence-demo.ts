import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { PlannerAction } from '../src/domain/battle-state.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import { initialBattleState } from '../src/engine/battle-state.js';
import { renderSequenceHtml } from '../src/report/sequence-html.js';
import { replaySequence } from '../src/search/replay-sequence.js';

const pairNames = new Map([
  ['florian', 'Florian & Ogerpon'], ['urbain', 'Urbain & Meganium'], ['ball', 'Sygna Suit Ball Guy & Electrode'],
]);
const actions: PlannerAction[] = [
  { id: 'ball-sync', label: 'High-Velocity Electro Ball', actorPairId: 'ball', kind: 'sync', gaugeCost: 0,
    damageCategory: 'special', syncRoles: ['field', 'sprint'], syncField: { kind: 'terrain', id: 'Grassy Terrain', side: 'allies', remainingActions: null }, effects: [] },
  { id: 'kalos-analysis', label: 'Kalos Analysis', actorPairId: 'urbain', kind: 'trainer-move', gaugeCost: 0, maximumUses: 2,
    effects: [{ kind: 'grant-next', next: 'special', ranks: 1, target: 'all-allies' },
      { kind: 'apply-field', field: { kind: 'circle', id: 'Kalos Circle (Special)', side: 'allies', remainingActions: null } }] },
  { id: 'energy-ball', label: 'Energy Ball', actorPairId: 'ball', kind: 'move', damageCategory: 'special', gaugeCost: 0, effects: [] },
  { id: 'lush', label: 'Lush Ivy Cudgel', actorPairId: 'florian', kind: 'move', damageCategory: 'physical', gaugeCost: 0, maximumUses: 1, effects: [] },
];
const mechanics = new Map<string, readonly TypedMechanic[]>([
  ['florian', [{ kind: 'ally-attack-next', physical: 1, special: 0, sync: 2 }]],
  ['urbain', [{ kind: 'circle-applies-damage-reduction', circle: 'Kalos Circle (Special)', physical: true, special: true }]],
]);
const initial = { ...initialBattleState([...pairNames.keys()]), syncCountdown: 0 };
const damage = new Map([['ball-sync', 240_000], ['energy-ball', 65_000], ['lush', 410_000]]);
const steps = replaySequence(initial, actions, mechanics,
  (_before, action, _after, accumulated) => accumulated + (damage.get(action.id) ?? 0), actions);
const html = renderSequenceHtml(steps, {
  title: 'Grass 3v3 sequence viewer',
  subtitle: 'Visual format preview — action damage values are illustrative.',
  pairNames,
  warnings: ['This preview demonstrates the report UI; it is not an optimized or exact Damage Challenge result.'],
});
const directory = resolve('reports');
await mkdir(directory, { recursive: true });
await writeFile(resolve(directory, 'sequence-demo.html'), html);
console.log(resolve(directory, 'sequence-demo.html'));
