import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dataDir = mkdtempSync(path.join(tmpdir(), 'anylist-mcp-chatgpt-'));
process.env.DATA_DIR = dataDir;
process.env.SERVER_SECRET_KEY = 'ab'.repeat(32);
process.env.BASE_URL = 'https://anylist.example.com';
writeFileSync(path.join(dataDir, 'allowed-emails.txt'), 'a@example.com\n');

const { default: express } = await import('express');
const { default: session } = await import('express-session');
const { default: oauthRouter, requireBearerToken } = await import('../src/http/auth/oauth.js');
const { getUserByEmail, upsertAnyListCredentials } = await import('../src/http/db.js');

// What https://developers.openai.com/plugins/build/auth asks of a server.
describe('signing in from ChatGPT', () => {
  const issuer = 'https://anylist.example.com';
  const redirect = 'https://chatgpt.com/connector_platform_oauth_redirect';
  const verifier = 'v'.repeat(50);
  let server, base, cookie = '';
  const request = async (url, options = {}) => {
    const res = await fetch(base + url, { redirect: 'manual', ...options, headers: { ...options.headers, cookie } });
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return res;
  };
  const form = (fields) => ({ method: 'POST', body: new URLSearchParams(fields) });
  const authorize = () => request(`/oauth/authorize?${new URLSearchParams({
    response_type: 'code', client_id: 'chatgpt', redirect_uri: redirect, state: 's1', scope: 'mcp', resource: `${issuer}/mcp`,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
  })}`);

  before(async () => {
    const app = express();
    app.use(express.json(), express.urlencoded({ extended: false }));
    app.use(session({ secret: 'x', resave: false, saveUninitialized: false }));
    app.use(oauthRouter);
    app.all(['/', '/mcp'], requireBearerToken, (req, res) => res.json({ user: req.userId }));
    await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => {
    server.close();
    delete process.env.BASE_URL;
    rmSync(dataDir, { recursive: true, force: true });
  });

  it('leads from a refusal to matching metadata', async () => {
    const refusal = await request('/mcp', { method: 'POST' });
    assert.equal(refusal.status, 401);
    const metadataUrl = /resource_metadata="([^"]+)"/.exec(refusal.headers.get('www-authenticate'))[1];
    assert.equal(metadataUrl, `${issuer}/.well-known/oauth-protected-resource/mcp`);
    const resource = await (await request(new URL(metadataUrl).pathname)).json();
    assert.equal(resource.resource, `${issuer}/mcp`);
    const metadata = await (await request('/.well-known/oauth-authorization-server')).json();
    assert.deepEqual([metadata.issuer, resource.authorization_servers], [issuer, [issuer]]);
    assert.equal(metadata.authorization_response_iss_parameter_supported, true);
    assert.deepEqual(metadata.code_challenge_methods_supported, ['S256']);
  });

  it('names the issuer when access is given, and the code works', async () => {
    assert.equal((await authorize()).headers.get('location'), '/login');
    await request('/auth/register', form({ email: 'a@example.com', password: 'a long password' }));
    upsertAnyListCredentials(getUserByEmail('a@example.com').id, { username: 'u', password: 'p' });
    const answer = new URL((await request('/oauth/consent', form({ approve: 'yes' }))).headers.get('location'));
    assert.equal(answer.origin + answer.pathname, redirect);
    assert.deepEqual([answer.searchParams.get('iss'), answer.searchParams.get('state')], [issuer, 's1']);
    const token = await (await request('/oauth/token', form({
      grant_type: 'authorization_code', code: answer.searchParams.get('code'), code_verifier: verifier,
      client_id: 'chatgpt', redirect_uri: redirect, resource: `${issuer}/mcp`,
    }))).json();
    const res = await request('/mcp', { method: 'POST', headers: { authorization: `Bearer ${token.access_token}` } });
    assert.equal(res.status, 200);
  });

  it('names the issuer when access is refused', async () => {
    await authorize();
    const answer = new URL((await request('/oauth/consent', form({ approve: 'no' }))).headers.get('location'));
    assert.deepEqual([answer.searchParams.get('error'), answer.searchParams.get('iss')], ['access_denied', issuer]);
  });
});
