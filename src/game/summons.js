/**
 * Summons: everything that fights alongside the player rather than being fired by them.
 *
 * They are rebuilt from the stat sheet whenever it changes, so the number of orbs on screen
 * is always exactly what the build says it should be. There is no incremental bookkeeping to
 * drift out of sync.
 */

import { TAU } from "../core/math.js";
import { emit, EVENTS } from "../core/events.js";
import { enemies, findNearestEnemy, damageEnemy } from "./enemies.js";
import { playerShots, enemyShots, fire } from "./projectiles.js";
import { explode } from "./combat.js";
import { PLAYER_BASE } from "../data/balance.js";

/** Fresh summon state for a run. */
export function createSummons() {
  return {
    /** @type {{angle:number}[]} */
    orbs: [],
    /** @type {{x:number,y:number,cooldown:number,phase:number}[]} */
    drones: [],
    /** @type {{x:number,y:number,cooldown:number}[]} */
    turrets: [],
    /** @type {{angle:number,cooldown:number}[]} */
    interceptors: [],
    /** @type {{x:number,y:number}[]} */
    clones: [],
    /**
     * Wingmen that show up for part of a room and then peel off. Unlike every other summon
     * here these are NOT reconciled from the stat sheet each frame — they have a lifetime, so
     * they are created once when a room begins (see `deployCompanions`) and allowed to run out.
     * @type {{x:number,y:number,life:number,cooldown:number,slot:number}[]}
     */
    companions: [],
    auraTimer: 0,
    novaTimer: 0,
    blackHoleTimer: 0,
    /** Active gravity well, if any. */
    well: { active: false, x: 0, y: 0, life: 0 },
  };
}

/** @typedef {ReturnType<typeof createSummons>} Summons */

/**
 * Reconciles the summon lists with the current stat sheet. Called after every stat change.
 * @param {Summons} summons
 * @param {import('./abilities.js').Stats} stats
 */
export function syncSummons(summons, stats) {
  resize(summons.orbs, stats.orbs, (i) => ({ angle: (i / Math.max(1, stats.orbs)) * TAU }));
  resize(summons.drones, stats.drones, () => ({ x: 0, y: 0, cooldown: 0, phase: 0 }));
  resize(summons.turrets, stats.turrets, () => ({ x: 0, y: 0, cooldown: 0 }));
  resize(summons.interceptors, stats.interceptors ?? 0, (i) => ({
    angle: (i / Math.max(1, stats.interceptors ?? 1)) * TAU,
    cooldown: 0,
  }));
  resize(summons.clones, stats.clones ?? 0, () => ({ x: 0, y: 0, cooldown: 0 }));

  // Orbs are re-spaced whenever their count changes, so they never bunch up on one side.
  const orbCount = summons.orbs.length;
  for (let i = 0; i < orbCount; i++) summons.orbs[i].angle = (i / orbCount) * TAU;
}

/** Grows or shrinks a list to `target` entries. @param {any[]} list */
function resize(list, target, create) {
  const count = Math.max(0, Math.round(target || 0));
  while (list.length > count) list.pop();
  while (list.length < count) list.push(create(list.length));
}

/**
 * Advances every summon by one step.
 * @param {import('./run.js').Run} run
 * @param {number} dt
 */
export function updateSummons(run, dt) {
  const s = run.player.stats;
  const summons = run.summons;

  updateOrbs(run, summons, s, dt);
  updateDrones(run, summons, s, dt);
  updateTurrets(run, summons, s, dt);
  updateInterceptors(run, summons, dt);
  updateClones(run, summons, s, dt);
  updateCompanions(run, summons, s, dt);
  updateAura(run, summons, s, dt);
  updateTimeWarp(run, s, dt);
  updateNova(run, summons, s, dt);
  updateBlackHole(run, summons, s, dt);
}

/**
 * Drops the build's wingmen into formation at the start of a room. Called on room entry
 * rather than from `syncSummons`, because these are a timed event, not a standing count.
 * @param {Summons} summons @param {import('./abilities.js').Stats} stats
 */
export function deployCompanions(summons, stats) {
  summons.companions.length = 0;
  if (stats.companions <= 0 || stats.companionTime <= 0) return;

  for (let i = 0; i < stats.companions; i++) {
    summons.companions.push({
      x: 0,
      y: 0,
      life: stats.companionTime,
      cooldown: 0,
      slot: i,
    });
  }
  emit(EVENTS.COMPANION_ARRIVE, { count: summons.companions.length });
}

