import type { AttackEvaluation, AttackScenario, EnemyDamageRule, ScenarioWarning } from '../domain/scenario.js';
import type { TypedMechanic } from '../domain/mechanics.js';
import type { ModifierCondition, SpecModifier } from '../domain/mechanic-spec.js';
import type { StructuredMove } from '../domain/structured-pair.js';
import { POKEMON_TYPES, STELLAR_TYPE_ID } from '../domain/pokemon-types.js';
import { namedTerrainTypeId } from './terrain.js';
import { calculateDamage } from './damage.js';
import { resolveMovePowerMultipliers } from './move-power-multiplier.js';
import { shiftedTypeId, targetProtectionBypasses } from './proc-chance.js';
import { multistrikeOf } from './multistrike.js';
import { decodeMoveBattleEffects, hasTag } from './decode-move-effects.js';
import { withLearnedMoves } from './learned-moves.js';
import { findPairMove, isSyncMove, isTeraMove } from './pair-moves.js';
import { resolveMoveTextPower } from './move-text-power.js';
import { activeGridCells, gridEnergyLimit, validateGridSelection } from './grid.js';
import { resolveTeamSkills } from './team-skills.js';
import { superawakeningBonuses } from './superawakening.js';
import { buildStats, formStatBonus } from './stats.js';
import { GEAR_STAT_LABELS, gearForAction } from './gear.js';

export interface MechanicsLookup {
  gridAbilities: ReadonlyMap<string, TypedMechanic>;
  passives: ReadonlyMap<number, TypedMechanic[]>;
}

/** "In a pinch" is HP at or below 25% (user-confirmed, December 14, 2026). */
const PINCH_HP_PERCENT = 25;
const ENEMY_RANK_KEYS = ['attackRank', 'defenseRank', 'specialAttackRank', 'specialDefenseRank', 'speedRank', 'accuracyRank',
  'evasivenessRank', 'criticalRateRank'] as const;
/** Status conditions and interference; "restrained" is its own condition (user-confirmed), so it is not in the list. */
const STATUS_OR_INTERFERENCE = new Set(['poisoned', 'badly poisoned', 'burned', 'paralyzed', 'asleep', 'frozen', 'flinching', 'confused', 'trapped']);

/** Multipliers from battle rules on the damage the enemy takes; ×0 when a rule negates the attack. */
function battleRuleMultipliers(rules: readonly EnemyDamageRule[], attack: { category: string; typeId: number; superEffective: boolean },
  targetConditions: readonly string[]): Array<{ label: string; value: number }> {
  return rules.flatMap((rule) => {
    switch (rule.kind) {
      case 'no-damage-from-category':
        return attack.category.toLowerCase() === rule.category ? [{ label: `Battle rule: no damage from ${rule.category} attacks`, value: 0 }] : [];
      case 'super-effective-only':
        return attack.superEffective || rule.exceptTypeIds?.includes(attack.typeId) ? []
          : [{ label: 'Battle rule: no damage from attacks that are not super effective', value: 0 }];
      case 'no-damage-unless-affected':
        return targetConditions.some((condition) => STATUS_OR_INTERFERENCE.has(condition.trim().toLowerCase())) ? []
          : [{ label: 'Battle rule: no damage while the target has no status condition or interference', value: 0 }];
      case 'super-effective-power-bonus': case 'cheer': return []; // additive: battleRulePowerBoosts
      default: throw new Error(`Unknown battle rule ${JSON.stringify(rule)}.`);
    }
  });
}

/** Power boosts from battle rules; they add to the attack's other boosts. */
function battleRulePowerBoosts(rules: readonly EnemyDamageRule[], superEffective: boolean): Array<{ label: string; value: number }> {
  return rules.flatMap((rule) => {
    if (rule.kind !== 'super-effective-power-bonus' && rule.kind !== 'cheer') return [];
    if (!Number.isFinite(rule.additive) || rule.additive <= 0) throw new Error(`A ${rule.kind === 'cheer' ? 'cheer' : 'super-effective power bonus'} must be a positive fraction.`);
    if (rule.kind === 'cheer') return [{ label: 'Cheer', value: rule.additive }];
    return superEffective ? [{ label: 'Battle rule: super-effective power', value: rule.additive }] : [];
  });
}

const rebuffMultiplier = (ranks: number): number => [1, 1.3, 1.5, 1.6][Math.max(0, Math.min(3, -ranks))] ?? 1;

function fieldMultiplier(move: StructuredMove, scenario: AttackScenario): Array<{ label: string; value: number }> {
  const result: Array<{ label: string; value: number }> = [];
  if (move.typeId === 2 && scenario.state.weather === 'sun') result.push({ label: scenario.state.weatherVariant === 'ex' ? 'EX Sun' : 'Sun', value: scenario.state.weatherVariant === 'ex' ? 3 : 1.5 });
  if (move.typeId === 3 && scenario.state.weather === 'rain') result.push({ label: scenario.state.weatherVariant === 'ex' ? 'EX Rain' : 'Rain', value: scenario.state.weatherVariant === 'ex' ? 3 : 1.5 });
  if (scenario.state.terrainTypeId === move.typeId) result.push({ label: scenario.state.terrainVariant === 'ex' ? 'EX Terrain' : 'Terrain', value: scenario.state.terrainVariant === 'ex' ? 3 : 1.5 });
  if (scenario.state.zoneTypeId === move.typeId) result.push({ label: scenario.state.zoneVariant === 'ex' ? 'EX Zone' : 'Zone', value: scenario.state.zoneVariant === 'ex' ? 3 : 1.5 });
  return result;
}

