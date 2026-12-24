import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { build } from 'vite';

// Run the unmodified CLI, not a second copy of its locators. Only Field Watch needs
// the real React component; give the other smoke cases small static fixtures.
const html = `<!doctype html><html lang="en"><meta charset="utf-8"><body>
<div id="app"></div><script>
const app = document.querySelector('#app');
if (location.hash === '#/admin/docs') {
  app.innerHTML = '<h1>Document review</h1><label>Admin token<input type="password"></label><button disabled>Refresh documents</button><button disabled>Upload document</button>';
} else if (location.hash.startsWith('#/explore?')) {
  app.innerHTML = '<h1>Three quick questions</h1><div role="group" aria-label="Crop grown this season"><button>Corn</button></div><div role="group" aria-label="Water supply"><button>Rain</button></div><button id="plan">Show my plan</button>';
  document.querySelector('#plan').onclick = async () => {
    const p = new URLSearchParams(location.hash.split('?')[1]);
    await fetch('/api/plan', { method: 'POST', body: JSON.stringify({ lat: +p.get('lat'), lon: +p.get('lon') }) });
    await fetch('/api/research/explain', { method: 'POST' }).catch(() => {});
    app.innerHTML = '<div class="jr-answer"><h1>Fixture</h1><h2>Why we suggest this</h2><h2>How this plan builds your soil</h2></div>' +
      '<button>Compare with other options</button><ul class="plan-list"><li>A</li><li>B</li></ul>' +
      '<section aria-label="Evidence and limitations"><button>Data status — sources, dates and completeness</button><table><tr><td><a href="' + location.origin + '/">Status: unavailable</a></td></tr></table></section>' +
      '<section aria-label="Historical vegetation evidence">Unavailable</section><section aria-label="SMAP regional moisture evidence">Unavailable</section><section aria-label="Regional GRACE and Kansas well observations">Unavailable</section>';
  };
} else if (location.hash !== '#/field-watch') {
  app.innerHTML = '<div class="explore-rail"><button class="er-code">Language</button></div><h1>¿Cuál es tu código postal?</h1>';
  document.querySelector('button').onclick = () => document.documentElement.lang = ({en:'es',es:'ko',ko:'en'})[document.documentElement.lang];
}
</script><script src="/agent.js"></script>`;

async function agentBundle() {
  const entry = 'src/fixture.jsx';
  const bundle = await build({
    root: 'web', configFile: false, envFile: false, logLevel: 'error',
    define: { 'process.env.NODE_ENV': '"production"' },
    build: { write: false, lib: { entry, name: 'Fixture', formats: ['iife'] } },
    plugins: [{
      name: 'field-watch-fixture',
      resolveId: id => id.endsWith('fixture.jsx') ? id : null,
      load: id => id.endsWith('fixture.jsx') ? `
        import { createRoot } from 'react-dom/client';
        import { landingRedirect } from '/src/components/explore/location.ts';
        import { ScheduledCheck } from '/src/components/ScheduledCheck.tsx';
        const redirect = landingRedirect(location.hash, true);
        if (redirect) location.hash = redirect;
        if (location.hash === '#/field-watch') createRoot(document.querySelector('#app')).render(<ScheduledCheck />);
      ` : null,
    }],
  });
  return bundle[0].output[0].code;
}

const agent = '/api/fieldwatch/agent';
const finney = `${agent}/finney-ks`;
const replay = { mode: 'replay', replayId: 'jun-2022' };
const scheduled = { ...replay, fieldId: 'finney-ks', runId: 'fixture-new', status: 'pending', reasons: [], scheduledAt: 1, dueAt: 2, ruleVersion: 2, completedAt: null };
const completed = { ...scheduled, status: 'dry', completedAt: 3 };
const previous = { ...completed, runId: 'fixture-new-older' };

