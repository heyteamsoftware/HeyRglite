/**
 * "Tu novia se une a la batalla" — a unique, unstackable ability's own ally ship. Unlike a
 * companion (see summons.js), she is not tethered to a formation slot: she flies the whole
 * arena on her own initiative, picks her own targets, dodges and dashes like a second player
 * would, and can never actually be destroyed. Enemies simply treat her as one more thing
 * worth chasing — see enemies.js's updateEnemies(), which is handed her position alongside
 * the player's and lets each enemy chase whichever is closer.
 */

import { arena, arenaCenter } from "./arena.js";
import { enemies } from "./enemies.js";
import { enemyShots, playerShots, fire } from "./projectiles.js";
import { findTarget } from "./combat.js";
import { emit, EVENTS } from "../core/events.js";
import { clamp, TAU } from "../core/math.js";

/** How close an incoming enemy shot has to pass before she actually dodges it. */
const DODGE_RADIUS = 90;
const DODGE_STRENGTH = 240;
/** Preferred distance to hold from whatever she's currently shooting at. */
const ENGAGE_RANGE = 210;
/** How often she picks a fresh wander point when nothing is worth fighting. */
const WANDER_INTERVAL_MIN = 2.5;
const WANDER_INTERVAL_MAX = 5;
/** How often she throws in a dash — a quick, real burst of speed, not a teleport. */
const DASH_INTERVAL_MIN = 3.5;
const DASH_INTERVAL_MAX = 7;
const DASH_SPEED = 980;
const DASH_DURATION = 0.16;
const MOVE_SPEED = 250;
/** Radians/second her heading can turn — the same bounded-turn steering the small triangular
 *  enemies fly with (see steerVelocity() in enemies.js), so she banks into a curve instead of
 *  snapping straight at wherever she's currently headed. */
const TURN_RATE = 5.5;

export function createGirlfriend() {
  const center = arenaCenter();
  return {
    /** Off until the ability is actually picked — see abilities.js's own apply(). */
    active: false,
    x: center.x,
    y: center.y,
    prevX: center.x,
    prevY: center.y,
    facing: -Math.PI / 2,
    wanderX: center.x,
    wanderY: center.y,
    wanderTimer: 0,
    fireCooldown: 0,
    /** Actual current velocity — steered toward wherever the AI wants to go rather than
     * snapped there, which is what makes the flight read as piloted instead of dragged. */
    vx: 0,
    vy: 0,
    /** Counts down to the next dash while idle, and counts down the dash itself once one
     * starts — see updateGirlfriend()'s own comment on why these can't share one meaning. */
    dashCooldown: 2,
    dashTimer: 0,
    dashPhase: "",
    dashAimX: 0,
    dashAimY: 0,
    /** A slow sparkle-particle drip, independent of anything happening in combat. */
    sparkleTimer: 0,
  };
}

/** @typedef {ReturnType<typeof createGirlfriend>} GirlfriendState */

/**
 * Wraps her clean around the arena's own edges instead of clamping her to them — she has no
 * reason to be stopped by a wall the way the player and every enemy are, so crossing off one
 * side of the grid just continues on from the other.
 * @param {GirlfriendState} g
 */
function wrapPosition(g) {
  if (g.x < arena.left) g.x += arena.width;
  else if (g.x > arena.right) g.x -= arena.width;
  if (g.y < arena.top) g.y += arena.height;
  else if (g.y > arena.bottom) g.y -= arena.height;
}

/**
 * Eases `g.vx/vy` toward the desired velocity at a bounded turn rate — the same steering the
 * small triangular enemies fly with (see steerVelocity() in enemies.js). A straight lerp of
 * position reads as gliding on rails; bounding how fast the *heading* itself can turn is what
 * makes a course change look like a real ship banking into it.
 * @param {GirlfriendState} g @param {number} desiredVX @param {number} desiredVY @param {number} dt
 */
function steer(g, desiredVX, desiredVY, dt) {
  const speed = Math.hypot(desiredVX, desiredVY);
  if (speed < 0.001) return;
  const desired = Math.atan2(desiredVY, desiredVX);
  const current = g.vx === 0 && g.vy === 0 ? desired : Math.atan2(g.vy, g.vx);
  let delta = desired - current;
  while (delta > Math.PI) delta -= TAU;
  while (delta < -Math.PI) delta += TAU;
  const maxTurn = TURN_RATE * dt;
  const turned = current + clamp(delta, -maxTurn, maxTurn);
  g.vx = Math.cos(turned) * speed;
  g.vy = Math.sin(turned) * speed;
}

