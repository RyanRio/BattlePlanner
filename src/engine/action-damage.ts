import { findPairMove, formsWithout, isSyncMove, makesWayOnceUsed, pairMoves } from './pair-moves.js';
import type { PlannerAction, PlannerBattleState, TimedField } from '../domain/battle-state.js';
import { POKEMON_TYPES } from '../domain/pokemon-types.js';
import type { AttackEvaluation, EnemyState, PairBuildSelection } from '../domain/scenario.js';
import type { StructuredPair } from '../domain/structured-pair.js';
import { pickedHits } from './multistrike.js';
import { pairInForm } from './forms.js';
import { decodeMoveBattleEffects } from './decode-move-effects.js';
import { createSyncAction } from './ex-roles.js';
import { evaluateAttack, type MechanicsLookup } from './scenario.js';
import { moveGroupMp, withSyncField, type AttackTargetResolver, type ScoreTransition } from './battle-state.js';
import { TERRAIN_TYPE_IDS } from './terrain.js';

const fieldLive = (field: TimedField): boolean => (field.remainingActions === null || field.remainingActions > 0)
  && (field.remainingDurationSeconds === undefined || field.remainingDurationSeconds > 0);

export function enemyStatRanks(enemy: EnemyState) {
  return { attack: enemy.attackRank ?? 0, defense: enemy.defenseRank,
    specialAttack: enemy.specialAttackRank ?? 0, specialDefense: enemy.specialDefenseRank,
    speed: enemy.speedRank ?? 0, accuracy: enemy.accuracyRank ?? 0,
    evasiveness: enemy.evasivenessRank ?? 0, criticalRate: enemy.criticalRateRank ?? 0 };
}

/** The parts of an enemy that passives and move effects cannot change: what it is immune to. */
export function enemyImmunities(enemy: EnemyState): Pick<EnemyState, 'statDropImmunities' | 'conditionImmunities'> {
  return { ...(enemy.statDropImmunities ? { statDropImmunities: enemy.statDropImmunities } : {}),
    ...(enemy.conditionImmunities ? { conditionImmunities: enemy.conditionImmunities } : {}) };
}

export function enemyWithBattleRanks<T extends EnemyState>(enemy: T, state: PlannerBattleState, targetId = 'enemy'): T {
  const ranks = state.opponentStatRanks?.[targetId];
  return { ...enemy, attackRank: ranks?.attack ?? enemy.attackRank ?? 0,
    defenseRank: ranks?.defense ?? enemy.defenseRank,
    specialAttackRank: ranks?.specialAttack ?? enemy.specialAttackRank ?? 0,
    specialDefenseRank: ranks?.specialDefense ?? enemy.specialDefenseRank,
    speedRank: ranks?.speed ?? enemy.speedRank ?? 0, accuracyRank: ranks?.accuracy ?? enemy.accuracyRank ?? 0,
    evasivenessRank: ranks?.evasiveness ?? enemy.evasivenessRank ?? 0, criticalRateRank: ranks?.criticalRate ?? enemy.criticalRateRank ?? 0,
    conditions: [...(state.opponentConditions?.[targetId] ?? enemy.conditions ?? [])] };
}

export interface ActionDamageContext {
  builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection];
  mechanics: MechanicsLookup;
  enemy: EnemyState;
  weaknessTypeId: number;
  opponentCount: 1 | 2 | 3;
  /** ID of the enemy represented by this damage context. */
  targetId?: string;
}

