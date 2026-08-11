/**
 * A run: everything that lives and dies with one expedition.
 *
 * Phase 2 keeps a single endless arena so combat can be felt and tuned in isolation.
 * Phase 3 replaces the spawner here with real rooms, doors and waves.
 */

import { Rng } from "../core/rng.js";
import { clearListeners, emit, EVENTS } from "../core/events.js";
import { createPlayer, updatePlayer } from "./player.js";
import { updateAutoFire, updateCombat } from "./combat.js";
import { clearProjectiles } from "./projectiles.js";
import {
  clearEnemies,
  enemies,
  spawnEnemy,
  edgeSpawnPoint,
  updateEnemies,
} from "./enemies.js";
import { ENEMIES } from "../data/enemies.js";

/** @param {number} [seed] */
export function createRun(seed) {
  // Every run is reproducible from its seed, which is what lets the QA simulator report a
  // failing seed instead of an unreproducible crash.
  const rng = new Rng(seed);

  clearListeners();
  clearEnemies();
  clearProjectiles();

  return {
    rng,
    player: createPlayer(),
    weapon: { cooldown: 0 },
    /** Seconds elapsed in this run. */
    time: 0,
    kills: 0,
    /** Seconds until the next spawn. */
    spawnTimer: 1.2,
    over: false,
  };
}

/** @typedef {ReturnType<typeof createRun>} Run */

/**
 * Advances the run by one fixed step.
 * @param {Run} run
 * @param {number} dt
 */
export function updateRun(run, dt) {
  if (run.over) return;

  run.time += dt;
  updatePlayer(run.player, dt);
  updateSpawning(run, dt);

  // Enemies read the player's position after it has moved this step, so they never chase
  // a stale target.
  updateEnemies(run.player, dt);
  updateAutoFire(run.player, dt, run.rng.next, run.weapon);
  run.kills += updateCombat(run.player, dt);

  emit(EVENTS.TICK, { run, dt });

  if (run.player.health <= 0) {
    run.over = true;
    emit(EVENTS.DEATH, { run });
  }
}

/**
 * Difficulty ramp for the phase 2 sandbox: spawns get faster and enemies tougher with time,
 * capped so the arena stays readable.
 * @param {Run} run @param {number} dt
 */
function updateSpawning(run, dt) {
  const MAX_ALIVE = 40;
  run.spawnTimer -= dt;
  if (run.spawnTimer > 0 || enemies.count >= MAX_ALIVE) return;

  const minutes = run.time / 60;
  const interval = Math.max(0.35, 1.4 - minutes * 0.45);
  run.spawnTimer = interval;

  // Tougher archetypes unlock as the run goes on rather than all at once.
  const unlocked = Math.min(ENEMIES.length, 2 + Math.floor(run.time / 25));
  const data = ENEMIES[run.rng.int(0, unlocked - 1)];
  const point = edgeSpawnPoint(run.rng);
  spawnEnemy(data.id, point.x, point.y, 1 + minutes * 0.35);
}
