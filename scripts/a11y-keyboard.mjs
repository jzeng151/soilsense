import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

// Exact planner/navigation copy from i18n.ts/i18n-cards.ts and i18n-ko.ts.
const labels = {
  en: { confirm: 'Yes, this is my field →', showPlan: 'Show my plan →', skip: 'Skip to main content', close: 'Minimize menu', team: 'Sign in', open: 'Expand menu', questions: 'Three quick questions' },
  es: { confirm: 'Sí, esta es mi parcela →', showPlan: 'Ver mi plan →', skip: 'Saltar al contenido principal', close: 'Minimizar menú', team: 'Iniciar sesión', open: 'Expandir menú', questions: 'Tres preguntas rápidas' },
  ko: { confirm: '네, 제 포장입니다 →', showPlan: '내 계획 보기 →', skip: '본문으로 건너뛰기', close: '메뉴 최소화', team: '로그인', open: '메뉴 펼치기', questions: '간단한 질문 세 가지' },
};
async function fieldWatchReflow(page) {
  await page.setViewportSize({width:320,height:900});
  await page.goto(`${base}/#/field-watch`);
  // Wait for the actual selects: the weekly crop list arrives after the page first paints.
  await page.locator('.fw-watch-settings select').waitFor();
  await page.evaluate(() => document.fonts.ready);
  const sizes = await page.evaluate(() => {
    const root = document.documentElement;
    const card = document.querySelector('.fw').getBoundingClientRect();
    return {
      width: root.clientWidth, scroll: root.scrollWidth,
      controlsFit: [...document.querySelectorAll('.fw select, .fw button')].every(el => {
        const r = el.getBoundingClientRect();
        return r.width >= 44 && r.left >= card.left && r.right <= card.right;
      }),
    };
  });
  assert.equal(sizes.scroll, sizes.width, 'Field Watch reflows at 320 CSS pixels');
  assert.ok(sizes.controlsFit, 'Farm and weekly crop controls fit inside Field Watch');
}

async function scoutReflow(page) {
  await page.setViewportSize({width:320,height:900});
  const status = page.waitForResponse(r => new URL(r.url()).pathname === '/api/scout/status');
  await page.goto(`${base}/#/scout`);
  if (!(await (await status).json()).configured) await page.locator('.sc-warn').waitFor();
  await page.evaluate(() => document.fonts.ready);
  const fits = await page.locator('.sc-new').evaluate(el => {
    const r = el.getBoundingClientRect();
    return r.left >= 0 && r.right <= document.documentElement.clientWidth &&
      el.contains(document.elementFromPoint(r.right - 4, r.top + r.height / 2));
  });
  assert.ok(fits, 'New chat is fully on-screen and clickable at 320 CSS pixels');
}

const focused = el => el.evaluate(e => e === document.activeElement);
async function checkSkip(page, route, copy) {
  await page.goto('about:blank'); // A hash-only navigation would retain focus.
  await page.goto(`${base}/#/${route}`);
  await page.locator('#content').waitFor();
  await page.keyboard.press('Tab');
  assert.ok(await focused(page.getByRole('link', {name:copy.skip, exact:true})), `${route}: skip link first`);
  await page.keyboard.press('Enter');
  assert.ok(await focused(page.locator('#content')), `${route}: skip link focuses content`);
  await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(() => document.activeElement.matches('#content *') &&
    !document.activeElement.closest('nav')), `${route}: next Tab bypasses navigation`);
}

async function checkSignIn(page) {
  await page.goto(`${base}/#/signin`);
  await page.locator('.auth-google').waitFor();
  const links = await page.locator('nav:visible [aria-current="page"]').evaluateAll(links => links.map(a => a.hash));
  assert.deepEqual(links, ['#/signin'], 'Sign-in is the sole current link');
}

