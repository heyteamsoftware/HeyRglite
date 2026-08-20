/**
 * The rescue cruiser: an allied ship dropped into a rare "Rescata al crucero" combat room.
 * Same shape language as the player — a rectangle in the player's own colour, just longer —
 * and it fights the same way: two independent turrets, each finding its own nearest target.
 * It has its own health and takes real damage from enemy fire and enemy contact, so it can
 * actually die; nothing about the room fails if it does, it simply stops helping. Once every
 * enemy in the room is down, it jumps out through hyperspace and leaves its own reward orb
 * behind, rather than sitting there doing nothing until the player walks past it.
 */

import { enemies, findNearestEnemy } from "./enemies.js";
import { playerShots, enemyShots, fire } from "./projectiles.js";
import { COLORS } from "../data/balance.js";
import { arena } from "./arena.js";
import { emit, EVENTS } from "../core/events.js";

/** Half the mothership's own cannon cadence — same turret model, twice the rate of fire. */
const FIRE_INTERVAL = 1.1;
const RANGE = 240;
const DAMAGE = 9;
const PROJECTILE_SPEED = 260;
/** Half-extents: twice the original size, still notably longer than it is tall. */
const HALF_WIDTH = 40;
const HALF_HEIGHT = 18;
const MAX_HEALTH = 90;
/** How far out from centre each turret sits. */
const TURRET_OFFSET = 22;
/** Seconds the hyperspace departure takes, once the room is actually clear. */
export const CRUISER_DEPART_DURATION = 0.6;
/** Barely a crawl — it drifts rather than travels, staying roughly where it was dropped. */
const DRIFT_SPEED = 8;

/** @param {number} x @param {number} y */
export function createCruiser(x, y) {
  return {
    x,
    y,
    health: MAX_HEALTH,
    maxHealth: MAX_HEALTH,
    // Rotated 90° from its old broadside-on pose: it now points along the screen's width.
    facing: 0,
    alive: true,
    halfWidth: HALF_WIDTH,
    halfHeight: HALF_HEIGHT,
    flash: 0,
    // A fixed, deterministic heading for its slow drift — hashed from its own spawn point
    // rather than randomised, so a replay always sends it the same way.
    driftAngle: ((x * 13 + y * 7) % 360) * (Math.PI / 180),
    /** Two independently-aimed turrets, each tracking whatever is nearest to it. */
    turrets: [
      { offsetSide: -1, cooldown: 0, aim: -Math.PI / 2 },
      { offsetSide: 1, cooldown: 0.3, aim: -Math.PI / 2 },
    ],
    /** True once the room is clear and it is on its way out. */
    departing: false,
    departTimer: 0,
  };
}

/**
 * Calls the cruiser into the current room, from the rare orb an asteroid can drop — the same
 * ship the "Rescata al crucero" room spawns scripted, just summoned on demand instead. A
 * no-op if the room already has one (a rescue room's own cruiser, or a second orb collected
 * before the first cruiser left): there is only ever one slot for it per room.
 * @param {import('./run.js').Run} run
 */
export function triggerCruiserSupport(run) {
  const room = run.room;
  if (!room || room.cruiser?.alive) return;
  room.cruiser = createCruiser(run.player.x, run.player.y - 90);
}

/**
 * Advances the cruiser: each turret fires independently at whatever is nearest to it, and it
 * takes damage from enemy shots and enemy bodies that touch it.
 * @param {import('./run.js').Run} run
 * @param {number} dt
 */
export function updateCruiser(run, dt) {
  const cruiser = run.room?.cruiser;
  if (!cruiser || !cruiser.alive) return;

  if (cruiser.flash > 0) cruiser.flash = Math.max(0, cruiser.flash - dt);

  if (cruiser.departing) {
    cruiser.departTimer -= dt;
    if (cruiser.departTimer <= 0) cruiser.alive = false;
    return;
  }

  // Enemy bullets that touch it land in full — it has no armour or dodge, just raw health.
  for (let i = 0; i < enemyShots.count; ) {
    const shot = enemyShots.items[i];
    const dx = shot.x - cruiser.x;
    const dy = shot.y - cruiser.y;
    const reach = cruiser.halfWidth + shot.radius;
    if (dx * dx + dy * dy <= reach * reach) {
      cruiser.health -= shot.damage;
      cruiser.flash = 0.08;
      enemyShots.release(i);
      continue;
    }
    i++;
  }

  // An enemy that walks into it deals its contact damage, same as it would to the player.
  for (let i = 0; i < enemies.count; i++) {
    const e = enemies.items[i];
    const dx = e.x - cruiser.x;
    const dy = e.y - cruiser.y;
    const reach = cruiser.halfWidth + e.size;
    if (dx * dx + dy * dy <= reach * reach && e.contactDamage > 0) {
      cruiser.health -= e.contactDamage * dt;
      cruiser.flash = 0.08;
    }
  }

  if (cruiser.health <= 0) {
    cruiser.alive = false;
    emit(EVENTS.CRUISER_DEATH, { x: cruiser.x, y: cruiser.y });
    return;
  }

  // Barely a crawl — it drifts rather than travels, bouncing off the arena's own edges so it
  // never wanders into the wall or off toward the player.
  cruiser.x += Math.cos(cruiser.driftAngle) * DRIFT_SPEED * dt;
  cruiser.y += Math.sin(cruiser.driftAngle) * DRIFT_SPEED * dt;
  const margin = cruiser.halfWidth + 20;
  if (cruiser.x < arena.left + margin || cruiser.x > arena.right - margin) {
    cruiser.driftAngle = Math.PI - cruiser.driftAngle;
    cruiser.x = Math.max(arena.left + margin, Math.min(arena.right - margin, cruiser.x));
  }
  if (cruiser.y < arena.top + margin || cruiser.y > arena.bottom - margin) {
    cruiser.driftAngle = -cruiser.driftAngle;
    cruiser.y = Math.max(arena.top + margin, Math.min(arena.bottom - margin, cruiser.y));
  }

  for (const turret of cruiser.turrets) {
    turret.cooldown -= dt;
    if (turret.cooldown > 0) continue;

    const perpX = -Math.sin(cruiser.facing);
    const perpY = Math.cos(cruiser.facing);
    const tx = cruiser.x + perpX * TURRET_OFFSET * turret.offsetSide;
    const ty = cruiser.y + perpY * TURRET_OFFSET * turret.offsetSide;

    const targetIndex = findNearestEnemy(tx, ty, RANGE);
    if (targetIndex < 0) continue;

    turret.cooldown = FIRE_INTERVAL;
    const target = enemies.items[targetIndex];
    const dx = target.x - tx;
    const dy = target.y - ty;
    const distance = Math.hypot(dx, dy) || 1;
    turret.aim = Math.atan2(dy, dx);

    const shot = fire(
      playerShots,
      tx,
      ty,
      (dx / distance) * PROJECTILE_SPEED,
      (dy / distance) * PROJECTILE_SPEED,
      DAMAGE,
      RANGE / PROJECTILE_SPEED,
      COLORS.ally,
      4,
    );
    shot.originX = tx;
    shot.originY = ty;
  }
}