/** PoMaTools (app bundle, read 2026-12-25): power added by the total of all raised (lowered) stat ranks. */
const TOTAL_STAT_BOOSTS = {
  sync: [0, 0.07, 0.13, 0.2, 0.27, 0.33, 0.4, 0.47, 0.53, 0.6, 0.67, 0.73, 0.8, 0.87, 0.93, 1, 1.07, 1.13, 1.2],
  move: [0, 0.02, 0.05, 0.07, 0.1, 0.13, 0.15, 0.18, 0.2, 0.23, 0.26, 0.28, 0.31, 0.33, 0.36, 0.39, 0.41, 0.44, 0.46, 0.49, 0.52, 0.54, 0.57, 0.59, 0.62,
    0.65, 0.67, 0.7, 0.72, 0.75, 0.78, 0.8, 0.83, 0.85, 0.88, 0.91, 0.93, 0.96, 0.98, 1.01, 1.04, 1.06, 1.09, 1.1],
} as const;
/** PoMaTools: Sync Power Flux by move gauge slots. */
const GAUGE_SYNC_BOOSTS = [0, 0.16, 0.33, 0.5, 0.67, 0.84, 1] as const;

export function evaluateAttack(attack: AttackScenario, mechanics: MechanicsLookup): AttackEvaluation {
  const scenario = { ...attack, focal: withLearnedMoves(attack.focal) };
  const currentHPPercent = scenario.state.currentHPPercent ?? 100;
  if (!Number.isFinite(currentHPPercent) || currentHPPercent < 0 || currentHPPercent > 100) {
    throw new Error('User HP percentage must be finite and between 0 and 100.');
  }
  const warnings: ScenarioWarning[] = [];
  const team = [scenario.focal.pair, ...scenario.partners.map((partner) => partner.pair)];
  const rawMove = findPairMove(scenario.focal.pair, scenario.moveId);
  if (!rawMove) throw new Error(`Move ${scenario.moveId} is not available to ${scenario.focal.pair.displayName}.`);
  const isSync = isSyncMove(scenario.focal.pair, rawMove);
  const superawakening = superawakeningBonuses(scenario.focal);
  const hasTechSyncEffect = isSync && ((scenario.focal.isEx === true && scenario.focal.pair.roleId === 3)
    || (scenario.focal.exRoleUnlocked === true && scenario.focal.pair.exRoleId === 3));
  // "Replaces the effects … when it is in Stellar Form … The target becomes all opposing sync pairs."
  const formText = rawMove.description?.replace(/\s+/g, ' ').match(/when it is in (.+?)\. (.*)$/);
  const formAoe = !!formText && scenario.focal.pair.currentForm?.endsWith(formText[1]!) === true && /The target becomes all opposing sync pairs/.test(formText[2]!);
  const innateAoe = rawMove.target === 'OpponentAll' || formAoe;
  const exStrikeAoe = isSync && scenario.focal.isEx === true && (scenario.focal.pair.roleId <= 1
    || (scenario.focal.exRoleUnlocked === true && scenario.focal.pair.exRoleId !== null && scenario.focal.pair.exRoleId <= 1));
  let targetsHit = Math.min(scenario.state.targetCount, innateAoe || exStrikeAoe ? scenario.state.targetCount : 1);
  let ignoresAoeDecay = scenario.state.ignoreAoeDecay || /power (?:and chance of applying additional effects )?(?:of this move )?(?:is|are) not lowered even if there are multiple targets/i.test(rawMove.description ?? '');
  const gridValidation = validateGridSelection(scenario.focal.pair, scenario.focal.selectedGridCellIds, scenario.focal.moveLevel);
  if (!gridValidation.valid) throw new Error(gridValidation.errors.join(' '));

  const selectedCells = activeGridCells(scenario.focal.pair, scenario.focal.selectedGridCellIds, scenario.focal.moveLevel);
  const gridMechanics = selectedCells.flatMap((cell): TypedMechanic[] => {
    const mechanic = mechanics.gridAbilities.get(cell.abilityId);
    if (!mechanic) { warnings.push({ code: 'missing-grid-ability', message: `Missing grid ability ${cell.abilityId}.`, sourceId: cell.abilityId }); return []; }
    return [mechanic];
  });
  const selectedPassiveIds = gridMechanics.flatMap(effect => effect.kind === 'passive-reference'
    || (effect.kind === 'additional-move-effect' && effect.moveId === rawMove.id) ? [effect.passiveSkillId] : []);
  const passiveIds = [...scenario.focal.pair.passiveSkillIds, ...selectedPassiveIds, ...superawakening.passiveSkillIds,
    ...(scenario.focal.luckySkillId ? [scenario.focal.luckySkillId] : [])];
  const decodePassiveIds = (ids: number[]): TypedMechanic[] => ids.flatMap((id) => {
    const effects = mechanics.passives.get(id);
    if (!effects) { warnings.push({ code: 'missing-passive', message: `Passive ${id} has no decoded record.`, sourceId: String(id) }); return []; }
    for (const effect of effects) if (effect.kind === 'unsupported') warnings.push({ code: 'unsupported-passive', message: effect.reason, sourceId: effect.sourceId });
    return effects;
  });
  const isTeamSpecModifier = (effect: TypedMechanic): boolean =>
    (effect.kind === 'spec-rule' && effect.rule.kind === 'modifier' && effect.rule.holder === 'all-allies');
  const personalMechanics = decodePassiveIds(passiveIds).filter((effect) => effect.kind !== 'team-scaled-damage-boost'
    && !(effect.kind === 'damage-boost' && effect.target === 'all-allies') && !isTeamSpecModifier(effect));
  const teamBuilds = [scenario.focal, ...scenario.partners];
  // Two pairs with the same Flag Bearer, Pride, Spirit, Teamwork or Myth: it counts once (user-confirmed). Other names add up.
  const teamPassivesSeen = new Set<number>();
  const teamWideMechanics = teamBuilds.flatMap((build) => {
    const gridPassiveIds = activeGridCells(build.pair, build.selectedGridCellIds, build.moveLevel)
      .flatMap((cell) => {
        const effect = mechanics.gridAbilities.get(cell.abilityId);
        return effect?.kind === 'passive-reference'
          // A teammate's move-specific cell is about the teammate's move, even when both pairs know the move.
          || (build === scenario.focal && effect?.kind === 'additional-move-effect' && effect.moveId === rawMove.id) ? [effect.passiveSkillId] : [];
      });
    return [...build.pair.passiveSkillIds, ...gridPassiveIds, ...superawakeningBonuses(build).passiveSkillIds]
      .flatMap((id) => {
        const again = teamPassivesSeen.has(id);
        teamPassivesSeen.add(id);
        return (mechanics.passives.get(id) ?? []).filter((effect) => !again || effect.kind !== 'team-scaled-damage-boost');
      });
  }).filter(effect => effect.kind === 'team-scaled-damage-boost'
    || (effect.kind === 'damage-boost' && effect.target === 'all-allies') || isTeamSpecModifier(effect));
  const passiveMechanics: TypedMechanic[] = [...personalMechanics, ...teamWideMechanics];
  // "Normal-type moves become Psychic-type moves": the move counts as the new type everywhere below (no power change).
  const newTypeId = shiftedTypeId(personalMechanics, { id: rawMove.id, typeId: rawMove.typeId,
    kind: isSync ? 'sync' : /max/i.test(rawMove.group) ? 'max' : 'move' }, scenario.state.weaknessTypeId);
  if (newTypeId !== undefined && scenario.state.weaknessTypeId === undefined) throw new Error('A move type change needs the opponent weakness type.');
  const move = newTypeId === undefined ? rawMove : { ...rawMove, typeId: newTypeId };
  // Targeting changes: the attack hits every opponent, with no multi-target decay.
  const isMaxMove = /max/i.test(rawMove.group);
  const expanded = personalMechanics.some((m) => m.kind === 'spec-rule' && m.rule.kind === 'modifier' && m.rule.modifier.kind === 'target-expansion'
    && (isSync ? m.rule.modifier.syncMove : isMaxMove ? m.rule.modifier.maxMove
      : m.rule.modifier.moves !== 'none' && rawMove.target === 'OpponentSingle' && (rawMove.category === 'Physical' || rawMove.category === 'Special')));
  if (expanded) { targetsHit = scenario.state.targetCount; ignoresAoeDecay = true; }
  const superEffective = newTypeId === undefined ? scenario.state.superEffective : newTypeId === scenario.state.weaknessTypeId;
  // Sync Tera from battle state (spec passives); the legacy entry Tera multiplier is already in the passive mechanics.
  // Stellar Tera (Terapagos): its ordinary moves are Stellar as well as their own type (user-confirmed): the Tera ×1.5 and
  // the Stellar rebuff apply on top of everything their own type gets; Stellar is never super effective.
  const stellar = !isSync && !/max/i.test(move.group) && scenario.state.syncTeraTypeId === STELLAR_TYPE_ID;
  // Terastallizing boosts the pair's other moves, not its Tera move (PoMaTools, and both hits of Green Jasper in youtu.be/zFWARStFDI8).
  const unboosted = !stellar && isTeraMove(scenario.focal.pair, rawMove.id);
  const syncTeraMultiplier = !unboosted && !isSync && !/max/i.test(move.group) && (scenario.state.syncTeraTypeId === move.typeId || stellar)
    && !passiveMechanics.some((m) => m.kind === 'entry-type-move-multiplier' && m.typeId === move.typeId) ? 1.5 : 1;
  // A type's Team Skill helps every attack of that type, also from a pair of another type (Victor (Academy)'s Close Combat).
  const resolvedTeamSkills = resolveTeamSkills(team, POKEMON_TYPES.find(([id]) => id === move.typeId)?.[1] ?? '');

  const teamThemeCounts = new Map<string, number>();
  for (const pair of team) for (const skill of pair.teamSkills) teamThemeCounts.set(skill.theme, (teamThemeCounts.get(skill.theme) ?? 0) + 1);
  const additivePowerBoosts: Array<{ label: string; value: number }> = [];
  const appliedPassiveLabels: string[] = [];
  // Resolve guarantees before critical-hit conditions, regardless of passive order.
  let critical = scenario.state.critical || passiveMechanics.some(effect =>
    effect.kind === 'guaranteed-critical' && (effect.scope === 'move-and-sync' || isSync));
  // Resolve entry changes before conditional boosts, independently of passive order.
  const typeNames = ['Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison',
    'Ground', 'Flying', 'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel', 'Fairy'];
  const effectiveRebuffs = { ...scenario.enemy.typeRebuffRanks };
  for (const effect of passiveMechanics) {
    if (effect.kind === 'sync-mp-power' && isSync
      && (scenario.state.moveUsesByName?.[effect.moveName] ?? 0) >= effect.amount) {
      additivePowerBoosts.push({ label: `Sync MP (${effect.moveName})`, value: effect.additive });
    }
    if (effect.kind !== 'type-rebuff-change' || effect.target !== 'opponents' || scenario.state.entryRebuffsApplied) continue;
    const typeId = typeNames.findIndex(name => name.toLowerCase() === effect.type.toLowerCase()) + 1;
    if (typeId > 0) effectiveRebuffs[typeId] = (effectiveRebuffs[typeId] ?? 0) + effect.ranks;
  }
  const scopeApplies = (scope: Extract<TypedMechanic, { kind: 'damage-boost' }>['scope']): boolean =>
    scope === 'all' || (scope === 'move-and-sync' ? !isMaxMove : scope === (isSync ? 'sync' : isMaxMove ? 'max' : 'move'));
  const conditionApplies = (condition: Extract<TypedMechanic, { kind: 'damage-boost' }>['condition']): boolean => {
    if (condition.kind === 'always') return true;
    if (condition.kind === 'user-hp-below-full') return currentHPPercent < 100;
    if (condition.kind === 'user-hp-in-pinch') return currentHPPercent <= PINCH_HP_PERCENT;
    if (condition.kind === 'target-no-raised-stats') return !ENEMY_RANK_KEYS.some((key) => (scenario.enemy[key] ?? 0) > 0);
    if (condition.kind === 'target-rebuff-lowered') return Object.values(effectiveRebuffs)
      .some(rank => typeof rank === 'number' && Number.isFinite(rank) && rank < 0);
    if (condition.kind === 'allied-circle-active') return scenario.state.alliedCircleActive === true;
    if (condition.kind === 'critical-hit') return critical;
    if (condition.kind === 'super-effective') return superEffective;
    if (condition.kind === 'weather') return scenario.state.weather !== 'none'
      && (condition.weather === 'any' || condition.weather === scenario.state.weather);
    if (condition.kind === 'terrain') return scenario.state.terrainTypeId !== null
      && (condition.terrain === 'any' || namedTerrainTypeId(condition.terrain) === scenario.state.terrainTypeId);
    if (condition.kind === 'zone') return scenario.state.zoneTypeId !== null
      && (condition.zone === 'any' || POKEMON_TYPES.some(([id, name]) =>
        id === scenario.state.zoneTypeId && name === condition.zone));
    if (condition.kind === 'target-status-any') return (scenario.enemy.conditions ?? [])
      .some(status => ['poisoned', 'badly poisoned', 'burned', 'paralyzed', 'asleep', 'frozen']
        .includes(status.trim().toLowerCase()));
    if (condition.kind === 'target-status') return (scenario.enemy.conditions ?? [])
      .some((status) => status.toLowerCase().includes(condition.status.toLowerCase()));
    if (condition.kind === 'target-condition-any') return (scenario.enemy.conditions ?? [])
      .some(status => condition.conditions.some(expected => status.trim().toLowerCase() === expected));
    if (condition.kind === 'stat-rank') {
      const rank = condition.subject === 'user'
        ? (condition.stat === 'evasiveness' ? (scenario.state.evasivenessRank ?? 0)
          : condition.stat === 'attack' ? scenario.state.attackRank
          : condition.stat === 'specialAttack' ? scenario.state.specialAttackRank
          : condition.stat === 'defense' ? (scenario.state.defenseRank ?? 0)
          : condition.stat === 'specialDefense' ? (scenario.state.specialDefenseRank ?? 0)
          : condition.stat === 'speed' ? (scenario.state.speedRank ?? 0) : (condition.stat as string) === 'accuracy' ? (scenario.state.accuracyRank ?? 0) : 0)
        : (condition.stat === 'defense' ? scenario.enemy.defenseRank : scenario.enemy.specialDefenseRank);
      return condition.direction === 'raised' ? rank > 0 : rank < 0;
    }
    if (condition.kind === 'team-theme-count') return (teamThemeCounts.get(condition.theme) ?? 0) >= condition.minimum;
    return false;
  };
  /** The attacking pair's own stat rank. */
  const attackerRank = (stat: string): number => stat === 'evasiveness' ? (scenario.state.evasivenessRank ?? 0)
    : stat === 'attack' ? scenario.state.attackRank : stat === 'specialAttack' ? scenario.state.specialAttackRank
    : stat === 'defense' ? (scenario.state.defenseRank ?? 0) : stat === 'specialDefense' ? (scenario.state.specialDefenseRank ?? 0)
    : stat === 'speed' ? (scenario.state.speedRank ?? 0) : stat === 'accuracy' ? (scenario.state.accuracyRank ?? 0) : 0;
  const specConditionApplies = (condition: ModifierCondition): boolean => {
    if (condition.kind === 'any-of') return condition.conditions.some(specConditionApplies);
    if (condition.kind === 'attacker-stat-rank') return conditionApplies({ kind: 'stat-rank', subject: 'user',
      stat: condition.stat as 'evasiveness', direction: condition.direction });
    if (condition.kind === 'allied-circle') return (scenario.state.alliedCircleIds ?? []).includes(condition.circle);
    if (condition.kind === 'opponent-damage-field') return (scenario.state.opponentDamageFields ?? []).includes(`${condition.type} Damage Field`);
    if (condition.kind === 'first-sync-use') return (scenario.state.syncsUsed ?? 0) === 0;
    if (condition.kind === 'user-status-any') return (scenario.state.userStatusConditions ?? []).some((c) => condition.statuses.includes(c.trim().toLowerCase()));
    if (condition.kind === 'user-interference-any') return (scenario.state.userInterference ?? []).some((c) => condition.conditions.includes(c));
    if (condition.kind === 'user-hp-range') return currentHPPercent >= (condition.min ?? 0) && currentHPPercent <= (condition.max ?? 100);
    if (condition.kind === 'no-weather') return scenario.state.weather === 'none';
    if (condition.kind === 'not-super-effective') return !superEffective;
    if (condition.kind === 'last-ally-standing') return scenario.state.lastAllyStanding === true;
    if (condition.kind === 'user-form') return scenario.state.userForm?.endsWith(condition.form) === true;
    if (condition.kind === 'allied-field-effect') return condition.id === 'any'
      ? scenario.state.alliedCircleActive === true || (scenario.state.alliedFieldEffects ?? []).length > 0 : (scenario.state.alliedFieldEffects ?? []).includes(condition.id);
    if (condition.kind === 'moves-mp') return scenario.state.moveGroupsMp?.[condition.moves] === condition.state;
    if (condition.kind === 'move-tag') return condition.tag === 'recoil' ? hasTag(rawMove, 'Recoil') : condition.tag === 'absorbs' ? hasTag(rawMove, 'Absorbs')
      : decodeMoveBattleEffects(rawMove, '').effectTags?.includes('QuickMove') === true;
    if (condition.kind === 'sync-terastallized') return scenario.state.syncTeraTypeId !== undefined;
    if (condition.kind !== 'target-stat-lowered') return conditionApplies(condition);
    const rank = scenario.enemy[`${condition.stat}Rank`] ?? 0;
    return Number.isFinite(rank) && rank < 0;
  };
  /** The boosts that grow with every raised or lowered stat, a Next effect, the sync buff, HP or the move gauge. */
  const scaledSpecBoost = (m: SpecModifier<number>): number => {
    if (m.kind === 'gauge-scaled-sync-boost') return isSync ? GAUGE_SYNC_BOOSTS[Math.max(0, Math.min(6, Math.floor(scenario.state.moveGaugeUsed ?? 6)))]! : 0;
    if (m.kind === 'sync-buff-scaled-damage-boost') return scopeApplies(m.scope) ? Math.min(m.maximum, Math.max(0, scenario.state.syncBuffRanks) * m.perRank) : 0;
    if (m.kind !== 'total-rank-scaled-damage-boost' && m.kind !== 'next-scaled-damage-boost' && m.kind !== 'hp-scaled-damage-boost' || !scopeApplies(m.scope)) return 0;
    if (m.kind === 'next-scaled-damage-boost') return m.perRank
      * scenario.state[({ physical: 'physicalMovesUpNext', special: 'specialMovesUpNext', sync: 'syncMoveUpNext' } as const)[m.next]];
    if (m.kind === 'hp-scaled-damage-boost') {
      const step = currentHPPercent >= 100 ? 0 : currentHPPercent > 50 ? 1 : currentHPPercent > 33 ? 2 : 3;
      return Math.ceil(m.amount * (m.direction === 'higher' ? [1, 0.5, 0.25, 0] : [0, 0.25, 0.5, 1])[step]! * 100 - 1e-9) / 100;
    }
    const total = (m.subject === 'target' ? ENEMY_RANK_KEYS.map((key) => scenario.enemy[key] ?? 0)
      : [scenario.state.attackRank, scenario.state.specialAttackRank, scenario.state.defenseRank, scenario.state.specialDefenseRank, scenario.state.speedRank,
        scenario.state.accuracyRank, scenario.state.evasivenessRank, scenario.state.criticalRateRank].map((rank) => rank ?? 0))
      .reduce((sum, rank) => sum + Math.max(0, Number.isFinite(rank) ? Math.trunc(m.direction === 'raised' ? rank : -rank) : 0), 0);
    const table = TOTAL_STAT_BOOSTS[m.scope];
    return table[Math.min(total, table.length - 1)]!;
  };
  const specModifiers = passiveMechanics.flatMap(effect => effect.kind === 'spec-rule' && effect.rule.kind === 'modifier'
    && effect.rule.while.every(specConditionApplies) ? [{ family: effect.family, modifier: effect.rule.modifier }] : []);
  // Guarantees resolve before critical-hit conditions, as above.
  if (specModifiers.some(({ modifier }) => modifier.kind === 'guaranteed-critical'
    && (modifier.scope === 'sync-and-max' ? isSync || /max/i.test(move.group)
      : modifier.scope === 'move-and-sync' ? !/max/i.test(move.group) : isSync ? modifier.scope === 'sync' : modifier.scope === 'move' && !/max/i.test(move.group))))
    critical = true;
  // An enemy protected against critical hits takes none, unless the attacker ignores that protection.
  const bypasses = targetProtectionBypasses(personalMechanics, rawMove.description);
  if (critical && scenario.enemy.criticalProtection && !bypasses.has('critical-protection')) critical = false;
  for (const effect of passiveMechanics) {
    if (effect.kind === 'total-stat-rank-scaled-damage-boost' && scopeApplies(effect.scope)) {
      const total = effect.stats.reduce((sum, stat) => {
        const rank = scenario.enemy[`${stat}Rank`] ?? 0;
        return sum + (Number.isFinite(rank) ? Math.max(0, -Math.trunc(rank)) : 0);
      }, 0);
      const value = effect.multipliers[Math.min(total, effect.multipliers.length - 1)] ?? 0;
      if (value > 0) {
        additivePowerBoosts.push({ label: 'Target total lowered ranks', value });
        appliedPassiveLabels.push(`Target total lowered ranks +${Math.round(value * 100)}%`);
      }
    }
    if (effect.kind === 'stat-rank-scaled-damage-boost' && scopeApplies(effect.scope)) {
      const rank = effect.stat === 'speed' ? (scenario.state.speedRank ?? 0)
        : effect.stat === 'attack' ? scenario.state.attackRank : scenario.state.specialAttackRank;
      const directedRank = effect.direction === 'raised' ? rank : -rank;
      const index = Number.isFinite(directedRank) ? Math.max(0, Math.min(6, Math.trunc(directedRank))) : 0;
      const value = effect.multipliers[index] ?? 0;
      if (value > 0) {
        additivePowerBoosts.push({ label: `${effect.stat} rank scaling`, value });
        appliedPassiveLabels.push(`${effect.stat} rank scaling +${Math.round(value * 100)}%`);
      }
    }
    if (effect.kind === 'spec-rule' && effect.rule.kind === 'modifier' && effect.rule.modifier.kind === 'damage-boost'
      && scopeApplies(effect.rule.modifier.scope) && effect.rule.while.every(specConditionApplies)
      && (!effect.rule.modifier.moveTypes || POKEMON_TYPES.some(([id, name]) => id === move.typeId
        && (effect.rule as { modifier: { moveTypes: string[] } }).modifier.moveTypes.includes(name)))
      && (!effect.rule.modifier.moveIds || effect.rule.modifier.moveIds.includes(rawMove.id))) {
      additivePowerBoosts.push({ label: `Spec ${effect.family}`, value: effect.rule.modifier.amount });
      appliedPassiveLabels.push(`Spec ${effect.family} +${Math.round(effect.rule.modifier.amount * 100)}%`);
    }
    if (effect.kind === 'spec-rule' && effect.rule.kind === 'modifier' && effect.rule.modifier.kind === 'rank-scaled-damage-boost'
      && scopeApplies(effect.rule.modifier.scope) && effect.rule.while.every(specConditionApplies)) {
      const m = effect.rule.modifier;
      const rank = m.subject === 'target' ? (scenario.enemy[`${m.stat}Rank` as keyof typeof scenario.enemy] as number | undefined ?? 0)
        : attackerRank(m.stat);
      const ranks = Number.isFinite(rank) ? Math.max(0, Math.min(6, Math.trunc(m.direction === 'raised' ? rank : -rank))) : 0;
      const value = ranks * m.perRank;
      if (value > 0) {
        additivePowerBoosts.push({ label: `Spec ${effect.family}`, value });
        appliedPassiveLabels.push(`Spec ${effect.family} +${Math.round(value * 100)}% (${ranks} ranks)`);
      }
    }
    if (effect.kind === 'spec-rule' && effect.rule.kind === 'modifier' && effect.rule.while.every(specConditionApplies)) {
      const scaled = scaledSpecBoost(effect.rule.modifier);
      if (scaled > 0) {
        additivePowerBoosts.push({ label: `Spec ${effect.family}`, value: scaled });
        appliedPassiveLabels.push(`Spec ${effect.family} +${Math.round(scaled * 100)}%`);
      }
    }
    if (effect.kind === 'damage-boost' && scopeApplies(effect.scope) && conditionApplies(effect.condition)) {
      additivePowerBoosts.push({ label: `Passive (${effect.condition.kind})`, value: effect.additive });
    }
    if (effect.kind === 'team-scaled-damage-boost' && scopeApplies(effect.scope)
      && (!effect.category || effect.category === move.category.toLowerCase())) {
      const count = teamThemeCounts.get(effect.theme) ?? 0;
      const value = Math.min(effect.maximum, effect.base + Math.max(0, count - 1) * effect.perAdditionalPair);
      additivePowerBoosts.push({ label: `${effect.theme} team scaling`, value });
      appliedPassiveLabels.push(`${effect.theme} team passive +${Math.round(value * 100)}%`);
    }
  }
  const gridPower = gridMechanics.filter((effect): effect is Extract<TypedMechanic, { kind: 'move-power-add' }> =>
    effect.kind === 'move-power-add' && effect.moveId === move.id).reduce((sum, effect) => sum + effect.value, 0);
  const offensiveStat = move.category === 'Physical' ? 'attack' : 'specialAttack';
  const gridStat = gridMechanics.filter((effect): effect is Extract<TypedMechanic, { kind: 'stat-add' }> =>
    effect.kind === 'stat-add' && effect.stat === offensiveStat).reduce((sum, effect) => sum + effect.value, 0);
  const resolvedStats = buildStats(scenario.focal.pair, scenario.focal.level ?? 200,
    scenario.focal.potential ?? 0, scenario.focal.isEx === true,
    { exRoleUnlocked: scenario.focal.exRoleUnlocked === true, superawakeningMultiplier: superawakening.statMultiplier });
  const baseStat = resolvedStats[offensiveStat];
  // Gear: the team gear set's share for this pair when given (its effects are checked against this action below), else
  // the manual numbers.
  const gearSet = scenario.focal.resolvedGear;
  const gearStat = gearSet ? gearSet[offensiveStat]
    : offensiveStat === 'attack' ? scenario.focal.gear.attack : scenario.focal.gear.specialAttack;
  const formStat = formStatBonus(scenario.focal.pair, offensiveStat, baseStat + gearStat);
  const teamStat = resolvedTeamSkills.bonus[offensiveStat];
  // "Deals damage based on the target's Defense rather than Sp. Def" (Secret Sword, Psystrike).
  const hitsDefense = move.category === 'Physical' || /based on the target[’']s Defense rather than Sp\.\sDef/i.test(rawMove.description ?? '');
  const enemyStat = hitsDefense ? scenario.enemy.defense : scenario.enemy.specialDefense;
  const defenseMitigation = scenario.enemy.statReductionMitigations?.[hitsDefense ? 'defense' : 'specialDefense']
    ?? scenario.enemy.statReductionMitigation;
  const enemyRank = hitsDefense ? scenario.enemy.defenseRank : scenario.enemy.specialDefenseRank;
  const totalRebuff = effectiveRebuffs[move.typeId] ?? 0;
  const environment = fieldMultiplier(move, scenario);
  if (!isSync && (move.category === 'Physical' || move.category === 'Special') && !/max/i.test(move.group)) {
    const category = move.category === 'Physical' ? 'physical' : 'special';
    const multiplier = scenario.state.targetMoveBreaks?.[category];
    if (multiplier !== undefined && multiplier > 1) environment.push({ label: `${category} Move Break`, value: multiplier });
  }
  // Max moves get neither circles nor Physical / Special Moves ↑ Next, as in PoMaTools (docs/DAMAGE-COVERAGE.md).
  if (scenario.state.circleDamageBoost && !isMaxMove) environment.push({ label: 'Circle', value: 1 + scenario.state.circleDamageBoost });
  if (critical) environment.push({ label: 'Critical hit', value: 1.5 });
  if (superEffective) environment.push({ label: 'Super effective', value: scenario.state.superEffectiveUpNext ? 3 : 2 });
  if (totalRebuff < 0) environment.push({ label: 'Type rebuff', value: rebuffMultiplier(totalRebuff) });
  // Both rebuffs multiply for a Stellar move (user-confirmed).
  const stellarRebuff = stellar ? effectiveRebuffs[STELLAR_TYPE_ID] ?? 0 : 0;
  if (stellarRebuff < 0) environment.push({ label: 'Stellar rebuff', value: rebuffMultiplier(stellarRebuff) });
  if (scenario.state.syncBuffRanks) environment.push({ label: 'Sync buff', value: 1 + scenario.state.syncBuffRanks * 0.5 });
  // "Increases the amount of damage an opponent takes from special attack moves, …": not added to the power boosts.
  for (const { family, modifier } of specModifiers) if (modifier.kind === 'opponent-damage-taken' && modifier.category === move.category.toLowerCase())
    environment.push({ label: `Opponents take more ${modifier.category} damage (spec ${family})`, value: 1 + modifier.amount });
  // Enemy damage reductions multiply. Piercing Blows-style attackers ignore the ones from passives, Unhindered the ones
  // from the opponents' field of play.
  if (scenario.enemy.damageReductions?.length) {
    const category = move.category === 'Physical' ? 'physical' : move.category === 'Special' ? 'special' : null;
    for (const reduction of scenario.enemy.damageReductions) {
      if (!Number.isFinite(reduction.fraction) || reduction.fraction < 0 || reduction.fraction >= 1) throw new Error('Enemy damage reduction must be a fraction from 0 to below 1.');
      if (bypasses.has(reduction.source === 'field' ? 'damage-reduction-fields' : 'damage-reduction-passives')) continue;
      if ((reduction.scope === 'move' && isSync) || (reduction.weather && reduction.weather !== scenario.state.weather)) continue;
      if (reduction.category === 'all' || reduction.category === category)
        environment.push({ label: `Enemy ${reduction.category} damage reduction${reduction.source === 'field' ? ' (field)' : ''}`, value: 1 - reduction.fraction });
    }
  }
  const ruleMultipliers = battleRuleMultipliers(scenario.enemy.damageRules ?? [], { category: move.category, typeId: move.typeId, superEffective },
    scenario.enemy.conditions ?? []);
  environment.push(...ruleMultipliers);
  const rulePowerBoosts = battleRulePowerBoosts(scenario.enemy.damageRules ?? [], superEffective);
  additivePowerBoosts.push(...rulePowerBoosts);
  if (!isSync && targetsHit > 1 && !ignoresAoeDecay) {
    environment.push({ label: 'Multi-target decay', value: targetsHit === 2 ? 2 / 3 : 0.5 });
  }
  const nextBoost = isMaxMove ? 0 : isSync ? scenario.state.syncMoveUpNext * 0.1
    : (move.category === 'Physical' ? scenario.state.physicalMovesUpNext : scenario.state.specialMovesUpNext) * 0.4;
  if (nextBoost) additivePowerBoosts.push({ label: isSync ? 'Sync Move ↑ Next' : 'Moves ↑ Next', value: nextBoost });
  const gearAction = gearSet ? gearForAction(gearSet, {
    kind: isSync ? 'sync' : isMaxMove ? 'max' : 'move', category: move.category, moveTypeId: move.typeId, critical,
    targetConditions: scenario.enemy.conditions ?? [], weather: scenario.state.weather, terrainTypeId: scenario.state.terrainTypeId,
    zoneTypeId: scenario.state.zoneTypeId, userHpPercent: currentHPPercent, userStatusConditions: scenario.state.userStatusConditions ?? [],
  }) : null;
  const gearDamagePercent = gearAction ? gearAction.percent
    : isSync ? (scenario.focal.gear.syncDamagePercent ?? 0) : isMaxMove ? 0 : (scenario.focal.gear.moveDamagePercent ?? 0);
  const gearScope = isSync ? 'sync damage gear' : isMaxMove ? 'max move damage gear' : 'move damage gear';
  const gearAssumption = gearSet
    ? `Gear set: ${GEAR_STAT_LABELS[offensiveStat]} +${gearStat}; ${gearScope} +${gearDamagePercent}%${gearAction!.applied.length
      ? ` (${gearAction!.applied.map((e) => `${e.slot} ${e.name}`).join(' + ')})` : ''}${gearAction!.notApplied.length
      ? `; not applied: ${gearAction!.notApplied.map((n) => `${n.effect.name} (${n.reason})`).join('; ')}` : ''}`
    : `Gear (manual numbers): ${GEAR_STAT_LABELS[offensiveStat]} +${gearStat}; ${gearScope} +${gearDamagePercent}%`;
  // Multistrike: every hit is a full damage calculation (user-confirmed), Triple Axel's hit n at n× power.
  const multistrike = multistrikeOf(rawMove);
  const hits = multistrike ? scenario.state.hits ?? multistrike.min : 1;
  if (multistrike && (!Number.isInteger(hits) || hits < multistrike.min || hits > multistrike.max)) throw new Error(`${move.name} hits ${multistrike.min}–${multistrike.max} times, not ${hits}.`);
  const textPower = resolveMoveTextPower({ move: rawMove, isSync, pair: scenario.focal.pair, state: { ...scenario.state, currentHPPercent },
    enemy: scenario.enemy, rebuffRanks: effectiveRebuffs, superEffective, escalatingMultistrike: multistrike?.escalating === true });
  for (const reason of textPower.unsupported) warnings.push({ code: 'unsupported-move-power',
    message: `${move.name}'s own power change is not calculated: ${reason}.`, sourceId: String(rawMove.id) });
  const powerMultipliers = resolveMovePowerMultipliers(unboosted ? passiveMechanics.filter((m) => m.kind !== 'entry-type-move-multiplier') : passiveMechanics, isSync, move.typeId, isMaxMove, rawMove.id);
  const superawakeningPowerPercent = isSync || isMaxMove ? superawakening.syncPowerPercent : superawakening.movePowerPercent;
  const hitDamage = (hitPower: number) => calculateDamage({
    basePower: move.basePower,
    moveLevel: scenario.focal.moveLevel,
    superawakeningPowerPercent,
    basePowerMultipliers: [
      ...(hasTechSyncEffect ? [{ label: 'Tech EX sync', value: 1.5, round: 'ceil' as const }] : []),
      ...(powerMultipliers.base === 1 ? [] : [{ label: 'Power multiplier passives', value: powerMultipliers.base, round: 'floor' as const }]),
    ],
    gridPower,
    additivePowerBoosts,
    conditionalMoveMultiplier: powerMultipliers.type
      * (scenario.state.movePowerMultiplier ?? 1) * syncTeraMultiplier * hitPower * textPower.multiplier,
    attackStat: baseStat,
    additiveAttack: gearStat + formStat + teamStat + gridStat,
    additiveAttackSources: [{ label: gearSet ? 'Gear set' : 'Gear', value: gearStat },
      ...(formStat ? [{ label: 'In-battle form', value: formStat }] : []), { label: 'Team Skills', value: teamStat },
      { label: 'Grid', value: gridStat }],
    attackRank: offensiveStat === 'attack' ? scenario.state.attackRank : scenario.state.specialAttackRank,
    attackStatMultipliers: specModifiers.flatMap(({ family, modifier }) => modifier.kind === 'stat-multiplier' && modifier.stats.includes(offensiveStat)
      ? [{ label: `Spec ${family}`, value: 1 + modifier.amount }] : []),
    defenseStat: enemyStat,
    defenseRank: enemyRank,
    ...(defenseMitigation === undefined ? {} : { defenseStatReductionMitigation: defenseMitigation }),
    critical,
    environmentMultipliers: environment,
    gearDamageMultiplier: 1 + gearDamagePercent / 100,
    ...(gearAction?.applied.length ? { gearDamageSources: gearAction.applied.map((e) => `${e.name}`) } : {}),
  });
  const perHit = Array.from({ length: hits }, (_, h) => hitDamage(multistrike?.escalating ? h + 1 : 1));
  const damage = perHit[0]!;
  return {
    exact: warnings.length === 0,
    pair: scenario.focal.pair.displayName,
    move: move.name,
    teamSkills: resolvedTeamSkills,
    damage,
    scoreRolls: damage.rolls.map((roll, r) => ({ roll: roll.roll, damage: perHit.reduce((sum, hit) => sum + hit.rolls[r]!.damage, 0) * targetsHit })),
    targetsHit,
    hits,
    activeGridCellIds: selectedCells.map((cell) => cell.cellId),
    gear: { source: gearSet ? 'gear-set' : 'manual', stat: gearStat, damagePercent: gearDamagePercent,
      applied: gearAction?.applied.map((e) => `${e.slot}: ${e.name}`) ?? [],
      notApplied: gearAction?.notApplied.map((n) => `${n.effect.slot}: ${n.effect.name} (${n.reason})`) ?? [] },
    assumptions: [`Level ${scenario.focal.level ?? 200}`, `Potential ${scenario.focal.potential ?? 0}/20`,
      `${scenario.focal.isEx === true ? '6★ EX' : '5★'} stats`, `Team Skills level ${resolvedTeamSkills.level}`, `${scenario.focal.moveLevel}/5 move level`,
      `${gridValidation.energy}/${gridEnergyLimit(scenario.focal.moveLevel)} grid energy`,
      `Superawakening ${scenario.focal.superawakeningLevel ?? 0}/5`,
      ...(multistrike ? [`${hits} hit${hits === 1 ? '' : 's'}${multistrike.max > multistrike.min && scenario.state.hits === undefined ? ' (minimum; pick the hit count)' : ''}`] : []),
      ...ruleMultipliers.map((rule) => `${rule.label} ×${rule.value}`), ...rulePowerBoosts.map((rule) => `${rule.label} +${Math.round(rule.value * 100)}%`), ...textPower.applied.map((label) => `${move.name}'s own text: ${label}`), ...appliedPassiveLabels, gearAssumption],
    warnings,
  };
}
