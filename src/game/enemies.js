/**
 * Enemy simulation. Behaviours are resolved from a lookup table keyed by the `behavior`
 * field in src/data/enemies.js, so adding an enemy that reuses a behaviour needs no code
 * here at all, and adding a new behaviour means adding one entry to BEHAVIORS.
 */

import { createPool } from "../core/pool.js";
import { emit, EVENTS } from "../core/events.js";
import { clamp } from "../core/math.js";
import { COLORS } from "../data/balance.js";
import { ENEMIES_BY_ID } from "../data/enemies.js";
import { arena, confine } from "./arena.js";
import { enemyShots, fire } from "./projectiles.js";

function createEnemy() {
  return {
    id: "",
    behavior: "chase",
    x: 0,
    y: 0,
    prevX: 0,
    prevY: 0,
    vx: 0,
    vy: 0,
    health: 1,
    maxHealth: 1,
    speed: 0,
    contactDamage: 0,
    size: 8,
    color: COLORS.hostile,
    range: 0,
    fireRate: 0,
    bulletSpeed: 0,
    bulletDamage: 0,
    telegraph: 0,
    /** Seconds until the next shot or action. */
    cooldown: 0,
    /** Generic per-behaviour timer, meaning depends on `state`. */
    stateTime: 0,
    /** Behaviour-local state name, e.g. 'approach' | 'winding' | 'dashing'. */
    state: "",
    /** Seconds of white flash left after being hit. Read by the renderer only. */
    flash: 0,
    /** Locked dash direction, set during the wind-up. */
    aimX: 0,
    aimY: 0,
  };
}

/** @param {ReturnType<typeof createEnemy>} e */
function resetEnemy(e) {
  e.vx = 0;
  e.vy = 0;
  e.cooldown = 0;
  e.stateTime = 0;
  e.state = "";
  e.flash = 0;
  e.aimX = 0;
  e.aimY = 0;
}

export const enemies = createPool(createEnemy, resetEnemy, 128);

/** @typedef {ReturnType<typeof createEnemy>} Enemy */

/**
 * Spawns an enemy from its data definition.
 * @param {string} id
 * @param {number} x @param {number} y
 * @param {number} [healthScale] floor/room difficulty multiplier
 * @returns {Enemy|null}
 */
export function spawnEnemy(id, x, y, healthScale = 1) {
  const data = ENEMIES_BY_ID.get(id);
  if (!data) {
    // Unknown id: skip the spawn rather than crash the room.
    console.warn(`Unknown enemy id "${id}".`);
    return null;
  }
  const e = enemies.spawn();
  e.id = data.id;
  e.behavior = data.behavior;
  e.x = x;
  e.y = y;
  e.prevX = x;
  e.prevY = y;
  e.maxHealth = data.health * healthScale;
  e.health = e.maxHealth;
  e.speed = data.speed;
  e.contactDamage = data.contactDamage;
  e.size = data.size;
  e.color = data.color;
  e.range = data.range ?? 0;
  e.fireRate = data.fireRate ?? 0;
  e.bulletSpeed = data.bulletSpeed ?? 0;
  e.bulletDamage = data.bulletDamage ?? 0;
  e.telegraph = data.telegraph ?? 0;
  e.state = "approach";
  return e;
}

/**
 * Behaviour table. Each entry advances one enemy by one fixed step.
 * @type {Record<string, (e: Enemy, target: {x:number,y:number}, dt: number) => void>}
 */
const BEHAVIORS = {
  /** Straight at the player. Damage on contact. */
  chase(e, target, dt) {
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const distance = Math.hypot(dx, dy) || 1;
    e.vx = (dx / distance) * e.speed;
    e.vy = (dy / distance) * e.speed;
    e.x += e.vx * dt;
    e.y += e.vy * dt;
  },

  /** Holds its preferred range and shoots. Backs off when crowded. */
  keepDistance(e, target, dt) {
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const distance = Math.hypot(dx, dy) || 1;
    // Inside 80% of range it retreats, beyond range it closes, in between it strafes.
    const nearBand = e.range * 0.8;
    let move = 0;
    if (distance < nearBand) move = -1;
    else if (distance > e.range) move = 1;

    e.vx = (dx / distance) * e.speed * move;
    e.vy = (dy / distance) * e.speed * move;
    if (move === 0) {
      // Perpendicular drift keeps it from becoming a stationary target.
      e.vx = (-dy / distance) * e.speed * 0.5;
      e.vy = (dx / distance) * e.speed * 0.5;
    }
    e.x += e.vx * dt;
    e.y += e.vy * dt;

    e.cooldown -= dt;
    if (e.cooldown <= 0 && e.fireRate > 0) {
      e.cooldown = 1 / e.fireRate;
      fire(
        enemyShots,
        e.x,
        e.y,
        (dx / distance) * e.bulletSpeed,
        (dy / distance) * e.bulletSpeed,
        e.bulletDamage,
        6,
        COLORS.enemyBullet,
        4,
      );
    }
  },

  /**
   * Closes in, stops, telegraphs a line, then dashes along it.
   * The wind-up is the contract: the player always gets a readable warning.
   */
  charge(e, target, dt) {
    e.stateTime -= dt;
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const distance = Math.hypot(dx, dy) || 1;

    if (e.state === "approach") {
      e.vx = (dx / distance) * e.speed;
      e.vy = (dy / distance) * e.speed;
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      if (distance < e.range) {
        e.state = "winding";
        e.stateTime = e.telegraph;
        // Lock the aim now: dashing at a live target would be unfair to dodge.
        e.aimX = dx / distance;
        e.aimY = dy / distance;
      }
    } else if (e.state === "winding") {
      e.vx = 0;
      e.vy = 0;
      if (e.stateTime <= 0) {
        e.state = "dashing";
        e.stateTime = 0.45;
      }
    } else if (e.state === "dashing") {
      const dashSpeed = e.speed * 6;
      e.x += e.aimX * dashSpeed * dt;
      e.y += e.aimY * dashSpeed * dt;
      if (e.stateTime <= 0) {
        e.state = "approach";
        e.stateTime = 0;
      }
    }
  },
};