/**
 * Wingmen: they hold a wide escort formation, fire on their own, and leave when their time
 * is up. Deliberately positioned further out than drones so the two read as different things
 * on screen even in a build carrying both.
 */
function updateCompanions(run, summons, s, dt) {
  const player = run.player;

  for (let i = summons.companions.length - 1; i >= 0; i--) {
    const mate = summons.companions[i];
    mate.life -= dt;
    if (mate.life <= 0) {
      summons.companions.splice(i, 1);
      continue;
    }

    // Escort slots alternate left and right of the player and sit slightly ahead, so they
    // never sit on top of the ship or hide it.
    const side = mate.slot % 2 === 0 ? 1 : -1;
    const rank = Math.floor(mate.slot / 2);
    const targetX = player.x + side * (58 + rank * 26);
    const targetY = player.y - 14 - rank * 20;
    mate.x += (targetX - mate.x) * Math.min(1, dt * 4);
    mate.y += (targetY - mate.y) * Math.min(1, dt * 4);

    mate.cooldown -= dt;
    if (mate.cooldown > 0) continue;

    const targetIndex = findNearestEnemy(mate.x, mate.y, s.range);
    if (targetIndex < 0) continue;

    mate.cooldown = 1 / Math.max(0.4, s.fireRate * 0.8);
    const target = enemies.items[targetIndex];
    const dx = target.x - mate.x;
    const dy = target.y - mate.y;
    const distance = Math.hypot(dx, dy) || 1;
    const shot = fire(
      playerShots,
      mate.x,
      mate.y,
      (dx / distance) * s.projectileSpeed,
      (dy / distance) * s.projectileSpeed,
      s.companionDamage,
      s.range / s.projectileSpeed,
      "#ffd27e",
      s.projectileSize * 0.9,
    );
    shot.originX = mate.x;
    shot.originY = mate.y;
  }
}

/**
 * A drag field around the player that slows whatever walks into it.
 *
 * Reuses the same `slow`/`slowTime` channel the Frost ability already writes to, rather than
 * inventing a parallel one — two independent slow systems would stack multiplicatively into
 * a permanent freeze the moment a build carried both.
 */
function updateTimeWarp(run, s, dt) {
  if (s.timeWarpRadius <= 0 || s.timeWarpStrength <= 0) return;

  const player = run.player;
  const radiusSq = s.timeWarpRadius * s.timeWarpRadius;
  for (let i = 0; i < enemies.count; i++) {
    const e = enemies.items[i];
    if ((e.x - player.x) ** 2 + (e.y - player.y) ** 2 > radiusSq) continue;
    e.slow = Math.min(e.slow, 1 - s.timeWarpStrength);
    // Refreshed continuously while they stand in it, so leaving the field is what ends it.
    e.slowTime = Math.max(e.slowTime, 0.3);
  }
}

/** Orbs circle the player and damage on contact, on a per-orb cooldown. */
function updateOrbs(run, summons, s, dt) {
  if (summons.orbs.length === 0) return;
  const RADIUS = 44;
  const speed = 2.4 * (s.orbSpeed ?? 1);
  const player = run.player;

  for (const orb of summons.orbs) {
    orb.angle += speed * dt;
    const x = player.x + Math.cos(orb.angle) * RADIUS;
    const y = player.y + Math.sin(orb.angle) * RADIUS;

    for (let i = 0; i < enemies.count; i++) {
      const e = enemies.items[i];
      const reach = e.size + 6;
      const dx = e.x - x;
      const dy = e.y - y;
      if (dx * dx + dy * dy > reach * reach) continue;
      // Orb damage is applied per step but scaled by dt, so it reads as continuous contact
      // damage rather than a machine-gun of discrete hits.
      damageEnemy(i, s.orbDamage * dt * 4, false, x, y);
      break;
    }
  }
}

