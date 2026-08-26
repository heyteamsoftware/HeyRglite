/**
 * The asteroid field room: a themed combat room where rocks never stop coming in from every
 * side for the room's whole length, on top of its own (light) enemy wave pool. A separate pool
 * from the ordinary rare drifting asteroid in asteroids.js — these never drop loot, split three
 * tiers deep (huge -> 4 medium -> 2 small, rather than always 2), and spawn continuously
 * instead of once every 20-40s. The room's *own* rare asteroid spawner (asteroids.js) keeps
 * running underneath exactly as it always does, loot included — this is a second, denser layer
 * on top of it, not a replacement for it.
 */

import { createPool } from "../core/pool.js";
import { arena } from "./arena.js";
import { enemies, damageEnemy } from "./enemies.js";

/** Radius per tier: huge, medium, small. */
const TIER_RADIUS = [42, 24, 13];
/** How many pieces each tier breaks into — huge shatters into 4, medium into 2, small is gone. */
const TIER_SPLIT = [4, 2];
/** A new huge rock arrives this often, from the moment the room is entered. Both ends trimmed
 *  10% shorter than the original [1.4, 2.6] — a shorter wait between spawns means roughly 10%
 *  more rocks pass through the field over the room's own length. */
const SPAWN_INTERVAL_RANGE = [1.26, 2.34];
/** Silhouette variety, same language as the ordinary asteroid pool. */
const SHAPE_SIDES_RANGE = [6, 11];

function createFieldAsteroid() {
  return {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    radius: TIER_RADIUS[0],
    tier: 0,
    spin: 0,
    spinSpeed: 0,
    seed: 0,
    sides: 8,
  };
}

function resetFieldAsteroid(a) {
  a.vx = 0;
  a.vy = 0;
  a.spin = 0;
}

export const fieldAsteroids = createPool(createFieldAsteroid, resetFieldAsteroid, 60);

let spawnTimer = 0;

/** Resets the field's own spawner. Call whenever an asteroid-field room is entered. */
export function resetAsteroidField() {
  fieldAsteroids.clear();
  spawnTimer = 0.6;
}

/**
 * Advances every field asteroid, spawns new ones on schedule, and damages whatever it touches
 * — an enemy dies outright, same as the ordinary pool.
 * @param {import('../core/rng.js').Rng} rng
 * @param {number} dt
 * @param {boolean} [spawning] false once the room has cleared — whatever is already in flight
 *   keeps moving and stays destructible, but no new rock starts.
 */
export function updateAsteroidField(rng, dt, spawning = true) {
  if (spawning) {
    spawnTimer -= dt;
    if (spawnTimer <= 0) {
      spawnTimer = rng.range(SPAWN_INTERVAL_RANGE[0], SPAWN_INTERVAL_RANGE[1]);
      spawnFieldAsteroid(rng);
    }
  }

  for (let i = 0; i < fieldAsteroids.count; ) {
    const a = fieldAsteroids.items[i];
    a.x += a.vx * dt;
    a.y += a.vy * dt;
    a.spin += a.spinSpeed * dt;

    const margin = a.radius + 40;
    const outside =
      a.x < arena.left - margin ||
      a.x > arena.right + margin ||
      a.y < arena.top - margin ||
      a.y > arena.bottom + margin;
    if (outside) {
      fieldAsteroids.release(i);
      continue;
    }

    let closestIndex = -1;
    let closestDistSq = Infinity;
    for (let e = 0; e < enemies.count; e++) {
      const enemy = enemies.items[e];
      const reach = a.radius + enemy.size;
      const dx = enemy.x - a.x;
      const dy = enemy.y - a.y;
      const distSq = dx * dx + dy * dy;
      if (distSq <= reach * reach && distSq < closestDistSq) {
        closestDistSq = distSq;
        closestIndex = e;
      }
    }

    if (closestIndex >= 0) {
      damageEnemy(closestIndex, enemies.items[closestIndex].maxHealth, false, a.x, a.y);
      breakFieldAsteroid(a, rng);
      fieldAsteroids.release(i);
      continue;
    }

    i++;
  }
}

/** Spawns one huge field asteroid drifting in from a random edge, aimed across the arena. */
function spawnFieldAsteroid(rng) {
  const side = rng.int(0, 3);
  const radius = TIER_RADIUS[0];
  let x, y;
  if (side === 0) {
    x = arena.left - radius;
    y = rng.range(arena.top + 40, arena.bottom - 40);
  } else if (side === 1) {
    x = arena.right + radius;
    y = rng.range(arena.top + 40, arena.bottom - 40);
  } else if (side === 2) {
    x = rng.range(arena.left + 40, arena.right - 40);
    y = arena.top - radius;
  } else {
    x = rng.range(arena.left + 40, arena.right - 40);
    y = arena.bottom + radius;
  }

  const targetX = rng.range(arena.left + 60, arena.right - 60);
  const targetY = rng.range(arena.top + 60, arena.bottom - 60);
  const angle = Math.atan2(targetY - y, targetX - x);
  const speed = rng.range(24, 42);

  const a = fieldAsteroids.spawn();
  a.x = x;
  a.y = y;
  a.vx = Math.cos(angle) * speed;
  a.vy = Math.sin(angle) * speed;
  a.radius = radius;
  a.tier = 0;
  a.spin = rng.range(0, Math.PI * 2);
  a.spinSpeed = rng.range(-0.8, 0.8);
  a.seed = rng.range(0, 1000);
  a.sides = rng.int(SHAPE_SIDES_RANGE[0], SHAPE_SIDES_RANGE[1]);
}

/**
 * Breaks one field asteroid into its own tier's split count — huge into 4, medium into 2,
 * small just gone. Never drops anything: these are hazard, not loot.
 * @param {ReturnType<typeof createFieldAsteroid>} a
 * @param {import('../core/rng.js').Rng} rng
 */
function breakFieldAsteroid(a, rng) {
  const nextTier = a.tier + 1;
  const splitCount = TIER_SPLIT[a.tier];
  if (!splitCount || nextTier >= TIER_RADIUS.length) return;

  const baseAngle = Math.atan2(a.vy, a.vx) || rng.range(0, Math.PI * 2);
  const speed = Math.hypot(a.vx, a.vy) || 26;
  for (let i = 0; i < splitCount; i++) {
    const angle = baseAngle + (i / splitCount) * Math.PI * 2 + rng.range(-0.3, 0.3);
    const child = fieldAsteroids.spawn();
    child.x = a.x;
    child.y = a.y;
    child.vx = Math.cos(angle) * speed * 1.2;
    child.vy = Math.sin(angle) * speed * 1.2;
    child.radius = TIER_RADIUS[nextTier];
    child.tier = nextTier;
    child.spin = rng.range(0, Math.PI * 2);
    child.spinSpeed = rng.range(-1.2, 1.2);
    child.seed = rng.range(0, 1000);
    child.sides = rng.int(SHAPE_SIDES_RANGE[0], SHAPE_SIDES_RANGE[1]);
  }
}

/**
 * Called when a player shot (or anything else that destroys asteroids) hits a field asteroid.
 * @param {number} index @param {import('../core/rng.js').Rng} rng
 */
export function hitFieldAsteroid(index, rng) {
  const a = fieldAsteroids.items[index];
  breakFieldAsteroid(a, rng);
  fieldAsteroids.release(index);
}
