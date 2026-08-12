/**
 * Enemy simulation. Behaviours are resolved from a lookup table keyed by the `behavior`
 * field in src/data/enemies.js, so adding an enemy that reuses a behaviour needs no code
 * here at all, and adding a new behaviour means adding one entry to BEHAVIORS.
 */

import { createPool } from "../core/pool.js";
import { emit, EVENTS } from "../core/events.js";
import { clamp, angleDelta, TAU } from "../core/math.js";
import { rhythm, timeToBeat, quantiseToBeats } from "../core/rhythm.js";
import { COLORS } from "../data/balance.js";
import { ENEMIES_BY_ID } from "../data/enemies.js";
import { arena, confine } from "./arena.js";
import { enemyShots, fire, playerShots } from "./projectiles.js";

/** Beats per full lateral sway cycle for the keepDistance weave. */
const STRAFE_CYCLE_BEATS = 2;

/** Radians per second the flanker trio's spiral angle sweeps. */
const FLANK_ANGULAR_SPEED = 0.8;
/**
 * The golden spiral's decay constant: r = r0 * e^(-b*theta), with b derived from the golden
 * ratio (ln(phi) per quarter turn) so the curve is an actual golden spiral, not merely "some"
 * logarithmic spiral.
 */
const FLANK_SPIRAL_B = Math.log(1.618) / (Math.PI / 2);
/** Starting radius of the spiral, in logical units — wide enough to read as circling in. */
const FLANK_START_RADIUS = 170;
/** How much visual spin one unit of movement speed adds per second. */
const FLANK_SPIN_PER_UNIT_SPEED = 0.045;

/**
 * Squadding: any plain "chase" enemy flying alone looks for another lone chaser of the same
 * archetype, closes the distance to it instead of the player, and once they meet, locks into
 * a shared squad that finishes filling from whoever else of that same type is nearby and
 * squadless. A formed squad closes on the player together instead of as separate bodies.
 */
const SQUAD_SEEK_RADIUS = 240;
const SQUAD_JOIN_RADIUS = 30;
/** Squads cap at a pair — unless a third happens to join, which promotes it into a trio. */
const SQUAD_SIZES = [2, 3];
/** Spacing between formation ranks, in units of the follower's own size. */
const SQUAD_RANK_SPACING = 2.4;
/** A trio moves faster and actively dodges incoming player fire — the reward for forming one. */
const TRIO_SPEED_MULTIPLIER = 1.5;
/** How far ahead a trio member looks for an incoming player shot to dodge. */
const TRIO_DODGE_RADIUS = 70;
/** How hard a trio steers sideways away from a shot it is about to dodge. */
const TRIO_DODGE_STRENGTH = 1.2;
let squadSizeCursor = 0;
let nextSquadId = 1;

/**
 * The 10-unit invader swarm: flies in as one Space-Invaders-style block, sweeping side to
 * side without attacking, then breaks apart into individual chasers once its formation timer
 * runs out.
 */
const INVADE_FORMATION_TIME = 3.2;
const INVADE_COLS = 5;
const INVADE_ROW_SPACING = 26;
const INVADE_COL_SPACING = 30;
const INVADE_SWAY_SPEED = 1.1;
const INVADE_SWAY_AMPLITUDE = 90;
const INVADE_DESCEND_SPEED = 18;

function createEnemy() {
  return {
    id: "",
    behavior: "chase",
    x: 0,
    y: 0,
    prevX: 0,
    prevY: 0,
    vx: 0,
    vy: 0,
    health: 1,
    maxHealth: 1,
    speed: 0,
    contactDamage: 0,
    size: 8,
    color: COLORS.hostile,
    range: 0,
    fireRate: 0,
    bulletSpeed: 0,
    bulletDamage: 0,
    telegraph: 0,
    /** Seconds until the next shot or action. */
    cooldown: 0,
    /** Generic per-behaviour timer, meaning depends on `state`. */
    stateTime: 0,
    /** Behaviour-local state name, e.g. 'approach' | 'winding' | 'dashing'. */
    state: "",
    /** Seconds of white flash left after being hit. Read by the renderer only. */
    flash: 0,
    /** Locked dash direction, set during the wind-up. */
    aimX: 0,
    aimY: 0,
    /** Facing angle, used by the tank's frontal armour and by shaped rendering. */
    facing: 0,
    /** Silhouette key. Behaviour and shape are independent on purpose. */
    shape: "square",
    /** Half-angle of frontal armour, 0 when unarmoured. */
    armorArc: 0,
    /** Enemy id spawned on death, and how many. */
    spawns: "",
    spawnCount: 0,
    /** Healing or shielding reach. */
    auraRadius: 0,
    /** Absorbs damage before health does. Granted by shielders. */
    shield: 0,
    /** Orbit phase, so a group of orbiters does not move as one. */
    phase: 0,
    /** Which beat of the musical cycle this enemy acts on. Splits a group into voices. */
    beatOffset: 0,
    /** --- Status effects. Damage per second and seconds remaining. --- */
    burnDps: 0,
    burnTime: 0,
    poisonDps: 0,
    poisonTime: 0,
    /** Movement multiplier from chill, 1 means unaffected. */
    slow: 1,
    slowTime: 0,
    /** Frozen enemies do not act at all. */
    frozenTime: 0,
    /** Incoming damage multiplier from acid. */
    vulnerable: 0,
    vulnerableTime: 0,
    /**
     * The reality-blink dash: '' | 'winding' | 'dashing'. Independent of `state`, which
     * already belongs to whatever archetype behaviour this enemy runs — the dash is an
     * overlay any archetype can be picked for, not a behaviour of its own.
     */
    dashPhase: "",
    dashTimer: 0,
    dashAimX: 0,
    dashAimY: 0,
    /**
     * The "flank" behaviour's golden-spiral approach. `groupSlot`/`groupTotal` place this
     * enemy within its trio so they spread out to opposite sides instead of stacking on one
     * spiral; `spiralAngle` is the swept angle driving both the inward radius and the
     * rotation of the whole formation as it closes in.
     */
    groupSlot: 0,
    groupTotal: 1,
    spiralAngle: 0,
    /** True for the brief window of a mini-turbo burst. Read by the renderer for the flare. */
    turboActive: false,
    /** Visual spin, independent of facing — turns faster the faster this enemy is moving. */
    spinAngle: 0,
    /**
     * Runtime squadding for lone "chase" enemies: 0 means unassigned. Unlike the flanker's
     * `groupSlot`/`groupTotal` (fixed at spawn by data), these are formed dynamically at
     * runtime as squadless enemies find each other — see updateSquads().
     */
    squadId: 0,
    squadSize: 0,
    squadSlot: 0,
    /** True for the one frame updateSquads() already spent this enemy's movement on. */
    seeking: false,
    /** The "invade" behaviour's own state: 'formation' | 'dispersed'. */
    invadePhase: "formation",
    invadeTimer: INVADE_FORMATION_TIME,
  };
}

