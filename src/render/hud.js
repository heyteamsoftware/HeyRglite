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
  waves: "OLEADAS",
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
  waves: "#5dffbe",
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
 * Draws the health bar: a red-to-green gradient fill (never a flat colour, so "how hurt am I"
 * reads at a glance from the fill's own hue, not just its length), a smoothly animated fill
 * level that eases toward the real value rather than snapping, and a brief flash — red on
 * damage, green on heal — the instant the real value actually moves.
 * @param {CanvasRenderingContext2D} ctx @param {import('../game/run.js').Run} run
 * @param {number} left @param {number} right @param {number} barTop @param {number} barHeight
 * @param {number} ratio the real, current health ratio
 * @returns {number} the animated ratio actually drawn, in case a caller wants it
 */
function drawHealthBar(ctx, run, left, right, barTop, barHeight, ratio) {
  const now = performance.now();
  const dt = Math.min(0.1, (now - (healthState.lastTime || now)) / 1000);
  healthState.lastTime = now;

  if (healthState.lastActual === null) healthState.lastActual = ratio;
  if (ratio < healthState.lastActual - 0.0001) healthState.flash = { color: "damage", t: 0.35 };
  else if (ratio > healthState.lastActual + 0.0001) healthState.flash = { color: "heal", t: 0.35 };
  healthState.lastActual = ratio;

  // Eases toward the real value instead of jumping there — a big hit visibly drains, a big
  // heal visibly refills, rather than the bar teleporting to its new length.
  healthState.display += (ratio - healthState.display) * Math.min(1, dt * 6);
  if (Math.abs(healthState.display - ratio) < 0.002) healthState.display = ratio;

  if (healthState.flash) {
    healthState.flash.t -= dt;
    if (healthState.flash.t <= 0) healthState.flash = null;
  }

  const width = right - left;
  ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
  ctx.fillRect(left, barTop, width, barHeight);

  const filled = width * healthState.display;
  if (filled > 0) {
    // Fixed red-at-left, green-at-right gradient across the bar's own full width — the fill's
    // own hue at its current length is what "how hurt am I" reads off, not a colour that would
    // otherwise recompute every frame off the current ratio alone.
    const gradient = ctx.createLinearGradient(left, 0, right, 0);
    gradient.addColorStop(0, "#ff4d4d");
    gradient.addColorStop(1, "#5dffa0");
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, barTop, filled, barHeight);
    ctx.clip();
    ctx.fillStyle = gradient;
    ctx.fillRect(left, barTop, width, barHeight);
    ctx.restore();
  }

  if (healthState.flash) {
    const alpha = Math.max(0, healthState.flash.t / 0.35) * 0.55;
    ctx.fillStyle =
      healthState.flash.color === "damage"
        ? `rgba(255, 60, 60, ${alpha.toFixed(2)})`
        : `rgba(93, 255, 160, ${alpha.toFixed(2)})`;
    ctx.fillRect(left, barTop, width, barHeight);
  }

  ctx.strokeStyle = "rgba(255, 255, 255, 0.18)";
  ctx.lineWidth = 1;
  ctx.strokeRect(left, barTop, width, barHeight);

  return healthState.display;
}

/** Module-level so the health bar's animation survives across frames without the caller
 *  having to thread any state through — reset per run isn't needed, since a fresh run's
 *  first frame just eases in from whatever the last run ended on, unnoticeably fast. */
const healthState = { display: 1, lastActual: /** @type {number|null} */ (null), flash: /** @type {{color:string,t:number}|null} */ (null), lastTime: 0 };

/**
 * Same treatment as the health bar, one size down: a thin strip just underneath it, blue
 * rather than red-to-green since a shield isn't measured in "how hurt", animated fill and a
 * flash on damage or recharge.
 * @param {CanvasRenderingContext2D} ctx @param {import('../game/run.js').Run} run
 * @param {number} left @param {number} right @param {number} barTop
 * @returns {number} the bar's own bottom y, so the caller can lay out what comes next
 */
