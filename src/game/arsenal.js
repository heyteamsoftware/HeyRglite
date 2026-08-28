/**
 * The player's heavy arsenal: rockets, proximity mines, sustained beams and the emergency
 * bombardment.
 *
 * Everything here runs on **its own cadence**, deliberately not through `fireVolley()`. A
 * rocket pod bolted onto the trigger would compete with whatever weapon transform the build
 * is already running — and legendaries are supposed to be the one big choice a run makes, not
 * something a later pick quietly overwrites. Running these on separate timers means a rocket
 * build and a Railgun build are the same build, stacked, which is where the fun is.
 *
 * All of it is driven off the stat sheet and nothing else, so a respec (or the tutorial
 * rewinding the player's abilities) takes effect immediately with no bookkeeping to unwind.
 *
 * DETERMINISM: this is `src/game/`, so randomness comes from `run.rng` and never `Math.random`.
 */

import { createPool } from "../core/pool.js";
import { emit, EVENTS } from "../core/events.js";
import { pointSegmentDistanceSq } from "../core/math.js";
import { arena } from "./arena.js";
import { enemies, damageEnemy } from "./enemies.js";
import { explode } from "./combat.js";
import { asteroids, hitAsteroid } from "./asteroids.js";
import { fieldAsteroids, hitFieldAsteroid } from "./asteroidfield.js";
import { damageBoss } from "./bosses.js";
import { PLAYER_BASE } from "../data/balance.js";

/**
 * How much the build's general damage investment carries into the heavy weapons.
 *
 * Without this the arsenal is a set of flat numbers: fine on floor one, irrelevant by floor
 * five, when enemy health has tripled and every point the player spent on damage did nothing
 * for their rockets. Worse, it turned the arsenal legendaries into traps — they trade most of
 * the main gun away for ordnance, so if the ordnance does not scale the whole build stalls
 * out exactly when it should be peaking.
 *
 * Deliberately a partial scale rather than a straight multiplier: the arsenal keeps a solid
 * flat floor of its own (so an early rocket pod is worth taking on its own merits) while
 * still rewarding a damage-focused build.
 * @param {import('./abilities.js').Stats} s
 */
function powerScale(s) {
  // Was an uncapped ratio, so any build that stacked the main gun's damage stat hard also
  // silently inflated rockets, mines and the beam — three systems that already have their own
  // upgrade trees and are supposed to be a separate investment, not a free rider on whatever
  // the main weapon happened to become. Capped at 2.5x base damage: below that a generic
  // damage build still gets a real, noticeable boost to its arsenal, it just cannot keep
  // climbing forever off the back of picks that were never meant to touch it.
  const ratio = Math.min(2.5, s.damage / PLAYER_BASE.damage);
  return 0.65 + 0.35 * ratio;
}

/* ------------------------------------------------------------------ *
 * Tunables
 * ------------------------------------------------------------------ */

/** Rockets fly slower than bullets on purpose: you should see them travel. */
const ROCKET_SPEED = 260;
// Was 3.4 — against a single fast, erratic enemy (a lone floor-5 elite-room swarmling was the
// case that exposed it) that turn rate could not close the angle before the fuse ran out,
// so whole salvos went off empty-handed with nothing to fall back on since the legendary
// replaces the base gun outright. Raised so a rocket reliably reels itself onto anything
// it's already tracking well within its own fuse time.
const ROCKET_TURN_RATE = 5.2;
const ROCKET_FUSE = 3.2;
/** Seconds between salvos at `rocketRate` 1. Was 2.6 — shortened alongside the turn-rate fix
 *  so a salvo that does still whiff leaves a shorter dead gap before the next one. */
const ROCKET_INTERVAL = 2.1;
/** Gap between the individual rockets of one salvo, so they leave as a ripple. */
const ROCKET_STAGGER = 0.09;

/** A mine is harmless while it arms — that window is what keeps it off the player's own feet. */
const MINE_ARM_TIME = 0.55;
const MINE_LIFE = 14;
const MINE_TRIGGER_RADIUS = 34;
const MINE_BLAST_RADIUS = 62;
/** Seconds between drops. */
const MINE_INTERVAL = 1.8;

/** Seconds between beam sweeps at `beamRate` 1. */
const BEAM_INTERVAL = 3.4;
/** How fast the beam can swing to follow its target while it is open. */
const BEAM_TRACK_RATE = 1.5;

