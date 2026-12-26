import type { TypedMechanic } from '../domain/mechanics.js';
import { POKEMON_TYPES } from '../domain/pokemon-types.js';
import { TERRAIN_TYPE_IDS } from './terrain.js';

export interface MechanicOverrideDocument {
  schemaVersion: 1;
  passives: Record<string, TypedMechanic[]>;
}

/** The one effect on the allied field that a passive can put up. */
const isGaugeAcceleration = (field: Record<string, unknown>) => field.kind === 'effect' && field.id === 'Move Gauge Acceleration';

const KINDS = new Set<TypedMechanic['kind']>([
  'ignored-healing',
  'ignored-passive',
  'attack-success-free-move-next',
  'stat-lowering-immunity', 'entry-type-move-multiplier', 'team-scaled-incoming-damage-reduction', 'ally-circle-next',
  'first-status-opponent-effects', 'move-success-field', 'sync-mp-power', 'incoming-damage-reduction', 'critical-immunity',
  'attack-success-target-stat', 'first-status-move-countdown', 'first-mp-exhaustion', 'first-move-mp-restore',
  'first-sync-field',
  'first-attack-field',
  'first-move-next',
  'first-attack-target-rebuff',
  'interference-cleanse',
  'flinch-immunity',
  'confusion-immunity',
  'status-immunity',
  'status-cleanse',
  'mp-refresh', 'move-gauge-refresh', 'stat-add', 'move-power-add', 'move-accuracy-add', 'learn-move', 'passive-reference', 'additional-move-effect',
  'damage-boost', 'stat-rank-scaled-damage-boost', 'team-scaled-damage-boost', 'type-rebuff-change', 'guaranteed-critical',
  'total-stat-rank-scaled-damage-boost',
  'team-scaled-countdown-reduction', 'countdown-reduction', 'entry-next', 'entry-type-rebuff', 'entry-team-stat',
  'first-status-self-stat', 'entry-field', 'entry-self-stat', 'move-success-team-stat', 'move-success-self-stat', 'field-triggered-next', 'field-duration-extension',
  'ally-targeted-super-effective-next', 'ally-attack-next', 'team-sync-follow-up',
  'circle-applies-damage-reduction', 'unsupported',
]);

export const emptyMechanicOverrides = (): MechanicOverrideDocument => ({ schemaVersion: 1, passives: {} });

