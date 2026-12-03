import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, rmSync } from 'node:fs';
import {
  access, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PATTERNS, recipes } from './ui-import-recipes.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const DEFAULT_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NSFW = /(nsfw|adult|explicit|nude|sex|18\+|onlyfans|dating)/i;
const DENIED = /(?:^|[^a-z0-9])(?:messages?|instagram[\s_-]*dms?|dms?|comments?|stor(?:y|ies)|characters?|lives|narration|npcs?|scratch[a-z]*|gambl[a-z]*|bett?(?:ing|s)?|sportsbooks?|casinos?|lotter(?:y|ies)|poker|blackjack|roulette|slots?|wager[a-z]*)(?=$|[^a-z0-9])/i;
const STAGES = ['build', 'launch', 'promote'];
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const FREEZE = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}';
const ORDER_REVIEW = '#app #rh-order button.review-order';
const SAFE_ACTIONS = {
  notes: /^note-new$/,
  settings: /^settings-device:display$/,
  calendar: /^calendar-add$/,
  venmo: /^(v-compose:compose|v-person:0|tab:me)$/,
  robinhood: /^(tab:account|rh-market-prices|rh-stock:AAPL|rh-side:Buy)$/,
};

function requireThat(condition, message) {
  if (!condition) throw new Error(message);
}

function nonempty(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

export function parseArgs(argv) {
  const args = { apps: [], anyoneos: join(homedir(), 'code/anyoneos'), port: 8797, dryRun: false, list: false };
  const seen = new Set();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    requireThat(['--apps', '--anyoneos', '--port', '--dry-run', '--list'].includes(flag), `Unknown option: ${flag}`);
    requireThat(!seen.has(flag), `Duplicate option: ${flag}`);
    seen.add(flag);
    if (flag === '--list' || flag === '--dry-run') {
      args[flag === '--list' ? 'list' : 'dryRun'] = true;
      continue;
    }
    const value = argv[++i];
    requireThat(nonempty(value) && !value.startsWith('-'), `${flag} requires a value`);
    if (flag === '--apps') {
      args.apps = value.split(',').map(id => id.trim());
      requireThat(args.apps.every(id => SLUG.test(id)), '--apps requires comma-separated recipe IDs');
      requireThat(new Set(args.apps).size === args.apps.length, '--apps contains duplicate IDs');
    }
    if (flag === '--anyoneos') args.anyoneos = resolve(value.replace(/^~\//, () => homedir() + '/'));
    if (flag === '--port') {
      args.port = Number(value);
      requireThat(/^\d+$/.test(value) && args.port >= 1 && args.port <= 65535,
        '--port must be an integer from 1 to 65535');
    }
  }
  requireThat(args.list || args.apps.length > 0, '--apps is required (use --list for available recipes)');
  return args;
}

export function isNsfwText(value) {
  return NSFW.test(value);
}

export function assertSafeRecipe(recipe) {
  const surfaces = [recipe.id, recipe.title, recipe.name, recipe.open, ...(recipe.tags ?? [])];
  for (const screen of recipe.screens) surfaces.push(screen.id, screen.title, ...screen.tags);
  for (const flow of recipe.flows) surfaces.push(flow.id, flow.title);
  for (const label of surfaces.filter(Boolean)) {
    requireThat(!DENIED.test(label) && !isNsfwText(label),
      `Disallowed recipe or screen in "${recipe.id}"`);
  }
}

function shape(value, keys, label) {
  requireThat(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)),
  `${label} must have these fields: ${keys.join(', ')}`);
}

function uniqueId(record, ids, label) {
  requireThat(typeof record.id === 'string' && SLUG.test(record.id), `${label} must have a kebab-case ID`);
  requireThat(!ids.has(record.id), `Duplicate ${label} ID: ${record.id}`);
  ids.add(record.id);
}

