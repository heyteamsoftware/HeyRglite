/**
 * Homing missiles: a room-wide scheduled attack (`tryLaunch`, at most one in flight from that
 * source, launched from a random turret-family enemy — see TURRET_BEHAVIORS in enemies.js)
 * plus the sentry archetype's own direct attack (`launchMissileFrom`, which can add more on
 * top). Every missile steers toward the player at a limited turn rate — a guided weapon, not a
 * magnet — and leaves a trail as it flies. It always ends in an area explosion: on touching the
 * player, or on its own once its fuse runs out if the player dodges it. The explosion is
 * indiscriminate, hitting the player *and* every enemy in range, so a dodged missile can be
 * kited into a crowd and used against the room that fired it.
 */

import { createPool } from "../core/pool.js";
import { arena } from "./arena.js";
import { enemies, TURRET_BEHAVIORS } from "./enemies.js";
import { explode, hurtPlayer } from "./combat.js";
import { quantiseToBeats } from "../core/rhythm.js";

const MISSILE_SPEED = 112.5;
/** Radians per second the missile can turn — limited, so it reads as guided, not psychic. */
const MISSILE_TURN_RATE = 2.2;
/** Seconds before an un-dodged missile detonates on its own. */
const MISSILE_FUSE = 4.5;
/** Contact radius with the player that triggers an immediate detonation. */
const MISSILE_HIT_RADIUS = 11;
const MISSILE_BLAST_RADIUS = 34;
const MISSILE_DAMAGE = 6;
/** Roughly how often one is launched, before snapping onto the beat grid. */
const LAUNCH_INTERVAL = 18;
/**
 * Floor 1 stays missile-free. It is the one floor already tuned to teach the loop calmly,
 * and a fast, hard-to-read homing threat undermined that badly enough in testing (median
 * run length collapsed from ~19 minutes to about a minute at the first tuning pass) that it
 * earns its own floor gate rather than a smaller number. Even gated to floor 2+, an isolated
 * A/B simulator pass (missiles on vs. off, same 120 seeds) showed floor-2 deaths more than
 * double at the previous damage/frequency; this pass is tuned to close most of that gap.
 */
const MIN_FLOOR = 2;

function createMissileEntry() {
  return { x: 0, y: 0, prevX: 0, prevY: 0, vx: 0, vy: 0, life: MISSILE_FUSE, trailTimer: 0 };
}

function resetMissileEntry(m) {
  m.vx = 0;
  m.vy = 0;
  m.life = MISSILE_FUSE;
  m.trailTimer = 0;
}

export const missiles = createPool(createMissileEntry, resetMissileEntry, 4);

let launchTimer = LAUNCH_INTERVAL;

/** Resets the launch scheduler. Call whenever the enemy pool is cleared for a new room. */
export function resetMissiles() {
  missiles.clear();
  launchTimer = LAUNCH_INTERVAL;
}

/**
 * Advances every missile in flight and the launch scheduler.
 * @param {import('./run.js').Run} run
 * @param {number} dt
 */
