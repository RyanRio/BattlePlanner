export type DamagePriority = 'direct-damage' | 'damage-setup' | 'uncertain' | 'other';
export const damagePriorityOrder: Record<DamagePriority, number> = {
  'direct-damage': 0, 'damage-setup': 1, uncertain: 2, other: 3,
};

/** Queue heuristics only: never evidence for decoding or simulating a mechanic. */
export function mechanicDamagePriority(description: string): { priority: DamagePriority; reason: string } {
  const text = description.toLowerCase();
  if (/powers? up|increas\w* (?:the )?(?:power|damage)|(?:move|sync|attack) power|critical.hit (?:rate|land)|(?:raises?|increas\w*|boost\w*|ensur\w*).*critical.hit|critical hits? (?:land|become)|become critical hits|super.effective|physical moves? up next|special moves? up next|sync moves? up next|(?:raises?|lowers?|reduc\w*|increas\w*).*type rebuff/.test(text)) {
    return { priority: 'direct-damage', reason: 'Source mentions power, damage, critical hits, next-attack boosts, or type rebuffs.' };
  }
  if (/(?:raises?|lowers?|reduc\w*|increas\w*|prevents?).*(?:attack|sp\.? atk|special attack|speed)(?: stat)?\b|(?:attack|special attack) stat|\bspeed\b|(?:lowers?|reduc\w*).*(?:defense|sp\.? def|special defense)|(?:sunny|sunlight|rainy|rain|sandstorm|hail|weather|terrain|zone|circle)|sync (?:move )?countdown|move gauge|restor\w*.*\bmp\b|accuracy|evasiveness|(?:inflict\w*|leaves?|makes?).*(?:burn|poison|paraly|asleep|sleep|frozen|freeze|confus|flinch|trap)/.test(text)) {
    return { priority: 'damage-setup', reason: 'Source mentions offensive stats, defense debuffs, fields, timing, resources, accuracy, or enemy conditions.' };
  }
  // Recognize non-offensive effects only when every sentence is accounted for.
  const clauses = text.split(/[.!](?:\s|$)/).map((clause) => clause.trim()).filter(Boolean);
  if (clauses.length && clauses.every((clause) =>
    /(?:restor\w*|heal\w*|recover\w*).*\bhp\b|(?:remov\w*|cur\w*|prevent\w*|protect\w*|immun\w*).*(?:status|condition|confus|flinch|trap|burn|poison|paraly|sleep|frozen|critical hits)|(?:raises?|increas\w*).*(?:defense|sp\.? def|special defense)|(?:reduc\w*|decreas\w*).*(?:damage (?:taken|received)|(?:physical|special) damage)/.test(clause))) {
    return { priority: 'other', reason: 'Source describes healing, condition removal/protection, or defensive effects without a recognized offensive clause.' };
  }
  return { priority: 'uncertain', reason: 'No confident damage classification; retained for inspection.' };
}