function validateStep(step, label) {
  const action = Object.keys(step ?? {})[0];
  requireThat(['tap', 'waitFor', 'back', 'home', 'scroll'].includes(action), `Invalid step in ${label}`);
  shape(step, [action], `Step in ${label}`);
  const value = step[action];
  if (action === 'home' || action === 'back') {
    requireThat(value === true, `${action} must be true in ${label}`);
  } else if (action === 'scroll' && typeof value !== 'string') {
    shape(value, ['y'], `Scroll in ${label}`);
    requireThat(Number.isFinite(value.y), `Scroll y must be a finite number in ${label}`);
  } else {
    requireThat(nonempty(value) && /^#app\s/.test(value), `${action} must use a selector scoped to #app in ${label}`);
  }
}

export function validateRecipes(items) {
  requireThat(Array.isArray(items) && items.length > 0, 'Expected a nonempty recipe array');
  const recipeIds = new Set();
  for (const recipe of items) {
    shape(recipe, ['id', 'brand', 'name', 'platform', 'category', 'stage', 'open', 'screens', 'flows'], 'Recipe');
    uniqueId(recipe, recipeIds, 'recipe');
    requireThat(['brand', 'name', 'category', 'open'].every(key => nonempty(recipe[key])) &&
      SLUG.test(recipe.open) && recipe.platform === 'ios' && STAGES.includes(recipe.stage),
    `Invalid app fields for ${recipe.id}`);
    requireThat(Array.isArray(recipe.screens) && recipe.screens.length && Array.isArray(recipe.flows),
      `${recipe.id} requires screens and a flows array`);
    const screenIds = new Set();
    for (const screen of recipe.screens) {
      const label = `${recipe.id}/${screen?.id}`;
      shape(screen, ['id', 'title', 'pattern', 'tags', 'steps', 'mask', 'keepImages'], label);
      uniqueId(screen, screenIds, `screen in ${recipe.id}`);
      requireThat(nonempty(screen.title) && PATTERNS.includes(screen.pattern), `Invalid title or pattern in ${label}`);
      for (const field of ['tags', 'mask', 'keepImages']) {
        requireThat(Array.isArray(screen[field]) && screen[field].every(nonempty), `Invalid ${field} in ${label}`);
      }
      requireThat(Array.isArray(screen.steps) && screen.steps.length, `Missing steps in ${label}`);
      for (const step of screen.steps) validateStep(step, label);
    }
    const flowIds = new Set();
    for (const flow of recipe.flows) {
      shape(flow, ['id', 'title', 'screenIds'], `Flow in ${recipe.id}`);
      uniqueId(flow, flowIds, `flow in ${recipe.id}`);
      requireThat(nonempty(flow.title) && Array.isArray(flow.screenIds) && flow.screenIds.length &&
        flow.screenIds.every(id => screenIds.has(id)), `Invalid title or unknown screen in flow ${recipe.id}/${flow.id}`);
    }
    assertSafeRecipe(recipe);
    requireThat(Object.hasOwn(SAFE_ACTIONS, recipe.open) && recipe.id === recipe.open,
      `No reviewed app surface for ${recipe.id}`);
  }
  return items;
}

// Keep existing key positions and editorial fields. Captures and flows replace the old lists.
export function upsertCatalog(catalog, recipe, screens, { commit, capturedAt }) {
  requireThat(catalog.version === 1 && Array.isArray(catalog.apps), 'Expected a version 1 UI catalog');
  const id = `anyoneos-${recipe.id}`;
  const previous = catalog.apps.find(app => app.id === id);
  const capturedIds = new Set(screens.map(screen => screen.id));
  const flows = recipe.flows.flatMap(flow => {
    const screenIds = flow.screenIds.filter(screenId => capturedIds.has(screenId));
    return screenIds.length ? [{ ...flow, screenIds }] : [];
  });
  const app = {
    ...previous,
    id, name: recipe.name, platform: recipe.platform, category: recipe.category, stage: recipe.stage,
    status: 'draft', screens, flows,
    disclaimer: `Recreation of ${recipe.brand}'s UI made in AnyoneOS for design reference. Not affiliated with, endorsed by or sponsored by ${recipe.brand}.`,
    source: { type: 'recreation', repo: 'anyoneos', branch: 'cloudflare', commit, capturedAt },
  };
  const apps = previous ? catalog.apps.map(item => item === previous ? app : item) : [...catalog.apps, app];
  return { ...catalog, apps };
}

async function preflight(args) {
  let exists;
  try { exists = (await stat(args.anyoneos)).isDirectory(); } catch { exists = false; }
  requireThat(exists, `AnyoneOS directory does not exist: ${args.anyoneos}`);
  const git = (...command) => execFileSync('git', ['-C', args.anyoneos, ...command],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  let branch;
  try { branch = git('rev-parse', '--abbrev-ref', 'HEAD'); }
  catch { throw new Error(`Cannot read the AnyoneOS Git branch at ${args.anyoneos}`); }
  requireThat(branch === 'cloudflare', `AnyoneOS must be on cloudflare (current branch: ${branch})`);
  let built;
  try { built = (await stat(join(args.anyoneos, '.build/public/index.html'))).isFile(); } catch { built = false; }
  requireThat(built, `Missing .build/public/index.html. Run node scripts/build.mjs yourself in ${args.anyoneos}.`);

  const playwrightPath = process.env.UI_IMPORT_PLAYWRIGHT;
  let playwright;
  try {
    playwright = await import(playwrightPath ? pathToFileURL(resolve(playwrightPath)).href : 'playwright');
  } catch {
    throw new Error('Cannot load Playwright. Set UI_IMPORT_PLAYWRIGHT to an existing Playwright index.mjs.');
  }
  requireThat(playwright.chromium && playwright.devices?.['iPhone 13'], 'Playwright must provide Chromium and the iPhone 13 descriptor.');
  const executablePath = process.env.PW_EXECUTABLE || DEFAULT_CHROME;
  try { await access(executablePath, constants.X_OK); }
  catch { throw new Error(`Chrome is not executable at ${executablePath}. Set PW_EXECUTABLE to the Chrome binary.`); }
  requireThat((await stat(executablePath)).isFile(), `PW_EXECUTABLE is not a file: ${executablePath}`);
  return { playwright, executablePath, commit: git('rev-parse', 'HEAD') };
}

async function checkPort(port) {
  const listener = createServer();
  await new Promise((done, reject) => {
    listener.once('error', error => reject(new Error(error.code === 'EADDRINUSE'
      ? `Port ${port} is already in use. Choose a free --port.` : `Cannot bind port ${port}: ${error.message}`)));
    listener.listen(port, '127.0.0.1', () => listener.close(error => error ? reject(error) : done()));
  });
}

async function waitForHttp(server, origin) {
  let listening = false;
  let failure;
  let stdout = '';
  server.on('error', error => { failure = error.message; });
  server.on('exit', (code, signal) => { failure = `exit ${code ?? signal}`; });
  server.stdout.on('data', chunk => {
    stdout = (stdout + chunk).slice(-4096);
    listening ||= /^listening \d+\r?$/m.test(stdout);
  });
  for (let i = 0; i < 100; i++) {
    if (failure) throw new Error(`AnyoneOS QA server failed to start (${failure}). Check Node with node:sqlite and the QA server prerequisites.`);
    if (listening) {
      const response = await fetch(origin, { signal: AbortSignal.timeout(500), redirect: 'error' }).catch(() => null);
      if (response?.ok && !failure) {
        await response.body?.cancel();
        return;
      }
      await response?.body?.cancel();
    }
    await delay(150);
  }
  throw new Error(`AnyoneOS QA server did not answer HTTP at ${origin}`);
}

async function createContext(browser, playwright, origin, user, storageState) {
  const context = await browser.newContext({
    ...playwright.devices['iPhone 13'], reducedMotion: 'reduce', serviceWorkers: 'block',
    extraHTTPHeaders: { 'X-QA-User': user }, storageState,
  });
  context.setDefaultTimeout(8000);
  // The QA server can load .dev.vars. Only static reads and the simulated market clock may reach it.
  await context.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/config') return route.fulfill({ json: { clerk: '' } });
    if (['GET', 'HEAD'].includes(request.method()) &&
      (!url.pathname.startsWith('/api') || url.pathname === '/api/market-prices')) return route.continue();
    return route.abort();
  });
  return context;
}

