/**
 * The comet event: once per floor, in one combat room chosen when the floor is generated (see
 * generateFloorPlan() in floor.js), a warning line sweeps across the screen and — after a
 * random beat — a comet actually crosses along it, wiping out anything it touches. Enemies and
 * the player both take it; the player's own dodge/shield still apply, same as any other hit.
 */

import { arena } from "./arena.js";
import { enemies, damageEnemy } from "./enemies.js";
import { pointSegmentDistanceSq } from "../core/math.js";
import { hurtPlayer } from "./combat.js";
import { emit, EVENTS } from "../core/events.js";

/** How long into the room before the warning line even appears. */
const PENDING_DELAY = 15;
/** How long the warning line shows before the comet actually crosses — random per event. */
const WARN_MIN = 1.3;
const WARN_MAX = 2.8;
/** Logical units per second — fast enough that dodging it is a snap read, not a slow drift. */
const COMET_SPEED = 1500;
/** Half-width of the comet's own damage swath. */
const COMET_RADIUS = 34;
/** High enough to flatten anything short of a boss — this is meant to be a real "get clear". */
const COMET_DAMAGE = 9999;

/** Fresh, idle state — call once per run and again every floor (see run.js). */
export function createCometState() {
  return {
    /** '' | 'pending' | 'warning' | 'firing' | 'done' */
    phase: "",
    timer: 0,
    angle: 0,
    fromX: 0,
    fromY: 0,
    toX: 0,
    toY: 0,
    x: 0,
    y: 0,
  };
}

/**
 * Arms the event for the current room: a quiet wait before the warning line even shows up.
 * @param {ReturnType<typeof createCometState>} comet
 */
export function scheduleComet(comet) {
  comet.phase = "pending";
  comet.timer = PENDING_DELAY;
}

/** How far off dead-vertical the pass is allowed to tilt, either way — a slight diagonal
 *  reads as varied without ever approaching the horizontal a dodge couldn't react to in time. */
const DIAGONAL_SPREAD = 0.4;

/**
 * Rolls the actual line — a mostly-vertical pass, up or down the arena with a slight random
 * tilt either way — and how long its warning shows before the comet flies it.
 * @param {ReturnType<typeof createCometState>} comet
 * @param {import('../core/rng.js').Rng} rng
 */
function armComet(comet, rng) {
  comet.phase = "warning";
  comet.timer = rng.range(WARN_MIN, WARN_MAX);
  // Up or down, plus a bit of diagonal drift — never anywhere near horizontal.
  const base = rng.chance(0.5) ? Math.PI / 2 : -Math.PI / 2;
  comet.angle = base + rng.range(-DIAGONAL_SPREAD, DIAGONAL_SPREAD);

  // A point the line passes through, anywhere in the arena — the line and the comet's later
  // flight path are both drawn/computed from this same point and angle, so they always agree.
  const px = arena.left + rng.next() * arena.width;
  const py = arena.top + rng.next() * arena.height;
  const dirX = Math.cos(comet.angle);
  const dirY = Math.sin(comet.angle);
  // Well past either edge, so the comet is always seen entering and leaving the frame rather
  // than popping in already on screen.
  const span = Math.max(arena.width, arena.height) * 0.75 + 200;
  comet.fromX = px - dirX * span;
  comet.fromY = py - dirY * span;
  comet.toX = px + dirX * span;
  comet.toY = py + dirY * span;
}

/**
 * Advances the event by one step.
 * @param {import('./run.js').Run} run
 * @param {number} dt
 */
export function updateComet(run, dt) {
  const comet = run.comet;
  if (comet.phase === "pending") {
    comet.timer -= dt;
    if (comet.timer <= 0) armComet(comet, run.rng);
    return;
  }

  if (comet.phase === "warning") {
    comet.timer -= dt;
    if (comet.timer <= 0) {
      comet.phase = "firing";
      comet.x = comet.fromX;
      comet.y = comet.fromY;
      emit(EVENTS.COMET_INCOMING, {});
    }
    return;
  }

  if (comet.phase !== "firing") return;

  const dirX = Math.cos(comet.angle);
  const dirY = Math.sin(comet.angle);
  const prevX = comet.x;
  const prevY = comet.y;
  comet.x += dirX * COMET_SPEED * dt;
  comet.y += dirY * COMET_SPEED * dt;

  // Everything the swept segment (last position to this one) touches this step, enemies and
  // player alike — same point-to-segment technique Constelación's own beam uses.
  for (let i = 0; i < enemies.count; ) {
    const e = enemies.items[i];
    const reach = COMET_RADIUS + e.size;
    if (pointSegmentDistanceSq(e.x, e.y, prevX, prevY, comet.x, comet.y) <= reach * reach) {
      if (damageEnemy(i, COMET_DAMAGE, false, comet.x, comet.y)) continue;
    }
    i++;
  }

  const player = run.player;
  const reachPlayer = COMET_RADIUS + player.stats.size;
  if (pointSegmentDistanceSq(player.x, player.y, prevX, prevY, comet.x, comet.y) <= reachPlayer * reachPlayer) {
    hurtPlayer(run, COMET_DAMAGE, comet.x, comet.y);
  }

  const totalSpan = Math.hypot(comet.toX - comet.fromX, comet.toY - comet.fromY);
  const traveled = Math.hypot(comet.x - comet.fromX, comet.y - comet.fromY);
  if (traveled >= totalSpan) comet.phase = "done";
}