async function checkDrawer(page, copy) {
  const rail = page.locator('nav.explore-rail:visible');
  const toggle = rail.locator('.rail-toggle');
  const brand = rail.getByRole('link', {name:'Soil Sense', exact:true});
  const account = rail.getByRole('link', {name:copy.team, exact:true});
  const key = k => page.keyboard.press(k);
  const at = async (locator, reason) => assert.ok(await locator.evaluate(el => {
    const r = el.getBoundingClientRect();
    return el === document.activeElement && el.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2));
  }), reason);
  const expanded = async open => {
    await rail.getByRole('button', {name:open ? copy.close : copy.open, expanded:open, exact:true}).waitFor();
    assert.equal(await page.locator('.rail-scrim:visible').count(), Number(open && page.viewportSize().width <= 700));
  };
  await key('Tab');
  await at(page.getByRole('link',{name:copy.skip}), 'Skip link first');
  await key('Tab');
  await at(brand, 'Brand follows skip link');
  await key('Tab');
  await at(toggle, 'Toggle follows brand');
  await expanded(false);
  await key('Enter');
  await expanded(true);
  await at(toggle, 'Minimize menu has focus on open');
  await key('Shift+Tab');
  await at(brand, 'First control in drawer');
  // A late-loaded planner can request focus after the drawer opens.
  await page.locator('#content').focus();
  await at(brand, 'Background content cannot steal drawer focus');
  await key('Shift+Tab');
  await at(account, 'Drawer contains reverse Tab');
  await key('Tab');
  await at(brand, 'Drawer contains forward Tab');
  await key('Escape');
  await expanded(false);
  await at(toggle, 'Escape restores focus');
  await key('Enter');
  await key('Tab');
  await page.mouse.click(page.viewportSize().width - 5, 200);
  await expanded(false);
  await at(toggle, 'Scrim dismissal restores focus');
  // A drawer is temporary. Crossing the breakpoint restores the explicit desktop preference.
  const phone = page.viewportSize();
  await page.setViewportSize({...phone,width:701});
  await expanded(true);
  await key('Escape');
  await expanded(true);
  await toggle.click();
  const minimized = await rail.boundingBox();
  await toggle.hover();
  await expanded(false);
  assert.equal((await rail.boundingBox()).width, minimized.width, 'Hover does not expand the rail');
  await page.setViewportSize(phone);
  await expanded(false);
  await toggle.click();
  await expanded(true);
  await page.setViewportSize({...phone,width:701});
  await expanded(false);
  await toggle.click();
  await expanded(true);
  await page.setViewportSize(phone);
  await expanded(false);

  const openDrawer = async () => {
    await toggle.press('Enter');
    await expanded(true);
    await key('Shift+Tab');
    await at(brand, 'Drawer has focus before navigation');
  };
  const recovered = async reason => {
    await at(toggle, `${reason}: focus returns to the visible toggle`);
    await expanded(false);
    await key('Enter'); // No refocusing: the destination rail must be usable immediately.
    await expanded(true);
    await key('Tab');
    await at(rail.locator('a[href="#/explore"]:not(.explore-brand)'), `${reason}: links remain reachable`);
    await key('Escape');
    await expanded(false);
    await at(toggle, `${reason}: Escape works after reopening`);
  };
  await page.goto(`${base}/#/field-watch`);
  await page.locator('.field-watch-page').waitFor();
  await rail.locator('a[href="#/demo"]').press('Enter');
  await page.locator('.demo-page').waitFor();
  await openDrawer();
  await page.goBack();
  await page.locator('.field-watch-page').waitFor();
  await recovered('Back from Demo to Field Watch');

  await page.goto(`${base}/#/scout`);
  const recent = page.locator('.sc-history-btn');
  const history = page.locator('#sc-history-panel');
  await recent.press('Enter');
  await history.waitFor();
  await openDrawer();
  await key('Escape');
  await expanded(false);
  await at(toggle, 'First Escape returns focus to the drawer toggle');
  assert.ok(await history.isVisible(), 'Drawer Escape leaves Recent chats open');
  await key('Escape');
  await at(recent, 'Second Escape returns focus to Recent chats');
  assert.equal(await recent.getAttribute('aria-expanded'), 'false');
  assert.ok(await history.isHidden(), 'Second Escape dismisses Recent chats');

  await openDrawer();
  await page.evaluate(() => { location.hash = '#/demo'; });
  await page.locator('.demo-page').waitFor();
  await recovered('Hash navigation from Scout to Demo');
  await openDrawer();
  await page.evaluate(() => { location.hash = '#/explore'; });
  await page.locator('.explore-page').waitFor();
  await recovered('Return to the still-mounted Explore rail');

  if (offline) {
    // Exercise an account remount without credentials or a real sign-out request.
    await page.route(`${base}/api/auth/me`, route => route.fulfill({json:{user:{id:'keyboard',email:'keyboard@example.invalid',createdAt:0}}}), {times:1});
    await page.reload();
    await rail.locator('.er-avatar').waitFor();
    await openDrawer();
    await page.evaluate(() => window.dispatchEvent(new Event('soilsense:signed-out')));
    await account.waitFor();
    await recovered('Session expiration');
  }
}

