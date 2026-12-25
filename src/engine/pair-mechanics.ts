import type { TypedMechanic } from '../domain/mechanics.js';
import type { PairBuildSelection } from '../domain/scenario.js';
import type { MechanicsLookup } from './scenario.js';
import { superawakeningBonuses } from './superawakening.js';
import { activeGridCells } from './grid.js';
import { pairInForm } from './forms.js';

/** Kinds that carry their own optional move id; every other kind a grid cell adds to one move gets `onlyMove`. */
const BY_MOVE_ID = new Set<TypedMechanic['kind']>(['move-gauge-refresh', 'mp-refresh', 'move-success-self-stat', 'attack-success-target-stat',
  'attack-success-free-move-next', 'first-status-move-countdown', 'first-status-self-stat', 'first-mp-exhaustion', 'first-move-mp-restore',
  'move-success-field', 'first-status-opponent-effects']);

export function mechanicsForBuild(build: PairBuildSelection, lookup: MechanicsLookup): TypedMechanic[] {
  const mechanics = [...build.pair.passiveSkillIds, ...(build.luckySkillId ? [build.luckySkillId] : [])]
    .flatMap((id) => lookup.passives.get(id) ?? []);
  mechanics.push(...superawakeningBonuses(build).passiveSkillIds.flatMap((id) => lookup.passives.get(id) ?? []));
  for (const cell of activeGridCells(build.pair, build.selectedGridCellIds, build.moveLevel)) {
    const grid = lookup.gridAbilities.get(cell.abilityId);
    if (!grid) continue;
    mechanics.push(grid);
    if (grid.kind === 'passive-reference' || grid.kind === 'additional-move-effect') {
      mechanics.push(...(lookup.passives.get(grid.passiveSkillId) ?? []).map((mechanic): TypedMechanic =>
        grid.kind !== 'additional-move-effect' ? mechanic
          : BY_MOVE_ID.has(mechanic.kind) ? { ...mechanic, moveId: grid.moveId } as TypedMechanic : { ...mechanic, onlyMove: grid.moveId }));
    }
  }
  return mechanics;
}

/**
 * Each pair's mechanics. A pair with in-battle forms also carries a form-mechanics entry with every other form's
 * mechanics (same build, that form's passives); the engine switches to them when the pair changes form.
 */
export function mechanicsByTeam(
  builds: readonly PairBuildSelection[],
  lookup: MechanicsLookup,
): ReadonlyMap<string, readonly TypedMechanic[]> {
  return new Map(builds.map((build) => {
    const base = mechanicsForBuild(build, lookup);
    const forms = (build.pair.forms ?? []).filter((form) => form.name !== build.pair.baseForm);
    if (!forms.length) return [build.pair.id, base];
    const entry: TypedMechanic = { kind: 'form-mechanics', baseForm: build.pair.baseForm ?? '(base)',
      forms: forms.map((form) => ({ name: form.name, kind: form.kind, mechanics: mechanicsForBuild({ ...build, pair: pairInForm(build.pair, form.name) }, lookup) })) };
    return [build.pair.id, [...base, entry]];
  }));
}
