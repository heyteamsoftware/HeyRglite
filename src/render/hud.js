/**
 * Combat HUD, drawn in the canvas. Only what the player needs mid-fight: health, run timer
 * and kills. The screen belongs to the game.
 */

import { viewport } from "../core/viewport.js";
import { clamp } from "../core/math.js";
import { COLORS } from "../data/balance.js";
import { text } from "./draw.js";
import { drawBossBar } from "./boss_render.js";

/** Room names as the player sees them. Combat rooms show the floor's name instead. */
const ROOM_LABELS = {
  elite: "ÉLITE",
  boss: "JEFE",
  treasure: "TESORO",
  shop: "TIENDA",
  altar: "ALTAR",
  rest: "DESCANSO",
};

const ROOM_LABEL_COLORS = {
  elite: "#ff9a5c",
  boss: "#ff4d6d",
  treasure: "#c77dff",
  shop: "#ffc83d",
  altar: "#ff4d6d",
  rest: "#5dffa0",
};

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

  // What kind of room this is. A shop and a treasure room look nothing alike once the
  // pedestals are drawn, but naming it removes any doubt about what the thing in the middle
  // is going to do.
  if (run.room) {
    const label = ROOM_LABELS[run.room.type] ?? run.room.floor.name;
    const color = ROOM_LABEL_COLORS[run.room.type] ?? COLORS.muted;
    text(ctx, label, left, top + barHeight + 14, 11, color, "left");

    // The rhythm pattern currently arriving, while it is still arriving. Naming it teaches
    // the player to recognise the phrase by ear on the next room.
    if (run.room.state === "fighting" && run.room.patternName) {
      text(ctx, run.room.patternName, left, top + barHeight + 30, 10, COLORS.muted, "left");
    }
  }
}