async function checkLandscape(page) {
  await page.goto(`${base}/#/explore`);
  const zip = page.locator('#explore-zip');
  const layers = page.locator('.explore-layers > button');
  await zip.waitFor();
  await page.setViewportSize({width:740,height:360});
  await page.locator('nav:visible .rail-toggle[aria-expanded="true"]').waitFor();
  await page.evaluate(() => document.fonts.ready);
  await zip.evaluate(input => input.addEventListener('invalid', () => input.dataset.invalid = 'yes'));
  for (const fraction of [0.5, 0.1, 0.9]) {
    await zip.fill('12');
    await zip.evaluate(input => delete input.dataset.invalid);
    const b = await page.locator('.explore-zip-form [type=submit]').boundingBox();
    // No locator auto-scroll, alternate click point or retry if an overlay intercepts a tap.
    await page.touchscreen.tap(b.x + b.width/2, b.y + b.height*fraction);
    assert.equal(await layers.getAttribute('aria-expanded'), 'false', 'ZIP tap must not open Layers');
    assert.equal(await zip.getAttribute('data-invalid'), 'yes', `ZIP validation at ${fraction}`);
  }
  await page.route(`${base}/api/explore/zip/00000`, route => route.fulfill({status:404, body:''}));
  await zip.fill('00000');
  await page.locator('.explore-zip-form [type=submit]').tap();
  await page.locator('.explore-status').waitFor();
  await checkTargets(page, '.explore-zip-form button, .explore-map-controls button, .explore-layers > button');
  await layers.tap();
  await page.locator('#explore-layer-menu').waitFor();
  await layers.tap();
  await page.setViewportSize({width:360,height:740});
  await page.locator('nav:visible .rail-toggle[aria-expanded="false"]').waitFor();
  await checkTargets(page, '#explore-zip, .explore-zip-form button, .explore-map-controls button');
  // Recover from the failed lookup, including the real boundary-unavailable notice.
  await page.route(`${base}/api/explore/zip/67846`, route => route.fulfill({json:{
    place:'Garden City', state:'KS', zip:'67846', lat:38.1095, lon:-100.706,
  }}));
  await page.route(`${base}/api/explore/boundary/67846`, route => route.abort());
  await page.setViewportSize({width:740,height:360});
  await zip.fill('67846');
  // Rotate during an animated flight: MapLibre must not restore the old dimensions on arrival.
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.locator('.explore-zip-form [type=submit]').tap();
  await page.locator('.maplibregl-marker').waitFor({state:'attached'});
  await page.setViewportSize({width:1024,height:800});
  await page.waitForFunction(() => {
    const pin = document.querySelector('.maplibregl-marker').getBoundingClientRect();
    const rail = document.querySelector('.explore-rail').getBoundingClientRect();
    const panel = document.querySelector('.is-planning').getBoundingClientRect();
    const x = (rail.right + panel.left) / 2;
    return pin.left < x && pin.right > x && pin.top < innerHeight/2 && pin.bottom > innerHeight/2;
  });
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:740,height:360});
  await page.locator('.explore-map-notes p').waitFor();
  await checkTargets(page, '.explore-location-chip, .explore-map-controls button, .explore-layers > button');
  await layers.tap();
  await page.locator('#explore-layer-menu').waitFor();
}

