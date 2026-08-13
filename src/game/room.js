/**
 * A room: one screen, a set of spawn points, and the waves that come out of them.
 *
 * Spawn points land anywhere along the top, left or right edge of the grid — never the
 * bottom, which stays the player's one safe approach — no fixed anchors, no door graphic.
 * The enemy appearing there and stepping in is the only telegraph now.
 */

import { emit, EVENTS } from "../core/events.js";
import { MUSIC } from "../data/balance.js";
import { pickWavePattern } from "../data/waves.js";
import { ENEMIES_BY_ID } from "../data/enemies.js";
import { arena } from "./arena.js";
import { enemies, spawnEnemy, clearEnemies, resetDashers } from "./enemies.js";
import { resetMissiles } from "./missiles.js";
import { createBoss } from "./bosses.js";
import { timeToBeat } from "../core/rhythm.js";
import { clearProjectiles, clearEnemyShots } from "./projectiles.js";
import { createPedestals, clearPickups } from "./pickups.js";
import { pickRoomTrack } from "./soundtrack.js";

/** Fraction of a wave that must be dead before the next one starts. Keeps the pace up. */
const NEXT_WAVE_THRESHOLD = 0.3;

/** Chance a plain combat room also gets a smaller mothership on top of its normal waves. */
const MOTHERSHIP_MINI_CHANCE = 0.25;

/** Chance a combat room is a themed "special combat" — every wave drawn from one archetype. */
const SPECIAL_COMBAT_CHANCE = 0.2;

/**
 * How far inside the arena boundary a spawn point sits. Just inside, not outside it — the
 * HUD occupies the space above the arena rectangle, so anything spawned there would appear
 * to emerge from behind the HUD instead of from the grid itself.
 */
const SPAWN_INSET = 20;

/**
 * Scatters `count` spawn points anywhere across the top, left or right edge of the grid —
 * never the bottom, which stays the one direction the player never has to watch. No fixed
 * anchors, no door shape drawn at all: the enemy appearing there and stepping in is the only
 * telegraph. Walking the three open sides as one continuous perimeter (rather than picking a
 * side per point) keeps `count` spawns spread evenly around the room instead of clumping on
 * whichever side chance favours.
 * @param {number} count @param {import('../core/rng.js').Rng} rng
 */
function randomSpawnPoints(count, rng) {
  const leftLen = arena.height;
  const topLen = arena.width;
  const rightLen = arena.height;
  const total = leftLen + topLen + rightLen;
  const slice = total / count;
  const slots = [];
  for (let i = 0; i < count; i++) {
    // One random point per slice of the perimeter rather than one fully free roll each, so
    // `count` spawns spread around the three open sides instead of clumping by chance.
    const t = (slice * (i + rng.range(0.15, 0.85))) % total;
    slots.push({ id: `spawn${i}`, ...pointOnPerimeter(t, leftLen, topLen, rightLen) });
  }
  return slots;
}

