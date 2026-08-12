/**
 * A room: one screen, a set of spawn points, and the waves that come out of them.
 *
 * The contract with the player is telegraphy. An enemy never appears out of nowhere: its
 * spawn point blinks in that enemy's colour for a fixed lead time first, and only then does
 * the enemy walk in from the wall there. Spawn points still sit on a wall — the enemy still
 * enters from outside the room, not out of thin air — but that wall is no longer a handful of
 * fixed anchors: it is the whole top edge plus the upper stretch of both side walls, down to
 * just above the middle of the screen.
 */

import { emit, EVENTS } from "../core/events.js";
import { ROOM, MUSIC } from "../data/balance.js";
import { pickWavePattern } from "../data/waves.js";
import { ENEMIES_BY_ID } from "../data/enemies.js";
import { arena } from "./arena.js";
import { enemies, spawnEnemy, clearEnemies, resetDashers, resetSquads } from "./enemies.js";
import { resetMissiles } from "./missiles.js";
import { createBoss } from "./bosses.js";
import { timeToBeat } from "../core/rhythm.js";
import { clearProjectiles, clearEnemyShots } from "./projectiles.js";
import { createPedestals, clearPickups } from "./pickups.js";
import { pickRoomTrack } from "./soundtrack.js";

/** Fraction of a wave that must be dead before the next one starts. Keeps the pace up. */
const NEXT_WAVE_THRESHOLD = 0.3;

/**
 * How far inside the arena's top boundary a spawn point sits. Just inside, not outside it —
 * the HUD occupies the space above the arena rectangle, so anything spawned there would
 * appear to emerge from behind the HUD instead of from the grid itself.
 */
const SPAWN_INSET = 20;

/**
 * Scatters `count` spawn points anywhere across the top edge — no fixed anchors, no door
 * shape drawn at all. Each one sits just inside the top of the grid, so the enemy that
 * appears there visibly steps in from the edge of the playfield rather than blinking into
 * existence in the middle of the room.
 * @param {number} count @param {import('../core/rng.js').Rng} rng
 */
function randomSpawnPoints(count, rng) {
  const slice = 1 / count;
  const slots = [];
  for (let i = 0; i < count; i++) {
    // One random point per slice of the width rather than one fully free roll each, so
    // `count` spawns spread across the edge instead of clumping together by chance.
    const fx = slice * (i + rng.range(0.15, 0.85));
    slots.push({ id: `spawn${i}`, fx });
  }
  return slots;
}

/** How long an élite room blares its warning before its doors start unlocking. */
const ELITE_ALARM_DURATION = 2.4;

