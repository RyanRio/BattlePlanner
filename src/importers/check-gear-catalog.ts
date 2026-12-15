// Load data/gear/gear-catalog.json with the engine's loader (schema + spot checks) and print what it holds.
// Run by `npm run import:gear` after the Python generator.
import { readFile } from 'node:fs/promises';
import { loadGearCatalog } from '../domain/gear.js';

const catalog = loadGearCatalog(JSON.parse(await readFile(new URL('../../data/gear/gear-catalog.json', import.meta.url), 'utf8')));
const families = Object.values(catalog.skillGear.effects).reduce<Record<string, number>>((counts, effect) => ({ ...counts, [effect.family]: (counts[effect.family] ?? 0) + 1 }), {});
console.log(`Gear catalog ${catalog.gameVersion}: ${catalog.typeGear.items.length} type gear items, ${Object.keys(catalog.skillGear.themes).length} themes, `
  + `${Object.keys(catalog.skillGear.effects).length} effects (${Object.entries(families).map(([f, n]) => `${f} ${n}`).join(', ')}), ${catalog.skillGear.feathers.length} feathers.`);