/** How long a bombardment takes to walk across the arena, and its shell blast size. */
const BOMBARD_SPREAD_TIME = 1.5;
const BOMBARD_BLAST_RADIUS = 76;
/** Seconds of grace before the same run can call another one in. */
const BOMBARD_LOCKOUT = 6;

/** Baliza Orbital: how long the reticle sits on its target before the strike actually lands —
 *  long enough to read as a real telegraph, not an instant hit — and the blast it lands with.
 *  Seconds between marks at `beaconRate` 1. */
const BEACON_INTERVAL = 4.2;
const BEACON_STRIKE_DELAY = 1.1;
const BEACON_BLAST_RADIUS = 88;

/* ------------------------------------------------------------------ *
 * Pools
 * ------------------------------------------------------------------ */

function createRocket() {
  return {
    x: 0, y: 0, prevX: 0, prevY: 0,
    vx: 0, vy: 0,
    life: ROCKET_FUSE,
    damage: 0,
    radius: 0,
    trailTimer: 0,
  };
}

function resetRocket(r) {
  r.vx = 0;
  r.vy = 0;
  r.life = ROCKET_FUSE;
  r.damage = 0;
  r.radius = 0;
  r.trailTimer = 0;
}

function createMine() {
  return { x: 0, y: 0, arm: MINE_ARM_TIME, life: MINE_LIFE, damage: 0, pulse: 0 };
}

function resetMine(m) {
  m.arm = MINE_ARM_TIME;
  m.life = MINE_LIFE;
  m.damage = 0;
  m.pulse = 0;
}

function createBeam() {
  return {
    x: 0, y: 0,
    angle: 0,
    life: 0,
    maxLife: 0,
    damage: 0,
    width: 0,
    /** Where the lance currently ends, recomputed every step for the renderer. */
    endX: 0, endY: 0,
  };
}

function resetBeam(b) {
  b.life = 0;
  b.maxLife = 0;
  b.damage = 0;
  b.width = 0;
}

export const rockets = createPool(createRocket, resetRocket, 12);
export const mines = createPool(createMine, resetMine, 8);
export const beams = createPool(createBeam, resetBeam, 4);

/** Fresh per-run arsenal state. Timers live here rather than as module globals so two runs
 * in one session can never inherit each other's cooldowns. */
export function createArsenal() {
  return {
    rocketTimer: ROCKET_INTERVAL,
    /** Rockets still queued from the current salvo, fired one stagger apart. */
    salvoLeft: 0,
    salvoTimer: 0,
    mineTimer: MINE_INTERVAL,
    beamTimer: BEAM_INTERVAL,
    /** Bombardment charges already spent this run. */
    bombardUsed: 0,
    bombardLock: 0,
    beaconTimer: BEACON_INTERVAL,
    /** @type {{x:number, y:number, delay:number, radius?:number, marker?:boolean}[]} */
    shells: [],
    /** Damage banked by the Overload stat, released as one blast at the cap. */
    bank: 0,
  };
}

/** @typedef {ReturnType<typeof createArsenal>} Arsenal */

/** Clears everything in flight. Called when a room resets or a run ends. */
export function clearArsenal(arsenal) {
  rockets.clear();
  mines.clear();
  beams.clear();
  if (!arsenal) return;
  arsenal.salvoLeft = 0;
  arsenal.salvoTimer = 0;
  arsenal.shells.length = 0;
  // Timers are reset so a new room does not open with an instant free salvo banked from
  // however long the player spent walking through the last one.
  arsenal.rocketTimer = ROCKET_INTERVAL;
  arsenal.mineTimer = MINE_INTERVAL;
  arsenal.beamTimer = BEAM_INTERVAL;
  arsenal.beaconTimer = BEACON_INTERVAL;
}

/* ------------------------------------------------------------------ *
 * Update
 * ------------------------------------------------------------------ */

/**
 * Advances the whole arsenal by one step.
 * @param {import('./run.js').Run} run
 * @param {number} dt
 */
export function updateArsenal(run, dt) {
  const s = run.player.stats;
  const arsenal = run.arsenal;
  if (!arsenal) return;

  // The boss room's own countdown holds every weapon system, not just the main gun — see the
  // identical gate in updateAutoFire() in combat.js, which this one was missing entirely. A
  // build carrying any arsenal ability (rockets, mines, a beam...) was opening fire the
  // instant the room loaded, straight through its own "3, 2, 1" intro, while the main gun
  // correctly waited. Safe to gate the whole update rather than just the launchers below: a
  // boss room this fresh has no rockets/mines/beams already in flight yet to freeze mid-air.
  if ((run.room?.bossIntroTime ?? 0) > 0) return;

  updateRocketLaunchers(run, arsenal, s, dt);
  updateRockets(run, dt);
  updateMineLayer(run, arsenal, s, dt);
  updateMines(run, dt);
  updateBeamEmitters(run, arsenal, s, dt);
  updateBeams(run, dt);
  updateBombardment(run, arsenal, dt);
  updateBeaconLauncher(run, arsenal, s, dt);
}

