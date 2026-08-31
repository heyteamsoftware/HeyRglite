/**
 * The player: a square with inertia, driven by the floating joystick.
 *
 * Positions are stored twice — current and previous — so the renderer can interpolate
 * between fixed logic steps and stay smooth on high-refresh screens.
 */

import { emit, EVENTS } from "../core/events.js";
import { input, DEAD_ZONE } from "../core/input.js";
import { damp, clamp } from "../core/math.js";
import { PLAYER_BASE } from "../data/balance.js";
import { confine, arenaCenter } from "./arena.js";
import { createStats } from "./abilities.js";

/** Speed multiplier while the autopilot is sweeping a cleared room toward the exit. */
const AUTOPILOT_SPEED_MULTIPLIER = 3;

export function createPlayer() {
  const center = arenaCenter();
  return {
    x: center.x,
    y: center.y,
    prevX: center.x,
    prevY: center.y,
    velocityX: 0,
    velocityY: 0,
    /** A physics impulse from a strong explosion, layered on top of ordinary movement and
     * bled off by friction — see updatePlayer()'s own knockback step. */
    knockX: 0,
    knockY: 0,
    /** Seconds since the current room was actually entered — feeds Andanada Inicial's own
     * opening-window bonus. Reset by enterRoom() in run.js. */
    roomTime: 0,
    /** Live stats. Always rebuilt by recalcStats(), never mutated piecemeal. */
    stats: createStats(),
    health: PLAYER_BASE.maxHealth,
    /** Absorbs damage before health. Recharges when out of combat. */
    shield: 0,
    /** Seconds since the last hit, used to gate shield recharge. */
    sinceHit: 0,
    /** Revives left this run, consumed automatically on lethal damage. */
    revivesLeft: 0,
    invulnerableFor: 0,
    /** Seconds left on the soft green glow a heal pickup leaves around the hull — purely
     *  visual, see the HEAL handler in feedback.js and drawPlayer() in scene.js. */
    healGlowFor: 0,
    /** Distance travelled recently, feeding the Momentum ability. */
    momentum: 0,
    /** Seconds spent standing still, feeding Steady Aim. */
    stillTime: 0,
    /** True while the player is still enough to fire. Drives the core risk decision. */
    isStill: true,
    /** Visual mutation layer keys, appended as abilities are acquired. */
    mutations: /** @type {string[]} */ ([]),
    /**
     * Star power: kills banked toward the next activation, and how long the current one has
     * left. While it is up the player cannot be hurt and kills whatever they touch, so it is
     * deliberately charged by play rather than handed out on a timer.
     */
    starCharge: 0,
    starActive: 0,
    /** Seconds left on the deflector field that throws enemy fire back. */
    reflectFor: 0,
    /**
     * Unit vector toward the last actual firing target. Holds between shots (a lull with
     * nothing in range does not snap it back to some default), so the renderer's turret has
     * a real direction to point at instead of only moving the instant a shot leaves.
     */
    aimX: 0,
    aimY: -1,
    /** Movement multiplier from a nearby temporal-distortion elite. 1 outside any aura. */
    auraSlow: 1,
    /** El bufon's current speed share, 1 outside that ability. */
    jesterSpeedMult: 1,
  };
}

/** @typedef {ReturnType<typeof createPlayer>} Player */

/**
 * Advances the player by one fixed step.
 *
 * The finger always wins. An auto-target only steers while no one is touching the screen,
 * so taking control back is simply a matter of touching it.
 * @param {Player} player
 * @param {number} dt
 * @param {{x:number, y:number}|null} [autoTarget] where to walk when unattended
 */
