import { runMechanicsBatch } from '../src/development/mechanics-batch.js';

runMechanicsBatch().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
