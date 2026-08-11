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

/** @param {number} ax @param {number} ay @param {number} bx @param {number} by */
export function distance(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay);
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