async function fixtureState(browser, playwright, origin, user) {
  const context = await createContext(browser, playwright, origin, user);
  try {
    // Skip the first-launch boot animation. This setup context starts with an empty save.
    await context.addInitScript(() => localStorage.setItem('anyoneos:powered-on', '1'));
    const page = await context.newPage();
    const setup = (action, value) => page.locator(`#setup [data-act="${action}"]${value ? `[data-value="${value}"]` : ''}`);
    await page.goto(origin);
    await setup('setup-next').click();
    if (await setup('setup-install-later').isVisible()) await setup('setup-install-later').click();
    await setup('setup-language', 'en').click();
    if (await setup('setup-offline').isVisible()) await setup('setup-offline').click();
    const identity = page.locator('#setup-identity');
    await identity.locator('[name="name"]').fill('Alex Sample');
    await identity.locator('[name="birthYear"]').fill('1997');
    await identity.locator('[name="gender"]').selectOption('woman');
    await identity.locator('[name="orientation"]').selectOption('private');
    await page.locator('button[form="setup-identity"]').click();
    await page.locator('#setup-dream, #setup [data-act="setup-dream-skip"]').first().waitFor();
    if (await setup('setup-dream-skip').isVisible()) await setup('setup-dream-skip').click();

    // Current setup requires a dream, pitch and AI opening. Populate the same finished-life shape
    // as startStory/applyLife in browser storage, without generating a premise or any messages.
    await page.evaluate(() => {
      const { profile } = JSON.parse(localStorage.getItem('anyoneos:onboarding')).settings;
      if (profile.name !== 'Alex Sample') throw new Error('AnyoneOS identity setup did not save the fixture profile');
      const person = {
        id: 'fixture-recipient', name: { en: 'Sample Recipient', zh: 'Sample Recipient' },
        handle: '@sample-recipient', img: '',
      };
      const snapshot = {
        id: crypto.randomUUID(), role: 'life', language: 'en',
        profile: { ...profile, birthYear: Number(profile.birthYear), avatar: '', bio: '' },
        permissions: { location: false, notifications: false },
        node: 'start', people: [person], threads: [[]], firsts: [], unread: [],
        trust: 0, transactions: [], mail: [], lastCheckIn: Date.now(),
        life: { money: { cash: 25000, holdings: [{ symbol: 'MSFT', shares: 2 }] }, notes: [], posts: [], photos: [] },
      };
      localStorage.setItem('iphone-demo:active-story', JSON.stringify(snapshot));
      localStorage.removeItem('anyoneos:onboarding');
    });
    await page.reload();
    await page.locator('#home [data-act="open"][data-value="settings"]').waitFor();
    return await context.storageState();
  } finally {
    await context.close();
  }
}

