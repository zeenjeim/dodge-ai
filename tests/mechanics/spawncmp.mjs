#!/usr/bin/env node
// Report-only diff of the spawn probe between two replays of the same seed with different mouse paths
// (replay.mjs --spawn-log, e.g. `npm run spawncheck`). Answers: is the shared spawn / power-up / dead-zone /
// boss sequence the same for every player, and which game.rng() caller makes it depend on the player?
// Usage: node spawncmp.mjs <a.json> <b.json>
// Exit 0 after printing (report only), 2 = usage / IO / parse error.
// Per sequence: `=n` identical incl. game time; `~n` same order over the first n entries but the timing differs
// (e.g. threatLevel, which is player-dependent by design, scales spawnRate); `x@t` the order differs from game time t.
import { readFileSync } from 'node:fs';

function fail(msg) {
  console.error('error: ' + msg);
  console.error('usage: node spawncmp.mjs <a.json> <b.json>');
  process.exit(2);
}

function load(path) {
  let json;
  try { json = JSON.parse(readFileSync(path, 'utf8')); } catch (e) { fail(`cannot read/parse ${path}: ${e.message}`); }
  if (!json || typeof json.scenarios !== 'object' || json.scenarios === null) fail(`${path} has no "scenarios" object`);
  return json;
}

const KINDS = [
  ['p', e => e[1] === 'p' && !e[3]],   // enemy projectiles (untagged)
  ['p+', e => e[1] === 'p' && !!e[3]], // tagged projectiles: f = friendly (ricochet), c = split child
  ['b', e => e[1] === 'b'],
  ['u', e => e[1] === 'u'],
  ['d', e => e[1] === 'd'],
];
const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);

// First index where two sequences differ (a missing entry counts as a difference), or -1.
function firstDiff(a, b) {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) if (!same(a[i], b[i])) return i;
  return -1;
}

// Order-only check over the common prefix (entries without their game time).
function orderDiff(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (!same(a[i].slice(1), b[i].slice(1))) return { i, n };
  return { i: -1, n };
}

function seqReport(label, a, b) {
  const i = firstDiff(a, b);
  if (i < 0) return { line: `  ${label}: identical (${a.length})`, short: `=${a.length}` };
  const ea = a[i] === undefined ? '(none)' : JSON.stringify(a[i]);
  const eb = b[i] === undefined ? '(none)' : JSON.stringify(b[i]);
  const t = (a[i] || b[i])[0];
  let line = `  ${label}: first diff at t=${t} (#${i} of ${Math.max(a.length, b.length)}): a=${ea} b=${eb}`;
  const o = orderDiff(a, b);
  if (o.i < 0) return { line: line + `; order identical over ${o.n} (timing only)`, short: `~${o.n}` };
  const to = Math.min(a[o.i][0], b[o.i][0]);
  line += `; order first differs at #${o.i}: a=${JSON.stringify(a[o.i])} b=${JSON.stringify(b[o.i])}`;
  return { line, short: `x@${to}` };
}

function main() {
  const [pa, pb] = process.argv.slice(2);
  if (!pa || !pb || process.argv.length > 4) fail('expected exactly two arguments');
  const A = load(pa);
  const B = load(pb);
  const summary = [];
  for (const name of Object.keys(A.scenarios)) {
    const a = A.scenarios[name];
    const b = B.scenarios[name];
    if (!b) { console.log(`SKIP ${name} (missing in b)`); continue; }
    if (!a.probe || !b.probe) { console.log(`SKIP ${name} (no probe; run replay.mjs --spawn-log)`); continue; }
    if (a.path === b.path) { console.log(`SKIP ${name} (same path)`); continue; }
    const window = Math.min(a.end.deathTime, b.end.deathTime);
    console.log(`== ${name} seed=${a.seed}${a.phase ? ' phase=' + a.phase : ''} a=${a.path} (t=${a.end.deathTime}) `
      + `b=${b.path} (t=${b.end.deathTime}) window=${window}`);
    const inWin = e => e[0] <= window;
    const parts = [];
    for (const [k, pred] of KINDS) {
      const r = seqReport(k, a.probe.spawns.filter(e => pred(e) && inWin(e)), b.probe.spawns.filter(e => pred(e) && inWin(e)));
      console.log(r.line);
      parts.push(`${k}=${r.short}`);
    }
    const ra = a.probe.rngCalls.filter(inWin);
    const rb = b.probe.rngCalls.filter(inWin);
    const ri = firstDiff(ra, rb);
    if (ri < 0) {
      console.log(`  this.rng consumption identical (${ra.length} calls)`);
      parts.push(`rng=${ra.length}`);
    } else {
      const ea = ra[ri] === undefined ? '(none)' : JSON.stringify(ra[ri]);
      const eb = rb[ri] === undefined ? '(none)' : JSON.stringify(rb[ri]);
      console.log(`  this.rng first diff at call #${ri}: a=${ea} b=${eb}`);
      // Caller order without game time: a differing caller names the player-dependent this.rng consumer.
      const o = orderDiff(ra, rb);
      if (o.i < 0) {
        console.log(`  this.rng caller order identical over ${o.n} calls (timing only)`);
        parts.push(`rng~${o.n}`);
      } else {
        console.log(`  this.rng caller order first differs at call #${o.i}: a=${JSON.stringify(ra[o.i])} b=${JSON.stringify(rb[o.i])}`);
        parts.push(`rng=x@${Math.min(ra[o.i][0], rb[o.i][0])}`);
      }
    }
    const oa = a.probe.offers || [];
    const ob = b.probe.offers || [];
    const offerParts = [];
    for (let i = 0; i < Math.max(oa.length, ob.length); i++) {
      const x = oa[i];
      const y = ob[i];
      if (!x || !y) { console.log(`  offer #${i + 1}: only in ${x ? 'a' : 'b'}`); continue; }
      const s = same(x.ids, y.ids) ? 'same' : 'diff';
      console.log(`  offer #${i + 1}: ${s} (a t=${x.t} maxed=${x.maxed} ${x.ids.join(',')} | b t=${y.t} maxed=${y.maxed} ${y.ids.join(',')})`);
      offerParts.push(s);
    }
    parts.push(`offer1=${offerParts[0] || 'n/a'}`);
    if (offerParts.length > 1) parts.push(`offers=${offerParts.join('/')}`);
    summary.push(`SPAWN ${name} ${a.path} vs ${b.path} window=${window} ${parts.join(' ')}`);
  }
  console.log('');
  for (const l of summary) console.log(l);
  process.exit(0);
}

main();
