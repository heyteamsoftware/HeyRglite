/**
 * A room: one screen, a set of doors, and the waves that come out of them.
 *
 * The contract with the player is telegraphy. An enemy never appears out of nowhere: its
 * door blinks in that enemy's colour for a fixed lead time first, and only then does the
 * enemy walk out of it. Everything here exists to keep that promise.
 */

import { emit, EVENTS } from "../core/events.js";
import { ROOM } from "../data/balance.js";
import { DOOR_SLOTS } from "../data/floors.js";
import { ENEMIES_BY_ID } from "../data/enemies.js";
import { arena } from "./arena.js";
import { enemies, spawnEnemy, clearEnemies } from "./enemies.js";
import { createBoss } from "./bosses.js";
import { timeToBeat } from "../core/rhythm.js";
import { clearProjectiles } from "./projectiles.js";
import { createPedestals, clearPickups } from "./pickups.js";

/** Fraction of a wave that must be dead before the next one starts. Keeps the pace up. */
const NEXT_WAVE_THRESHOLD = 0.3;

/**
 * @typedef {object} Door
 * @property {string} id
 * @property {string} side
 * @property {number} x @property {number} y
 * @property {number} telegraph  seconds of blink left, 0 when idle
 * @property {string} color      colour of the enemy about to emerge
 * @property {boolean} isExit
 * @property {boolean} open
 */

/**
 * @typedef {object} PendingSpawn
 * @property {string} enemyId
 * @property {number} doorIndex
 * @property {number} delay seconds until it emerges
 */

/**
 * Builds a room.
 * @param {import('../data/floors.js').FloorData} floor
 * @param {number} roomIndex 0-based position within the floor
 * @param {string} type room type from ROOM_SEQUENCE
 * @param {import('../core/rng.js').Rng} rng
 */
export function createRoom(floor, roomIndex, type, rng) {
  clearEnemies();
  clearProjectiles();
  // Uncollected gold does not follow the player between rooms; it is a reason to sweep the
  // arena before leaving.
  clearPickups();

  const doorCount = Math.min(3, floor.doors + (type === "elite" ? 1 : 0));
  const slots = rng.shuffle(DOOR_SLOTS.slice()).slice(0, doorCount);

  /** @type {Door[]} */
  const doors = slots.map((slot) => ({
    id: slot.id,
    side: slot.side,
    x: arena.left + arena.width * slot.fx,
    y: arena.top + arena.height * slot.fy,
    telegraph: 0,
    color: "#ffffff",
    open: false,
    isExit: false,
  }));

  // The exit is always the top centre of the wall, so the player never hunts for it.
  /** @type {Door} */
  const exit = {
    id: "exit",
    side: "top",
    x: arena.left + arena.width * 0.5,
    y: arena.top,
    telegraph: 0,
    color: "#5dffa0",
    open: false,
    isExit: true,
  };

  const waveCount =
    type === "boss" ? 0 : rng.int(floor.waves[0], floor.waves[1]) + (type === "elite" ? 1 : 0);

  // A boss room has no waves and no doors to fight through: the boss is the room.
  const boss = type === "boss" ? createBoss(floor.boss, floor) : null;

  const room = {
    floor,
    roomIndex,
    type,
    doors,
    exit,
    boss,
    pedestals: createPedestals(type, rng, floor.index),
    /** @type {'fighting'|'cleared'} */
    state:
      type === "combat" || type === "elite" || type === "boss" ? "fighting" : "cleared",
    waveCount,
    waveIndex: 0,
    /** Enemies spawned by the current wave, used to decide when the next one starts. */
    waveSize: 0,
    /** @type {PendingSpawn[]} */
    pending: [],
    /** Seconds before the first wave, so the player can read the room. */
    startDelay: 0.8,
  };

  // Non-combat rooms open immediately; they have nothing to clear.
  if (room.state === "cleared") room.exit.open = true;

  return room;
}

/** @typedef {ReturnType<typeof createRoom>} Room */

/**
 * Advances the room by one step: telegraphs, spawns and wave progression.
 * @param {Room} room
 * @param {import('../core/rng.js').Rng} rng
 * @param {number} dt
 */
