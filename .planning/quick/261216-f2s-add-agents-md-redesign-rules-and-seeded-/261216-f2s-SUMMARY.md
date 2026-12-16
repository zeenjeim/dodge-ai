---
phase: quick-261216-f2s
plan: 01
subsystem: testing
tags: [playwright, replay-test, determinism, agents-md, codex]
requires: []
provides:
  - "tests/mechanics: seeded headless replay test (npm test) with committed master baseline"
  - "AGENTS.md: Codex redesign rules + exact test contract"
affects: [index.html redesign by Codex]
tech-stack:
  added: ["playwright 1.60.0 (devDependency in tests/mechanics only)"]
  patterns: ["per-caller seeded Math.random keyed by stack frame name", "Playwright fake clock + 16ms rAF shim", "snapshot diff with first-divergence report"]
key-files:
  created:
    - tests/mechanics/package.json
    - tests/mechanics/package-lock.json
    - tests/mechanics/.gitignore
    - tests/mechanics/page-harness.js
    - tests/mechanics/replay.mjs
    - tests/mechanics/compare.mjs
    - tests/mechanics/selftest.mjs
    - tests/mechanics/baseline/baseline.json
    - tests/mechanics/README.md
    - AGENTS.md
  modified: []
decisions:
  - "Page served as https://dodge.test (secure context) because index.html calls crypto.randomUUID()"
  - "Lissajous path slowed to 0.8/1.3 rad/s so seed 1337 survives past the first upgrade"
  - "Timing probe exited 1, so AGENTS.md protects the overlay setTimeout delays"
metrics:
  duration: "~16 min"
  completed: 2026-12-16
  tasks: 3
  files: 10
---

# Quick 261216-f2s Plan 01: AGENTS.md redesign rules and seeded mechanics replay test Summary

Playwright 1.60.0 replay of index.html on a fake clock with per-caller seeded Math.random, 4 scenarios
diffed against a baseline recorded from master:index.html; `cd tests/mechanics && npm test` exits 0/1/2 in ~35-38s.
AGENTS.md gives Codex scope, protected mechanics, randomness rules and the exact harness contract.

## Commits

| Task | Commit | Message |
|---|---|---|
| 1 | fc47ddd | test: add seeded-replay mechanics harness |
| 2 | 559c8b9 | test: add mechanics compare, selftest and master baseline |
| 3 | be0936a | docs: add AGENTS.md redesign rules for Codex |

`git diff --name-only master..HEAD` = the 10 files in files_modified. index.html: last change is still ccec7f8.

## Proofs

**(a) Determinism**: selftest `det` exit 0 (all 4 scenarios identical to the baseline). `npm test` in this
worktree (index.html == master) exit 0, run twice (38.3s, 34.6s). SoundEngine random-call counts were also
identical between baseline and det runs.

**(b) Negative control** (`PLAYER_LERP 0.12 -> 0.125`): exit 1.
```
DIVERGED s1-lissajous at t=1.008 (snapshot #0)
  player.x: baseline=951.756 candidate=953.444
  player.y: baseline=612.173 candidate=612.159
  player.vx: baseline=4.806 candidate=4.794
```
All 4 scenarios diverge at snapshot #0.

**(c) Visual-only control** (Particle fill `#ff00ff`, `#pu-slowmo` CSS colour, 3x `Math.random()` at the top of
Game.render, `Math.random()` at the start of Particle.draw and at the end of the Particle constructor): exit 0.
Not vacuous: in s1-circle the variant made 14,736 extra `Game.render`, 38,976 `Particle.draw` and 1,687
`new Particle` random calls, and every snapshot still matched.

**(d) Runtime** (WSL2, 4 scenarios in parallel, one chromium): `npm test` 38.3s / 34.6s. Selftest variants:
det 33.8s, neg 36.8s, visual 45.6s, timing 41.3s; full selftest 158.4s, exit 0.
Scenario ends (baseline): s1-lissajous death @ 16.672s (1 upgrade), s1-circle death @ 76.48s (4 upgrades:
fortress, omegaBeam, dejaVu, echo), s2-idle-dash death @ 11.504s (0), s2-lissajous death @ 21.312s (1).
No stuck, loop-error or page errors. No scenario was dropped.

**(e) Overlay timing probe** (`dismissUpgradeOverlay` delay 500 -> 800ms): exit 1. 3 of 4 scenarios diverge at
t=16 (snapshot #15), e.g. `player.x: baseline=702.313 candidate=702.328`; s2-idle-dash (dies before 15s) matches.
No random-stream hint lines, so the cause is the player easing toward the cursor during 300ms of extra frozen
frames, not RNG. AGENTS.md therefore says: do not change the setTimeout delays in selectUpgrade,
dismissUpgradeOverlay, checkEvolutions or showEvolutionMerge; restyle overlays but keep GOT IT and return-to-dot.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Page served over https instead of http**
- Found during: Task 1 (first replay)
- Issue: at `http://dodge.test` the page is not a secure context, `crypto.randomUUID` is undefined, `new Game()`
  throws and `game` never exists.
- Fix: `PAGE_URL = https://dodge.test/index.html?seed=N` (route.fulfill works for https; `isSecureContext` true).
  replay.mjs now also prints page errors when `begin()` fails.
- Commit: fc47ddd

**2. [Rule 1 - Bug] Lissajous path retuned**
- Found during: Task 1 verify. With 1.1/1.7 rad/s, s1-lissajous died at 3.8s (4 snapshots, below the required 5).
- Fix: `x = w/2 + 0.38w sin(0.8t)`, `y = h/2 + 0.36h sin(1.3t + 0.6)`; both lissajous scenarios now pass 15s
  and pick an upgrade. Tested 4 variants; this one gave the longest survival.
- Commit: fc47ddd

**3. [Rule 3 - Blocking] CRLF-aware selftest anchors**
- Found during: Task 2. index.html is committed with CRLF line endings; the `\n` anchors did not match.
- Fix: selftest.mjs detects the file's EOL and converts anchors/replacements. Every anchor still must match once.
- Commit: 559c8b9

**4. [Rule 2 - Correctness] Return-to-dot only while the evolution overlay is closed**
- The driver does not call `resetStreams()` or move while `#evolution-merge.show` is open after GOT IT was
  clicked (the game ignores that move anyway). Otherwise the epoch count would depend on the evolution close
  animation length.

### Additions (not in plan, kept small)
- `replay.mjs --only name,name` for running a subset of scenarios (used for tuning).
- `selftest.mjs [variant ...]` runs a subset of variants.
- compare.mjs leaves `SoundEngine*` keys out of the random-call hint (sound design may change freely).
- Clock: `clock.install` then `clock.pauseAt` then `goto(waitUntil:'load')` worked as written in the plan
  (spike: performance.now frozen across a 1s real sleep; `runFor(1000)` fired 62 x 16ms timers, +1000ms).

## Known limits / notes
- No baseline scenario reaches an evolution (needs two specific upgrades); the GOT IT/evolution path is wired
  in the driver but not exercised. Documented in README.
- Random streams are keyed by function name, so Math.random changes inside gameplay methods (or renaming them)
  show as divergences that need manual review. Documented in README and AGENTS.md.

## Known Stubs
None.

## Self-Check: PASSED
- Files: all 10 files in files_modified exist in the worktree and in `git diff --name-only master..HEAD`.
- Commits: fc47ddd, 559c8b9, be0936a present in `git log`.
- index.html: `git diff --quiet HEAD -- index.html` clean; last commit touching it is ccec7f8.