/** @param {ReturnType<typeof createEnemy>} e */
function resetEnemy(e) {
  e.vx = 0;
  e.vy = 0;
  e.cooldown = 0;
  e.stateTime = 0;
  e.state = "";
  e.flash = 0;
  e.aimX = 0;
  e.aimY = 0;
  e.facing = 0;
  e.shield = 0;
  e.phase = 0;
  e.dashPhase = "";
  e.dashTimer = 0;
  e.dashAimX = 0;
  e.dashAimY = 0;
  e.groupSlot = 0;
  e.groupTotal = 1;
  e.spiralAngle = 0;
  e.turboActive = false;
  e.spinAngle = 0;
  e.squadId = 0;
  e.squadSize = 0;
  e.squadSlot = 0;
  e.seeking = false;
  e.invadePhase = "formation";
  e.invadeTimer = INVADE_FORMATION_TIME;
  e.burnDps = 0;
  e.burnTime = 0;
  e.poisonDps = 0;
  e.poisonTime = 0;
  e.slow = 1;
  e.slowTime = 0;
  e.frozenTime = 0;
  e.vulnerable = 0;
  e.vulnerableTime = 0;
}

export const enemies = createPool(createEnemy, resetEnemy, 128);

/** @typedef {ReturnType<typeof createEnemy>} Enemy */

/**
 * Spawns an enemy from its data definition.
 * @param {string} id
 * @param {number} x @param {number} y
 * @param {number} [healthScale] floor/room difficulty multiplier
 * @returns {Enemy|null}
 */
export function spawnEnemy(id, x, y, healthScale = 1) {
  const data = ENEMIES_BY_ID.get(id);
  if (!data) {
    // Unknown id: skip the spawn rather than crash the room.
    console.warn(`Unknown enemy id "${id}".`);
    return null;
  }

  const groupTotal = Math.max(1, Math.round(data.groupSize ?? 1));
  const primary = buildEnemy(data, x, y, healthScale, 0, groupTotal);

  // A grouped enemy (currently only the flanker trio) brings its companions in on the same
  // spawn: this is what makes "comes in threes" a data property (`groupSize`) rather than a
  // hardcoded id check, and what lets the door/wave system stay unaware that one slot just
  // became three.
  for (let slot = 1; slot < groupTotal; slot++) {
    // A small jitter so the trio doesn't spawn as three exactly-overlapping bodies; their
    // own spiral behaviour fans them out properly within its first second anyway.
    const jitterAngle = (slot / groupTotal) * Math.PI * 2;
    buildEnemy(
      data,
      x + Math.cos(jitterAngle) * 10,
      y + Math.sin(jitterAngle) * 10,
      healthScale,
      slot,
      groupTotal,
    );
  }

  return primary;
}

/**
 * Builds one enemy entity from its data definition. Factored out of spawnEnemy() so a
 * grouped spawn (see `groupSize`) can build several without duplicating the field mapping.
 * @param {import('../data/enemies.js').EnemyData} data
 * @param {number} x @param {number} y @param {number} healthScale
 * @param {number} groupSlot @param {number} groupTotal
 */
function buildEnemy(data, x, y, healthScale, groupSlot, groupTotal) {
  const e = enemies.spawn();
  e.id = data.id;
  e.behavior = data.behavior;
  e.x = x;
  e.y = y;
  e.prevX = x;
  e.prevY = y;
  e.maxHealth = data.health * healthScale;
  e.health = e.maxHealth;
  e.speed = data.speed;
  e.contactDamage = data.contactDamage;
  e.size = data.size;
  e.color = data.color;
  e.range = data.range ?? 0;
  e.fireRate = data.fireRate ?? 0;
  e.bulletSpeed = data.bulletSpeed ?? 0;
  e.bulletDamage = data.bulletDamage ?? 0;
  e.telegraph = data.telegraph ?? 0;
  // The player is the only square in the game. An enemy added without a `shape` falls back
  // to pentagon rather than the drawing code's own default, so forgetting to set one cannot
  // silently produce another square.
  e.shape = data.shape ?? "pentagon";
  e.armorArc = data.armorArc ?? 0;
  e.spawns = data.spawns ?? "";
  e.spawnCount = data.spawnCount ?? 0;
  e.auraRadius = data.auraRadius ?? 0;
  e.state = "approach";
  // Derived from the spawn point rather than Math.random(), so a seeded run stays
  // byte-for-byte reproducible while a group of orbiters still fans out.
  e.phase = (x * 0.37 + y * 0.11) % (Math.PI * 2);
  e.beatOffset = Math.abs(Math.floor(x + y)) % 3;
  e.groupSlot = groupSlot;
  e.groupTotal = groupTotal;
  // Spiral progress starts slightly staggered per slot too, on top of the angular offset
  // groupSlot already gives the "flank" behaviour — belt and braces against three enemies
  // that spawned close together ever reading as perfectly synchronised.
  e.spiralAngle = groupSlot * 0.15;
  return e;
}

