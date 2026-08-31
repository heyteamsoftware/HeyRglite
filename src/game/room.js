/**
 * A room: one screen, a set of spawn points, and the waves that come out of them.
 *
 * Spawn points land anywhere along the top, left or right edge of the grid — never the
 * bottom, which stays the player's one safe approach — with no fixed anchors and no door
 * graphic. The contract with the player survives the doors going away: every arrival is still
 * scheduled a beat or more ahead and still announced, as a closing ring in the incoming
 * enemy's colour rather than as a blinking door.
 */

import { emit, EVENTS } from "../core/events.js";
import { MUSIC } from "../data/balance.js";
import { pickWavePattern } from "../data/waves.js";
import { ENEMIES_BY_ID } from "../data/enemies.js";
import { arena } from "./arena.js";
import { enemies, spawnEnemy, clearEnemies, resetDashers } from "./enemies.js";
import { resetMissiles } from "./missiles.js";
import { resetAsteroids } from "./asteroids.js";
import { resetAsteroidField, updateAsteroidField } from "./asteroidfield.js";
import { createCruiser } from "./cruiser.js";
import { createBoss } from "./bosses.js";
import { timeToBeat } from "../core/rhythm.js";
import { clearProjectiles, clearEnemyShots } from "./projectiles.js";
import { createPedestals, clearPickups } from "./pickups.js";
import { pickRoomTrack } from "./soundtrack.js";

/** Fraction of the current wave still allowed to be alive before the next one starts — the
 *  next wave fires once the room drops to this fraction remaining, not once it's fully clear.
 *  Was 0.3 (next wave at 70% dead); dropped to 0.1 (90% dead) so waves stop stacking on top of
 *  each other mid-fight and the room actually gives a breather between them. Infinity Hard
 *  (see room.hard) uses the old 0.3 — the overlap this softened is exactly what that mode is
 *  meant to bring back. */
const NEXT_WAVE_THRESHOLD = 0.1;
const NEXT_WAVE_THRESHOLD_HARD = 0.3;

/** Infinity Hard's own per-floor wave-count range, indexed by floor.index-1 — the exact
 *  ranges every floor used before the "how many waves can a room throw" balance pass that
 *  softened them (see FLOORS' own `waves` field in data/floors.js). Kept here rather than as
 *  a second field on FLOORS since it's a game-mode toggle, not floor identity. */
const HARD_MODE_WAVES = [
  [2, 3],
  [2, 4],
  [3, 4],
  [3, 4],
  [3, 4],
];

/** Chance a plain combat room also gets a smaller mothership on top of its normal waves. */
const MOTHERSHIP_MINI_CHANCE = 0.1;

/** Chance a combat room is a themed "special combat" — every wave drawn from one archetype. */
const SPECIAL_COMBAT_CHANCE = 0.2;

/** Chance a plain combat room is instead a "Rescata al crucero" room. Rare, and its own thing. */
const RESCUE_CHANCE = 0.06;

/** Chance of a survival room: endure the clock instead of clearing a wave pool. */
const SURVIVAL_CHANCE = 0.05;
/** Chance of a minefield room: an ordinary combat room with a static hazard field on top. */
const MINEFIELD_CHANCE = 0.06;
/** Chance of an asteroid field room: an ordinary wave pool (see its own 0.7 multiplier in
 *  waveCount below) fought with the rocks never stopping on top of it — clearing the waves is
 *  what actually ends the room, same as any other combat room. */
const ASTEROID_FIELD_CHANCE = 0.05;
/** How long a survival room's clock runs. */
export const SURVIVAL_DURATION = 32;
/** High enough that a survival room's clock always runs out before the wave pool does. */
const SURVIVAL_WAVE_COUNT = 30;
/** Minefield layout: mine count and blast radius. */
const MINEFIELD_MINE_COUNT = 14;
const MINEFIELD_MINE_RADIUS = 26;

/** Of the rooms that roll special, the chance it's a 3-mothership swarm instead of a themed wave pool. */
const MOTHERSHIP_SWARM_CHANCE = 0.25;

/** Seconds after a room opens before any mothership (mini, full or swarm) actually arrives. */
const MOTHERSHIP_SPAWN_DELAY = 10;

/** Same beat of normal combat before an elite room's own named threat drops in. */
const ELITE_SPAWN_DELAY = 10;
/** How long the floor's one guaranteed snake waits before it actually arrives. */
const SNAKE_SPAWN_DELAY = 3;
/** The six new elite archetypes, floor 3 and up only — one per elite room, on top of its usual mothership. */
export const ELITE_ENEMY_IDS = [
  "duoElite",
  "summonerElite",
  "regenElite",
  "coreElite",
  "fragmenterElite",
  "temporalElite",
];

