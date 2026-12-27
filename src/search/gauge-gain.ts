// Move gauge a team gets back from its own passives. The battle engine leaves these passives out on purpose (they do no damage), but a
// rotation search with a gauge limit needs them: without them an attack that costs four slots and returns two counts as four, and
// teams built on such attacks come out far too low. Opt-in through RotationSearchOptions.gaugeGain.
import type { PlannerAction } from '../domain/battle-state.js';
import type { PairBuildSelection } from '../domain/scenario.js';
import type { StructuredPair } from '../domain/structured-pair.js';
import type { BattleSession } from '../engine/battle-session.js';
import { activeGridCells } from '../engine/grid.js';
import { superawakeningBonuses } from '../engine/superawakening.js';
import type { MechanicsLookup } from '../engine/scenario.js';

export interface GaugeGain {
  /** Slots back on average: a 40% chance of one slot counts as 0.4. */
  slots: number;
  /** Pairs whose next move is free (guaranteed effects only). */
  freeNext: string[];
}
export type GaugeGainOf = (before: BattleSession, action: PlannerAction) => GaugeGain;

type Trigger = 'move' | 'attack' | 'status-move' | 'trainer-move' | 'sync' | 'entry';
interface Rule {
  on: Trigger;
  /** Average slots; `perAlly`: for each pair of the team. */
  slots?: number;
  perAlly?: boolean;
  free?: 'user' | 'team';
  /** An opponent that is hit must have one of these (lower case). */
  against?: readonly string[];
  circle?: boolean;
  /** This field must be up, an EX one counts too (Grassy Terrain). */
  field?: string;
  /** Only while the zone is of this type. */
  zone?: string;
  /** Once per battle. */
  first?: boolean;
  /** "When its attack move hits": for each opponent hit, and each hit of a Multistrike move. */
  perHit?: true;
  /** A grid cell's effect that only this move has. */
  moveId?: number;
}
const STATUS = ['paralyzed', 'poisoned', 'badly poisoned', 'burned', 'frozen', 'asleep'];
const INTERFERED = ['flinching', 'confused', 'trapped'];

/** By passive id, from the passive's text. Chances are averages. Critical hits, weather, terrain, damage fields and faster charging are not listed. */
const RULES: Readonly<Record<number, Rule>> = {
  12020101: { on: 'move', slots: 0.2 }, 12020102: { on: 'move', slots: 0.3 }, 12020103: { on: 'move', slots: 0.4 },
  12020104: { on: 'move', slots: 0.5 }, 12020105: { on: 'move', slots: 0.6 }, 12020109: { on: 'move', slots: 1 },
  12020206: { on: 'sync', slots: 6 }, 12020502: { on: 'sync', slots: 2, perAlly: true },
  12020604: { on: 'move', slots: 0.5, perAlly: true }, 12020609: { on: 'move', slots: 1, perAlly: true },
  12021005: { on: 'attack', slots: 0.6 }, 12021009: { on: 'attack', slots: 1 }, 12021105: { on: 'move', slots: 0.6 },
  12021501: { on: 'status-move', slots: 1 }, 12021502: { on: 'status-move', slots: 2 }, 12021504: { on: 'status-move', slots: 4 },
  12021901: { on: 'attack', slots: 0.2, perHit: true }, 12021902: { on: 'attack', slots: 0.3, perHit: true }, 12021903: { on: 'attack', slots: 0.4, perHit: true },
  12021904: { on: 'attack', slots: 0.5, perHit: true }, 12021909: { on: 'attack', slots: 1, perHit: true },
  12022004: { on: 'attack', slots: 1, against: ['confused'] }, 12022009: { on: 'attack', slots: 2, against: ['confused'] },
  12022809: { on: 'attack', slots: 1, against: ['confused'] }, 12022909: { on: 'attack', slots: 1, against: ['poisoned', 'badly poisoned'] },
  12022509: { on: 'attack', slots: 2, against: ['restrained'] },
  18117209: { on: 'move', slots: 2 },
  17043101: { on: 'entry', free: 'user' }, 17043201: { on: 'sync', free: 'user' }, 17044109: { on: 'move', free: 'user' }, 17044809: { on: 'attack', free: 'user' },
  17046509: { on: 'move', free: 'user' }, 17047201: { on: 'sync', free: 'team', first: true }, 17066009: { on: 'sync', free: 'team' },
  17060709: { on: 'status-move', free: 'user' }, 17061409: { on: 'attack', free: 'user', against: ['poisoned', 'badly poisoned'] },
  17064009: { on: 'attack', free: 'user', against: ['paralyzed'] }, 17066909: { on: 'attack', free: 'user', against: ['restrained'] },
  17067809: { on: 'attack', free: 'user', against: STATUS }, 17073209: { on: 'attack', free: 'user', circle: true },
  17068109: { on: 'trainer-move', free: 'team' }, 17046309: { on: 'trainer-move', free: 'user' }, 17078109: { on: 'attack', free: 'user', field: 'Grassy Terrain' },
  17076309: { on: 'attack', free: 'user', zone: 'Steel Zone' }, 17079009: { on: 'attack', free: 'user', zone: 'Ground Zone' },
  17087509: { on: 'attack', free: 'user', zone: 'Fighting Zone' }, 17098109: { on: 'attack', free: 'user', zone: 'Ice Zone' },
  17080909: { on: 'attack', free: 'user', against: ['burned'] }, 17082709: { on: 'move', free: 'team' }, 17086609: { on: 'attack', free: 'user', against: INTERFERED },
};

