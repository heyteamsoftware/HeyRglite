/**
 * The rescue cruiser: an allied ship dropped into a rare "Rescata al crucero" combat room.
 * Same shape language as the player — a rectangle in the player's own colour, just longer —
 * and it fights the same way: two independent turrets, each finding its own nearest target.
 * It has its own health and takes real damage from enemy fire and enemy contact, so it can
 * actually die; nothing about the room fails if it does, it simply stops helping. Once every
 * enemy in the room is down, it jumps out through hyperspace and leaves its own reward orb
 * behind, rather than sitting there doing nothing until the player walks past it.
 */

import { enemies, findNearestEnemy } from "./enemies.js";
import { playerShots, enemyShots, fire } from "./projectiles.js";
import { COLORS } from "../data/balance.js";
import { arena } from "./arena.js";
import { emit, EVENTS } from "../core/events.js";
import { startClearWave } from "./combat.js";

/** Half the mothership's own cannon cadence — same turret model, twice the rate of fire. */
const FIRE_INTERVAL = 1.1;
/** The rescue cruiser's bottom gun, upgraded to fire noticeably faster than the base rate. */
const RESCUE_GUN_INTERVAL = 0.3;
/** A summoned squadron ship's twin machine guns — the fastest cadence any ally mount has. */
const MACHINEGUN_INTERVAL = 0.22;
/** The rescue cruiser's top mount: a continuous, piercing beam rather than a bullet — long
 * range, no falloff, and it cuts straight through whatever it hits instead of stopping at
 * the first target. */
const LASER_INTERVAL = 0.4;
const LASER_PIERCE = 99;
const RANGE = 240;
const DAMAGE = 9;
const PROJECTILE_SPEED = 260;
/** Half-extents: twice the original size, still notably longer than it is tall. */
const HALF_WIDTH = 40;
const HALF_HEIGHT = 18;
const MAX_HEALTH = 90;
/** How far out from centre each turret sits. */
const TURRET_OFFSET = 22;
/** Seconds the hyperspace departure takes, once the room is actually clear. */
export const CRUISER_DEPART_DURATION = 0.6;
/** The summoned squad's own slow crawl left-to-right across the whole arena. */
const SWEEP_SPEED = 45;
/** Once the room clears (or a ship is asked to leave), it hustles off the right edge instead
 *  of continuing to crawl. */
const SWEEP_EXIT_SPEED = 260;
/** The rescue ship's own shield, regenerating a build's worth of extra health so it can
 *  actually keep up on a later floor's fire instead of getting overwhelmed. */
const RESCUE_MAX_SHIELD = MAX_HEALTH * 0.6;
/** The rescue ship's own crossing speed, left edge to right — always a crawl, but never
 *  exactly the same crawl from one moment to the next (see updateOneCruiser()'s own wobble). */
const RESCUE_CROSS_SPEED_MIN = 10;
const RESCUE_CROSS_SPEED_MAX = 34;

/**
 * @param {number} x @param {number} y
 * @param {'rescue'|'summoned'} [variant] rescue: the scripted "Rescata al crucero" ship, one
 *   per room, laser up top and an upgraded gun below. summoned: one of the trio the on-demand
 *   orb calls in, both mounts twin machine guns instead — weaker per shot, much faster.
 * @param {'horizontal'|'vertical'} [orientation] rescue only: 'horizontal' crawls left edge to
 *   right, same as always; 'vertical' crawls bottom edge to top instead, hull rotated 90° to
 *   read as travelling the way it's actually moving. Always 'horizontal' for a summoned ship —
 *   the squad's own sweep never varies.
 */
export function createCruiser(x, y, variant = "rescue", orientation = "horizontal") {
  const turrets =
    variant === "summoned"
      ? [
          { offsetSide: -1, cooldown: 0, aim: -Math.PI / 2, weapon: "machinegun" },
          { offsetSide: 1, cooldown: MACHINEGUN_INTERVAL * 0.5, aim: -Math.PI / 2, weapon: "machinegun" },
        ]
      : [
          { offsetSide: -1, cooldown: 0, aim: -Math.PI / 2, weapon: "laser" },
          { offsetSide: 1, cooldown: 0.3, aim: -Math.PI / 2, weapon: "gun" },
        ];
  return {
    x,
    y,
    variant,
    orientation,
    health: MAX_HEALTH,
    maxHealth: MAX_HEALTH,
    // The rescue ship carries its own shield on top of its hull — a later floor's fire volume
    // was overwhelming it otherwise. A summoned squad ship carries none: it is a brief,
    // disposable sweep, not something meant to tank.
    shield: variant === "rescue" ? RESCUE_MAX_SHIELD : 0,
    maxShield: variant === "rescue" ? RESCUE_MAX_SHIELD : 0,
    // Rotated 90° from its old broadside-on pose: it now points along the screen's width — or,
    // for a vertical rescue crossing, rotated another 90° to the left on top of that, so the
    // nose points the way it's actually travelling either way.
    facing: variant === "rescue" && orientation === "vertical" ? -Math.PI / 2 : 0,
    alive: true,
    /** True only if it died to enemy fire, never on a normal hyperspace departure — the
     * signal the CLEAR_ROOM handler in run.js checks to withhold the room's reward. Only ever
     * checked for the rescue variant — a summoned ship's death has no reward tied to it. */
    destroyed: false,
    halfWidth: HALF_WIDTH,
    halfHeight: HALF_HEIGHT,
    flash: 0,
    /** The rescue ship only: seconds since it started crossing — feeds its own speed wobble. */
    crossTime: 0,
    /** The rescue ship only: true the instant it actually reaches the right edge — the room's
     * own win condition, checked from updateRoom() in room.js. */
    crossed: false,
    /** Two independently-aimed turrets, each tracking whatever is nearest to it. */
    turrets,
    /** True once the room is clear and it is on its way out. */
    departing: false,
    departTimer: 0,
  };
}

