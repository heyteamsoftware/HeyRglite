/**
 * The medic ship: a small green cross-shaped ally that an asteroid can rarely drop as a
 * pickup. Once called in, it flies straight at the player from off the arena's edge,
 * latches on with a chain the instant it arrives, and regenerates health at a flat rate
 * until the player is topped back up to full — then lets go and jumps out through the top
 * of the screen, the same interstellar-exit the bounty hunter uses when it flees.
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
/** Where it hovers once latched on, relative to the player — behind and slightly above, so
 *  its own chain is never drawn straight through the player's own sprite. */
const HOVER_OFFSET_X = -26;
const HOVER_OFFSET_Y = -18;
/** The exit itself is a hard vertical dash off the top, not a lingering drift. */
const LEAVE_SPEED = 420;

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
    } else {
      m.x += (dx / dist) * APPROACH_SPEED * dt;
      m.y += (dy / dist) * APPROACH_SPEED * dt;
    }
    return;
  }

  if (m.phase === "attached") {
    // Glued to a fixed offset off the player rather than steered toward it — the chain is
    // short and the whole point is that it's latched on, not still flying formation.
    m.x = player.x + HOVER_OFFSET_X;
    m.y = player.y + HOVER_OFFSET_Y;
    m.facing = -Math.PI / 2;
    const maxHealth = player.stats.maxHealth;
    if (player.health < maxHealth) {
      player.health = Math.min(maxHealth, player.health + HEAL_RATE * dt);
    }
    if (player.health >= maxHealth) m.phase = "leaving";
    return;
  }

  // 'leaving': straight up and gone, same exit the bounty hunter's own flee uses.
  m.y -= LEAVE_SPEED * dt;
  m.facing = -Math.PI / 2;
  if (m.y < arena.top - 90) m.active = false;
}