/** Drones trail the player and fire on their own at half the player's damage. */
function updateDrones(run, summons, s, dt) {
  const player = run.player;
  for (let i = 0; i < summons.drones.length; i++) {
    const drone = summons.drones[i];
    drone.phase += dt * 1.6;

    // Loose formation behind the player, damped so they lag rather than snap.
    const angle = (i / summons.drones.length) * TAU + drone.phase * 0.35;
    const targetX = player.x + Math.cos(angle) * 34;
    const targetY = player.y + Math.sin(angle) * 34;
    drone.x += (targetX - drone.x) * Math.min(1, dt * 5);
    drone.y += (targetY - drone.y) * Math.min(1, dt * 5);

    drone.cooldown -= dt;
    if (drone.cooldown > 0) continue;

    const targetIndex = findNearestEnemy(drone.x, drone.y, s.range);
    if (targetIndex < 0) continue;

    drone.cooldown = 1 / Math.max(0.3, s.fireRate * 0.6);
    const target = enemies.items[targetIndex];
    const dx = target.x - drone.x;
    const dy = target.y - drone.y;
    const distance = Math.hypot(dx, dy) || 1;
    const shot = fire(
      playerShots,
      drone.x,
      drone.y,
      (dx / distance) * s.projectileSpeed,
      (dy / distance) * s.projectileSpeed,
      s.damage * 0.5,
      s.range / s.projectileSpeed,
      "#9de8ff",
      s.projectileSize * 0.8,
    );
    shot.originX = drone.x;
    shot.originY = drone.y;
  }
}

/** Turrets are planted where the player entered the room and hold that spot. */
function updateTurrets(run, summons, s, dt) {
  for (const turret of summons.turrets) {
    // Planted on first update of a room, at the player's entry position.
    if (turret.x === 0 && turret.y === 0) {
      turret.x = run.player.x;
      turret.y = run.player.y;
    }

    turret.cooldown -= dt;
    if (turret.cooldown > 0) continue;

    const targetIndex = findNearestEnemy(turret.x, turret.y, s.range * 0.8);
    if (targetIndex < 0) continue;

    turret.cooldown = 0.7;
    const target = enemies.items[targetIndex];
    const dx = target.x - turret.x;
    const dy = target.y - turret.y;
    const distance = Math.hypot(dx, dy) || 1;
    const shot = fire(
      playerShots,
      turret.x,
      turret.y,
      (dx / distance) * s.projectileSpeed,
      (dy / distance) * s.projectileSpeed,
      s.damage * 0.7,
      s.range / s.projectileSpeed,
      "#7ee8c0",
      s.projectileSize,
    );
    shot.originX = turret.x;
    shot.originY = turret.y;
  }
}

/** Re-plants turrets when a new room begins. @param {Summons} summons */
export function replantTurrets(summons) {
  for (const turret of summons.turrets) {
    turret.x = 0;
    turret.y = 0;
    turret.cooldown = 0;
  }
}

/** Interceptors orbit close in and delete enemy bullets they touch. */
function updateInterceptors(run, summons, dt) {
  if (summons.interceptors.length === 0) return;
  const RADIUS = 26;
  const player = run.player;

  for (const guard of summons.interceptors) {
    guard.angle += 3.4 * dt;
    guard.cooldown -= dt;
    if (guard.cooldown > 0) continue;

    const x = player.x + Math.cos(guard.angle) * RADIUS;
    const y = player.y + Math.sin(guard.angle) * RADIUS;

    for (let i = 0; i < enemyShots.count; i++) {
      const bullet = enemyShots.items[i];
      const dx = bullet.x - x;
      const dy = bullet.y - y;
      if (dx * dx + dy * dy > 100) continue;
      enemyShots.release(i);
      // A short cooldown stops one interceptor from clearing an entire bullet wall.
      guard.cooldown = 0.35;
      break;
    }
  }
}

/**
 * Clones mirror the player's position, drawn as ghosts, and copy the player's own shots at
 * 40% damage — independently targeted, not literal copies of the player's volleys, since a
 * clone standing somewhere else has to aim from where it actually is.
 */
