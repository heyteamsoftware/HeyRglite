/**
 * Projectiles for both sides, kept in two pools so collision checks never have to test
 * friend against friend.
 */

import { createPool } from "../core/pool.js";
import { arena } from "./arena.js";

/** Builds one projectile with a stable shape, so the JIT keeps it monomorphic. */
function createProjectile() {
  return {
    x: 0,
    y: 0,
    prevX: 0,
    prevY: 0,
    vx: 0,
    vy: 0,
    damage: 0,
    radius: 3,
    life: 0,
    /** Remaining enemies this shot can pass through. Raised by the piercing ability. */
    pierce: 0,
    crit: false,
    color: "#4de2ff",
  };
}

/** @param {ReturnType<typeof createProjectile>} p */
function resetProjectile(p) {
  p.x = 0;
  p.y = 0;
  p.prevX = 0;
  p.prevY = 0;
  p.vx = 0;
  p.vy = 0;
  p.damage = 0;
  p.radius = 3;
  p.life = 0;
  p.pierce = 0;
  p.crit = false;
  p.color = "#4de2ff";
}

export const playerShots = createPool(createProjectile, resetProjectile, 128);
export const enemyShots = createPool(createProjectile, resetProjectile, 256);

/** @typedef {ReturnType<typeof createProjectile>} Projectile */

/**
 * @param {ReturnType<typeof createPool<Projectile>>} pool
 * @param {number} x @param {number} y
 * @param {number} vx @param {number} vy
 * @param {number} damage @param {number} life seconds before it expires
 * @param {string} color @param {number} [radius]
 * @returns {Projectile}
 */
export function fire(pool, x, y, vx, vy, damage, life, color, radius = 3) {
  const p = pool.spawn();
  p.x = x;
  p.y = y;
  p.prevX = x;
  p.prevY = y;
  p.vx = vx;
  p.vy = vy;
  p.damage = damage;
  p.life = life;
  p.color = color;
  p.radius = radius;
  return p;
}

/**
 * Moves a pool and releases anything expired or out of bounds.
 * @param {ReturnType<typeof createPool<Projectile>>} pool
 * @param {number} dt
 */
export function updateProjectiles(pool, dt) {
  const items = pool.items;
  for (let i = 0; i < pool.count; ) {
    const p = items[i];
    p.prevX = p.x;
    p.prevY = p.y;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.life -= dt;

    const outside =
      p.x < arena.left - 20 ||
      p.x > arena.right + 20 ||
      p.y < arena.top - 20 ||
      p.y > arena.bottom + 20;

    if (p.life <= 0 || outside) {
      // Swap-remove puts a new projectile at this index, so do not advance.
      pool.release(i);
    } else {
      i++;
    }
  }
}

/** Empties both pools. Called on room reset and on death. */
export function clearProjectiles() {
  playerShots.clear();
  enemyShots.clear();
}