/**
 * Behaviour table. Each entry advances one enemy by one fixed step.
 * @type {Record<string, (e: Enemy, target: {x:number,y:number}, dt: number) => void>}
 */
const BEHAVIORS = {
  /** Straight at the player. Damage on contact. */
  chase(e, target, dt) {
    // Already spent this step's movement closing the gap to a squad-mate — see
    // updateSquads(). Nothing left to do until next frame.
    if (e.seeking) {
      e.seeking = false;
      return;
    }
    if (e.squadId !== 0) {
      squadChase(e, target, dt);
      return;
    }
    plainChase(e, target, dt);
  },

  /**
   * Ranged enemies never walk straight at the player. They strafe sideways, close a little,
   * then strafe the other way, which makes them read as something that is aiming at you
   * rather than something that is chasing you, and keeps them hard to line up against.
   *
   * `aimX` holds the strafe direction (+1 or -1) and flips on every cycle.
   */
  keepDistance(e, target, dt) {
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const distance = Math.hypot(dx, dy) || 1;

    // Radial component: hold the preferred range. Retreat when crowded, close in when out
    // of range, hold the line in between.
    const nearBand = e.range * 0.8;
    let radial = 0;
    if (distance < nearBand) radial = -1;
    else if (distance > e.range) radial = 1;

    // Lateral component: a continuous sway instead of a state machine that snapped between
    // discrete moves — that hard grid-locked feel was the actual complaint. Its frequency is
    // tied to the counted beat, so it visibly speeds up on a faster floor without ever
    // stepping. Each enemy carries its own phase offset so a room full of them sways as a
    // loose group, not as one block.
    const phase = (rhythm.beat / STRAFE_CYCLE_BEATS) * TAU + e.beatOffset * (TAU / 3);
    const lateral = Math.sin(phase);

    let moveX = (dx / distance) * radial + (-dy / distance) * lateral;
    let moveY = (dy / distance) * radial + (dx / distance) * lateral;
    // Normalise so having both components pointing the same way this instant never reads as
    // a burst of extra speed.
    const moveLength = Math.hypot(moveX, moveY) || 1;
    moveX /= moveLength;
    moveY /= moveLength;

    e.vx = moveX * e.speed;
    e.vy = moveY * e.speed;
    e.x += e.vx * dt;
    e.y += e.vy * dt;
    e.facing = Math.atan2(dy, dx);

    // Shots land on the beat too: the cadence is rounded to whole beats, so a volley is a
    // note rather than something that happens to overlap one.
    e.cooldown -= dt;
    if (e.cooldown <= 0 && e.fireRate > 0) {
      e.cooldown = quantiseToBeats(1 / e.fireRate);
      fire(
        enemyShots,
        e.x,
        e.y,
        (dx / distance) * e.bulletSpeed,
        (dy / distance) * e.bulletSpeed,
        e.bulletDamage,
        6,
        COLORS.enemyBullet,
        4,
      );
    }
  },

  /**
   * Closes in, stops, telegraphs a line, then dashes along it.
   * The wind-up is the contract: the player always gets a readable warning.
   */
  charge(e, target, dt) {
    e.stateTime -= dt;
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const distance = Math.hypot(dx, dy) || 1;

    if (e.state === "approach") {
      e.vx = (dx / distance) * e.speed;
      e.vy = (dy / distance) * e.speed;
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      if (distance < e.range) {
        e.state = "winding";
        // The wind-up ends on a beat, so the charge fires like a downbeat. Never shorter
        // than the archetype's own telegraph, which is the fairness floor.
        e.stateTime = Math.max(e.telegraph, timeToBeat(1));
        // Lock the aim now: dashing at a live target would be unfair to dodge.
        e.aimX = dx / distance;
        e.aimY = dy / distance;
      }
    } else if (e.state === "winding") {
      e.vx = 0;
      e.vy = 0;
      if (e.stateTime <= 0) {
        e.state = "dashing";
        e.stateTime = 0.45;
      }
    } else if (e.state === "dashing") {
      const dashSpeed = e.speed * 6;
      e.x += e.aimX * dashSpeed * dt;
      e.y += e.aimY * dashSpeed * dt;
      if (e.stateTime <= 0) {
        e.state = "approach";
        e.stateTime = 0;
      }
    }
  },

  /**
   * Closes to point-blank, telegraphs, then detonates. It deals no contact damage: the
   * explosion is the whole threat, and it is always announced.
   */
  bomb(e, target, dt) {
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const distance = Math.hypot(dx, dy) || 1;

    if (e.state === "approach") {
      e.vx = (dx / distance) * e.speed;
      e.vy = (dy / distance) * e.speed;
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      if (distance < e.range) {
        e.state = "priming";
        e.stateTime = e.telegraph;
      }
    } else if (e.state === "priming") {
      e.vx = 0;
      e.vy = 0;
      e.stateTime -= dt;
      if (e.stateTime <= 0) {
        // Detonation is modelled as a ring of short-lived bullets, so it goes through the
        // same collision path as everything else instead of being a special case.
        const BLAST_RADIUS = 62;
        const shards = 14;
        for (let i = 0; i < shards; i++) {
          const angle = (i / shards) * Math.PI * 2;
          const speed = BLAST_RADIUS / 0.28;
          fire(
            enemyShots,
            e.x,
            e.y,
            Math.cos(angle) * speed,
            Math.sin(angle) * speed,
            e.bulletDamage,
            0.28,
            COLORS.enemyBullet,
            5,
          );
        }
        e.health = 0;
        e.state = "spent";
      }
    }
  },

  /** Fixed emplacement firing a slow fan. Forces the player to move rather than duel it. */
  turret(e, target, dt) {
    e.vx = 0;
    e.vy = 0;
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    e.facing = Math.atan2(dy, dx);

    e.cooldown -= dt;
    if (e.cooldown > 0) return;
    e.cooldown = quantiseToBeats(1 / e.fireRate);

    const SPREAD = 0.34;
    for (let i = -1; i <= 1; i++) {
      const angle = e.facing + i * SPREAD;
      fire(
        enemyShots,
        e.x,
        e.y,
        Math.cos(angle) * e.bulletSpeed,
        Math.sin(angle) * e.bulletSpeed,
        e.bulletDamage,
        6,
        COLORS.enemyBullet,
        4,
      );
    }
  },

  /** Heals nearby allies and runs from the player. Kill it first or fight forever. */
  heal(e, target, dt) {
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const distance = Math.hypot(dx, dy) || 1;

    // Always retreating, which is what makes it a positioning problem.
    e.vx = (-dx / distance) * e.speed;
    e.vy = (-dy / distance) * e.speed;
    e.x += e.vx * dt;
    e.y += e.vy * dt;

    e.cooldown -= dt;
    if (e.cooldown > 0) return;
    e.cooldown = 1;

    const HEAL_PER_PULSE = 6;
    const items = enemies.items;
    for (let i = 0; i < enemies.count; i++) {
      const ally = items[i];
      if (ally === e || ally.health >= ally.maxHealth) continue;
      // Healers never heal each other. A pair of them in a corner otherwise sustains each
      // other indefinitely and the room can never be cleared, which is a stalemate rather
      // than a fight. Making them fragile to each other's absence is the whole point:
      // kill the healer first.
      if (ally.behavior === "heal") continue;
      const ax = ally.x - e.x;
      const ay = ally.y - e.y;
      if (ax * ax + ay * ay > e.auraRadius * e.auraRadius) continue;
      ally.health = Math.min(ally.maxHealth, ally.health + HEAL_PER_PULSE);
    }
  },

  /**
   * The flanker trio's approach: never a straight line at the player. Each of the three
   * (`groupSlot` 0, 1, 2 of `groupTotal`) is aimed at its own point spaced evenly around the
   * player, and closes on it along a logarithmic ("golden") spiral — wide and unhurried at
   * first, tightening hard as it commits — so the group reads as surrounding rather than
   * rushing. A short, periodic speed burst is layered on top, offset per slot so the trio's
   * boosts don't all fire together.
   */
  flank(e, target, dt) {
    e.spiralAngle += dt * FLANK_ANGULAR_SPEED;

    // A logarithmic spiral: radius shrinks exponentially with the angle swept. FLANK_SPIRAL_B
    // is derived from the golden ratio, the constant that gives an actual golden spiral its
    // shape rather than an arbitrary logarithmic curve.
    const radius = FLANK_START_RADIUS * Math.exp(-FLANK_SPIRAL_B * e.spiralAngle);
    const slotAngle = (e.groupSlot / e.groupTotal) * TAU;
    const angle = slotAngle + e.spiralAngle;

    // Floored so the formula degrades into a direct approach once the spiral has fully
    // closed, rather than asking the enemy to orbit a phantom point forever.
    const aimRadius = Math.max(radius, e.size + 6);
    const desiredX = target.x + Math.cos(angle) * aimRadius;
    const desiredY = target.y + Math.sin(angle) * aimRadius;

    const dx = desiredX - e.x;
    const dy = desiredY - e.y;
    const distance = Math.hypot(dx, dy) || 1;

    // The mini-turbo: a brief burst every so often, staggered per slot.
    const turboPhase = (e.spiralAngle * 0.9 + e.groupSlot * 1.7) % 1.6;
    e.turboActive = turboPhase < 0.22;
    // Three times normal speed during the burst, exactly as asked — and since visual spin
    // below is driven off this same step, the spin triples right along with it for free.
    const turboMultiplier = e.turboActive ? 3 : 1;

    const step = Math.min(distance, e.speed * turboMultiplier * dt);
    e.x += (dx / distance) * step;
    e.y += (dy / distance) * step;
    e.facing = Math.atan2(target.y - e.y, target.x - e.x);

    // Visual spin, tied to how fast it is actually moving right now rather than to the
    // spiral's own angular speed — a burst of turbo visibly speeds up the spin too.
    const currentSpeed = step > 0 ? step / dt : 0;
    e.spinAngle += currentSpeed * FLANK_SPIN_PER_UNIT_SPEED * dt;
  },

  /** Circles the player at a fixed radius, shooting inward. Punishes standing still. */
  orbit(e, target, dt) {
    e.phase += dt * 1.1;
    const desiredX = target.x + Math.cos(e.phase) * e.range;
    const desiredY = target.y + Math.sin(e.phase) * e.range;

    const dx = desiredX - e.x;
    const dy = desiredY - e.y;
    const distance = Math.hypot(dx, dy) || 1;
    const step = Math.min(distance, e.speed * dt);
    e.x += (dx / distance) * step;
    e.y += (dy / distance) * step;

    e.cooldown -= dt;
    if (e.cooldown > 0) return;
    e.cooldown = 1 / e.fireRate;

    const tx = target.x - e.x;
    const ty = target.y - e.y;
    const toTarget = Math.hypot(tx, ty) || 1;
    fire(
      enemyShots,
      e.x,
      e.y,
      (tx / toTarget) * e.bulletSpeed,
      (ty / toTarget) * e.bulletSpeed,
      e.bulletDamage,
      6,
      COLORS.enemyBullet,
      4,
    );
  },

  /**
   * Projects a shield onto another enemy and hides behind it. The shielded target has to be
   * reached, or the shielder killed first.
   */
  shield(e, target, dt) {
    // Keeps its distance behind the pack rather than leading it.
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const distance = Math.hypot(dx, dy) || 1;
    const move = distance < e.auraRadius ? -1 : 0.35;
    e.x += (dx / distance) * e.speed * move * dt;
    e.y += (dy / distance) * e.speed * move * dt;

    e.cooldown -= dt;
    if (e.cooldown > 0) return;
    e.cooldown = 1.5;

    const SHIELD_AMOUNT = 18;
    const items = enemies.items;
    for (let i = 0; i < enemies.count; i++) {
      const ally = items[i];
      if (ally === e || ally.shield > 0) continue;
      const ax = ally.x - e.x;
      const ay = ally.y - e.y;
      if (ax * ax + ay * ay > e.auraRadius * e.auraRadius) continue;
      ally.shield = SHIELD_AMOUNT;
      break;
    }
  },

  /**
   * The 10-unit invader swarm. While in formation it does not attack at all: the whole block
   * sweeps side to side across the top of the arena and slowly descends, dodging the player
   * only in the sense that it never commits toward them — then its shared timer runs out and
   * every member breaks off to chase individually, arriving from spread-out directions
   * instead of as one wall.
   */
  invade(e, target, dt) {
    if (e.invadePhase === "dispersed") {
      plainChase(e, target, dt);
      return;
    }

    e.invadeTimer -= dt;
    e.stateTime += dt;
    if (e.invadeTimer <= 0) {
      e.invadePhase = "dispersed";
      plainChase(e, target, dt);
      return;
    }

    const col = e.groupSlot % INVADE_COLS;
    const row = Math.floor(e.groupSlot / INVADE_COLS);
    const swayX = Math.sin(e.stateTime * INVADE_SWAY_SPEED) * INVADE_SWAY_AMPLITUDE;
    const anchorX = arena.left + arena.width / 2 + swayX;
    const anchorY = arena.top + 60 + row * INVADE_ROW_SPACING + e.stateTime * INVADE_DESCEND_SPEED;
    const slotX = anchorX + (col - (INVADE_COLS - 1) / 2) * INVADE_COL_SPACING;

    const dx = slotX - e.x;
    const dy = anchorY - e.y;
    const distance = Math.hypot(dx, dy) || 1;
    const step = Math.min(distance, e.speed * 1.4 * dt);
    e.x += (dx / distance) * step;
    e.y += (dy / distance) * step;
    e.facing = Math.atan2(target.y - e.y, target.x - e.x);
  },
};