export function updatePlayer(player, dt, autoTarget = null) {
  player.prevX = player.x;
  player.prevY = player.y;
  player.roomTime += dt;

  let dirX = 0;
  let dirY = 0;
  let magnitude = 0;
  // The autopilot sweep after a room is cleared has nothing left to fight and nothing left
  // to dodge, so lingering at combat speed to mop up a coin in the far corner is just dead
  // time. It moves at a sprint instead; the finger overrides it instantly regardless.
  let speedMultiplier = 1;

  if (input.active) {
    dirX = input.x;
    dirY = input.y;
    magnitude = input.magnitude;
  } else if (autoTarget) {
    const dx = autoTarget.x - player.x;
    const dy = autoTarget.y - player.y;
    const distance = Math.hypot(dx, dy);
    if (distance > 2) {
      dirX = dx / distance;
      dirY = dy / distance;
      // Ease down over the last stretch so it settles on the spot instead of overshooting
      // and jittering back and forth around it.
      magnitude = Math.min(1, distance / 40);
      speedMultiplier = AUTOPILOT_SPEED_MULTIPLIER;
    }
  }

  // Below the dead zone the player counts as standing still, which is what enables firing.
  player.isStill = magnitude < DEAD_ZONE;

  // Star power makes the player faster as well as untouchable: the fantasy is barrelling
  // straight through a room, and that falls flat at walking pace.
  const speedBoost = player.starActive > 0 ? player.stats.starSpeed : 1;
  const moveSpeed = player.stats.speed * speedBoost * player.auraSlow * player.jesterSpeedMult;

  const targetVX = player.isStill ? 0 : dirX * moveSpeed * speedMultiplier * magnitude;
  const targetVY = player.isStill ? 0 : dirY * moveSpeed * speedMultiplier * magnitude;

  // Exponential approach gives weight without the mushiness of a fixed acceleration.
  player.velocityX = damp(player.velocityX, targetVX, PLAYER_BASE.moveSmoothing, dt);
  player.velocityY = damp(player.velocityY, targetVY, PLAYER_BASE.moveSmoothing, dt);

  player.x += player.velocityX * dt;
  player.y += player.velocityY * dt;

  // A strong explosion's own shove — additive on top of ordinary movement, bled off by
  // friction rather than steered anywhere. See combat.js's explode().
  if (player.knockX !== 0 || player.knockY !== 0) {
    player.x += player.knockX * dt;
    player.y += player.knockY * dt;
    const decay = Math.max(0, 1 - 8 * dt);
    player.knockX *= decay;
    player.knockY *= decay;
    if (Math.abs(player.knockX) < 2) player.knockX = 0;
    if (Math.abs(player.knockY) < 2) player.knockY = 0;
  }

  confine(player, player.stats.size);

  if (player.invulnerableFor > 0) {
    player.invulnerableFor = Math.max(0, player.invulnerableFor - dt);
  }
  if (player.healGlowFor > 0) {
    player.healGlowFor = Math.max(0, player.healGlowFor - dt);
  }
  if (player.reflectFor > 0) {
    player.reflectFor = Math.max(0, player.reflectFor - dt);
  }
  if (player.starActive > 0) {
    player.starActive = Math.max(0, player.starActive - dt);
    // Held rather than merely re-granted each step: damagePlayer() checks this one field, so
    // keeping it topped up is what makes the whole window airtight.
    player.invulnerableFor = Math.max(player.invulnerableFor, player.starActive);
    if (player.starActive <= 0) emit(EVENTS.STAR_END, { x: player.x, y: player.y });
  }

  // Conditional-damage trackers. Momentum builds while moving, Steady Aim while still, and
  // both decay, so neither can be banked and spent later.
  const stats = player.stats;
  if (player.isStill) {
    player.stillTime = Math.min(3, player.stillTime + dt);
    player.momentum = Math.max(0, player.momentum - dt * 1.5);
  } else {
    player.momentum = Math.min(3, player.momentum + dt);
    player.stillTime = Math.max(0, player.stillTime - dt * 1.5);
  }

  if (stats.regen > 0 && player.health < stats.maxHealth) {
    player.health = Math.min(stats.maxHealth, player.health + stats.regen * dt);
  }

  // Shields refill only after a few seconds without being hit, so they reward disengaging
  // rather than tanking.
  player.sinceHit += dt;
  if (stats.shieldMax > 0 && player.sinceHit > 3 && player.shield < stats.shieldMax) {
    player.shield = Math.min(stats.shieldMax, player.shield + stats.shieldRecharge * dt);
  }
}

