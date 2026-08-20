/**
 * Drifting asteroids: a rare, passive hazard that has nothing to do with the room's own
 * waves. One occasionally floats in from an edge, crosses the arena in a straight line at a
 * constant drift, and either exits the far side or gets shot — which breaks it into two
 * smaller ones, Asteroids-style, down to a tier that just vanishes. An enemy that blunders
 * into one dies on contact, same as flying into anything else solid — including a mothership,
 * which is just another (much bigger) entry in the same enemy pool. A boss is its own separate
 * system with real health rather than a one-hit kill, so it takes a solid chunk of damage
 * instead of dying outright.
 */

import { createPool } from "../core/pool.js";
import { arena } from "./arena.js";
import { enemies, damageEnemy } from "./enemies.js";
import { damageBoss } from "./bosses.js";
import { dropPickup } from "./pickups.js";
import { emit, EVENTS } from "../core/events.js";

/** Radius per tier, largest first. Splitting always steps down one tier. */
const TIER_RADIUS = [26, 16, 9];
/** How much of a boss's max health a full-size asteroid takes off on contact, by tier. */
const BOSS_HIT_FRACTION = [0.035, 0.022, 0.012];

/** Roughly how often one drifts in, before snapping onto the beat grid via the caller. */
const SPAWN_INTERVAL_RANGE = [22, 38];

/** Healing dropped the moment the original rock first cracks, and again once every last
 * fragment of it — root and all splits — is gone. Two separate small rewards, not one big one. */
const METEOR_FIRST_BREAK_HEAL = 4;
const METEOR_CLEARED_HEAL = 6;

/** One break in twenty calls in the ally squad instead — checked on every single break, not
 *  just a lineage's last one, so it can come from cracking the original rock or any split.
 *  Was 0.1, but with several breaks per asteroid lineage that made the orb show up too often. */
const ALLY_CALL_CHANCE = 0.05;

/** Much rarer than the ally squad's own orb — a full cruiser is a far bigger reward than a
 *  three-ship sweep, so it needs to feel like a genuine rare find, not a common top-up. */
const CRUISER_CALL_CHANCE = 0.012;

/** Silhouettes get real variety: each asteroid rolls its own corner count and jaggedness. */
const SHAPE_SIDES_RANGE = [6, 11];

function createAsteroid() {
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
    /** How many corners this particular rock's silhouette has — see scene.js's renderer. */
    sides: 8,
    /** Shared by a meteor and every fragment it ever splits into — see `lineageAlive`. */
    rootId: 0,
  };
}

function resetAsteroid(a) {
  a.vx = 0;
  a.vy = 0;
  a.spin = 0;
}

export const asteroids = createPool(createAsteroid, resetAsteroid, 6);

let spawnTimer = SPAWN_INTERVAL_RANGE[0];
let nextRootId = 1;
/** Fragments still alive per meteor lineage. Reaching 0 is "the whole meteor is gone". */
const lineageAlive = new Map();

/** Resets the drift scheduler and clears anything in flight. Call on every room entry. */
export function resetAsteroids() {
  asteroids.clear();
  spawnTimer = SPAWN_INTERVAL_RANGE[0];
  lineageAlive.clear();
}

/**
 * Advances every asteroid, spawns a new one on schedule, and damages whatever it touches —
 * any regular enemy (a mothership included, since it's just a big entry in the same pool)
 * outright, or the room's boss for a real chunk of its health.
 * @param {import('../core/rng.js').Rng} rng
 * @param {number} dt
 * @param {import('../game/bosses.js').Boss|null} [boss]
 */
export function updateAsteroids(rng, dt, boss = null) {
  spawnTimer -= dt;
  if (spawnTimer <= 0) {
    spawnTimer = rng.range(SPAWN_INTERVAL_RANGE[0], SPAWN_INTERVAL_RANGE[1]);
    spawnAsteroid(rng);
  }

  for (let i = 0; i < asteroids.count; ) {
    const a = asteroids.items[i];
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
      asteroids.release(i);
      continue;
    }

    // The *nearest* overlapping enemy, not just the first one the pool happens to list —
    // otherwise a mothership or boss surrounded by its own spawned swarmlings would never
    // actually get hit, since some tiny escort sitting anywhere in the array would always
    // intercept the contact first. A tumbling rock plausibly hits whatever it's actually
    // closest to, not whatever spawned first.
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

    // The boss competes on the same "nearest" basis, so a rock drifting past an unshielded
    // boss standing in front of its own minions still hits the boss if it's actually closer.
    if (boss && !boss.dead) {
      const reach = a.radius + boss.radius;
      const dx = boss.x - a.x;
      const dy = boss.y - a.y;
      const distSq = dx * dx + dy * dy;
      if (distSq <= reach * reach && (closestIndex < 0 || distSq < closestDistSq)) {
        const fraction = BOSS_HIT_FRACTION[Math.min(a.tier, BOSS_HIT_FRACTION.length - 1)];
        const justDied = damageBoss(boss, boss.maxHealth * fraction, a.x, a.y, rng);
        if (justDied) {
          emit(EVENTS.BOSS_DEATH, { x: boss.x, y: boss.y, color: boss.color, radius: boss.radius });
        }
        destroyAsteroid(a, rng);
        asteroids.release(i);
        continue;
      }
    }

    if (closestIndex >= 0) {
      // The asteroid itself takes the same one step down in tier that a player shot would
      // cause, so ramming into the room's rock is a real, if clumsy, way to clear one out.
      damageEnemy(closestIndex, enemies.items[closestIndex].maxHealth, false, a.x, a.y);
      destroyAsteroid(a, rng);
      asteroids.release(i);
      continue;
    }

    i++;
  }
}