function drawShieldBar(ctx, run, left, right, barTop) {
  const barHeight = 8;
  const hasShield = run.player.stats.shieldMax > 0;
  const ratio = hasShield ? clamp(run.player.shield / run.player.stats.shieldMax, 0, 1) : 0;
  const now = performance.now();
  const dt = Math.min(0.1, (now - (shieldState.lastTime || now)) / 1000);
  shieldState.lastTime = now;

  if (shieldState.lastActual === null) shieldState.lastActual = ratio;
  if (ratio < shieldState.lastActual - 0.0001) shieldState.flash = { color: "damage", t: 0.35 };
  else if (ratio > shieldState.lastActual + 0.0001) shieldState.flash = { color: "heal", t: 0.35 };
  shieldState.lastActual = ratio;

  shieldState.display += (ratio - shieldState.display) * Math.min(1, dt * 6);
  if (Math.abs(shieldState.display - ratio) < 0.002) shieldState.display = ratio;

  if (shieldState.flash) {
    shieldState.flash.t -= dt;
    if (shieldState.flash.t <= 0) shieldState.flash = null;
  }

  const width = right - left;
  ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
  ctx.fillRect(left, barTop, width, barHeight);
  if (hasShield) {
    ctx.fillStyle = "#5cc9ff";
    ctx.fillRect(left, barTop, width * shieldState.display, barHeight);
  } else {
    // No shield on the current build at all — the strip stays in place empty, with its own
    // label, rather than the whole layout shifting the instant one is picked up.
    text(ctx, "SIN ESCUDOS", left + width / 2, barTop + barHeight / 2, 9, COLORS.muted, "center");
  }

  if (hasShield && shieldState.flash) {
    const alpha = Math.max(0, shieldState.flash.t / 0.35) * 0.55;
    ctx.fillStyle =
      shieldState.flash.color === "damage"
        ? "rgba(255, 60, 60, " + alpha.toFixed(2) + ")"
        : "rgba(140, 220, 255, " + alpha.toFixed(2) + ")";
    ctx.fillRect(left, barTop, width, barHeight);
  }

  ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
  ctx.lineWidth = 1;
  ctx.strokeRect(left, barTop, width, barHeight);

  return barTop + barHeight;
}

const shieldState = { display: 1, lastActual: /** @type {number|null} */ (null), flash: /** @type {{color:string,t:number}|null} */ (null), lastTime: 0 };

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

  // Top row: position on the left, gold and the pause button on the right, and what kind of
  // room this is dead centre — the one line the player should be able to read at a glance
  // mid-fight, with the room-type callout given the most prominent spot on it rather than
  // being tucked away under the bars.
  if (showPause) drawPauseButton(ctx);
  const position = run.tutorial
    ? "TUTORIAL"
    : run.wavesMode
      ? `OLEADA ${run.room?.waveIndex ?? 0}`
      : `${run.floorIndex}-${run.roomIndex + 1}`;
  text(ctx, position, left, top + 6, 22, COLORS.text, "left");
  const goldRight = right - PAUSE_BUTTON.size - 20;
  text(ctx, `${run.gold}`, goldRight, top + 6, 14, "#ffc83d", "right");

  if (run.room && !run.tutorial) {
    const label = run.room.rescue
      ? "RESCATA AL CRUCERO"
      : run.room.special
        ? "COMBATE ESPECIAL"
        : run.room.boss
          ? `JEFE - ${run.room.boss.name}`
          : ROOM_LABELS[run.room.type];
    if (label) {
      const color = run.room.rescue
        ? COLORS.ally
        : run.room.special
          ? "#ff9a5c"
          : run.room.boss
            ? "#ff4d6d"
            : ROOM_LABEL_COLORS[run.room.type] ?? COLORS.muted;
      text(ctx, label, left + (right - left) / 2, top + 6, 13, color, "center");
    }
  }

  // Health bar: the full width of the screen, always — the single most important line in the
  // HUD gets the space to match, rather than sharing a corner with everything else.
  const barTop = top + 30;
  const barHeight = 20;
  const ratio = clamp(run.player.health / run.player.stats.maxHealth, 0, 1);
  drawHealthBar(ctx, run, left, right, barTop, barHeight, ratio);

  text(
    ctx,
    `${Math.ceil(run.player.health)}`,
    left + (right - left) / 2,
    barTop + barHeight / 2,
    15,
    "#000000",
    "center",
  );

  // Shield bar: a thin strip just under the health bar, drawn every run regardless of whether
  // the current build actually has a shield — a build with none just reads "SIN ESCUDOS" on
  // it, so the space stays consistent rather than the layout shifting the instant one is
  // picked up.
  drawShieldBar(ctx, run, left, right, barTop + barHeight + 8);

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
