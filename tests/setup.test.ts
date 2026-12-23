import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { startServer } from './server.ts';

test('with a setup key, only the setup link can create the first account, once', async () => {
  const S = await startServer(8785, ['--var', 'SETUP_KEY:abc123']);
  try {
    const up = async (name: string, setup?: string) => (await fetch(S.url + '/api/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, setup, key: createHash('sha256').update(name).digest('hex') }) })).status;
    assert.deepEqual([await up('eve'), await up('eve', 'wrong'), await up('anna', 'abc123'), await up('eve', 'abc123')], [401, 401, 200, 401]);
  } finally { S.stop(); }
});
