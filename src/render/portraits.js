/**
 * Character portraits: one procedural bust per named face in the game's own cast, drawn from
 * the same primitives as everything else rather than an external image — so the announcer
 * card (see scene.js's drawCharacterAnnouncement) and the Codex's own Lore tab (see
 * ui/menus.js) can both call the same function and never drift out of sync with each other.
 * Every case is centred at (0, 0) and sized for roughly a 40-unit-tall bust.
 */

import { circle, withGlow } from "./draw.js";
import { COLORS } from "../data/balance.js";

/** @typedef {'rgplayer'|'medical'|'bounty'|'gfplayer'|'bomber'|'cruiser'|'mothership'|'serpent'|
 *   'sentinel'|'swarm'|'mirror'|'clockmaker'|'devourer'} PortraitKind */

/** Which kinds have a real image asset (see public/images/portraits/) rather than only the
 *  procedural bust below, which now only exists as the fallback while an image is still
 *  loading (or for a kind added here before its own art exists). */
const IMAGE_KINDS = new Set([
  "rgplayer",
  "medical",
  "bounty",
  "gfplayer",
  "bomber",
  "cruiser",
  "mothership",
  "serpent",
  "sentinel",
  "swarm",
  "mirror",
  "clockmaker",
  "devourer",
]);
/** @type {Map<string, HTMLImageElement>} */
const imageCache = new Map();
/** One-shot "the image is ready" subscribers per kind — see onPortraitReady() below. */
/** @type {Map<string, Set<() => void>>} */
const loadCallbacks = new Map();

/** @param {string} kind @returns {HTMLImageElement} */
function getPortraitImage(kind) {
  let img = imageCache.get(kind);
  if (!img) {
    img = new Image();
    img.onload = () => {
      const callbacks = loadCallbacks.get(kind);
      if (!callbacks) return;
      loadCallbacks.delete(kind);
      for (const cb of callbacks) cb();
    };
    img.src = `images/portraits/${kind}.png`;
    imageCache.set(kind, img);
  }
  return img;
}

/** Warms up every real portrait image ahead of when it's actually needed — called once at
 *  boot, same idea as the audio side's own preloadTrack()/preloadVoice(). */
export function preloadPortraits() {
  for (const kind of IMAGE_KINDS) getPortraitImage(kind);
}

/**
 * The announcer card's own portrait style: a plain square crop with a bright frame around it,
 * rather than drawPortrait()'s round bust icon — bigger, and meant to stand taller than the
 * card's own text box so it reads as a framed photo the dialogue panel sits behind, not an
 * icon inset into it. Falls back to the procedural bust (scaled to fill the same square) for
 * any kind without a real image yet.
 * @param {CanvasRenderingContext2D} ctx @param {PortraitKind|string} kind @param {number} size
 */
