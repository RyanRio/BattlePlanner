import { readFile } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';

// Bounded, UTF-8 reads for mechanics workers; no dependencies or model calls.
const [mode, filename, selector = '1', count = '80'] = process.argv.slice(2);
const root = process.cwd();
const path = resolve(root, filename ?? '');
const local = relative(root, path).replaceAll('\\', '/');
if (isAbsolute(local) || !/^(src\/(engine|domain|ui)\/|tests\/|docs\/|data\/(raw|normalized)\/)/.test(local)) {
  throw new Error('Read only application, test, documentation or imported data files inside this checkout.');
}
const source = await readFile(path, 'utf8');
const limit = 6000;
let output;
if (mode === 'search') {
  // Literal search avoids accidentally printing an entire minified bundle line.
  const hits = [];
  let cursor = 0;
  while (hits.length < 12) {
    const index = source.toLowerCase().indexOf(selector.toLowerCase(), cursor);
    if (index < 0) break;
    hits.push(`Character ${index}: ${source.slice(Math.max(0, index - 120), index + 320)}`);
    cursor = index + Math.max(1, selector.length);
  }
  output = hits.join('\n') || 'No matches.';
} else if (mode === 'lines') {
  const start = Number(selector), length = Number(count);
  if (!Number.isSafeInteger(start) || start < 1 || !Number.isSafeInteger(length) || length < 1 || length > 100) {
    throw new Error('Use lines FILE START COUNT, with COUNT <= 100.');
  }
  output = source.split(/\r?\n/).slice(start - 1, start - 1 + length)
    .map((line, index) => `${start + index}: ${line.slice(0, 500)}${line.length > 500 ? ' [line clipped; use search]' : ''}`).join('\n');
} else throw new Error('Use search FILE LITERAL or lines FILE START COUNT.');
console.log(output.slice(0, limit));
if (output.length > limit) console.log('[Output clipped at 6000 characters; narrow the range/search.]');
