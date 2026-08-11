/**
 * Scene renderer. Reads the game state and draws it; it never modifies anything.
 *
 * All positions are interpolated between the previous and current logic step using the
 * loop's alpha, so movement is smooth even though logic runs at a fixed 60 Hz.
 */

import { viewport } from "../core/viewport.js";
import { input } from "../core/input.js";
import { lerp, clamp } from "../core/math.js";
import { COLORS } from "../data/balance.js";
import { arena } from "../game/arena.js";
import { enemies } from "../game/enemies.js";
import { playerShots, enemyShots } from "../game/projectiles.js";
import { square, circle, ring, strokeRect, withGlow, text } from "./draw.js";

/**
 * @param {import('../game/run.js').Run} run
 * @param {number} alpha interpolation factor between the last two logic steps
 * @param {string} [hint] contextual tutorial line
 */
export function renderScene(run, alpha, hint) {
  const ctx = viewport.ctx;

  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, viewport.width, viewport.height);
  ctx.fillStyle = COLORS.floor;
  ctx.fillRect(arena.left, arena.top, arena.width, arena.height);
  drawFloorGrid(ctx);
  strokeRect(ctx, arena.left, arena.top, arena.width, arena.height, COLORS.wall, 2);

  drawJoystick(ctx);
  drawProjectiles(ctx, alpha);
  drawEnemies(ctx, alpha);
  drawPlayer(ctx, run.player, alpha);

  if (hint) {
    text(ctx, hint, viewport.width / 2, arena.top - 22, 13, COLORS.muted);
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

/** The floating joystick, drawn only while a finger is down. */
function drawJoystick(ctx) {
  if (!input.active) return;
  ring(ctx, input.originX, input.originY, input.radius, "rgba(77, 226, 255, 0.16)", 2);
  const knobX = input.originX + input.x * input.radius * input.magnitude;
  const knobY = input.originY + input.y * input.radius * input.magnitude;
  ring(ctx, knobX, knobY, input.radius * 0.28, "rgba(77, 226, 255, 0.36)", 2);
}

/**
 * Projectiles. Enemy bullets are drawn last and always in the same colour, at a floor size,
 * so they stay readable no matter how many effects the player has stacked.
 * @param {CanvasRenderingContext2D} ctx @param {number} alpha
 */
function drawProjectiles(ctx, alpha) {
  const ally = playerShots.items;
  for (let i = 0; i < playerShots.count; i++) {
    const p = ally[i];
    const x = lerp(p.prevX, p.x, alpha);
    const y = lerp(p.prevY, p.y, alpha);
    circle(ctx, x, y, p.radius, p.color);
  }

  const hostile = enemyShots.items;
  for (let i = 0; i < enemyShots.count; i++) {
    const p = hostile[i];
    const x = lerp(p.prevX, p.x, alpha);
    const y = lerp(p.prevY, p.y, alpha);
    // Legibility floor: an enemy bullet is never smaller than this, whatever the source.
    const radius = Math.max(3.5, p.radius);
    circle(ctx, x, y, radius + 1.5, "rgba(255, 207, 77, 0.25)");
    circle(ctx, x, y, radius, COLORS.enemyBullet);
  }
}

/** @param {CanvasRenderingContext2D} ctx @param {number} alpha */
function drawEnemies(ctx, alpha) {
  const items = enemies.items;
  for (let i = 0; i < enemies.count; i++) {
    const e = items[i];
    const x = lerp(e.prevX, e.x, alpha);
    const y = lerp(e.prevY, e.y, alpha);

    // The charger's wind-up is the contract with the player: always visible before the dash.
    if (e.state === "winding") {
      drawChargeTelegraph(ctx, e, x, y);
    }

    const hit = e.flash > 0;
    square(ctx, x, y, e.size, hit ? "#ffffff" : e.color);

    // Health pips only once damaged, so a full room is not covered in bars.
    if (e.health < e.maxHealth) {
      const width = e.size * 2;
      const ratio = clamp(e.health / e.maxHealth, 0, 1);
      ctx.fillStyle = "rgba(0, 0, 0, 0.5)";
      ctx.fillRect(x - e.size, y - e.size - 5, width, 2);
      ctx.fillStyle = COLORS.hostile;
      ctx.fillRect(x - e.size, y - e.size - 5, width * ratio, 2);
    }
  }
}

/** The red line a charger draws before dashing along it. */
function drawChargeTelegraph(ctx, e, x, y) {
  const length = 260;
  ctx.save();
  ctx.strokeStyle = "rgba(255, 77, 109, 0.5)";
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + e.aimX * length, y + e.aimY * length);
  ctx.stroke();
  ctx.restore();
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
  if (player.invulnerableFor > 0 && Math.floor(player.invulnerableFor * 20) % 2 === 0) {
    return;
  }

  withGlow(ctx, COLORS.allyGlow, 16, () => {
    square(ctx, x, y, half, COLORS.ally);
  });
  square(ctx, x, y, half * 0.45, "#ffffff");
}
