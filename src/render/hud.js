/**
 * Combat HUD, drawn in the canvas. Only what the player needs mid-fight: health, run timer
 * and kills. The screen belongs to the game.
 */

import { viewport } from "../core/viewport.js";
import { clamp } from "../core/math.js";
import { COLORS } from "../data/balance.js";
import { text } from "./draw.js";

/** Room names as the player sees them. A plain combat room gets no label at all. */
const ROOM_LABELS = {
  elite: "ELITE",
  boss: "JEFE",
  treasure: "TESORO",
  shop: "TIENDA",
  altar: "ALTAR",
  rest: "DESCANSO",
};

/**
 * How many orbs each boss demands. Mirrors `orbsRequired` in game/bosses.js — kept as a
 * plain map here rather than importing the boss table, so the HUD stays free of any
 * dependency on the simulation's own modules.
 */
const BOSS_ORB_TARGETS = {
  sentinel: 3,
  swarm: 3,
  mirror: 3,
  clockmaker: 3,
  devourer: 5,
};

const ROOM_LABEL_COLORS = {
  elite: "#ff9a5c",
  boss: "#ff4d6d",
  treasure: "#c77dff",
  shop: "#ffc83d",
  altar: "#ff4d6d",
  rest: "#5dffa0",
};

/**
 * The pause button's geometry. A single source of truth shared by the drawing code and the
 * tap hit-test in main.js, so the tappable area can never drift out from under the icon.
 *
 * The drawn icon is deliberately small — the HUD is already crowded — but the tap target it
 * reports is much larger than what is drawn, which is what actually matters for a thumb.
 */
const PAUSE_BUTTON = { size: 24, hitRadius: 30 };

/** @returns {{x:number, y:number}} the pause button's centre, in logical units */
export function pauseButtonCenter() {
  const safe = viewport.safe;
  return { x: viewport.width - 16 - safe.right - PAUSE_BUTTON.size, y: 16 + safe.top + 6 };
}

/**
 * Whether a point (already in logical coordinates) lands on the pause button.
 * @param {number} x @param {number} y
 */
export function isPauseButtonHit(x, y) {
  const center = pauseButtonCenter();
  const dx = x - center.x;
  const dy = y - center.y;
  return dx * dx + dy * dy <= PAUSE_BUTTON.hitRadius * PAUSE_BUTTON.hitRadius;
}

/** @param {CanvasRenderingContext2D} ctx */
function drawPauseButton(ctx) {
  const { x, y } = pauseButtonCenter();
  const half = PAUSE_BUTTON.size / 2;

  // Plain rect rather than ctx.roundRect(): the rest of the game avoids relying on that
  // newer Canvas API in favour of primitives every WebView has always supported, and at
  // this size a square reads identically to a rounded one anyway.
  ctx.fillStyle = "rgba(255, 255, 255, 0.1)";
  ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
  ctx.lineWidth = 1;
  ctx.fillRect(x - half, y - half, PAUSE_BUTTON.size, PAUSE_BUTTON.size);
  ctx.strokeRect(x - half, y - half, PAUSE_BUTTON.size, PAUSE_BUTTON.size);

  // Two bars: the universal pause glyph, small enough to sit in a crowded corner.
  ctx.fillStyle = COLORS.text;
  const barW = 2.2;
  const barH = 8;
  ctx.fillRect(x - 3.2, y - barH / 2, barW, barH);
  ctx.fillRect(x + 1, y - barH / 2, barW, barH);
}

/**
 * @param {import('../game/run.js').Run} run
 * @param {boolean} [showPause] false once the run has already ended, so a dead run's frozen
 *   frame does not offer a pause that would no longer do anything.
 */
export function renderHud(run, showPause = true) {
  const ctx = viewport.ctx;
  const safe = viewport.safe;
  const top = 16 + safe.top;
  const left = 16 + safe.left;
  const right = viewport.width - 16 - safe.right;

  // Top row: position and planet on the left, gold and the pause button on the right — both
  // the position and the pause button bigger than anything else up here, since this is the
  // one line the player should be able to read at a glance mid-fight.
  if (showPause) drawPauseButton(ctx);
  const position = run.tutorial ? "TUTORIAL" : `${run.floorIndex}-${run.roomIndex + 1}`;
  text(ctx, position, left, top + 6, 22, COLORS.text, "left");
  if (run.room && !run.tutorial) {
    // The floor's own name stands in for an actual planet name for now — a fixed roster of
    // original planet names per floor is a planned follow-up, not yet written.
    text(ctx, `Planeta ${run.room.floor.name}`, left + 62, top + 6, 13, COLORS.muted, "left");
  }
  const goldRight = right - PAUSE_BUTTON.size - 20;
  text(ctx, `${run.gold}`, goldRight, top + 6, 14, "#ffc83d", "right");

  // Health bar: the full width of the screen, always — the single most important line in the
  // HUD gets the space to match, rather than sharing a corner with everything else.
  const barTop = top + 30;
  const barHeight = 20;
  const ratio = clamp(run.player.health / run.player.stats.maxHealth, 0, 1);

  ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
  ctx.fillRect(left, barTop, right - left, barHeight);
  ctx.fillStyle = ratio > 0.3 ? COLORS.ally : COLORS.hostile;
  ctx.fillRect(left, barTop, (right - left) * ratio, barHeight);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.18)";
  ctx.lineWidth = 1;
  ctx.strokeRect(left, barTop, right - left, barHeight);

  text(
    ctx,
    `${Math.ceil(run.player.health)}`,
    left + (right - left) / 2,
    barTop + barHeight / 2,
    15,
    "#000000",
    "center",
  );

  // What kind of room this is — only when it's actually worth calling out (a plain combat
  // room says nothing). Sits in the HUD strip below the bar, never inside the arena itself:
  // the in-arena versions of this and the wave-pattern name were what the player asked to
  // have removed, not the indicator altogether.
  if (run.room && !run.tutorial) {
    const label = run.room.rescue
      ? "RESCATA AL CRUCERO"
      : run.room.special
        ? "COMBATE ESPECIAL"
        : run.room.type === "boss" && run.room.boss
          ? `JEFE - ${run.room.boss.name}`
          : ROOM_LABELS[run.room.type];
    if (label) {
      const color = run.room.rescue
        ? COLORS.ally
        : run.room.special
          ? "#ff9a5c"
          : ROOM_LABEL_COLORS[run.room.type] ?? COLORS.muted;
      text(ctx, label, left, barTop + barHeight + 16, 12, color, "left");
    }
  }

  // Boss orb progress. A boss cannot be killed by shooting at all any more — only by
  // collecting every orb it sheds — so how many are still outstanding is the single most
  // important number on the screen during a boss fight, and it gets drawn as filled and
  // hollow pips rather than a figure to read.
  const boss = run.room?.boss;
  if (boss && !boss.dead) {
    const required = BOSS_ORB_TARGETS[boss.id] ?? 3;
    const y = barTop + barHeight + 16;
    const radius = 5;
    const gap = 15;
    for (let i = 0; i < required; i++) {
      const cx = right - (required - 1 - i) * gap - radius;
      const held = i < run.bossOrbs;
      ctx.beginPath();
      ctx.arc(cx, y, radius, 0, Math.PI * 2);
      if (held) {
        ctx.fillStyle = "#5dffa0";
        ctx.fill();
      } else {
        ctx.strokeStyle = "rgba(93, 255, 160, 0.45)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
  }
}