/**
 * Advances every live enemy.
 * @param {{x:number, y:number}} target
 * @param {number} dt
 */
export function updateEnemies(target, dt) {
  const items = enemies.items;
  for (let i = 0; i < enemies.count; i++) {
    const e = items[i];
    e.prevX = e.x;
    e.prevY = e.y;

    const behavior = BEHAVIORS[e.behavior] ?? BEHAVIORS.chase;
    behavior(e, target, dt);

    // Nothing may leave the arena, whatever its behaviour did.
    confine(e, e.size);
    if (e.flash > 0) e.flash = Math.max(0, e.flash - dt);
  }
  separate();
}

/**
 * Nudges overlapping enemies apart so a pack does not collapse into one square.
 * O(n²) but n is bounded by the room budget, and it runs on plain numbers.
 */
function separate() {
  const items = enemies.items;
  const count = enemies.count;
  for (let i = 0; i < count; i++) {
    const a = items[i];
    for (let j = i + 1; j < count; j++) {
      const b = items[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const minDistance = a.size + b.size;
      const distanceSq = dx * dx + dy * dy;
      if (distanceSq >= minDistance * minDistance || distanceSq === 0) continue;
      const distance = Math.sqrt(distanceSq);
      const push = (minDistance - distance) * 0.5;
      const nx = dx / distance;
      const ny = dy / distance;
      a.x -= nx * push;
      a.y -= ny * push;
      b.x += nx * push;
      b.y += ny * push;
      confine(a, a.size);
      confine(b, b.size);
    }
  }
}

/**
 * Applies damage to an enemy and releases it if it dies.
 * @param {number} index index into the pool
 * @param {number} amount
 * @param {boolean} [crit]
 * @returns {boolean} whether the enemy died
 */
export function damageEnemy(index, amount, crit = false) {
  const e = enemies.items[index];
  e.health -= amount;
  e.flash = 0.06;
  emit(EVENTS.HIT, { enemy: e, amount, crit });
  if (e.health <= 0) {
    emit(EVENTS.KILL, { x: e.x, y: e.y, color: e.color, size: e.size });
    enemies.release(index);
    return true;
  }
  return false;
}

/**
 * Finds the closest enemy within range. Returns -1 when there is nothing to shoot.
 * @param {number} x @param {number} y @param {number} range
 */
export function findNearestEnemy(x, y, range) {
  const items = enemies.items;
  let best = -1;
  let bestSq = range * range;
  for (let i = 0; i < enemies.count; i++) {
    const dx = items[i].x - x;
    const dy = items[i].y - y;
    const distanceSq = dx * dx + dy * dy;
    if (distanceSq < bestSq) {
      bestSq = distanceSq;
      best = i;
    }
  }
  return best;
}

/** Picks a spawn point just inside the arena edge, away from the player. */
export function edgeSpawnPoint(rng) {
  const inset = 24;
  const side = rng.int(0, 2);
  if (side === 0) return { x: rng.range(arena.left + inset, arena.right - inset), y: arena.top + inset };
  if (side === 1) return { x: arena.left + inset, y: rng.range(arena.top + inset, arena.bottom - inset) };
  return { x: arena.right - inset, y: rng.range(arena.top + inset, arena.bottom - inset) };
}

export function clearEnemies() {
  enemies.clear();
}

/** Clamps a health value into a sane band. Used by the simulator's invariant checks. */
export function sanitizeHealth(value, max) {
  return clamp(value, 0, max);
}
