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

const pairData = JSON.parse(await readFile(resolve('data/normalized/structured-pairs.json'), 'utf8')) as { pairs: StructuredPair[] };
const mechanics = await loadMechanicsCatalog(resolve('data/normalized/mechanics-catalog.json'));
const config = await loadScenarioConfig(resolve('config/grass-3v3.json'));
const pair = (name: string) => pairData.pairs.find((entry) => entry.displayName === name)
  ?? (() => { throw new Error(`Missing pair: ${name}`); })();
const build = (entry: StructuredPair): PairBuildSelection => buildFromConfig(entry, pairData.pairs, config);

const florian = pair('Florian  (Anniversary 2026) & Ogerpon');
const urbain = pair('Urbain & Meganium');
const ballGuy = pair('Sygna Suit  Ball Guy & Electrode');
const candidates = [
  pair('Gloria  (Anniversary 2025) & Cinderace'),
  pair('Drayton & Archaludon'),
];
const teams: StructuredPair[][] = [
  [florian, ballGuy, urbain],
  ...candidates.map((candidate) => [florian, ballGuy, candidate]),
  ...candidates.map((candidate) => [urbain, ballGuy, candidate]),
];

const enemy = { defense: 83, specialDefense: 83, defenseRank: 0, specialDefenseRank: 0,
  typeRebuffRanks: {}, statReductionMitigation: 0.5 };
const results = teams.map((members) => {
  const builds = members.map(build) as [PairBuildSelection, PairBuildSelection, PairBuildSelection];
  const actions = actionsForBuilds(builds);
  const byTeam = mechanicsByTeam(builds, mechanics);
  let initial = { ...initialBattleState(members.map((entry) => entry.id)), enforceGauge: config.battle.enforceGauge };
  initial = applyTeamEntryMechanics(initial, builds.map((entry) => ({ pairId: entry.pair.id,
    themes: entry.pair.teamSkills.map((skill) => skill.theme), mechanics: [...(byTeam.get(entry.pair.id) ?? [])] })));
  const context: ActionDamageContext = { builds, mechanics, enemy, weaknessTypeId: 5, opponentCount: 3 };
  const search = searchActionSequences(initial, actions, byTeam, () => 0, {
    maxActions: config.battle.maxActions, beamWidth: Math.min(config.battle.beamWidth, 3_000), scoreTransition: maximumDamageTransition(context),
  });
  return { members, builds, actions, byTeam, initial, context, search };
}).sort((a, b) => b.search.score - a.search.score);

const top = results[0]!;
const steps = replaySequence(top.initial, top.search.actions, top.byTeam, maximumDamageTransition(top.context), top.actions);
const pairNames = new Map(top.members.map((entry) => [entry.id, entry.displayName]));
await mkdir(resolve('reports'), { recursive: true });
await writeFile(resolve('reports/grass-3v3-partner-ranking.json'), JSON.stringify(results.map((result) => ({
  team: result.members.map((entry) => entry.displayName), score: result.search.score,
  exploredStates: result.search.exploredStates, pruned: result.search.pruned,
  sequence: result.search.actions.map((action) => ({ label: action.label, actorPairId: action.actorPairId, targetPairId: action.targetPairId ?? null })),
})), null, 2));
await writeFile(resolve('reports/grass-3v3-best-partner-sequence.html'), renderSequenceHtml(steps, {
  title: 'Grass 3v3 initial partner benchmark',
  subtitle: `${top.members.map((entry) => entry.displayName).join(' + ')} — score ${top.search.score.toLocaleString()}`,
  pairNames,
  warnings: [
    'Initial candidate benchmark only; this is not yet an all-pairs search.',
    `${config.battle.maxActions}-action, beam-pruned optimization using config/grass-3v3.json build and gear overrides.`,
    'Animation time, enemy debuffs applied during the sequence, some activation conditions, and unsupported passives are not yet scored.',
  ],
}));
for (const result of results) console.log(`${result.search.score}\t${result.members.map((entry) => entry.displayName).join(' + ')}`);
console.log(`Best sequence: ${top.search.actions.map((action) => action.label).join(' -> ')}`);
