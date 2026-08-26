/**
 * Post-processing: the pass that runs over the finished frame.
 *
 * Three effects, all built from `drawImage` and composite modes — there are no shaders in a
 * 2D context, so everything here is done by scaling the frame down and back up again, which
 * is both the cheapest blur available and the only one that holds 60fps on a mid-range phone.
 *
 * Bloom is the one that changes the look of the whole game. The arena background is very
 * nearly black, so simply blurring the frame and adding it back is already a physically
 * sensible bloom: dark pixels contribute nothing, and the saturated neons the game is built
 * from bleed light into the space around them. Squaring the downsampled image first (a
 * `multiply` of it by itself) crushes the midtones so only genuinely bright things glow,
 * rather than the whole frame lifting into a grey haze.
 */

import { viewport } from "../core/viewport.js";

/** How far down the frame is scaled before being blown back up. Bigger = softer and cheaper. */
const BLOOM_DIVISOR = 6;
/** How much of the blurred frame is added back. Past ~0.9 the game starts losing its blacks. */
const BLOOM_STRENGTH = 0.85;
/** Peak fringe separation, in device pixels, at full aberration. */
const ABERRATION_MAX_OFFSET = 9;

/** @type {HTMLCanvasElement|null} */
let downA = null;
/** @type {HTMLCanvasElement|null} */
let downB = null;
/** @type {HTMLCanvasElement|null} */
let fringe = null;

let enabled = { bloom: true };

/** @param {{bloom?:boolean}} next */
export function setPostSettings(next) {
  enabled = { ...enabled, ...next };
}

/**
 * @param {number} w @param {number} h
 * @returns {{canvas:HTMLCanvasElement, ctx:CanvasRenderingContext2D}|null}
 */
function scratch(which, w, h) {
  let canvas = which === "a" ? downA : which === "b" ? downB : fringe;
  if (!canvas) {
    canvas = document.createElement("canvas");
    if (which === "a") downA = canvas;
    else if (which === "b") downB = canvas;
    else fringe = canvas;
  }
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  return { canvas, ctx };
}

/**
 * Runs the whole post chain over the frame currently in the canvas.
 *
 * Everything here works in device pixels, so the logical-unit transform the rest of the game
 * draws through is reset for the duration and put back on the way out.
 * @param {number} flash 0..1 white blow-out
 * @param {number} aberration 0..1 colour-fringe split
 * @param {number} [clarity] 0..1, how much bloom the frame is allowed right now. Bloom is what
 *   makes the game beautiful and it is also what makes a crowded arena hard to read: every
 *   bright thing bleeds light over everything near it, including over the bullets the player
 *   needs to see. Dropping it while the screen is genuinely dangerous trades some of the look
 *   back for legibility, exactly when that is the better trade. See setEffectClarity() in
 *   effects.js, which damps the particle layer off the same number.
 */
export function applyPost(flash, aberration, clarity = 1) {
  const canvas = viewport.canvas;
  const ctx = viewport.ctx;
  const w = canvas.width;
  const h = canvas.height;
  if (w < 4 || h < 4) return;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  if (enabled.bloom) drawBloom(ctx, canvas, w, h, clarity);
  if (aberration > 0.01) drawAberration(ctx, canvas, w, h, aberration);

  if (flash > 0.01) {
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 1;
    ctx.fillStyle = `rgba(255, 255, 255, ${(flash * 0.85).toFixed(3)})`;
    ctx.fillRect(0, 0, w, h);
  }

  ctx.restore();
  // Bloom turns smoothing on for its own upscale; put the main canvas back to how the game's
  // own vector drawing expects to find it, or it silently carries into next frame's state.
  ctx.imageSmoothingEnabled = false;
}

/** @param {CanvasRenderingContext2D} ctx @param {HTMLCanvasElement} canvas
 *  @param {number} clarity 0..1 scale on how much of the blurred frame is added back */
function drawBloom(ctx, canvas, w, h, clarity = 1) {
  const bw = Math.max(2, Math.round(w / BLOOM_DIVISOR));
  const bh = Math.max(2, Math.round(h / BLOOM_DIVISOR));

  const a = scratch("a", bw, bh);
  const b = scratch("b", bw, bh);
  if (!a || !b) return;

  // Down: the scale itself is the blur, since the browser filters as it resamples.
  a.ctx.globalCompositeOperation = "source-over";
  a.ctx.globalAlpha = 1;
  a.ctx.imageSmoothingEnabled = true;
  a.ctx.clearRect(0, 0, bw, bh);
  a.ctx.drawImage(canvas, 0, 0, bw, bh);

  // Square it: multiply of the image by itself, which crushes the darks toward black and
  // leaves the highlights close to where they were. This is what keeps the bloom on the
  // neons instead of fogging the whole arena.
  b.ctx.globalCompositeOperation = "source-over";
  b.ctx.globalAlpha = 1;
  b.ctx.imageSmoothingEnabled = true;
  b.ctx.clearRect(0, 0, bw, bh);
  b.ctx.drawImage(a.canvas, 0, 0);
  b.ctx.globalCompositeOperation = "multiply";
  b.ctx.drawImage(a.canvas, 0, 0);

  // Back up, added to the frame. Two passes at slightly different scales give a tighter core
  // glow sitting inside a wider halo, which is what a real bloom looks like.
  const strength = BLOOM_STRENGTH * clarity;
  ctx.globalCompositeOperation = "lighter";
  ctx.imageSmoothingEnabled = true;
  ctx.globalAlpha = strength;
  ctx.drawImage(b.canvas, 0, 0, w, h);
  ctx.globalAlpha = strength * 0.5;
  const spread = Math.round(w * 0.012);
  ctx.drawImage(b.canvas, -spread, -spread, w + spread * 2, h + spread * 2);
  ctx.globalAlpha = 1;
}

/**
 * Real per-channel separation, not a grey ghost: the frame is copied twice, each copy
 * multiplied down to a single channel pair, and the two are added back at opposite offsets.
 * Only ever runs for the fraction of a second after a heavy impact.
 */
function drawAberration(ctx, canvas, w, h, amount) {
  const fw = Math.max(2, Math.round(w / 2));
  const fh = Math.max(2, Math.round(h / 2));
  const s = scratch("f", fw, fh);
  if (!s) return;

  const offset = ABERRATION_MAX_OFFSET * amount;
  const channels = [
    { tint: "rgb(255, 0, 0)", dx: offset },
    { tint: "rgb(0, 255, 255)", dx: -offset },
  ];

  for (const channel of channels) {
    s.ctx.globalCompositeOperation = "source-over";
    s.ctx.globalAlpha = 1;
    s.ctx.imageSmoothingEnabled = true;
    s.ctx.clearRect(0, 0, fw, fh);
    s.ctx.drawImage(canvas, 0, 0, fw, fh);
    s.ctx.globalCompositeOperation = "multiply";
    s.ctx.fillStyle = channel.tint;
    s.ctx.fillRect(0, 0, fw, fh);

    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 0.55 * amount;
    ctx.drawImage(s.canvas, channel.dx, 0, w, h);
  }
  ctx.globalAlpha = 1;
}