/** She escorts the pickup room plus this many more — a fresh roll of 1 to 3 every time she's
 *  picked up, for a total stay of 2 to 4 rooms. */
const ESCORT_EXTRA_ROOMS_MIN = 1;
const ESCORT_EXTRA_ROOMS_MAX = 3;

/** Modo Oleadas has no rooms for computeDepartRoomIndex() to walk — run.roomIndex sits fixed
 *  at WAVES_MODE_ROOM_INDEX for the entire run, which used to make its own `>=` check true
 *  from the very first frame she showed up, sending her straight back out on the very next lull
 *  between waves. She gets her own real clock here instead: however many full waves she stays
 *  for, counted the same way a floor room would be — see activateGirlfriend()'s own wavesMode
 *  branch and the departure check in updateGirlfriend(). */
const GIRLFRIEND_WAVES_MODE_STAY = 5;

/**
 * Turns her on the instant her pickup is actually collected (see pickups.js's own `collect()`)
 * — she flies in from the bottom edge of the arena rather than simply appearing, and is due to
 * leave again a few rooms from here (see updateGirlfriend()'s own departure check below). Safe
 * to call more than once in a run: each pickup re-arms her own clock, so finding her a second
 * time brings her back for another stretch rather than being a no-op.
 * @param {import('./run.js').Run} run
 */
/**
 * Walks forward through the floor's own room plan from the current room, counting only rooms
 * that actually have something in them for her to escort — a shop, a treasure room or an
 * altar never do, so passing through one doesn't use up any of her stay. Capped at the boss
 * room regardless of the count still owed, same as before: the boss slot is always the plan's
 * last entry, so clamping to it is what makes "she always leaves before the boss dies" true
 * even when the roll would otherwise have carried her further.
 * @param {import('./run.js').Run} run @param {number} extraRooms
 */
function computeDepartRoomIndex(run, extraRooms) {
  const bossRoomIndex = run.plan.length - 1;
  let index = run.roomIndex;
  let counted = 0;
  while (index < bossRoomIndex && counted < extraRooms) {
    index++;
    const type = run.plan[index];
    if (type !== "shop" && type !== "treasure" && type !== "altar") counted++;
  }
  return Math.min(index, bossRoomIndex);
}

export function activateGirlfriend(run) {
  const g = run.girlfriend;
  if (g.active) return;
  g.active = true;
  g.x = run.player.x;
  g.y = arena.bottom - 30;
  g.prevX = g.x;
  g.prevY = g.y;
  g.wanderX = g.x;
  g.wanderY = g.y;
  g.facing = -Math.PI / 2;
  // Due to leave a few real rooms from here — see computeDepartRoomIndex() above and the
  // departure check in updateGirlfriend(), which fires once that room is down to its last
  // enemy or two (or, for a boss room, just before the kill). Modo Oleadas has no rooms to
  // count, so she gets a real wave count instead — see GIRLFRIEND_WAVES_MODE_STAY's own doc.
  if (run.wavesMode) {
    run.girlfriendDepartWave = (run.room?.waveIndex ?? 0) + GIRLFRIEND_WAVES_MODE_STAY;
  } else {
    const extraRooms = run.rng.int(ESCORT_EXTRA_ROOMS_MIN, ESCORT_EXTRA_ROOMS_MAX);
    run.girlfriendDepartRoomIndex = computeDepartRoomIndex(run, extraRooms);
  }
  run.girlfriendMet = true;
  emit(EVENTS.GIRLFRIEND_JOIN, { x: g.x, y: g.y });
}

/**
 * Keeps her glued to the player's own scripted position for however long a room jump's
 * position is fully scripted (see updateWarp()/updateOrbWarp()/updateBountyWarp() in run.js) —
 * without this she just stayed behind wherever the fight ended, since nothing else moves her
 * while the player's own position stops coming from real input.
 * @param {import('./run.js').Run} run
 */
export function followGirlfriendThroughWarp(run) {
  const g = run.girlfriend;
  if (!g.active) return;
  g.prevX = g.x;
  g.prevY = g.y;
  g.x = run.player.x - 34;
  g.y = run.player.y + 10;
  g.facing = -Math.PI / 2;
}

