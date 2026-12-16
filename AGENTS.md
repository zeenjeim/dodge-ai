# AGENTS.md: Dodge AI presentation redesign

## 1. Task
Redesign the presentation of Dodge AI. The game is one file, `index.html` (canvas 2D + Web Audio, inline CSS/JS).
Game mechanics must stay identical. A seeded replay test in `tests/mechanics/` enforces this.

## 2. You may change
- Canvas drawing (render/draw functions), colours, glow, particles, animation, screen effects.
- CSS, HTML layout, HUD, menus, overlays, typography.
- Web Audio sound design (SoundEngine).
- Keep all JavaScript inline in index.html: the test serves only index.html and aborts every other request, so a
  separate .js file would break it. Separate CSS files and images in the repo are fine (the game must still run
  if they fail to load).
- No external scripts or CDN libraries. Keep each new image under ~150 KB, prefer WebP, load non-critical ones lazily.

## 3. Protected: do not change behaviour
- AIBrain and its detectors: DirectionBiasDetector, SafeZoneDetector, DodgeSequenceDetector, PanicDetector.
- Spawning, speeds and timings of projectiles, bosses, power-ups and dead zones.
- Collision, hitboxes, getPlayerRadius, player movement, safe-area clamping (resize() and the `--sa-*` CSS variables).
- Scoring, gameTime, phases (PHASE_DEFS), threat level, streak/heat.
- Upgrades: generation, rarity, effects, UPGRADE_INTERVAL, evolutions, the freeze -> pick -> return-to-dot flow.
- Overlay timing is coupled to mechanics (measured: a 500 -> 800ms dismiss delay diverges). Do not change the
  setTimeout delays in selectUpgrade, dismissUpgradeOverlay, checkEvolutions or showEvolutionMerge. Restyle the
  overlays freely, but keep the GOT IT button and the return-to-dot step.
- Seeded runs: mulberry32, _pendingRun, dailySeedUTC, `?seed=` links.
- Leaderboard submission and anti-cheat (validateScore etc.).
- MultiplayerClient protocol and MP_SERVER_URL.
- localStorage keys (`dodge-ai-*`).
- Game constants at the top of the script (PLAYER_RADIUS, PLAYER_LERP, BOSS_*, POWERUP_*, UPGRADE_INTERVAL, ...)
  are mechanics.

## 4. Randomness
- Gameplay uses `this.rng()`; visual effects use `Math.random()`.
- Never add, remove or reorder `this.rng()` calls.
- Do not add, remove or move `Math.random()` calls inside gameplay functions: AIBrain.getPredictedDodgeTarget,
  Projectile.checkSplit, Boss constructor/update/shoot, Game.rollUpgradeRarity, generateUpgradeCards,
  tryRicochet, activateAbility, update, collectPowerup, die.
- Do not rename those functions, and do not add helpers that wrap `Math.random()` or `this.rng()`: the test keys
  random streams by the calling function's name.
- Put new visual randomness in render/draw/particle/effect functions or in new visual-only functions.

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
- After each batch: `cd tests/mechanics && npm ci` (first time only), then `npm test` (about 40s).
- Exit 0 = mechanics identical. Exit 1 = it prints the scenario, the game time and the fields that diverged:
  undo or fix that part before continuing. The `hint: random stream call counts` lines name the function whose
  `Math.random()` usage changed.
- If the sandbox blocks the browser or network, say so plainly; the owner will run the test via Claude Code.
- Do not commit. The owner reviews.
