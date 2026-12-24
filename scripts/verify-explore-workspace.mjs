// Built app + disposable offline Wrangler only. See docs/E2E.md.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

assert(process.env.E2E_BASE_URL, 'Set E2E_BASE_URL to a disposable local Worker before registering demo fields');
const base = new URL(process.env.E2E_BASE_URL);
assert(base.protocol === 'http:' && base.hostname === '127.0.0.1' && !base.username && !base.password,
  'Field registration tests require a disposable loopback Worker');
const demo = `${base.origin}/#/explore?lat=38.1095&lon=-100.706&label=Finney`;
const browser = await chromium.launch();
after(() => browser.close());

async function workspace(t) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 880 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  t.after(() => context.close());
  await context.route('**/*', route => {
    const req = route.request();
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method())) return route.continue();
    const url = new URL(req.url());
    const allowed = req.method() === 'POST' && ['/api/plan', '/api/research/explain', '/api/wind-screen', '/api/fields/register'].includes(url.pathname)
      || req.method() === 'DELETE' && /^\/api\/fields\/u_[A-Za-z0-9_-]{32}$/.test(url.pathname);
    return allowed && url.origin === base.origin ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  await page.goto(demo, { waitUntil: 'domcontentloaded' });
  return page;
}

const language = page => page.locator('.explore-rail:visible .er-code');
const isPlan = req => new URL(req.url()).pathname === '/api/plan' && req.method() === 'POST';
async function submit(page) {
  await page.getByRole('heading', { name: 'Three quick questions' }).waitFor({ timeout: 120_000 });
  await page.getByRole('group', { name: 'Crop grown this season' }).getByRole('button', { name: 'Corn', exact: true }).click();
  await page.getByRole('group', { name: 'Water supply' }).getByRole('button').last().click();
  await page.getByRole('button', { name: 'Show my plan' }).click();
}

test('switching languages while the first plan is pending still delivers a result', async t => {
  const page = await workspace(t);
  const held = Promise.withResolvers();
  await page.route('**/api/plan', async route => {
    await held.promise;
    await route.abort();
  }, { times: 1 });
  await Promise.all([page.waitForRequest(isPlan, { timeout: 130_000 }), submit(page)]);
  const replacement = page.waitForRequest(isPlan, { timeout: 10_000 });
  try { await language(page).click(); } finally { held.resolve(); }
  assert.equal((await replacement).postDataJSON().language, 'es');
  await page.locator('.jr-answer').waitFor({ timeout: 180_000 });
  assert.equal(await page.locator('html').getAttribute('lang'), 'es');
});

test('an invalid price cancels a pending plan; a corrected price can be submitted', async t => {
  const page = await workspace(t);
  const held = Promise.withResolvers();
  await page.route('**/api/plan', async route => {
    await held.promise;
    await route.continue();
  }, { times: 1 });
  const [pending] = await Promise.all([page.waitForRequest(isPlan, { timeout: 130_000 }), submit(page)]);
  const steps = page.locator('.jr-progress button');
  const price = page.locator('.price-inputs input[id$="-corn"]');
  const show = page.getByRole('button', { name: 'Show my plan' });
  const cancelled = page.waitForEvent('requestfailed', { predicate: req => req === pending, timeout: 10_000 });
  try {
    await steps.nth(1).click();
    await page.locator('.price-panel summary').click();
    await price.fill('10001');
  } finally { held.resolve(); }
  await cancelled;
  assert(await show.isDisabled());
  assert(await steps.nth(2).isDisabled());
  await price.fill('5.25');
  const [corrected] = await Promise.all([page.waitForRequest(isPlan), show.click()]);
  assert.equal(corrected.postDataJSON().prices.corn, 5.25);
  await page.locator('.jr-answer').waitFor({ timeout: 180_000 });
});

