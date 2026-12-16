# Mechanics replay test

Proves Dodge AI's game mechanics are unchanged after a presentation edit. It plays `index.html` headless in
Chromium on a fake clock with seeded randomness and scripted mouse input, snapshots mechanics state every 1s of
game time (player, target, projectiles, bosses, power-ups, dead zones, AI brain, upgrades, effects, phase, threat,
streak) and diffs it against `baseline/baseline.json`, which is recorded from the committed `HEAD:index.html`.

## Setup and commands

Setup: `cd tests/mechanics && npm ci` (Playwright 1.60.0 -> chromium 1223; if missing: `npx playwright install chromium`).

- `npm test`: replays `../../index.html` and compares with the baseline. Exit 0 = identical, 1 = diverged, 2 = usage/IO error.
- `npm run record`: owner only. Records from `HEAD:index.html` (the committed file, served with `--root ../..`).
  Re-record only after an owner-approved mechanics change is committed (example: the seeded-RNG sub-stream fix of
  2026-12-16), never for presentation edits.
- `npm run selftest`: re-runs the proofs on variants of `HEAD:index.html` built in `out/` (see below).
  `node selftest.mjs det neg` runs a subset.
- `npm run seedcheck`: replays `../../index.html` three times with `--mr-salt 0`, `1` and `2` and compares 0 vs 1
  and 0 vs 2. Exit 0 = gameplay reads no `Math.random()`.
- `npm run spawncheck`: report-only (always exit 0). Replays every scenario on its own path and on `idle-dash`
  with `--spawn-log`, then `spawncmp.mjs` diffs the spawn sequences (see "Spawn check").
- `node replay.mjs --html <file> [--root dir] [--out f] [--max-time 120] [--serial] [--only s1-circle,...]
  [--mr-salt n] [--spawn-log] [--path lissajous|circle|idle-dash]` runs scenarios by hand.
  - `--root`: folder same-origin files (arcade.js, CSS, images) are served from; default the HTML file's folder.
  - `--mr-salt n`: reseeds the harness's `Math.random` streams (`baseSeed = seed ^ n`); the game seed (`?seed=`)
    is unchanged. Salt 0 = the streams `npm test` uses.
  - `--spawn-log`: adds a `probe` block per scenario (spawn log, `game.rng` caller log, upgrade offers);
    `compare.mjs` ignores it.
  - `--path`: overrides the mouse path of every selected scenario (the output records the path used).
  - To test a frozen copy of the draft: `cp ../../index.html out/snap.html` then
    `node replay.mjs --html out/snap.html --root ../.. --out out/snap.json && node compare.mjs baseline/baseline.json out/snap.json`.

Selftest variants (exit 0 only if every non-report variant meets its expectation):

| Variant | Change | Expect |
|---|---|---|
| det | unchanged copy | 0 (determinism) |
| neg | `PLAYER_LERP` 0.12 -> 0.125 | 1 with `player.*` fields diverging |
| visual | extra `Math.random()` in Particle draw/constructor and Game.render, one CSS colour | 0 |
| visual2 | extra `Math.random()` in visual code inside Game.update (screen shake, ghost trail) and Game.collectPowerup (pickup burst) | 0 |
| salt | unchanged copy replayed with `--mr-salt 1` | 0 |
| timing | upgrade dismiss delay 500 -> 800ms | report only |

## Scenarios (1280x720, DPR 1, fresh localStorage, every frame = 16ms of fake time)

| Name | Seed | Phase | Pick | Mouse path (function of `game.gameTime`) |
|---|---|---|---|---|
| s1-lissajous | 1337 | - | first | x = w/2 + 0.38w sin(0.8t), y = h/2 + 0.36h sin(1.3t + 0.6) |
| s1-circle | 1337 | - | first | circle r = 0.28 min(w,h), 0.9 rad/s |
| s2-idle-dash | 424242 | - | first | centre for 4s, then jumps between 6 waypoints every 1.25s |
| s2-lissajous | 424242 | - | first | same as s1-lissajous |
| s3-p5-hunting | 424242 | 5 (HUNTING, starts t=141) | first | circle |
| s4-p8-singularity | 4242 | 8 (SINGULARITY, starts t=296) | first | lissajous |
| s5-evo | 42 | - | evo | circle |

Phase scenarios load `index.html?seed=N&phase=N`; game time starts at the phase start + 1, snapshots run every 1s
from there and the 120s cap counts from the start time. A boss is announced at once (`nextBossTime` is 40).

Pick policy: `first` takes card 0. `evo` takes (1) an unowned card that completes an `EVOLUTION_DEFS` recipe whose
other ingredient is owned, else (2) an unowned ingredient of any recipe, else (3) card 0.
The driver presses GOT IT on evolution overlays and moves back to the dot. A scenario ends at death, at 120s of game
time after its start, or as `stuck` (30s of fake time with no game time).

## Reading the output