export function parseMechanicList(value: string): TypedMechanic[] {
  const parsed = JSON.parse(value) as unknown;
  if (!Array.isArray(parsed) || parsed.length === 0) throw new Error('A passive override must be a non-empty JSON array.');
  for (const [index, mechanic] of parsed.entries()) {
    if (!mechanic || typeof mechanic !== 'object' || !('kind' in mechanic)
      || typeof mechanic.kind !== 'string' || !KINDS.has(mechanic.kind as TypedMechanic['kind'])) {
      throw new Error(`Mechanic ${index + 1} has an unknown or missing kind.`);
    }
    if (mechanic.kind === 'ignored-healing' && (typeof (mechanic as Record<string, unknown>).reason !== 'string'
      || Object.keys(mechanic).some((key) => !['kind', 'reason'].includes(key)))) throw new Error('Invalid ignored healing marker.');
    if (mechanic.kind === 'ignored-passive') {
      const m = mechanic as Record<string, unknown>;
      if (!['move-gauge', 'status'].includes(String(m.category)) || typeof m.reason !== 'string'
        || Object.keys(m).some((key) => !['kind', 'category', 'reason'].includes(key))) throw new Error('Invalid ignored passive marker.');
    }
    if (mechanic.kind === 'attack-success-free-move-next') {
      const m = mechanic as Record<string, unknown>;
      const c = m.condition as Record<string, unknown> | undefined;
      if (m.target !== 'self' || !c || c.kind !== 'target-status' || c.status !== 'paralyzed'
        || Object.keys(c).some(key => !['kind', 'status'].includes(key))
        || (m.moveId !== undefined && (typeof m.moveId !== 'number' || !Number.isInteger(m.moveId) || m.moveId <= 0))
        || Object.keys(m).some(key => !['kind', 'target', 'condition', 'moveId'].includes(key))) {
        throw new Error(`Mechanic ${index + 1} has invalid free move parameters.`);
      }
    }
    if (['stat-lowering-immunity', 'entry-type-move-multiplier', 'team-scaled-incoming-damage-reduction', 'ally-circle-next', 'entry-team-stat', 'team-scaled-damage-boost'].includes(mechanic.kind)) {
      const m = mechanic as Record<string, unknown>;
      const rank = (v: unknown, cap = 6) => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= cap;
      const coefficient = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
      let valid = false;
      let keys: string[] = [];
      if (m.kind === 'stat-lowering-immunity') {
        keys = ['kind', 'stat', 'target'];
        valid = m.target === 'self' && ['attack', 'specialAttack', 'defense', 'specialDefense', 'speed', 'accuracy', 'evasiveness', 'criticalRate'].includes(String(m.stat));
      } else if (m.kind === 'entry-type-move-multiplier') {
        keys = ['kind', 'typeId', 'multiplier'];
        valid = rank(m.typeId, 18) && typeof m.multiplier === 'number' && Number.isFinite(m.multiplier) && m.multiplier > 0;
      } else if (m.kind === 'team-scaled-incoming-damage-reduction' || m.kind === 'team-scaled-damage-boost') {
        keys = ['kind', 'scope', 'theme', 'base', 'perAdditionalPair', 'maximum', ...(m.kind === 'team-scaled-damage-boost' ? ['category'] : [])];
        const parameter = m.kind === 'team-scaled-incoming-damage-reduction' ? coefficient
          : (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
        valid = (m.kind === 'team-scaled-incoming-damage-reduction' ? m.scope === 'move-and-sync'
          : ['move', 'sync', 'max', 'all', 'move-and-sync'].includes(String(m.scope)))
          && typeof m.theme === 'string' && !!m.theme.trim()
          && (m.category === undefined || ['physical', 'special'].includes(String(m.category)))
          && parameter(m.base) && parameter(m.perAdditionalPair) && parameter(m.maximum) && Number(m.maximum) >= Number(m.base);
      } else if (m.kind === 'ally-circle-next') {
        keys = ['kind', 'next', 'ranks', 'target'];
        valid = ['physical', 'special'].includes(String(m.next)) && ['self', 'all-allies'].includes(String(m.target)) && rank(m.ranks, 10);
      } else {
        keys = ['kind', 'stat', 'ranks'];
        valid = ['attack', 'specialAttack', 'defense', 'specialDefense', 'speed', 'criticalRate'].includes(String(m.stat))
          && rank(m.ranks, m.stat === 'criticalRate' ? 3 : 6);
      }
      if (!valid || Object.keys(m).some(key => !keys.includes(key))) throw new Error('Invalid ' + m.kind + ' parameters.');
    }
    if (mechanic.kind === 'field-triggered-next') {
      const m = mechanic as Record<string, unknown>;
      if (typeof m.field !== 'string' || !m.field.trim()
        || !['physical', 'special', 'sync'].includes(String(m.next)) || m.target !== 'all-allies'
        || typeof m.ranks !== 'number' || !Number.isInteger(m.ranks) || m.ranks < 1 || m.ranks > 10
        || (m.trigger !== undefined && (m.trigger !== 'ally-wtz' || m.field !== 'weather-terrain-zone'))
        || Object.keys(m).some(key => !['kind', 'field', 'next', 'ranks', 'target', 'trigger'].includes(key)))
        throw new Error('Invalid field-triggered-next parameters.');
    }
    if (mechanic.kind === 'critical-immunity') {
      const m = mechanic as Record<string, unknown>;
      const c = m.condition as Record<string, unknown> | undefined;
      if (m.target !== 'all-allies' || !c || c.kind !== 'allied-circle-active'
        || Object.keys(c).length !== 1 || Object.keys(m).some(key => !['kind', 'target', 'condition'].includes(key)))
        throw new Error('Invalid critical-immunity parameters.');
    }
    if (['first-status-opponent-effects', 'move-success-field', 'sync-mp-power', 'incoming-damage-reduction'].includes(mechanic.kind)) {
      const m = mechanic as Record<string, unknown>;
      const finitePositive = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0;
      const field = m.field as Record<string, unknown> | undefined;
      const moveValid = m.moveId === undefined || (finitePositive(m.moveId) && Number.isInteger(m.moveId));
      let valid = true;
      let keys: string[];
      if (m.kind === 'first-status-opponent-effects' || m.kind === 'move-success-field') {
        valid = moveValid && !!field && typeof field.id === 'string'
          && ((field.kind === 'zone' && POKEMON_TYPES.some(([, name]) => `${name} Zone` === field.id))
            || (m.kind === 'move-success-field' && field.kind === 'circle' && field.id === 'Sinnoh Circle (Special)'))
          && Object.keys(field).every(key => ['kind', 'id'].includes(key));
        keys = ['kind', 'field', 'moveId'];
        if (m.kind === 'first-status-opponent-effects') {
          const effect = m.break as Record<string, unknown> | undefined;
          valid &&= m.usesPerBattle === 1 && !!effect && ['physical', 'special'].includes(String(effect.category))
            && finitePositive(effect.multiplier) && Number(effect.multiplier) >= 1
            && finitePositive(effect.opponentMoves) && Number.isInteger(effect.opponentMoves)
            && Object.keys(effect).every(key => ['category', 'multiplier', 'opponentMoves'].includes(key));
          keys.push('usesPerBattle', 'break');
        }
      } else if (m.kind === 'sync-mp-power') {
        keys = ['kind', 'moveName', 'amount', 'additive'];
        valid = typeof m.moveName === 'string' && !!m.moveName.trim() && finitePositive(m.amount)
          && Number.isInteger(m.amount) && finitePositive(m.additive);
      } else {
        keys = ['kind', 'scope', 'additive', 'condition', 'target'];
        const condition = m.condition as Record<string, unknown> | undefined;
        valid = m.scope === 'move' && m.target === 'self' && finitePositive(m.additive) && Number(m.additive) <= 1
          && !!condition && condition.kind === 'allied-circle-active' && Object.keys(condition).length === 1;
      }
      if (!valid || Object.keys(m).some(key => !keys.includes(key))) throw new Error(`Mechanic ${index + 1} has invalid ${m.kind} parameters.`);
    }
    if (['attack-success-target-stat', 'first-status-move-countdown', 'first-mp-exhaustion', 'first-move-mp-restore'].includes(mechanic.kind)) {
      const m = mechanic as Record<string, unknown>;
      const moveValid = m.moveId === undefined || (typeof m.moveId === 'number' && Number.isInteger(m.moveId) && m.moveId > 0);
      let valid = moveValid;
      let keys: string[];
      if (m.kind === 'attack-success-target-stat') {
        keys = ['kind', 'stat', 'ranks', 'condition', 'moveId'];
        const c = m.condition as Record<string, unknown> | undefined;
        valid &&= ['attack', 'defense', 'specialDefense'].includes(String(m.stat)) && typeof m.ranks === 'number'
          && Number.isInteger(m.ranks) && m.ranks >= -6 && m.ranks <= -1 && !!c
          && ((c.kind === 'always' && Object.keys(c).length === 1)
            || (c.kind === 'target-status' && c.status === 'paralyzed' && Object.keys(c).length === 2));
      } else if (m.kind === 'first-move-mp-restore') {
        keys = ['kind', 'amount', 'usesPerBattle', 'moveId'];
        valid &&= m.usesPerBattle === 1 && typeof m.amount === 'number' && Number.isInteger(m.amount) && m.amount >= 1 && m.amount <= 6;
      } else if (m.kind === 'first-status-move-countdown') {
        keys = ['kind', 'ranks', 'usesPerBattle', 'moveId'];
        valid &&= m.usesPerBattle === 1 && typeof m.ranks === 'number' && Number.isInteger(m.ranks) && m.ranks >= 1 && m.ranks <= 9;
      } else {
        keys = ['kind', 'amount', 'selector', 'usesPerBattle', 'moveId'];
        const s = m.selector as Record<string, unknown> | undefined;
        valid &&= m.usesPerBattle === 1 && typeof m.amount === 'number' && Number.isInteger(m.amount) && m.amount >= 1 && m.amount <= 6 && !!s
          && ((s.kind === 'tag' && s.tag === 'Berry' && Object.keys(s).length === 2)
            || (s.kind === 'move-name' && typeof s.name === 'string' && !!s.name.trim() && Object.keys(s).length === 2));
      }
      if (!valid || Object.keys(m).some(key => !keys.includes(key))) throw new Error(`Mechanic ${index + 1} has invalid trigger parameters.`);
    }
    if (mechanic.kind === 'guaranteed-critical') {
      const m = mechanic as Record<string, unknown>;
      if (!['move-and-sync', 'sync'].includes(String(m.scope))
        || Object.keys(m).some(key => !['kind', 'scope'].includes(key))) {
        throw new Error(`Mechanic ${index + 1} has invalid guaranteed critical parameters.`);
      }
    }
    if (mechanic.kind === 'first-status-self-stat') {
      const m = mechanic as Record<string, unknown>;
      if (m.stat !== 'specialAttack' || !Number.isInteger(m.ranks) || Number(m.ranks) < 1 || Number(m.ranks) > 6
        || m.usesPerBattle !== 1 || (m.moveId !== undefined && (!Number.isInteger(m.moveId) || Number(m.moveId) <= 0))
        || Object.keys(m).some(key => !['kind', 'stat', 'ranks', 'usesPerBattle', 'moveId'].includes(key)))
        throw new Error(`Mechanic ${index + 1} has invalid first status self stat parameters.`);
    }
    if (mechanic.kind === 'entry-self-stat') {
      const m = mechanic as Record<string, unknown>;
      if (!['criticalRate', 'specialAttack'].includes(String(m.stat)) || typeof m.ranks !== 'number' || !Number.isInteger(m.ranks)
        || m.ranks < 1 || m.ranks > (m.stat === 'criticalRate' ? 3 : 6)
        || Object.keys(m).some(key => !['kind', 'stat', 'ranks'].includes(key))) {
        throw new Error(`Mechanic ${index + 1} has invalid entry self stat parameters.`);
      }
    }
    if (mechanic.kind === 'move-success-self-stat') {
      const m = mechanic as Record<string, unknown>;
      if (m.stat !== 'criticalRate' || typeof m.ranks !== 'number' || !Number.isInteger(m.ranks)
        || m.ranks < 1 || m.ranks > 3
        || (m.moveId !== undefined && (typeof m.moveId !== 'number' || !Number.isInteger(m.moveId) || m.moveId <= 0))
        || Object.keys(m).some(key => !['kind', 'stat', 'ranks', 'moveId'].includes(key))) {
        throw new Error(`Mechanic ${index + 1} has invalid move success self stat parameters.`);
      }
    }
    if (mechanic.kind === 'entry-field') {
      const m = mechanic as Record<string, unknown>;
      const field = m.field as Record<string, unknown> | undefined;
      if (!field || !(['weather', 'terrain', 'zone', 'circle'].includes(String(field.kind)) || isGaugeAcceleration(field))
        || typeof field.id !== 'string' || !field.id.trim()
        || typeof m.extensionSeconds !== 'number' || !Number.isFinite(m.extensionSeconds) || m.extensionSeconds < 0
        || Object.keys(m).some(key => !['kind', 'field', 'extensionSeconds'].includes(key))
        || (field.variant !== undefined && (field.variant !== 'ex' || field.kind !== 'zone'
          || !POKEMON_TYPES.some(([, name]) => `${name} Zone` === field.id)))
        || Object.keys(field).some(key => !['kind', 'id', 'variant'].includes(key))) {
        throw new Error(`Mechanic ${index + 1} has invalid entry field parameters.`);
      }
    }
    if (mechanic.kind === 'first-attack-target-rebuff') {
      const m = mechanic as Record<string, unknown>;
      const fixed = m.type === 'fixed';
      const validType = fixed ? Number.isInteger(m.typeId) && Number(m.typeId) >= 1 && Number(m.typeId) <= 18
        : m.type === 'target-weakness';
      if (m.target !== 'attack-target' || !validType || m.ranks !== -1 || m.usesPerBattle !== 1
        || Object.keys(m).some(key => !['kind', 'target', 'type', 'ranks', 'usesPerBattle', ...(fixed ? ['typeId'] : [])].includes(key))) {
        throw new Error(`Mechanic ${index + 1} has invalid first attack target rebuff parameters.`);
      }
    }
    if (mechanic.kind === 'first-sync-field') {
      const m = mechanic as Record<string, unknown>;
      const field = m.field as Record<string, unknown> | undefined;
      if (m.usesPerBattle !== 1 || !field || !(isGaugeAcceleration(field) || field.kind === 'zone' && (field.id === 'Rock Zone' || field.id === 'Poison Zone' || field.id === 'Dragon Zone'))
        || Object.keys(m).some(key => !['kind', 'field', 'usesPerBattle'].includes(key))
        || Object.keys(field).some(key => !['kind', 'id'].includes(key))) {
        throw new Error(`Mechanic ${index + 1} has invalid first sync field parameters.`);
      }
    }
    if (mechanic.kind === 'first-attack-field') {
      const m = mechanic as Record<string, unknown>;
      const field = m.field as Record<string, unknown> | undefined;
      if (m.usesPerBattle !== 1 || !field
        || !((field.kind === 'circle' && field.id === 'Sinnoh Circle (Special)' && field.variant === undefined)
          || (field.kind === 'zone' && ((field.id === 'Dragon Zone' && field.variant === undefined)
          || (field.id === 'Flying Zone' && (field.variant === undefined || field.variant === 'ex')))))
        || Object.keys(m).some(key => !['kind', 'field', 'usesPerBattle'].includes(key))
        || Object.keys(field).some(key => !['kind', 'id', 'variant'].includes(key))) {
        throw new Error(`Mechanic ${index + 1} has invalid first attack field parameters.`);
      }
    }
    if (mechanic.kind === 'first-move-next') {
      const m = mechanic as Record<string, unknown>;
      if (m.next !== 'special' || m.ranks !== 1 || m.target !== 'all-allies' || m.usesPerBattle !== 1
        || Object.keys(m).some(key => !['kind', 'next', 'ranks', 'target', 'usesPerBattle'].includes(key))) {
        throw new Error(`Mechanic ${index + 1} has invalid first move next parameters.`);
      }
    }
    if (mechanic.kind === 'damage-boost') {
      const m = mechanic as Record<string, unknown>;
      const condition = m.condition as Record<string, unknown> | undefined;
      if (condition?.kind === 'terrain') {
        if (!['move', 'sync', 'max', 'all', 'move-and-sync'].includes(String(m.scope))
          || typeof m.additive !== 'number' || !Number.isFinite(m.additive) || m.additive < 0
          || typeof condition.terrain !== 'string'
          || (condition.terrain !== 'any' && TERRAIN_TYPE_IDS[condition.terrain] === undefined)
          || Object.keys(condition).some(key => !['kind', 'terrain'].includes(key))
          || Object.keys(m).some(key => !['kind', 'scope', 'additive', 'condition', 'target'].includes(key))) {
          throw new Error(`Mechanic ${index + 1} has invalid terrain damage boost parameters.`);
        }
      }
      if (condition?.kind === 'zone') {
        if (!['move', 'sync', 'max', 'all', 'move-and-sync'].includes(String(m.scope))
          || typeof m.additive !== 'number' || !Number.isFinite(m.additive) || m.additive < 0
          || (condition.zone !== 'any' && !POKEMON_TYPES.some(([, name]) => name === condition.zone))
          || Object.keys(condition).some(key => !['kind', 'zone'].includes(key))
          || Object.keys(m).some(key => !['kind', 'scope', 'additive', 'condition', 'target'].includes(key))) {
          throw new Error(`Mechanic ${index + 1} has invalid zone damage boost parameters.`);
        }
      }
      if ((m.target !== undefined && !['self', 'all-allies'].includes(String(m.target)))) {
        throw new Error(`Mechanic ${index + 1} has invalid damage boost target.`);
      }
      if (condition?.kind === 'user-hp-below-full'
        && (m.target !== 'self' || m.scope !== 'move' || Object.keys(condition).some(key => key !== 'kind'))) {
        throw new Error(`Mechanic ${index + 1} has invalid user HP damage boost parameters.`);
      }
      if (m.target !== undefined || condition?.kind === 'user-hp-below-full' || condition?.kind === 'allied-circle-active' || condition?.kind === 'target-rebuff-lowered' || condition?.kind === 'target-status-any') {
        if (!['move', 'sync', 'max', 'all', 'move-and-sync'].includes(String(m.scope))
          || typeof m.additive !== 'number' || !Number.isFinite(m.additive) || m.additive < 0
          || !condition || !['always', 'critical-hit', 'weather', 'terrain', 'zone', 'target-status',
            'user-hp-below-full', 'target-condition-any', 'target-status-any', 'stat-rank', 'team-theme-count', 'super-effective', 'allied-circle-active', 'target-rebuff-lowered'].includes(String(condition.kind))
          || (['allied-circle-active', 'target-rebuff-lowered', 'target-status-any'].includes(String(condition.kind)) && Object.keys(condition).some(key => key !== 'kind'))
          || Object.keys(m).some(key => !['kind', 'scope', 'additive', 'condition', 'target'].includes(key))) {
          throw new Error(`Mechanic ${index + 1} has invalid targeted or circle damage boost parameters.`);
        }
      }
      if (condition?.kind === 'stat-rank' && condition.stat === 'evasiveness') {
        if (condition.subject !== 'user' || !['raised', 'lowered'].includes(String(condition.direction))
          || Object.keys(condition).some(key => !['kind', 'subject', 'stat', 'direction'].includes(key))) {
          throw new Error(`Mechanic ${index + 1} has invalid evasiveness rank condition.`);
        }
      }
      if (condition?.kind === 'target-condition-any') {
        if (!['move', 'sync', 'max', 'all', 'move-and-sync'].includes(String(m.scope))
          || typeof m.additive !== 'number' || !Number.isFinite(m.additive) || m.additive < 0
          || !Array.isArray(condition.conditions) || !condition.conditions.length
          || new Set(condition.conditions).size !== condition.conditions.length
          || condition.conditions.some(value => !['flinching', 'confused', 'trapped', 'restrained'].includes(String(value)))
          || Object.keys(condition).some(key => !['kind', 'conditions'].includes(key))
          || Object.keys(m).some(key => !['kind', 'scope', 'additive', 'condition', 'target'].includes(key))) {
          throw new Error(`Mechanic ${index + 1} has invalid any-of target condition parameters.`);
        }
      }
    }
    if (mechanic.kind === 'total-stat-rank-scaled-damage-boost') {
      const m = mechanic as Record<string, unknown>;
      const stats = ['attack', 'defense', 'specialAttack', 'specialDefense', 'speed', 'accuracy', 'evasiveness', 'criticalRate'];
      if (!['move', 'sync'].includes(String(m.scope)) || m.subject !== 'target' || m.direction !== 'lowered'
        || !Array.isArray(m.stats) || !m.stats.length || new Set(m.stats).size !== m.stats.length
        || m.stats.some(stat => !stats.includes(String(stat)))
        || !Array.isArray(m.multipliers) || m.multipliers.length < 2 || m.multipliers[0] !== 0
        || m.multipliers.some(value => typeof value !== 'number' || !Number.isFinite(value) || value < 0)
        || Object.keys(m).some(key => !['kind', 'scope', 'subject', 'stats', 'direction', 'multipliers'].includes(key))) {
        throw new Error(`Mechanic ${index + 1} has invalid total stat rank scaling parameters.`);
      }
    }
    if (mechanic.kind === 'stat-rank-scaled-damage-boost') {
      const m = mechanic as Record<string, unknown>;
      if (!['move', 'sync', 'all'].includes(String(m.scope)) || m.subject !== 'user'
        || !['attack', 'specialAttack', 'speed'].includes(String(m.stat)) || !['raised', 'lowered'].includes(String(m.direction))
        || !Array.isArray(m.multipliers) || m.multipliers.length !== 7 || m.multipliers[0] !== 0
        || m.multipliers.some(value => typeof value !== 'number' || !Number.isFinite(value) || value < 0)
        || Object.keys(m).some(key => !['kind', 'scope', 'subject', 'stat', 'direction', 'multipliers'].includes(key))) {
        throw new Error(`Mechanic ${index + 1} has invalid stat rank scaling parameters.`);
      }
    }
    if (mechanic.kind === 'interference-cleanse') {
      const m = mechanic as Record<string, unknown>;
      if (m.trigger !== 'interference-inflicted' || m.target !== 'self' || m.scope !== 'confused-flinching-trapped'
        || m.usesPerBattle !== 1 || Object.keys(m).some(key => !['kind', 'trigger', 'target', 'scope', 'usesPerBattle'].includes(key))) {
        throw new Error(`Mechanic ${index + 1} has invalid interference cleanse parameters.`);
      }
    }
    if (mechanic.kind === 'flinch-immunity' || mechanic.kind === 'confusion-immunity') {
      const m = mechanic as Record<string, unknown>;
      if (m.target !== 'self' || Object.keys(m).some(key => !['kind', 'target'].includes(key))) {
        throw new Error(`Mechanic ${index + 1} has invalid ${mechanic.kind} parameters.`);
      }
    }
    if (mechanic.kind === 'status-immunity') {
      const m = mechanic as Record<string, unknown>;
      if (m.target !== 'self' || m.scope !== 'poison-and-bad-poison'
        || Object.keys(m).some(key => !['kind', 'target', 'scope'].includes(key))) {
        throw new Error(`Mechanic ${index + 1} has invalid status immunity parameters.`);
      }
    }
    if (mechanic.kind === 'status-cleanse') {
      const m = mechanic as Record<string, unknown>;
      if (m.trigger !== 'status-inflicted' || m.target !== 'self' || m.scope !== 'all-status-conditions'
        || m.usesPerBattle !== 1 || Object.keys(m).some(key => !['kind', 'trigger', 'target', 'scope', 'usesPerBattle'].includes(key))) {
        throw new Error(`Mechanic ${index + 1} has invalid status cleanse parameters.`);
      }
    }
    if (mechanic.kind === 'mp-refresh') {
      const m = mechanic as Record<string, unknown>;
      if (m.trigger !== 'move-success' || m.target !== 'self' || typeof m.chance !== 'number'
        || !Number.isFinite(m.chance) || m.chance <= 0 || m.chance > 1 || m.amount !== 1
        || (m.moveId !== undefined && (!Number.isInteger(m.moveId) || Number(m.moveId) <= 0))) {
        throw new Error(`Mechanic ${index + 1} has invalid MP refresh parameters.`);
      }
    }
    if (mechanic.kind === 'move-gauge-refresh') {
      const m = mechanic as Record<string, unknown>;
      if (m.trigger !== 'move-success' || m.target !== 'self' || typeof m.chance !== 'number'
        || !Number.isFinite(m.chance) || m.chance <= 0 || m.chance > 1
        || !Number.isInteger(m.amount) || Number(m.amount) < 1 || Number(m.amount) > 6
        || (m.moveId !== undefined && (!Number.isInteger(m.moveId) || Number(m.moveId) <= 0))) {
        throw new Error(`Mechanic ${index + 1} has invalid move gauge refresh parameters.`);
      }
    }
  }
  return parsed as TypedMechanic[];
}

export function parseMechanicOverrides(value: string): MechanicOverrideDocument {
  const parsed = JSON.parse(value) as Partial<MechanicOverrideDocument>;
  if (parsed.schemaVersion !== 1 || !parsed.passives || typeof parsed.passives !== 'object') {
    throw new Error('Unsupported mechanic override document.');
  }
  for (const [id, mechanics] of Object.entries(parsed.passives)) {
    if (!/^\d+$/.test(id)) throw new Error(`Invalid passive id ${id}.`);
    parseMechanicList(JSON.stringify(mechanics));
  }
  return parsed as MechanicOverrideDocument;
}

export function applyMechanicOverrides(
  base: ReadonlyMap<number, TypedMechanic[]>,
  overrides: MechanicOverrideDocument,
): Map<number, TypedMechanic[]> {
  const result = new Map(base);
  for (const [id, mechanics] of Object.entries(overrides.passives)) result.set(Number(id), structuredClone(mechanics));
  return result;
}