/** Maps a distance walked along the open (non-bottom) perimeter to a side and position on it. */
function pointOnPerimeter(t, leftLen, topLen, rightLen) {
  if (t < leftLen) return { side: "left", fx: 0, fy: t / leftLen };
  t -= leftLen;
  if (t < topLen) return { side: "top", fx: t / topLen, fy: 0 };
  t -= topLen;
  return { side: "right", fx: 1, fy: t / rightLen };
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
  resetMissiles();
  // Uncollected gold does not follow the player between rooms; it is a reason to sweep the
  // arena before leaving.
  clearPickups();

  // Floor 1 opens on two doors, not one — the opening room still gets a slightly gentler
  // wave (see startWave), but never a single-spawn trickle. Every other room jumps straight
  // to the full spread: six simultaneous spawn points, twelve in an élite room.
  const isOpeningRoom = floor.index === 1 && roomIndex === 0;
  // No fixed anchors and no door shape drawn at all: any point along the top, left or right
  // edge can spawn an enemy, which then walks in from just inside the arena boundary. Never
  // the bottom — that stays the one direction a fully-geared player could otherwise ignore.
  const doorCount = isOpeningRoom ? 2 : type === "elite" ? 12 : 6;
  const slots = randomSpawnPoints(doorCount, rng);
  const isElite = type === "elite";

  // A themed room: every wave draws from exactly one archetype instead of the floor's whole
  // pool. Never the opening room (still meant to be a gentle, varied first look) and never
  // sentry, which is excluded from the roll entirely — a room that is nothing but wall-hugging
  // missile turrets would be a chore, not a theme.
  let special = false;
  let specialEnemyId = "";
  if (type === "combat" && !isOpeningRoom && rng.chance(SPECIAL_COMBAT_CHANCE)) {
    const candidates = floor.enemies.filter((id) => id !== "sentry");
    if (candidates.length > 0) {
      special = true;
      specialEnemyId = rng.pick(candidates);
    }
  }

  /** @type {Door[]} */
  const doors = slots.map((slot, i) => ({
    id: slot.id,
    side: slot.side,
    x:
      slot.side === "left"
        ? arena.left + SPAWN_INSET
        : slot.side === "right"
          ? arena.right - SPAWN_INSET
          : arena.left + arena.width * slot.fx,
    y:
      slot.side === "top"
        ? arena.top + SPAWN_INSET
        : arena.top + arena.height * slot.fy,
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
    /** True for a themed "special combat" room — see `specialEnemyId`. */
    special,
    /** The one archetype every wave draws from, when `special` is true. */
    specialEnemyId,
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

  // The mothership stands apart from the wave budget entirely: an élite room always gets the
  // full one, hovering in from above the instant the room exists rather than waiting on the
  // wave scheduler, and a plain combat room has a smaller chance of a weaker one instead.
  // Spawned right at the top edge, just inside it, so its own behaviour's slow glide down to
  // its hover point reads as a UFO descending into the room rather than appearing in place.
  if (isElite) {
    spawnEnemy("mothership", arena.left + arena.width * 0.5, arena.top + 38, floor.healthScale);
  } else if (type === "combat" && rng.chance(MOTHERSHIP_MINI_CHANCE)) {
    spawnEnemy("mothershipMini", arena.left + arena.width * 0.5, arena.top + 28, floor.healthScale);
  }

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
  return room.type === "elite" ? Math.min(60, base * 3) : Math.min(40, base * 2);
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

/** How many sentries — spread across the whole edge, each with its own missile — a room allows at once. */
const MAX_SENTRIES_PER_ROOM = 2;

/** Sentries already alive or already queued this room, across every wave so far. */
function countSentries(room) {
  let n = 0;
  for (let i = 0; i < enemies.count; i++) if (enemies.items[i].id === "sentry") n++;
  for (const p of room.pending) if (p.enemyId === "sentry") n++;
  return n;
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

  // Budgeted by actual enemy bodies — except a groupSize archetype (the flanker trio, the
  // invader swarm) doesn't debit the budget at all: it's a bonus encounter layered on top of
  // the wave's normal headcount, not part of the tally. That exemption is uncapped by design,
  // so a second, hard ceiling on total bodies exists purely as a safety valve — without it a
  // run of bad luck could stack group spawns without limit, which is what turned a couple of
  // élite rooms into fights the simulator could never actually finish.
  const bodyCap = Math.max(count * 2, 40);
  let spawned = 0;
  let bodies = 0;
  let i = 0;
  while (spawned < count && bodies < bodyCap) {
    const slot = slots[i] ?? { beats: i * 2, door: i % room.doors.length };
    let enemyId = room.special ? room.specialEnemyId : pickWaveEnemy(floor, rng);
    // A room this size can end up with sentries watching every wall at once — capped so a
    // couple of them stay a real, trackable threat instead of turning into a crossfire.
    if (enemyId === "sentry" && countSentries(room) >= MAX_SENTRIES_PER_ROOM) {
      for (let retry = 0; retry < 6 && enemyId === "sentry"; retry++) enemyId = pickWaveEnemy(floor, rng);
      if (enemyId === "sentry") enemyId = floor.enemies.find((id) => id !== "sentry") ?? enemyId;
    }
    const groupSize = Math.max(1, Math.round(ENEMIES_BY_ID.get(enemyId)?.groupSize ?? 1));
    const doorIndex = Math.min(room.doors.length - 1, Math.max(0, slot.door));
    const door = room.doors[doorIndex];

    // No minimum wait floor any more: a spawn fires exactly on its scheduled beat, with
    // nothing forcing it to lag behind the tempo for synchronisation's sake.
    const delay = timeToBeat(lead + slot.beats);
    room.pending.push({ enemyId, doorIndex, delay });

    // The door blinks from now until the last enemy assigned to it has emerged.
    door.telegraph = Math.max(door.telegraph, delay);
    door.color = colorFor(enemyId, floor);

    if (groupSize === 1) spawned += 1;
    bodies += groupSize;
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