async function checkTargets(page, selector) {
  const targets = page.locator(selector);
  assert.ok(await targets.count(), `Missing targets: ${selector}`);
  const blocked = await targets.evaluateAll(controls => controls.filter(el => {
    const {x,y,width:w,height:h} = el.getBoundingClientRect();
    return w < 44 || h < 44 || [[w/2,h/2],[4,h/2],[w-4,h/2],[w/2,4],[w/2,h-4]].some(
      ([dx,dy]) => !el.contains(document.elementFromPoint(x+dx,y+dy)));
  }).map(el => el.getAttribute('aria-label') || el.textContent));
  assert.deepEqual(blocked, [], `Unobstructed targets at ${JSON.stringify(page.viewportSize())}`);
}

async function checkMapPadding(page, copy) {
  await page.setViewportSize({width:1100,height:850});
  await page.goto(`${base}/#/demo`);
  await page.locator('.demo-page').waitFor();
  const toggle = page.locator('nav:visible .rail-toggle');
  await toggle.click();
  const kansas = page.locator('.demo-card[href*="Finney"]');
  for (let i = 0; i < 35 && !await focused(kansas); i++) await page.keyboard.press('Tab');
  assert.ok(await focused(kansas), 'Kansas demo reachable from the rail by Tab');
  await page.keyboard.press('Enter');
  await page.locator('.is-planning').waitFor();
  await page.getByRole('heading',{name:copy.questions}).waitFor();
  await page.locator('.maplibregl-marker').waitFor();
  for (const [width,height] of [[1100,850],[1024,800],[701,800],[701,360],[740,360],[900,720],[1280,800]]) {
    await page.setViewportSize({width,height});
    for (const open of [false, true]) {
      await page.locator(`nav:visible .rail-toggle[aria-expanded="${open}"]`).waitFor();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await checkTargets(page, '.explore-location-chip, .explore-map-controls button, .explore-layers > button');
      const bounds = await page.evaluate(() => {
        const rail = document.querySelector('.explore-rail').getBoundingClientRect();
        const panel = document.querySelector('.is-planning').getBoundingClientRect();
        const pin = document.querySelector('.maplibregl-marker').getBoundingClientRect();
        const hit = document.elementFromPoint(pin.left + pin.width/2, pin.top + pin.height/2);
        return {left:rail.right, right:panel.left, pinLeft:pin.left, pinRight:pin.right, visible:!!hit?.closest('.maplibregl-marker')};
      });
      assert.ok(bounds.visible && bounds.pinLeft > bounds.left && bounds.pinRight < bounds.right,
        `Map marker clears the ${open ? 'expanded' : 'minimized'} rail and plan: ${JSON.stringify(bounds)}`);
      const center = (bounds.left + bounds.right) / 2;
      assert.ok(bounds.pinLeft < center && bounds.pinRight > center, `Marker straddles the visible map center: ${JSON.stringify(bounds)}`);
      await toggle.click();
    }
  }
}