export function updateRoom(room, rng, dt) {
  for (const door of room.doors) {
    if (door.telegraph > 0) door.telegraph = Math.max(0, door.telegraph - dt);
  }

  if (room.state !== "fighting") return;

  // A boss room is cleared when the boss dies, whatever else is on screen.
  if (room.boss) {
    if (room.boss.dead) {
      enemies.clear();
      clearRoom(room);
    }
    return;
  }

  if (room.startDelay > 0) {
    room.startDelay -= dt;
    if (room.startDelay <= 0) startWave(room, rng);
    return;
  }

  // Resolve pending spawns whose telegraph has finished.
  for (let i = room.pending.length - 1; i >= 0; i--) {
    const spawn = room.pending[i];
    spawn.delay -= dt;
    if (spawn.delay > 0) continue;

    const door = room.doors[spawn.doorIndex];
    const point = spawnPointFor(door);
    spawnEnemy(spawn.enemyId, point.x, point.y, room.floor.healthScale);
    room.pending.splice(i, 1);
  }

  if (room.pending.length > 0) return;

  // Next wave once the current one is mostly dead, rather than fully cleared.
  const remaining = enemies.count;
  if (room.waveIndex < room.waveCount) {
    if (remaining <= Math.floor(room.waveSize * NEXT_WAVE_THRESHOLD)) {
      startWave(room, rng);
    }
    return;
  }

  if (remaining === 0) clearRoom(room);
}

/** Queues one wave's worth of telegraphed spawns. */
function startWave(room, rng) {
  room.waveIndex++;
  const floor = room.floor;

  // Wave size grows within the room and with the floor, but stays readable on a phone.
  const base = 3 + Math.floor(floor.index * 0.6) + room.waveIndex;
  const count = Math.min(14, base + (room.type === "elite" ? 2 : 0));
  room.waveSize = count;

  // Enemies step out *on the beat*. Each one is scheduled onto an upcoming half-beat, and
  // its door blinks for exactly the time until then, so the telegraph is the anacrusis and
  // the enemy lands on the downbeat. This is what makes a wave read as part of the music
  // instead of merely happening while music plays.
  const HALF_BEATS_APART = 1;

  for (let i = 0; i < count; i++) {
    const enemyId = rng.pick(floor.enemies);
    const doorIndex = rng.int(0, room.doors.length - 1);
    const door = room.doors[doorIndex];

    // One beat of warning for the first arrival, then one every half beat after it. The
    // minimum telegraph from the balance table is still respected as a floor.
    const beatsAhead = 1 + i * 0.5 * HALF_BEATS_APART;
    const delay = Math.max(ROOM.telegraphTime, timeToBeat(beatsAhead));
    room.pending.push({ enemyId, doorIndex, delay });

    // The door blinks from now until the last enemy assigned to it has emerged.
    door.telegraph = Math.max(door.telegraph, delay);
    door.color = colorFor(enemyId, floor);
  }
}

/** Opens the exit and announces the clear. */
function clearRoom(room) {
  room.state = "cleared";
  room.exit.open = true;
  for (const door of room.doors) door.open = true;
  emit(EVENTS.CLEAR_ROOM, { room });
}

/** Just inside the wall the door sits on, so enemies walk in rather than pop in. */
function spawnPointFor(door) {
  const inset = 18;
  if (door.side === "top") return { x: door.x, y: door.y + inset };
  if (door.side === "left") return { x: door.x + inset, y: door.y };
  return { x: door.x - inset, y: door.y };
}

/**
 * Colour a door blinks with. Read straight from the enemy catalogue, so the telegraph can
 * never drift from what actually comes out.
 */
function colorFor(enemyId, floor) {
  return ENEMIES_BY_ID.get(enemyId)?.color ?? floor.tint;
}

/**
 * Whether the player is standing in the open exit.
 * @param {Room} room
 * @param {{x:number, y:number}} player
 */
export function isPlayerAtExit(room, player) {
  if (!room.exit.open) return false;
  const dx = player.x - room.exit.x;
  const dy = player.y - room.exit.y;
  return dx * dx + dy * dy <= 26 * 26;
}