async function fixture(t, js, { enabled = true, available = true, pending = false, collision = false, badHistory, historyStatus = 200, label = 'Late June 2022 (14 days to Jun 27, 2022)' } = {}) {
  const writes = [];
  let options = 0, historyReads = 0, historyReady = false, posted = false, polls = 0, verified = false;
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'");
    const send = (type, body) => { res.setHeader('Content-Type', type); res.end(body); };
    const json = body => send('application/json', JSON.stringify(body));
    if (req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      writes.push([req.url, body && JSON.parse(body)]);
      if (req.url === `${finney}/check` && historyReady) {
        if (collision) return json({ created: false, run: scheduled });
        posted = true;
        res.statusCode = 202;
        return json({ created: true, run: scheduled });
      }
      if (req.url !== '/api/plan') res.statusCode = 409;
      return json({});
    }
    if (req.url === '/') return send('text/html', html);
    if (req.url === '/agent.js') return send('text/javascript', js);
    if (req.url === `${agent}/options`) {
      options++;
      return json({ available, delaySeconds: 45, fields: [{ id: 'finney-ks', name: 'Finney' }], replays: [{ id: 'jun-2022', windowEnd: '2022-06-27', label }] });
    }
    if (req.url === `${finney}/runs?limit=5`) {
      historyReads++;
      if (pending && historyReads === 1) {
        await delay(400);
        return json({ runs: [{ ...previous, status: 'pending', completedAt: null }] });
      }
      if (badHistory && !historyReady) {
        res.statusCode = historyStatus;
        return send('application/json', badHistory);
      }
      if (pending && !historyReady) await delay(400);
      historyReady = true;
      return json({ runs: verified ? [previous, completed] : pending ? [previous] : [] });
    }
    if (req.url === `${finney}/runs?limit=50` && posted) {
      if (pending && ++polls === 1) return json({ runs: [previous, scheduled] });
      verified = true;
      return json({ runs: [previous, completed] });
    }
    if (req.url === `${finney}/watch`) return json({ settings: {} });
    res.statusCode = 404;
    json({});
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const output = await mkdtemp(join(tmpdir(), 'replay-'));
  t.after(() => rm(output, { recursive: true, force: true }));
  const env = { ...process.env, E2E_BASE_URL: `http://127.0.0.1:${server.address().port}`, E2E_OUTPUT: output,
    E2E_AI: '', E2E_EXPLAIN: '', E2E_REPLAY: enabled ? '1' : '' };
  const run = promisify(execFile)(process.execPath, ['scripts/e2e.mjs'], { env, timeout: 60_000 });
  if (collision || badHistory) await assert.rejects(run, { code: 1 });
  else await run;
  const report = JSON.parse(await readFile(join(output, 'report.json'), 'utf8'));
  const active = enabled && available && !badHistory;
  assert.equal(report.tests.find(row => row.name === 'kansas-plan').skippedExplanations, 1);
  assert.equal(report.tests.find(row => row.name === 'sprout').status, 'skipped');
  assert.deepEqual(writes, [['/api/plan', { lat: 38.1095, lon: -100.7061 }], ...(active ? [[`${finney}/check`, replay]] : [])]);
  const watch = report.tests.find(row => row.name === 'field-watch');
  if (badHistory) {
    assert.equal(watch.status, 'failed');
    assert.match(watch.error, /history unavailable/);
    assert.deepEqual(watch.pageErrors, []);
    assert.equal(historyReads, pending ? 2 : 1, 'do not retry or wait for a pending run after malformed history');
    assert(watch.durationMs < 15_000, 'history failure should be reported promptly');
    return;
  }
  if (collision) {
    assert.equal(watch.status, 'failed');
    assert.match(watch.error, /already pending/);
    return;
  }
  assert.equal(watch.status, active ? 'passed' : 'skipped');
  assert.equal(options, active ? 3 : enabled ? 1 : 0, 'capability check, agent mount and reload');
  if (active) assert.deepEqual(watch.run, completed);
  else assert.match(watch.reason, enabled ? /available=false/ : /E2E_REPLAY/);
}

test('Field Watch CLI against a loopback fixture only', async t => {
  const js = await agentBundle();
  await t.test('malformed JSON fails without scheduling', t => fixture(t, js, { badHistory: '{' }));
  await t.test('missing history fails without scheduling', t => fixture(t, js, { badHistory: '{}' }));
  await t.test('non-array history fails without scheduling', t => fixture(t, js, { badHistory: '{"runs":{}}' }));
  await t.test('one malformed row fails without scheduling', t => fixture(t, js, { badHistory: JSON.stringify({ runs: [previous, null] }) }));
  await t.test('a live row carrying a replay ID fails without scheduling', t => fixture(t, js, {
    badHistory: JSON.stringify({ runs: [{ ...previous, mode: 'live', headline: 'Historical replay: Dry spell' }] }),
  }));
  await t.test('a June replay with July data fails without scheduling', t => fixture(t, js, {
    badHistory: JSON.stringify({ runs: [{ ...previous, snapshot: { label: 'Historical replay', comparisonYears: '1991–2021', source: 'POWER', windowStart: '2022-07-01', windowEnd: '2022-07-14' } }] }),
  }));
  await t.test('HTTP failure is not empty history', t => fixture(t, js, { badHistory: '{"runs":[]}', historyStatus: 503 }));
  await t.test('malformed poll fails instead of scheduling over a pending row', t => fixture(t, js, { pending: true, badHistory: '{}' }));
  await t.test('opt-in waits for pending history, schedules once and reloads the exact dry run', t => fixture(t, js, { pending: true }));
  await t.test('explicitly empty history allows scheduling', t => fixture(t, js));
  await t.test('a stale description cannot override the June preset ID and dates', t => fixture(t, js, { label: 'July 2022' }));
  await t.test('a concurrent check is not our replay', t => fixture(t, js, { collision: true }));
  await t.test('default never requests agent capability', t => fixture(t, js, { enabled: false }));
  await t.test('unavailable capability skips before navigation', t => fixture(t, js, { available: false }));
});