/** The plain beeline chase, factored out so a squad-less chaser and a squad's leader share it. */
function plainChase(e, target, dt) {
  const dx = target.x - e.x;
  const dy = target.y - e.y;
  const distance = Math.hypot(dx, dy) || 1;
  e.vx = (dx / distance) * e.speed;
  e.vy = (dy / distance) * e.speed;
  e.x += e.vx * dt;
  e.y += e.vy * dt;
  // Facing matters for armoured chasers: it decides which side is protected.
  e.facing = Math.atan2(dy, dx);
}

/** Number of enemies currently carrying a given squad id. */
function squadMemberCount(squadId) {
  const items = enemies.items;
  let count = 0;
  for (let i = 0; i < enemies.count; i++) {
    if (items[i].squadId === squadId) count++;
  }
  return count;
}

/** The lowest-slot member of a squad, which the rest of it flies formation around. */
function findSquadLeader(squadId) {
  const items = enemies.items;
  for (let i = 0; i < enemies.count; i++) {
    const e = items[i];
    if (e.squadId === squadId && e.squadSlot === 0) return e;
  }
  return null;
}

/**
 * A squad member's approach once it has a leader: not a beeline at the player, but a wedge
 * position behind and beside the leader, so the group visibly flies in together instead of
 * converging on the same point from different angles.
 */
