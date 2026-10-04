import { runMechanicsAgent } from '../src/development/mechanics-agent.js';

runMechanicsAgent().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
