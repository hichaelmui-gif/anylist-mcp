import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { isPublicAddress, parsePublicUrl, publicLookup } from '../src/public-fetch-guard.js';
import { normalizeRecipe } from '../src/recipe-normalizer.js';

describe('isPublicAddress', () => {
  it('accepts public addresses', () => {
    for (const a of ['1.1.1.1', '151.101.1.164', '172.32.0.1', '2606:4700::1111', '::ffff:1.1.1.1']) {
      assert.equal(isPublicAddress(a), true, a);
    }
  });

  it('refuses this machine, home networks, tailnets and link-local addresses', () => {
    for (const a of [
      '127.0.0.1', '0.0.0.0', '10.1.2.3', '172.17.0.1', '192.168.1.10', '100.101.102.103', '169.254.169.254',
      '::1', '::', 'fd7a:115c:a1e0::1', 'fe80::1', '::ffff:192.168.1.10', '::ffff:c0a8:10a', '64:ff9b::a00:1', 'nonsense',
    ]) {
      assert.equal(isPublicAddress(a), false, a);
    }
  });
});

describe('parsePublicUrl', () => {
  it('refuses private addresses however they are written', () => {
    for (const u of ['http://127.0.0.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://[::ffff:10.0.0.1]/']) {
      assert.throws(() => parsePublicUrl(u), /not a public internet address/, u);
    }
  });

  it('refuses other protocols', () => {
    assert.throws(() => parsePublicUrl('file:///etc/passwd'), /Only http and https/);
  });
});

describe('recipe fetches', () => {
  it('refuses a name that resolves to this machine', async () => {
    await assert.rejects(
      new Promise((resolve, reject) => publicLookup('localhost', {}, (e, a) => (e ? reject(e) : resolve(a)))),
      /not a public internet address/,
    );
  });

  it('never connects to a local server', async () => {
    let hits = 0;
    const server = http.createServer((_req, res) => { hits += 1; res.end('x'); });
    await new Promise((resolve) => server.listen(0, resolve));
    try {
      await assert.rejects(normalizeRecipe({ url: `http://localhost:${server.address().port}/` }), /not a public internet address/);
      assert.equal(hits, 0);
    } finally {
      server.close();
    }
  });
});
