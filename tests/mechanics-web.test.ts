import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { mechanicsWebMiddleware, validateTeamRequest } from '../src/development/mechanics-web.js';

test('web runner accepts a bounded team and deduplicates identifiers', () => {
  assert.deepEqual(validateTeamRequest({ pairs: ['094|0484', '245|1018', '094|0484'] }), ['094|0484', '245|1018']);
  for (const value of [null, {}, { pairs: [] }, { pairs: [1] }, { pairs: [''] }, { pairs: ['a', 'b', 'c', 'd'] }]) {
    assert.throws(() => validateTeamRequest(value), /one to three/);
  }
});

test('local endpoint reports status and rejects cross-site and malformed launches without starting a worker', async () => {
  const middleware = mechanicsWebMiddleware('missing');
  const server = createServer((req, res) => void middleware(req, res, () => { res.writeHead(404); res.end(); }));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address() as { port: number };
    const url = `http://127.0.0.1:${address.port}/api/mechanics-agent`;
    assert.deepEqual(await (await fetch(url)).json(), { available: true, job: null });
    assert.equal((await fetch(url, { method: 'POST', headers: { Origin: 'https://elsewhere.example', 'Content-Type': 'application/json' }, body: '{}' })).status, 403);
    assert.equal((await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"pairs":[]}' })).status, 400);
    assert.deepEqual(await (await fetch(url)).json(), { available: true, job: null });
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