export function actionsForBuilds(builds: readonly PairBuildSelection[]): PlannerAction[] {
  return builds.flatMap((build) => {
    const moves = pairMoves(build.pair).map((entry) => entry.move);
    return pairMoves(build.pair).flatMap(({ move, inBattle }) => {
      const without = formsWithout(build.pair, move.id);
      const during = {
        ...(inBattle?.forms ? { onlyInForms: inBattle.forms } : {}),
        ...(inBattle && !inBattle.forms && inBattle.replaces !== null ? { replacesMoveId: inBattle.replaces } : {}),
        ...(without.length ? { notInForms: without } : {}),
        ...(makesWayOnceUsed(build.pair, move.id) ? { makesWayOnceUsed: true } : {}),
      };
      if (isSyncMove(build.pair, move)) return [{ ...createSyncAction(build.pair, {
        isEx: build.isEx === true,
        exRoleUnlocked: build.exRoleUnlocked === true,
      }, move), ...during }];
      if (/\ban ally\b/i.test(move.description ?? '')) {
        return builds.map((target) => ({
          ...decodeMoveBattleEffects(move, build.pair.id, target.pair.id, moves), ...during,
          label: `${move.name} → ${target.pair.displayName}`,
        }));
      }
      return [{ ...decodeMoveBattleEffects(move, build.pair.id, undefined, moves), ...during }];
    });
  });
}

/**
 * Damage multiplier of the active allied circles for one category. Circles of different regions and kinds are active side by side and
 * multiply, as in PoMaTools (checked 2026-12-23): physical / special ×1.2, 1.3, 1.4 and defensive ×1.1, 1.15, 1.2 with one, two and three
 * pairs of the region.
 */
export function circleMultiplier(circleIds: readonly string[], category: 'physical' | 'special', pairs: readonly StructuredPair[]): number {
  return [...new Set(circleIds)].reduce((product, id) => {
    const match = /^(.+) Circle \((Physical|Special|Defensive)\)$/.exec(id);
    if (!match || (match[2] !== 'Defensive' && match[2]!.toLowerCase() !== category)) return product;
    const count = Math.min(3, pairs.filter((pair) => pair.teamSkills.some((skill) => skill.theme === match[1])).length);
    const base = match[2] === 'Defensive' ? 0.05 : 0.1;
    return product * (1 + (base + count * base));
  }, 1);
}

function circleBoost(state: PlannerBattleState, action: PlannerAction, context: ActionDamageContext): number {
  if (!action.damageCategory) return 0;
  const active = state.fields.filter((field) => field.kind === 'circle' && field.side === 'allies' && fieldLive(field)).map((field) => field.id);
  return circleMultiplier(active, action.damageCategory, context.builds.map((build) => build.pair)) - 1;
}

/**
 * A pair's form for this action's damage: its current form; for the actor, a Greninja-style swap before a move of that
 * type, or its Mega form on the sync move that Mega Evolves it.
 */
function damageForm(before: PlannerBattleState, action: PlannerAction, build: PairBuildSelection, context: ActionDamageContext): string | undefined {
  const current = before.pairStates[build.pair.id]?.form;
  if (build.pair.id !== action.actorPairId || !build.pair.forms) return current;
  if (action.kind === 'sync' && action.transformsActor) {
    const mega = build.pair.forms.find((form) => form.kind === 'mega');
    if (mega) return mega.name;
  }
  const typeName = POKEMON_TYPES.find(([id]) => id === action.typeId)?.[1];
  const passives = pairInForm(build.pair, current).passiveSkillIds.flatMap((id) => context.mechanics.passives.get(id) ?? []);
  const swaps = typeName && passives.some((m) => m.kind === 'spec-rule' && m.rule.kind === 'modifier'
    && m.rule.modifier.kind === 'swap-form-before-move-type' && m.rule.modifier.type === typeName);
  return swaps ? build.pair.forms.find((form) => form.kind === 'sync-variant' && form.name.endsWith(`: ${typeName}`))?.name ?? current : current;
}

const pairForms = new WeakMap<StructuredPair, Map<string | undefined, StructuredPair>>();
/** pairInForm, kept: a search asks for the same few forms on every step. */
function knownForm(pair: StructuredPair, form: string | undefined): StructuredPair {
  const known = pairForms.get(pair) ?? new Map<string | undefined, StructuredPair>();
  pairForms.set(pair, known);
  if (!known.has(form)) known.set(form, pairInForm(pair, form));
  return known.get(form)!;
}
const limited = new WeakMap<StructuredPair, PlannerAction[]>();
/** The pair's moves with limited uses. */
function limitedMoves(build: PairBuildSelection): PlannerAction[] {
  if (!limited.has(build.pair)) limited.set(build.pair, actionsForBuilds([build]).filter((action) => action.maximumUses));
  return limited.get(build.pair)!;
}

