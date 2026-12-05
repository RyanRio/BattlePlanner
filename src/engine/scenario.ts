import type { AttackEvaluation, AttackScenario, ScenarioWarning } from '../domain/scenario.js';
import type { TypedMechanic } from '../domain/mechanics.js';
import type { ModifierCondition } from '../domain/mechanic-spec.js';
import type { StructuredMove } from '../domain/structured-pair.js';
import { POKEMON_TYPES } from '../domain/pokemon-types.js';
import { TERRAIN_TYPE_IDS } from './terrain.js';
import { calculateDamage } from './damage.js';
import { resolveMovePowerMultiplier } from './move-power-multiplier.js';
import { activeGridCells, gridEnergyLimit, validateGridSelection } from './grid.js';
import { resolveTeamSkills } from './team-skills.js';
import { superawakeningBonuses } from './superawakening.js';
import { buildStats } from './stats.js';

export interface MechanicsLookup {
  gridAbilities: ReadonlyMap<string, TypedMechanic>;
  passives: ReadonlyMap<number, TypedMechanic[]>;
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

export function evaluateAttack(scenario: AttackScenario, mechanics: MechanicsLookup): AttackEvaluation {
  const currentHPPercent = scenario.state.currentHPPercent ?? 100;
  if (!Number.isFinite(currentHPPercent) || currentHPPercent < 0 || currentHPPercent > 100) {
    throw new Error('User HP percentage must be finite and between 0 and 100.');
  }
  const warnings: ScenarioWarning[] = [];
  const team = [scenario.focal.pair, ...scenario.partners.map((partner) => partner.pair)];
  const move = scenario.focal.pair.moves.find((candidate) => candidate.id === scenario.moveId)
    ?? (scenario.focal.pair.syncMove?.id === scenario.moveId ? scenario.focal.pair.syncMove : null);
  if (!move) throw new Error(`Move ${scenario.moveId} is not available to ${scenario.focal.pair.displayName}.`);
  const isSync = scenario.focal.pair.syncMove?.id === move.id;
  const superawakening = superawakeningBonuses(scenario.focal);
  const hasTechSyncEffect = isSync && ((scenario.focal.isEx === true && scenario.focal.pair.roleId === 3)
    || (scenario.focal.exRoleUnlocked === true && scenario.focal.pair.exRoleId === 3));
  const innateAoe = move.target === 'OpponentAll';
  const exStrikeAoe = isSync && scenario.focal.isEx === true && scenario.focal.pair.roleId <= 1;
  const targetsHit = Math.min(scenario.state.targetCount, innateAoe || exStrikeAoe ? scenario.state.targetCount : 1);
  const ignoresAoeDecay = scenario.state.ignoreAoeDecay || /power (?:of this move )?is not lowered even if there are multiple targets/i.test(move.description ?? '');
  const gridValidation = validateGridSelection(scenario.focal.pair, scenario.focal.selectedGridCellIds, scenario.focal.moveLevel);
  if (!gridValidation.valid) throw new Error(gridValidation.errors.join(' '));

  const selectedCells = activeGridCells(scenario.focal.pair, scenario.focal.selectedGridCellIds, scenario.focal.moveLevel);
  const gridMechanics = selectedCells.flatMap((cell): TypedMechanic[] => {
    const mechanic = mechanics.gridAbilities.get(cell.abilityId);
    if (!mechanic) { warnings.push({ code: 'missing-grid-ability', message: `Missing grid ability ${cell.abilityId}.`, sourceId: cell.abilityId }); return []; }
    return [mechanic];
  });
  const selectedPassiveIds = gridMechanics.flatMap(effect => effect.kind === 'passive-reference'
    || (effect.kind === 'additional-move-effect' && effect.moveId === move.id) ? [effect.passiveSkillId] : []);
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
  const teamWideMechanics = teamBuilds.flatMap((build) => {
    const gridPassiveIds = activeGridCells(build.pair, build.selectedGridCellIds, build.moveLevel)
      .flatMap((cell) => {
        const effect = mechanics.gridAbilities.get(cell.abilityId);
        return effect?.kind === 'passive-reference'
          || (effect?.kind === 'additional-move-effect' && effect.moveId === move.id) ? [effect.passiveSkillId] : [];
      });
    return [...build.pair.passiveSkillIds, ...gridPassiveIds, ...superawakeningBonuses(build).passiveSkillIds]
      .flatMap((id) => mechanics.passives.get(id) ?? []);
  }).filter(effect => effect.kind === 'team-scaled-damage-boost'
    || (effect.kind === 'damage-boost' && effect.target === 'all-allies') || isTeamSpecModifier(effect));
  const passiveMechanics: TypedMechanic[] = [...personalMechanics, ...teamWideMechanics];
  // Team Skill type names are localized names while moves use numeric IDs; use the focal pair's type theme as the bridge.
  const focalTypeTheme = scenario.focal.pair.teamSkills.find((skill) => skill.group === 'type' && scenario.focal.pair.typeId === move.typeId)?.theme;
  const resolvedTeamSkills = resolveTeamSkills(team, focalTypeTheme ?? '');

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
    if (effect.kind !== 'type-rebuff-change' || effect.target !== 'opponents') continue;
    const typeId = typeNames.findIndex(name => name.toLowerCase() === effect.type.toLowerCase()) + 1;
    if (typeId > 0) effectiveRebuffs[typeId] = (effectiveRebuffs[typeId] ?? 0) + effect.ranks;
  }
  const scopeApplies = (scope: Extract<TypedMechanic, { kind: 'damage-boost' }>['scope']): boolean =>
    scope === 'all' || (scope === 'move-and-sync' ? !/max/i.test(move.group) : (isSync ? scope === 'sync' : scope === 'move'));
  const conditionApplies = (condition: Extract<TypedMechanic, { kind: 'damage-boost' }>['condition']): boolean => {
    if (condition.kind === 'always') return true;
    if (condition.kind === 'user-hp-below-full') return currentHPPercent < 100;
    if (condition.kind === 'target-rebuff-lowered') return Object.values(effectiveRebuffs)
      .some(rank => typeof rank === 'number' && Number.isFinite(rank) && rank < 0);
    if (condition.kind === 'allied-circle-active') return scenario.state.alliedCircleActive === true;
    if (condition.kind === 'critical-hit') return critical;
    if (condition.kind === 'super-effective') return scenario.state.superEffective;
    if (condition.kind === 'weather') return scenario.state.weather !== 'none'
      && (condition.weather === 'any' || condition.weather === scenario.state.weather);
    if (condition.kind === 'terrain') return scenario.state.terrainTypeId !== null
      && (condition.terrain === 'any' || (TERRAIN_TYPE_IDS[condition.terrain] !== undefined
        && TERRAIN_TYPE_IDS[condition.terrain] === scenario.state.terrainTypeId));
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
          : condition.stat === 'speed' ? (scenario.state.speedRank ?? 0) : 0)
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
    : stat === 'speed' ? (scenario.state.speedRank ?? 0) : 0;
  const specConditionApplies = (condition: ModifierCondition): boolean => {
    if (condition.kind === 'any-of') return condition.conditions.some(specConditionApplies);
    if (condition.kind === 'attacker-stat-rank') return conditionApplies({ kind: 'stat-rank', subject: 'user',
      stat: condition.stat as 'evasiveness', direction: condition.direction });
    if (condition.kind === 'allied-circle') return (scenario.state.alliedCircleIds ?? []).includes(condition.circle);
    if (condition.kind === 'opponent-damage-field') return (scenario.state.opponentDamageFields ?? []).includes(`${condition.type} Damage Field`);
    if (condition.kind !== 'target-stat-lowered') return conditionApplies(condition);
    const rank = scenario.enemy[`${condition.stat}Rank`] ?? 0;
    return Number.isFinite(rank) && rank < 0;
  };
  const specModifiers = passiveMechanics.flatMap(effect => effect.kind === 'spec-rule' && effect.rule.kind === 'modifier'
    && effect.rule.while.every(specConditionApplies) ? [{ family: effect.family, modifier: effect.rule.modifier }] : []);
  // Guarantees resolve before critical-hit conditions, as above.
  if (specModifiers.some(({ modifier }) => modifier.kind === 'guaranteed-critical'
    && (modifier.scope === 'move-and-sync' ? !/max/i.test(move.group) : isSync ? modifier.scope === 'sync' : modifier.scope === 'move' && !/max/i.test(move.group))))
    critical = true;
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
        && (effect.rule as { modifier: { moveTypes: string[] } }).modifier.moveTypes.includes(name)))) {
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
    if (effect.kind === 'damage-boost' && scopeApplies(effect.scope) && conditionApplies(effect.condition)) {
      additivePowerBoosts.push({ label: `Passive (${effect.condition.kind})`, value: effect.additive });
    }
    if (effect.kind === 'team-scaled-damage-boost' && scopeApplies(effect.scope)) {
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
    scenario.focal.potential ?? 0, scenario.focal.isEx === true);
  const baseStat = resolvedStats[offensiveStat];
  const gearStat = offensiveStat === 'attack' ? scenario.focal.gear.attack : scenario.focal.gear.specialAttack;
  const teamStat = resolvedTeamSkills.bonus[offensiveStat];
  const enemyStat = move.category === 'Physical' ? scenario.enemy.defense : scenario.enemy.specialDefense;
  const enemyRank = move.category === 'Physical' ? scenario.enemy.defenseRank : scenario.enemy.specialDefenseRank;
  const totalRebuff = effectiveRebuffs[move.typeId] ?? 0;
  const environment = fieldMultiplier(move, scenario);
  if (!isSync && (move.category === 'Physical' || move.category === 'Special') && !/max/i.test(move.group)) {
    const category = move.category === 'Physical' ? 'physical' : 'special';
    const multiplier = scenario.state.targetMoveBreaks?.[category];
    if (multiplier !== undefined && multiplier > 1) environment.push({ label: `${category} Move Break`, value: multiplier });
  }
  if (scenario.state.circleDamageBoost) environment.push({ label: 'Circle', value: 1 + scenario.state.circleDamageBoost });
  if (critical) environment.push({ label: 'Critical hit', value: 1.5 });
  if (scenario.state.superEffective) environment.push({ label: 'Super effective', value: scenario.state.superEffectiveUpNext ? 3 : 2 });
  if (totalRebuff < 0) environment.push({ label: 'Type rebuff', value: rebuffMultiplier(totalRebuff) });
  if (scenario.state.syncBuffRanks) environment.push({ label: 'Sync buff', value: 1 + scenario.state.syncBuffRanks * 0.5 });
  if (!isSync && targetsHit > 1 && !ignoresAoeDecay) {
    environment.push({ label: 'Multi-target decay', value: targetsHit === 2 ? 2 / 3 : 0.5 });
  }
  const nextBoost = isSync ? scenario.state.syncMoveUpNext * 0.1
    : (move.category === 'Physical' ? scenario.state.physicalMovesUpNext : scenario.state.specialMovesUpNext) * 0.4;
  if (nextBoost) additivePowerBoosts.push({ label: isSync ? 'Sync Move ↑ Next' : 'Moves ↑ Next', value: nextBoost });
  const gearDamagePercent = isSync ? (scenario.focal.gear.syncDamagePercent ?? 0) : (scenario.focal.gear.moveDamagePercent ?? 0);
  const statusPower = move.description?.match(/power increases (\d+)% when the target is (paralyzed|asleep|poisoned|burned)/i);
  const statusMoveMultiplier = statusPower && (scenario.enemy.conditions ?? [])
    .some((status) => status.toLowerCase().includes(statusPower[2]!.toLowerCase().replace(/ed$/, '')))
    ? 1 + Number(statusPower[1]) / 100 : 1;

  const damage = calculateDamage({
    basePower: move.basePower,
    moveLevel: scenario.focal.moveLevel,
    gridPower,
    additivePowerBoosts,
    conditionalMoveMultiplier: resolveMovePowerMultiplier(passiveMechanics, isSync, move.typeId, /max/i.test(move.group)) * (hasTechSyncEffect ? 1.5 : 1)
      * (isSync ? superawakening.syncPowerMultiplier : superawakening.movePowerMultiplier)
      * (scenario.state.movePowerMultiplier ?? 1)
      * statusMoveMultiplier
      * (/power is doubled if both the Physical Damage Reduction effect and Special Damage Reduction effect apply/i.test(move.description ?? '')
        && scenario.state.physicalDamageReduction && scenario.state.specialDamageReduction ? 2 : 1),
    attackStat: baseStat,
    additiveAttack: gearStat + teamStat + gridStat,
    additiveAttackSources: [{ label: 'Gear', value: gearStat }, { label: 'Team Skills', value: teamStat },
      { label: 'Grid', value: gridStat }],
    attackRank: offensiveStat === 'attack' ? scenario.state.attackRank : scenario.state.specialAttackRank,
    attackStatMultipliers: superawakening.statMultiplier === 1 ? []
      : [{ label: `Superawakening Lv. ${5 + (scenario.focal.superawakeningLevel ?? 0)} stats`, value: superawakening.statMultiplier }],
    defenseStat: enemyStat,
    defenseRank: enemyRank,
    ...(scenario.enemy.statReductionMitigation === undefined ? {} : { defenseStatReductionMitigation: scenario.enemy.statReductionMitigation }),
    critical,
    environmentMultipliers: environment,
    gearDamageMultiplier: 1 + gearDamagePercent / 100,
  });
  return {
    exact: warnings.length === 0,
    pair: scenario.focal.pair.displayName,
    move: move.name,
    teamSkills: resolvedTeamSkills,
    damage,
    scoreRolls: damage.rolls.map((roll) => ({ roll: roll.roll, damage: roll.damage * targetsHit })),
    targetsHit,
    activeGridCellIds: selectedCells.map((cell) => cell.cellId),
    assumptions: [`Level ${scenario.focal.level ?? 200}`, `Potential ${scenario.focal.potential ?? 0}/20`,
      `${scenario.focal.isEx === true ? '6★ EX' : '5★'} stats`, `Team Skills level ${resolvedTeamSkills.level}`, `${scenario.focal.moveLevel}/5 move level`,
      `${gridValidation.energy}/${gridEnergyLimit(scenario.focal.moveLevel)} grid energy`,
      `Superawakening ${scenario.focal.superawakeningLevel ?? 0}/5`, ...appliedPassiveLabels],
    warnings,
  };
}