async function runStep(page, recipe, screen, step) {
  if (step.home) return page.locator('#home-gesture').click();
  if (step.back) return page.locator('#app [data-act="back"]').first().click();
  if (step.waitFor) return page.locator(step.waitFor).first().waitFor({ state: 'visible' });
  if (typeof step.scroll === 'string') return page.locator(step.scroll).first().scrollIntoViewIfNeeded();
  if (step.scroll) {
    return page.locator('#app .page-content').first().evaluate((pane, y) => pane.scrollBy(0, y), step.scroll.y);
  }

  const target = page.locator(step.tap).first();
  await target.waitFor({ state: 'visible' });
  const action = await target.evaluate(element => {
    if (!element.closest('#app:not([hidden])')) return '';
    const control = element.closest('[data-act]');
    if (control) return [control.dataset.act, control.dataset.value].filter(Boolean).join(':');
    return element.matches('#rh-order button.review-order[type="submit"]') && element.form?.id === 'rh-order'
      ? 'review-order' : '';
  });
  if (recipe.id === 'robinhood' && screen.id === 'order-review' &&
    step.tap === ORDER_REVIEW && action === 'review-order') {
    await page.locator('#app #rh-order-amount').fill('10');
  } else {
    requireThat(SAFE_ACTIONS[recipe.open].test(action), `Unreviewed tap target: ${step.tap}`);
  }
  await target.click();
}

