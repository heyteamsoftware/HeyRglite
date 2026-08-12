/**
 * Pickups and pedestals: everything in a room the player interacts with by walking into it.
 *
 * There is no interact button. Contact is the whole interface, which is what keeps the game
 * playable with one finger.
 */

import { createPool } from "../core/pool.js";
import { emit, EVENTS } from "../core/events.js";
import { arena } from "./arena.js";

/* ------------------------------------------------------------------ *
 * Pickups: gold and healing dropped by enemies
 * ------------------------------------------------------------------ */

function createPickup() {
  return { x: 0, y: 0, prevX: 0, prevY: 0, vx: 0, vy: 0, kind: "gold", value: 0, life: 0 };
}

function resetPickup(p) {
  p.vx = 0;
  p.vy = 0;
  p.kind = "gold";
  p.value = 0;
  p.life = 0;
}

export const pickups = createPool(createPickup, resetPickup, 128);

/**
 * Drops a pickup with a small outward scatter, so a cluster of deaths does not stack into
 * one indistinguishable pile.
 * @param {string} kind 'gold' | 'heal' | 'ability'
 * @param {number} x @param {number} y @param {number} value
 * @param {() => number} random
 */
export function dropPickup(kind, x, y, value, random) {
  const p = pickups.spawn();
  p.x = x;
  p.y = y;
  p.prevX = x;
  p.prevY = y;
  const angle = random() * Math.PI * 2;
  const speed = 40 + random() * 50;
  p.vx = Math.cos(angle) * speed;
  p.vy = Math.sin(angle) * speed;
  p.kind = kind;
  p.value = value;
  // Long enough that a player fighting across the room still gets there.
  p.life = 30;
  return p;
}

/**
 * Moves pickups, pulls them in with the magnet stat and collects them on contact.
 * @param {import('./run.js').Run} run
 * @param {number} dt
 */
export function updatePickups(run, dt) {
  const player = run.player;
  const magnet = player.stats.magnet;
  const items = pickups.items;
  // Gold sits and waits while the fight is still on — it neither gets pulled in nor
  // collected until the room's last enemy is dead, so it can't be swept up mid-fight.
  const roomCleared = !run.room || run.room.state === "cleared";

  for (let i = 0; i < pickups.count; ) {
    const p = items[i];
    p.prevX = p.x;
    p.prevY = p.y;
    const collectible = p.kind !== "gold" || roomCleared;

    const dx = player.x - p.x;
    const dy = player.y - p.y;
    const distance = Math.hypot(dx, dy) || 1;

    if (distance < magnet && collectible) {
      // Pull accelerates as it closes, so collection feels decisive rather than gradual.
      const pull = 90 + (1 - distance / magnet) * 420;
      p.vx += (dx / distance) * pull * dt;
      p.vy += (dy / distance) * pull * dt;
    }

    // Drag, so the scatter settles instead of drifting forever.
    const drag = Math.pow(0.02, dt);
    p.vx *= drag;
    p.vy *= drag;
    p.x += p.vx * dt;
    p.y += p.vy * dt;

    p.x = Math.min(arena.right - 4, Math.max(arena.left + 4, p.x));
    p.y = Math.min(arena.bottom - 4, Math.max(arena.top + 4, p.y));
    // Gold waiting out the fight does not age: its life only starts counting down once the
    // room clears and it actually becomes collectible, so a long fight can never let it
    // expire before the player ever had a chance to pick it up.
    if (collectible) p.life -= dt;

    if (distance < player.stats.size + 8 && collectible) {
      collect(run, p);
      pickups.release(i);
      continue;
    }
    if (p.life <= 0) {
      pickups.release(i);
      continue;
    }
    i++;
  }
}

