/**
 * Pickups and pedestals: everything in a room the player interacts with by walking into it.
 *
 * There is no interact button. Contact is the whole interface, which is what keeps the game
 * playable with one finger.
 */

import { createPool } from "../core/pool.js";
import { emit, EVENTS } from "../core/events.js";
import { arena } from "./arena.js";
import { activateGirlfriend } from "./girlfriend.js";

/* ------------------------------------------------------------------ *
 * Pickups: gold and healing dropped by enemies
 * ------------------------------------------------------------------ */

/** How fast a boss orb flies toward the player once shed — a steady medium pace, not an
 *  instant snap. */
const BOSS_ORB_SPEED = 130;
/** How much health each individual boss orb restores on pickup. */
const BOSS_ORB_HEAL = 7;

function createPickup() {
  return {
    x: 0,
    y: 0,
    prevX: 0,
    prevY: 0,
    vx: 0,
    vy: 0,
    kind: "gold",
    value: 0,
    life: 0,
    /** True once collectGroundLoot() has claimed this piece for the room-clear sweep — pulled
     * toward the player from any distance until collected, ignoring the ordinary magnet range. */
    swept: false,
  };
}

function resetPickup(p) {
  p.vx = 0;
  p.vy = 0;
  p.kind = "gold";
  p.value = 0;
  p.life = 0;
  p.swept = false;
}

export const pickups = createPool(createPickup, resetPickup, 128);

/**
 * Drops a pickup with a small outward scatter, so a cluster of deaths does not stack into
 * one indistinguishable pile.
 * @param {string} kind 'gold' | 'heal' | 'ability' | 'allyCall' | 'cruiserCall' | 'medicCall' |
 *   'girlfriendCall' | 'emergencyCall' | 'bossOrb'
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
  // Long enough that a player fighting across the room still gets there. A boss orb is the
  // exception and never expires: the boss can only be killed by collecting all of them, so
  // one timing out would leave the fight permanently unwinnable.
  p.life = kind === "bossOrb" ? Infinity : 30;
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

  for (let i = 0; i < pickups.count; ) {
    const p = items[i];
    p.prevX = p.x;
    p.prevY = p.y;

    const dx = player.x - p.x;
    const dy = player.y - p.y;
    const distance = Math.hypot(dx, dy) || 1;

    if (p.swept) {
      // Room-clear sweep: pulled in hard from any distance, magnet range or not — this is
      // the flight visibly carrying leftover loot into the ship before the jump, not an
      // ordinary walk-over pickup. A flat, strong pull rather than the ordinary
      // distance-scaled one, tuned to cross the arena's own full diagonal in about three
      // seconds against the drag below — comfortably inside even the shorter of the two
      // jumps that use this (the boss-defeat floor jump, a single 4.5s arc with no cruise
      // hold to fall back on if a piece is still short of the ship when it ends).
      p.vx += (dx / distance) * 1200 * dt;
      p.vy += (dy / distance) * 1200 * dt;
    } else if (p.kind !== "medicCall" && p.kind !== "emergencyCall" && distance < magnet) {
      // The medic ship's own orb stays put — walking over it is a deliberate choice, not
      // something the magnet stat should just do for the player from across the room.
      // Pull accelerates as it closes, so collection feels decisive rather than gradual.
      const pull = 90 + (1 - distance / magnet) * 420;
      p.vx += (dx / distance) * pull * dt;
      p.vy += (dy / distance) * pull * dt;
    }

    // A boss orb makes its own way straight to the player rather than lying wherever it was
    // shed, or drifting to some neutral point the player still has to go find. A boss fought
    // into a corner would otherwise strand its own orbs there, and these are the only way to
    // win the fight — they must never be somewhere awkward, and each one heals on arrival
    // (see collect()), so flying it to the player directly is the whole point.
    if (p.kind === "bossOrb") {
      const ox = player.x - p.x;
      const oy = player.y - p.y;
      const away = Math.hypot(ox, oy);
      if (away > 6) {
        p.vx += (ox / away) * BOSS_ORB_SPEED * dt;
        p.vy += (oy / away) * BOSS_ORB_SPEED * dt;
      }
    }

    // Drag, so the scatter settles instead of drifting forever.
    const drag = Math.pow(0.02, dt);
    p.vx *= drag;
    p.vy *= drag;
    p.x += p.vx * dt;
    p.y += p.vy * dt;

    p.x = Math.min(arena.right - 4, Math.max(arena.left + 4, p.x));
    p.y = Math.min(arena.bottom - 4, Math.max(arena.top + 4, p.y));
    p.life -= dt;

    if (distance < player.stats.size + 8) {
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
  } else if (p.kind === "allyCall") {
    emit(EVENTS.ALLY_CALL, {});
  } else if (p.kind === "cruiserCall") {
    // Marks the floor's own guaranteed-encounter slot as already satisfied — see
    // allyRoomIndex/allyMetThisFloor in run.js — for all three of the rare allies, whether
    // this particular one came from the ordinary low-probability roll or from that guarantee
    // itself; either way, the floor has now genuinely had one of them.
    run.allyMetThisFloor = true;
    emit(EVENTS.CRUISER_CALL, {});
  } else if (p.kind === "medicCall") {
    run.allyMetThisFloor = true;
    emit(EVENTS.MEDIC_CALL, {});
  } else if (p.kind === "girlfriendCall") {
    run.allyMetThisFloor = true;
    // Unlike the calls above, this one has real per-run state to set up (which room she's due
    // to leave in, whether she's ever been met at all) — see activateGirlfriend()'s own doc —
    // so it's called directly rather than left to whoever happens to be listening for an event.
    activateGirlfriend(run);
  } else if (p.kind === "emergencyCall") {
    // Test-menu only: every other pickup here calls in a ship or a ship squad, but the
    // "protect the allies" distress call itself is normally just a line the rescue room's
    // own announcer plays — this gives the comms-test screen something to touch for it.
    emit(EVENTS.EMERGENCY_CALL, {});
  } else if (p.kind === "bossOrb") {
    const healed = Math.min(BOSS_ORB_HEAL, run.player.stats.maxHealth - run.player.health);
    run.player.health += healed;
    if (healed > 0) emit(EVENTS.HEAL, { amount: healed });
    emit(EVENTS.BOSS_ORB, {});
  }
  emit(EVENTS.PICKUP, { kind: p.kind, x: p.x, y: p.y });
}

/**
 * Marks every gold and healing pickup still on the ground for the room-clear sweep, so
 * `updatePickups()` pulls each one toward the player from any distance until it is actually
 * collected, instead of crediting and deleting it outright.
 *
 * Used when a combat/elite room clears: the fight is over, and the ship is about to glide to
 * the arena's centre and jump — waiting on whatever coins are still scattered where the last
 * few enemies died would just be a chore between the win and the jump. The first version of
 * this credited and deleted everything in the same frame, which was cheap but looked like the
 * loot had simply vanished rather than been collected — nothing ever visibly flew toward the
 * ship, so a player watching it happen saw nothing at all. Marking it `swept` instead leaves
 * the actual crediting to the ordinary collision-based `collect()` in `updatePickups()`, which
 * keeps running through the whole jump — so the loot streaks in and visibly disappears into
 * the ship over the next moment or two, the same way any ordinary pickup does, rather than
 * blinking out of existence. Deliberately leaves `ability` and `bossOrb` alone: this only ever
 * runs outside a boss room, and the ability choice for a combat/elite clear is granted
 * directly by whoever calls this, not through a pickup any more — see the `CLEAR_ROOM`
 * handler in run.js.
 */
