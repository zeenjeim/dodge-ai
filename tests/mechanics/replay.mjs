#!/usr/bin/env node
// Seeded headless replay of Dodge AI.
// Usage: node replay.mjs --html <path> [--root dir] [--out file] [--max-time 120] [--serial] [--only name,name]
//                        [--mr-salt n] [--spawn-log] [--path lissajous|circle|idle-dash]
// Serves the given HTML plus same-origin files from --root (default: the HTML file's folder); other origins are aborted,
// runs each scenario on Playwright's fake clock and writes a JSON of mechanics
// snapshots that compare.mjs diffs against the baseline.
// --mr-salt n reseeds the harness's Math.random streams (baseSeed = seed ^ n) without changing the game seed;
// --spawn-log adds a per-scenario `probe` (spawn, game.rng caller and offer logs; compare.mjs ignores it);
// --path overrides the mouse path of every selected scenario.
import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const HARNESS = resolve(HERE, 'page-harness.js');
const PLAYWRIGHT_VERSION = '1.60.0';
const CLOCK_START = Date.UTC(2026, 0, 1);
const SITE_ORIGIN = 'https://dodge.test';
let SITE_ROOT = null; // set in main(): --root, else the --html file's folder
const MIME = {
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.woff2': 'font/woff2', '.woff': 'font/woff', '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg', '.wav': 'audio/wav',
};

export const SCENARIOS = [
  { name: 's1-lissajous', seed: 1337, path: 'lissajous' },
  { name: 's1-circle', seed: 1337, path: 'circle' },
  { name: 's2-idle-dash', seed: 424242, path: 'idle-dash' },
  { name: 's2-lissajous', seed: 424242, path: 'lissajous' },
  // Late game via the ?phase=N debug param (gameTime starts at the phase start + 1; a boss is announced at once).
  { name: 's3-p5-hunting', seed: 424242, phase: 5, path: 'circle' },
  { name: 's4-p8-singularity', seed: 4242, phase: 8, path: 'lissajous' },
  // Card pick policy 'evo' steers toward an evolution recipe (reaches MAGNETAR at about 60s).
  { name: 's5-evo', seed: 42, path: 'circle', pick: 'evo' },
];
const PATHS = ['lissajous', 'circle', 'idle-dash'];
const USAGE = 'usage: node replay.mjs --html <path> [--root dir] [--out file] [--max-time 120] [--serial] [--only name,name]\n'
  + '                        [--mr-salt n] [--spawn-log] [--path lissajous|circle|idle-dash]';

function usage(msg) {
  if (msg) console.error('error: ' + msg);
  console.error(USAGE);
  process.exit(2);
}

function parseArgs(argv) {
  const a = { html: null, root: null, out: resolve(HERE, 'out/replay.json'), maxTime: 120, serial: false, only: null,
    mrSalt: 0, spawnLog: false, path: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--html') a.html = argv[++i];
    else if (k === '--root') a.root = argv[++i];
    else if (k === '--out') a.out = argv[++i];
    else if (k === '--max-time') a.maxTime = Number(argv[++i]);
    else if (k === '--serial') a.serial = true;
    else if (k === '--only') a.only = String(argv[++i] || '').split(',').filter(Boolean);
    else if (k === '--mr-salt') {
      const v = argv[++i];
      if (!/^\d+$/.test(String(v)) || Number(v) > 0xffffffff) usage('--mr-salt must be an integer 0..4294967295');
      a.mrSalt = Number(v);
    }
    else if (k === '--spawn-log') a.spawnLog = true;
    else if (k === '--path') {
      a.path = argv[++i];
      if (!PATHS.includes(a.path)) usage(`--path must be one of ${PATHS.join(', ')}`);
    }
    else usage('unknown argument ' + k);
  }
  if (!a.html) usage('--html is required');
  if (!Number.isFinite(a.maxTime) || a.maxTime <= 0) usage('--max-time must be a positive number');
  if (a.only) {
    const known = SCENARIOS.map(s => s.name);
    const bad = a.only.filter(n => !known.includes(n));
    if (bad.length) usage(`unknown scenario ${bad.join(',')} (known: ${known.join(', ')})`);
  }
  return a;
}

