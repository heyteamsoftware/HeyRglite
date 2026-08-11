/**
 * The player's silhouette: a base square plus one composable layer per mutation.
 *
 * Two rules keep this readable no matter how many layers stack up:
 *  - Layers draw outward from the body, never over its centre, so the square stays legible
 *    as the same character with six mutations active.
 *  - Layers are decorative. The hitbox is always the base square, so the shape can never lie
 *    about where the player can be hit.
 */

import { TAU } from "../core/math.js";
import { COLORS } from "../data/balance.js";
import { square, circle, ring, polygon, withGlow } from "./draw.js";

/**
 * Draw order for mutation layers. Fixed rather than acquisition-ordered, so the same build
 * always looks the same and back layers never cover front ones.
 */
const LAYER_ORDER = [
  "shadow",
  "wings",
  "tendrils",
  "spikes",
  "shell",
  "double",
  "crystal",
  "flame",
  "orbit",
  "cannons",
  "core",
  "eye",
  "corona",
];

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/player.js').Player} player
 * @param {number} x @param {number} y
 * @param {number} time  run time, used for animation phase
 */
export function drawPlayerBody(ctx, player, x, y, time) {
  const half = player.stats.size;
  const mutations = new Set(player.mutations);

  // Behind-the-body layers first.
  for (const layer of LAYER_ORDER) {
    if (!mutations.has(layer)) continue;
    const draw = BACK_LAYERS[layer];
    if (draw) draw(ctx, x, y, half, time, player);
  }

  // The body itself. Always a square, always the same colour: it is the anchor that makes
  // every other layer read as an addition rather than a different character.
  withGlow(ctx, COLORS.allyGlow, 16, () => {
    square(ctx, x, y, half, COLORS.ally);
  });
  square(ctx, x, y, half * 0.45, "#ffffff");

  for (const layer of LAYER_ORDER) {
    if (!mutations.has(layer)) continue;
    const draw = FRONT_LAYERS[layer];
    if (draw) draw(ctx, x, y, half, time, player);
  }
}

/** Layers drawn behind the body. @type {Record<string, Function>} */
const BACK_LAYERS = {
  shadow(ctx, x, y, half, time) {
    // A trailing smear that lags the body, suggesting speed without a particle system.
    ctx.save();
    ctx.globalAlpha = 0.35;
    square(ctx, x - 4, y + 4, half * 1.1, "#12071c");
    ctx.globalAlpha = 0.2;
    square(ctx, x - 8, y + 8, half * 1.2, "#12071c");
    ctx.restore();
  },

  wings(ctx, x, y, half, time) {
    const flap = Math.sin(time * 9) * 0.32;
    ctx.fillStyle = "#9de8ff";
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(side * (0.5 + flap));
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(side * half * 2.6, -half * 0.55);
      ctx.lineTo(side * half * 1.5, half * 0.75);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  },

  tendrils(ctx, x, y, half, time) {
    ctx.strokeStyle = "#7bd67a";
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    for (let i = 0; i < 5; i++) {
      const base = (i / 5) * TAU + time * 0.5;
      const wave = Math.sin(time * 4 + i) * 0.45;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(base) * half, y + Math.sin(base) * half);
      ctx.quadraticCurveTo(
        x + Math.cos(base + wave) * half * 2,
        y + Math.sin(base + wave) * half * 2,
        x + Math.cos(base + wave * 2) * half * 2.7,
        y + Math.sin(base + wave * 2) * half * 2.7,
      );
      ctx.stroke();
    }
  },

  orbit(ctx, x, y, half, time) {
    // A faint track, so orbiting summons read as belonging to the body.
    ring(ctx, x, y, half * 3.2, "rgba(157, 232, 255, 0.22)", 1);
  },

  double(ctx, x, y, half, time) {
    ctx.save();
    ctx.globalAlpha = 0.4;
    square(ctx, x + half * 1.6, y + half * 0.8, half * 0.8, COLORS.ally);
    ctx.restore();
  },
};

/** Layers drawn over the body. @type {Record<string, Function>} */
const FRONT_LAYERS = {
  spikes(ctx, x, y, half, time) {
    ctx.fillStyle = "#dfe8f5";
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * TAU + time * 0.35;
      ctx.save();
      ctx.translate(x + Math.cos(angle) * half, y + Math.sin(angle) * half);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(0, -2.4);
      ctx.lineTo(half * 0.95, 0);
      ctx.lineTo(0, 2.4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  },

  shell(ctx, x, y, half) {
    // Plating drawn as a thick bracket, leaving the body's face clear.
    ctx.strokeStyle = "#a8b6c9";
    ctx.lineWidth = 3;
    ctx.strokeRect(x - half * 1.35, y - half * 1.35, half * 2.7, half * 2.7);
  },

  crystal(ctx, x, y, half, time) {
    ctx.save();
    ctx.globalAlpha = 0.75;
    polygon(ctx, x, y, half * 1.75, 6, "rgba(150, 225, 255, 0.35)", time * 0.4);
    ctx.restore();
  },

  flame(ctx, x, y, half, time) {
    // Two counter-phased rings read as a flicker without any per-particle cost.
    const pulse = 1 + Math.sin(time * 12) * 0.12;
    ring(ctx, x, y, half * 1.9 * pulse, "rgba(255, 140, 60, 0.55)", 3);
    ring(ctx, x, y, half * 2.4 * (2 - pulse), "rgba(255, 90, 40, 0.3)", 2);
  },

  cannons(ctx, x, y, half) {
    ctx.fillStyle = "#c9d6e6";
    for (const side of [-1, 1]) {
      ctx.fillRect(x + side * half * 0.85 - 2.5, y - half * 1.5, 5, half * 0.9);
    }
  },

  core(ctx, x, y, half, time) {
    const pulse = 0.6 + Math.abs(Math.sin(time * 5)) * 0.4;
    withGlow(ctx, "rgba(255, 240, 150, 0.9)", 14, () => {
      circle(ctx, x, y, half * 0.4 * pulse + 1.5, "#fff4b0");
    });
  },

  eye(ctx, x, y, half, time, player) {
    // The pupil tracks the direction of travel, which makes the body feel alive.
    const speed = Math.hypot(player.velocityX, player.velocityY) || 1;
    const lookX = (player.velocityX / speed) * half * 0.28;
    const lookY = (player.velocityY / speed) * half * 0.28;
    circle(ctx, x, y - half * 0.05, half * 0.5, "#ffffff");
    circle(ctx, x + lookX, y - half * 0.05 + lookY, half * 0.22, "#0a0f18");
  },

  corona(ctx, x, y, half, time) {
    ctx.strokeStyle = "rgba(255, 214, 120, 0.8)";
    ctx.lineWidth = 2;
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * TAU - time * 1.2;
      const inner = half * 1.6;
      const outer = half * 2.3;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(angle) * inner, y + Math.sin(angle) * inner);
      ctx.lineTo(x + Math.cos(angle) * outer, y + Math.sin(angle) * outer);
      ctx.stroke();
    }
  },
};

/**
 * Draws the player's final silhouette on the death screen, at a chosen scale.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/player.js').Player} player
 * @param {number} x @param {number} y @param {number} scale
 */
export function drawSilhouette(ctx, player, x, y, scale) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.translate(-x, -y);
  drawPlayerBody(ctx, player, x, y, 0);
  ctx.restore();
}
