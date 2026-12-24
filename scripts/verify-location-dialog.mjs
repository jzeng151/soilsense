// Built-UI regression: run against a local wrangler dev serving `npm run build`.
// node scripts/verify-location-dialog.mjs http://localhost:8830
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
const base = process.argv[2] ?? "http://localhost:8830";
const output = "test-results/location-dialog";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
    await page.context().route('**/*', route => {
      const request = route.request();
      return new URL(request.url()).origin === new URL(base).origin && request.method() === 'GET'
        ? route.continue() : route.abort();
    });
    await page.context().routeWebSocket('**/*', socket => socket.close());
    const errors = []; page.on("pageerror", e => errors.push(String(e)));
    await page.goto(`${base}/#/explore?lat=38.1095&lon=-100.706&label=Finney`, { waitUntil: "load" });
    await page.locator('.workspace-tabs').waitFor();
    const sprout = page.getByRole("button", { name: "Sprout", exact: true });
    await sprout.click();
    const chip = page.locator(".explore-location-chip");
    await chip.click();
    const dialog = page.getByRole("dialog", { name: "Change location", exact: true });
    await dialog.waitFor();
    assert(await dialog.evaluate(el => el.matches(":modal")), "Must use the browser modal top layer");
    const box = await dialog.boundingBox();
    assert(Math.abs(box.x + box.width / 2 - width / 2) < 2, "Horizontally centred");
    assert(Math.abs(box.y + box.height / 2 - 450) < 2, "Vertically centred");
    const zip = dialog.getByRole("textbox", { name: 'US ZIP code', exact: true });
    assert(await zip.evaluate(el => el === document.activeElement), "ZIP receives focus");
    await zip.fill("50010");
    assert.equal(await zip.inputValue(), "50010");
    assert(await zip.evaluate(el => { const b = el.getBoundingClientRect(); return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2) === el; }), "Input not covered by chat or sidebar");
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press("Tab");
      assert(await dialog.evaluate(el => el.contains(document.activeElement)), "Focus remains inside modal");
    }
    await page.screenshot({ path: `${output}/change-location-${width}.png` });
    const lookup = '**/api/explore/zip/50010';
    const submit = dialog.getByRole('button', { name: 'Explore location' });
    const afterPaint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    async function whileAmesPending(action) {
      const release = Promise.withResolvers();
      // Keep interception active while a second one-shot route finishes.
      await page.route(lookup, async route => {
        const response = await route.fetch();
        await release.promise;
        await route.fulfill({ response });
      });
      await zip.fill('50010');
      await Promise.all([page.waitForRequest(lookup), zip.press('Enter')]);
      try {
        assert(await submit.isDisabled());
        await action();
      } finally {
        const late = page.waitForResponse(lookup);
        release.resolve();
        const result = await late;
        assert(result.ok());
        await result.finished();
        await page.unroute(lookup);
        await afterPaint();
      }
    }
    const original = page.url();
    await whileAmesPending(() => page.keyboard.press('Escape'));
    assert.equal(page.url(), original);
    assert((await chip.innerText()).includes('Finney'));
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert(await chip.evaluate(el => el === document.activeElement), "Escape returns focus to chip");
    assert(await page.locator('.workspace-chat').isVisible(), "Sprout stays open after cancel");
    await chip.click();
    const failure = dialog.getByRole('status').filter({ hasText: 'ZIP lookup unavailable' });
    await page.route('**/api/explore/zip/00000', route => route.fulfill({ status: 404 }), { times: 1 });
    await zip.fill('00000');
    await submit.click();
    await failure.waitFor({ state: 'visible', timeout: 5000 });
    const unobscured = () => failure.evaluate(el => {
      const b = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
    });
    assert(await unobscured(), 'ZIP error must not be obscured by the modal or another panel');
    assert(await zip.evaluate(el => el === document.activeElement && el.ariaDescribedByElements?.some(node => node.textContent.includes('ZIP lookup unavailable'))), 'Failed lookup describes and focuses the ZIP input');
    assert.equal(page.url(), original);
    await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert(await chip.evaluate(el => el === document.activeElement));
    assert.equal(await page.getByText(/ZIP lookup unavailable/).count(), 0);

    // Keep the map exposed: selecting a field otherwise expands the planning sheet on phones.
    await page.getByRole('button', { name: 'Close assistant', exact: true }).click();
    await page.evaluate(() => {
      navigator.geolocation.getCurrentPosition = (success, failure) => {
        window.finishLocation = (deny = false) => {
          if (deny) failure({ code: 1 });
          else success({ coords: { latitude: 38.123456, longitude: -100.123456 } });
        };
      };
    });
    const layers = page.locator('button[aria-controls="explore-layer-menu"]');
    const field = page.getByRole('combobox', { name: 'Select a field', exact: true });
    for (const deny of [false, true]) {
      await page.getByRole('button', { name: 'Use my location', exact: true }).click();
      await page.getByText('Finding your location…', { exact: true }).waitFor();
      await layers.click();
      await field.selectOption({ index: 1 });
      const chosen = await field.inputValue();
      assert(chosen, 'Expected a Finney field selection');
      await page.evaluate(deny => window.finishLocation(deny), deny);
      await afterPaint();
      assert.equal(page.url(), original);
      assert((await chip.innerText()).includes('Finney'));
      assert.equal(await field.inputValue(), chosen);
      assert.equal(await page.getByText(/Finding your location|Location permission denied/).count(), 0);
      await field.selectOption({ index: 0 });
      await layers.click();
    }
    await page.getByRole('button', { name: 'Open Sprout', exact: true }).click();
    await sprout.click();
    await chip.click();
    assert.equal(await failure.count(), 0);
    // Replay a recorded ZIP response so the correction can finish before Ames is released.
    const correction = '**/api/explore/zip/67846';
    await page.route(correction, route => route.fulfill({ json: {
      zip: '67846', lat: 37.9769, lon: -100.8621, place: 'Garden City', state: 'KS',
    } }), { times: 1 });
    await whileAmesPending(async () => {
      await zip.fill('67846');
      const enabled = await submit.isEnabled();
      await zip.press('Enter');
      assert(enabled, 'Editing a pending ZIP must re-enable submission');
      await chip.filter({ hasText: '67846' }).waitFor();
    });
    assert((await chip.innerText()).includes('Garden City'));
    assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('zip'), '67846');
    assert.equal(await dialog.count(), 0);
    const confirmed = page.url();
    await chip.click();
    // Reverse the order: Ames arrives during an incomplete edit, before the next submission.
    await whileAmesPending(async () => {
      await zip.fill('678');
      await zip.press('Enter');
    });
    assert.equal(page.url(), confirmed);
    assert(await dialog.isVisible());
    assert.equal(await zip.inputValue(), '678');
    assert(await submit.isEnabled());
    // Allow for a short viewport while the keyboard is open.
    if (width === 390) await page.setViewportSize({ width, height: 375 });
    await page.route(correction, route => route.abort(), { times: 1 });
    await zip.fill('67846');
    await zip.press('Enter');
    await failure.waitFor();
    assert(await unobscured(), 'ZIP error must remain in view when submitting by keyboard');
    if (width === 390) await page.setViewportSize({ width, height: 900 });
    await zip.fill('500');
    assert.equal(await failure.count(), 0);

    // Delay a GPS callback until after typing. Reload below restores browser geolocation.
    await dialog.getByRole('button', { name: 'Use my location' }).click();
    const finding = dialog.getByRole('status').filter({ hasText: 'Finding your location' });
    await finding.waitFor();
    await zip.fill('50010');
    assert.equal(await finding.count(), 0);
    await page.evaluate(() => window.finishLocation());
    await afterPaint();
    assert.equal(page.url(), confirmed);
    assert(await dialog.isVisible());
    assert.equal(await zip.inputValue(), '50010');
    const lookedUp = page.waitForResponse(r => r.url().includes('/api/explore/zip/50010'), { timeout: 30000 });
    await zip.press("Enter");
    const lookupResponse = await lookedUp;
    assert(lookupResponse.ok(), `ZIP lookup HTTP ${lookupResponse.status()}`);
    await page.waitForFunction(() => document.querySelector('.explore-location-chip')?.textContent?.includes("50010"), undefined, { timeout: 60000 });
    assert.equal(await page.getByRole("dialog").count(), 0);
    const place = await lookupResponse.json();
    const params = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
    assert.equal(params.get('zip'), '50010');
    assert.equal(params.get('lat'), String(place.lat));
    assert.equal(params.get('lon'), String(place.lon));
    const boundary = page.waitForRequest('**/api/explore/boundary/50010');
    await page.reload();
    await boundary;
    assert((await chip.innerText()).includes(place.place), 'Reload must show the new ZIP, not the original demo');
    await page.context().grantPermissions(['geolocation'], { origin: new URL(base).origin });
    await page.context().setGeolocation({ latitude: 38.123456, longitude: -100.123456 });
    await chip.click();
    await dialog.getByRole('button', { name: 'Use my location' }).click();
    await chip.filter({ hasText: 'Your location' }).waitFor();
    assert.equal(new URL(page.url()).hash, '#/explore', 'Do not put GPS coordinates or an obsolete ZIP in history');
    assert.equal(errors.length, 0, errors.join("\n"));
    console.log(`${width}px: centred, top-layer, keyboard-contained; visible ZIP error, Escape/Cancel, field selection over GPS, pending ZIP and GPS edits, retry, ZIP reload and GPS privacy passed`);
    await page.close();
  }
} finally { await browser.close(); }