/**
 * @typedef {object} Door
 * @property {string} id
 * @property {string} side
 * @property {number} x @property {number} y
 * @property {number} telegraph  seconds of blink left, 0 when idle
 * @property {string} color      colour of the enemy about to emerge
 * @property {boolean} isExit
 * @property {boolean} open
 * @property {boolean} unlocked  false while an élite room's alarm still has this door bolted
 * @property {number} unlockAt   seconds into the alarm at which this door unlocks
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
  resetDashers();
  resetSquads();
  resetMissiles();
  // Uncollected gold does not follow the player between rooms; it is a reason to sweep the
  // arena before leaving.
  clearPickups();

  // Floor 1 opens on two doors, not one — the opening room still gets a slightly gentler
  // wave (see startWave), but never a single-door trickle. Every room after it, starting
  // with the second room of floor 1, jumps straight to the four-door maximum: this is a
  // deliberate difficulty floor, higher than plain per-floor scaling would give on floor 1,
  // because a single easy room is enough of an introduction. Floors 2-5 keep the gentler
  // minimum-two-doors rule they already had.
  const isOpeningRoom = floor.index === 1 && roomIndex === 0;
  const baseDoors = floor.index === 1 ? (isOpeningRoom ? 2 : 3) : Math.max(floor.doors, 2);
  // No fixed anchors and no door shape drawn at all: any point along the top edge can spawn
  // an enemy, which then walks in from just outside the arena boundary.
  const doorCount = Math.min(4, baseDoors + (type === "elite" ? 2 : 0));
  const slots = randomSpawnPoints(doorCount, rng);
  const isElite = type === "elite";

  /** @type {Door[]} */
  const doors = slots.map((slot, i) => ({
    id: slot.id,
    side: "top",
    x: arena.left + arena.width * slot.fx,
    // Just inside the top of the grid, below the HUD, not above the arena boundary.
    y: arena.top + SPAWN_INSET,
    telegraph: 0,
    color: "#ffffff",
    open: false,
    isExit: false,
    // An élite room's spawn points stay bolted shut, one after another, while the alarm
    // plays — a normal room's have nothing to unlock and start ready.
    unlocked: !isElite,
    unlockAt: isElite ? ((i + 1) / doorCount) * ELITE_ALARM_DURATION : 0,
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
    unlocked: true,
    unlockAt: 0,
  };

  // An élite room no longer piles on an extra wave on top of its bigger ones — the tripled
  // per-wave headcount below is already the entire point of the difficulty spike.
  const waveCount = type === "boss" ? 0 : rng.int(floor.waves[0], floor.waves[1]);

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
    /** Countdown for the élite security-alarm intro; 0 for every other room type. */
    alarmTime: isElite ? ELITE_ALARM_DURATION : 0,
    alarmDuration: isElite ? ELITE_ALARM_DURATION : 0,
    /** Name of the rhythm pattern the current wave is playing. Shown in the HUD. */
    patternName: "",
    /** The soundtrack this room plays, and the tempo everything in it is timed against. */
    track: pickRoomTrack(floor, roomIndex, type, rng),
    /**
     * True from the moment a combat room's reward orb drops until it is collected. The exit
     * refuses to trigger while this holds, so a reward can never be skipped by walking
     * straight past it to the door.
     */
    abilityOrbPending: false,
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

  // The élite alarm holds every door shut and unlocks them one by one while it plays, so the
  // player gets a beat to brace before anything can come through.
  if (room.alarmTime > 0) {
    room.alarmTime = Math.max(0, room.alarmTime - dt);
    const elapsed = room.alarmDuration - room.alarmTime;
    for (const door of room.doors) {
      if (!door.unlocked && elapsed >= door.unlockAt) door.unlocked = true;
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

/**
 * Guarantees a wave actually uses more than one door when the room has more than one.
 *
 * A rhythm pattern picks doors somewhat freely — the Triplet pattern in particular repeats
 * the same door for a group of three — so on a small wave it can collapse to a single door
 * by chance. From the room's second door onward that reads as broken telegraphy: a door that
 * exists and never opens. This does not special-case a floor number; a floor-1 room simply
 * only ever has one door to begin with, so the guarantee is a no-op there and applies to
 * every floor from the point doors start coming in twos.
 * @param {{beats:number, door:number}[]} slots
 * @param {number} doorCount
 */
function ensureDoorVariety(slots, doorCount) {
  if (doorCount < 2 || slots.length < 2) return slots;

  const used = new Set(slots.map((slot) => slot.door));
  if (used.size >= Math.min(2, doorCount)) return slots;

  // Send every other arrival to the next door around, which keeps the pattern's internal
  // spacing untouched and only changes where enemies come from.
  return slots.map((slot, i) => (i % 2 === 1 ? { ...slot, door: (slot.door + 1) % doorCount } : slot));
}

/**
 * How many enemies the next wave throws at the player.
 *
 * The very first room of the run — 1-1, and only that one — stays deliberately light: it is
 * the player's one look at the loop before the difficulty commits. Every other room, on every
 * floor, hits noticeably harder than the old formula did; this is a direct response to the
 * game reading as too easy overall, not a floor-1-only change.
 * @param {Room} room
 */
function waveSize(room) {
  const floor = room.floor;
  // The whole game doubled its enemy counts across the board — the previous version was
  // reading as too easy even after earlier difficulty passes.
  if (floor.index === 1 && room.roomIndex === 0) {
    return Math.min(12, (2 + room.waveIndex) * 2);
  }
  const base = 4 + Math.floor(floor.index * 0.8) + room.waveIndex;
  // Élite keeps its own already-tuned "200% more than a normal wave" multiplier applied to
  // the *undoubled* base — stacking the general x2 on top of that as well would compound to
  // 6x instead of the intended 3x, which is what blew a single élite room's total headcount
  // out past what the room's alarm-then-fight structure can actually clear in time.
  return room.type === "elite" ? Math.min(24, base * 3) : Math.min(24, base * 2);
}

/**
 * Weight in favour of melee/no-`fireRate` enemies over ranged shooters when a wave draws its
 * archetypes. A screen full of things you have to close distance on reads as a fight; a
 * screen full of things that shoot at you from across the room reads as a bullet-hell — the
 * pool should lean toward the former without ranged threats disappearing entirely.
 * @param {import('../data/floors.js').FloorData} floor @param {import('../core/rng.js').Rng} rng
 */
function pickWaveEnemy(floor, rng) {
  const pool = floor.enemies;
  const weights = pool.map((id) => (ENEMIES_BY_ID.get(id)?.fireRate ? 1 : 2.5));
  const total = weights.reduce((sum, w) => sum + w, 0);
  let roll = rng.next() * total;
  for (let i = 0; i < pool.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

/** Queues one wave's worth of telegraphed spawns. */
function startWave(room, rng) {
  room.waveIndex++;
  const floor = room.floor;
  const count = waveSize(room);
  room.waveSize = count;

  // A wave is a musical phrase, not a trickle. The pattern decides which beat each enemy
  // arrives on and which door it comes from, so the doors flash in rhythm and the shape of
  // the wave can be heard before it is seen.
  const pattern = pickWavePattern(room.doors.length, rng);
  room.patternName = pattern.name;
  const slots = ensureDoorVariety(pattern.schedule(count, room.doors.length, rng), room.doors.length);

  // One bar of lead-in, so the first arrival of a wave is never a surprise.
  const lead = MUSIC.beatsPerBar;

  // Budgeted by actual enemy bodies, not by pick count: a groupSize enemy like the flanker
  // puts several bodies on screen from one pick, so counting picks instead of bodies would
  // let a run of trio-spawns blow straight through the wave-size formula.
  let spawned = 0;
  let i = 0;
  while (spawned < count) {
    const slot = slots[i] ?? { beats: i * 2, door: i % room.doors.length };
    const enemyId = pickWaveEnemy(floor, rng);
    const groupSize = Math.max(1, Math.round(ENEMIES_BY_ID.get(enemyId)?.groupSize ?? 1));
    const doorIndex = Math.min(room.doors.length - 1, Math.max(0, slot.door));
    const door = room.doors[doorIndex];

    // The archetype's own telegraph time remains the floor, whatever the tempo does.
    const delay = Math.max(ROOM.telegraphTime, timeToBeat(lead + slot.beats));
    room.pending.push({ enemyId, doorIndex, delay });

    // The door blinks from now until the last enemy assigned to it has emerged.
    door.telegraph = Math.max(door.telegraph, delay);
    door.color = colorFor(enemyId, floor);

    spawned += groupSize;
    i++;
  }
}

/** Opens the exit and announces the clear. */
function clearRoom(room) {
  room.state = "cleared";
  room.exit.open = true;
  for (const door of room.doors) door.open = true;
  // Any enemy bullet still in flight the instant the last enemy dies is now unattributable
  // damage waiting to happen: the player did nothing wrong and has nothing left to dodge.
  clearEnemyShots();
  emit(EVENTS.CLEAR_ROOM, { room });
}

/** The enemy appears right where its spawn point is — already just outside the arena. */
function spawnPointFor(door) {
  return { x: door.x, y: door.y };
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
