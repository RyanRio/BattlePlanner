import type { StructuredPair } from './structured-pair.js';

/** A lucky skill only this pair can get, and the cookie it comes from (`own`: a cookie named after the pair). */
export interface LuckyCookieSkill { id: number; name: string; cookie: 'gym-battle' | 'own' | 'tower' }
export interface LuckySkill { id: number; name: string }

/**
 * Lucky skills every pair can get, from the ordinary cookies: the highest rank of those that matter in a battle plan. Left out: resistance to
 * one status or type, higher bulk under lowered stats, and Power Flux and Power Chain, whose size the engine doesn't know.
 */
export const LUCKY_SKILLS: readonly LuckySkill[] = [
  { id: 13016403, name: 'Super Powered 3' },
  { id: 17043701, name: 'Supreme Entry' },
  { id: 15010101, name: 'Head Start 1' },
  { id: 15010301, name: 'Adrenaline 1' },
  { id: 13010602, name: 'Critical Strike 2' },
  { id: 13016303, name: 'Weathered Warrior 3' },
  { id: 13010401, name: 'Superduper Effective 1' },
  { id: 13010102, name: 'Power Reserves 2' },
  { id: 13010203, name: 'Surging Sand 3' },
  { id: 13010303, name: 'Gritty 3' },
  { id: 18041901, name: 'Sharp Entry 1' },
  { id: 18045902, name: 'Fierce Entry 2' },
  { id: 18046602, name: 'Wise Entry 2' },
  { id: 18040602, name: 'Mad Strength 2' },
  { id: 18097902, name: 'Witty Hit 2' },
  { id: 18040702, name: 'Defense Crush 2' },
  { id: 18046402, name: 'Mind Games 2' },
  { id: 12020102, name: 'Move Gauge Refresh 2' },
  { id: 12020404, name: 'Revenge Boost 4' },
  { id: 21010101, name: 'Vigilance' },
  { id: 17011701, name: 'Status Immunity' },
  { id: 17011201, name: 'Interference Immunity' },
  { id: 17041601, name: 'Healthy Healing' },
  { id: 18041802, name: 'Speedy Entry 2' },
  { id: 18040502, name: 'Fast-Track 2' },
  { id: 18045602, name: 'Sentry Entry 2' },
  { id: 18045102, name: 'Grand Entry 2' },
  { id: 18040802, name: 'Stoic 2' },
];

type WithCookies = Pick<StructuredPair, 'luckyCookies'>;
/** Every lucky skill the pair can have: its own cookies first, then the ones for everybody. */
export function luckySkillsFor(pair: WithCookies): Array<LuckySkill & { cookie?: LuckyCookieSkill['cookie'] }> {
  const own = pair.luckyCookies ?? [];
  return [...own, ...LUCKY_SKILLS.filter((skill) => !own.some((other) => other.id === skill.id))];
}

export const luckySkillName = (id: number | null | undefined, pair?: WithCookies): string =>
  id ? (pair ? luckySkillsFor(pair) : LUCKY_SKILLS).find((skill) => skill.id === id)?.name ?? `Lucky Skill ${id}` : 'None';