/**
 * Calls the cruiser squadron into the current room, from the rare orb an asteroid can drop —
 * three ships now rather than the rescue room's single scripted one, each carrying twin
 * machine guns instead of the rescue ship's laser-and-gun pair. A no-op if a squad is already
 * out: there is only ever one wave of them per room.
 * @param {import('./run.js').Run} run
 */
export function triggerCruiserSupport(run) {
  const room = run.room;
  if (!room || room.cruiserSquad.some((c) => c.alive)) return;
  const rng = run.rng;
  // One ship per vertical third of the arena — top, middle, bottom — each on its own random
  // y within its band and its own head start off the left edge, so the three don't cross into
  // view stacked in a tidy column. They fight the whole way through: see updateOneCruiser()'s
  // own sweep movement for the summoned variant.
  const bandHeight = arena.height / 3;
  room.cruiserSquad = [0, 1, 2].map((band) => {
    const y = arena.top + bandHeight * band + rng.range(bandHeight * 0.25, bandHeight * 0.75);
    const x = arena.left - 60 - rng.range(0, 220);
    return createCruiser(x, y, "summoned");
  });
  // Fired after the squad is built, so the middle ship's own lane is known — but reported at
  // the arena's left edge rather than at that ship's actual spawn x. Every ship starts well
  // outside the arena (arena.left - 60 - up to 220 more, so x is negative on any real screen:
  // ROOM.marginX is only 14), which is off the physical display entirely — anything drawn
  // there simply cannot be seen. The edge they are about to cross is both visible and the
  // honest place to point the player's eye.
  const anchor = room.cruiserSquad[1];
  emit(EVENTS.CRUISER_SQUAD_ARRIVE, {
    x: arena.left + 8,
    y: anchor?.y ?? arena.top + arena.height / 2,
  });
}

/**
 * Advances every cruiser in the room — the rescue room's own scripted ship, if any, and the
 * on-demand squadron, if one was called in. Each fires independently and takes damage the
 * same way; see updateOneCruiser() for the shared per-ship step.
 * @param {import('./run.js').Run} run
 * @param {number} dt
 */
export function updateCruiser(run, dt) {
  const room = run.room;
  if (!room) return;
  if (room.cruiser) updateOneCruiser(run, room.cruiser, dt);
  for (const cruiser of room.cruiserSquad) updateOneCruiser(run, cruiser, dt);
}

/**
 * One cruiser's own step: takes damage from enemy fire and contact, drifts, and fires
 * whatever each of its turrets is actually mounting.
 * @param {import('./run.js').Run} run @param {ReturnType<typeof createCruiser>} cruiser
 * @param {number} dt
 */
