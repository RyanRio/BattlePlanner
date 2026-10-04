import type { Usage } from '@openai/codex-sdk';

/** The installed CLI emits cumulative thread totals on turn.completed (verified against
 * rollout per-response records). Only the increment belongs to this controller turn. */
export function threadUsageDelta(current: Usage, previous?: Usage): Usage {
  const delta = { ...current };
  for (const key of Object.keys(current) as Array<keyof Usage>) {
    const value = current[key] - (previous?.[key] ?? 0);
    if (value < 0) throw new Error(`Worker usage counter decreased (${key}); inspect CLI accounting before continuing.`);
    delta[key] = value;
  }
  return delta;
}
