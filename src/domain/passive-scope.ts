import { isHealingOnlyPassive } from './healing-scope.js';
import type { TypedMechanic } from './mechanics.js';

export type IgnoredPassiveCategory = 'healing' | 'move-gauge' | 'status';
export function ignoredPassiveCategory(record: { description: string; childIds: number[] }): IgnoredPassiveCategory | undefined {
  if (isHealingOnlyPassive(record)) return 'healing';
  if (record.childIds.length) return undefined;
  const text = record.description.trim().replace(/\u2019/g, "'");
  if (!text || /\b(?:also|then|raises|lowers|powers|damage|Next|MP|Attack|Defense|Sp\.)\b/i.test(text)) return undefined;
  if (/^(?:Quickly charges (?:the|the user's) move gauge (?:when|during) [^.]+|Charges the user's move gauge by (?:one|two|three|four|five|six|[1-6]) when [^.]+|Has a chance \(\d+%\) of charging the user's move gauge by (?:one|two|three|four|five|six|[1-6]) when [^.]+|Applies the Move Gauge Acceleration effect to the allied field of play (?:when|the first time) (?!the user enters a battle each battle|the user's sync move is used each battle)[^.]+)\.$/.test(text)
    && !/\b(?:and|increases|reduces|grants)\b/i.test(text)) return 'move-gauge';
  const conditions = '(?:confused|poisoned|badly poisoned|paralyzed|burned|asleep|frozen|flinching|trapped)';
  if (new RegExp(`^Prevents the user from (?:becoming|being|getting|falling) ${conditions}(?: or ${conditions})?\\.$`).test(text)
    || /^Prevents the user from flinching\.$/.test(text)
    || text === 'Removes the confused, flinching, and trapped conditions from the user the first time they are inflicted each battle.'
    || /^Removes (?:all status conditions|all interference|confusion|flinching|trapped conditions) from the user (?:when|the first time) [^.]+\.$/.test(text)
      && !/\b(?:and|increases|reduces|grants|applies)\b/i.test(text)) return 'status';
  return undefined;
}

export function ignoredPassiveMechanics(record: { description: string; childIds: number[] }): TypedMechanic[] | undefined {
  const category = ignoredPassiveCategory(record);
  if (!category) return undefined;
  return category === 'healing' ? [{ kind: 'ignored-healing', reason: 'Pure healing intentionally ignored by user policy; no simulated effect.' }]
    : [{ kind: 'ignored-passive', category, reason: 'Standalone non-damage effect intentionally ignored by user policy; no simulated effect.' }];
}