async function sanitizeScreen(page, recipe, screen) {
  return page.locator('#screen').evaluate((root, options) => {
    const app = root.querySelector('#app');
    if (!app || app.hidden || !app.getClientRects().length || app.getAttribute('aria-label') !== options.appName) {
      throw new Error('Expected the selected app to be visible');
    }
    if (options.appId === 'venmo' && app.querySelector('.feed-item, .venmo-transactions')) {
      throw new Error('Expected fixture-only Venmo activity or wallet');
    }
    const bounds = root.getBoundingClientRect();
    const visibleBox = box => box.width > 0 && box.height > 0 &&
      box.bottom > bounds.top && box.right > bounds.left && box.top < bounds.bottom && box.left < bounds.right;
    const visibleElement = element => {
      if (!element || !visibleBox(element.getBoundingClientRect())) return false;
      if (getComputedStyle(element).visibility !== 'visible') return false;
      for (let parent = element; parent; parent = parent.parentElement) {
        if (getComputedStyle(parent).opacity === '0') return false;
      }
      return true;
    };
    const guard = new RegExp(options.nsfw, 'i');
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const chunks = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.data.trim() || !visibleElement(node.parentElement)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      if ([...range.getClientRects()].some(visibleBox)) chunks.push(node.data);
    }
    for (const element of [root, ...root.querySelectorAll('*')]) {
      if (!visibleElement(element)) continue;
      if (element.matches('input,textarea,select')) {
        chunks.push(element.selectedOptions?.[0]?.label || element.value || element.placeholder || '');
      }
      for (const pseudo of ['::before', '::after']) chunks.push(getComputedStyle(element, pseudo).content);
    }
    if (guard.test(chunks.join(' ')) || guard.test(app.innerText)) return false;

    const gray = '#a0a0a0';
    const mediaSelector = 'img, video, canvas, picture, svg image, iframe, object, embed';
    const urlImage = /url\(/i;
    const keep = element => app.contains(element) && options.keepImages.some(selector => element.matches(selector));
    const masks = [...app.querySelectorAll(options.mask.join(',') || ':not(*)')];
    for (const element of [app, ...app.querySelectorAll('*')]) {
      if (!element.isConnected) continue;
      const style = getComputedStyle(element);
      if (element.matches(mediaSelector)) {
        if (keep(element) && (!element.matches('picture') ||
          [...element.querySelectorAll('img')].every(keep))) {
          element.setAttribute('data-ui-import-keep', '');
        } else if (element instanceof SVGElement) {
          const block = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
          for (const key of ['x', 'y', 'width', 'height', 'transform']) {
            if (element.hasAttribute(key)) block.setAttribute(key, element.getAttribute(key));
          }
          block.setAttribute('fill', gray);
          element.replaceWith(block);
          continue;
        } else {
          if (style.display === 'none' || !element.getClientRects().length) {
            element.remove();
            continue;
          }
          const block = document.createElement('span');
          const width = element.offsetWidth;
          const height = element.offsetHeight;
          block.className = element.className;
          block.style.cssText = element.style.cssText;
          for (const prop of ['position', 'top', 'right', 'bottom', 'left', 'margin', 'vertical-align',
            'align-self', 'order', 'border-radius', 'transform', 'transform-origin', 'z-index']) {
            block.style.setProperty(prop, style.getPropertyValue(prop), 'important');
          }
          for (const [prop, value] of Object.entries({
            display: style.display === 'inline' ? 'inline-block' : 'block',
            'box-sizing': 'border-box', width: width + 'px', height: height + 'px',
            'min-width': '0', 'min-height': '0', 'max-width': 'none', 'max-height': 'none',
            flex: 'none', padding: '0', border: 'none', background: gray,
          })) block.style.setProperty(prop, value, 'important');
          element.replaceWith(block);
          continue;
        }
      }
      if (keep(element)) continue;
      if (urlImage.test(style.backgroundImage)) element.style.setProperty('background', gray, 'important');
      for (const [pseudo, attr] of [['::before', 'before'], ['::after', 'after']]) {
        if (urlImage.test(getComputedStyle(element, pseudo).backgroundImage)) {
          element.setAttribute('data-ui-import-gray-' + attr, '');
        }
      }
    }

    for (const element of masks) {
      if (!element.isConnected) continue;
      element.setAttribute('data-ui-import-mask', '');
      const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (text.nextNode()) {
        const node = text.currentNode;
        if (node.data.trim() && node.parentElement instanceof HTMLElement &&
          !node.parentElement.closest('style, script, textarea, select, .ui-import-bar')) nodes.push(node);
      }
      for (const node of nodes) {
        // Retain text metrics and wrap points while replacing the painted glyphs.
        const bar = document.createElement('span');
        bar.className = 'ui-import-bar';
        node.replaceWith(bar);
        bar.append(node);
      }
    }
    const stylesheet = document.createElement('style');
    stylesheet.textContent = `
      #app :is(${mediaSelector}):not([data-ui-import-keep]) { visibility:hidden!important }
      :is(#app[data-ui-import-gray-before], #app [data-ui-import-gray-before])::before,
      :is(#app[data-ui-import-gray-after], #app [data-ui-import-gray-after])::after { background:${gray}!important }
      #app [data-ui-import-mask] :is(input:not([type=range]),textarea,select),
      #app :is(input:not([type=range]),textarea,select)[data-ui-import-mask],
      #app .ui-import-bar {
        color:transparent!important; -webkit-text-fill-color:transparent!important;
        text-shadow:none!important; text-decoration:none!important; background:${gray}!important;
        box-decoration-break:clone; border-radius:2px;
      }
      #app [data-ui-import-mask]::before, #app [data-ui-import-mask]::after,
      #app [data-ui-import-mask] *::before, #app [data-ui-import-mask] *::after,
      #app [data-ui-import-mask] svg text { visibility:hidden!important }
      #app [data-ui-import-mask]::placeholder, #app [data-ui-import-mask] *::placeholder { color:transparent!important }
      #game-banner, #toast { visibility:hidden!important }
    `;
    document.head.append(stylesheet);
    const badge = document.createElement('span');
    badge.textContent = 'Recreation';
    badge.style.cssText = 'position:absolute;bottom:26px;right:8px;z-index:2147483647;pointer-events:none;' +
      'padding:3px 6px;border-radius:4px;color:#fff;background:#242428;font:600 10px/1.1 system-ui,sans-serif';
    root.append(badge);
    return true;
  }, { appId: recipe.id, appName: recipe.name, mask: screen.mask, keepImages: screen.keepImages, nsfw: NSFW.source });
}