`OK <scenario>` per match. On a change: `DIVERGED <scenario> at t=<gameTime> (snapshot #i)`, up to 20 lines
`path: baseline=<v> candidate=<v>`, then `end.*` differences. `projectiles/bosses/powerups/deadZones` are `{n, h}`
(count + hash of each element's mechanics fields). Read the diverging fields first. `hint: random stream call
counts` lists functions whose `Math.random()` call counts changed; since gameplay reads no `Math.random()`, a hint
points at visual code and does not by itself explain a divergence.

## Spawn check

`npm run spawncheck` answers: does the same seed give every player the same spawn sequence? For each scenario it
compares the run on the scenario's path (a) with the run on `idle-dash` (b) up to the earlier death
(`window`). Scenarios whose path is already `idle-dash` print `SKIP (same path)`.

`SPAWN <name> <pathA> vs <pathB> window=<t> p=.. p+=.. b=.. u=.. d=.. rng=.. offer1=..`

- `p` enemy projectiles, `p+` tagged projectiles (`f` friendly ricochet, `c` split child), `b` bosses, `u` power-ups,
  `d` dead zones; entries are `[gameTime, kind, type, tag]`, no positions.
- `=n`: identical including game time; `~n`: same order over the first n entries, timing differs; `x@t`: the order
  differs from game time t.
- `rng=n` / `rng~n` / `rng=x@t`: the same for the `game.rng()` caller log (`[gameTime, "Function:line"]`); the
  detail line names the first caller that differs, i.e. the player-dependent `this.rng` consumer.
- `offer1`: upgrade offer #1 `same` / `diff` / `n/a` (one path died before it); the detail lines show later offers
  with a `maxed` flag (some upgrade at level 3, which changes the card filter).

## Randomness

Seeded runs draw gameplay randomness from `this.rng()` (mulberry32 seeded by `?seed=`) and from named sub-streams
created by `Game.subRng(key)` = `mulberry32(runSeed ^ hash32(key))`: `this.rngAI` ('ai': AIBrain dodge prediction
and AI targeting draws gated by AIBrain state), `this.rngSplit` ('split': splitter timing/spread), `this.rngEvent`
('event': ricochet, radiance burn, dodge instinct, deja vu, event horizon, MP dead zones), `this.rngUpg`
('upg' + round: rarity and card picks, one stream per offer round, rerolls continue it) and each Boss's
`this.bossRng` ('boss' + n: orbit, toxic trail, scatter count). In MP every stream is `Math.random`.

`Math.random()` is visual and sound only. The harness replaces it with one seeded stream per calling function name
(stack frame name, never line numbers; anonymous callbacks use the nearest named page function, `anon@Game.update`),
reset (new epoch) right before `game.start()` and at each return-to-dot resume. `npm run seedcheck` reseeds those
streams: identical runs prove no `Math.random()` value reaches gameplay. Before the sub-stream fix, salt 0 vs 1
diverged in 6 of 7 scenarios (upgrade cards at t=16, AI aim, splits, procs).

## Known limits

1. Scope: same seed + same input + same frame timing = same run. Per-frame chances scaled by `dt` (radiance burn,
   toxic trail) live on the event/boss streams, so frame timing still matters there; they no longer shift `this.rng`.
2. `this.rng` consumption still depends on the player through adaptive difficulty: `threatLevel` (computed from the
   player's performance) scales `spawnRate`, so spawn times shift between inputs (`~n` in the spawn check), and in
   phase >= 2 it sets the `aimPct` / `counterPatternChance` thresholds that pick aim branches with different
   `this.rng()` draw counts. Measured after the fix: spawn and `this.rng` caller order identical over every shared
   window in 22 path pairs (6 spawncheck pairs, windows up to t=298.9; 16 circle-vs-lissajous pairs, 8 of them
   with `?phase=3` up to t=84.4); only timing differed. The threshold coupling was not observed in those windows.
3. Spawn log: objects created and removed within one frame are missed; boss shots are untagged `p` entries.
4. The page is served as `https://dodge.test/` (secure context). Same-origin requests are served from `--root`
   (404 if missing); every other origin is aborted (fonts, gtag, supabase, goatcounter; WebSockets closed). An
   external script the game logic depends on breaks the test.
5. Measured on the dev box (WSL2, 16 cores): `npm test` 67s (s5-evo is the long pole); `npm run record` 68s;
   seedcheck 201s; spawncheck 86s; selftest det 69s, neg 72s, visual 81s, visual2 73s, salt 68s, timing 68s
   (run it in subsets, e.g. `node selftest.mjs det neg`, to keep each call short).
   Baseline ends (game time at death): s1-lissajous 16.7s (1 upgrade), s1-circle 33.2s (2), s2-idle-dash 11.5s (0),
   s2-lissajous 18.8s (1), s3-p5-hunting 152.2 (11s after its start, boss from 143.0), s4-p8-singularity 315.2
   (19s after its start, 1 upgrade, boss from 298, up to 3 dead zones), s5-evo 108.8 (6 upgrades, 1 evolution,
   phases 1-4, up to 2 bosses).
6. Evolution coverage: s5-evo (evo pick policy, seed 42) reaches MAGNETAR (gravityWell + magnetize, picked at the
   60s offer). With `?phase=2` none of 16 evo candidates reached an evolution. Phase 9 SWARM is not covered:
   128 candidates (seeds x paths) never reached 10 snapshots (max 9); phase 7 CORRUPTION (72 candidates) also
   peaked at 9, so s4 uses phase 8 SINGULARITY (dead zones + boss).
7. Overlay timing is coupled: changing the upgrade dismiss delay 500 -> 800ms diverges because the player keeps
   easing toward the cursor during the extra frozen frames. Keep the setTimeout delays in selectUpgrade /
   dismissUpgradeOverlay / checkEvolutions / showEvolutionMerge unchanged.
8. MultiplayerClient is unseeded (MP uses `Math.random` for every stream) and not covered.