const languages = Object.keys(labels);
const widths = [1280,375];
const observations = [];
const base = new URL(process.env.A11Y_BASE_URL ?? 'http://127.0.0.1:8790').origin;
const output = process.env.A11Y_KEYBOARD_OUTPUT ?? 'docs/a11y/keyboard.json';
const offline = process.env.A11Y_KEYBOARD_OFFLINE === '1';
// The built app now starts in Explore. Keep the standalone App's Kansas, confirmation
// and Leaflet assertions in a separate, in-memory build, never a public test route.
const plannerPath = 'scripts/fixtures/keyboard-planner.html';
const fixture = await build({
  root: fileURLToPath(new URL('../', import.meta.url)),
  configFile: fileURLToPath(new URL('../web/vite.config.ts', import.meta.url)),
  base: '/__keyboard__/', logLevel: 'error',
  build: {write:false, sourcemap:false, rolldownOptions: {input:fileURLToPath(new URL('./fixtures/keyboard-planner.html', import.meta.url))}},
});
async function setupPage(page, language) {
  await page.addInitScript(language => {
    if (location.protocol !== 'about:') localStorage.setItem('soilsense.language',language);
  }, language);
  if (offline) {
    // Use the checked-in Kansas capture; exercise the real local Worker for watch settings and AI status.
    const plan = JSON.parse(await readFile(new URL('../test/fixtures/plan-finney-default-full.json', import.meta.url), 'utf8'));
    await page.route('**/*', route => {
      const { origin, pathname, searchParams } = new URL(route.request().url());
      if (origin !== base) return route.abort();
      if (pathname === '/api/field' && Number(searchParams.get('lat')) === plan.location.lat && Number(searchParams.get('lon')) === plan.location.lon) {
        return route.fulfill({json:{...plan.location, soil:plan.soil, cropHistory:plan.cropHistory}});
      }
      if (pathname === '/api/plan') {
        // The client requests regeneration if the server returns a different language.
        const request = route.request().postDataJSON();
        return route.fulfill({json:{...plan, request:{...plan.request,language:request.language}}});
      }
      if (pathname.startsWith('/api/') && !/^\/api\/(auth\/me|ui\/status|scout\/status|fieldwatch\/)/.test(pathname)) return route.abort();
      return route.continue();
    });
  }
  for (const file of fixture.output) {
    const contentType = file.type === 'chunk' ? 'text/javascript' : file.fileName.endsWith('.css') ? 'text/css' : 'text/html';
    await page.route(`${base}/__keyboard__/${file.fileName}`, route => route.fulfill({contentType, body:file.code ?? file.source}));
  }
}
const undersized = page => page.locator('button:visible').evaluateAll(es => es.filter(e => !e.disabled).map(e => {
  const {width,height} = e.getBoundingClientRect();
  return {text:e.textContent.trim(),width,height};
}).filter(e => e.width < 44 || e.height < 44));