function squadChase(e, target, dt) {
  // A trio — the rarer, promoted case of a squad a third enemy happened to join — moves
  // faster than a plain pair and actively dodges incoming player fire, which is also its
  // tell: the renderer gives it a faint glow so the extra threat reads before it is felt.
  const isTrio = e.squadSize === 3;
  const speedMultiplier = isTrio ? TRIO_SPEED_MULTIPLIER : 1;

  let targetX;
  let targetY;
  let facing;

  if (e.squadSlot === 0) {
    targetX = target.x;
    targetY = target.y;
    facing = Math.atan2(target.y - e.y, target.x - e.x);
  } else {
    const leader = findSquadLeader(e.squadId);
    if (!leader) {
      // The leader died. Rather than leave the rest of the squad waiting on a formation
      // point that no longer exists, the squad simply dissolves and everyone reverts to
      // chasing directly — which is exactly what a lone chaser already does.
      e.squadId = 0;
      e.squadSize = 0;
      e.squadSlot = 0;
      plainChase(e, target, dt);
      return;
    }

    facing = leader.facing;
    const side = e.squadSlot % 2 === 0 ? 1 : -1;
    const rank = Math.ceil(e.squadSlot / 2);
    const spread = e.size * SQUAD_RANK_SPACING;
    targetX = leader.x - Math.cos(facing) * rank * spread + Math.cos(facing + Math.PI / 2) * side * rank * spread * 0.8;
    targetY = leader.y - Math.sin(facing) * rank * spread + Math.sin(facing + Math.PI / 2) * side * rank * spread * 0.8;
  }

  let dx = targetX - e.x;
  let dy = targetY - e.y;

  if (isTrio) {
    const dodge = trioDodgeVector(e);
    dx += dodge.x * TRIO_DODGE_STRENGTH * 60;
    dy += dodge.y * TRIO_DODGE_STRENGTH * 60;
  }

  const distance = Math.hypot(dx, dy) || 1;
  e.vx = (dx / distance) * e.speed * speedMultiplier;
  e.vy = (dy / distance) * e.speed * speedMultiplier;
  e.x += e.vx * dt;
  e.y += e.vy * dt;
  e.facing = facing;
}

/**
 * A weighted repulsion away from any player shot that is actually heading toward this enemy
 * and close enough to matter — not a true trajectory solve, just enough to read as "flinching
 * out of the way" rather than walking straight through incoming fire.
 * @param {Enemy} e
 */
