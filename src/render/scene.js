/**
 * Scene renderer. Reads the game state and draws it; it never modifies anything.
 *
 * All positions are interpolated between the previous and current logic step using the
 * loop's alpha, so movement is smooth even though logic runs at a fixed 60 Hz.
 */

import { viewport } from "../core/viewport.js";
import { input, DEAD_ZONE } from "../core/input.js";
import { lerp } from "../core/math.js";
import { COLORS } from "../data/balance.js";
import { arena } from "../game/arena.js";
import { square, ring, strokeRect, withGlow, text } from "./draw.js";

/**
 * @param {import('../game/player.js').Player} player
 * @param {number} alpha interpolation factor between the last two logic steps
 * @param {string} [hint] contextual tutorial line
 */
export function renderScene(player, alpha, hint) {
  const ctx = viewport.ctx;

  // Background and arena frame.
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, viewport.width, viewport.height);
  ctx.fillStyle = COLORS.floor;
  ctx.fillRect(arena.left, arena.top, arena.width, arena.height);
  drawFloorGrid(ctx);
  strokeRect(ctx, arena.left, arena.top, arena.width, arena.height, COLORS.wall, 2);

  drawJoystick(ctx);
  drawPlayer(ctx, player, alpha);

  if (hint) {
    text(ctx, hint, viewport.width / 2, arena.top - 24, 13, COLORS.muted);
  }
}

/** Faint grid so motion reads against the background. @param {CanvasRenderingContext2D} ctx */
function drawFloorGrid(ctx) {
  const spacing = 40;
  ctx.save();
  ctx.beginPath();
  ctx.rect(arena.left, arena.top, arena.width, arena.height);
  ctx.clip();
  ctx.strokeStyle = "rgba(77, 226, 255, 0.05)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = arena.left; x <= arena.right; x += spacing) {
    ctx.moveTo(x, arena.top);
    ctx.lineTo(x, arena.bottom);
  }
  for (let y = arena.top; y <= arena.bottom; y += spacing) {
    ctx.moveTo(arena.left, y);
    ctx.lineTo(arena.right, y);
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * The floating joystick, drawn only while a finger is down.
 * @param {CanvasRenderingContext2D} ctx
 */
function drawJoystick(ctx) {
  if (!input.active) return;
  ring(ctx, input.originX, input.originY, input.radius, "rgba(77, 226, 255, 0.18)", 2);
  const knobX = input.originX + input.x * input.radius * input.magnitude;
  const knobY = input.originY + input.y * input.radius * input.magnitude;
  ring(ctx, knobX, knobY, input.radius * 0.28, "rgba(77, 226, 255, 0.4)", 2);
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/player.js').Player} player
 * @param {number} alpha
 */
function drawPlayer(ctx, player, alpha) {
  const x = lerp(player.prevX, player.x, alpha);
  const y = lerp(player.prevY, player.y, alpha);
  const half = player.stats.size;

  // Invulnerability blinks fast enough to read as damage, slow enough to stay visible.
  const blinking = player.invulnerableFor > 0;
  if (blinking && Math.floor(player.invulnerableFor * 20) % 2 === 0) return;

  // Standing still is the shooting state, so it gets a visible charge ring.
  if (player.isStill) {
    ring(ctx, x, y, half + 7, "rgba(77, 226, 255, 0.28)", 1.5);
  }

  withGlow(ctx, COLORS.allyGlow, 16, () => {
    square(ctx, x, y, half, COLORS.ally);
  });
  square(ctx, x, y, half * 0.45, "#ffffff");
}
