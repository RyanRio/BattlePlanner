/** Deliberate simulation policy, not a claim that healing has been implemented.
 * Match complete, leaf descriptions; compound/unknown clauses stay with the agent. */
export function isHealingOnlyPassive(record: { description: string; childIds: number[] }): boolean {
  if (record.childIds.length) return false;
  const text = record.description.trim().replace(/[’]/g, "'");
  if (/^Increases the amount of HP restored by the user's healing moves\.$/.test(text)) return true;
  if (/^Applies the Gradual Healing effect to (?:the user|all allied sync pairs) (?:when|the first time) [^.]+\.$/.test(text)) {
    return !/\b(?:and|also|raises|increases|reduces|grants|powers|lowers)\b/i.test(text);
  }
  // Trigger descriptions can mention attacks/status/fields without granting them.
  // Reject extra sentences, coordinated effects, and resource/stat/damage clauses.
  if (/\b(?:and|also|then|raises|lowers|increases|reduces|powers|grants|charges|restores? (?:MP|the move gauge))\b/i.test(text)) return false;
  if (/\bapplies\b/.test(text) && !/when a circle applies to the allied field of play\.$/.test(text)) return false;
  return /^(?:Has a chance \(\d+%\) of restoring|Restores|Fully restores|Except in certain circumstances, fully restores) (?:the user's HP|the HP of all allied sync pairs(?: other than the user)?|an ally's HP)(?: by approximately \d+% of (?:its|their) maximum HP)? (?:when|whenever|after|just before|the first time) [^.]+\.$/.test(text);
}
