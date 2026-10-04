import { mergeMechanicsSession } from '../src/development/merge-mechanics-session.js';

mergeMechanicsSession().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
