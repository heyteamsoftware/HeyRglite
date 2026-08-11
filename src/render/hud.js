/**
 * Combat HUD, drawn in the canvas. Only what the player needs mid-fight: health, run timer
 * and kills. The screen belongs to the game.
 */

import { viewport } from "../core/viewport.js";
import { clamp } from "../core/math.js";
import { COLORS } from "../data/balance.js";
import { text } from "./draw.js";
import { drawBossBar } from "./boss_render.js";

/** @param {import('../game/run.js').Run} run */
export function renderHud(run) {
  const ctx = viewport.ctx;
  const safe = viewport.safe;
  const top = 16 + safe.top;
  const left = 16 + safe.left;
  const right = viewport.width - 16 - safe.right;

  // Health bar.
  const barWidth = (right - left) * 0.55;
  const barHeight = 12;
  const ratio = clamp(run.player.health / run.player.stats.maxHealth, 0, 1);

  ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
  ctx.fillRect(left, top, barWidth, barHeight);
  ctx.fillStyle = ratio > 0.3 ? COLORS.ally : COLORS.hostile;
  ctx.fillRect(left, top, barWidth * ratio, barHeight);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.18)";
  ctx.lineWidth = 1;
  ctx.strokeRect(left, top, barWidth, barHeight);

  text(
    ctx,
    `${Math.ceil(run.player.health)}`,
    left + 6,
    top + barHeight / 2,
    10,
    COLORS.text,
    "left",
  );

  // A boss owns the top of the screen while it lives.
  if (run.room?.boss) drawBossBar(ctx, run.room.boss);

  // Where the player is, in the fewest characters that still say it.
  const position = `${run.floorIndex}-${run.roomIndex + 1}`;
  text(ctx, position, right, top + barHeight / 2, 13, COLORS.text, "right");

  // Gold, in the same amber the coins use, so the connection is obvious without a label.
  text(ctx, `${run.gold}`, right, top + barHeight + 14, 12, "#ffc83d", "right");

  const minutes = Math.floor(run.time / 60);
  const seconds = Math.floor(run.time % 60);
  const clock = `${minutes}:${String(seconds).padStart(2, "0")}`;
  text(ctx, `${clock}   ${run.kills}`, right, top + barHeight + 30, 11, COLORS.muted, "right");

  // Room name only while it matters: the first seconds after walking in.
  if (run.room && run.time > 0) {
    const label =
      run.room.type === "elite"
        ? "ÉLITE"
        : run.room.type === "boss"
          ? "JEFE"
          : run.room.floor.name;
    text(ctx, label, left, top + barHeight + 14, 11, COLORS.muted, "left");
  }
}
