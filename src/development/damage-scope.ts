import type { MechanicFamily, PassiveRecord } from './mechanics-queue.js';
import { isHealingOnlyPassive } from '../domain/healing-scope.js';

export interface DamageScopeExclusion { passiveId: number; name: string; reason: string }

/** User-authorized omission of pure healing, including older saved unsupported records. */
export function damageScopeExclusion(record: PassiveRecord): DamageScopeExclusion | undefined {
  if (!isHealingOnlyPassive(record)) return undefined;
  return { passiveId: record.id, name: record.name,
    reason: 'User intentionally excludes this healing-only effect from damage calculations. Healing is not simulated or claimed supported.' };
}

export function applyDamageScope(family: MechanicFamily): MechanicFamily {
  const exclusions = family.passives.flatMap((record) => {
    const exclusion = damageScopeExclusion(record);
    return exclusion ? [exclusion] : [];
  });
  const members = family.memberFamilies?.map(applyDamageScope).filter((member) => member.passives.length);
  return { ...family,
    passives: family.passives.filter((record) => !damageScopeExclusion(record)),
    ...(members ? { memberFamilies: members } : {}),
    ...(exclusions.length || family.excludedPassives?.length ? {
      excludedPassives: [...new Map([...(family.excludedPassives ?? []), ...exclusions]
        .map((exclusion) => [exclusion.passiveId, exclusion])).values()],
    } : {}),
  };
}

export const damageScopeInstructions = `User policy: pure healing passives intentionally do
nothing in this simulator. Do not research healing amounts, thresholds, timing or rounding
for healing-only passives. Use the explicit ignored-healing marker for additional verified
pure healing descriptions; the controller already filters recognized pure healing.
For mixed passives (healing plus damage, SMUN, stats, resources, or any other effect),
preserve all non-healing effects. Decide from the full description whether it is pure
healing; ambiguous or mixed mechanics stay in scope and may require user clarification.
Do not discard HP-dependent damage or interactions where healing determines a non-healing
effect. Never claim ignored healing is simulated. An ignored healing family must not block
implementation of other families in its group.`;