/* ---------------- Rockets ---------------- */

function updateRocketLaunchers(run, arsenal, s, dt) {
  if (s.rockets <= 0 || s.rocketDamage <= 0) return;

  // A salvo already in progress keeps feeding out one rocket at a time, so four rockets read
  // as a ripple leaving the pod rather than four objects appearing on the same frame.
  if (arsenal.salvoLeft > 0) {
    arsenal.salvoTimer -= dt;
    if (arsenal.salvoTimer <= 0) {
      arsenal.salvoTimer = ROCKET_STAGGER;
      arsenal.salvoLeft--;
      launchRocket(run, s);
    }
    return;
  }

  arsenal.rocketTimer -= dt;
  if (arsenal.rocketTimer > 0) return;
  arsenal.rocketTimer = ROCKET_INTERVAL * s.rocketRate;

  // Nothing to shoot at means the salvo is held rather than wasted into empty space.
  if (!hasTarget(run)) return;
  arsenal.salvoLeft = s.rockets;
  arsenal.salvoTimer = 0;
}

function launchRocket(run, s) {
  const player = run.player;
  const target = nearestTarget(run, player.x, player.y);
  if (!target) return;

  const r = rockets.spawn();
  r.x = player.x;
  r.y = player.y;
  r.prevX = player.x;
  r.prevY = player.y;
  r.damage = s.rocketDamage * powerScale(s);
  r.radius = s.rocketRadius;

  // Launched sideways-ish and allowed to turn in, rather than straight at the target: a
  // rocket that flies a visible arc is the whole appeal of having rockets at all.
  const toTarget = Math.atan2(target.y - player.y, target.x - player.x);
  const flare = run.rng ? run.rng.range(-0.9, 0.9) : 0;
  r.vx = Math.cos(toTarget + flare) * ROCKET_SPEED;
  r.vy = Math.sin(toTarget + flare) * ROCKET_SPEED;

  emit(EVENTS.ROCKET_FIRE, { x: player.x, y: player.y, angle: toTarget + flare });
}

function updateRockets(run, dt) {
  for (let i = 0; i < rockets.count; ) {
    const r = rockets.items[i];
    r.prevX = r.x;
    r.prevY = r.y;

    const target = nearestTarget(run, r.x, r.y);
    if (target) {
      const want = Math.atan2(target.y - r.y, target.x - r.x);
      const current = Math.atan2(r.vy, r.vx);
      let delta = want - current;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      const maxTurn = ROCKET_TURN_RATE * dt;
      const turned = current + Math.max(-maxTurn, Math.min(maxTurn, delta));
      r.vx = Math.cos(turned) * ROCKET_SPEED;
      r.vy = Math.sin(turned) * ROCKET_SPEED;
    }

    r.x += r.vx * dt;
    r.y += r.vy * dt;
    r.life -= dt;

    r.trailTimer -= dt;
    if (r.trailTimer <= 0) {
      r.trailTimer = 0.03;
      run.effects?.rocketTrail?.(r.x, r.y);
    }

    const outside =
      r.x < arena.left - 40 || r.x > arena.right + 40 ||
      r.y < arena.top - 40 || r.y > arena.bottom + 40;

    if (r.life <= 0 || outside || touchesTarget(run, r.x, r.y, 12)) {
      // Player ordnance never destroys loot — the same rule the player's own explosive
      // builds already follow, so a rocket build does not delete the gold it just earned.
      explode(run, r.x, r.y, r.radius, r.damage);
      hitBossAt(run, r.x, r.y, r.damage, r.radius);
      rockets.release(i);
      continue;
    }
    i++;
  }
}

/* ---------------- Mines ---------------- */

function updateMineLayer(run, arsenal, s, dt) {
  if (s.mines <= 0 || s.mineDamage <= 0) return;
  // The cap is a live count, not a total: the field tops itself back up as mines are spent.
  if (mines.count >= s.mines) return;

  arsenal.mineTimer -= dt;
  if (arsenal.mineTimer > 0) return;
  arsenal.mineTimer = MINE_INTERVAL;

  const m = mines.spawn();
  m.x = run.player.x;
  m.y = run.player.y;
  m.damage = s.mineDamage * powerScale(s);
}