async function runScenario(browser, html, sc, opts) {
  const { maxTime, mrSalt, spawnLog } = opts;
  const wall0 = Date.now();
  // https so the page is a secure context (index.html calls crypto.randomUUID()).
  const PAGE_URL = `https://dodge.test/index.html?seed=${sc.seed}` + (sc.phase ? `&phase=${sc.phase}` : '');
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
    serviceWorkers: 'block',
  });
  const errors = [];
  try {
    await context.route('**/*', r => {
      const url = r.request().url();
      if (url === PAGE_URL) return r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
      // Same-origin files (arcade.js, CSS, images) come from --root; every other origin is aborted.
      if (url.startsWith(SITE_ORIGIN + '/')) {
        const rel = decodeURIComponent(new URL(url).pathname).replace(/^\/+/, '');
        const file = resolve(SITE_ROOT, rel);
        if ((file === SITE_ROOT || file.startsWith(SITE_ROOT + sep)) && existsSync(file) && statSync(file).isFile()) {
          return r.fulfill({ status: 200, contentType: MIME[extname(file).toLowerCase()] || 'application/octet-stream', body: readFileSync(file) });
        }
        return r.fulfill({ status: 404, body: '' });
      }
      return r.abort();
    });
    await context.routeWebSocket(/.*/, ws => ws.close());
    const scenario = { name: sc.name, path: sc.path };
    if (sc.phase) scenario.phase = sc.phase;
    if (sc.pick) scenario.pick = sc.pick;
    // baseSeed seeds the harness's Math.random streams; the game seed (?seed=) stays sc.seed.
    const cfg = { seed: sc.seed, baseSeed: (sc.seed ^ mrSalt) >>> 0, scenario, maxGameTime: maxTime };
    if (spawnLog) cfg.spawnLog = true;
    await context.addInitScript({ content: `window.__MECH_CFG = ${JSON.stringify(cfg)};` });
    await context.addInitScript({ path: HARNESS });

    const page = await context.newPage();
    page.on('dialog', d => d.dismiss().catch(() => {}));
    page.on('pageerror', e => errors.push('pageerror: ' + (e && e.message || String(e))));
    page.on('console', m => {
      if (m.type() !== 'error') return;
      const t = m.text();
      if (t.includes('Failed to load resource') || t.includes('net::ERR_')) return;
      errors.push('console.error: ' + t);
    });

    // Fake clock: install, then pause so time only moves on runFor().
    await page.clock.install({ time: CLOCK_START });
    await page.clock.pauseAt(CLOCK_START + 1000);
    await page.goto(PAGE_URL, { waitUntil: 'load' });
    try {
      await page.evaluate(() => window.__mech.begin());
    } catch (e) {
      const msg = String(e && e.message || e).split('\n')[0].replace(/^page\.evaluate: (Error: )?/, '');
      throw new Error(`${sc.name}: ${msg}${errors.length ? '\n  page errors: ' + errors.slice(0, 5).join('\n  ') : ''}`);
    }

    let st = await page.evaluate(() => window.__mech.status());
    let lastGameTime = st.gameTime;
    let lastChangeAt = st.fakeNow;
    const fake0 = st.fakeNow;
    while (!st.done) {
      await page.clock.runFor(1000);
      st = await page.evaluate(() => window.__mech.status());
      if (st.done) break;
      if (st.gameTime !== lastGameTime) {
        lastGameTime = st.gameTime;
        lastChangeAt = st.fakeNow;
      } else if (st.fakeNow - lastChangeAt >= 30000) {
        await page.evaluate(() => window.__mech.stop('stuck'));
        break;
      }
      if (st.fakeNow - fake0 >= 600000) {
        await page.evaluate(() => window.__mech.stop('fake-time-cap'));
        break;
      }
    }
    const res = await page.evaluate(() => window.__mech.result());
    const out = { seed: sc.seed, path: sc.path };
    if (sc.phase) out.phase = sc.phase;
    if (sc.pick) out.pick = sc.pick;
    out.snapshots = res.snapshots;
    out.end = { ...res.end, errors };
    out.diag = { ...res.diag, wallMs: Date.now() - wall0 };
    if (spawnLog) out.probe = res.probe || null;
    return out;
  } finally {
    await context.close().catch(() => {});
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let html;
  try {
    html = readFileSync(resolve(args.html), 'utf8');
  } catch (e) {
    usage(`cannot read --html ${args.html}: ${e.message}`);
  }
  SITE_ROOT = resolve(args.root || dirname(resolve(args.html)));
  const sha256 = createHash('sha256').update(html).digest('hex');
  const t0 = Date.now();
  const browser = await chromium.launch();
  const scenarios = {};
  let list = args.only ? SCENARIOS.filter(s => args.only.includes(s.name)) : SCENARIOS;
  if (args.path) list = list.map(s => ({ ...s, path: args.path }));
  const opts = { maxTime: args.maxTime, mrSalt: args.mrSalt, spawnLog: args.spawnLog };
  try {
    if (args.serial) {
      for (const sc of list) scenarios[sc.name] = await runScenario(browser, html, sc, opts);
    } else {
      const results = await Promise.all(list.map(sc => runScenario(browser, html, sc, opts)));
      list.forEach((sc, i) => { scenarios[sc.name] = results[i]; });
    }
  } finally {
    await browser.close().catch(() => {});
  }
  const totalWallMs = Date.now() - t0;
  const out = {
    meta: { html: args.html, sha256, playwright: PLAYWRIGHT_VERSION, generatedAt: new Date().toISOString(), totalWallMs,
      mrSalt: args.mrSalt },
    scenarios,
  };
  mkdirSync(dirname(resolve(args.out)), { recursive: true });
  writeFileSync(resolve(args.out), JSON.stringify(out, null, 1) + '\n');

  let contractBroken = false;
  for (const [name, s] of Object.entries(scenarios)) {
    const e = s.end;
    console.log(`${name.padEnd(18)} end=${String(e.reason).padEnd(10)} t=${String(e.deathTime).padEnd(8)} `
      + `snapshots=${String(s.snapshots.length).padEnd(4)} upgrades=${e.upgradesPicked.length} `
      + `evolutions=${e.evolutions} errors=${e.errors.length} wall=${(s.diag.wallMs / 1000).toFixed(1)}s`);
    if (e.reason === 'harness-error') {
      contractBroken = true;
      console.error(`  ${name}: ${e.message}`);
    }
  }
  console.log(`total wall ${(totalWallMs / 1000).toFixed(1)}s mr-salt=${args.mrSalt} -> ${args.out}`);
  if (contractBroken) process.exit(1);
}

main().catch(e => {
  console.error('replay failed: ' + (e && e.message || e));
  process.exit(1);
});