function trioDodgeVector(e) {
  let ax = 0;
  let ay = 0;
  const items = playerShots.items;
  for (let i = 0; i < playerShots.count; i++) {
    const s = items[i];
    const dx = e.x - s.x;
    const dy = e.y - s.y;
    const distSq = dx * dx + dy * dy;
    if (distSq > TRIO_DODGE_RADIUS * TRIO_DODGE_RADIUS || distSq < 1) continue;

    const dist = Math.sqrt(distSq);
    const shotSpeed = Math.hypot(s.vx, s.vy) || 1;
    // How directly the shot's own velocity points at this enemy, in [-1, 1].
    const approach = (s.vx * -dx + s.vy * -dy) / (shotSpeed * dist);
    if (approach <= 0.2) continue;

    const weight = (1 - dist / TRIO_DODGE_RADIUS) * approach;
    ax += (dx / dist) * weight;
    ay += (dy / dist) * weight;
  }
  return { x: ax, y: ay };
}

/**
 * Runs once per frame, before behaviours: pairs up lone "chase" enemies of the same
 * archetype that wander within seeking range of each other, and lets squadless stragglers of
 * that same type fill any squad that still has open slots. A pair found within joining range locks in immediately;
 * one found further out gets this frame's whole movement step spent closing the gap instead
 * of moving toward the player, which is the visible "searching each other out" the player
 * asked for.
 * @param {number} dt
 */
function updateSquads(dt) {
  const items = enemies.items;
  const n = enemies.count;

  for (let i = 0; i < n; i++) {
    const e = items[i];
    if (e.behavior !== "chase" || e.squadId !== 0 || e.dashPhase || e.frozenTime > 0) continue;

    let bestDist = SQUAD_SEEK_RADIUS;
    let bestJ = -1;
    let bestIsSquad = false;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const o = items[j];
      // Only a matching archetype can join this squad — a mixed pack read as noise rather
      // than a coordinated unit.
      if (o.behavior !== "chase" || o.id !== e.id) continue;
      const d = Math.hypot(o.x - e.x, o.y - e.y);
      if (o.squadId === 0) {
        if (d < bestDist) {
          bestDist = d;
          bestJ = j;
          bestIsSquad = false;
        }
      } else if (squadMemberCount(o.squadId) < o.squadSize) {
        if (d < bestDist) {
          bestDist = d;
          bestJ = j;
          bestIsSquad = true;
        }
      }
    }
    if (bestJ === -1) continue;
    const partner = items[bestJ];

    if (bestDist <= SQUAD_JOIN_RADIUS) {
      if (bestIsSquad) {
        e.squadId = partner.squadId;
        e.squadSize = partner.squadSize;
        e.squadSlot = squadMemberCount(partner.squadId);
      } else {
        const size = SQUAD_SIZES[squadSizeCursor % SQUAD_SIZES.length];
        squadSizeCursor++;
        const id = nextSquadId++;
        e.squadId = id;
        e.squadSize = size;
        e.squadSlot = 0;
        partner.squadId = id;
        partner.squadSize = size;
        partner.squadSlot = 1;
      }
    } else {
      const dx = partner.x - e.x;
      const dy = partner.y - e.y;
      const dist = Math.hypot(dx, dy) || 1;
      const step = Math.min(dist, e.speed * dt);
      e.x += (dx / dist) * step;
      e.y += (dy / dist) * step;
      e.facing = Math.atan2(dy, dx);
      e.seeking = true;
    }
  }
}

/** Clears the squad id counter between rooms, so ids never carry stale membership over. */
export function resetSquads() {
  squadSizeCursor = 0;
  nextSquadId = 1;
}

/**
 * Advances every live enemy.
 * @param {{x:number, y:number}} target
 * @param {number} dt
 */
export function updateEnemies(target, dt) {
  updateSquads(dt);
  const items = enemies.items;
  for (let i = 0; i < enemies.count; ) {
    const e = items[i];
    e.prevX = e.x;
    e.prevY = e.y;

    tickStatuses(e, dt);

    if (e.dashPhase === "winding") {
      // Held still through its own telegraph — the wind-up is the warning, and a warning
      // that also slides across the floor is not much of one.
      e.vx = 0;
      e.vy = 0;
      e.dashTimer -= dt;
      if (e.dashTimer <= 0) {
        e.dashPhase = "dashing";
        e.dashTimer = DASH_DURATION;
      }
    } else if (e.dashPhase === "dashing") {
      const dashSpeed = DASH_DISTANCE / DASH_DURATION;
      e.vx = e.dashAimX * dashSpeed;
      e.vy = e.dashAimY * dashSpeed;
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      e.dashTimer -= dt;
      if (e.dashTimer <= 0) e.dashPhase = "";
    } else if (e.frozenTime <= 0) {
      const behavior = BEHAVIORS[e.behavior] ?? BEHAVIORS.chase;

      // Everything surges slightly on the beat and eases off between them, so the whole
      // room moves with the music rather than only the enemies that were written to.
      // Only speed is scaled, never dt: scaling dt would drag the attack cooldowns along
      // with it and pull the shots back off the grid they were just quantised onto.
      const baseSpeed = e.speed;
      e.speed = baseSpeed * (0.86 + 0.42 * rhythm.pulse);

      // Chill scales the step, so a slowed enemy covers less ground without its logic
      // needing to know anything about status effects.
      behavior(e, target, dt * e.slow);
      e.speed = baseSpeed;
    }

    // A behaviour can end its own life, as the bomber does when it detonates. Reaping here
    // means self-destruction still runs the normal death path, splits included.
    if (e.health <= 0) {
      onEnemyDeath(e);
      enemies.release(i);
      continue;
    }

    // Nothing may leave the arena, whatever its behaviour did.
    confine(e, e.size);
    if (e.flash > 0) e.flash = Math.max(0, e.flash - dt);
    i++;
  }
  separate();
}

/**
 * Nudges overlapping enemies apart so a pack does not collapse into one square.
 * O(n²) but n is bounded by the room budget, and it runs on plain numbers.
 */