async function capture(browser, playwright, origin, user, storageState, recipe, screen) {
  const context = await createContext(browser, playwright, origin, user, storageState);
  try {
    const page = await context.newPage();
    await page.goto(origin);
    await page.addStyleTag({ content: FREEZE });
    await page.locator(`#home [data-act="open"][data-value="${recipe.open}"]`).click();
    for (const step of screen.steps) await runStep(page, recipe, screen, step);
    await page.addStyleTag({ content: FREEZE });
    await page.waitForLoadState('networkidle', { timeout: 8000 });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    requireThat(await sanitizeScreen(page, recipe, screen), 'Skipped by the visible-text NSFW guard');
    const png = await page.locator('#screen').screenshot({ type: 'png', animations: 'disabled' });
    requireThat(png.subarray(0, 8).equals(PNG_SIGNATURE), 'Screenshot was not a PNG');
    return {
      png,
      entry: {
        id: screen.id, title: screen.title, pattern: screen.pattern,
        image: `assets/ui/anyoneos-${recipe.id}/${screen.id}.png`,
        tags: [...new Set([...screen.tags, 'recreation'])],
        width: png.readUInt32BE(16), height: png.readUInt32BE(20),
        alt: `${recipe.name} recreation showing ${screen.title.toLowerCase()}`,
      },
    };
  } finally {
    await context.close();
  }
}