const browser = await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
try {
  for (const language of languages) for (const width of widths) {
    const page = await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await setupPage(page,language);
    const copy = labels[language];
    const {confirm,showPlan} = copy;
    await checkSkip(page,'field-watch',copy);
    // The minimized rail shows only a code. Voice control must be able to
    // match that text as well as the expanded, localized language name.
    const switcher = page.locator('nav:visible button:has(.er-code)');
    const code = language.toUpperCase();
    assert.equal(await switcher.locator('.er-code').innerText(), code);
    const label = await switcher.locator('.er-label').textContent();
    assert.ok(label);
    assert.equal(await page.getByRole('button', { name: `${code} ${label}`, exact: true }).count(), 1,
      `Language switcher includes ${code} and ${label} at ${width}px`);
    if (width === 375) {
      await fieldWatchReflow(page);
      await page.setViewportSize({width,height:900});
    }
    for (const route of ['demo','explore']) await checkSkip(page,route,copy);
    assert.equal(await page.locator('html').getAttribute('lang'),language,'Page uses the requested language');
    const small = await undersized(page);
    await page.reload();
    await page.locator('#content').waitFor();
    if (width === 375) {
      const phone = await browser.newPage({viewport:{width:360,height:740}, isMobile:true, hasTouch:true, deviceScaleFactor:2, reducedMotion:'reduce'});
      await setupPage(phone,language);
      await checkLandscape(phone);
      await phone.close();
      await checkDrawer(page,copy);
      await fieldWatchReflow(page); // Also after Explore's lazy styles have loaded.
      await scoutReflow(page);
    } else {
      await page.keyboard.press('Tab');
      assert.ok(await focused(page.getByRole('link',{name:copy.skip})), 'Skip link comes first');
      await page.keyboard.press('Tab');
      assert.ok(await focused(page.locator('nav .explore-brand')), 'Navigation rail follows the skip link');
      await checkMapPadding(page,copy);
    }
    await checkSignIn(page);
    await page.setViewportSize({width,height:900});
    await page.goto(`${base}/__keyboard__/${plannerPath}`);
    await page.locator('.leaflet-container').waitFor();
    // Real Tab presses, not synthetic DOM click events. Record the entire landing order.
    const order=[];
    for(let i=0;i<40;i++) {
      await page.keyboard.press('Tab');
      order.push(await page.evaluate(()=>({tag:document.activeElement.tagName,text:(document.activeElement.textContent||document.activeElement.getAttribute('aria-label')||'').trim().slice(0,90)})));
      if(await page.getByRole('button',{name:'Kansas',exact:true}).evaluate(e=>e===document.activeElement)) break;
    }
    assert.equal(await page.getByRole('button',{name:'Kansas',exact:true}).evaluate(e=>e===document.activeElement),true,'Kansas reachable by Tab');
    await page.keyboard.press('Enter');
    await page.getByRole('button',{name:confirm,exact:true}).waitFor();
    small.push(...await undersized(page));
    observations.push({language,width,order,undersizedButtons:small,drawer:width === 375,mapPadding:width === 1280});
    // Tab forward from Kansas, through Field Watch, to confirmation.
    for(let i=0;i<35;i++) {
      await page.keyboard.press('Tab');
      if(await page.getByRole('button',{name:confirm,exact:true}).evaluate(e=>e===document.activeElement))break;
    }
    assert.equal(await page.getByRole('button',{name:confirm,exact:true}).evaluate(e=>e===document.activeElement),true,'Confirmation reachable by Tab');
    await page.keyboard.press('Enter');
    await page.getByRole('heading',{name:copy.questions}).waitFor();
    observations.at(-1).questionFocus = await page.evaluate(()=>document.activeElement.outerHTML.slice(0,200));
    // Native button groups: Tab reaches every option; Space selects and exposes pressed state.
    await page.locator('.jr-tiles-crops button').first().focus();
    await page.keyboard.press('Space');
    assert.equal(await page.locator('.jr-tiles-crops button').first().getAttribute('aria-pressed'),'true');
    await page.getByRole('button',{name:showPlan,exact:true}).focus();
    const submitted = page.waitForRequest(r => new URL(r.url()).pathname === '/api/plan');
    await page.keyboard.press('Enter');
    assert.equal((await submitted).postDataJSON().language, language, 'Plan request language');
    await page.locator('.jr-answer').waitFor({timeout:180000});
    observations.at(-1).planHeading = await page.locator('.jr-answer h1').innerText();
    await page.setViewportSize({width:320,height:900});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= document.documentElement.clientWidth),true,'Plan reflows at 320 CSS pixels');
    await page.setViewportSize({width,height:900});
    await page.locator('.jr-more > summary').first().focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('.jr-more').first().getAttribute('open'),'');
    await page.reload();
    await page.locator('.map').waitFor();
    await page.locator('.map').focus();
    await page.keyboard.press('ArrowRight');
    const selection = page.waitForRequest(r => new URL(r.url()).pathname === '/api/field');
    await page.keyboard.press('Enter');
    await selection;
    await page.locator('.jr-found').waitFor();
    observations.at(-1).mapKeyboardSelection = true;
    assert.deepEqual(errors, [], 'No uncaught browser errors');
    await page.close();
  }
} finally {
  await browser.close();
  await mkdir(output.replace(/[/\\][^/\\]+$/, ''),{recursive:true});
  await writeFile(output,JSON.stringify({timestamp:new Date().toISOString(),offline,observations},null,2)+'\n');
}
assert.equal(observations.length,languages.length * widths.length,'Every language and width completed');
assert.equal(observations.flatMap(o=>o.undersizedButtons).length,0,'Enabled landing buttons meet the 44px team rule');
console.log('Keyboard flow and 44px button checks passed in EN, ES and KO at both widths');