function updateMines(run, dt) {
  for (let i = 0; i < mines.count; ) {
    const m = mines.items[i];
    m.pulse += dt;
    m.life -= dt;

    if (m.arm > 0) {
      m.arm -= dt;
      if (m.arm <= 0) emit(EVENTS.MINE_ARM, { x: m.x, y: m.y });
      i++;
      continue;
    }

    // Live: goes off for anything that walks into it, or quietly expires.
    const triggered = touchesTarget(run, m.x, m.y, MINE_TRIGGER_RADIUS);
    if (triggered || m.life <= 0) {
      if (triggered) {
        explode(run, m.x, m.y, MINE_BLAST_RADIUS, m.damage);
        hitBossAt(run, m.x, m.y, m.damage, MINE_BLAST_RADIUS);
      }
      mines.release(i);
      continue;
    }
    i++;
  }
}

/* ---------------- Beams ---------------- */

function updateBeamEmitters(run, arsenal, s, dt) {
  if (s.beamDamage <= 0 || s.beamTime <= 0) return;

  arsenal.beamTimer -= dt;
  if (arsenal.beamTimer > 0) return;
  arsenal.beamTimer = BEAM_INTERVAL * s.beamRate;

  const player = run.player;
  const target = nearestTarget(run, player.x, player.y);
  if (!target) {
    // Nothing in the room: retry shortly rather than burning the whole cooldown on nothing.
    arsenal.beamTimer = 0.4;
    return;
  }

  const b = beams.spawn();
  b.x = player.x;
  b.y = player.y;
  b.angle = Math.atan2(target.y - player.y, target.x - player.x);
  b.life = s.beamTime;
  b.maxLife = s.beamTime;
  b.damage = s.beamDamage * powerScale(s);
  b.width = Math.max(3, s.beamWidth);
  emit(EVENTS.BEAM_FIRE, { x: player.x, y: player.y, angle: b.angle });
}

function updateBeams(run, dt) {
  const player = run.player;

  for (let i = 0; i < beams.count; ) {
    const b = beams.items[i];
    b.life -= dt;
    if (b.life <= 0) {
      beams.release(i);
      continue;
    }

    // The lance stays welded to the ship and sweeps toward whatever it is burning, at a
    // limited rate — a beam that snapped instantly onto a target would be a hitscan hit with
    // extra steps, and there would be no skill in placing yourself well.
    b.x = player.x;
    b.y = player.y;
    const target = nearestTarget(run, b.x, b.y);
    if (target) {
      const want = Math.atan2(target.y - b.y, target.x - b.x);
      let delta = want - b.angle;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      const maxTurn = BEAM_TRACK_RATE * dt;
      b.angle += Math.max(-maxTurn, Math.min(maxTurn, delta));
    }

    // Long enough to always leave the arena, so it visually terminates on the wall.
    const reach = arena.width + arena.height;
    b.endX = b.x + Math.cos(b.angle) * reach;
    b.endY = b.y + Math.sin(b.angle) * reach;

    // Damage is per second along the whole length: a beam hits everything it crosses, which
    // is the entire reason to want one over a bullet.
    const tick = b.damage * dt;
    const reachSq = b.width + 8;
    for (let e = 0; e < enemies.count; ) {
      const enemy = enemies.items[e];
      const distSq = pointSegmentDistanceSq(enemy.x, enemy.y, b.x, b.y, b.endX, b.endY);
      const hitRange = enemy.size + reachSq;
      if (distSq <= hitRange * hitRange) {
        if (damageEnemy(e, tick, false, enemy.x, enemy.y)) continue;
      }
      e++;
    }

    // A beam cuts through anything it crosses, asteroids included — a sweeping laser leaving
    // rocks intact while it shreds everything else would be an odd exception to notice.
    for (let a = 0; a < asteroids.count; ) {
      const asteroid = asteroids.items[a];
      const distSq = pointSegmentDistanceSq(asteroid.x, asteroid.y, b.x, b.y, b.endX, b.endY);
      const hitRange = asteroid.radius + reachSq;
      if (distSq <= hitRange * hitRange) {
        hitAsteroid(a, run.rng);
        continue;
      }
      a++;
    }
    for (let a = 0; a < fieldAsteroids.count; ) {
      const asteroid = fieldAsteroids.items[a];
      const distSq = pointSegmentDistanceSq(asteroid.x, asteroid.y, b.x, b.y, b.endX, b.endY);
      const hitRange = asteroid.radius + reachSq;
      if (distSq <= hitRange * hitRange) {
        hitFieldAsteroid(a, run.rng);
        continue;
      }
      a++;
    }

    const boss = run.room?.boss;
    if (boss && !boss.dead && !boss.deactivated) {
      // Bosses are hit through their own weak-point rules, so a beam cannot bypass the
      // mechanic a boss fight is built around — it just makes landing it easier.
      const point = bossAimPoint(boss);
      const distSq = pointSegmentDistanceSq(point.x, point.y, b.x, b.y, b.endX, b.endY);
      const hitRange = point.radius + reachSq;
      if (distSq <= hitRange * hitRange) {
        damageBoss(boss, tick, point.x, point.y, run.rng);
      }
    }
    i++;
  }
}

