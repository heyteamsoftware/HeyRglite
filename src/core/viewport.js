/**
 * Logical canvas. The whole game is drawn in logical units and scaled once at the end,
 * so gameplay code never deals with device pixels, DPR or aspect ratio.
 */

/** Fixed logical width. Every position in the game is expressed in these units. */
export const LOGICAL_WIDTH = 480;
/** Logical height is derived from the aspect ratio but clamped, so extreme phones stay fair. */
export const MIN_LOGICAL_HEIGHT = 760;
export const MAX_LOGICAL_HEIGHT = 1080;
/**
 * Rendering resolution, forced flat rather than following the device's own pixel ratio.
 *
 * This was tried the other way (matching device DPR, up to a cap of 3) to fix jagged edges on
 * high-density phones, and it did — but fill rate scales with the *square* of this number, and
 * a busy room now routinely has a boss, a full wave, a beam, several rockets, a bombardment and
 * a screen of particles on top of the bloom pass all at once. On a 3x-density phone that traded
 * a real frame-rate drop under exactly that load for sharper edges. Flat 1x is the version that
 * holds 60fps everywhere, which matters far more than crispness — a soft edge is barely
 * noticeable moving at speed; a stutter during a boss fight is not.
 */
const RENDER_DPR = 1;

/**
 * @typedef {object} Viewport
 * @property {HTMLCanvasElement} canvas
 * @property {CanvasRenderingContext2D} ctx
 * @property {number} width   logical width
 * @property {number} height  logical height
 * @property {{top:number,right:number,bottom:number,left:number}} safe insets in logical units
 */

/** @type {Viewport} */
export const viewport = {
  // Filled in by createViewport. Declared up front so the shape stays stable.
  canvas: /** @type {HTMLCanvasElement} */ (/** @type {unknown} */ (null)),
  ctx: /** @type {CanvasRenderingContext2D} */ (/** @type {unknown} */ (null)),
  width: LOGICAL_WIDTH,
  height: MIN_LOGICAL_HEIGHT,
  safe: { top: 0, right: 0, bottom: 0, left: 0 },
};

/**
 * Reads a CSS environment inset. Returns 0 when the platform does not expose it.
 * @param {string} name
 * @returns {number} inset in CSS pixels
 */
function readInset(name) {
  const probe = document.createElement("div");
  probe.style.cssText = `position:fixed;visibility:hidden;height:env(${name},0px)`;
  document.body.appendChild(probe);
  const value = probe.getBoundingClientRect().height;
  probe.remove();
  return Number.isFinite(value) ? value : 0;
}

/**
 * Binds the canvas and keeps it sized to the window.
 * @param {HTMLCanvasElement} canvas
 * @returns {Viewport}
 */
export function createViewport(canvas) {
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("Canvas 2D is not available on this device.");

  viewport.canvas = canvas;
  viewport.ctx = ctx;

  resize();
  window.addEventListener("resize", resize);
  window.addEventListener("orientationchange", resize);

  return viewport;
}

/** Recomputes logical size, backing store size and the base transform. */
export function resize() {
  const cssWidth = window.innerWidth;
  const cssHeight = window.innerHeight;

  // Logical height follows the real aspect ratio, clamped to a playable band.
  const rawHeight = LOGICAL_WIDTH * (cssHeight / cssWidth);
  viewport.height = Math.round(
    Math.min(MAX_LOGICAL_HEIGHT, Math.max(MIN_LOGICAL_HEIGHT, rawHeight)),
  );

  // Fit the logical box inside the window without ever cropping it.
  const scale = Math.min(cssWidth / viewport.width, cssHeight / viewport.height);
  const dpr = RENDER_DPR;

  const displayWidth = viewport.width * scale;
  const displayHeight = viewport.height * scale;

  viewport.canvas.style.width = `${displayWidth}px`;
  viewport.canvas.style.height = `${displayHeight}px`;
  viewport.canvas.width = Math.round(displayWidth * dpr);
  viewport.canvas.height = Math.round(displayHeight * dpr);

  // One transform for the whole game: logical units in, device pixels out.
  viewport.ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
  viewport.ctx.imageSmoothingEnabled = false;

  // Insets are reported in CSS pixels; convert them to logical units.
  const toLogical = scale > 0 ? 1 / scale : 0;
  viewport.safe = {
    top: readInset("safe-area-inset-top") * toLogical,
    right: readInset("safe-area-inset-right") * toLogical,
    bottom: readInset("safe-area-inset-bottom") * toLogical,
    left: readInset("safe-area-inset-left") * toLogical,
  };
}

/**
 * Converts a client-space point (pointer event) into logical game coordinates.
 * @param {number} clientX
 * @param {number} clientY
 * @returns {{x:number, y:number}}
 */
export function toLogicalPoint(clientX, clientY) {
  const rect = viewport.canvas.getBoundingClientRect();
  const scaleX = rect.width > 0 ? viewport.width / rect.width : 0;
  const scaleY = rect.height > 0 ? viewport.height / rect.height : 0;
  return {
    x: (clientX - rect.left) * scaleX,
    y: (clientY - rect.top) * scaleY,
  };
}

/** Logical units per CSS pixel, needed to keep touch targets at a physical size. */
export function logicalPerCssPixel() {
  const rect = viewport.canvas.getBoundingClientRect();
  return rect.width > 0 ? viewport.width / rect.width : 1;
}