/** Seconds the titan spends visibly arriving through hyperspace before it can be hit. */
export const MOTHERSHIP_TITAN_WARP_DELAY = 2.4;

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

/** How long an elite room blares its warning before its doors start unlocking. */
const ELITE_ALARM_DURATION = 2.4;

/**
 * Seconds the "3, 2, 1, BOSS FIGHT" announcer line takes — the boss holds still and does
 * nothing until this runs out, so the fight never actually starts while the line is still
 * playing. Matches the recorded clip's own length; the room only knows this as a fixed count
 * of simulated seconds, not the real audio, which is what keeps it deterministic.
 */
export const BOSS_INTRO_DURATION = 4.3;

/**
 * @typedef {object} Door
 * @property {string} id
 * @property {string} side
 * @property {number} x @property {number} y
 * @property {string} [color]  used only by the exit, which is the one door still drawn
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
 * @param {string} type room type — see FLOOR_PLANS in data/floors.js
 * @param {import('../core/rng.js').Rng} rng
 * @param {string} [forceVariant] development only: forces a combat room's sub-roll —
 *   'special' | 'rescue' | 'mothershipSwarm' — instead of leaving it to chance, so that
 *   variant can be reached directly for testing.
 * @param {number} [waveScale] a quiet difficulty nudge from how the run is going so far — see
 *   waveScaleFor() in run.js. 1 is the floor's own unmodified wave size.
 * @param {string} [forceEnemyId] development only: pins a forced 'special' room's enemy to
 *   this exact id instead of rolling one from the floor's own pool.
 * @param {boolean} [spawnSnake] true for a room one of this floor's own guaranteed snakes was
 *   assigned to — see run.snakeRoomIndices in run.js, picked the same way cometRoomIndex is
 *   (one snake on floors 1-3, two on floors 4-5).
 */
/**
 * Builds a "Rescata al crucero" room's own ship — a coin flip between the horizontal crossing
 * (left edge to right, the original) and a vertical one (bottom edge to top, hull rotated 90°
 * to the left) — see createCruiser()'s own `orientation` doc for what each actually does. The
 * vertical crossing reads as the harder of the two: the arena is taller than it is wide, so it
 * spends noticeably longer on screen exposed to fire than a horizontal crossing's own shorter
 * span does.
 * @param {import('../core/rng.js').Rng} rng
 */
function createRescueCruiser(rng) {
  const orientation = rng.chance(0.5) ? "vertical" : "horizontal";
  if (orientation === "vertical") {
    return createCruiser(arena.left + arena.width * 0.42, arena.bottom + 130, "rescue", "vertical");
  }
  return createCruiser(arena.left - 130, arena.top + arena.height * 0.42, "rescue", "horizontal");
}

