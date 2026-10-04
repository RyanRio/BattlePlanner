type RecordValue = Record<string, unknown>;

export function parameterArray(id: number, digits: RecordValue[]): Array<string | null> {
  const row = digits.find((entry) => String(entry.id) === String(id));
  if (!row) return [];
  const result: Array<string | null> = [];
  for (let index = 1; index < 50; index += 2) {
    result.push(Number(row[`param${index}`]) >= 0 ? String(row[`param${index + 1}`] ?? '') : null);
  }
  return result;
}

export interface TextResources {
  digits: RecordValue[];
  numberNames: Record<string, string>;
  tagNames: Record<string, string>;
  moveNames: Record<string, string>;
  passiveNames: Record<string, string>;
  passiveNameParts: Record<string, string>;
  passiveDescriptions: Record<string, string>;
  passiveDescriptionParts: Record<string, string>;
}

function setParams(id: number, text: string, resources: TextResources): string {
  const params = parameterArray(id, resources.digits);
  return text.replace(/\[([^:\]]+):([^\s\]]+)([^\]]*)\]/g, (whole, type: string, subtype: string, raw: string) => {
    const attributes = Object.fromEntries([...raw.matchAll(/(\w+)="([^"]*)"/g)].map((match) => [match[1]!, match[2]!]));
    const index = Number(attributes.Idx ?? 0);
    const reference = Number(attributes.Ref ?? 0);
    if (type === 'Digit') return resources.numberNames[params[index] ?? ''] ?? params[index] ?? whole;
    if (type === 'Name' && subtype === 'ReferencedMessageTag') return resources.tagNames[params[index] ?? ''] ?? whole;
    if (type === 'Name' && subtype === 'MoveId') return resources.moveNames[String(attributes.Idx)] ?? whole;
    if (type === 'Name' && subtype === 'PassiveSkillId') return resolvePassiveName(Number(attributes.Idx), resources);
    if (['EN', 'DE', 'ES', 'FR', 'IT'].includes(type)) return Number(params[reference] ?? 0) > 1 ? attributes.P ?? '' : attributes.S ?? '';
    return whole;
  });
}

export function resolveMoveDescription(id: number, text: string, resources: TextResources): string {
  return setParams(id, text, resources).replaceAll('\n', '\n').replace(/\s+\n/g, '\n').trim();
}

export function resolvePassiveName(id: number, resources: TextResources): string {
  let value = resources.passiveNames[String(id)] ?? `Passive ${id}`;
  value = value.replace(/\[Name:PassiveSkillNameParts Idx="(\w+)" \]/g, (_whole, partId: string) => {
    const part = resources.passiveNameParts[partId] ?? `Passive ${partId}`;
    return part.replace(/\[Name:PassiveSkillNameDigit \]/g, String(id - Number(partId)));
  });
  return setParams(id, value, resources).replaceAll('\n', ' ').trim();
}

export function resolvePassiveDescription(id: number, resources: TextResources): string {
  let value = resources.passiveDescriptions[String(id)] ?? '';
  value = value.replace(/\[Name:PassiveSkillDescriptionPartsIdTag Idx="(\w+)" \]/g,
    (_whole, partId: string) => resources.passiveDescriptionParts[partId] ?? `[Unsupported passive part ${partId}]`);
  return setParams(id, value, resources).replaceAll('\n', ' ').replace(/\s+/g, ' ').trim();
}
