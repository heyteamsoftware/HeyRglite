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
    /** Wall bounces left. */
    bounce: 0,
    /** 0..1 steering strength toward the nearest enemy. */
    homing: 0,
    /** Whether it returns to the player once its outbound life is spent. */
    boomerang: false,
    returning: false,
    /** Where it was fired from, so a boomerang knows where home is. */
    originX: 0,
    originY: 0,
    /** Enemies already hit, so a piercing shot cannot hit the same one twice. */
    hitList: /** @type {any[]} */ ([]),
    crit: false,
    /** Effective-dt multiplier from a time-warp field, recomputed fresh every frame. 1 outside one. */
    slow: 1,
    color: "#4de2ff",
    /** Per-shot blast radius on impact, 0 for an ordinary bullet. Distinct from the player's
     * own `explosionRadius` stat — used by sources (like the bomber-role companion) whose
     * shots explode regardless of whether the run's build ever picked Detonacion. */
    blastRadius: 0,
    /** Proximity-fuse sensing range, 0 for an ordinary bullet — a shot with this set counts an
     * enemy as hit once it's merely this close, not only on a literal hitbox overlap. Mina
     * Sismica's own slow charges are the only thing that sets it; see fireVolley(). */
    proximityRadius: 0,
    /** Estrella Fugaz only: true while this shot is still gaining size and damage the longer
     * it's been travelling — see GROW_RATE in updateProjectiles(). Never true for anything
     * else, and turns itself off the instant the shot lands (see landHit()'s own reset via
     * hitList — a comet that pierces keeps growing between hits, one that doesn't simply
     * expires still growing). */
    growing: false,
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
  p.bounce = 0;
  p.homing = 0;
  p.boomerang = false;
  p.returning = false;
  p.originX = 0;
  p.originY = 0;
  // Reused in place rather than replaced, so recycling a projectile allocates nothing.
  p.hitList.length = 0;
  p.crit = false;
  p.color = "#4de2ff";
  p.blastRadius = 0;
  p.proximityRadius = 0;
  p.slow = 1;
  p.growing = false;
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
 *
 * Homing, bouncing and boomerang behaviour live here rather than in the ability data,
 * because they are properties of how a projectile travels, not of what it does on impact.
 * @param {ReturnType<typeof createPool<Projectile>>} pool
 * @param {number} dt
 * @param {import('./abilities.js').Stats} [stats] present for player shots only
 * @param {{items:any[], count:number}} [targets] enemies, for homing
 */
/** Estrella Fugaz's own growth rates — tuned so a shot travelling its full ~500-unit range
 *  (a couple of seconds in the air) roughly doubles in both size and damage by the time it
 *  lands, without a nearly-instant point-blank hit gaining anything worth mentioning. */
const GROW_RADIUS_PER_SEC = 5;
const GROW_DAMAGE_PER_SEC = 0.55;

export function updateProjectiles(pool, dt, stats, targets) {
  const items = pool.items;
  for (let i = 0; i < pool.count; ) {
    const p = items[i];
    p.prevX = p.x;
    p.prevY = p.y;

    const effectiveDt = dt * p.slow;
    if (p.homing > 0 && targets) steer(p, targets, effectiveDt);

    p.x += p.vx * effectiveDt;
    p.y += p.vy * effectiveDt;
    p.life -= effectiveDt;

    // Estrella Fugaz: both size and damage climb the longer it's been in flight, so a shot
    // fired from far away actually lands harder than one taken at point-blank range — the
    // opposite incentive from every other weapon in the game. `stats.cometGrowth` (1 for the
    // base weapon, higher once its Mk. II is owned) is the only thing that makes the Mk. II's
    // own "grows faster" a real effect rather than a cosmetic-only claim.
    if (p.growing) {
      const growth = stats?.cometGrowth || 1;
      p.radius += GROW_RADIUS_PER_SEC * growth * effectiveDt;
      p.damage *= 1 + GROW_DAMAGE_PER_SEC * growth * effectiveDt;
    }

    if (p.bounce > 0) reflect(p);

    // A boomerang turns around instead of expiring, and only dies once it is home again.
    if (p.boomerang && p.life <= 0 && !p.returning) {
      p.returning = true;
      p.life = 3;
      // Coming back it may hit the same enemies again, which is the point of the weapon.
      p.hitList.length = 0;
    }
    if (p.returning) {
      const dx = p.originX - p.x;
      const dy = p.originY - p.y;
      const distance = Math.hypot(dx, dy) || 1;
      const speed = Math.hypot(p.vx, p.vy) || 1;
      p.vx = (dx / distance) * speed;
      p.vy = (dy / distance) * speed;
      if (distance < 14) {
        pool.release(i);
        continue;
      }
    }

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

/**
 * Steers a homing shot toward the nearest enemy, preserving its speed so homing never
 * doubles as a speed buff.
 * @param {Projectile} p @param {{items:any[], count:number}} targets @param {number} dt
 */
function steer(p, targets, dt) {
  let bestIndex = -1;
  let bestSq = Infinity;
  for (let i = 0; i < targets.count; i++) {
    const dx = targets.items[i].x - p.x;
    const dy = targets.items[i].y - p.y;
    const distSq = dx * dx + dy * dy;
    if (distSq < bestSq) {
      bestSq = distSq;
      bestIndex = i;
    }
  }
  if (bestIndex < 0) return;

  const target = targets.items[bestIndex];
  const speed = Math.hypot(p.vx, p.vy) || 1;
  const dx = target.x - p.x;
  const dy = target.y - p.y;
  const distance = Math.hypot(dx, dy) || 1;

  const blend = Math.min(1, p.homing * dt * 6);
  const nx = p.vx / speed + (dx / distance - p.vx / speed) * blend;
  const ny = p.vy / speed + (dy / distance - p.vy / speed) * blend;
  const length = Math.hypot(nx, ny) || 1;
  p.vx = (nx / length) * speed;
  p.vy = (ny / length) * speed;
}

/** Bounces a shot off the arena walls, spending one bounce per reflection. */
function reflect(p) {
  let bounced = false;
  if (p.x < arena.left + p.radius) {
    p.x = arena.left + p.radius;
    p.vx = Math.abs(p.vx);
    bounced = true;
  } else if (p.x > arena.right - p.radius) {
    p.x = arena.right - p.radius;
    p.vx = -Math.abs(p.vx);
    bounced = true;
  }
  if (p.y < arena.top + p.radius) {
    p.y = arena.top + p.radius;
    p.vy = Math.abs(p.vy);
    bounced = true;
  } else if (p.y > arena.bottom - p.radius) {
    p.y = arena.bottom - p.radius;
    p.vy = -Math.abs(p.vy);
    bounced = true;
  }
  if (bounced) {
    p.bounce--;
    // A bounced shot gets a fresh lease, or it would die the moment it turns around.
    p.life = Math.max(p.life, 0.6);
    p.hitList.length = 0;
  }
}

/** Empties both pools. Called on room reset and on death. */
export function clearProjectiles() {
  playerShots.clear();
  enemyShots.clear();
}

/** Clears enemy fire only. Used when a room's last enemy dies, leaving nothing to dodge. */
export function clearEnemyShots() {
  enemyShots.clear();
}