export function evaluateActionDamage(
  before: PlannerBattleState,
  action: PlannerAction,
  context: ActionDamageContext,
): AttackEvaluation | null {
  if (!action.damageCategory) return null;
  before = withSyncField(before, action);
  // Every pair fights in its current form; the actor in the form it has when the move lands.
  const builds = context.builds.map((build) => ({ ...build, pair: knownForm(build.pair, damageForm(before, action, build, context)) }));
  const focal = builds.find((build) => build.pair.id === action.actorPairId);
  if (!focal) return null;
  // Ally-target variants retain the move ID before their target suffix.
  const moveId = Number(action.id.split('@')[0]);
  const move = findPairMove(focal.pair, moveId);
  if (!move) return null;
  const partners = builds.filter((build) => build.pair.id !== focal.pair.id);
  if (partners.length !== 2) return null;
  const pairState = before.pairStates[focal.pair.id];
  const weatherField = before.weatherWearsOff ? undefined : before.fields.find(field => field.kind === 'weather'
    && (field.remainingActions === null || field.remainingActions > 0)
    && (field.remainingDurationSeconds === undefined || field.remainingDurationSeconds > 0));
  const weatherIds = { sun: 'sun', sunny: 'sun', sunlight: 'sun', rain: 'rain', rainy: 'rain',
    sandstorm: 'sandstorm', hail: 'hail' } as const;
  const weatherKey = weatherField?.id.trim().toLowerCase() as keyof typeof weatherIds | undefined;
  const weather = weatherKey ? weatherIds[weatherKey] ?? 'none' : 'none';
  const terrain = before.fields.find(field => field.kind === 'terrain'
    && TERRAIN_TYPE_IDS[field.id] !== undefined
    && (field.remainingActions === null || field.remainingActions > 0)
    && (field.remainingDurationSeconds === undefined || field.remainingDurationSeconds > 0));
  const zoneTypes: Record<string, number> = Object.fromEntries(POKEMON_TYPES.map(([id, name]) => [`${name} Zone`, id]));
  const zone = before.fields.find(field => field.kind === 'zone' && zoneTypes[field.id] !== undefined
    && (field.remainingActions === null || field.remainingActions > 0)
    && (field.remainingDurationSeconds === undefined || field.remainingDurationSeconds > 0));
  // PoMaTools' move 6183 handler is 100% + 50% per positive user Grass
  // Type Rebuff rank. This is separate from target rebuff damage scaling.
  const userRebuffPowerMultiplier = moveId === 6183
    ? 1 + Math.max(0, pairState?.typeRebuffRanks[5] ?? 0) * 0.5
    : 1;
  return evaluateAttack({
    focal,
    partners: [partners[0]!, partners[1]!],
    moveId,
    enemy: { ...enemyWithBattleRanks(context.enemy, before, context.targetId), typeRebuffRanks: before.opponentRebuffRanks?.[context.targetId ?? 'enemy']
      ?? context.enemy.typeRebuffRanks },
    state: {
      moveUses: pairState?.actionUses[moveId] ?? 0,
      moveUsesByName: Object.fromEntries(limitedMoves(focal)
        .map(candidate => [candidate.moveName ?? candidate.label,
          pairState?.remainingUses[candidate.id.split('@')[0]!] ?? candidate.maximumUses!])),
      targetMoveBreaks: Object.fromEntries(Object.entries(before.opponentBreaks?.[context.targetId ?? 'enemy'] ?? {})
        .filter(([, effect]) => effect && effect.remainingMoves > 0).map(([category, effect]) => [category, effect!.multiplier])),
      currentHPPercent: pairState?.currentHPPercent ?? 100,
      userStatusConditions: [...(pairState?.statusConditions ?? [])],
      attackRank: pairState?.attackRank ?? 0,
      specialAttackRank: pairState?.specialAttackRank ?? 0,
      defenseRank: pairState?.defenseRank ?? 0,
      specialDefenseRank: pairState?.specialDefenseRank ?? 0,
      speedRank: pairState?.speedRank ?? 0,
      evasivenessRank: pairState?.evasivenessRank ?? 0,
      accuracyRank: pairState?.accuracyRank ?? 0,
      criticalRateRank: pairState?.criticalRateRank ?? 0,
      moveGaugeUsed: Math.min(6, Math.floor(before.moveGauge)),
      // +3 guarantees ordinary moves, but not syncs. No proc odds are inferred.
      critical: action.guaranteedCritical === true || pairState?.criticalNext === true
        || (!isSyncMove(focal.pair, move) && (pairState?.criticalRateRank ?? 0) >= 3),
      syncBuffRanks: before.syncBuffRanks,
      weather, ...(weatherField && weather !== 'none' ? { weatherVariant: weatherField.variant ?? 'normal' } : {}),
      terrainTypeId: terrain ? TERRAIN_TYPE_IDS[terrain.id]! : null,
      ...(terrain ? { terrainVariant: terrain.variant ?? 'normal' } : {}),
      zoneTypeId: zone ? zoneTypes[zone.id]! : null, ...(zone ? { zoneVariant: zone.variant ?? 'normal' } : {}),
      superEffective: move.typeId === context.weaknessTypeId,
      superEffectiveUpNext: pairState?.superEffectiveUpNext ?? false,
      physicalMovesUpNext: pairState?.physicalMovesUpNext ?? 0,
      specialMovesUpNext: pairState?.specialMovesUpNext ?? 0,
      syncMoveUpNext: pairState?.syncMoveUpNext ?? 0,
      targetCount: context.opponentCount,
      ignoreAoeDecay: false,
      circleDamageBoost: circleBoost(before, action, context),
      alliedCircleActive: before.fields.some(field => field.kind === 'circle' && field.side === 'allies' && fieldLive(field)),
      alliedCircleIds: before.fields.filter(field => field.kind === 'circle' && field.side === 'allies' && fieldLive(field)).map(field => field.id),
      opponentDamageFields: before.fields.filter(field => field.kind === 'damage-field' && field.side === 'opponents' && fieldLive(field)).map(field => field.id),
      opponentFieldEffects: before.fields.filter(field => field.kind === 'effect' && field.side === 'opponents' && fieldLive(field)).map(field => field.id),
      physicalDamageReduction: before.fields.some((field) => field.id === 'Physical Damage Reduction'),
      specialDamageReduction: before.fields.some((field) => field.id === 'Special Damage Reduction'),
      movePowerMultiplier: userRebuffPowerMultiplier,
      ...(pairState?.syncTeraTypeId !== undefined ? { syncTeraTypeId: pairState.syncTeraTypeId } : {}),
      userInterference: (['confused', 'flinching', 'trapped'] as const).filter((condition) => pairState?.[condition]),
      ...(pairState?.form ?? focal.pair.baseForm ? { userForm: pairState?.form ?? focal.pair.baseForm } : {}),
      lastAllyStanding: Object.entries(before.pairStates).every(([id, pair]) => id === focal.pair.id || pair.currentHPPercent === 0),
      alliedFieldEffects: before.fields.filter((field) => field.kind === 'effect' && field.side === 'allies' && fieldLive(field)).map((field) => field.id),
      ...(pairState?.moveGroupIds ? { moveGroupsMp: Object.fromEntries((['berry', 'status', 'heals', 'trainer', 'buddy'] as const)
        .map((group) => [group, moveGroupMp(before, focal.pair.id, group)])) } : {}),
      weaknessTypeId: context.weaknessTypeId,
      syncsUsed: pairState?.syncsUsed ?? 0,
      ...(before.opponentEntryRebuffsApplied ? { entryRebuffsApplied: true } : {}),
      ...(action.multistrike && (action.multistrike.raised || action.selectedOutcomeIds?.some((id) => id.startsWith(`hits:${action.id}:`))) ? { hits: pickedHits(action) } : {}),
    },
  }, context.mechanics);
}