export function updateMissiles(run, dt) {
  launchTimer -= dt;
  if (launchTimer <= 0) {
    // Always rescheduled, whether or not a launch actually happened, so the room keeps
    // trying every cycle instead of falling silent once conditions are briefly unmet.
    launchTimer = quantiseToBeats(LAUNCH_INTERVAL);
    tryLaunch(run);
  }

  const player = run.player;
  const s = player.stats;
  const items = missiles.items;
  const timeWarpActive = s.timeWarpRadius > 0 && s.timeWarpStrength > 0;
  const timeWarpRadiusSq = s.timeWarpRadius * s.timeWarpRadius;

  for (let i = 0; i < missiles.count; ) {
    const m = items[i];
    m.prevX = m.x;
    m.prevY = m.y;

    // Cronos and its ilk slow a missile down exactly like an enemy caught in the same field —
    // a reduced effective dt for this one entity's step, not a velocity hack.
    const inField =
      timeWarpActive && (m.x - player.x) ** 2 + (m.y - player.y) ** 2 <= timeWarpRadiusSq;
    const effectiveDt = inField ? dt * (1 - s.timeWarpStrength) : dt;

    // Turn toward the player at a capped rate rather than snapping straight at them.
    const toTarget = Math.atan2(player.y - m.y, player.x - m.x);
    const current = Math.atan2(m.vy, m.vx) || toTarget;
    let delta = toTarget - current;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    const maxTurn = MISSILE_TURN_RATE * effectiveDt;
    const turned = current + Math.max(-maxTurn, Math.min(maxTurn, delta));
    m.vx = Math.cos(turned) * MISSILE_SPEED;
    m.vy = Math.sin(turned) * MISSILE_SPEED;
    m.x += m.vx * effectiveDt;
    m.y += m.vy * effectiveDt;
    m.life -= effectiveDt;

    m.trailTimer -= dt;
    if (m.trailTimer <= 0) {
      m.trailTimer = 0.035;
      run.effects?.missileTrail?.(m.x, m.y);
    }

    const distToPlayer = Math.hypot(player.x - m.x, player.y - m.y);
    const outside =
      m.x < arena.left - 40 ||
      m.x > arena.right + 40 ||
      m.y < arena.top - 40 ||
      m.y > arena.bottom + 40;

    if (distToPlayer < MISSILE_HIT_RADIUS + player.stats.size || m.life <= 0 || outside) {
      detonate(run, m.x, m.y);
      missiles.release(i);
      continue;
    }
    i++;
  }
}

/**
 * Launches one missile from a random living *turret-family* enemy, if none is already in
 * flight. Used to pick from any living enemy at all, whatever it actually was — a chaser or a
 * flanker firing a "rocket" it had no business having read as a normal enemy randomly
 * inheriting a turret's own weapon. Restricted to TURRET_BEHAVIORS (see enemies.js), the exact
 * same classification the render layer already uses to decide which enemies get a gun barrel
 * drawn on them at all, so a missile only ever comes from something that visibly has one.
 */
function tryLaunch(run) {
  if (run.floorIndex < MIN_FLOOR || missiles.count > 0 || enemies.count === 0) return;

  const turrets = [];
  for (let i = 0; i < enemies.count; i++) {
    const e = enemies.items[i];
    if (TURRET_BEHAVIORS.has(e.behavior)) turrets.push(e);
  }
  if (turrets.length === 0) return;

  const source = turrets[run.rng.int(0, turrets.length - 1)];
  launchMissileFrom(source.x, source.y, run.player.x, run.player.y);
}

/**
 * Fires one missile from an exact point toward a target — the sentry's own attack, called
 * directly from its behaviour rather than through the room-wide scheduler above. Unlike
 * `tryLaunch()` this does not check "at most one in flight": a room with several sentries is
 * meant to be able to have several missiles out at once.
 * @param {number} x @param {number} y @param {number} targetX @param {number} targetY
 */
export function launchMissileFrom(x, y, targetX, targetY) {
  const m = missiles.spawn();
  m.x = x;
  m.y = y;
  m.prevX = x;
  m.prevY = y;
  const angle = Math.atan2(targetY - y, targetX - x);
  m.vx = Math.cos(angle) * MISSILE_SPEED;
  m.vy = Math.sin(angle) * MISSILE_SPEED;
}

/**
 * The one place a missile's life ends: an area explosion that hits enemies through the
 * shared `explode()` used by player abilities, plus the player directly if in range.
 */
function detonate(run, x, y) {
  // The one blast that destroys loot: an enemy weapon wrecking the room, not the player's own
  // explosive build deleting the gold it just earned.
  explode(run, x, y, MISSILE_BLAST_RADIUS, MISSILE_DAMAGE, true);

  const player = run.player;
  const dist = Math.hypot(player.x - x, player.y - y);
  // The same reflect field that turns enemy bullets around (see combat.js's resolveEnemyShots)
  // deflects a rocket too — there's no bullet to send back as the player's own here, so it
  // just takes no damage from the blast rather than being punished for something a shield is
  // supposed to stop.
  if (dist <= MISSILE_BLAST_RADIUS + player.stats.size && player.reflectFor <= 0) {
    hurtPlayer(run, MISSILE_DAMAGE, x, y);
  }
}
