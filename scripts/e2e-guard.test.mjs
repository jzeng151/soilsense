import assert from 'node:assert/strict';
import test from 'node:test';
import { smokeGuard, smokeOptions } from './e2e-guard.mjs';

const base = new URL('http://127.0.0.1:8956');
const explain = '/api/research/explain';
const chat = '/api/scout/chat';
const check = '/api/fieldwatch/agent/finney-ks/check';
const replay = { mode: 'replay', replayId: 'jun-2022' };

// Exercise the callback registered with Playwright; no browser, server or real requests.
function journey(name, env = {}) {
  const result = { name, blockedWrites: [], skippedExplanations: 0 };
  const guard = smokeGuard(base, result, smokeOptions(env));
  async function request(path, method = 'POST', body, status = 200) {
    return guard({
      request: () => ({ url: () => new URL(path, base).href, method: () => method, postDataJSON: () => body }),
      continue: () => 'sent',
      fetch: async ({ maxRedirects }) => {
        assert.equal(maxRedirects, 0);
        return { status: () => status };
      },
      fulfill: ({ response }) => response.status() === status ? 'sent' : 'wrong response',
      abort: reason => reason,
    });
  }
  return { request, result };
}

test('Kansas skips each automatic explanation locally without failing the case', async () => {
  for (const env of [{}, { E2E_AI: '1' }, { E2E_REPLAY: '1' }, { E2E_EXPLAIN: 'true' }]) {
    const { request, result } = journey('kansas-plan', env);
    assert.equal(await request(explain), 'blockedbyclient');
    assert.equal(await request(explain), 'blockedbyclient');
    assert.equal(result.skippedExplanations, 2);
    assert.deepEqual(result.blockedWrites, []);
  }
});

test('each opt-in is independent and limited to its own journey and same-origin POST', async () => {
  const grants = [
    ['E2E_EXPLAIN', 'kansas-plan', explain],
    ['E2E_AI', 'sprout', chat],
    ['E2E_REPLAY', 'field-watch', check, replay],
  ];
  for (const [flag, name, path, body] of grants) {
    const enabled = { [flag]: '1' };
    const { request, result } = journey(name, enabled);
    assert.equal(await request(path, 'POST', body), 'sent', flag);
    assert.equal(result.skippedExplanations, 0);
    assert.deepEqual(result.blockedWrites, []);
    for (const [url, method] of [[`https://elsewhere.invalid${path}`, 'POST'], [path, 'PUT'], [path, 'GET'], [`${path}/extra`, 'POST']]) {
      assert.equal(await request(url, method, body), 'blockedbyclient', `${method} ${url}`);
    }
    assert.equal(result.blockedWrites.length, 4);
    assert.equal(result.skippedExplanations, 0);
    assert.equal(await journey('landing-language', enabled).request(path, 'POST', body), 'blockedbyclient');
    for (const env of [{}, { [flag]: 'true' }, ...grants.filter(([other]) => flag !== other).map(([other]) => ({ [other]: '1' }))]) {
      assert.equal(await journey(name, env).request(path, 'POST', body), 'blockedbyclient');
    }
  }
});

test('replay mode is required; live, malformed and wrong-field checks fail closed', async () => {
  const { request, result } = journey('field-watch', { E2E_REPLAY: '1' });
  assert.equal(await request(check, 'POST', { mode: 'live' }), 'blockedbyclient');
  assert.equal(await request(check.replace('finney-ks', 'story-ia'), 'POST', replay), 'blockedbyclient');
  assert.equal(await request(check, 'POST', null), 'blockedbyclient');
  assert.equal(result.blockedWrites.length, 3);
});

test('replay opt-in permits at most one attempt and only for the June preset', async () => {
  const { request, result } = journey('field-watch', { E2E_REPLAY: '1' });
  assert.equal(await request(check, 'POST', { mode: 'replay' }), 'blockedbyclient');
  assert.equal(await request(check, 'POST', { ...replay, replayId: 'other' }), 'blockedbyclient');
  assert.deepEqual(await Promise.all([request(check, 'POST', replay), request(check, 'POST', replay)]), ['sent', 'blockedbyclient']);
  assert.equal(result.blockedWrites.length, 3);
});

test('normal reads and wind screen work; analytics, other AI and unexpected writes stay blocked', async () => {
  const { request, result } = journey('kansas-plan', { E2E_AI: '1', E2E_EXPLAIN: '1', E2E_REPLAY: '1' });
  assert.equal(await request('/api/field', 'GET'), 'sent');
  assert.equal(await request('/api/wind-screen'), 'sent');
  assert.equal(await request('https://static.cloudflareinsights.com/beacon.min.js/version', 'GET'), 'blockedbyclient');
  assert.deepEqual(result.blockedWrites, []);
  for (const path of ['/cdn-cgi/rum', '/api/ask', '/api/research/query', '/api/docs/upload', '/api/plan/cache', chat, check]) {
    assert.equal(await request(path, 'POST', replay), 'blockedbyclient');
    assert.equal(result.blockedWrites.at(-1), `POST ${path}`);
  }
});

test('the Kansas plan stays off the exact demo point that triggers a field-memory embedding', async () => {
  const { request, result } = journey('kansas-plan');
  const point = { lat: 38.1095, lon: -100.7061 };
  assert.equal(await request('/api/plan', 'POST', point), 'sent');
  assert.equal(await request('/api/plan', 'POST', { ...point, lon: -100.706 }), 'blockedbyclient');
  assert.equal(await request('/api/plan', 'POST', { ...point, lon: -100.70601 }), 'blockedbyclient');
  assert.equal(await request('https://elsewhere.invalid/api/plan', 'POST', point), 'blockedbyclient');
  assert.equal(result.blockedWrites.length, 3);
});

test('a permitted POST cannot silently redirect its body to an unapproved endpoint', async () => {
  const { request, result } = journey('kansas-plan');
  for (const status of [307, 308]) {
    assert.equal(await request('/api/wind-screen', 'POST', {}, status), 'blockedbyclient');
  }
  assert.equal(result.blockedWrites.length, 2);
});