/** The simulator currently represents opponents with one shared enemy snapshot. */
export function damageAttackTargets(context: ActionDamageContext): AttackTargetResolver {
  return () => [{ targetId: context.targetId ?? 'enemy', weaknessTypeId: context.weaknessTypeId,
    typeRebuffRanks: context.enemy.typeRebuffRanks, statRanks: enemyStatRanks(context.enemy), conditions: context.enemy.conditions ?? [],
    ...enemyImmunities(context.enemy) }];
}

export function maximumDamageTransition(context: ActionDamageContext): ScoreTransition {
  const transition: ScoreTransition = (before, action, _after, accumulated) =>
    accumulated + (evaluateActionDamage(before, action, context)?.scoreRolls.at(-1)?.damage ?? 0);
  transition.attackTargets = damageAttackTargets(context);
  return transition;
}

/** One opponent in a multi-enemy battle: same Def / Sp. Def / weakness as the others, its own ranks, rebuffs and conditions. */
export type EnemyTarget = EnemyState & { id: string };
export interface PerEnemyDamage { targetId: string; rolls: Array<{ roll: number; damage: number }>; evaluation: AttackEvaluation }

/**
 * Damage of one action across the enemies still on the field (user-confirmed: each target takes its own damage
 * calculation, roll and critical hit). The action hits `selectedId`, or every enemy when the attack hits all targets
 * (all-target moves, EX strike syncs, targeting changes: the evaluation's own targetsHit decides). Multi-target decay
 * uses the number of enemies on the field. `total` adds the per-enemy rolls roll by roll (its first/last entries are the
 * exact minimum/maximum; intermediate entries assume the same roll on every target).
 */