export function drawPortraitSquare(ctx, kind, size) {
  const half = size / 2;
  if (IMAGE_KINDS.has(kind)) {
    const img = getPortraitImage(kind);
    if (img.complete && img.naturalWidth > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(-half, -half, size, size);
      ctx.clip();
      ctx.drawImage(img, -half, -half, size, size);
      ctx.restore();
      ctx.strokeStyle = "#5dffbe";
      ctx.lineWidth = 2;
      ctx.strokeRect(-half, -half, size, size);
      return;
    }
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(-half, -half, size, size);
  ctx.clip();
  // The procedural bust is drawn at its own native ~48-unit scale, centred the same way —
  // scaling the whole square up to match keeps it filling the frame instead of floating
  // small in the middle of it.
  ctx.scale(size / 48, size / 48);
  drawPortrait(ctx, kind);
  ctx.restore();
  ctx.strokeStyle = "#5dffbe";
  ctx.lineWidth = 2;
  ctx.strokeRect(-half, -half, size, size);
}

/**
 * For the DOM screens (the Codex's Lore tab, the comms test balls) that draw a portrait once
 * into a static `<canvas>` rather than every frame like the in-run announcer card does:
 * drawPortrait() falls back to the procedural bust on the very first call if the image asset
 * hasn't finished loading yet, and nothing would ever repaint it once it has — this is the
 * callback that lets those one-shot canvases redraw themselves the instant it's actually
 * ready. A no-op call for anything without a real image asset (see IMAGE_KINDS above).
 * @param {string} kind @param {() => void} onReady
 */
export function onPortraitReady(kind, onReady) {
  if (!IMAGE_KINDS.has(kind)) return;
  const img = getPortraitImage(kind);
  if (img.complete && img.naturalWidth > 0) return;
  if (!loadCallbacks.has(kind)) loadCallbacks.set(kind, new Set());
  /** @type {Set<() => void>} */ (loadCallbacks.get(kind)).add(onReady);
}

/**
 * @param {CanvasRenderingContext2D} ctx @param {PortraitKind|string} kind
 */
export function drawPortrait(ctx, kind) {
  if (IMAGE_KINDS.has(kind)) {
    const img = getPortraitImage(kind);
    // `complete` is true the instant the request fails too, not just on a real decode — the
    // `naturalWidth` check is what actually tells a loaded image apart from a broken one, so a
    // bad path falls back to the procedural bust below instead of drawing a blank square.
    if (img.complete && img.naturalWidth > 0) {
      const radius = 24;
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 3, radius, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(img, -radius, 3 - radius, radius * 2, radius * 2);
      ctx.restore();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(0, 3, radius, 0, Math.PI * 2);
      ctx.stroke();
      return;
    }
    // Still loading (or genuinely missing) this frame — falls through to the same procedural
    // bust every other kind uses, so there's never a blank hole in the card while it resolves.
  }
  switch (kind) {
    case "rgplayer":
      drawPilotBust(ctx, COLORS.player, "#fff6d9", { fin: true });
      return;
    case "medical":
      drawPilotBust(ctx, "#1a8a4c", "#bdffd8", { cross: true });
      return;
    case "bounty":
      drawPilotBust(ctx, "#2a2f3a", "#ffcf1a", { visorOnly: true, jagged: true });
      return;
    case "gfplayer":
      drawPilotBust(ctx, "#8a4a6e", "#ff6edc", { ponytail: true });
      return;
    case "bomber":
      drawPilotBust(ctx, "#245a66", COLORS.ally, { fin: true, stripe: "#ff8a4d" });
      return;
    case "cruiser":
      drawPilotBust(ctx, "#1f3a52", COLORS.ally, { broad: true, badge: true });
      return;
    case "mothership":
      drawMothershipBust(ctx);
      return;
    case "serpent":
      drawSerpentBust(ctx);
      return;
    default:
      circle(ctx, 0, 0, 17, "#3a4759");
  }
}

/**
 * The shared pilot silhouette every named ally/rival is built from: a helmeted head under a
 * hull-coloured dome, a glowing visor band in the character's own accent, and a couple of
 * optional flourishes (a fin, a ponytail, a badge) so six pilots sharing one base shape still
 * read as six different people.
 * @param {CanvasRenderingContext2D} ctx @param {string} hull @param {string} visor
 * @param {{fin?:boolean, cross?:boolean, ponytail?:boolean, broad?:boolean, badge?:boolean,
 *   jagged?:boolean, visorOnly?:boolean, stripe?:string}} [opts]
 */
function drawPilotBust(ctx, hull, visor, opts = {}) {
  const shoulderW = opts.broad ? 34 : 26;

  // Shoulders/collar first, so the helmet draws over the top of them.
  ctx.beginPath();
  ctx.moveTo(-shoulderW, 24);
  ctx.lineTo(-14, 10);
  ctx.lineTo(14, 10);
  ctx.lineTo(shoulderW, 24);
  ctx.lineTo(shoulderW - 6, 27);
  ctx.lineTo(-(shoulderW - 6), 27);
  ctx.closePath();
  ctx.fillStyle = hull;
  ctx.fill();
  if (opts.stripe) {
    ctx.strokeStyle = opts.stripe;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-shoulderW + 4, 22);
    ctx.lineTo(shoulderW - 4, 22);
    ctx.stroke();
  }

  // A ponytail sits behind the helmet, so it has to land before the head shape below.
  if (opts.ponytail) {
    ctx.beginPath();
    ctx.moveTo(10, -8);
    ctx.quadraticCurveTo(26, -2, 20, 16);
    ctx.quadraticCurveTo(17, 22, 12, 18);
    ctx.quadraticCurveTo(18, 4, 6, -6);
    ctx.closePath();
    ctx.fillStyle = "#5a3626";
    ctx.fill();
  }

  // Skin/face, a plain warm tone every human pilot shares — the helmet and visor are what
  // actually distinguish one from another, the same way the ships themselves work.
  if (!opts.visorOnly) circle(ctx, 0, 2, 13, "#e7c9a9");

  // The helmet dome, jagged for a rougher, unfriendly silhouette or smooth for everyone else.
  ctx.beginPath();
  if (opts.jagged) {
    ctx.moveTo(-16, -1);
    ctx.lineTo(-11, -15);
    ctx.lineTo(-4, -10);
    ctx.lineTo(0, -18);
    ctx.lineTo(4, -10);
    ctx.lineTo(11, -15);
    ctx.lineTo(16, -1);
  } else {
    ctx.arc(0, -1, 16, Math.PI * 0.97, Math.PI * 2.03);
  }
  ctx.closePath();
  ctx.fillStyle = hull;
  ctx.fill();
  ctx.strokeStyle = visor;
  ctx.lineWidth = 1.4;
  ctx.globalAlpha = 0.6;
  ctx.stroke();
  ctx.globalAlpha = 1;

  // The visor band — every character's one unmistakable accent colour, lit so it reads first.
  withGlow(ctx, visor, 8, () => {
    ctx.fillStyle = visor;
    ctx.beginPath();
    ctx.roundRect(-12, -6, 24, 7, 3.5);
    ctx.fill();
  });

  if (opts.fin) {
    ctx.fillStyle = hull;
    ctx.beginPath();
    ctx.moveTo(14, -8);
    ctx.lineTo(24, -14);
    ctx.lineTo(16, -2);
    ctx.closePath();
    ctx.fill();
  }

  if (opts.cross) {
    withGlow(ctx, "rgba(220, 255, 235, 0.9)", 5, () => {
      ctx.fillStyle = "#eafff2";
      ctx.fillRect(-5, 14, 10, 3);
      ctx.fillRect(-1.5, 10.5, 3, 10);
    });
  }

  if (opts.badge) {
    circle(ctx, 0, 18, 3, visor);
  }
}

