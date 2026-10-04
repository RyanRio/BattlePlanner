import type { CodexOptions } from '@openai/codex-sdk';

export function workerCodexConfig(platform: NodeJS.Platform): NonNullable<CodexOptions['config']> {
  return { forced_login_method: 'api',
    ...(platform === 'win32' ? { windows: { sandbox: 'unelevated' } } : {}) };
}

export function reportsAccessFailure(result: { summary: string; evidence: string[] }): boolean {
  return /read.only|blocked by policy|permission denied|access denied|sandbox (?:setup|initialization|failure)|repository (?:read|write) access/i
    .test([result.summary, ...result.evidence].join('\n'));
}
