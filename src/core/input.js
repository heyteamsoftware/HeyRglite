/**
 * One-finger input: a fixed-position joystick built on Pointer Events, so the same code
 * drives a finger on Android and a mouse in the desktop browser during development.
 *
 * The stick's base sits at a fixed spot near the bottom-centre of the screen and is drawn
 * there at all times, pressed or not — it does not spawn wherever the finger first lands.
 * The player can still touch anywhere on screen to drive it (dragging from across the screen
 * still works, so reachability never suffers), but the vector is always measured from that
 * one fixed point. The intent is a home position the thumb learns to return to, the same way
 * a physical controller's stick never moves.
 */

import { toLogicalPoint, logicalPerCssPixel, viewport } from "./viewport.js";

/** Joystick radius in CSS pixels, so it feels the same on every screen density. */
const RADIUS_CSS_PX = 55;
/** Clearance below the stick's base, in CSS pixels, so it never crowds the screen edge. */
const BOTTOM_MARGIN_CSS_PX = 92;
/** A real finger move, in CSS pixels, below which a press still counts as a tap. */
const TAP_MOVE_THRESHOLD_CSS_PX = 14;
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
  /** The stick's fixed base, in logical units. Recomputed each frame; never moves with a touch. */
  originX: 0,
  originY: 0,
  /** Current finger position in logical units, for rendering the knob. */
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
/** Where the finger actually went down, for tap-vs-drag detection — independent of the
 *  stick's fixed origin, since a tap far from the stick (e.g. the pause button) must never
 *  read as a drag just because it is nowhere near the base. */
let pressStartX = 0;
let pressStartY = 0;
let pressMoved = false;

/**
 * The stick's radius in logical units, right now. Used for rendering, so the base is drawn
 * at the correct size even before the first touch, when `input.radius` still holds its
 * placeholder value.
 */
export function joystickRadius() {
  return RADIUS_CSS_PX * logicalPerCssPixel();
}

/** The stick's fixed home position, in logical units. Safe-area aware. */
export function joystickHome() {
  const safe = viewport.safe;
  return {
    x: viewport.width / 2,
    y: viewport.height - safe.bottom - BOTTOM_MARGIN_CSS_PX * logicalPerCssPixel(),
  };
}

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
  const home = joystickHome();
  input.radius = RADIUS_CSS_PX * logicalPerCssPixel();
  input.active = true;
  input.originX = home.x;
  input.originY = home.y;
  input.pointerX = p.x;
  input.pointerY = p.y;
  pressStartX = p.x;
  pressStartY = p.y;

  updateVector(p.x, p.y);
}

/** @param {PointerEvent} e */
function handleMove(e) {
  if (e.pointerId !== activePointerId) return;
  e.preventDefault();

  const p = toLogicalPoint(e.clientX, e.clientY);
  input.pointerX = p.x;
  input.pointerY = p.y;

  const movedFromStart = Math.hypot(p.x - pressStartX, p.y - pressStartY);
  if (movedFromStart > TAP_MOVE_THRESHOLD_CSS_PX * logicalPerCssPixel()) pressMoved = true;

  updateVector(p.x, p.y);
}

/**
 * Recomputes direction and magnitude from the fixed origin to a point. The origin never
 * moves, so unlike a floating stick there is nothing to "pull" — dragging past the radius
 * simply pins the magnitude at 1 while the direction keeps tracking the finger.
 * @param {number} px @param {number} py
 */
function updateVector(px, py) {
  const dx = px - input.originX;
  const dy = py - input.originY;
  const distance = Math.hypot(dx, dy);

  if (distance > 0) {
    input.x = dx / distance;
    input.y = dy / distance;
  } else {
    input.x = 0;
    input.y = 0;
  }
  input.magnitude = Math.min(1, distance / input.radius);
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