/* ---------------- Bombardment ---------------- */

/**
 * Calls in an orbital bombardment if the build has one left and the player just dropped
 * through the threshold. Called from the damage path, which is the only place that knows a
 * health crossing actually happened.
 * @param {import('./run.js').Run} run
 */
export function tryBombardment(run) {
  const s = run.player.stats;
  const arsenal = run.arsenal;
  if (!arsenal || s.bombardCharges <= 0 || s.bombardShells <= 0) return;
  if (arsenal.bombardUsed >= s.bombardCharges || arsenal.bombardLock > 0) return;
  if (run.player.health / Math.max(1, s.maxHealth) > s.bombardThreshold) return;

  arsenal.bombardUsed++;
  arsenal.bombardLock = BOMBARD_LOCKOUT;

  // Shells are walked across the arena over a beat and a half rather than landing at once:
  // the point is the player getting a moment of visible cavalry, not an instant screen wipe.
  for (let i = 0; i < s.bombardShells; i++) {
    // Aimed at real enemies where there are any, so it reads as support fire rather than
    // fireworks — and falls back to a spread across the arena when the room is empty.
    const pick = enemies.count > 0 && run.rng
      ? enemies.items[run.rng.int(0, enemies.count - 1)]
      : null;
    const jitter = run.rng ? run.rng.range(-40, 40) : 0;
    const jitterY = run.rng ? run.rng.range(-40, 40) : 0;
    arsenal.shells.push({
      x: pick ? pick.x + jitter : arena.left + arena.width * ((i + 0.5) / s.bombardShells),
      y: pick ? pick.y + jitterY : arena.top + arena.height * (run.rng ? run.rng.range(0.2, 0.8) : 0.5),
      delay: (i / s.bombardShells) * BOMBARD_SPREAD_TIME,
    });
  }

  emit(EVENTS.BOMBARD_CALL, { x: run.player.x, y: run.player.y });
}

function updateBombardment(run, arsenal, dt) {
  if (arsenal.bombardLock > 0) arsenal.bombardLock = Math.max(0, arsenal.bombardLock - dt);

  for (let i = arsenal.shells.length - 1; i >= 0; i--) {
    const shell = arsenal.shells[i];
    shell.delay -= dt;
    if (shell.delay > 0) continue;

    const s = run.player.stats;
    // Scaled off the player's own damage so a bombardment stays relevant on floor five
    // instead of becoming a flashy irrelevance.
    const damage = 40 + s.damage * 3;
    const radius = shell.radius ?? BOMBARD_BLAST_RADIUS;
    explode(run, shell.x, shell.y, radius, damage);
    hitBossAt(run, shell.x, shell.y, damage, radius);
    // Baliza Orbital's own marked strike gets a distinct event from an ordinary bombardment
    // shell — it telegraphed its landing spot for a full second and a bit, so the payoff reads
    // differently too (see BEACON_STRIKE in feedback.js).
    emit(shell.marker ? EVENTS.BEACON_STRIKE : EVENTS.BOMBARD_HIT, { x: shell.x, y: shell.y, radius });
    arsenal.shells.splice(i, 1);
  }
}

/** Baliza Orbital: on its own cooldown (not tied to the player's own health, unlike Juicio
 *  Final above), marks whatever's currently nearest to the player and calls a single strike
 *  down on it after BEACON_STRIKE_DELAY — reuses the exact same shells queue and resolution
 *  path bombardment does, just fed by a timer instead of a health threshold and carrying its
 *  own radius/marker so the visuals read as aimed, not as emergency support fire.
 * @param {import('./run.js').Run} run @param {Arsenal} arsenal
 * @param {import('./abilities.js').Stats} s @param {number} dt
 */
