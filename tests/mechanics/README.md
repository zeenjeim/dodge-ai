# Mechanics replay test

Proves Dodge AI's game mechanics are unchanged after a presentation edit. It plays `index.html` headless in
Chromium on a fake clock with seeded randomness and scripted mouse input, snapshots mechanics state every 1s of
game time (player, target, projectiles, bosses, power-ups, dead zones, AI brain, upgrades, effects, phase, threat,
streak) and diffs it against `baseline/baseline.json`, which is recorded from `master:index.html`.

## Setup and commands

Setup: `cd tests/mechanics && npm ci` (Playwright 1.60.0 -> chromium 1223; if missing: `npx playwright install chromium`).

- `npm test`: replays `../../index.html` and compares with the baseline. Exit 0 = identical, 1 = diverged, 2 = usage/IO error.
- `npm run record`: owner only, after approving a mechanics change on `master`; re-records from `master:index.html`.
- `npm run selftest`: re-runs the proofs (det/neg/visual/timing variants of `master:index.html`, built in `out/`).
- `node replay.mjs --html <file> [--root dir] [--out f] [--max-time 120] [--serial] [--only s1-circle,...]` runs
  scenarios by hand. `--root` is the folder same-origin files (arcade.js, CSS, images) are served from; it defaults to
  the HTML file's folder. To test a frozen copy of the draft: `cp ../../index.html out/snap.html` then
  `node replay.mjs --html out/snap.html --root ../.. --out out/snap.json && node compare.mjs baseline/baseline.json out/snap.json`.

## Scenarios (1280x720, DPR 1, fresh localStorage, every frame = 16ms of fake time)

| Name | Seed | Mouse path (function of `game.gameTime`) |
|---|---|---|
| s1-lissajous | 1337 | x = w/2 + 0.38w sin(0.8t), y = h/2 + 0.36h sin(1.3t + 0.6) |
| s1-circle | 1337 | circle r = 0.28 min(w,h), 0.9 rad/s |
| s2-idle-dash | 424242 | centre for 4s, then jumps between 6 waypoints every 1.25s |
| s2-lissajous | 424242 | same as s1-lissajous |

At an upgrade the driver picks the first card, presses GOT IT on evolution overlays and moves back to the dot.
A scenario ends at death, at 120s of game time, or as `stuck` (30s of fake time with no game time).

## Reading the output

`OK <scenario>` per match. On a change: `DIVERGED <scenario> at t=<gameTime> (snapshot #i)`, up to 20 lines
`path: baseline=<v> candidate=<v>`, then `end.*` differences. `projectiles/bosses/powerups/deadZones` are `{n, h}`
(count + hash of each element's mechanics fields). `hint: random stream call counts` names the functions whose
`Math.random()` call counts changed: start there.

## Randomness

Gameplay uses `this.rng()` (mulberry32 seeded by `?seed=`), which the test covers in full. `Math.random()` is
replaced by one seeded stream per calling function name (stack frame name, never line numbers; anonymous callbacks
use the nearest named page function, `anon@Game.update`). So visual code may add `Math.random()` calls without
shifting gameplay streams. All streams reset (new epoch) right before `game.start()` and at each return-to-dot resume.

## Known limits

1. Streams are keyed by function name. Adding, removing or moving `Math.random()` calls inside a gameplay method
   (Game.update, Game.collectPowerup, Game.die, AIBrain.getPredictedDodgeTarget, Projectile.checkSplit, Boss
   constructor/update/shoot, Game.rollUpgradeRarity, generateUpgradeCards, tryRicochet, activateAbility), or
   renaming one, shows as a divergence that needs manual review.
2. Streams reset at game start and at each return-to-dot resume, so frozen-frame random calls do not leak.
   `this.rng()` call order is fully covered: any added, removed or reordered call diverges.
3. The page is served as `https://dodge.test/` (secure context). Same-origin requests are served from `--root`
   (404 if missing); every other origin is aborted (fonts, gtag, supabase, goatcounter; WebSockets closed). An
   external script the game logic depends on breaks the test.
4. Measured on the dev box (WSL2): `npm test` 38s; selftest det 34s, neg 37s, visual 46s, timing 41s (158s total).
   Baseline: s1-lissajous dies 16.7s (1 upgrade), s1-circle 76.5s (4), s2-idle-dash 11.5s (0), s2-lissajous 21.3s (1).
   No scenario reaches an evolution, so the evolution overlay path is wired but not exercised by the baseline.
5. Overlay timing is coupled: changing the upgrade dismiss delay 500 -> 800ms diverges (player.x by 0.015px at
   t=16) because the player keeps easing toward the cursor during the extra frozen frames. Keep the setTimeout
   delays in selectUpgrade / dismissUpgradeOverlay / checkEvolutions / showEvolutionMerge unchanged.
