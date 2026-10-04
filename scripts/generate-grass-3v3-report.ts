import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { buildFromConfig, loadScenarioConfig } from '../src/config/scenario-config.js';
import { actionsForBuilds, maximumDamageTransition, type ActionDamageContext } from '../src/engine/action-damage.js';
import { applyTeamEntryMechanics, initialBattleState } from '../src/engine/battle-state.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { mechanicsByTeam } from '../src/engine/pair-mechanics.js';
import { renderSequenceHtml } from '../src/report/sequence-html.js';
import { replaySequence } from '../src/search/replay-sequence.js';
import { searchActionSequences } from '../src/search/sequence-search.js';

const pairsData = JSON.parse(await readFile(resolve('data/normalized/structured-pairs.json'), 'utf8')) as { pairs: StructuredPair[] };
const mechanics = await loadMechanicsCatalog(resolve('data/normalized/mechanics-catalog.json'));
const config = await loadScenarioConfig(resolve('config/grass-3v3.json'));
const build = (name: string): PairBuildSelection => buildFromConfig(
  pairsData.pairs.find((pair) => pair.displayName === name)!, pairsData.pairs, config,
);
const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [
  build('Florian  (Anniversary 2026) & Ogerpon'), build('Urbain & Meganium'), build('Sygna Suit  Ball Guy & Electrode'),
];
const allActions = actionsForBuilds(builds);
const byTeam = mechanicsByTeam(builds, mechanics);
let initial = { ...initialBattleState(builds.map((entry) => entry.pair.id)), enforceGauge: config.battle.enforceGauge };
initial = applyTeamEntryMechanics(initial, builds.map((entry) => ({
  pairId: entry.pair.id,
  themes: entry.pair.teamSkills.map((skill) => skill.theme),
  mechanics: [...(byTeam.get(entry.pair.id) ?? [])],
})));
const context: ActionDamageContext = {
  builds, mechanics, weaknessTypeId: 5, opponentCount: 3,
  enemy: { defense: 83, specialDefense: 83, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, statReductionMitigation: 0.5 },
};
const search = searchActionSequences(initial, allActions, byTeam, () => 0, {
  maxActions: config.battle.maxActions,
  beamWidth: config.battle.beamWidth,
  scoreTransition: maximumDamageTransition(context),
});
const sequence = search.actions;
const steps = replaySequence(initial, sequence, byTeam, maximumDamageTransition(context), allActions);
const pairNames = new Map(builds.map((entry) => [entry.pair.id, entry.pair.displayName]));
const html = renderSequenceHtml(steps, {
  title: 'Grass 3v3 Damage Challenge replay',
  subtitle: `Florian + Urbain + Sygna Suit Ball Guy — ${config.battle.maxActions}-action beam search; ${search.exploredStates.toLocaleString()} states explored.`,
  pairNames,
  warnings: [
    `This is a ${search.pruned ? 'beam-pruned' : 'exhaustive'} action-count optimization, not yet a real-time 180-second optimization.`,
    ...builds.map((build) => `${build.pair.displayName}: ${build.moveLevel}/5, ${build.selectedGridCellIds.length} grid cells, `
      + `Atk gear ${build.gear.attack}, Sp. Atk gear ${build.gear.specialAttack}, move ${build.gear.moveDamagePercent ?? 0}%, sync ${build.gear.syncDamagePercent ?? 0}%.`),
    `Gauge enforcement: ${config.battle.enforceGauge ? 'on' : 'off'}.`,
    'Move animation time, some activation conditions, selected grids, and unsupported passives are not yet scored.',
  ],
});
await mkdir(resolve('reports'), { recursive: true });
const output = resolve('reports/grass-3v3-current-sequence.html');
await writeFile(output, html);
console.log(output);
console.log(`Score: ${search.score}; explored: ${search.exploredStates}; sequence: ${sequence.map((action) => action.label).join(' -> ')}`);