function updateBeaconLauncher(run, arsenal, s, dt) {
  if (s.beaconRate <= 0) return;
  arsenal.beaconTimer -= dt;
  if (arsenal.beaconTimer > 0) return;
  arsenal.beaconTimer = BEACON_INTERVAL * s.beaconRate;

  const target = nearestTarget(run, run.player.x, run.player.y);
  if (!target) return;

  arsenal.shells.push({ x: target.x, y: target.y, delay: BEACON_STRIKE_DELAY, radius: BEACON_BLAST_RADIUS, marker: true });
  emit(EVENTS.BEACON_MARK, { x: target.x, y: target.y, delay: BEACON_STRIKE_DELAY });
}

/* ---------------- Overload bank ---------------- */

/**
 * Banks a slice of a hit and detonates once the bank is full. Driven from `landHit()`.
 * @param {import('./run.js').Run} run @param {number} damage @param {number} x @param {number} y
 */
export function bankOverload(run, damage, x, y) {
  const s = run.player.stats;
  const arsenal = run.arsenal;
  if (!arsenal || s.overload <= 0 || s.overloadCap <= 0) return;

  arsenal.bank += damage * s.overload;
  if (arsenal.bank < s.overloadCap) return;

  const released = arsenal.bank;
  arsenal.bank = 0;
  explode(run, x, y, 96, released);
  hitBossAt(run, x, y, released, 96);
  emit(EVENTS.OVERLOAD_RELEASE, { x, y, damage: released });
}

/* ------------------------------------------------------------------ *
 * Targeting helpers
 * ------------------------------------------------------------------ */

/** Whether there is anything in the room worth spending ordnance on. */
function hasTarget(run) {
  if (enemies.count > 0) return true;
  const boss = run.room?.boss;
  return Boolean(boss && !boss.dead && !boss.deactivated);
}

/**
 * The closest thing worth steering at, enemy or boss.
 * @returns {{x:number, y:number}|null}
 */
function nearestTarget(run, x, y) {
  /** @type {{x:number, y:number}|null} */
  let best = null;
  let bestSq = Infinity;

  for (let i = 0; i < enemies.count; i++) {
    const e = enemies.items[i];
    const distSq = (e.x - x) ** 2 + (e.y - y) ** 2;
    if (distSq < bestSq) {
      bestSq = distSq;
      best = e;
    }
  }

  const boss = run.room?.boss;
  if (boss && !boss.dead && !boss.deactivated) {
    const point = bossAimPoint(boss);
    const distSq = (point.x - x) ** 2 + (point.y - y) ** 2;
    if (distSq < bestSq) best = { x: point.x, y: point.y };
  }
  return best;
}

/**
 * Where on a boss ordnance should aim: its living weak point if it has one, since that is
 * the only place damage counts, and its body otherwise.
 * @param {any} boss
 */
function bossAimPoint(boss) {
  const part = boss.parts.find((p) => p.alive);
  if (part) {
    return { x: boss.x + part.ox, y: boss.y + part.oy, radius: part.radius };
  }
  return { x: boss.x, y: boss.y, radius: boss.radius };
}

/** Whether a point is touching an enemy or the boss, for contact fuses. */
function touchesTarget(run, x, y, reach) {
  for (let i = 0; i < enemies.count; i++) {
    const e = enemies.items[i];
    const range = e.size + reach;
    if ((e.x - x) ** 2 + (e.y - y) ** 2 <= range * range) return true;
  }
  const boss = run.room?.boss;
  if (boss && !boss.dead && !boss.deactivated) {
    const point = bossAimPoint(boss);
    const range = point.radius + reach;
    if ((point.x - x) ** 2 + (point.y - y) ** 2 <= range * range) return true;
  }
  return false;
}

/**
 * Applies a blast to the boss if it caught it. `explode()` only knows about the enemy pool,
 * so without this every explosive build would be dead weight in a boss room.
 */
function hitBossAt(run, x, y, damage, radius) {
  const boss = run.room?.boss;
  if (!boss || boss.dead || boss.deactivated) return;
  const point = bossAimPoint(boss);
  const range = point.radius + radius;
  if ((point.x - x) ** 2 + (point.y - y) ** 2 > range * range) return;
  damageBoss(boss, damage, point.x, point.y, run.rng);
}