function updateClones(run, summons, s, dt) {
  const player = run.player;
  // A legendary weapon transform is a completely different gun, not a stat bonus — a clone
  // copying a Railgun's or Sniper's numbers wholesale would double the one thing a legendary
  // is supposed to be a single, deliberate choice about. With one active, the clone falls
  // back to the same baseline shot every clone has always had; every ordinary stat bonus
  // (Lab upgrades, generic damage/rate abilities) still comes through as normal.
  const legendary = Boolean(s.weapon);
  const damage = legendary ? PLAYER_BASE.damage : s.damage;
  const fireRate = legendary ? PLAYER_BASE.fireRate : s.fireRate;
  const range = legendary ? PLAYER_BASE.range : s.range;
  const projectileSpeed = legendary ? PLAYER_BASE.projectileSpeed : s.projectileSpeed;
  const projectileSize = legendary ? 3 : s.projectileSize;

  for (let i = 0; i < summons.clones.length; i++) {
    const clone = summons.clones[i];
    const offset = (i % 2 === 0 ? 1 : -1) * (30 + i * 8);
    const targetX = player.x + offset;
    const targetY = player.y + 18;
    clone.x += (targetX - clone.x) * Math.min(1, dt * 6);
    clone.y += (targetY - clone.y) * Math.min(1, dt * 6);

    clone.cooldown -= dt;
    if (clone.cooldown > 0) continue;

    const targetIndex = findNearestEnemy(clone.x, clone.y, range);
    if (targetIndex < 0) continue;

    clone.cooldown = 1 / Math.max(0.3, fireRate);
    const target = enemies.items[targetIndex];
    const dx = target.x - clone.x;
    const dy = target.y - clone.y;
    const distance = Math.hypot(dx, dy) || 1;
    const shot = fire(
      playerShots,
      clone.x,
      clone.y,
      (dx / distance) * projectileSpeed,
      (dy / distance) * projectileSpeed,
      damage * 0.4,
      range / projectileSpeed,
      "#9de8ff",
      projectileSize * 0.85,
    );
    shot.originX = clone.x;
    shot.originY = clone.y;
  }
}

/** A constant damage field around the player. */
function updateAura(run, summons, s, dt) {
  if (s.auraRadius <= 0 || s.auraDamage <= 0) return;
  summons.auraTimer -= dt;
  if (summons.auraTimer > 0) return;
  // Ticks four times a second rather than every frame: same damage, far fewer events.
  summons.auraTimer = 0.25;

  const player = run.player;
  const radiusSq = s.auraRadius * s.auraRadius;
  for (let i = 0; i < enemies.count; ) {
    const e = enemies.items[i];
    const dx = e.x - player.x;
    const dy = e.y - player.y;
    if (dx * dx + dy * dy <= radiusSq) {
      if (damageEnemy(i, s.auraDamage * 0.25, false, player.x, player.y)) continue;
    }
    i++;
  }
}

/** Periodic shockwave centred on the player. */
function updateNova(run, summons, s, dt) {
  const stacks = s.nova ?? 0;
  if (stacks <= 0) return;
  summons.novaTimer -= dt;
  if (summons.novaTimer > 0) return;

  summons.novaTimer = Math.max(1.6, 4 - stacks * 0.7);
  const radius = 90 + stacks * 22;
  explode(run, run.player.x, run.player.y, radius, s.damage * 1.4 * stacks);
}

/** A gravity well that drags enemies toward a point for a few seconds. */
function updateBlackHole(run, summons, s, dt) {
  const stacks = s.blackHole ?? 0;
  if (stacks <= 0) return;

  const well = summons.well;
  if (well.active) {
    well.life -= dt;
    const PULL = 150;
    for (let i = 0; i < enemies.count; i++) {
      const e = enemies.items[i];
      const dx = well.x - e.x;
      const dy = well.y - e.y;
      const distance = Math.hypot(dx, dy) || 1;
      if (distance > 200) continue;
      // Pull weakens with distance, so it gathers a crowd instead of teleporting it.
      const strength = (PULL * (1 - distance / 200) * dt) / 1;
      e.x += (dx / distance) * strength;
      e.y += (dy / distance) * strength;
    }
    if (well.life <= 0) well.active = false;
    return;
  }

  summons.blackHoleTimer -= dt;
  if (summons.blackHoleTimer > 0) return;
  summons.blackHoleTimer = Math.max(4, 8 - stacks * 1.5);

  // Opens on the densest cluster of enemies, which is where it is actually useful.
  const target = densestPoint();
  if (!target) return;
  well.active = true;
  well.x = target.x;
  well.y = target.y;
  well.life = 1.8;
}

/** The position of the enemy with the most neighbours, or null when the room is empty. */
function densestPoint() {
  if (enemies.count === 0) return null;
  let bestIndex = 0;
  let bestScore = -1;
  for (let i = 0; i < enemies.count; i++) {
    const a = enemies.items[i];
    let score = 0;
    for (let j = 0; j < enemies.count; j++) {
      if (i === j) continue;
      const dx = enemies.items[j].x - a.x;
      const dy = enemies.items[j].y - a.y;
      if (dx * dx + dy * dy < 120 * 120) score++;
    }
    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }
  return { x: enemies.items[bestIndex].x, y: enemies.items[bestIndex].y };
}
