/**
 * The player: a square with inertia, driven by the floating joystick.
 *
 * Positions are stored twice — current and previous — so the renderer can interpolate
 * between fixed logic steps and stay smooth on high-refresh screens.
 */

import { input, DEAD_ZONE } from "../core/input.js";
import { damp, clamp } from "../core/math.js";
import { PLAYER_BASE } from "../data/balance.js";
import { confine, arenaCenter } from "./arena.js";

export function createPlayer() {
  const center = arenaCenter();
  return {
    x: center.x,
    y: center.y,
    prevX: center.x,
    prevY: center.y,
    velocityX: 0,
    velocityY: 0,
    /** Live stats. Always rebuilt by recalcStats(), never mutated piecemeal. */
    stats: { ...PLAYER_BASE },
    health: PLAYER_BASE.maxHealth,
    invulnerableFor: 0,
    /** True while the player is still enough to fire. Drives the core risk decision. */
    isStill: true,
    /** Visual mutation layer keys, appended as abilities are acquired. */
    mutations: /** @type {string[]} */ ([]),
  };
}

/** @typedef {ReturnType<typeof createPlayer>} Player */

/**
 * Advances the player by one fixed step.
 * @param {Player} player
 * @param {number} dt
 */
export function updatePlayer(player, dt) {
  player.prevX = player.x;
  player.prevY = player.y;

  const magnitude = input.active ? input.magnitude : 0;
  // Below the dead zone the player counts as standing still, which is what enables firing.
  player.isStill = magnitude < DEAD_ZONE;

  const targetVX = player.isStill ? 0 : input.x * player.stats.speed * magnitude;
  const targetVY = player.isStill ? 0 : input.y * player.stats.speed * magnitude;

  // Exponential approach gives weight without the mushiness of a fixed acceleration.
  player.velocityX = damp(player.velocityX, targetVX, PLAYER_BASE.moveSmoothing, dt);
  player.velocityY = damp(player.velocityY, targetVY, PLAYER_BASE.moveSmoothing, dt);

  player.x += player.velocityX * dt;
  player.y += player.velocityY * dt;
  confine(player, player.stats.size);

  if (player.invulnerableFor > 0) {
    player.invulnerableFor = Math.max(0, player.invulnerableFor - dt);
  }
}

/**
 * Applies damage, respecting invulnerability frames.
 * @param {Player} player
 * @param {number} amount
 * @returns {boolean} whether the hit landed
 */
export function damagePlayer(player, amount) {
  if (player.invulnerableFor > 0 || amount <= 0) return false;
  player.health = clamp(player.health - amount, 0, player.stats.maxHealth);
  player.invulnerableFor = PLAYER_BASE.invulnerability;
  return true;
}
