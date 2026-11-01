import type { MechanicFamily, PassiveRecord } from './mechanics-queue.js';
import { ignoredPassiveCategory } from '../domain/passive-scope.js';

export interface DamageScopeExclusion { passiveId: number; name: string; reason: string }

/** User-authorized omission of pure healing, including older saved unsupported records. */
export function damageScopeExclusion(record: PassiveRecord): DamageScopeExclusion | undefined {
  const category = ignoredPassiveCategory(record);
  if (!category) return undefined;
  return { passiveId: record.id, name: record.name,
    reason: category === 'healing' ? 'User intentionally excludes this healing-only effect from damage calculations. Healing is not simulated or claimed supported.'
      : `User intentionally excludes this ${category}-only effect from damage calculations. It is not simulated.` };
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

export const damageScopeInstructions = `User policy: pure healing, move-gauge and
status-condition passives intentionally do nothing in this damage simulator.
Standalone status prevention, immunity, cleansing and infliction are out of scope.
Known exclusions are filtered locally before model calls; never research their amounts,
thresholds, timing, rounding or stacking. Preserve ignored-healing and ignored-passive
markers across imports; extend the shared deterministic scope classifier if a new
description is verified to be standalone healing/gauge/status. Do not invent game rules.
Mixed skills that also affect damage, SMUN, stats, or other damage-relevant behavior
remain in scope: preserve those clauses and ask for specific evidence where needed.
Status/gauge words in a damage condition do not make the damage skill ignorable.
Do not discard HP-dependent damage or interactions needed for a mixed damage effect.
Never claim ignored behavior is simulated. Excluded members cannot block other members.`;

/** Exclusions remain local audit data, never standalone work or model input. */
export function workerScopedFamily(family: MechanicFamily): MechanicFamily {
  const { excludedPassives: _excluded, ...scoped } = applyDamageScope(family);
  return { ...scoped,
    ...(scoped.memberFamilies ? { memberFamilies: scoped.memberFamilies.map(workerScopedFamily) } : {}),
    ...(scoped.parentContexts ? { parentContexts: scoped.parentContexts.map((context) => ({ ...context,
      siblings: context.siblings.filter((record) => !damageScopeExclusion(record)) })) } : {}),
  };
}