test('malformed limits and measurements block planning until corrected or intentionally cleared', async t => {
  const page = await workspace(t);
  await page.getByRole('heading', { name: 'Three quick questions' }).waitFor({ timeout: 120_000 });
  await page.getByRole('button', { name: 'Full irrigation' }).click();
  await page.locator('.farm-constraints summary').click();
  await page.locator('.measurements summary').click();
  const show = page.getByRole('button', { name: 'Show my plan' });
  const cap = page.locator('.farm-constraints input[max="30"]');
  const corn = page.locator('.farm-constraints input[max="3"]');
  const ph = page.locator('input[name="ph"]');
  const phosphorus = page.locator('input[name="mehlich3P"]');
  const bad = async (input, keys) => {
    // fill() rejects partial numbers; keyboard input leaves a real badInput with value === ''.
    await input.pressSequentially(keys);
    await input.press('Tab');
    assert(await input.evaluate(el => el.validity.badInput));
    assert(await show.isDisabled(), `${keys} must not be treated as an omitted value`);
    assert.equal(await input.getAttribute('aria-invalid'), 'true');
  };
  const erase = async input => {
    await input.press('ControlOrMeta+a');
    await input.press('Backspace');
    assert(await input.evaluate(el => !el.validity.badInput && el.value === ''));
  };
  await bad(cap, '5e');
  await bad(corn, '-');
  await bad(ph, '6e');
  await bad(phosphorus, '7e');
  await erase(corn);
  await erase(ph);
  await cap.fill('5');
  assert(await show.isDisabled());
  await bad(corn, '-');
  await page.locator('.farm-constraints').getByRole('button', { name: 'Clear incomplete numbers' }).click();
  assert.equal(await cap.inputValue(), '5');
  assert(await show.isDisabled());
  await phosphorus.fill('7');
  assert(await show.isEnabled());
  const [request] = await Promise.all([page.waitForRequest(isPlan), show.click()]);
  assert.equal(request.postDataJSON().constraints.irrigationInches, 5);
  assert.deepEqual(request.postDataJSON().soilTest, { mehlich3P: 7 });
  await page.locator('.jr-answer').waitFor({ timeout: 180_000 });
  await page.locator('.jr-progress button').nth(1).click();
  await page.locator('.farm-constraints summary').click();
  await page.locator('.measurements summary').click();
  await bad(cap, 'e');
  await bad(phosphorus, 'e');
  await page.getByRole('button', { name: 'Clear constraints' }).click();
  assert(await show.isDisabled());
  await page.getByRole('button', { name: 'Clear my measurements' }).click();
  for (const input of [cap, phosphorus]) assert(await input.evaluate(el => !el.validity.badInput && el.value === ''));
  assert(await show.isEnabled());
  await cap.fill('0');
  await phosphorus.fill('0');
  const [zero] = await Promise.all([page.waitForRequest(isPlan), show.click()]);
  assert.equal(zero.postDataJSON().constraints.irrigationInches, 0);
  assert.equal(zero.postDataJSON().soilTest.mehlich3P, 0);
  await page.locator('.jr-answer').waitFor({ timeout: 180_000 });
});

test('a completed plan has one current timing panel across language changes', async t => {
  const page = await workspace(t);
  for (const [index, lang] of ['en', 'es', 'ko', 'en'].entries()) {
    const response = page.waitForResponse(r => isPlan(r.request()) && r.request().postDataJSON().language === lang, { timeout: 300_000 });
    if (index === 0) await submit(page);
    else await language(page).click();
    assert.equal((await response).status(), 200);
    await page.locator('.jr-answer').waitFor();
    const summaries = page.locator('.jr-more > summary:visible');
    const title = { en: 'Estimated corn-stage', es: 'Fechas estimadas de las', ko: '옥수수 생육 단계 시기' };
    await summaries.filter({ hasText: title[lang] }).first().waitFor();
    const cards = (await summaries.allTextContents()).filter(text => Object.values(title).some(label => text.includes(label)));
    assert.equal(cards.length, 1, `${lang}: expected one visible timing panel, got ${cards.length}`);
  }
});

test('deleting in Field Watch updates Explore and other tabs; adding another field does not resurrect it', async t => {
  const page = await workspace(t);
  const watch = `${base.origin}/#/field-watch`;
  const other = await page.context().newPage();
  await other.goto(watch);
  await other.locator('.field-watch-page').waitFor();
  const rows = tab => tab.locator('.my-fields-row:visible');
  const add = page.getByRole('button', { name: 'Add selected field' });
  const ids = new Set();
  async function register(index) {
    const toggle = page.locator('button[aria-controls="explore-layer-menu"]');
    await toggle.click();
    await page.locator('#explore-layer-menu select').selectOption({ index });
    await toggle.click();
    const registered = page.waitForResponse('**/api/fields/register');
    await add.click();
    const res = await registered;
    assert.equal(res.status(), 201);
    ids.add((await res.json()).agentFieldId);
    await rows(page).waitFor();
    await rows(other).waitFor();
    await page.locator('nav:visible a[href="#/field-watch"]').click();
    await page.locator('.field-watch-page .my-fields-row').waitFor();
  }
  async function remove() {
    const row = rows(page);
    await row.getByRole('button', { name: 'Remove field', exact: true }).press('Enter');
    const removed = page.waitForResponse(r => r.request().method() === 'DELETE');
    await row.getByRole('button', { name: 'Delete and forget' }).press('Enter');
    const response = await removed;
    assert(response.ok());
    assert(ids.delete(new URL(response.url()).pathname.split('/').pop()), 'Removed an unexpected field');
    await row.waitFor({ state: 'hidden' });
    await rows(other).waitFor({ state: 'hidden' });
    await page.locator('.field-watch-page a[href="#/explore"]').click();
    await add.waitFor();
    assert.equal(await rows(page).count(), 0);
    assert(await add.isEnabled());
  }
  try {
    await register(1);
    await remove();
    await register(2);
    await other.reload();
    await rows(other).waitFor();
    assert.equal(await rows(other).count(), 1);
    await remove();
  } finally {
    for (const id of ids) {
      assert(/^u_[A-Za-z0-9_-]{32}$/.test(id));
      const response = await page.request.delete(`${base.origin}/api/fields/${id}`, { maxRedirects: 0 });
      assert(response.ok() || response.status() === 404, `Local cleanup HTTP ${response.status()}`);
    }
  }
});
