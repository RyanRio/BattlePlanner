import { damageScopeInstructions } from './damage-scope.js';

export const boundedReadInstructions = `Keep repository context small. Use
node .mechanics-agent/read-context.mjs search FILE LITERAL to locate relevant snippets,
then node .mechanics-agent/read-context.mjs lines FILE START COUNT (COUNT <= 100).
Reads are capped at 6000 characters. Fetch one relevant snippet at a time, expand only
when necessary, and do not reread unchanged code already visible in this thread.
Avoid Get-Content of whole files, broad rg searches, repository-wide file listings,
entire catalogs, full minified lines, and printing multiple files in one command.
Do not read UI or unrelated engine modules for decoder-only work. For extensions, read
only affected symbols, validation and one closest regression example. Read further when
needed for correctness; these limits are not permission to omit clauses or verification.`;

export function implementationContinuation(route: string): string {
  return `Implement the family using the source evidence and plan already in this thread.
Do not repeat planning, reopen the research guide, or reread unchanged files.
Selected route: ${route}. For decoder-only, edit only src/engine/decode-mechanics.ts,
tests/** and docs/**. For engine-extension, edit only src/engine/**, src/domain/**,
src/ui/**, tests/** and docs/**. Preserve every clause and rank; no pair-name exceptions.
Add numerical/state tests, activation/nonactivation, scope, stacking and negative matches.
Do not weaken existing tests or TypeScript settings. No dependency, importer, runner,
raw/generated data changes. Chance effects require explicit proc selection and move binding.
Leave catalog regeneration and tests/checks to the controller; do not run them in the sandbox.
On Windows use npm.cmd, PowerShell -NoProfile, UTF-8 and escaped Unicode in regexes.
Do not read credentials, access other repos, start servers, spawn agents, commit or push.
Unknown rules: needs-research with specifics. Access failures: blocked-environment promptly.
Return the requested implementation JSON; implemented means ready for controller verification,
not already verified. Cite supplied source IDs, URLs/hashes and limitations concisely.
${damageScopeInstructions}
${boundedReadInstructions}`;
}
