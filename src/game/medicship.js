/**
 * The medic ship: a small green cross-shaped ally that an asteroid can rarely drop as a
 * pickup. Once called in, it flies straight at the player from off the arena's edge, latches
 * on with a long chain the instant it arrives, and regenerates health at a flat rate until the
 * player is topped back up to full — then lets go and jumps out through the top of the screen,
 * the same interstellar-exit the bounty hunter uses when it flees. While it's attached it
 * orbits the player at the chain's own length, trailing a green streak that doubles as the
 * player's shield: incoming fire (and the reflect mechanic already covers this) bounces off
 * instead of landing, and homing rockets are deflected outright rather than detonating.
 */

import { arena } from "./arena.js";
import { clamp } from "../core/math.js";
import { emit, EVENTS } from "../core/events.js";

/** How fast it closes the distance on its way in. */
const APPROACH_SPEED = 240;
/** Close enough to the player to count as "arrived" and start healing. */
const CAPTURE_DISTANCE = 26;
/** Flat health per second while attached — not a percentage, so it means the same thing at
 *  any max-health build. */
const HEAL_RATE = 5;
/** How far out it orbits once latched on — the chain's own real length. Long enough to read
 *  as a proper protective escort rather than a thing glued to the player's hull. */
export const ORBIT_RADIUS = 68;
/** Radians/second it circles the player at while attached. */
const ORBIT_SPEED = 2.4;
/** The exit itself is a hard vertical dash off the top, not a lingering drift. */
const LEAVE_SPEED = 420;
/** Refreshed every attached frame rather than set once — see updateMedicShip()'s own note on
 *  why a short, continuously-renewed window reads as a steady field rather than a single
 *  reflected shot. */
const SHIELD_REFRESH = 0.15;

export function createMedicShip() {
  return {
    active: false,
    /** '' | 'approach' | 'attached' | 'leaving' */
    phase: "",
    x: 0,
    y: 0,
    prevX: 0,
    prevY: 0,
    facing: -Math.PI / 2,
    /** Current angle around the player while orbiting — where the trail is drawn from. */
    orbitAngle: 0,
  };
}

/**
 * Calls the medic ship in — a no-op if one is already out, since only one at a time ever
 * needs to be on screen.
 * @param {import('./run.js').Run} run
 */
export function triggerMedicShip(run) {
  const m = run.medicShip;
  if (m.active) return;
  const player = run.player;
  m.active = true;
  m.phase = "approach";
  // Enters from whichever side edge is nearer the player's own lane, at a random height —
  // same off-screen-entrance language the summoned cruiser squad uses.
  const fromLeft = run.rng.chance(0.5);
  m.x = fromLeft ? arena.left - 40 : arena.right + 40;
  m.y = clamp(player.y + run.rng.range(-120, 120), arena.top + 40, arena.bottom - 40);
  m.prevX = m.x;
  m.prevY = m.y;
  m.facing = Math.atan2(player.y - m.y, player.x - m.x);
  emit(EVENTS.MEDIC_SHIP_ARRIVE, {});
}

/**
 * @param {import('./run.js').Run} run @param {number} dt
 */
export function updateMedicShip(run, dt) {
  const m = run.medicShip;
  if (!m.active) return;
  m.prevX = m.x;
  m.prevY = m.y;
  const player = run.player;

  if (m.phase === "approach") {
    const dx = player.x - m.x;
    const dy = player.y - m.y;
    const dist = Math.hypot(dx, dy) || 1;
    m.facing = Math.atan2(dy, dx);
    if (dist <= CAPTURE_DISTANCE) {
      m.phase = "attached";
      m.orbitAngle = Math.atan2(m.y - player.y, m.x - player.x);
      // Purely presentational — the moment the chain actually locks on and the shield/heal
      // starts, distinct from the ship's own on-screen arrival a moment earlier.
      emit(EVENTS.MEDIC_SHIP_ATTACH, { x: player.x, y: player.y });
    } else {
      m.x += (dx / dist) * APPROACH_SPEED * dt;
      m.y += (dy / dist) * APPROACH_SPEED * dt;
    }
    return;
  }

  if (m.phase === "attached") {
    // Circles the player at the chain's full length rather than sitting at a fixed offset —
    // the orbit is what makes the green trail read as a shield wrapped around the player
    // instead of just a ship following along.
    m.orbitAngle += ORBIT_SPEED * dt;
    m.x = player.x + Math.cos(m.orbitAngle) * ORBIT_RADIUS;
    m.y = player.y + Math.sin(m.orbitAngle) * ORBIT_RADIUS;
    m.facing = m.orbitAngle + Math.PI / 2;

    // A short, continuously-renewed window on the existing reflect field (see combat.js's
    // resolveEnemyShots and player.js's own countdown) — every attached frame tops it back up
    // to SHIELD_REFRESH before it can lapse, which is what turns "one reflected shot" into a
    // steady shield for as long as the ship stays latched on.
    player.reflectFor = Math.max(player.reflectFor, SHIELD_REFRESH);

    const maxHealth = player.stats.maxHealth;
    if (player.health < maxHealth) {
      player.health = Math.min(maxHealth, player.health + HEAL_RATE * dt);
    }
    if (player.health >= maxHealth) {
      m.phase = "leaving";
      // Purely presentational — the moment it lets go and peels away.
      emit(EVENTS.MEDIC_SHIP_LEAVE, { x: m.x, y: m.y });
    }
    return;
  }

  // 'leaving': straight up and gone, same exit the bounty hunter's own flee uses.
  m.y -= LEAVE_SPEED * dt;
  m.facing = -Math.PI / 2;
  if (m.y < arena.top - 90) m.active = false;
}
