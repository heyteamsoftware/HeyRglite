/** Geometry helpers shared by simulation and rendering. */

export const TAU = Math.PI * 2;

/** @param {number} value @param {number} min @param {number} max */
export function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

/** @param {number} a @param {number} b @param {number} t */
export function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Frame-rate independent exponential approach. `smoothing` is the fraction of the remaining
 * distance left after one second, which makes the feel identical at any step size.
 * @param {number} current @param {number} target @param {number} smoothing @param {number} dt
 */
export function damp(current, target, smoothing, dt) {
  return lerp(current, target, 1 - Math.pow(smoothing, dt));
}

/**
 * Wraps an angle to [-PI, PI].
 *
 * Do not reach for `%` here. JavaScript's remainder keeps the sign of the dividend, so the
 * usual `((a + PI) % TAU) - PI` trick returns garbage for negative inputs — and angles that
 * accumulate over a run go far negative. That mistake silently made a boss almost
 * invulnerable once already.
 * @param {number} angle
 */
export function wrapAngle(angle) {
  const wrapped = ((angle + Math.PI) % TAU + TAU) % TAU;
  return wrapped - Math.PI;
}

/**
 * Smallest absolute difference between two angles, in [0, PI].
 * @param {number} a @param {number} b
 */
export function angleDelta(a, b) {
  return Math.abs(wrapAngle(a - b));
}

/** @param {number} ax @param {number} ay @param {number} bx @param {number} by */
export function distance(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay);
}

/**
 * Squared distance from a point to a segment.
 *
 * This is what makes collision correct for fast projectiles. Testing only a projectile's
 * end-of-step position lets it tunnel straight through anything smaller than the distance it
 * covers in one step, which at 60 Hz is a real gap: a 900 u/s shot moves 15 units per step,
 * further than a small enemy's whole hitbox.
 * @param {number} px @param {number} py  the point
 * @param {number} ax @param {number} ay  segment start
 * @param {number} bx @param {number} by  segment end
 */
export function pointSegmentDistanceSq(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const lengthSq = abx * abx + aby * aby;

  // A zero-length segment is just a point.
  if (lengthSq === 0) return (px - ax) ** 2 + (py - ay) ** 2;

  let t = ((px - ax) * abx + (py - ay) * aby) / lengthSq;
  t = t < 0 ? 0 : t > 1 ? 1 : t;

  const cx = ax + abx * t;
  const cy = ay + aby * t;
  return (px - cx) ** 2 + (py - cy) ** 2;
}

/** Squared distance, for comparisons that do not need the square root. */
export function distanceSq(ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
}

/**
 * Axis-aligned bounding box overlap. Entities carry half-extents, hence the sums.
 * @param {{x:number,y:number,halfW:number,halfH:number}} a
 * @param {{x:number,y:number,halfW:number,halfH:number}} b
 */
export function aabbOverlap(a, b) {
  return (
    Math.abs(a.x - b.x) <= a.halfW + b.halfW &&
    Math.abs(a.y - b.y) <= a.halfH + b.halfH
  );
}

/** Guards against NaN and Infinity leaking into the simulation. @param {number} value */
export function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}