/**
 * The General's mothership — the same broad saucer silhouette its own in-game hull uses,
 * scaled to a portrait, with a single commanding red eye standing in for a face.
 * @param {CanvasRenderingContext2D} ctx
 */
function drawMothershipBust(ctx) {
  ctx.beginPath();
  ctx.ellipse(0, 4, 26, 11, 0, 0, Math.PI * 2);
  ctx.fillStyle = "#3a4250";
  ctx.fill();
  ctx.strokeStyle = "#8a94a8";
  ctx.lineWidth = 1.4;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, -6, 13, Math.PI, 0);
  ctx.closePath();
  ctx.fillStyle = "#2b303c";
  ctx.fill();
  ctx.stroke();

  withGlow(ctx, COLORS.hostile, 12, () => {
    circle(ctx, 0, -4, 6, COLORS.hostile);
  });
  circle(ctx, 0, -4, 2.4, "#fff0e8");

  ctx.fillStyle = "rgba(255, 255, 255, 0.7)";
  for (const fx of [-18, -8, 8, 18]) {
    ctx.beginPath();
    ctx.arc(fx, 5, 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
}

/**
 * The Great Serpent — the same purple robotic-segment palette the in-game "snake" enemy uses
 * (see data/enemies.js), just a head-and-collar bust rather than the full trailing body.
 * @param {CanvasRenderingContext2D} ctx
 */
function drawSerpentBust(ctx) {
  const plate = "#4a4258";
  const glow = "#8a5cff";

  // Two collar segments behind the head, so it still reads as "the body continues" even in
  // a bust crop.
  for (const [cx, cy, r] of [
    [16, 20, 11],
    [-16, 20, 9],
  ]) {
    circle(ctx, cx, cy, r, plate);
    withGlow(ctx, glow, 6, () => circle(ctx, cx, cy, r * 0.32, glow));
  }

  // The head: an angular wedge rather than a round segment, so it's unmistakably the business
  // end of the thing.
  ctx.beginPath();
  ctx.moveTo(0, -18);
  ctx.lineTo(14, -6);
  ctx.lineTo(11, 12);
  ctx.lineTo(-11, 12);
  ctx.lineTo(-14, -6);
  ctx.closePath();
  ctx.fillStyle = plate;
  ctx.fill();
  ctx.strokeStyle = "#2c2636";
  ctx.lineWidth = 1.6;
  ctx.stroke();

  withGlow(ctx, "#ffcf5a", 8, () => {
    circle(ctx, -5, -6, 2.6, "#ffcf5a");
    circle(ctx, 5, -6, 2.6, "#ffcf5a");
  });

  // Fangs, the one detail that reads as "predator" rather than "machine" at a glance.
  ctx.fillStyle = "#e8e2f0";
  ctx.beginPath();
  ctx.moveTo(-6, 9);
  ctx.lineTo(-3.5, 9);
  ctx.lineTo(-4.7, 15);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(6, 9);
  ctx.lineTo(3.5, 9);
  ctx.lineTo(4.7, 15);
  ctx.closePath();
  ctx.fill();
}