/** @param {import('./run.js').Run} run @param {any} p */
function collect(run, p) {
  if (p.kind === "gold") {
    run.gold += Math.round(p.value * run.player.stats.goldMultiplier);
  } else if (p.kind === "heal") {
    const healed = Math.min(p.value, run.player.stats.maxHealth - run.player.health);
    run.player.health += healed;
    emit(EVENTS.HEAL, { amount: healed });
  } else if (p.kind === "ability") {
    // Reaching for the orb is the moment; what it grants is decided by whoever is
    // listening for this event, not by the pickup system itself.
    emit(EVENTS.ABILITY_ORB, {});
  }
  emit(EVENTS.PICKUP, { kind: p.kind, x: p.x, y: p.y });
}

export function clearPickups() {
  pickups.clear();
}

/**
 * The closest uncollected pickup, or null when the room is swept clean.
 * @param {{x:number, y:number}} from
 * @returns {{x:number, y:number}|null}
 */
export function nearestPickup(from) {
  /** @type {any} */
  let best = null;
  let bestSq = Infinity;
  for (let i = 0; i < pickups.count; i++) {
    const p = pickups.items[i];
    const distSq = (p.x - from.x) ** 2 + (p.y - from.y) ** 2;
    if (distSq < bestSq) {
      bestSq = distSq;
      best = p;
    }
  }
  return best ? { x: best.x, y: best.y } : null;
}

/* ------------------------------------------------------------------ *
 * Pedestals: what makes a non-combat room a room
 * ------------------------------------------------------------------ */

/**
 * @typedef {object} Pedestal
 * @property {string} kind    'ability' | 'heal' | 'gold' | 'altar' | 'shop'
 * @property {number} x @property {number} y
 * @property {number} cost    gold price, 0 when free
 * @property {number} healthCost  max-health price, used by the altar
 * @property {string} label   what the player is buying, shown above the pedestal
 * @property {string} rarity  colours the label, so price and value can be judged together
 * @property {string|null} abilityId  null on a shop slot means it sells healing
 * @property {boolean} taken
 */

/**
 * Builds the pedestals for a room type. Returns an empty list for combat rooms.
 * @param {string} type
 * @param {import('../core/rng.js').Rng} rng
 * @param {number} floorIndex
 * @returns {Pedestal[]}
 */
export function createPedestals(type, rng, floorIndex) {
  const midY = arena.top + arena.height * 0.42;
  /** @param {number} slot @param {number} of */
  const spread = (slot, of) => arena.left + arena.width * ((slot + 1) / (of + 1));

  if (type === "treasure") {
    return [
      pedestal("ability", spread(0, 1), midY, { label: "TESORO" }),
    ];
  }

  if (type === "rest") {
    return [pedestal("heal", spread(0, 1), midY, { label: "DESCANSO" })];
  }

  if (type === "altar") {
    return [
      // A guaranteed rare-or-better, paid for in maximum health. It should hurt to take.
      pedestal("altar", spread(0, 1), midY, { label: "ALTAR", healthCost: 15 }),
    ];
  }

  if (type === "shop") {
    // Empty slots. The run stocks them on entry, because deciding what is for sale needs to
    // know what the player already owns, and that is the run's business, not the room's.
    const slots = 3;
    return Array.from({ length: slots }, (_, i) =>
      pedestal("shop", spread(i, slots), midY, { label: "" }),
    );
  }

  return [];
}

/** @returns {Pedestal} */
function pedestal(kind, x, y, extra = {}) {
  return {
    kind,
    x,
    y,
    cost: 0,
    healthCost: 0,
    label: "",
    rarity: "common",
    abilityId: /** @type {string|null} */ (null),
    taken: false,
    ...extra,
  };
}

/**
 * Checks whether the player is standing on an untaken pedestal.
 * @param {Pedestal[]} pedestals
 * @param {{x:number, y:number}} player
 * @returns {Pedestal|null}
 */
export function pedestalUnder(pedestals, player) {
  for (const item of pedestals) {
    if (item.taken) continue;
    const dx = player.x - item.x;
    const dy = player.y - item.y;
    if (dx * dx + dy * dy <= 24 * 24) return item;
  }
  return null;
}