function separate() {
  const items = enemies.items;
  const count = enemies.count;
  for (let i = 0; i < count; i++) {
    const a = items[i];
    for (let j = i + 1; j < count; j++) {
      const b = items[j];
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      const minDistance = a.size + b.size;
      let distanceSq = dx * dx + dy * dy;
      if (distanceSq >= minDistance * minDistance) continue;

      // Exactly coincident entities used to be skipped, which let two stationary enemies
      // stack into one and stay there forever. Nudge them apart deterministically instead.
      if (distanceSq === 0) {
        dx = (i % 2 === 0 ? 1 : -1) * 0.5;
        dy = (j % 2 === 0 ? 1 : -1) * 0.5;
        distanceSq = dx * dx + dy * dy;
      }

      const distance = Math.sqrt(distanceSq);
      const push = (minDistance - distance) * 0.5;
      const nx = dx / distance;
      const ny = dy / distance;
      a.x -= nx * push;
      a.y -= ny * push;
      b.x += nx * push;
      b.y += ny * push;
      confine(a, a.size);
      confine(b, b.size);
    }
  }
}

/**
 * Applies damage to an enemy and releases it if it dies.
 * @param {number} index index into the pool
 * @param {number} amount
 * @param {boolean} [crit]
 * @returns {boolean} whether the enemy died
 */
export function damageEnemy(index, amount, crit = false, fromX = 0, fromY = 0, finisher = false) {
  const e = enemies.items[index];

  // Frontal armour: a hit arriving inside the armoured arc is mostly absorbed, which is
  // what turns the tank into a positioning problem rather than a health sponge.
  let incoming = amount;
  if (e.armorArc > 0) {
    // The shot's own direction of travel, compared against where the enemy is facing.
    const incomingAngle = Math.atan2(e.y - fromY, e.x - fromX);
    if (angleDelta(incomingAngle, e.facing) < e.armorArc) incoming *= 0.15;
  }

  // Acid makes the target take more from every source, applied after armour so it is a
  // genuine answer to armoured enemies rather than a flat multiplier on nothing.
  if (e.vulnerable > 0) incoming *= 1 + e.vulnerable;

  // Shields granted by a shielder soak damage before health does.
  if (e.shield > 0) {
    const absorbed = Math.min(e.shield, incoming);
    e.shield -= absorbed;
    incoming -= absorbed;
  }

  e.health -= incoming;
  e.flash = 0.06;
  emit(EVENTS.HIT, { enemy: e, amount: incoming, crit });

  if (e.health <= 0) {
    onEnemyDeath(e, finisher);
    enemies.release(index);
    return true;
  }
  return false;
}

/**
 * Advances damage-over-time and expiring debuffs.
 *
 * Status damage bypasses armour on purpose: it is the answer the player buys for armoured
 * enemies, so routing it through the armour arc would defeat its whole reason to exist.
 * @param {Enemy} e @param {number} dt
 */
function tickStatuses(e, dt) {
  if (e.burnTime > 0) {
    e.burnTime -= dt;
    e.health -= e.burnDps * dt;
    if (e.burnTime <= 0) e.burnDps = 0;
  }
  if (e.poisonTime > 0) {
    e.poisonTime -= dt;
    e.health -= e.poisonDps * dt;
    if (e.poisonTime <= 0) e.poisonDps = 0;
  }
  if (e.slowTime > 0) {
    e.slowTime -= dt;
    if (e.slowTime <= 0) e.slow = 1;
  }
  if (e.frozenTime > 0) e.frozenTime -= dt;
  if (e.vulnerableTime > 0) {
    e.vulnerableTime -= dt;
    if (e.vulnerableTime <= 0) e.vulnerable = 0;
  }
}

/**
 * Applies the player's on-hit status package to an enemy.
 * @param {Enemy} e
 * @param {import('./abilities.js').Stats} stats
 * @param {() => number} random
 */
export function applyStatuses(e, stats, random) {
  if (stats.burn > 0) {
    // Refreshing rather than stacking keeps the numbers bounded no matter the fire rate.
    e.burnDps = Math.max(e.burnDps, stats.burn);
    e.burnTime = 3;
  }
  if (stats.poison > 0) {
    e.poisonDps = Math.max(e.poisonDps, stats.poison);
    e.poisonTime = 4;
  }
  if (stats.chill > 0) {
    e.slow = Math.min(e.slow, 1 - stats.chill);
    e.slowTime = 2;
  }
  if (stats.freezeChance > 0 && random() < stats.freezeChance) {
    e.frozenTime = Math.max(e.frozenTime, 1.2);
  }
  if (stats.acid > 0) {
    e.vulnerable = Math.max(e.vulnerable, stats.acid);
    e.vulnerableTime = 4;
  }
}

/**
 * Spreads active statuses from a dying enemy to its neighbours. Powers Wildfire and Plague.
 * @param {Enemy} source @param {number} radius
 */
export function spreadStatuses(source, radius) {
  const items = enemies.items;
  for (let i = 0; i < enemies.count; i++) {
    const other = items[i];
    if (other === source) continue;
    const dx = other.x - source.x;
    const dy = other.y - source.y;
    if (dx * dx + dy * dy > radius * radius) continue;
    if (source.burnDps > 0 && other.burnDps < source.burnDps) {
      other.burnDps = source.burnDps;
      other.burnTime = 3;
    }
    if (source.poisonDps > 0 && other.poisonDps < source.poisonDps) {
      other.poisonDps = source.poisonDps;
      other.poisonTime = 4;
    }
  }
}

/**
 * Death effects that belong to the enemy itself, such as splitting.
 * @param {Enemy} e
 * @param {boolean} [finisher] true when this kill is the one that clears the room — the
 *   presentation layer upgrades the death burst for it, since it is the room's punctuation
 *   mark, not just one more kill in the middle of a wave.
 */
