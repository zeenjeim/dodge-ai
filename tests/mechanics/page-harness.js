// Dodge AI mechanics harness: injected into the page with context.addInitScript
// AFTER a first init script that sets window.__MECH_CFG = { seed, baseSeed,
// scenario: { name, path, phase?, pick? }, maxGameTime, spawnLog? }.
// baseSeed seeds the harness's Math.random streams; seed is the game seed
// (?seed=). They differ only under replay.mjs --mr-salt.
//
// It runs before index.html's own scripts and:
//   1. replaces Math.random with per-caller seeded streams (keyed by the name of
//      the calling function, so visual-only Math.random() calls cannot shift
//      the streams used by gameplay code),
//   2. drives the game frame by frame on Playwright's fake clock (rAF shim),
//   3. steers the player with synthetic mousemove events along a path that is a
//      function of game.gameTime only, picks an upgrade card (policy 'first' or
//      'evo'), dismisses evolution overlays and performs the return-to-dot move,
//   4. records a rounded mechanics snapshot every 1s of gameTime, counted from
//      the gameTime at start (t0 > 0 with ?phase=N),
//   5. optionally (cfg.spawnLog) logs every new projectile/boss/power-up/dead
//      zone, every game.rng() caller and every upgrade offer (result().probe).
//
// This file must never call Math.random itself.
(function () {
  'use strict';

  const cfg = window.__MECH_CFG || {};
  const baseSeed = (cfg.baseSeed >>> 0);
  const maxGameTime = cfg.maxGameTime || 120;
  const PAGE_ORIGIN = location.origin;

  // ---------------------------------------------------------------------------
  // Hashing + PRNG (own copies; never depend on page code)
  // ---------------------------------------------------------------------------
  function fnv1a(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }
  function hex(str) { return fnv1a(str).toString(16).padStart(8, '0'); }
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------------------------------------------------------------------------
  // 1. Per-caller seeded Math.random
  // ---------------------------------------------------------------------------
  const diag = { frames: 0, randomCalls: {}, epochs: 0, harnessErrors: [] };
  let streams = new Map();
  let epoch = 0;
  const holder = {};

  function resetStreams() {
    streams = new Map();
    epoch++;
    diag.epochs = epoch;
  }

  // Parse one V8 stack line ("    at Name (loc)" or "    at loc").
  function parseFrame(line) {
    let s = line.trim();
    if (!s.startsWith('at ')) return null;
    s = s.slice(3);
    let name = '';
    let loc = s;
    const m = /^(.*?) \((.*)\)$/.exec(s);
    if (m) { name = m[1]; loc = m[2]; }
    if (name.startsWith('async ')) name = name.slice(6);
    name = name.replace(/ \[as [^\]]*\]$/, '');
    if (name === 'eval' || name.endsWith('<anonymous>')) name = '';
    const native = loc === '<anonymous>' || loc === 'native' || loc.startsWith('native ');
    const page = loc.startsWith(PAGE_ORIGIN);
    const lm = /:(\d+):\d+$/.exec(loc);
    return { name, native, page, line: lm ? lm[1] : '?' };
  }

  // Name of the function that called `cut` (default: Math.random). withLine
  // appends the caller's source line (spawn probe only; never used for stream keys).
  function callerKey(cut, withLine) {
    const prevLimit = Error.stackTraceLimit;
    Error.stackTraceLimit = 8;
    Error.captureStackTrace(holder, cut || seededRandom);
    const stack = String(holder.stack || '');
    Error.stackTraceLimit = prevLimit;
    const lines = stack.split('\n');
    let first = true;
    let line0 = '?';
    for (const line of lines) {
      const f = parseFrame(line);
      if (!f) continue;
      if (first) {
        first = false;
        line0 = f.line;
        if (f.name && !f.native) return withLine ? f.name + ':' + line0 : f.name;
        continue; // unnamed first frame: look for the nearest named page frame
      }
      if (f.native || !f.name || !f.page) continue;
      return withLine ? 'anon@' + f.name + ':' + line0 : 'anon@' + f.name;
    }
    return withLine ? 'anon:' + line0 : 'anon';
  }

  function seededRandom() {
    const key = callerKey();
    let s = streams.get(key);
    if (!s) {
      s = mulberry32((fnv1a(key) ^ baseSeed ^ Math.imul(epoch, 0x9E3779B1)) >>> 0);
      streams.set(key, s);
    }
    diag.randomCalls[key] = (diag.randomCalls[key] || 0) + 1;
    return s();
  }
  Object.defineProperty(Math, 'random', { value: seededRandom, writable: true, configurable: true });

  // ---------------------------------------------------------------------------
  // Snapshot helpers
  // ---------------------------------------------------------------------------
  function r3(v) {
    if (typeof v !== 'number') return v === undefined ? null : v;
    if (!Number.isFinite(v)) return String(v);
    const r = Math.round(v * 1000) / 1000;
    return r === 0 ? 0 : r; // normalise -0
  }
  function roundDeep(v) {
    if (Array.isArray(v)) return v.map(roundDeep);
    if (v && typeof v === 'object') {
      const o = {};
      for (const k of Object.keys(v).sort()) o[k] = roundDeep(v[k]);
      return o;
    }
    return r3(v);
  }
  function listHash(arr, pick) {
    if (!Array.isArray(arr)) return { n: null, h: null };
    const rows = arr.map(pick);
    return { n: arr.length, h: hex(JSON.stringify(rows)) };
  }
  // Allowlisted mechanics fields only (no colour, trail or other visual state).
  const pickProjectile = p => [r3(p?.x), r3(p?.y), r3(p?.vx), r3(p?.vy), r3(p?.radius), p?.type ?? null,
    r3(p?.age), p?.homing ?? null, r3(p?.bounces), p?.hasSplit ?? null];
  const pickBoss = b => [r3(b?.x), r3(b?.y), r3(b?.level), b?.bossType?.name ?? null, r3(b?.radius), r3(b?.hp), r3(b?.age)];
  const pickPowerup = p => [r3(p?.x), r3(p?.y), p?.type ?? null, r3(p?.age)];
  const pickDeadZone = d => [r3(d?.x), r3(d?.y), r3(d?.radius), r3(d?.life), r3(d?.maxLife), r3(d?.warn)];

  function effectsHash(effects) {
    if (!effects || typeof effects !== 'object') return null;
    const flat = {};
    for (const k of Object.keys(effects).sort()) {
      const e = effects[k];
      if (!e || typeof e !== 'object') { flat[k] = r3(e); continue; }
      const o = {};
      for (const f of Object.keys(e).sort()) {
        const v = e[f];
        if (typeof v === 'number' || typeof v === 'boolean') o[f] = r3(v);
      }
      flat[k] = o;
    }
    return hex(JSON.stringify(flat));
  }

  function snapshot() {
    const g = game;
    let confidence = null;
    try { confidence = g.brain?.getConfidence?.() ?? null; } catch (e) { confidence = 'error'; }
    const rs = g.brain?.reactionSamples;
    return {
      t: r3(g.gameTime),
      phase: r3(g.phase),
      threatLevel: r3(g.threatLevel),
      bossLevel: r3(g.bossLevel),
      streak: { heat: r3(g.streak?.heat), tier: r3(g.streak?.tier) },
      player: { x: r3(g.player?.x), y: r3(g.player?.y), vx: r3(g.player?.vx), vy: r3(g.player?.vy) },
      target: { x: r3(g.targetX), y: r3(g.targetY) },
      projectiles: listHash(g.projectiles, pickProjectile),
      bosses: listHash(g.bosses, pickBoss),
      powerups: listHash(g.powerups, pickPowerup),
      deadZones: listHash(g.deadZones, pickDeadZone),
      brain: {
        totalSamples: r3(g.brain?.totalSamples),
        directionBias: roundDeep(g.brain?.directionBias ?? null),
        zoneVisits: roundDeep(g.brain?.zoneVisits ?? null),
        reactionSamples: Array.isArray(rs) ? { n: rs.length, h: hex(JSON.stringify(rs.map(r3))) } : { n: null, h: null },
        confidence: r3(confidence),
      },
      upgrades: roundDeep(g.upgrades ?? null),
      effects: effectsHash(g.effects),
      running: g.running ?? null,
    };
  }

  // ---------------------------------------------------------------------------
  // 3. Input driver
  // ---------------------------------------------------------------------------
  const WAYPOINTS = [[0.2, 0.2], [0.8, 0.75], [0.25, 0.8], [0.75, 0.2], [0.5, 0.5], [0.15, 0.5]];
  function pathPoint(kind, t, w, h) {
    switch (kind) {
      case 'lissajous': // frequencies tuned down from 1.1/1.7 so seed 1337 survives past the first upgrade
        return [w / 2 + 0.38 * w * Math.sin(0.8 * t), h / 2 + 0.36 * h * Math.sin(1.3 * t + 0.6)];
      case 'circle': {
        const r = 0.28 * Math.min(w, h);
        return [w / 2 + r * Math.cos(0.9 * t), h / 2 + r * Math.sin(0.9 * t)];
      }
      case 'idle-dash': {
        if (t < 4) return [w / 2, h / 2];
        const k = ((Math.floor((t - 4) / 1.25) % WAYPOINTS.length) + WAYPOINTS.length) % WAYPOINTS.length;
        return [WAYPOINTS[k][0] * w, WAYPOINTS[k][1] * h];
      }
      default:
        throw new Error('test contract broken: unknown path ' + kind);
    }
  }

  function moveTo(x, y) {
    game.canvas.dispatchEvent(new MouseEvent('mousemove', {
      clientX: Math.round(x), clientY: Math.round(y), bubbles: true,
    }));
  }

  const state = {
    started: false,
    done: null,
    t0: 0,
    nextSnap: 1.0,
    snapshots: [],
    upgradesPicked: [],
    evolutions: 0,
    lastPicked: null,
    evoClicked: false,
  };

  function evoShown() {
    const el = document.getElementById('evolution-merge');
    return !!(el && el.classList.contains('show'));
  }

  // Card pick policy. 'first' (default): card 0. 'evo': steer toward an
  // evolution (EVOLUTION_DEFS is a top-level const of the page, not on window):
  // (1) an unowned card that completes a recipe whose other ingredients are owned,
  // (2) an unowned card that is an ingredient of any recipe, (3) card 0.
  function pickIndex(cards) {
    if ((cfg.scenario.pick || 'first') !== 'evo') return 0;
    const owned = id => !!(game.upgrades && game.upgrades[id]);
    const defs = EVOLUTION_DEFS; // eslint-disable-line no-undef
    let idx = cards.findIndex(c => !owned(c.id) && defs.some(d => d.ingredients.includes(c.id)
      && d.ingredients.every(x => x === c.id || owned(x))));
    if (idx < 0) idx = cards.findIndex(c => !owned(c.id) && defs.some(d => d.ingredients.includes(c.id)));
    return idx < 0 ? 0 : idx;
  }

  // ---------------------------------------------------------------------------
  // 5. Opt-in probe (cfg.spawnLog): spawn log, game.rng() caller log, offers log
  // ---------------------------------------------------------------------------
  const PROBE_CAP = 20000;
  const probe = cfg.spawnLog ? { spawns: [], rngCalls: [], offers: [] } : null;
  const probeSeen = typeof WeakSet === 'function' ? new WeakSet() : null;
  function probePush(arr, v) { if (arr.length < PROBE_CAP) arr.push(v); }
  function probeScan() {
    const t = r3(game.gameTime);
    const scan = (arr, kind, typeOf, tagOf) => {
      if (!Array.isArray(arr)) return;
      for (const o of arr) {
        if (!o || typeof o !== 'object' || probeSeen.has(o)) continue;
        probeSeen.add(o);
        probePush(probe.spawns, [t, kind, typeOf(o), tagOf(o)]);
      }
    };
    scan(game.projectiles, 'p', p => p.type ?? null, p => (p._friendly ? 'f' : '') + (p.splitChildren ? 'c' : ''));
    scan(game.bosses, 'b', b => b.bossType?.name ?? null, () => '');
    scan(game.powerups, 'u', u => u.type ?? null, () => '');
    scan(game.deadZones, 'd', () => 'dz', () => '');
  }
  function probeWrapRng() {
    const orig = game.rng;
    contract(typeof orig === 'function', 'game.rng is not a function after start()');
    game.rng = function rngProbe() {
      probePush(probe.rngCalls, [r3(game.gameTime), callerKey(rngProbe, true)]);
      return orig();
    };
  }

  function preFrame() {
    if (state.done || !game.running) return;
    const shown = evoShown();
    if (!shown) state.evoClicked = false;
    if (shown) {
      // Evolution overlay: press GOT IT once per show, then wait for it to close.
      if (!state.evoClicked) {
        state.evoClicked = true;
        state.evolutions++;
        const btn = document.querySelector('#evolution-merge .evo-ok-btn');
        if (!btn) throw new Error('test contract broken: #evolution-merge .evo-ok-btn missing');
        btn.click();
      }
      return;
    }
    const cards = game._currentCards;
    if (game.upgradeFrozen && game.upgradeFreezePhase === 'frozen' && Array.isArray(cards) && cards.length
        && cards !== state.lastPicked && !game._upgradeSelecting) {
      state.lastPicked = cards;
      if (probe) {
        const maxed = Object.values(game.upgrades || {}).some(v => typeof v === 'number' && v >= 3);
        probePush(probe.offers, { i: probe.offers.length, t: r3(game.gameTime), ids: cards.map(c => c.id), maxed });
      }
      const idx = pickIndex(cards);
      const id = cards[idx].id;
      state.upgradesPicked.push(id);
      const els = document.querySelectorAll('#upgrade-cards .upgrade-card');
      const el = els[idx] || els[0] || document.createElement('div');
      game.selectUpgrade(id, el);
      return;
    }
    if (game.returnToDot && game.returnDotPos) {
      // Resume: fresh random streams so the number of Math.random() calls made
      // during frozen frames (presentation timing) cannot shift later gameplay.
      resetStreams();
      moveTo(game.returnDotPos.x, game.returnDotPos.y);
      return;
    }
    const [x, y] = pathPoint(cfg.scenario.path, game.gameTime, game.w, game.h);
    moveTo(x, y);
  }

  function finish(reason) {
    state.snapshots.push(snapshot());
    state.done = { reason };
  }

  function postFrame() {
    if (state.done) return;
    diag.frames++;
    if (probe) probeScan();
    while (game.gameTime >= state.nextSnap) {
      state.snapshots.push(snapshot());
      state.nextSnap += 1.0;
    }
    if (!game.running) {
      finish(game._loopErrors > 10 ? 'loop-error' : 'death');
      return;
    }
    if (game.gameTime - state.t0 >= maxGameTime) {
      finish('timecap');
      game.running = false;
    }
  }

  // ---------------------------------------------------------------------------
  // 2. begin(): contract checks, rAF shim, loop wrapper, start
  // ---------------------------------------------------------------------------
  function contract(cond, what) {
    if (!cond) throw new Error('test contract broken: ' + what);
  }

  function begin() {
    contract(!state.started, 'begin() called twice');
    contract(typeof game === 'object' && game !== null, 'global `game` missing');
    contract(typeof mulberry32 === 'function', 'global `mulberry32` missing');
    contract(typeof _pendingRun === 'object' && _pendingRun !== null, 'global `_pendingRun` missing');
    contract(_pendingRun.seed === cfg.seed, `_pendingRun.seed is ${_pendingRun.seed}, expected ${cfg.seed} from ?seed=`);
    contract(game.canvas instanceof HTMLCanvasElement, 'game.canvas is not a canvas');
    contract(typeof game.start === 'function', 'game.start() missing');
    contract(typeof game.selectUpgrade === 'function', 'game.selectUpgrade() missing');
    const protoLoop = Object.getPrototypeOf(game).loop;
    contract(typeof protoLoop === 'function', 'Game.prototype.loop missing');
    if (cfg.scenario.pick === 'evo') {
      contract(typeof EVOLUTION_DEFS !== 'undefined' && Array.isArray(EVOLUTION_DEFS) // eslint-disable-line no-undef
        && EVOLUTION_DEFS.every(d => d && typeof d.id === 'string' && Array.isArray(d.ingredients)), // eslint-disable-line no-undef
        'top-level const EVOLUTION_DEFS [{id, ingredients}] missing (needed by pick=evo)');
    }
    if (probe) contract(probeSeen !== null, 'WeakSet missing');

    // Every frame is exactly 16ms of fake time (62.5 fps; the fps governor stays idle).
    window.requestAnimationFrame = cb => window.setTimeout(() => cb(performance.now()), 16);
    window.cancelAnimationFrame = id => window.clearTimeout(id);

    game.loop = function (t) {
      try { preFrame(); } catch (e) { harnessError(e); }
      protoLoop.call(this, t);
      try { postFrame(); } catch (e) { harnessError(e); }
    };

    state.started = true;
    resetStreams();
    game.start();
    state.t0 = game.gameTime;
    state.nextSnap = Math.floor(state.t0) + 1;
    contract(game.runSeed === cfg.seed, `game.runSeed is ${game.runSeed}, expected ${cfg.seed}`);
    contract(game.running === true, 'game.running is not true after start()');
    if (cfg.scenario.phase) {
      contract(game.phase === cfg.scenario.phase - 1,
        `?phase= debug param ignored: game.phase is ${game.phase}, expected ${cfg.scenario.phase - 1}`);
    }
    if (probe) probeWrapRng();
    return { seed: game.runSeed, w: game.w, h: game.h, t0: state.t0 };
  }

  function harnessError(e) {
    const msg = String(e && e.message || e);
    if (diag.harnessErrors.length < 20) diag.harnessErrors.push(msg);
    if (!state.done) {
      state.snapshots.push(snapshot());
      state.done = { reason: 'harness-error', message: msg };
      game.running = false;
    }
  }

  function status() {
    return { done: state.done, gameTime: (typeof game === 'object' && game) ? game.gameTime : null, fakeNow: performance.now() };
  }

  function result() {
    const g = game;
    const out = {
      snapshots: state.snapshots,
      end: {
        reason: state.done ? state.done.reason : null,
        message: state.done && state.done.message || undefined,
        deathTime: r3(g.gameTime),
        phase: r3(g.phase),
        upgradesPicked: state.upgradesPicked.slice(),
        evolutions: state.evolutions,
        upgradesFinal: roundDeep(g.upgrades ?? null),
      },
      diag: {
        frames: diag.frames,
        epochs: diag.epochs,
        harnessErrors: diag.harnessErrors.slice(),
        randomCalls: roundDeep(diag.randomCalls),
      },
    };
    if (probe) out.probe = { spawns: probe.spawns, rngCalls: probe.rngCalls, offers: probe.offers };
    return out;
  }

  // Force-stop (used by replay.mjs for the stuck guard / hard cap).
  function stop(reason) {
    if (!state.done) {
      finish(reason);
      if (typeof game === 'object' && game) game.running = false;
    }
  }

  window.__mech = { begin, status, result, stop };
})();
