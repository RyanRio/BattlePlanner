// Lucky skills only one pair can get, from its own cookies (Brybry's PotentialItem / PotentialLot): Tower, Gym Battle and named ones.
import type { LuckyCookieSkill } from '../domain/lucky-skills.js';

type Row = Record<string, unknown>;
type Names = Readonly<Record<string, string>>;
/** Cookie names shared by many pairs; every other pair cookie has its own name ("Arc Suit Blue Lucky Cookie 1", "30-Year Celebration …"). */
const SHARED_COOKIES: Readonly<Record<string, LuckyCookieSkill['cookie']>> = { 540000000138: 'tower', 540000000139: 'tower', 540000000647: 'gym-battle' };
const ORDER: readonly LuckyCookieSkill['cookie'][] = ['gym-battle', 'own', 'tower'];

/** By trainer id. A skill that several of a pair's cookies give is listed once, under the first of gym battle, own, tower. */
export function pairLuckyCookies(items: readonly Row[], lots: readonly Row[], nameOf: (skillId: number) => string, itemNames: Names): Map<string, LuckyCookieSkill[]> {
  const skillsOfLot = new Map<string, number[]>();
  for (const row of lots) {
    const lot = String(row.potentialLotId);
    skillsOfLot.set(lot, [...(skillsOfLot.get(lot) ?? []), Number(row.potentialId)]);
  }
  const byPair = new Map<string, LuckyCookieSkill[]>();
  for (const item of items) {
    const trainerId = String(item.trainerId), itemName = String(item.potentialItemName || item.itemId);
    if (trainerId === '-1') continue;
    if (!itemNames[itemName]) throw new Error(`Lucky cookie ${String(item.itemId)} has no name.`);
    const skills = skillsOfLot.get(String(item.potentialLotId));
    if (!skills?.length) throw new Error(`Lucky cookie ${String(item.itemId)} has no lucky skills.`);
    byPair.set(trainerId, [...(byPair.get(trainerId) ?? []), ...skills.map((id) => ({ id, name: nameOf(id), cookie: SHARED_COOKIES[itemName] ?? 'own' as const }))]);
  }
  return new Map([...byPair].map(([trainerId, all]) => [trainerId, all.sort((a, b) => ORDER.indexOf(a.cookie) - ORDER.indexOf(b.cookie))
    .filter((skill, index) => all.findIndex((other) => other.id === skill.id) === index)]));
}