export function collectGroundLoot() {
  for (let i = 0; i < pickups.count; i++) {
    const p = pickups.items[i];
    if (p.kind !== "gold" && p.kind !== "heal" && p.kind !== "allyCall") continue;
    p.swept = true;
  }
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

/**
 * The closest uncollected gold, with its pool index so the caller can consume it directly —
 * used by the eater enemy, which needs the exact slot to remove rather than just a position.
 * @param {{x:number, y:number}} from
 * @returns {{x:number, y:number, index:number}|null}
 */
export function nearestGoldPickup(from) {
  let bestIndex = -1;
  let bestSq = Infinity;
  for (let i = 0; i < pickups.count; i++) {
    const p = pickups.items[i];
    if (p.kind !== "gold") continue;
    const distSq = (p.x - from.x) ** 2 + (p.y - from.y) ** 2;
    if (distSq < bestSq) {
      bestSq = distSq;
      bestIndex = i;
    }
  }
  if (bestIndex === -1) return null;
  const p = pickups.items[bestIndex];
  return { x: p.x, y: p.y, index: bestIndex };
}

/** Consumes one pickup outright — no reward, just gone. Used by the eater enemy. */
export function eatPickup(index) {
  const p = pickups.items[index];
  if (!p) return;
  emit(EVENTS.PICKUP_DESTROYED, { x: p.x, y: p.y, kind: p.kind });
  pickups.release(index);
}

/**
 * Destroys every pickup caught in a blast radius, the same way an explosion destroys loot.
 *
 * Two kinds are exempt, and both for the same reason: they are not loot, they are progress.
 *  - The ability orb is the room's reward. Losing it to a stray blast would leave
 *    `abilityOrbPending` stuck true forever, and the exit refuses to open while it is.
 *  - A boss orb is the *entire win condition* of a boss fight — a boss cannot be shot to
 *    death at all any more. An enemy missile landing on the golden orb used to delete it
 *    outright, which left the boss switched off, the strike wing never called, and the room
 *    permanently unwinnable with nothing on screen to explain why.
 */
export function destroyPickupsInRadius(x, y, radius) {
  const radiusSq = radius * radius;
  for (let i = 0; i < pickups.count; ) {
    const p = pickups.items[i];
    if (p.kind === "ability" || p.kind === "bossOrb") {
      i++;
      continue;
    }
    const dx = p.x - x;
    const dy = p.y - y;
    if (dx * dx + dy * dy <= radiusSq) {
      emit(EVENTS.PICKUP_DESTROYED, { x: p.x, y: p.y, kind: p.kind });
      pickups.release(i);
      continue;
    }
    i++;
  }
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
/** Gold price of either treasure-room pedestal — taking one always costs, whichever is picked. */
const TREASURE_PRICE = 0;

export function createPedestals(type, rng, floorIndex) {
  const midY = arena.top + arena.height * 0.42;
  /** @param {number} slot @param {number} of */
  const spread = (slot, of) => arena.left + arena.width * ((slot + 1) / (of + 1));

  // Treasure and rest are the same room: an ability pedestal and a healing pedestal side by
  // side. Taking either one locks the other — see pedestalAvailable()'s exclusivity check in
  // run.js — so it plays as one visit and one choice, not two rooms for the same decision.
  if (type === "treasure") {
    return [
      pedestal("ability", spread(0, 2), midY, { label: "TESORO", cost: TREASURE_PRICE }),
      pedestal("heal", spread(1, 2), midY, { label: "DESCANSO", cost: TREASURE_PRICE }),
    ];
  }

  if (type === "altar") {
    return [
      // A guaranteed rare-or-better, paid for in maximum health. It should hurt to take.
      pedestal("altar", spread(0, 1), midY, { label: "ALTAR", healthCost: 50 }),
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
