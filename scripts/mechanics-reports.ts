import { mechanicsReports } from '../src/development/mechanics-reports.js';

mechanicsReports().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