/** Spawns one large asteroid drifting in from a random edge, aimed roughly across the arena. */
function spawnAsteroid(rng) {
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
  const speed = rng.range(18, 34);

  const a = asteroids.spawn();
  a.x = x;
  a.y = y;
  a.vx = Math.cos(angle) * speed;
  a.vy = Math.sin(angle) * speed;
  a.radius = radius;
  a.tier = 0;
  a.spin = rng.range(0, Math.PI * 2);
  a.spinSpeed = rng.range(-0.6, 0.6);
  a.seed = rng.range(0, 1000);
  a.sides = rng.int(SHAPE_SIDES_RANGE[0], SHAPE_SIDES_RANGE[1]);
  a.rootId = nextRootId++;
  lineageAlive.set(a.rootId, 1);
}

/**
 * Breaks one asteroid into two smaller ones at the next tier down, kicked apart sideways from
 * its own travel direction — or just gone, once it was already the smallest tier. Either way
 * tracks whether that was the last fragment of its original meteor, and drops a heal orb
 * right there the moment the whole thing — root and every split — is finally gone.
 * @param {ReturnType<typeof createAsteroid>} a
 * @param {import('../core/rng.js').Rng} rng
 */
function destroyAsteroid(a, rng) {
  const nextTier = a.tier + 1;
  let alive = (lineageAlive.get(a.rootId) ?? 1) - 1;

  // The original rock cracking for the first time is its own small reward — a root asteroid
  // exists exactly once per lineage, so this fires exactly once, whatever breaks it (a shot
  // or an enemy blundering into it).
  if (a.tier === 0) dropPickup("heal", a.x, a.y, METEOR_FIRST_BREAK_HEAL, rng.next);

  // Any single break — root or fragment — has its own independent shot at calling the ally
  // squad in, on top of whatever heal drop it also produces.
  if (rng.chance(ALLY_CALL_CHANCE)) dropPickup("allyCall", a.x, a.y, 0, rng.next);
  // A rarer, independent roll for the cruiser — checked separately rather than as a tier
  // above the ally squad's own orb, so a single break can (rarely) offer both at once.
  if (rng.chance(CRUISER_CALL_CHANCE)) dropPickup("cruiserCall", a.x, a.y, 0, rng.next);

  if (nextTier < TIER_RADIUS.length) {
    const baseAngle = Math.atan2(a.vy, a.vx) || rng.range(0, Math.PI * 2);
    const speed = Math.hypot(a.vx, a.vy) || 20;
    for (const sign of [-1, 1]) {
      const angle = baseAngle + sign * rng.range(0.6, 1.3);
      const child = asteroids.spawn();
      child.x = a.x;
      child.y = a.y;
      child.vx = Math.cos(angle) * speed * 1.3;
      child.vy = Math.sin(angle) * speed * 1.3;
      child.radius = TIER_RADIUS[nextTier];
      child.tier = nextTier;
      child.spin = rng.range(0, Math.PI * 2);
      child.spinSpeed = rng.range(-1, 1);
      child.seed = rng.range(0, 1000);
      child.sides = rng.int(SHAPE_SIDES_RANGE[0], SHAPE_SIDES_RANGE[1]);
      child.rootId = a.rootId;
    }
    alive += 2;
  }

  if (alive <= 0) {
    lineageAlive.delete(a.rootId);
    dropPickup("heal", a.x, a.y, METEOR_CLEARED_HEAL, rng.next);
  } else {
    lineageAlive.set(a.rootId, alive);
  }
}

/**
 * Called when a player shot hits an asteroid: breaks it apart (or removes it outright at the
 * smallest tier) and reports whether it was actually hit, for the caller's own shot-consuming
 * logic.
 * @param {number} index index into the pool
 * @param {import('../core/rng.js').Rng} rng
 */
export function hitAsteroid(index, rng) {
  const a = asteroids.items[index];
  destroyAsteroid(a, rng);
  asteroids.release(index);
}
