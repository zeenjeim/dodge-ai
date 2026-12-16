#!/usr/bin/env node
// Diff two replay JSONs written by replay.mjs.
// Usage: node compare.mjs <baseline.json> <candidate.json>
// Exit 0 = mechanics identical, 1 = diverged, 2 = usage / IO / parse error.
// `meta` and every `diag` block are ignored (wall time, call counts); diag
// random-call counts are only printed as a hint when a scenario diverges.
import { readFileSync } from 'node:fs';

const MAX_FIELD_LINES = 20;
const MAX_HINT_LINES = 10;
const END_FIELDS = ['reason', 'deathTime', 'phase', 'upgradesPicked', 'evolutions', 'upgradesFinal', 'errors'];

function fail(msg) {
  console.error('error: ' + msg);
  console.error('usage: node compare.mjs <baseline.json> <candidate.json>');
  process.exit(2);
}

function load(path, label) {
  let text;
  try { text = readFileSync(path, 'utf8'); } catch (e) { fail(`cannot read ${label} ${path}: ${e.message}`); }
  let json;
  try { json = JSON.parse(text); } catch (e) { fail(`cannot parse ${label} ${path}: ${e.message}`); }
  if (!json || typeof json.scenarios !== 'object' || json.scenarios === null) fail(`${label} ${path} has no "scenarios" object`);
  return json;
}

function flatten(v, prefix, out) {
  if (v !== null && typeof v === 'object') {
    const keys = Object.keys(v);
    if (!keys.length) out[prefix] = Array.isArray(v) ? '[]' : '{}';
    for (const k of keys) flatten(v[k], prefix ? `${prefix}.${k}` : k, out);
  } else {
    out[prefix] = v;
  }
  return out;
}

const fmt = v => (v === undefined ? '(missing)' : JSON.stringify(v));

function diffFlat(a, b) {
  const fa = flatten(a, '', {});
  const fb = flatten(b, '', {});
  const diffs = [];
  const seen = new Set();
  for (const k of [...Object.keys(fa), ...Object.keys(fb)]) {
    if (seen.has(k)) continue;
    seen.add(k);
    if (fa[k] !== fb[k]) diffs.push([k, fa[k], fb[k]]);
  }
  return diffs;
}

function randomHints(base, cand) {
  // SoundEngine streams never feed gameplay and sound design is allowed to
  // change, so their counts are left out of the hint to keep it readable.
  const a = base?.diag?.randomCalls || {};
  const b = cand?.diag?.randomCalls || {};
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => !k.includes('SoundEngine')).sort();
  return keys.filter(k => (a[k] || 0) !== (b[k] || 0)).map(k => [k, a[k] || 0, b[k] || 0]);
}

function compareScenario(name, base, cand) {
  const lines = [];
  if (!cand) {
    lines.push(`DIVERGED ${name}: scenario missing in candidate`);
    return { diverged: true, lines };
  }
  const bs = Array.isArray(base.snapshots) ? base.snapshots : [];
  const cs = Array.isArray(cand.snapshots) ? cand.snapshots : [];
  let diverged = false;
  const n = Math.min(bs.length, cs.length);
  for (let i = 0; i < n; i++) {
    const diffs = diffFlat(bs[i], cs[i]);
    if (!diffs.length) continue;
    diverged = true;
    lines.push(`DIVERGED ${name} at t=${bs[i].t} (snapshot #${i})`);
    for (const [k, va, vb] of diffs.slice(0, MAX_FIELD_LINES)) lines.push(`  ${k}: baseline=${fmt(va)} candidate=${fmt(vb)}`);
    if (diffs.length > MAX_FIELD_LINES) lines.push(`  ... ${diffs.length - MAX_FIELD_LINES} more fields differ`);
    break;
  }
  if (!diverged && bs.length !== cs.length) {
    diverged = true;
    const longer = bs.length > cs.length ? bs : cs;
    const who = bs.length > cs.length ? 'baseline' : 'candidate';
    lines.push(`DIVERGED ${name} at t=${longer[n]?.t} (snapshot #${n}): baseline has ${bs.length} snapshots, candidate has ${cs.length} (first extra in ${who})`);
  }
  const endDiffs = [];
  for (const f of END_FIELDS) {
    const va = base.end?.[f];
    const vb = cand.end?.[f];
    if (JSON.stringify(va) !== JSON.stringify(vb)) endDiffs.push(`  end.${f}: baseline=${fmt(va)} candidate=${fmt(vb)}`);
  }
  if (endDiffs.length) {
    if (!diverged) lines.push(`DIVERGED ${name} at end of run`);
    diverged = true;
    lines.push(...endDiffs);
    if (cand.end?.message) lines.push(`  candidate message: ${cand.end.message}`);
  }
  if (diverged) {
    const hints = randomHints(base, cand);
    if (hints.length) {
      lines.push('  hint: random stream call counts (function: baseline -> candidate)');
      for (const [k, a, b] of hints.slice(0, MAX_HINT_LINES)) lines.push(`    ${k}: ${a} -> ${b}`);
    }
  } else {
    lines.push(`OK ${name} (${bs.length} snapshots, end=${base.end?.reason} @ ${base.end?.deathTime})`);
  }
  return { diverged, lines };
}

function main() {
  const [basePath, candPath] = process.argv.slice(2);
  if (!basePath || !candPath || process.argv.length > 4) fail('expected exactly two arguments');
  const base = load(basePath, 'baseline');
  const cand = load(candPath, 'candidate');
  const names = Object.keys(base.scenarios);
  if (!names.length) fail(`baseline ${basePath} has no scenarios`);
  let bad = 0;
  for (const name of names) {
    const r = compareScenario(name, base.scenarios[name], cand.scenarios[name]);
    for (const l of r.lines) console.log(l);
    if (r.diverged) bad++;
  }
  for (const name of Object.keys(cand.scenarios)) {
    if (!(name in base.scenarios)) console.log(`NOTE ${name}: in candidate only (not in baseline, not compared)`);
  }
  if (bad) {
    console.log(`RESULT: mechanics DIVERGED in ${bad} of ${names.length} scenarios`);
    process.exit(1);
  }
  console.log(`RESULT: mechanics identical (${names.length} scenarios)`);
  process.exit(0);
}

main();