export function createRoom(
  floor, roomIndex, type, rng, forceVariant = "", waveScale = 1, forceEnemyId = "", spawnSnake = false,
  hard = false,
) {
  clearEnemies();
  clearProjectiles();
  resetDashers();
  resetMissiles();
  resetAsteroids();
  resetAsteroidField();
  // Uncollected gold does not follow the player between rooms; it is a reason to sweep the
  // arena before leaving.
  clearPickups();

  // Floor 1 opens on two doors, not one — the opening room still gets a slightly gentler
  // wave (see startWave), but never a single-spawn trickle. Every other room jumps straight
  // to the full spread: six simultaneous spawn points, twelve in an elite room.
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
  // A rarer variant of the theme: not one archetype repeated through the wave pool, but three
  // mini motherships dropped in together, each on its own delayed arrival.
  let mothershipSwarm = false;
  // "Rescata al crucero": an allied ship fighting alongside the player for the room, checked
  // first and independently of the themed roll above so the two never land in the same room.
  let rescue = false;
  // Endure the clock, not the wave pool — see the survival check in updateRoom().
  let survival = false;
  // An ordinary combat room with a static hazard field laid over it — same waves, same
  // wave budget, just mines to dodge on top.
  let minefield = false;
  // A combat room where huge, splitting asteroids never stop arriving from every side, on top
  // of a lighter-than-usual enemy wave pool — the actual objective is clearing the field, not
  // the enemies. See asteroidfield.js for the rocks themselves.
  let asteroidField = false;
  // Test-menu only: drops one named elite in immediately, on top of an otherwise normal
  // combat room, so each of the six can be looked at on its own without waiting on the
  // elite-room roll.
  let eliteTestId = "";

  if (forceVariant && type === "combat") {
    // A forced variant skips both the opening-room guard and the rng roll entirely — it is
    // only ever set from the test menu, where reaching the room immediately is the point.
    if (forceVariant === "rescue") {
      rescue = true;
    } else if (forceVariant === "survival") {
      survival = true;
    } else if (forceVariant === "minefield") {
      minefield = true;
    } else if (forceVariant === "asteroidField") {
      asteroidField = true;
    } else if (forceVariant === "eliteTest") {
      eliteTestId = forceEnemyId && ELITE_ENEMY_IDS.includes(forceEnemyId) ? forceEnemyId : ELITE_ENEMY_IDS[0];
    } else if (forceVariant === "mothershipSwarm") {
      special = true;
      mothershipSwarm = true;
      specialEnemyId = "mothershipMini";
    } else if (forceVariant === "special") {
      // A specific enemy the test menu asked for, verified against the floor's own pool
      // so a stray id from an earlier floor can't silently spawn nothing.
      if (forceEnemyId && floor.enemies.includes(forceEnemyId)) {
        special = true;
        specialEnemyId = forceEnemyId;
      } else {
        const candidates = floor.enemies.filter((id) => id !== "sentry" && id !== "chainer");
        if (candidates.length > 0) {
          special = true;
          specialEnemyId = rng.pick(candidates);
        }
      }
    }
  } else {
    rescue = type === "combat" && !isOpeningRoom && rng.chance(RESCUE_CHANCE);
    if (!rescue && type === "combat" && !isOpeningRoom && rng.chance(SURVIVAL_CHANCE)) {
      survival = true;
    }
    if (!rescue && !survival && type === "combat" && !isOpeningRoom && rng.chance(MINEFIELD_CHANCE)) {
      minefield = true;
    }
    if (
      !rescue && !survival && !minefield &&
      type === "combat" && !isOpeningRoom && rng.chance(ASTEROID_FIELD_CHANCE)
    ) {
      asteroidField = true;
    }
    if (
      !rescue && !survival && !minefield && !asteroidField &&
      type === "combat" && !isOpeningRoom && rng.chance(SPECIAL_COMBAT_CHANCE)
    ) {
      const candidates = floor.enemies.filter((id) => id !== "sentry" && id !== "chainer");
      if (candidates.length > 0) {
        special = true;
        specialEnemyId = rng.pick(candidates);
        // The swarm room (and the titan that follows it) is a real fight now, not floor 1's
        // problem: three ships each with their own cannon, doubled swarmling output, then a
        // titan with two cannons and missiles besides — an ungeared opening-floor player has
        // nothing to meet that with.
        if (floor.index > 1 && rng.chance(MOTHERSHIP_SWARM_CHANCE)) {
          mothershipSwarm = true;
          specialEnemyId = "mothershipMini";
        }
      }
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
    open: false,
    isExit: false,
  }));

  // The exit is always top-centre, so the player never hunts for it — but pulled down off the
  // wall itself and into the combat zone proper, since a black hole reads as a hazard in the
  // room rather than a threshold on its edge.
  /** @type {Door} */
  const exit = {
    id: "exit",
    side: "top",
    x: arena.left + arena.width * 0.5,
    y: arena.top + 70,
    color: "#5dffa0",
    open: false,
    isExit: true,
  };

  // An elite room no longer piles on an extra wave on top of its bigger ones — the tripled
  // per-wave headcount below is already the entire point of the difficulty spike. A mothership
  // swarm room skips the wave pool entirely — a minefield room keeps the normal wave pool, the
  // mines are just laid over it. An asteroid field keeps a real wave pool too (0.7x, below) —
  // the drifting rocks are on top of the fight, not instead of it, and clearing it out is what
  // actually ends the room now, same as any other combat room.
  // Infinity Hard rolls from its own, harsher wave-count range instead of the floor's own
  // `waves` — see HARD_MODE_WAVES's own doc for why this lives here rather than as a second
  // field on FLOORS itself.
  const waveRange = hard ? HARD_MODE_WAVES[floor.index - 1] ?? floor.waves : floor.waves;
  const waveCount =
    type === "waves"
      ? Number.POSITIVE_INFINITY
      : type === "boss" || mothershipSwarm
        ? 0
        : survival
          ? SURVIVAL_WAVE_COUNT
          : asteroidField
            // Bumped from 0.5, then again from 0.7 — on floor 1's own narrow [2,3] range,
            // 0.7x rounded the common roll of 2 down to a single wave about half the time,
            // which read as a near-empty room (barely any enemies before it was just rocks
            // and done) rather than "a real fight with rocks on top of it", which is the
            // whole point per the comment below. The floor is now 2, not 1, so an asteroid
            // room can never drop below what a normal room's own minimum already is.
            ? Math.max(2, Math.round(rng.int(waveRange[0], waveRange[1]) * 0.85))
            : rng.int(waveRange[0], waveRange[1]);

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
      type === "combat" || type === "elite" || type === "boss" || type === "waves"
        ? "fighting"
        : "cleared",
    /** Modo Oleadas only: set true for one frame by updateRoom() when a mini-boss it injected
     *  into `boss` dies, since a "waves" room must never actually clearRoom() the way a real
     *  boss room does — see wavesmode.js's updateWavesMode(), which reads and clears this. */
    wavesModeBossDefeated: false,
    survival,
    survivalTimer: SURVIVAL_DURATION,
    minefield,
    /** @type {{x:number,y:number,radius:number}[]} */
    mines: minefield ? buildMinefield(rng) : [],
    /** The slow shockwave the room's actual last kill (or an ally cruiser going down) sets
     *  off — see startClearWave() in combat.js and updateClearWave() in run.js. Null whenever
     *  none is currently expanding. */
    clearWave: /** @type {{x:number,y:number,radius:number,maxRadius:number,speed:number,destructive:boolean,color:string|undefined,pulsedAt:number}|null} */ (null),
    /** True for the asteroid field room — see asteroidfield.js for the rocks, updateRoom()
     * for what keeps them coming, and scene.js for the render. Cleared the same way an
     * ordinary combat room is, by its own wave pool running dry — see the "remaining === 0"
     * check below. */
    asteroidField,
    waveCount,
    waveIndex: 0,
    /** Enemies spawned by the current wave, used to decide when the next one starts. */
    waveSize: 0,
    waveScale,
    /** Infinity Hard: waves grow across a room and overlap more instead of holding steady and
     *  giving a real breather — see waveSize() and NEXT_WAVE_THRESHOLD's own use below. */
    hard,
    /** @type {PendingSpawn[]} */
    pending: [],
    /** Seconds before the first wave, so the player can read the room. */
    startDelay: 0.8,
    /** Countdown for the elite security-alarm intro; 0 for every other room type. */
    alarmTime: isElite ? ELITE_ALARM_DURATION : 0,
    alarmDuration: isElite ? ELITE_ALARM_DURATION : 0,
    /** Countdown before the boss actually starts acting — 0 for every other room type. */
    bossIntroTime: type === "boss" ? BOSS_INTRO_DURATION : 0,
    /** Name of the rhythm pattern the current wave is playing. Shown in the HUD. */
    patternName: "",
    /** True for a themed "special combat" room — see `specialEnemyId`. */
    special,
    /** The one archetype every wave draws from, when `special` is true. */
    specialEnemyId,
    /** @type {{enemyId:string, x:number, y:number, timer:number}[]} Motherships not yet arrived. */
    mothershipSpawns: [],
    /** @type {{enemyId:string, x:number, y:number, timer:number}[]} Elites not yet arrived. */
    eliteSpawns: [],
    /** The soundtrack this room plays, and the tempo everything in it is timed against. */
    track: pickRoomTrack(floor, roomIndex, type, rng),
    /**
     * True from the moment a combat room's reward orb drops until it is collected. The exit
     * refuses to trigger while this holds, so a reward can never be skipped by walking
     * straight past it to the door.
     */
    abilityOrbPending: false,
    /** True for a "Rescata al crucero" room — see `cruiser`. */
    rescue,
    /** @type {ReturnType<typeof createCruiser>|null} The allied ship, only in a rescue room. */
    cruiser: rescue ? createRescueCruiser(rng) : null,
    /** @type {ReturnType<typeof createCruiser>[]} The on-demand squadron, called in by
     * triggerCruiserSupport() from the rare violet orb — empty until then. */
    cruiserSquad: [],
    /** True for the 3-mothership swarm room — see the titan-trigger check in `updateRoom()`. */
    mothershipSwarm,
    /** Set once the titan has been queued, so its arrival is only ever triggered the one time. */
    titanTriggered: false,
  };

  // Non-combat rooms open immediately; they have nothing to clear.
  if (room.state === "cleared") room.exit.open = true;

  // The mothership stands apart from the wave budget entirely: an elite room always gets the
  // full one, and a plain combat room has a smaller chance of a weaker one instead. Neither
  // arrives at room start — both queue up and only actually spawn MOTHERSHIP_SPAWN_DELAY
  // seconds in, giving the player a beat of normal combat before a UFO shows up overhead.
  if (isElite) {
    room.mothershipSpawns.push({
      enemyId: "mothership",
      x: arena.left + arena.width * 0.5,
      y: arena.top + 38,
      timer: MOTHERSHIP_SPAWN_DELAY,
    });
    // Floor 3 and up only — an ungeared floor-1/2 player has nothing to answer a coordinated
    // threat like these with yet. Dropped in from the side rather than stacked on the
    // mothership's own top-centre arrival.
    if (floor.index >= 3) {
      room.eliteSpawns.push({
        enemyId: rng.pick(ELITE_ENEMY_IDS),
        x: rng.chance(0.5) ? arena.left + SPAWN_INSET : arena.right - SPAWN_INSET,
        y: arena.top + arena.height * 0.4,
        timer: ELITE_SPAWN_DELAY,
      });
    }
  } else if (mothershipSwarm) {
    // Three, spread evenly across the top so they don't spawn stacked on each other.
    const fractions = [0.25, 0.5, 0.75];
    for (const fx of fractions) {
      room.mothershipSpawns.push({
        enemyId: "mothershipMini",
        x: arena.left + arena.width * fx,
        y: arena.top + 28,
        timer: MOTHERSHIP_SPAWN_DELAY,
      });
    }
  } else if (type === "combat" && floor.index > 1 && rng.chance(MOTHERSHIP_MINI_CHANCE)) {
    // Floor 1 stays free of the bonus mini-mothership: with its own cannon and double spawn
    // rate now, it is a real fight, not the light bonus it used to be, and an ungeared
    // opening-floor player needs at least one floor to have something to face it with.
    room.mothershipSpawns.push({
      enemyId: "mothershipMini",
      x: arena.left + arena.width * 0.5,
      y: arena.top + 28,
      timer: MOTHERSHIP_SPAWN_DELAY,
    });
  }

  if (eliteTestId) {
    spawnEnemy(eliteTestId, arena.left + arena.width * 0.5, arena.top + 60, floor.healthScale);
  }

  // The floor's one guaranteed snake — a real, once-per-floor encounter rather than a pool
  // member that might never actually be rolled. Reuses the exact same delayed-spawn queue an
  // elite room's own named threat uses, just for a plain, harmless-until-shot wanderer instead.
  if (spawnSnake && type !== "boss") {
    room.eliteSpawns.push({
      enemyId: "snake",
      x: arena.left + arena.width * 0.5,
      y: arena.top + 50,
      timer: SNAKE_SPAWN_DELAY,
    });
  }

  return room;
}