/** Free moves that the move's own text gives without a condition ("Applies the Free Move Next effect to all allied sync pairs."). */
function freeByMove(pair: StructuredPair, action: PlannerAction, team: readonly string[]): string[] {
  const id = Number(action.id.split('@')[0]);
  const move = pair.moves.find((entry) => entry.id === id) ?? pair.inBattleMoves?.find((entry) => entry.move.id === id)?.move;
  const target = /(?:^|\. |\n)Applies the Free Move Next effect to (the user|an ally|all allied sync pairs)\./.exec((move?.description ?? '').replaceAll('\u00a0', ' '))?.[1];
  if (!target) return [];
  if (target === 'all allied sync pairs') return [...team];
  return [target === 'the user' ? pair.id : action.targetPairId ?? pair.id];
}

function rulesOf(build: PairBuildSelection, lookup: MechanicsLookup, parts: ReadonlyMap<number, readonly number[]>): Rule[] {
  const found: Array<{ id: number; moveId?: number }> = [...build.pair.passiveSkillIds, ...superawakeningBonuses(build).passiveSkillIds].map((id) => ({ id }));
  for (const cell of activeGridCells(build.pair, build.selectedGridCellIds, build.moveLevel)) {
    const grid = lookup.gridAbilities.get(cell.abilityId);
    if (grid?.kind === 'passive-reference') found.push({ id: grid.passiveSkillId });
    if (grid?.kind === 'additional-move-effect') found.push({ id: grid.passiveSkillId, moveId: grid.moveId });
  }
  const rules: Rule[] = [];
  for (const { id, moveId } of found) {
    const rule = RULES[id];
    if (rule) rules.push(moveId === undefined ? rule : { ...rule, moveId });
    found.push(...(parts.get(id) ?? []).map((part) => ({ id: part, ...(moveId === undefined ? {} : { moveId }) })));
  }
  return rules;
}

/** `passives`: the catalog's records, for the passives a compound passive consists of. */
export function gaugeGains(lookup: MechanicsLookup, passives: ReadonlyArray<{ id: number; childIds?: readonly number[] }>): GaugeGainOf {
  const parts = new Map(passives.map((passive) => [passive.id, passive.childIds ?? []]));
  const known = new WeakMap<PairBuildSelection, Rule[]>();
  const rulesFor = (build: PairBuildSelection) => {
    if (!known.has(build)) known.set(build, rulesOf(build, lookup, parts));
    return known.get(build)!;
  };
  return (before, action) => {
    const gain: GaugeGain = { slots: 0, freeNext: [] };
    const team = before.builds.map((build) => build.pair.id);
    const actor = before.builds.find((build) => build.pair.id === action.actorPairId)!;
    const state = before.battle.pairStates[actor.pair.id]!;
    const conditions = before.enemies.flatMap((enemy) => enemy.fainted ? [] : enemy.conditions.map((condition) => condition.toLowerCase()));
    for (const rule of rulesFor(actor)) {
      const happens = rule.on === 'sync' ? action.kind === 'sync'
        : rule.on === 'trainer-move' ? action.kind === 'trainer-move'
        : action.kind === 'move' && (rule.on === 'move' || (rule.on === 'attack' ? Boolean(action.damageCategory) : rule.on === 'status-move' && !action.damageCategory));
      if (!happens || (rule.first && state.syncsUsed > 0)) continue;
      if (rule.moveId !== undefined && rule.moveId !== Number(action.id.split('@')[0])) continue;
      if (rule.against && !rule.against.some((condition) => conditions.includes(condition))) continue;
      if (rule.circle && !before.battle.fields.some((field) => field.kind === 'circle')) continue;
      if (rule.field && !before.battle.fields.some((field) => field.id.endsWith(rule.field!))) continue;
      if (rule.zone && !before.battle.fields.some((field) => field.kind === 'zone' && field.id === rule.zone)) continue;
      const hits = rule.perHit ? (action.moveTarget === 'OpponentAll' ? before.enemies.filter((enemy) => !enemy.fainted).length : 1) * (action.multistrike?.min ?? 1) : 1;
      gain.slots += (rule.slots ?? 0) * (rule.perAlly ? team.length : 1) * hits;
      if (rule.free) gain.freeNext.push(...(rule.free === 'team' ? team : [actor.pair.id]));
    }
    // Trainer moves too, such as Arc Suit Brock's Rock-Hard Bond!.
    if (action.kind !== 'sync') gain.freeNext.push(...freeByMove(actor.pair, action, team));
    return gain;
  };
}

/** Pairs that enter the battle with a free move. */
export function freeOnEntry(session: BattleSession, lookup: MechanicsLookup, passives: ReadonlyArray<{ id: number; childIds?: readonly number[] }>): string[] {
  const parts = new Map(passives.map((passive) => [passive.id, passive.childIds ?? []]));
  return session.builds.filter((build) => rulesOf(build, lookup, parts).some((rule) => rule.on === 'entry')).map((build) => build.pair.id);
}
