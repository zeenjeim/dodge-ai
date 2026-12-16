#!/usr/bin/env node
// Proves the replay test works. Builds variants of HEAD:index.html (the committed file the baseline is
// recorded from) in out/, replays each (same-origin files served from the repo root) and compares it to
// baseline/baseline.json:
//   det     unchanged copy                         -> expect exit 0 (determinism)
//   neg     PLAYER_LERP 0.12 -> 0.125              -> expect exit 1 (catches a mechanics change)
//   visual  colours + extra Math.random() in render/Particle -> expect exit 0
//   visual2 extra Math.random() in visual code of Game.update / collectPowerup -> expect exit 0
//   salt    unchanged copy replayed with --mr-salt 1 (other Math.random streams) -> expect exit 0
//   timing  upgrade dismiss delay 500 -> 800ms     -> report only (is overlay timing coupled?)
// Exit 0 only if every non-report variant meets its expectation. `node selftest.mjs det neg` runs a subset.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, 'out');
const BASELINE = resolve(HERE, 'baseline/baseline.json');
const ROOT = resolve(HERE, '../..');

// index.html is committed with CRLF line endings; anchors are written with \n
// and converted to the file's own line ending.
let EOL = '\n';

function replaceOnce(src, anchor, replacement) {
  anchor = anchor.replace(/\n/g, EOL);
  replacement = replacement.replace(/\n/g, EOL);
  const first = src.indexOf(anchor);
  if (first < 0) throw new Error(`anchor not found: ${JSON.stringify(anchor)}`);
  if (src.indexOf(anchor, first + 1) >= 0) throw new Error(`anchor ambiguous: ${JSON.stringify(anchor)}`);
  return src.slice(0, first) + replacement + src.slice(first + anchor.length);
}

function buildVariants(head) {
  const v = {};
  v.det = head;
  v.neg = replaceOnce(head, 'const PLAYER_LERP = 0.12;', 'const PLAYER_LERP = 0.125;');

  let vis = head;
  // (1) Particle.draw: an extra Math.random() before the FX call.
  vis = replaceOnce(vis,
    '  draw(ctx) { FX.particle(ctx, this); }',
    '  draw(ctx) { Math.random(); FX.particle(ctx, this); }');
  // (4) Particle constructor: extra Math.random() at the end.
  vis = replaceOnce(vis,
    '    this.life = life; this.maxLife = life; this.color = color; this.radius = radius;\n  }\n',
    '    this.life = life; this.maxLife = life; this.color = color; this.radius = radius;\n    this._hue = Math.random() * 360;\n  }\n');
  // (2) One colour in the <style> block.
  vis = replaceOnce(vis, '#pu-slowmo { --tint:#63c6ff }', '#pu-slowmo { --tint:#ff00ff }');
  // (3) Game.render: three extra Math.random() calls per frame.
  vis = replaceOnce(vis, '\n  render() {\n', '\n  render() {\n    Math.random(); Math.random(); Math.random();\n');
  v.visual = vis;

  // Extra Math.random() in visual code inside gameplay methods (screen shake and ghost trail particles in
  // Game.update, pickup burst in Game.collectPowerup): gameplay must not read Math.random, so no divergence.
  let vis2 = head;
  vis2 = replaceOnce(vis2, 'this.screenShake.x = (Math.random() - 0.5)',
    'Math.random(); Math.random(); this.screenShake.x = (Math.random() - 0.5)');
  vis2 = replaceOnce(vis2, 'this.particles.push(new Particle(gx, gy, (Math.random() - 0.5) * 10',
    'Math.random(); this.particles.push(new Particle(gx, gy, (Math.random() - 0.5) * 10');
  vis2 = replaceOnce(vis2,
    '      const angle = Math.random() * Math.PI * 2;\n      this.particles.push(new Particle(\n        pu.x, pu.y,',
    '      Math.random(); const angle = Math.random() * Math.PI * 2;\n      this.particles.push(new Particle(\n        pu.x, pu.y,');
  v.visual2 = vis2;

  // Unchanged file, harness Math.random streams reseeded (EXTRA_ARGS): proves gameplay reads no Math.random.
  v.salt = head;

  v.timing = replaceOnce(head,
    'setTimeout(() => this.dismissUpgradeOverlay(), 500);',
    'setTimeout(() => this.dismissUpgradeOverlay(), 800);');
  return v;
}

const EXPECT = { det: 0, neg: 1, visual: 0, visual2: 0, salt: 0, timing: null };
const EXTRA_ARGS = { salt: ['--mr-salt', '1'] };

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: HERE, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status === null ? -1 : r.status, out: (r.stdout || '') + (r.stderr || '') };
}

function main() {
  mkdirSync(OUT, { recursive: true });
  const head = execFileSync('git', ['show', 'HEAD:index.html'], { cwd: HERE, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  writeFileSync(resolve(OUT, 'head.html'), head);
  EOL = head.includes('\r\n') ? '\r\n' : '\n';
  const variants = buildVariants(head);
  const only = process.argv.slice(2);
  const unknown = only.filter(n => !(n in variants));
  if (unknown.length) throw new Error(`unknown variant ${unknown.join(',')} (known: ${Object.keys(variants).join(', ')})`);
  const rows = [];
  for (const [name, html] of Object.entries(variants)) {
    if (only.length && !only.includes(name)) continue;
    const htmlPath = resolve(OUT, `${name}.html`);
    const jsonPath = resolve(OUT, `${name}.json`);
    writeFileSync(htmlPath, html);
    const t0 = Date.now();
    const rep = run(process.execPath, ['replay.mjs', '--html', htmlPath, '--root', ROOT, '--out', jsonPath,
      ...(EXTRA_ARGS[name] || [])]);
    const wall = (Date.now() - t0) / 1000;
    console.log(`\n=== ${name}: replay exit ${rep.code} (${wall.toFixed(1)}s)`);
    console.log(rep.out.trim().split('\n').slice(0, 8).join('\n'));
    let code = rep.code === 0 ? null : -1;
    let cmpOut = '';
    if (rep.code === 0) {
      const cmp = run(process.execPath, ['compare.mjs', BASELINE, jsonPath]);
      code = cmp.code;
      cmpOut = cmp.out;
      console.log(`--- compare exit ${cmp.code}`);
      console.log(cmp.out.trim().split('\n').slice(0, 15).join('\n'));
    }
    const exp = EXPECT[name];
    let pass;
    if (exp === null) pass = 'REPORT';
    else {
      pass = code === exp;
      if (name === 'neg' && pass) pass = cmpOut.includes('DIVERGED') && /\n {2}player\./.test(cmpOut);
      pass = pass ? 'PASS' : 'FAIL';
    }
    rows.push({ name, exp: exp === null ? 'report' : String(exp), code, pass, wall });
  }
  console.log('\nvariant | expected | exit | result | wall s');
  console.log('--------|----------|------|--------|-------');
  for (const r of rows) {
    console.log(`${r.name.padEnd(7)} | ${r.exp.padEnd(8)} | ${String(r.code).padEnd(4)} | ${r.pass.padEnd(6)} | ${r.wall.toFixed(1)}`);
  }
  const failed = rows.filter(r => r.pass === 'FAIL');
  if (failed.length) {
    console.log(`\nSELFTEST FAILED: ${failed.map(r => r.name).join(', ')}`);
    process.exit(1);
  }
  console.log('\nSELFTEST OK');
}

try {
  main();
} catch (e) {
  console.error('selftest error: ' + (e && e.message || e));
  process.exit(2);
}