/**
 * Lays out a static minefield: a ring of mines with a guaranteed-clear lane straight up the
 * middle, so the room is always solvable without memorising a layout.
 * @param {import('../core/rng.js').Rng} rng
 * @returns {{x:number, y:number, radius:number}[]}
 */
/** How far apart two mines' own centres have to land — twice the radius so their hitboxes
 *  never actually touch, plus a real gap on top so two mines never read as one fused blob
 *  even at a glance. */
const MINEFIELD_MIN_SPACING = MINEFIELD_MINE_RADIUS * 2 + 18;

function buildMinefield(rng) {
  const mines = [];
  const laneHalfWidth = 70;
  const minSpacingSq = MINEFIELD_MIN_SPACING * MINEFIELD_MIN_SPACING;
  let attempts = 0;
  while (mines.length < MINEFIELD_MINE_COUNT && attempts < MINEFIELD_MINE_COUNT * 12) {
    attempts++;
    const x = arena.left + arena.width * rng.next();
    const y = arena.top + arena.height * (0.15 + 0.7 * rng.next());
    // Keep the central lane clear so the exit is always reachable in a straight line.
    if (Math.abs(x - (arena.left + arena.width * 0.5)) < laneHalfWidth) continue;
    // Never on top of (or crowding right up against) a mine already placed — a minefield is
    // meant to be a field of individually readable hazards, not a chance at two overlapping
    // into what looks like one.
    let tooClose = false;
    for (const mine of mines) {
      const dx = x - mine.x;
      const dy = y - mine.y;
      if (dx * dx + dy * dy < minSpacingSq) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;
    mines.push({ x, y, radius: MINEFIELD_MINE_RADIUS });
  }
  return mines;
}

/** @typedef {ReturnType<typeof createRoom>} Room */

/**
 * Advances the room by one step: telegraphs, spawns and wave progression.
 * @param {Room} room
 * @param {import('./run.js').Run} run
 * @param {import('../core/rng.js').Rng} rng
 * @param {number} dt
 */
export function updateRoom(room, run, rng, dt) {
  // New rocks stop arriving the instant the room clears, same as every other room's own
  // hazards do — but this runs ahead of the fighting-only guard below regardless, since
  // whatever is already in flight still finishes drifting through rather than freezing in
  // place mid-air the moment the last enemy dies.
  if (room.asteroidField) updateAsteroidField(rng, dt, room.state === "fighting");

  if (room.state !== "fighting") return;

  // Mothership arrivals run on their own clock, independent of the alarm, the wave scheduler
  // and everything else below — a queued ship counts down and drops in the instant its timer
  // expires, whatever else the room is doing at that moment.
  for (let i = room.mothershipSpawns.length - 1; i >= 0; i--) {
    const spawn = room.mothershipSpawns[i];
    spawn.timer -= dt;
    if (spawn.timer > 0) continue;
    spawnEnemy(spawn.enemyId, spawn.x, spawn.y, room.floor.healthScale);
    room.mothershipSpawns.splice(i, 1);
  }

  // Same idea, same independent clock, for an elite room's named threat.
  for (let i = room.eliteSpawns.length - 1; i >= 0; i--) {
    const spawn = room.eliteSpawns[i];
    spawn.timer -= dt;
    if (spawn.timer > 0) continue;
    spawnEnemy(spawn.enemyId, spawn.x, spawn.y, room.floor.healthScale);
    room.eliteSpawns.splice(i, 1);
  }

  // A boss room is cleared when the boss dies, whatever else is on screen. Modo Oleadas
  // injects a mini-boss into this same `boss` field (see wavesmode.js) to get this exact
  // spawn-pausing behaviour for free, but a "waves" room must never actually clearRoom() —
  // there is no next room to jump to. It just drops the boss and flags the kill for
  // updateWavesMode() to grant its own reward and let waves resume.
  if (room.boss) {
    if (room.boss.dead) {
      enemies.clear();
      if (room.type === "waves") {
        room.boss = null;
        room.wavesModeBossDefeated = true;
      } else {
        clearRoom(room);
      }
    }
    return;
  }

  // Survival: the clock, not the wave pool, decides when this room is over — clearing the
  // instant it hits zero, whatever is still on screen. waveCount is set high enough (see
  // createRoom) that it never runs out on its own first.
  if (room.survival) {
    room.survivalTimer -= dt;
    if (room.survivalTimer <= 0) {
      clearRoom(room);
      return;
    }
  }

  // Rescata al crucero: the wave pool is no longer the win condition at all — the crucero
  // limping all the way across from the left edge to the right is. It clears the instant that
  // happens, whatever is still on screen, exactly like survival's own clock does above. If it
  // gets destroyed first instead, this simply never fires and the room falls through to the
  // ordinary wave-clear below, which still runs the whole time as the fallback way out.
  if (room.rescue && room.cruiser?.crossed) {
    clearRoom(room);
    return;
  }

  // The elite alarm holds the whole wave scheduler back while it plays, so the player gets a
  // beat to brace before anything can come through.
  if (room.alarmTime > 0) {
    room.alarmTime = Math.max(0, room.alarmTime - dt);
    return;
  }

  if (room.startDelay > 0) {
    room.startDelay -= dt;
    // A waveCount of 0 means "no wave pool" (the mothership swarm room, which fights
    // entirely through its own delayed-spawn queue) — without this guard the first wave
    // fired regardless of waveCount and threw a full wave's worth of `specialEnemyId` in on
    // top of the queued ships.
    if (room.startDelay <= 0 && room.waveCount > 0) startWave(room, run, rng);
    return;
  }

  // Resolve pending spawns whose telegraph has finished.
  for (let i = room.pending.length - 1; i >= 0; i--) {
    const spawn = room.pending[i];
    spawn.delay -= dt;
    if (spawn.delay > 0) continue;

    const door = room.doors[spawn.doorIndex];
    const point = spawnPointFor(door);
    const outside = outsideSpawnPoint(door);
    const enemy = spawnEnemy(spawn.enemyId, outside.x, outside.y, room.floor.healthScale);
    if (enemy) {
      enemy.entering = true;
      enemy.enterTargetX = point.x;
      enemy.enterTargetY = point.y;
    }
    room.pending.splice(i, 1);
  }

  if (room.pending.length > 0) return;

  // Next wave once the current one is mostly dead, rather than fully cleared. The floor's own
  // guaranteed snake doesn't count toward this: it arrives on its own independent clock (see
  // eliteSpawns above), not as part of any wave's budget, and is meant to be a lingering
  // hazard the player can leave wandering the room rather than something that holds the next
  // wave hostage until it's hunted down too.
  let remaining = 0;
  for (let i = 0; i < enemies.count; i++) {
    if (enemies.items[i].behavior !== "snake") remaining++;
  }
  if (room.waveIndex < room.waveCount) {
    const threshold = room.hard ? NEXT_WAVE_THRESHOLD_HARD : NEXT_WAVE_THRESHOLD;
    if (remaining <= Math.floor(room.waveSize * threshold)) {
      startWave(room, run, rng);
    }
    return;
  }

  // A wave-less room (a boss room aside) is a mothership swarm: don't call it cleared while
  // its ships are still queued up and yet to arrive.
  if (room.mothershipSpawns.length > 0) return;

  // The swarm room's finale: once the three minis are down and nothing else is queued, the
  // titan itself arrives — queued the same way any mothership is, so its own warp-in delay
  // (see the renderer, which watches for this exact enemyId) plays before it's actually hit.
  if (room.mothershipSwarm && !room.titanTriggered && remaining === 0) {
    room.titanTriggered = true;
    room.mothershipSpawns.push({
      enemyId: "mothershipTitan",
      x: arena.left + arena.width * 0.5,
      y: arena.top + 60,
      timer: MOTHERSHIP_TITAN_WARP_DELAY,
    });
    return;
  }

  // A rescue room's own wave pool running dry is not a win any more — only the crucero
  // actually finishing its crossing is (see the check above). The one exception is the
  // crucero already being destroyed: then there is nothing left to wait on, and clearing the
  // room the ordinary way is what lets the player leave rather than being stuck in an empty
  // room forever. The asteroid field has no such exception any more — its wave pool running
  // dry clears it exactly like an ordinary combat room, the rocks it leaves still drifting
  // being purely cosmetic at that point (updateAsteroidField() stops spawning new ones the
  // instant room.state leaves "fighting", same as it always has).
  if (remaining === 0 && (!room.rescue || room.cruiser?.destroyed)) {
    clearRoom(room);
  }
}

/**
 * Guarantees a wave actually uses more than one door when the room has more than one.
 *
 * A rhythm pattern picks spawn points somewhat freely — the Triplet pattern in particular
 * repeats the same one for a group of three — so on a small wave it can collapse to a single
 * point by chance. That reads as broken telegraphy: a room that visibly opened several spawn
 * points and only ever uses one. The guarantee is a no-op for a single-point room.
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
  // Modo Oleadas has no floor to key off — its own curve grows continuously with the wave
  // count instead. See wavesModeWaveSize()'s own doc for the formula.
  if (room.type === "waves") return wavesModeWaveSize(room);

  const floor = room.floor;
  // The whole game doubled its enemy counts across the board — the previous version was
  // reading as too easy even after earlier difficulty passes.
  if (floor.index === 1 && room.roomIndex === 0) {
    return Math.round(Math.min(12, (2 + room.waveIndex) * 2) * room.waveScale);
  }
  // No longer growing by `room.waveIndex` on a normal run — a room's 4th wave used to be
  // systematically bigger than its 1st (each wave added its own index straight into the
  // base), stacking on top of the overlap above to make a long room feel like it kept
  // escalating without ever letting up. Wave size now holds steady across a room, varying
  // only by floor — except in Infinity Hard, which deliberately brings that escalation back.
  const base = 4 + Math.floor(floor.index * 0.8) + (room.hard ? room.waveIndex : 0);
  // Elite keeps its own already-tuned "200% more than a normal wave" multiplier applied to
  // the *undoubled* base — stacking the general x2 on top of that as well would compound to
  // 6x instead of the intended 3x, which is what blew a single elite room's total headcount
  // out past what the room's alarm-then-fight structure can actually clear in time.
  const capped = room.type === "elite" ? Math.min(60, base * 3) : Math.min(40, base * 2);
  return Math.round(capped * room.waveScale);
}

/**
 * Modo Oleadas' own wave-size curve: grows with `room.waveIndex` directly instead of
 * `floor.index`, since an endless single arena has no floor to key off. Same doubled-base
 * shape as an ordinary combat room's own formula, just continuous rather than a five-step
 * staircase, and capped higher since there is no elite/combat split to cap separately —
 * the elite/miniboss/swarm/bounty events layer their own enemies on top via the delayed-
 * arrival queues instead of through this count. See wavesmode.js for the event cadence.
 * @param {Room} room
 */
function wavesModeWaveSize(room) {
  const base = 4 + Math.floor(room.waveIndex * 0.35);
  const capped = Math.min(80, base * 2);
  return Math.round(capped * room.waveScale);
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

/** 1-1 stays a melee-first introduction — at most this many shooters on screen at once, across
 *  every wave, so the player's very first room never turns into a bullet-hell before they've
 *  even learned to dodge. */
const MAX_OPENING_ROOM_SHOOTERS = 2;

/** How many times a chainer is allowed to actually appear across a whole floor — not a
 *  live-at-once count, a real total (see run.chainerFloorSpawns) — floors 1 and 2 once each,
 *  floor 3 twice, floors 4 and 5 doubled again to four each (alongside the snake's own
 *  floor-4/5 doubling — see snakeRoomIndices in floor.js). Finding one still has to read as a
 *  real, occasional moment on the earlier floors; the late floors can afford it as a routine
 *  hazard by then. */
const CHAINER_FLOOR_LIMIT = [1, 1, 2, 4, 4];

/** Shooters (fireRate > 0) already alive or already queued this room, across every wave so far. */
function countShooters(room) {
  let n = 0;
  for (let i = 0; i < enemies.count; i++) {
    if ((ENEMIES_BY_ID.get(enemies.items[i].id)?.fireRate ?? 0) > 0) n++;
  }
  for (const p of room.pending) {
    if ((ENEMIES_BY_ID.get(p.enemyId)?.fireRate ?? 0) > 0) n++;
  }
  return n;
}

/**
 * Queues one wave's worth of telegraphed spawns.
 * @param {Room} room @param {import('./run.js').Run} run @param {import('../core/rng.js').Rng} rng
 */
function startWave(room, run, rng) {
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
  // elite rooms into fights the simulator could never actually finish.
  const bodyCap = Math.max(count * 2, 40);
  let spawned = 0;
  let bodies = 0;
  let i = 0;
  while (spawned < count && bodies < bodyCap) {
    const slot = slots[i] ?? { beats: i * 2, door: i % room.doors.length };
    let enemyId = room.special ? room.specialEnemyId : pickWaveEnemy(floor, rng);
    // 1-1 only: the player's one gentle first look at the loop — no shooter pile-up (see the
    // cap below) and, on top of that, no chainer at all. Latching the very first fight is not
    // the introduction this room is meant to be.
    const isOpeningRoom = floor.index === 1 && room.roomIndex === 0;
    // Planta 1 only: the snake's own guaranteed room never also rolls a chainer — one
    // segmented-body hazard is plenty for a player still this early, and the two behaviors
    // fighting each other for the same doors made the room read as chaotic rather than tense.
    const isFloor1SnakeRoom = floor.index === 1 && run.snakeRoomIndices.includes(room.roomIndex);
    // A room this size can end up with sentries watching every wall at once — capped so a
    // couple of them stay a real, trackable threat instead of turning into a crossfire.
    if (enemyId === "sentry" && countSentries(room) >= MAX_SENTRIES_PER_ROOM) {
      for (let retry = 0; retry < 6 && enemyId === "sentry"; retry++) enemyId = pickWaveEnemy(floor, rng);
      if (enemyId === "sentry") enemyId = floor.enemies.find((id) => id !== "sentry") ?? enemyId;
    }
    // A real per-floor budget, not a per-room one — see CHAINER_FLOOR_LIMIT's own doc. Every
    // pick that actually sticks debits it immediately, so a kill-and-requeue in the same room
    // can't spend more than the floor was ever meant to hand out.
    if (
      enemyId === "chainer" &&
      (isOpeningRoom ||
        isFloor1SnakeRoom ||
        run.chainerFloorSpawns >= (CHAINER_FLOOR_LIMIT[floor.index - 1] ?? 2))
    ) {
      for (let retry = 0; retry < 6 && enemyId === "chainer"; retry++) enemyId = pickWaveEnemy(floor, rng);
      if (enemyId === "chainer") enemyId = floor.enemies.find((id) => id !== "chainer") ?? enemyId;
    } else if (enemyId === "chainer") {
      run.chainerFloorSpawns++;
    }
    if (
      isOpeningRoom &&
      (ENEMIES_BY_ID.get(enemyId)?.fireRate ?? 0) > 0 &&
      countShooters(room) >= MAX_OPENING_ROOM_SHOOTERS
    ) {
      const melee = floor.enemies.find((id) => !(ENEMIES_BY_ID.get(id)?.fireRate ?? 0));
      if (melee) enemyId = melee;
    }
    const groupSize = Math.max(1, Math.round(ENEMIES_BY_ID.get(enemyId)?.groupSize ?? 1));
    const doorIndex = Math.min(room.doors.length - 1, Math.max(0, slot.door));

    // No minimum wait floor any more: a spawn fires exactly on its scheduled beat, with
    // nothing forcing it to lag behind the tempo for synchronisation's sake.
    const delay = timeToBeat(lead + slot.beats);
    room.pending.push({ enemyId, doorIndex, delay });

    // A group archetype normally rides free on the budget: a flanker trio or an invader swarm
    // is a bonus encounter layered on a wave of individuals, not part of its headcount. That
    // only holds while the wave is drawing from a mixed pool. In a themed room where *every*
    // pick is the same group archetype there are no individuals for it to be a bonus on top
    // of, so `spawned` never moved and only the body cap ended the loop — a "special combat"
    // room of invaders opened with forty bodies at once. There, the group pays its own way.
    if (groupSize === 1 || room.special) spawned += groupSize;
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

/** The enemy's real destination once it's done entering: its telegraphed spawn point, just
 * inside the wall — where every enemy used to appear directly before the walk-in existed. */
function spawnPointFor(door) {
  return { x: door.x, y: door.y };
}

/** How far outside the grid a fresh spawn actually appears, before walking in to its door. */
const OUTSIDE_SPAWN_DISTANCE = 60;

/**
 * Where an enemy actually materialises for a wave spawn: straight out from its door, clear of
 * the grid entirely, so updateEnemies()'s "entering" walk-in has real distance to cover.
 * @param {Door} door
 */
function outsideSpawnPoint(door) {
  if (door.side === "left") return { x: door.x - OUTSIDE_SPAWN_DISTANCE, y: door.y };
  if (door.side === "right") return { x: door.x + OUTSIDE_SPAWN_DISTANCE, y: door.y };
  return { x: door.x, y: door.y - OUTSIDE_SPAWN_DISTANCE };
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