export function evaluateActionDamageAcross(before: PlannerBattleState, action: PlannerAction, context: ActionDamageContext,
  enemies: readonly EnemyTarget[], selectedId: string): { hitIds: string[]; perEnemy: PerEnemyDamage[]; total: Array<{ roll: number; damage: number }> } | null {
  const selected = enemies.find((enemy) => enemy.id === selectedId);
  if (!selected) throw new Error(`Target ${selectedId} is not on the field.`);
  const opponentCount = enemies.length as 1 | 2 | 3;
  const evaluate = (enemy: EnemyTarget) => evaluateActionDamage(before, action, { ...context, enemy, targetId: enemy.id, opponentCount });
  const first = evaluate(selected);
  if (!first) return null;
  const hit = first.targetsHit > 1 ? [...enemies] : [selected];
  // Everything of an enemy that its damage depends on: enemies in the same state take the same damage.
  const stateOf = ({ id, ...enemy }: EnemyTarget) => JSON.stringify([{ ...enemyWithBattleRanks(enemy, before, id), label: null, maxHp: null }, before.opponentRebuffRanks?.[id], before.opponentBreaks?.[id]]);
  const evaluations = new Map([[stateOf(selected), first]]);
  const perEnemy = hit.map((enemy): PerEnemyDamage => {
    const state = stateOf(enemy), evaluation = evaluations.get(state) ?? evaluate(enemy)!;
    evaluations.set(state, evaluation);
    // scoreRolls already multiply one target's damage by the targets hit; take one target's share.
    return { targetId: enemy.id, evaluation, rolls: evaluation.scoreRolls.map((roll) => ({ roll: roll.roll, damage: roll.damage / evaluation.targetsHit })) };
  });
  const total = perEnemy[0]!.rolls.map((roll, index) => ({ roll: roll.roll, damage: perEnemy.reduce((sum, entry) => sum + entry.rolls[index]!.damage, 0) }));
  return { hitIds: hit.map((enemy) => enemy.id), perEnemy, total };
}

/** Enemies a non-damaging action reaches: every enemy for all-target moves, otherwise the selected one. */
export function actionTargetIds(action: PlannerAction, enemies: readonly { id: string }[], selectedId: string): string[] {
  return action.moveTarget === 'OpponentAll' || action.moveTarget === 'OpponentField' ? enemies.map((enemy) => enemy.id) : [selectedId];
}