/**
 * @param {import('./run.js').Run} run @param {number} dt
 */
export function updateGirlfriend(run, dt) {
  const g = run.girlfriend;
  if (!g.active) return;

  // Due to leave, once the room she's escorting is genuinely almost over — worked out
  // differently per room shape, since "no enemies on screen this exact frame" means something
  // different in each: a boss isn't part of the `enemies` pool at all (so it reads as "zero
  // enemies" from the very first frame of the fight, not the last), and an ordinary combat
  // room reads the same between two waves, or before its first one has even arrived, as it
  // does once it's actually finished. `>=` rather than `===` on the room index is the safety
  // net for landing her exit room past this one somehow (should never happen, but costs
  // nothing to guard).
  const room = run.room;
  // Shop, treasure and altar rooms never trip this at all — computeDepartRoomIndex() only ever
  // counts a real, escortable room toward her stay, so her own departure room is never one of
  // these three; passing through one along the way just leaves her idling with nothing to do,
  // same as any room with no live enemies left, rather than triggering an early goodbye.
  const departDue = run.wavesMode
    ? (room?.waveIndex ?? 0) >= run.girlfriendDepartWave
    : run.roomIndex >= run.girlfriendDepartRoomIndex;

  if (
    departDue &&
    room &&
    room.type !== "shop" &&
    room.type !== "treasure" &&
    room.type !== "altar"
  ) {
    let due = false;
    if (room.boss) {
      // Just before the kill, not at the fight's own start — health starts full.
      due = !room.boss.dead && room.boss.health / room.boss.maxHealth <= 0.1;
    } else if (room.type === "waves") {
      // Her own wave count (see GIRLFRIEND_WAVES_MODE_STAY) is what decides *whether* she's
      // due; a lull between waves is just *when* — the same "wait for a clean break" idea the
      // ordinary combat-room branch below uses, not a substitute for a real duration.
      due = enemies.count <= 1;
    } else {
      // An ordinary combat/elite room, or the asteroid field, or the special mothership-swarm
      // variant of a combat room (waveCount 0 from the start, but mothershipSpawns holds it
      // back here until its own three minis have actually arrived): only once every wave and
      // every queued arrival that was ever coming has actually shown up and resolved does
      // "down to the last enemy or two" actually mean the fight is nearly done.
      const settled =
        room.waveIndex >= room.waveCount && room.pending.length === 0 && room.mothershipSpawns.length === 0;
      due = settled && enemies.count <= 1;
    }
    if (due) {
      g.active = false;
      emit(EVENTS.GIRLFRIEND_DEPART, {});
      return;
    }
  }

  const s = run.player.stats;
  g.prevX = g.x;
  g.prevY = g.y;
  g.sparkleTimer -= dt;

  // A real dash: a short, fast burst in whatever direction she's already facing, thrown in on
  // its own timer regardless of what else she's doing — the same reflex the player's own ship
  // just doesn't have. Two separate timers, deliberately: dashCooldown paces how often a dash
  // starts, dashTimer times the burst itself once one has — reusing one field for both was the
  // actual bug that used to leave her flying dead straight into a wall for seconds at a time,
  // skipping targeting and firing for as long as the *next dash's own wait* lasted.
  if (g.dashPhase === "dashing") {
    g.dashTimer -= dt;
    g.x += g.dashAimX * DASH_SPEED * dt;
    g.y += g.dashAimY * DASH_SPEED * dt;
    wrapPosition(g);
    if (g.dashTimer <= 0) {
      g.dashPhase = "";
      g.dashCooldown = run.rng.range(DASH_INTERVAL_MIN, DASH_INTERVAL_MAX);
    }
    return;
  }
  g.dashCooldown -= dt;
  if (g.dashCooldown <= 0) {
    g.dashPhase = "dashing";
    g.dashTimer = DASH_DURATION;
    g.dashAimX = Math.cos(g.facing);
    g.dashAimY = Math.sin(g.facing);
  }

  // Pick a target of her own — the nearest live enemy in a generous radius, or the boss when
  // one is up (see findTarget() in combat.js, the same boss-vs-enemy priority the player's own
  // fire uses) — independent of whatever the player is currently shooting at. She used to only
  // ever look at the ordinary enemy pool, which a boss was never part of, so she stood around
  // during every boss fight in the run without ever actually joining it.
  const picked = findTarget(run, g.x, g.y, s.range * 1.4);
  const target = picked ? { x: picked.x, y: picked.y } : null;

  let desiredX = g.wanderX;
  let desiredY = g.wanderY;
  if (target) {
    const dx = target.x - g.x;
    const dy = target.y - g.y;
    const dist = Math.hypot(dx, dy) || 1;
    // Holds at her own preferred range rather than flying into contact — approaches if too
    // far out, backs off if she's drifted in too close.
    const gap = dist - ENGAGE_RANGE;
    desiredX = g.x + (dx / dist) * gap;
    desiredY = g.y + (dy / dist) * gap;
    g.facing = Math.atan2(dy, dx);
  } else {
    g.wanderTimer -= dt;
    if (g.wanderTimer <= 0 || Math.hypot(g.wanderX - g.x, g.wanderY - g.y) < 30) {
      g.wanderTimer = run.rng.range(WANDER_INTERVAL_MIN, WANDER_INTERVAL_MAX);
      const margin = 80;
      g.wanderX = run.rng.range(arena.left + margin, arena.right - margin);
      g.wanderY = run.rng.range(arena.top + margin, arena.bottom - margin);
    }
    desiredX = g.wanderX;
    desiredY = g.wanderY;
  }

  // Evasive AI, same shape as a companion's own dodge but stronger — she's flying free of any
  // formation, so there's nothing to snap back to except the general plan above.
  let dodgeX = 0;
  let dodgeY = 0;
  for (let i = 0; i < enemyShots.count; i++) {
    const shot = enemyShots.items[i];
    const dx = g.x - shot.x;
    const dy = g.y - shot.y;
    const distSq = dx * dx + dy * dy;
    if (distSq < DODGE_RADIUS * DODGE_RADIUS) {
      const dist = Math.sqrt(distSq) || 1;
      dodgeX += (dx / dist) * DODGE_STRENGTH;
      dodgeY += (dy / dist) * DODGE_STRENGTH;
    }
  }

  const aimX = desiredX - g.x + dodgeX * dt;
  const aimY = desiredY - g.y + dodgeY * dt;
  const aimDist = Math.hypot(aimX, aimY);
  if (aimDist > 4) {
    // Same steering the small triangular enemies use: velocity eases toward the desired
    // heading at a bounded turn rate rather than snapping straight to it, so a course change
    // reads as banking into a curve instead of the ship teleporting its facing every frame.
    const desiredSpeed = Math.min(MOVE_SPEED, aimDist / dt);
    steer(g, (aimX / aimDist) * desiredSpeed, (aimY / aimDist) * desiredSpeed, dt);
    g.x += g.vx * dt;
    g.y += g.vy * dt;
    g.facing = Math.atan2(g.vy, g.vx);
  } else {
    // Coasts to a stop rather than stopping dead, so arriving at a hold point doesn't read as
    // hitting a wall.
    const decay = Math.max(0, 1 - 6 * dt);
    g.vx *= decay;
    g.vy *= decay;
    g.x += g.vx * dt;
    g.y += g.vy * dt;
  }
  wrapPosition(g);

  // Her own gun: base damage/speed/fire-rate only — no multishot, no elemental procs, no
  // legendary transform. A build's own abilities are the player's, not hers to inherit. Held
  // through a boss room's own intro countdown, same as the player's own guns (see the identical
  // gate in updateAutoFire() in combat.js) — she was still opening up on a boss mid-"3, 2, 1".
  g.fireCooldown -= dt;
  if (target && g.fireCooldown <= 0 && (run.room?.bossIntroTime ?? 0) <= 0) {
    g.fireCooldown = 1 / Math.max(0.3, s.fireRate);
    const dx = target.x - g.x;
    const dy = target.y - g.y;
    const distance = Math.hypot(dx, dy) || 1;
    const shot = fire(
      playerShots,
      g.x,
      g.y,
      (dx / distance) * s.projectileSpeed,
      (dy / distance) * s.projectileSpeed,
      s.damage,
      s.range / s.projectileSpeed,
      "#ff5fd1",
      s.projectileSize,
    );
    shot.originX = g.x;
    shot.originY = g.y;
  }
}
