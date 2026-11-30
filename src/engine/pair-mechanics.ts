import type { TypedMechanic } from '../domain/mechanics.js';
import type { PairBuildSelection } from '../domain/scenario.js';
import type { MechanicsLookup } from './scenario.js';
import { superawakeningBonuses } from './superawakening.js';
import { activeGridCells } from './grid.js';
import { syncTeraEntryMechanics } from './sync-tera.js';

export function mechanicsForBuild(build: PairBuildSelection, lookup: MechanicsLookup): TypedMechanic[] {
  const mechanics = [...build.pair.passiveSkillIds, ...(build.luckySkillId ? [build.luckySkillId] : [])]
    .flatMap((id) => lookup.passives.get(id) ?? []);
  mechanics.push(...superawakeningBonuses(build).passiveSkillIds.flatMap((id) => lookup.passives.get(id) ?? []));
  mechanics.push(...syncTeraEntryMechanics(build));
  for (const cell of activeGridCells(build.pair, build.selectedGridCellIds, build.moveLevel)) {
    const grid = lookup.gridAbilities.get(cell.abilityId);
    if (!grid) continue;
    mechanics.push(grid);
    if (grid.kind === 'passive-reference' || grid.kind === 'additional-move-effect') {
      mechanics.push(...(lookup.passives.get(grid.passiveSkillId) ?? []).map((mechanic) =>
        grid.kind === 'additional-move-effect' && (mechanic.kind === 'move-gauge-refresh' || mechanic.kind === 'mp-refresh' || mechanic.kind === 'move-success-self-stat'
          || mechanic.kind === 'attack-success-target-stat' || mechanic.kind === 'attack-success-free-move-next' || mechanic.kind === 'first-status-move-countdown' || mechanic.kind === 'first-status-self-stat' || mechanic.kind === 'first-mp-exhaustion' || mechanic.kind === 'first-move-mp-restore'
          || mechanic.kind === 'move-success-field' || mechanic.kind === 'first-status-opponent-effects')
          ? { ...mechanic, moveId: grid.moveId } : mechanic));
    }
  }
  return mechanics;
}

export function mechanicsByTeam(
  builds: readonly PairBuildSelection[],
  lookup: MechanicsLookup,
): ReadonlyMap<string, readonly TypedMechanic[]> {
  return new Map(builds.map((build) => [build.pair.id, mechanicsForBuild(build, lookup)]));
}
