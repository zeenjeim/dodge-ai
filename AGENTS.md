# AGENTS.md: Dodge AI presentation redesign

## 1. Task
Redesign the presentation of Dodge AI. The game is one file, `index.html` (canvas 2D + Web Audio, inline CSS/JS).
Game mechanics must stay identical. A seeded replay test in `tests/mechanics/` enforces this.

## 2. You may change
- Canvas drawing (render/draw functions), colours, glow, particles, animation, screen effects.
- CSS, HTML layout, HUD, menus, overlays, typography.
- Web Audio sound design (SoundEngine).
- Game logic stays in index.html. Presentation code may live in local files next to it (arcade.js, arcade.css,
  images): the test serves files from the project folder and aborts every other origin.
- No new external scripts or CDN libraries. Keep each new image under ~150 KB, prefer WebP, load non-critical ones lazily.

## 3. Protected: do not change behaviour
- AIBrain and its detectors: DirectionBiasDetector, SafeZoneDetector, DodgeSequenceDetector, PanicDetector.
- Spawning, speeds and timings of projectiles, bosses, power-ups and dead zones.
- Collision, hitboxes, getPlayerRadius, player movement, safe-area clamping (resize() and the `--sa-*` CSS variables).
- Scoring, gameTime, phases (PHASE_DEFS), threat level, streak/heat.
- Upgrades: generation, rarity, effects, UPGRADE_INTERVAL, evolutions, the freeze -> pick -> return-to-dot flow.
- Overlay timing is coupled to mechanics (measured: a 500 -> 800ms dismiss delay diverges). Do not change the
  setTimeout delays in selectUpgrade, dismissUpgradeOverlay, checkEvolutions or showEvolutionMerge. Restyle the
  overlays freely, but keep the GOT IT button and the return-to-dot step.
- Seeded runs: mulberry32, hash32, `Game.subRng(key)` and its stream keys ('ai', 'split', 'event', 'boss' + n,
  'upg' + round), _pendingRun, dailySeedUTC, `?seed=` links.
- Leaderboard submission and anti-cheat (validateScore etc.).
- MultiplayerClient protocol and MP_SERVER_URL.
- localStorage keys (`dodge-ai-*`).
- Game constants at the top of the script (PLAYER_RADIUS, PLAYER_LERP, BOSS_*, POWERUP_*, UPGRADE_INTERVAL, ...)
  are mechanics.

## 4. Randomness
- Gameplay randomness comes only from the seeded streams: `this.rng()` plus the named sub-streams `this.rngAI`,
  `this.rngSplit`, `this.rngEvent`, `this.rngUpg` and each Boss's `this.bossRng`, all derived from runSeed by
  `Game.subRng(key)`.
- `Math.random()` is for visual effects and sound only, anywhere in the file. Never let a `Math.random()` value
  reach gameplay state (positions, velocities, spawns, timers, targets, damage, projectile flags, upgrade choice,
  anything collision, score or the AI reads).
- Never add, remove or reorder draws on any seeded stream, and never use a seeded stream for visuals.
- MultiplayerClient is unseeded (in MP every stream is `Math.random`) and out of scope.

## 5. Test contract (do not rename or remove)
- Main game script stays a classic `<script>` (not a module) so these globals exist: `game`, `_pendingRun`
  (`.seed`, set from `?seed=N`), `mulberry32`. `crypto.randomUUID()` must keep working over https.
- `game.start()`; `Game.prototype.loop(t)`, scheduled via global `requestAnimationFrame(t => this.loop(t))`.
- `game.canvas` (a canvas element) with its `mousemove` listener reading `clientX`/`clientY`.
- `game.running`, `runSeed`, `gameTime`, `phase`, `w`, `h`, `threatLevel`, `bossLevel`, `streak.heat`,
  `streak.tier`, `player.{x,y,vx,vy}`, `targetX`, `targetY`, `upgrades`, `effects` (sub-objects of numbers and
  booleans), `_loopErrors`.
- `game.projectiles[]` `{x,y,vx,vy,radius,type,age,homing,bounces,hasSplit}`; `game.bosses[]`
  `{x,y,level,bossType.name,radius,hp,age}`; `game.powerups[]` `{x,y,type,age}`; `game.deadZones[]`
  `{x,y,radius,life,maxLife,warn}`.
- `game.brain.totalSamples`, `directionBias`, `zoneVisits`, `reactionSamples`, `getConfidence()`.
- Upgrade flow: `game.upgradeFrozen`, `game.upgradeFreezePhase === 'frozen'`, `game._currentCards` (array of
  `{id}`), `game._upgradeSelecting`, `game.selectUpgrade(id, el)`, `game.returnToDot`, `game.returnDotPos.{x,y}`.
- DOM: `#upgrade-cards .upgrade-card`, `#evolution-merge` with class `show` while open,
  `#evolution-merge .evo-ok-btn` (click dismisses).
- The test loads `index.html?seed=N&phase=N`: the `?phase=` debug param in Game.start must keep working.
- `game.rng` is a function assigned in start() (the spawn probe wraps it).
- `EVOLUTION_DEFS`: top-level const, array of `{id, ingredients}` (the evo card-pick policy reads it).

## 6. Do not edit
server/, robots.txt, sitemap.xml, CNAME, `*.json` credential files (e.g. `dodge-ai-*.json`), .planning/, tests/.
Never run `npm run record`: the baseline belongs to the owner.

## 7. Performance
- Hold 60fps on a mid-range laptop and on mobile.
- Reuse the glow-halo cache (`glowHalo` / `_glowCache`) and the adaptive DPR governor (`dprCap` in loop/resize);
  do not remove or bypass them.
- Avoid per-frame allocations, `shadowBlur` in hot loops and large assets.

## 8. Workflow
- Work in small batches. Before each change, state which functions you will touch.
- After each batch: `cd tests/mechanics && npm ci` (first time only), then `npm test` (about 70s).
- Exit 0 = mechanics identical. Exit 1 = it prints the scenario, the game time and the fields that diverged:
  undo or fix that part before continuing. Read the diverging fields first. The `hint:` lines list
  `Math.random()` call-count changes per function; Math.random is visual-only now, so a hint alone does not
  explain a divergence.
- Optional: `npm run seedcheck` (about 3.5 min) replays with reseeded Math.random and proves gameplay reads no
  `Math.random()`.
- If the sandbox blocks the browser or network, say so plainly; the owner will run the test via Claude Code.
- Do not commit. The owner reviews.
