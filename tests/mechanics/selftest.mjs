#!/usr/bin/env node
// Proves the replay test works. Builds variants of master:index.html in out/,
// replays each and compares it to baseline/baseline.json:
//   det     unchanged copy                         -> expect exit 0 (determinism)
//   neg     PLAYER_LERP 0.12 -> 0.125              -> expect exit 1 (catches a mechanics change)
//   visual  colours + extra Math.random() in render/Particle -> expect exit 0
//   timing  upgrade dismiss delay 500 -> 800ms     -> report only (is overlay timing coupled?)
// Exit 0 only if det, neg and visual meet expectations.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, 'out');
const BASELINE = resolve(HERE, 'baseline/baseline.json');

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

function buildVariants(master) {
  const v = {};
  v.det = master;
  v.neg = replaceOnce(master, 'const PLAYER_LERP = 0.12;', 'const PLAYER_LERP = 0.125;');

  let vis = master;
  // (1)+(4a) Particle.draw: different fill colour and an extra Math.random() at the start.
  vis = replaceOnce(vis,
    '  draw(ctx) {\n    ctx.globalAlpha = Math.max(0, this.life / this.maxLife) * 0.8;\n'
      + '    ctx.fillStyle = this.color;\n    ctx.beginPath();\n    ctx.arc(this.x, this.y, Math.max(0, this.radius * (this.life',
    '  draw(ctx) {\n    Math.random();\n    ctx.globalAlpha = Math.max(0, this.life / this.maxLife) * 0.8;\n'
      + "    ctx.fillStyle = '#ff00ff';\n    ctx.beginPath();\n    ctx.arc(this.x, this.y, Math.max(0, this.radius * (this.life");
  // (4b) Particle constructor: extra Math.random() at the end.
  vis = replaceOnce(vis,
    '    this.life = life; this.maxLife = life; this.color = color; this.radius = radius;\n  }\n',
    '    this.life = life; this.maxLife = life; this.color = color; this.radius = radius;\n    this._hue = Math.random() * 360;\n  }\n');
  // (2) One colour in the <style> block.
  vis = replaceOnce(vis,
    '#pu-slowmo { background: rgba(59,130,246,0.2); color: #3b82f6;',
    '#pu-slowmo { background: rgba(59,130,246,0.2); color: #ff00ff;');
  // (3) Game.render: three extra Math.random() calls per frame.
  vis = replaceOnce(vis, '\n  render() {\n', '\n  render() {\n    Math.random(); Math.random(); Math.random();\n');
  v.visual = vis;

  v.timing = replaceOnce(master,
    'setTimeout(() => this.dismissUpgradeOverlay(), 500);',
    'setTimeout(() => this.dismissUpgradeOverlay(), 800);');
  return v;
}

const EXPECT = { det: 0, neg: 1, visual: 0, timing: null };

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: HERE, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status === null ? -1 : r.status, out: (r.stdout || '') + (r.stderr || '') };
}

function main() {
  mkdirSync(OUT, { recursive: true });
  const master = execFileSync('git', ['show', 'master:index.html'], { cwd: HERE, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  writeFileSync(resolve(OUT, 'master.html'), master);
  EOL = master.includes('\r\n') ? '\r\n' : '\n';
  const variants = buildVariants(master);
  const only = process.argv.slice(2);
  const rows = [];
  for (const [name, html] of Object.entries(variants)) {
    if (only.length && !only.includes(name)) continue;
    const htmlPath = resolve(OUT, `${name}.html`);
    const jsonPath = resolve(OUT, `${name}.json`);
    writeFileSync(htmlPath, html);
    const t0 = Date.now();
    const rep = run(process.execPath, ['replay.mjs', '--html', htmlPath, '--out', jsonPath]);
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
