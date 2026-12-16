---
phase: quick-261216-gk2
plan: 01
subsystem: seeded-runs / mechanics-test
tags: [rng, determinism, daily-challenge, playwright, regression-test]
requires: [quick-261216-f2s mechanics harness]
provides:
  - hash32 + Game.subRng(key) runSeed sub-streams (ai, split, event, boss+n, upg+round)
  - replay.mjs --mr-salt / --spawn-log / --path, ?phase=N scenarios, evo pick policy
  - spawncmp.mjs spawn-sequence report, npm run seedcheck / spawncheck
  - baseline re-recorded from fixed HEAD:index.html (7 scenarios)
affects: [index.html, tests/mechanics/*, AGENTS.md]
tech-stack:
  added: []
  patterns: [named PRNG sub-streams derived from run seed via FNV-1a, harness RNG salt probe]
key-files:
  created: [tests/mechanics/spawncmp.mjs]
  modified: [index.html, tests/mechanics/page-harness.js, tests/mechanics/replay.mjs, tests/mechanics/selftest.mjs,
    tests/mechanics/package.json, tests/mechanics/baseline/baseline.json, tests/mechanics/README.md, AGENTS.md]
decisions:
  - "Brain-gated this.rng draws (PREDICTING aim draw + counter-pattern safe-zone/dodge-sequence draws) moved to rngAI; this.rng() 66 -> 61"
  - "Game.activateAbility Math.random is a particle burst (visual): kept, contrary to the plan table"
  - "s4 uses ?phase=8 SINGULARITY: phase 9 (128 candidates) and phase 7 (72) never reached 10 snapshots"
  - "s5-evo kept at natural start (seed 42 circle); ?phase=2 evo candidates (16) reached no evolution"
metrics:
  duration: 54min
  completed: 2026-12-16
  tasks: 3
  commits: 4
---

# Quick 261216-gk2: Make daily/challenge seeds fully deterministic - Summary

Seeded runs now draw every gameplay random number from `this.rng` or a named runSeed sub-stream
(`mulberry32(runSeed ^ hash32(key))`). Proof: the salt probe diverged in 6 of 7 scenarios before the fix and
gives identical runs for salts 0, 1 and 2 after it. The amendment and its follow-up removed the two
player-dependent `this.rng` consumers the spawn check found.

## Commits (worktree branch `worktree-agent-a12bec0471da09982`)

| # | Hash | Message |
|---|---|---|
| 1 | f078952 | test: add mr-salt seed probe, spawn-log probe, phase scenarios and HEAD-based record to mechanics harness |
| 2 | b9afe40 | fix: draw seeded-run gameplay randomness from runSeed sub-streams |
| 3 | c4151d3 | test: re-record mechanics baseline after seeded-RNG fix and add late-game scenarios |
| 4 | 91bebef | docs: update AGENTS.md and mechanics README for seeded-RNG fix |

## Step 0 (untouched 596baa3)

`npm test` exit 0, 38s (4 scenarios OK: s1-lissajous 16.672, s1-circle 76.48, s2-idle-dash 11.504, s2-lissajous 21.312).

## Task 1 proofs (unfixed index.html, new harness)

- a. Transparency: old-harness `pre-harness.json` vs new-harness replay of the 4 original scenarios: compare exit 0.
- b. Phase plumbing: s3 (?phase=5) first snapshot t=142.008, boss in snapshots; s4 (?phase=9) first snapshot
  t=342.008, 2 bosses, 1 dead zone. (Initial seeds survived only 5 / 3 snapshots; retuned in Task 3.)
- c. Salt probe before the fix (`compare salt0 salt1` exit 1, `salt0 salt2` exit 1), 6 of 7 scenarios diverge:

| Scenario | First divergence | Fields | Hint (Math.random call counts salt0 -> salt1) |
|---|---|---|---|
| s1-lissajous | t=16 (#15) | upgrades fortress -> magnetize, end.upgradesPicked | Game.update 1645 -> 1683 |
| s1-circle | t=16 (#15) | powerups.n/h, upgrades, effects; death 76.48 -> 37.664, picks 4 -> 2 | getPredictedDodgeTarget 16 -> 0, collectPowerup 0 -> 56, generateUpgradeCards 12 -> 6, rollUpgradeRarity 12 -> 6, Game.update 8012 -> 3757, new Boss 1 -> 0 |
| s2-idle-dash | none (dies 11.5s, before the first offer) | - | - |
| s2-lissajous | t=16 (#15) | projectiles.h, upgrades timeWarpUpgrade -> secondWind, death 21.312 -> 21.168 | getPredictedDodgeTarget 2 -> 0, Game.die 150 -> 240, Game.update 2125 -> 2315 |
| s3-p5-hunting (1337) | t=144.008 (#2) | projectiles.h | Game.update 478 -> 508, Projectile.checkSplit 110 -> 109 |
| s4-p9-swarm (424242) | t=343.864 (#2, death snapshot) | t, player.*, projectiles n/h, bosses.h, deadZones.h, death 343.864 -> 343.848 | Game.update 272 -> 293, Projectile.checkSplit 1 -> 0 |
| s5-evo (1337) | t=16 (#15) | same as s1-circle | same as s1-circle |

  Salt 2 also differed (s1-circle 87.04 with 1 evolution, s2-lissajous 18.784).
- d. Spawn check before the fix: see "Spawn check" below.
- e. `node selftest.mjs det visual2`: both build (anchors repaired), det PASS, visual2 PASS (informational: the
  anchors execute, s1-circle Game.update +56 calls, s1-lissajous collectPowerup +40, without divergence in those
  4 scenarios).

## Task 2: sub-streams

Design as planned: top-level `hash32` (FNV-1a) after `mulberry32`; `Game.subRng(key)` returns `Math.random` in MP;
constructor pre-start defaults; start() creates `rngAI`/`rngSplit`/`rngEvent`, `rngUpg = Math.random`,
`_upgRound = 0`, `_bossSpawnN = 0` (consumes nothing from `this.rng`); `startUpgradeFreeze()` sets
`rngUpg = subRng('upg' + _upgRound++)` (rerolls continue it); Boss gets 6th param `rng = Math.random` ->
`this.bossRng`; the two Game boss spawns pass `subRng('boss' + _bossSpawnN++)`; MultiplayerClient's `new Boss(...)`
is unchanged.

Card filtering (confirmed from code): `getAvailableUpgrades()` = `UPGRADE_DEFS.filter(u => (this.upgrades[u.id] || 0) < 3)`
and `RARITY_WEIGHTS` is a constant, so offer N depends on owned upgrades only once an upgrade reaches level 3.

### Math.random() inventory (134 -> 110)

| Function | Before | After | Stream / reason |
|---|---|---|---|
| AIBrain.getPredictedDodgeTarget | 5 | 0 | `rng` param, 4 Game callers pass `this.rngAI` |
| Projectile.checkSplit | 2 | 0 | `rng` param, Game caller passes `this.rngSplit` |
| Boss.constructor / update / shoot | 1 / 2 / 1 | 0 | `this.bossRng` (orbit angle, 2 toxic-trail chances, scatter count) |
| Game.rollUpgradeRarity | 1 | 0 | `this.rngUpg` |
| Game.generateUpgradeCards | 3 | 0 | `this.rngUpg` (both SP and MP branch) |
| Game.tryRicochet | 1 | 0 | `this.rngEvent` |
| Game.update | 56 | 48 | `this.rngEvent`: radiance burn proc (sets `_burning`), dodgeInstinct proc (removes projectile, i-frames), MP debuff dead zones (3), deja vu renew, event horizon mini-vortex x/y (2) |
| Game.activateAbility | 1 | 1 | visual: particle burst angle (plan table said rngEvent; the value only feeds `new Particle`) |
| Game.collectPowerup | 25 | 25 | visual: all are Particle bursts/embers (pickup, EMP, shrink, vortex) |
| Game.die | 9 | 9 | visual: Particle bursts |
| Game.bossDeathEffect | 3 | 3 | visual |
| Game.showEvolutionMerge | 2 | 2 | visual: DOM spark distance/animation delay |
| Game.render | 3 | 3 | visual: shake translate; `_isGhost` (MP ghost bullets) only skips drawing |
| Game.start | 1 | 1 | free-run seed roll (kept) |
| SoundEngine.* | 9 | 9 | sound |
| MultiplayerClient | 9 | 9 | MP, unseeded |

Visual sites kept in Game.update (48): particle bursts (`const a = Math.random() * Math.PI * 2` feeding
`new Particle`), ember/decoy/ghost/phase-shift particle chances, taunt-tip scorePopups, burnout blast particles,
screenShake.x/y (read only by `ctx.translate` in render), player trail particles. `this.particles` and
`this.scorePopups` are only read for update/draw/cap (checked by grep), so none of them reach mechanics.
Conservative classifications: none. Flagged visual-gated sub-stream draws: none found (no sub-stream draw count
depends on particles.length, FX quality or the DPR governor). Not visual-gated but frame-gated: radiance burn and
toxic trail are `< k * dt` per-frame rolls, and checkSplit draws once per splitter per frame, so frame timing and
projectile lifetimes set their stream positions (they no longer touch `this.rng`).

### this.rng changes (orchestrator amendment and its follow-up)

- Amendment: `if (predicted && this.rng() < 0.65)` (PREDICTING aim, 596baa3 line 9712) -> `this.rngAI()`.
- Follow-up under the amendment rule ("fix only if it is the same kind of conditional draw"): after the amendment
  the extended spawn check still showed a differing caller order in 4 pairs, first caller
  `Game.spawnProjectileFromWarning:9764` = counter-pattern `case 'safe-zone'` (2 draws, run only when AIBrain has
  detected a pattern). Moved to `this.rngAI()`, together with the 2 sibling draws in `case 'dodge-sequence'`
  (run only when the dodge-sequence detector returns `nextDir`). The spawn check did not flag the dodge-sequence
  pair directly; it is the same AIBrain-gated pattern in the same switch.
- Result: `this.rng()` count 66 -> 61. Changed lines containing `this.rng()`/`this.rng =`: exactly these 5
  (all removals); every other `this.rng()` call and `this.rng =` line is byte-identical. CRLF 11773/11773.

### Task 2 checks

- seedcheck after (`npm run seedcheck`): exit 0 on the first iteration (salt 0 vs 1 and 0 vs 2 identical on all 7
  scenarios); re-run after the counter-pattern follow-up: exit 0.
- Informational `npm test` vs the old baseline: exit 1, s1-lissajous / s1-circle / s2-lissajous diverge at t=16
  (first upgrade offer: fortress -> ghostMode, timeWarpUpgrade -> chainReaction); s2-idle-dash OK.

## Spawn check (two mouse paths, same seed)

`=n` identical incl. time, `~n` same order (timing differs), `x@t` order differs. Path B = idle-dash.

Task-1 scenario set, before the fix (596baa3):
```
SPAWN s1-lissajous lissajous vs idle-dash window=8.032 p==8 p+==0 b==0 u==1 d==0 rng=72 offer1=n/a
SPAWN s1-circle circle vs idle-dash window=8.032 p==8 p+==0 b==0 u==1 d==0 rng=72 offer1=n/a
SPAWN s2-lissajous lissajous vs idle-dash window=11.504 p=~12 p+==0 b==0 u==1 d==0 rng~106 offer1=n/a
SPAWN s3-p5-hunting circle vs idle-dash window=143.832 p==3 p+==0 b==1 u==0 d==0 rng=31 offer1=n/a
SPAWN s4-p9-swarm lissajous vs idle-dash window=343.864 p==7 p+==0 b==2 u==0 d==1 rng=72 offer1=n/a
SPAWN s5-evo circle vs idle-dash window=8.032 p==8 p+==0 b==0 u==1 d==0 rng=72 offer1=n/a
```
After the fix (same set, final index.html):
```
SPAWN s1-lissajous lissajous vs idle-dash window=8.032 p==8 p+==0 b==0 u==1 d==0 rng=72 offer1=n/a
SPAWN s1-circle circle vs idle-dash window=8.032 p==8 p+==0 b==0 u==1 d==0 rng=72 offer1=n/a
SPAWN s2-lissajous lissajous vs idle-dash window=11.504 p=~12 p+==0 b==0 u==1 d==0 rng~106 offer1=n/a
SPAWN s3-p5-hunting circle vs idle-dash window=143.832 p==3 p+==0 b==1 u==0 d==0 rng=31 offer1=n/a
SPAWN s4-p9-swarm lissajous vs idle-dash window=343.848 p==6 p+==0 b==2 u==0 d==1 rng=66 offer1=n/a
SPAWN s5-evo circle vs idle-dash window=8.032 p==8 p+==0 b==0 u==1 d==0 rng=72 offer1=n/a
```
Final scenario set (Task 3), unfixed 596baa3 vs fixed:
```
unfixed SPAWN s3-p5-hunting circle vs idle-dash window=147.432 p=x@144.68 p+=~14 b==1 u==0 d==0 rng=x@144.68 offer1=n/a
unfixed SPAWN s4-p8-singularity lissajous vs idle-dash window=298.928 p==9 p+==0 b==1 u==0 d==1 rng=78 offer1=n/a
unfixed SPAWN s5-evo circle vs idle-dash window=8.064 p==8 p+==0 b==0 u==0 d==0 rng=x@7.152 offer1=n/a
fixed   SPAWN s1-lissajous lissajous vs idle-dash window=8.032 p==8 p+==0 b==0 u==1 d==0 rng=72 offer1=n/a
fixed   SPAWN s1-circle circle vs idle-dash window=8.032 p==8 p+==0 b==0 u==1 d==0 rng=72 offer1=n/a
fixed   SPAWN s2-lissajous lissajous vs idle-dash window=11.504 p=~12 p+==0 b==0 u==1 d==0 rng~106 offer1=n/a
fixed   SPAWN s3-p5-hunting circle vs idle-dash window=147.432 p==23 p+=~14 b==1 u==0 d==0 rng=194 offer1=n/a
fixed   SPAWN s4-p8-singularity lissajous vs idle-dash window=298.928 p==9 p+==0 b==1 u==0 d==1 rng=78 offer1=n/a
fixed   SPAWN s5-evo circle vs idle-dash window=8.064 p==8 p+==0 b==0 u==0 d==0 rng=68 offer1=n/a
```
(unfixed s1/s2 lines are identical to the fixed ones.) Unfixed first differing callers: s3 and s5-evo both
`Game.spawnProjectileFromWarning:9751` (counter-pattern safe-zone) vs `:9818` (type roll).

Extended check for windows beyond 70s (ad-hoc, temporary scenarios, not committed): 8 seeds (1337, 424242, 7,
42, 99, 2024, 31337, 8) x {natural start, `?phase=3` (PREDICTING, starts t=71)}, path circle vs lissajous.

| Stage | Caller-order divergences (of 16 pairs) | First differing caller |
|---|---|---|
| 596baa3 | 4: x-n-1337 @16.608, x-n-42 @7.152, x-p3-1337 @76.456, x-p3-2024 @76.392 | `:9751` safe-zone counter draw (not 9712) |
| amendment only (9712 -> rngAI) | 4: x-n-1337 @16.608, x-n-42 @7.152, x-p3-1337 @77.576, x-p3-42 @76.392 | `:9764` safe-zone counter draw |
| final (+ counter-pattern draws -> rngAI) | 0 | - |

Final extended windows: natural start up to t=25.4, `?phase=3` 74.8-84.4. In every pair kinds b/u/d and p+ and
the `this.rng` caller order are identical; 8 pairs show timing-only differences (`~`). Offer #1 was comparable in
2 pairs (x-n-1337, x-n-7): `same` before and after. In the standard spawncheck idle-dash dies before the 15s offer
in every scenario, so offer1 is `n/a` there.

Verdict: no worse. Every kind identical before is identical after over the common window; the two order
divergences of the unfixed file (and the 4 in the extended set) are gone. Remaining timing-only differences come
from adaptive difficulty, not randomness: `threatLevel` (computed from the player's performance) differs from t=1
between paths and `spawnRate = base * (1 - 0.15 * threatLevel)` shifts spawn times. In phase >= 2 the same
`threatLevel` sets `aimPct` / `counterPatternChance`, which select aim branches with different `this.rng()` draw
counts (`aimRoll > aimPct` -> 2 draws vs the phase branch). This is a threshold, not a draw gated by AI state, so
it was left unchanged and reported; it was not observed in any measured window. Owner follow-up if spawn
sequences must be identical across players: draw a fixed number of values per shot regardless of branch.

Is today's (596baa3) `this.rng` consumption player-independent? No: `if (predicted && this.rng() < 0.65)`
(PREDICTING aim) and the counter-pattern safe-zone/dodge-sequence draws (`:9751-9752`, `:9783-9784`) ran only
when AIBrain state allowed it; the spawn check caught the safe-zone draws in 4 of 16 extended pairs and in 2 of 6
standard pairs. All 5 now draw from `rngAI`.

Offer caveat: before the fix, offers came from production `Math.random` (unseeded); the harness's per-function
streams restart at game start and each resume, so offer #1 matching across paths in the harness before the fix
does not mean production matched.

## Task 3

### Tuning (fixed index.html)

| Target | Rounds | Candidates | Result |
|---|---|---|---|
| s3 phase 5 | 1 | 24 (8 seeds x 3 paths) | seed 424242 circle: 12 snapshots, boss from 143.0 |
| s4 phase 9 | 3 (1 over plan) | 24 + 48 + 56 = 128 | max 9 snapshots (seed 77 idle-dash), never 10 |
| s4 phase 7 fallback | 2 | 24 + 48 = 72 | max 9 snapshots (seed 9001 idle-dash) |
| s4 phase 8 / 6 | 1 | 32 + 32 | phase 8 seed 4242 lissajous: 20 snapshots, boss, 3 dead zones (phase 6 max 9) |
| s5-evo natural | 1 | 8 | seed 42 circle: 1 evolution (MAGNETAR), 109 snapshots |
| s5-evo `?phase=2` | 1 | 16 | 0 evolutions (kept natural start) |

Final SCENARIOS: 4 originals + s3-p5-hunting (424242, phase 5, circle), s4-p8-singularity (4242, phase 8,
lissajous), s5-evo (42, circle, pick evo). The evo policy stays in page-harness.js (it is exercised).

### Baseline (recorded from HEAD:index.html = b9afe40 content, `--root ../..`, sha256 6019ac8f...)

| Scenario | Snapshots | End | Upgrades | Evolutions | Bosses max | Dead zones max | Phases |
|---|---|---|---|---|---|---|---|
| s1-lissajous | 17 | death 16.672 | 1 | 0 | 0 | 0 | 1 |
| s1-circle | 34 | death 33.2 | 2 | 0 | 0 | 0 | 1 |
| s2-idle-dash | 12 | death 11.504 | 0 | 0 | 0 | 0 | 1 |
| s2-lissajous | 19 | death 18.784 | 1 | 0 | 0 | 0 | 1 |
| s3-p5-hunting | 12 | death 152.184 | 0 | 0 | 1 | 0 | 5 |
| s4-p8-singularity | 20 | death 315.168 | 1 | 0 | 1 | 3 | 8 |
| s5-evo | 109 | death 108.816 | 6 | 1 (MAGNETAR) | 2 | 0 | 1-4 |

### Proof results (final)

| Check | Result | Wall |
|---|---|---|
| `npm run seedcheck` (final scenarios) | exit 0, 7/7 identical for salt 0 vs 1 and 0 vs 2 | 201s |
| `npm run spawncheck` | report above | 86s |
| `npm run record` | exit 0 | 68s |
| `npm test` #1 / #2 | exit 0 / exit 0 (7 scenarios OK) | 67s / 67s |
| selftest det | PASS (exit 0) | 69s |
| selftest neg | PASS (exit 1, s1-lissajous t=1.008 player.x 951.756 -> 953.444) | 72s |
| selftest visual | PASS (exit 0; Game.render, Particle.draw, new Particle calls added in all 7) | 81s |
| selftest visual2 | PASS (exit 0; anchors executed: s4 Game.update +146, collectPowerup +40; s5 +171 / +160; s1-l/s2-l collectPowerup +40/+20) | 73s |
| selftest salt | PASS (exit 0) | 68s |
| selftest timing | REPORT, exit 1: s1-lissajous/s1-circle/s2-lissajous first diverge at t=16 (player.x/y/vx by 0.001-0.015) | 68s |

## Deviations from Plan

### Auto-fixed / amended

1. [Orchestrator amendment] PREDICTING aim draw `predicted && this.rng()` -> `this.rngAI()` (commit b9afe40).
2. [Amendment follow-up, same kind of conditional draw] Counter-pattern safe-zone (found by the caller log) and
   dodge-sequence (same switch, same pattern, not directly observed) draws -> `this.rngAI()`; `this.rng()` 66 -> 61.
3. [Rule 2 - test tooling] spawncmp.mjs reports order-only (`~n`) next to exact matches, and the rng caller key
   includes the source line (`Function:line`). Without it, threatLevel-driven timing shifts looked like consumer
   changes and same-function callers were indistinguishable. Probe-only; stream keys unchanged.
4. [Classification] Game.activateAbility's Math.random feeds only `new Particle`: kept as visual (the plan table
   listed it as rngEvent).
5. [Tuning] s4 is `s4-p8-singularity` (phase 8), not phase 9 or the phase-7 fallback: phase 9 got 3 rounds (one
   over the plan's 2) and phase 7 got 2, all maxing at 9 snapshots. Phase 8 meets >= 10 snapshots with boss + dead
   zones. SWARM (two bosses) is not covered by the baseline.
6. replay.mjs console name column widened to 18 characters (17-character scenario name).

## Known Stubs

None.

## Notes

- Nothing written to the main checkout; git commands there are blocked for this isolated agent, so its status
  was not re-checked. Nothing pushed or deployed; STATE.md and ROADMAP.md not edited.
- Scope: same seed + same input + same frame timing = same run.

## Self-Check: PASSED

- Files: index.html, tests/mechanics/{page-harness.js, replay.mjs, spawncmp.mjs, selftest.mjs, package.json,
  baseline/baseline.json, README.md}, AGENTS.md present.
- Commits f078952, b9afe40, c4151d3, 91bebef present in `git log 596baa3..HEAD`.