/**
 * Total damage multiplier from every conditional offensive ability.
 * @param {Player} player
 * @param {{health:number, maxHealth:number}|null} target
 * @param {number} distance
 * @param {number} enemyCount
 */
export function damageMultiplier(player, target, distance, enemyCount) {
  const s = player.stats;
  let multiplier = 1;

  if (s.adrenaline > 0) {
    const missing = 1 - player.health / s.maxHealth;
    multiplier += s.adrenaline * missing;
  }
  if (s.momentum > 0) multiplier += s.momentum * (player.momentum / 3);
  if (s.steady > 0) multiplier += s.steady * (player.stillTime / 3);
  if (s.pointBlank > 0 && distance < 120) multiplier += s.pointBlank * (1 - distance / 120);
  if (s.marksman > 0 && distance > 200) multiplier += s.marksman;
  if (s.crowdDamage > 0) multiplier += s.crowdDamage * enemyCount;
  if (s.duelist > 0 && enemyCount <= 1) multiplier += s.duelist;
  // Andanada Inicial: a real opening window off the room's own clock, not a proxy off target
  // health — the room's first OPENING_WINDOW seconds, whatever is actually being shot at.
  if (s.firstStrike > 0 && player.roomTime <= OPENING_WINDOW) multiplier += s.firstStrike;
  if (target) {
    const ratio = target.health / Math.max(1, target.maxHealth);
    if (s.finisher > 0 && ratio <= 0.3) multiplier += s.finisher;
  }
  return multiplier;
}

/** How long into a room Andanada Inicial's own bonus stays up. */
const OPENING_WINDOW = 20;

/**
 * Applies damage through the full defensive chain: invulnerability, dodge, armour, shield,
 * then health, with a revive as the last line. Every incoming hit goes through here.
 * @param {Player} player
 * @param {number} amount
 * @param {() => number} random
 * @returns {{hit:boolean, dodged:boolean, shieldBroke:boolean, revived:boolean, shielded:boolean, tookHullDamage:boolean}}
 */
export function damagePlayer(player, amount, random = Math.random) {
  const result = {
    hit: false, dodged: false, shieldBroke: false, revived: false,
    // `shielded`: any of this hit was absorbed by shield. `tookHullDamage`: any of it reached
    // health. A single hit can be both (a shield with one point left, say) — feedback.js uses
    // these to pick a shield-ping sound, a hull-thud sound, or both.
    shielded: false, tookHullDamage: false,
  };
  if (player.invulnerableFor > 0 || amount <= 0) return result;

  const stats = player.stats;

  if (stats.dodge > 0 && random() < stats.dodge) {
    result.dodged = true;
    // A dodge still grants the mercy window, so a dense bullet pattern cannot chew through
    // a lucky player the instant after their luck runs out.
    player.invulnerableFor = stats.invulnerability * 0.5;
    return result;
  }

  let incoming = amount * (1 - stats.armor);

  if (player.shield > 0) {
    result.shielded = true;
    const absorbed = Math.min(player.shield, incoming);
    player.shield -= absorbed;
    incoming -= absorbed;
    if (player.shield <= 0) result.shieldBroke = true;
  }
  if (incoming > 0) result.tookHullDamage = true;

  player.health = clamp(player.health - incoming, 0, stats.maxHealth);
  player.invulnerableFor = stats.invulnerability;
  player.sinceHit = 0;
  result.hit = true;

  if (player.health <= 0 && player.revivesLeft > 0) {
    player.revivesLeft--;
    player.health = stats.maxHealth * 0.4;
    // A generous window so the player is not immediately killed by the same volley.
    player.invulnerableFor = 2;
    result.revived = true;
  }

  return result;
}
