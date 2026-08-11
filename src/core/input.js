/**
 * One-finger input: a floating joystick built on Pointer Events, so the same code drives a
 * finger on Android and a mouse in the desktop browser during development.
 *
 * The player touches anywhere; that point becomes the origin. The drag vector, normalised
 * against a radius measured in physical pixels, gives direction and magnitude. Dragging past
 * the radius makes the origin follow the finger so control is never lost.
 */

import { toLogicalPoint, logicalPerCssPixel } from "./viewport.js";

/** Joystick radius in CSS pixels, so it feels the same on every screen density. */
const RADIUS_CSS_PX = 55;
/** Below this magnitude the player counts as standing still (and therefore shooting). */
export const DEAD_ZONE = 0.18;

export const input = {
  /** Whether a pointer is currently down. */
  active: false,
  /** Normalised direction, magnitude 0..1. */
  x: 0,
  y: 0,
  /** Magnitude of the stick, 0..1. */
  magnitude: 0,
  /** Joystick origin in logical units, for rendering. */
  originX: 0,
  originY: 0,
  /** Current finger position in logical units, for rendering. */
  pointerX: 0,
  pointerY: 0,
  /** Radius in logical units, recomputed per event so it survives a resize. */
  radius: RADIUS_CSS_PX,
};

/** @type {Array<(x:number,y:number)=>boolean>} */
const tapHandlers = [];
/** Pointer that owns the joystick. Extra fingers are ignored: the game is one-finger. */
let activePointerId = /** @type {number|null} */ (null);
let pressStartTime = 0;
let pressMoved = false;

/**
 * Registers a tap handler. Return true to consume the tap (and suppress the joystick).
 * @param {(x:number,y:number)=>boolean} handler
 */
export function onTap(handler) {
  tapHandlers.push(handler);
}

/** Binds input listeners to the canvas. @param {HTMLCanvasElement} canvas */
export function bindInput(canvas) {
  canvas.addEventListener("pointerdown", handleDown);
  canvas.addEventListener("pointermove", handleMove);
  canvas.addEventListener("pointerup", handleUp);
  canvas.addEventListener("pointercancel", handleUp);
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  // Releasing outside the canvas must not leave the stick stuck on.
  window.addEventListener("blur", release);
}

/** @param {PointerEvent} e */
function handleDown(e) {
  if (activePointerId !== null) return;
  e.preventDefault();
  activePointerId = e.pointerId;
  pressStartTime = performance.now();
  pressMoved = false;

  const p = toLogicalPoint(e.clientX, e.clientY);
  input.radius = RADIUS_CSS_PX * logicalPerCssPixel();
  input.active = true;
  input.originX = p.x;
  input.originY = p.y;
  input.pointerX = p.x;
  input.pointerY = p.y;
  input.x = 0;
  input.y = 0;
  input.magnitude = 0;
}

/** @param {PointerEvent} e */
function handleMove(e) {
  if (e.pointerId !== activePointerId) return;
  e.preventDefault();

  const p = toLogicalPoint(e.clientX, e.clientY);
  input.pointerX = p.x;
  input.pointerY = p.y;

  let dx = p.x - input.originX;
  let dy = p.y - input.originY;
  const distance = Math.hypot(dx, dy);

  if (distance > input.radius * 0.25) pressMoved = true;

  if (distance > input.radius && distance > 0) {
    // Drag past the edge: pull the origin along so the stick stays under the finger.
    const pull = distance - input.radius;
    input.originX += (dx / distance) * pull;
    input.originY += (dy / distance) * pull;
    dx = p.x - input.originX;
    dy = p.y - input.originY;
  }

  const magnitude = Math.min(1, Math.hypot(dx, dy) / input.radius);
  if (magnitude > 0) {
    const length = Math.hypot(dx, dy) || 1;
    input.x = dx / length;
    input.y = dy / length;
  } else {
    input.x = 0;
    input.y = 0;
  }
  input.magnitude = magnitude;
}

/** @param {PointerEvent} e */
function handleUp(e) {
  if (e.pointerId !== activePointerId) return;

  // A short press that never travelled is a tap, not a joystick gesture.
  const duration = performance.now() - pressStartTime;
  if (!pressMoved && duration < 300) {
    for (const handler of tapHandlers) {
      if (handler(input.pointerX, input.pointerY)) break;
    }
  }
  release();
}

/** Clears the stick. Safe to call at any time. */
export function release() {
  activePointerId = null;
  input.active = false;
  input.x = 0;
  input.y = 0;
  input.magnitude = 0;
}