function updateOneCruiser(run, cruiser, dt) {
  if (!cruiser.alive) return;

  if (cruiser.flash > 0) cruiser.flash = Math.max(0, cruiser.flash - dt);

  if (cruiser.variant === "summoned") {
    // A slow, continuous sweep across the whole arena rather than holding station — it enters
    // off the left edge, crawls all the way through fighting as it goes, and once it clears
    // the right edge (or is asked to leave early by departing) it's gone.
    cruiser.x += (cruiser.departing ? SWEEP_EXIT_SPEED : SWEEP_SPEED) * dt;
    if (cruiser.x > arena.right + 80) {
      cruiser.alive = false;
      return;
    }
  } else if (cruiser.departing) {
    cruiser.departTimer -= dt;
    if (cruiser.departTimer <= 0) cruiser.alive = false;
    return;
  }

  // Enemy bullets that touch it land in full — it has no armour or dodge, just raw health,
  // though the rescue ship's own shield (see createCruiser) soaks damage ahead of that.
  for (let i = 0; i < enemyShots.count; ) {
    const shot = enemyShots.items[i];
    const dx = shot.x - cruiser.x;
    const dy = shot.y - cruiser.y;
    const reach = cruiser.halfWidth + shot.radius;
    if (dx * dx + dy * dy <= reach * reach) {
      let incoming = shot.damage;
      if (cruiser.shield > 0) {
        const absorbed = Math.min(cruiser.shield, incoming);
        cruiser.shield -= absorbed;
        incoming -= absorbed;
      }
      cruiser.health -= incoming;
      cruiser.flash = 0.08;
      enemyShots.release(i);
      continue;
    }
    i++;
  }

  // An enemy that walks into it deals its contact damage, same as it would to the player.
  for (let i = 0; i < enemies.count; i++) {
    const e = enemies.items[i];
    const dx = e.x - cruiser.x;
    const dy = e.y - cruiser.y;
    const reach = cruiser.halfWidth + e.size;
    if (dx * dx + dy * dy <= reach * reach && e.contactDamage > 0) {
      let incoming = e.contactDamage * dt;
      if (cruiser.shield > 0) {
        const absorbed = Math.min(cruiser.shield, incoming);
        cruiser.shield -= absorbed;
        incoming -= absorbed;
      }
      cruiser.health -= incoming;
      cruiser.flash = 0.08;
    }
  }

  if (cruiser.health <= 0) {
    cruiser.alive = false;
    cruiser.destroyed = true;
    emit(EVENTS.CRUISER_DEATH, { x: cruiser.x, y: cruiser.y });
    // The same room-clear shockwave the last kill of a room sets off, purely for the
    // spectacle — an ally going down deserves a real wave too, it just has nothing left to
    // prove by clearing mines or asteroids on its way out (see startClearWave()'s own
    // `destructive` flag in combat.js).
    if (run.room) startClearWave(run.room, cruiser.x, cruiser.y, false);
    return;
  }

  if (cruiser.variant === "rescue") {
    // Limping across the room — left edge to right, or bottom edge to top for a vertical
    // crossing — the whole point of the room either way. Always slow, but the pace itself
    // wanders: two independent sine waves at different periods, so it reads as a wounded
    // engine surging and dying down rather than a metronome. Never actually fast, whatever the
    // wobble does.
    cruiser.crossTime += dt;
    const wobble =
      0.5 + 0.5 * Math.sin(cruiser.crossTime * 0.33) * (0.6 + 0.4 * Math.sin(cruiser.crossTime * 0.87 + 1.7));
    const speed = RESCUE_CROSS_SPEED_MIN + (RESCUE_CROSS_SPEED_MAX - RESCUE_CROSS_SPEED_MIN) * wobble;
    // A gentle bob on the cross-axis, so the crossing doesn't read as a ship glued to one rail.
    const bob = Math.sin(cruiser.crossTime * 0.5) * 6 * dt;

    if (cruiser.orientation === "vertical") {
      cruiser.y -= speed * dt;
      cruiser.x += bob;
      // Bottom edge to top, gone fully past it before it counts as crossed — same reasoning
      // as the horizontal crossing below.
      if (!cruiser.crossed && cruiser.y <= arena.top - cruiser.halfWidth - 90) {
        cruiser.crossed = true;
      }
    } else {
      cruiser.x += speed * dt;
      cruiser.y += bob;
      // Not just close to the right edge — actually gone past it, the same way it arrived
      // fully outside the left edge, so the whole crossing genuinely happens on-screen and
      // finishes off it, rather than the ship completing the job while still half-visible.
      if (!cruiser.crossed && cruiser.x >= arena.right + cruiser.halfWidth + 90) {
        cruiser.crossed = true;
      }
    }
  }

  for (const turret of cruiser.turrets) {
    turret.cooldown -= dt;
    if (turret.cooldown > 0) continue;
    // Held through a boss room's own intro countdown, same as the player's own guns (see the
    // identical gate in updateAutoFire() in combat.js) — the cooldown still ticks down so it
    // doesn't fire the instant the countdown ends, it just can't loose a shot before then.
    if ((run.room?.bossIntroTime ?? 0) > 0) continue;

    const perpX = -Math.sin(cruiser.facing);
    const perpY = Math.cos(cruiser.facing);
    const tx = cruiser.x + perpX * TURRET_OFFSET * turret.offsetSide;
    const ty = cruiser.y + perpY * TURRET_OFFSET * turret.offsetSide;

    const targetIndex = findNearestEnemy(tx, ty, RANGE);
    if (targetIndex < 0) continue;

    const target = enemies.items[targetIndex];
    const dx = target.x - tx;
    const dy = target.y - ty;
    const distance = Math.hypot(dx, dy) || 1;
    turret.aim = Math.atan2(dy, dx);

    let interval = FIRE_INTERVAL;
    let damage = DAMAGE;
    let pierce = 0;
    let color = COLORS.ally;
    let radius = 4;
    if (turret.weapon === "gun") {
      interval = RESCUE_GUN_INTERVAL;
    } else if (turret.weapon === "laser") {
      interval = LASER_INTERVAL;
      pierce = LASER_PIERCE;
      color = "#c8f2ff";
      radius = 2.5;
    } else if (turret.weapon === "machinegun") {
      interval = MACHINEGUN_INTERVAL;
      damage = DAMAGE * 0.45;
      radius = 3;
    }
    turret.cooldown = interval;

    const shot = fire(
      playerShots,
      tx,
      ty,
      (dx / distance) * PROJECTILE_SPEED,
      (dy / distance) * PROJECTILE_SPEED,
      damage,
      RANGE / PROJECTILE_SPEED,
      color,
      radius,
    );
    shot.originX = tx;
    shot.originY = ty;
    shot.pierce = pierce;
  }
}