async function atomicWrite(path, contents) {
  const temp = join(dirname(path), `.ui-import-${randomUUID()}.tmp`);
  try {
    await writeFile(temp, contents, { flag: 'wx' });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

async function readRegularFile(path) {
  try {
    requireThat((await lstat(path)).isFile(), `Expected a regular file: ${path}`);
    return await readFile(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function writeResults(results, provenance) {
  const catalogPath = join(ROOT, 'data/ui-library.json');
  const imagesRoot = join(ROOT, 'assets/ui');
  for (const directory of [dirname(catalogPath), imagesRoot]) {
    requireThat(await realpath(directory) === directory, `Expected a worktree directory: ${directory}`);
  }
  // Serialize publication while allowing independent captures to run on different ports.
  const lock = join(dirname(catalogPath), '.ui-import.lock');
  try { await mkdir(lock); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('Another import is publishing results (data/.ui-import.lock exists).');
    throw error;
  }
  try {
    const original = await readRegularFile(catalogPath);
    requireThat(original, 'Missing data/ui-library.json');
    let catalog = JSON.parse(original);
    const backups = new Map();
    const review = [];
    const directories = [];
    const images = [];
    for (const { recipe, captures } of results) {
      const appId = `anyoneos-${recipe.id}`;
      const directory = join(imagesRoot, appId);
      await mkdir(directory, { recursive: true });
      requireThat(await realpath(directory) === directory, `Expected a worktree directory: ${directory}`);
      directories.push(directory);
      if (catalog.apps.find(app => app.id === appId)?.status === 'published') review.push(appId);
      catalog = upsertCatalog(catalog, recipe, captures.map(({ entry }) => entry), provenance);
      for (const { png, entry } of captures) images.push([join(ROOT, entry.image), png]);
    }
    backups.set(catalogPath, original);
    for (const [path] of images) backups.set(path, await readRegularFile(path));
    const changed = [];
    try {
      for (const [path, png] of images) {
        await atomicWrite(path, png);
        changed.push(path);
      }
      await atomicWrite(catalogPath, JSON.stringify(catalog, null, 2) + '\n');
      changed.push(catalogPath);
      execFileSync('python3', ['scripts/build_ui_library.py', '--validate-only'], { cwd: ROOT, stdio: 'inherit' });
    } catch (error) {
      for (const path of changed.reverse()) {
        const backup = backups.get(path);
        if (backup) await atomicWrite(path, backup);
        else await rm(path, { force: true });
      }
      throw error;
    }
    const used = new Set(catalog.apps.flatMap(app => app.screens.map(screen => join(ROOT, screen.image))));
    for (const directory of directories) {
      for (const file of await readdir(directory, { withFileTypes: true })) {
        const path = join(directory, file.name);
        if (file.isFile() && SLUG.test(file.name.slice(0, -4)) && file.name.endsWith('.png') && !used.has(path)) {
          await rm(path);
        }
      }
    }
    for (const id of review) console.log(`${id} is back in draft and needs re-review.`);
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  validateRecipes(recipes);
  if (args.list) {
    for (const recipe of recipes) console.log(`${recipe.id}  ${recipe.name} (${recipe.screens.map(screen => screen.id).join(', ')})`);
    return;
  }
  const selected = args.apps.map(id => {
    const recipe = recipes.find(item => item.id === id);
    requireThat(recipe, `Unknown recipe "${id}" (use --list)`);
    return recipe;
  });
  const { playwright, executablePath, commit } = await preflight(args);
  if (args.dryRun) {
    console.log(`Dry run for AnyoneOS ${commit} at ${args.anyoneos}, QA port ${args.port}`);
    console.log(`Chrome: ${executablePath}`);
    for (const recipe of selected) {
      const appId = `anyoneos-${recipe.id}`;
      console.log(`${appId} → data/ui-library.json (draft)`);
      for (const screen of recipe.screens) console.log(`  assets/ui/${appId}/${screen.id}.png`);
    }
    return;
  }
  await checkPort(args.port);
  const dataDir = await mkdtemp(join(tmpdir(), 'ui-import-'));
  let server;
  let browser;
  let interrupted = false;
  function killServer(signal) {
    if (!server?.pid) return;
    try { process.kill(-server.pid, signal); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
  function emergencyCleanup() {
    try { killServer('SIGKILL'); }
    finally { rmSync(dataDir, { recursive: true, force: true }); }
  }
  const interrupt = signal => {
    interrupted = true;
    killServer('SIGTERM');
    // Let in-progress atomic publication or rollback finish before exiting.
    process.exitCode = signal === 'SIGINT' ? 130 : 143;
    void browser?.close().catch(() => {});
  };
  const sigint = () => interrupt('SIGINT');
  const sigterm = () => interrupt('SIGTERM');
  process.on('exit', emergencyCleanup);
  process.on('SIGINT', sigint);
  process.on('SIGTERM', sigterm);

  try {
    server = spawn(process.execPath, ['qa/server.mjs', String(args.port), dataDir], {
      cwd: args.anyoneos, detached: true, stdio: ['ignore', 'pipe', 'inherit'],
    });
    const origin = `http://127.0.0.1:${args.port}`;
    await waitForHttp(server, origin);
    if (interrupted) return;
    browser = await playwright.chromium.launch({
      executablePath, headless: true, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
    });
    if (interrupted) return;
    const user = `ui-import-${randomUUID()}`;
    const storageState = await fixtureState(browser, playwright, origin, user);
    const results = [];
    const failures = [];
    for (const recipe of selected) {
      const captures = [];
      for (const screen of recipe.screens) {
        if (interrupted) return;
        const label = `${recipe.id}/${screen.id}`;
        try {
          captures.push(await capture(browser, playwright, origin, user, storageState, recipe, screen));
          console.log(`Captured ${label}`);
        } catch (error) {
          console.warn(`Skipped ${label}: ${error.message}`);
          failures.push(label);
        }
      }
      results.push({ recipe, captures });
    }
    if (interrupted) return;
    await writeResults(results, { commit, capturedAt: new Date().toISOString() });
    const count = results.reduce((sum, { captures }) => sum + captures.length, 0);
    console.log(`Saved ${count} screens across ${results.length} draft apps. Skipped ${failures.length}.`);
    if (failures.length) {
      console.warn(`Screens to review: ${failures.join(', ')}`);
      process.exitCode ||= 1;
    }
  } finally {
    try {
      await browser?.close();
    } finally {
      try {
        killServer('SIGKILL');
        if (server?.pid && server.exitCode === null && server.signalCode === null) {
          await new Promise(done => server.once('exit', done));
        }
        await rm(dataDir, { recursive: true, force: true });
      } finally {
        process.off('SIGINT', sigint);
        process.off('SIGTERM', sigterm);
        process.off('exit', emergencyCleanup);
      }
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode ||= 1;
  });
}