function onEnemyDeath(e, finisher = false) {
  emit(EVENTS.KILL, { x: e.x, y: e.y, color: e.color, size: e.size, id: e.id, finisher });

  if (!e.spawns || e.spawnCount <= 0) return;
  // Children inherit the parent's health scale so a splitter on floor 5 stays dangerous.
  const scale = e.maxHealth / Math.max(1, ENEMIES_BY_ID.get(e.id)?.health ?? 1);
  for (let i = 0; i < e.spawnCount; i++) {
    const angle = (i / e.spawnCount) * Math.PI * 2;
    const offset = e.size + 6;
    spawnEnemy(
      e.spawns,
      e.x + Math.cos(angle) * offset,
      e.y + Math.sin(angle) * offset,
      scale,
    );
  }
}


/**
 * Finds the closest enemy within range. Returns -1 when there is nothing to shoot.
 * @param {number} x @param {number} y @param {number} range
 */
export function findNearestEnemy(x, y, range) {
  const items = enemies.items;
  let best = -1;
  let bestSq = range * range;
  for (let i = 0; i < enemies.count; i++) {
    const dx = items[i].x - x;
    const dy = items[i].y - y;
    const distanceSq = dx * dx + dy * dy;
    if (distanceSq < bestSq) {
      bestSq = distanceSq;
      best = i;
    }
  }
  return best;
}

/** Picks a spawn point just inside the arena edge, away from the player. */
export function edgeSpawnPoint(rng) {
  const inset = 24;
  const side = rng.int(0, 2);
  if (side === 0) return { x: rng.range(arena.left + inset, arena.right - inset), y: arena.top + inset };
  if (side === 1) return { x: arena.left + inset, y: rng.range(arena.top + inset, arena.bottom - inset) };
  return { x: arena.right - inset, y: rng.range(arena.top + inset, arena.bottom - inset) };
}

export function clearEnemies() {
  enemies.clear();
}

/* ------------------------------------------------------------------ *
 * The dasher: one enemy at a time (more on deeper floors) blinks across the room in a hard,
 * telegraphed burst, roughly every 5 seconds, snapped onto the beat.
 *
 * Any archetype can be picked — it is an overlay on whatever that enemy already does, not a
 * behaviour of its own — which is what keeps it from needing a dedicated new enemy type.
 * ------------------------------------------------------------------ */

/** Roughly how often a new dash is attempted, before snapping onto the beat grid. */
const DASH_INTERVAL = 5;
/** Seconds of stillness and flash before the dash — the fairness floor every telegraph gets. */
const DASH_TELEGRAPH = 0.4;
/** Seconds the burst itself lasts. */
const DASH_DURATION = 0.16;
/** Logical units covered in one dash. */
const DASH_DISTANCE = 230;
/** How many enemies may be mid-dash at once, indexed by floor - 1. Escalates with depth. */
const DASH_CAPACITY = [1, 1, 2, 2, 3];
/** Angular range, off the direct line to the player, that a dash's aim is rotated by. */
const DASH_ANGLE_MIN = 0.4;
const DASH_ANGLE_MAX = 0.85;

let dasherTimer = DASH_INTERVAL;

/** Resets the dasher scheduler. Call whenever the enemy pool is cleared for a new room. */
export function resetDashers() {
  dasherTimer = DASH_INTERVAL;
}

/**
 * Advances the dash scheduler: tries to start one more dash, on the beat, whenever there is
 * a free slot and something alive and mobile to spend it on.
 * @param {{x:number, y:number}} target
 * @param {number} floorIndex
 * @param {import('../core/rng.js').Rng} rng
 * @param {number} dt
 */
export function updateDashers(target, floorIndex, rng, dt) {
  dasherTimer -= dt;
  if (dasherTimer > 0) return;
  // Always re-scheduled, whether or not a slot was actually free this time, so a full room
  // keeps trying every cycle instead of falling silent.
  dasherTimer = quantiseToBeats(DASH_INTERVAL);

  const capacity = DASH_CAPACITY[clamp(floorIndex, 1, DASH_CAPACITY.length) - 1];
  const items = enemies.items;

  let active = 0;
  for (let i = 0; i < enemies.count; i++) if (items[i].dashPhase) active++;
  if (active >= capacity) return;

  /** @type {any[]} */
  const eligible = [];
  for (let i = 0; i < enemies.count; i++) {
    const e = items[i];
    // Immobile archetypes (turrets) have nothing to gain from a dash that is, by definition,
    // movement. A squadded enemy is excluded too: it already has its own coordinated
    // movement — flying in formation with its squad-mates — and a dash would just yank it
    // out of that formation.
    if (!e.dashPhase && e.speed > 0 && e.squadId === 0) eligible.push(e);
  }
  if (eligible.length === 0) return;

  const chosen = rng.pick(eligible);
  chosen.dashPhase = "winding";
  chosen.dashTimer = DASH_TELEGRAPH;

  // Aim is locked in now, at the wind-up, exactly like the charger's dash: re-aiming
  // mid-burst at a moving target would make it undodgeable.
  //
  // It is deliberately not a beeline at the player. A dead-straight dash reads as "stand
  // anywhere off this one line and you're safe", which is a single trivial dodge, not a
  // threat. Rotating the aim by a random angle off the direct line instead makes it sweep
  // past or alongside the player, so reading the wind-up's line actually matters.
  const dx = target.x - chosen.x;
  const dy = target.y - chosen.y;
  const distance = Math.hypot(dx, dy) || 1;
  const directAngle = Math.atan2(dy, dx);
  const swing = rng.range(DASH_ANGLE_MIN, DASH_ANGLE_MAX) * (rng.chance(0.5) ? 1 : -1);
  const aimAngle = directAngle + swing;
  chosen.dashAimX = Math.cos(aimAngle);
  chosen.dashAimY = Math.sin(aimAngle);
}

/** Clamps a health value into a sane band. Used by the simulator's invariant checks. */
export function sanitizeHealth(value, max) {
  return clamp(value, 0, max);
}
