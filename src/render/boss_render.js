/**
 * Boss rendering, including the telegraphy that makes every boss fair.
 *
 * A hazard is drawn in two clearly different states: a hollow outline while it is only a
 * warning, and a filled shape once it can actually hurt. The player must never have to
 * guess which of the two they are looking at.
 */

import { viewport } from "../core/viewport.js";
import { TAU, clamp } from "../core/math.js";
import { COLORS } from "../data/balance.js";
import { arena } from "../game/arena.js";
import { circle, ring, polygon, text, withGlow } from "./draw.js";

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/bosses.js').Boss} boss
 * @param {number} time
 */
export function drawBoss(ctx, boss, time) {
  if (boss.dead) return;

  drawHazards(ctx, boss, time);

  // Each boss draws its own body; the shared parts follow.
  const custom = BODY[boss.id];
  if (custom) custom(ctx, boss, time);
  else circle(ctx, boss.x, boss.y, boss.radius, boss.flash > 0 ? "#ffffff" : boss.color);

  drawParts(ctx, boss, time);
}

/** Telegraphed zones. Outline while warning, solid once live. */
function drawHazards(ctx, boss, time) {
  for (const hazard of boss.hazards) {
    const warning = hazard.warn > 0;
    ctx.save();

    if (warning) {
      // A fast blink and a hollow outline: unmistakably "not yet".
      ctx.globalAlpha = 0.35 + 0.4 * Math.abs(Math.sin(time * 14));
      ctx.strokeStyle = hazard.color;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([7, 5]);
      traceHazard(ctx, hazard);
      ctx.stroke();
    } else {
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = hazard.color;
      traceHazard(ctx, hazard);
      ctx.fill();
    }
    ctx.restore();
  }
}

function traceHazard(ctx, hazard) {
  ctx.beginPath();
  if (hazard.shape === "circle") {
    ctx.arc(hazard.x, hazard.y, hazard.radius, 0, TAU);
  } else {
    ctx.rect(
      hazard.x - hazard.halfW,
      hazard.y - hazard.halfH,
      hazard.halfW * 2,
      hazard.halfH * 2,
    );
  }
}

/** Destructible weak points, with their own health rings. */
function drawParts(ctx, boss, time) {
  for (const part of boss.parts) {
    if (!part.alive) {
      // A destroyed eye leaves a visible socket, so progress is legible at a glance.
      circle(ctx, boss.x + part.ox, boss.y + part.oy, part.radius * 0.5, "#1a0b12");
      continue;
    }
    const px = boss.x + part.ox;
    const py = boss.y + part.oy;
    const pulse = 0.85 + 0.15 * Math.sin(time * 3 + part.ox);

    withGlow(ctx, "rgba(255, 90, 90, 0.6)", 14, () => {
      circle(ctx, px, py, part.radius * pulse, part.flash > 0 ? "#ffffff" : "#ffe9a8");
    });
    circle(ctx, px, py, part.radius * 0.42, "#7a0f28");
    ring(
      ctx,
      px,
      py,
      part.radius + 4,
      `rgba(255, 200, 120, ${0.25 + 0.5 * (part.health / part.maxHealth)})`,
      2,
    );
  }
}

/** Per-boss bodies. @type {Record<string, Function>} */
const BODY = {
  sentinel(ctx, boss, time) {
    const color = boss.flash > 0 ? "#ffffff" : boss.color;
    polygon(ctx, boss.x, boss.y, boss.radius, 4, color, boss.angle * 0.3);
    // Four corner turrets, which is where its spirals visibly come from.
    for (let i = 0; i < 4; i++) {
      const angle = boss.angle * 0.3 + (i / 4) * TAU + Math.PI / 4;
      circle(
        ctx,
        boss.x + Math.cos(angle) * boss.radius,
        boss.y + Math.sin(angle) * boss.radius,
        7,
        "#ffd0b0",
      );
    }
    circle(ctx, boss.x, boss.y, boss.radius * 0.3, "#2b0d06");

    // The charge line, drawn only while winding up.
    if (boss.state === "winding") {
      ctx.save();
      ctx.strokeStyle = "rgba(255, 77, 109, 0.6)";
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(arena.left, boss.y);
      ctx.lineTo(arena.right, boss.y);
      ctx.stroke();
      ctx.restore();
    }
  },

  swarm(ctx, boss, time) {
    const unitRadius = boss.radius / Math.sqrt(boss.units.length);
    for (const unit of boss.units) {
      withGlow(ctx, "rgba(123, 214, 122, 0.5)", 12, () => {
        circle(ctx, unit.x, unit.y, unitRadius, boss.flash > 0 ? "#ffffff" : boss.color);
      });
      circle(ctx, unit.x, unit.y, unitRadius * 0.4, "#0f2a12");
    }
  },

  mirror(ctx, boss, time) {
    // Decoys and the real body are drawn identically. The only difference is the core pulse,
    // and that is exactly the information the player is meant to hunt for.
    for (const decoy of boss.decoys) {
      drawMirrorForm(ctx, decoy.x, decoy.y, boss, false, time);
    }
    drawMirrorForm(ctx, boss.x, boss.y, boss, boss.telegraph > 0, time);
  },

  clockmaker(ctx, boss, time) {
    // The two hands: the whole fight is reading these.
    for (const [angle, length, width] of [
      [boss.handA, arena.height * 0.55, 4],
      [boss.handB, arena.height * 0.34, 6],
    ]) {
      ctx.save();
      ctx.strokeStyle = "rgba(255, 176, 61, 0.75)";
      ctx.lineWidth = width;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(boss.x, boss.y);
      ctx.lineTo(boss.x + Math.cos(angle) * length, boss.y + Math.sin(angle) * length);
      ctx.stroke();
      ctx.restore();
    }

    // Rotating plates with one opening. The opening must be drawn exactly where the damage
    // check puts it — a telegraph that disagrees with the rule is worse than none.
    const GAP = 0.75;
    ctx.save();
    ctx.strokeStyle = "#c9a05c";
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.arc(boss.x, boss.y, boss.radius + 14, boss.plateAngle + GAP, boss.plateAngle - GAP + TAU);
    ctx.stroke();

    // The opening itself, highlighted so the firing window is unmistakable.
    ctx.strokeStyle = "rgba(255, 240, 190, 0.85)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(boss.x, boss.y, boss.radius + 14, boss.plateAngle - GAP, boss.plateAngle + GAP);
    ctx.stroke();
    ctx.restore();

    polygon(ctx, boss.x, boss.y, boss.radius, 6, boss.flash > 0 ? "#ffffff" : boss.color, boss.plateAngle);
    circle(ctx, boss.x, boss.y, boss.radius * 0.35, "#fff0c0");
  },

  devourer(ctx, boss, time) {
    // A colossal underside spanning the full width, running off both edges of the screen.
    const top = arena.top - 40;
    const bottom = boss.y + arena.height * 0.2;
    const grad = ctx.createLinearGradient(0, top, 0, bottom);
    grad.addColorStop(0, "#4a0f22");
    grad.addColorStop(1, boss.flash > 0 ? "#ffffff" : "#8e1533");

    ctx.save();
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(arena.left - 30, top);
    ctx.lineTo(arena.right + 30, top);
    ctx.lineTo(arena.right + 30, bottom - 26);
    // A ragged maw along the lower edge, so the mass reads as a creature and not a wall.
    const teeth = 9;
    for (let i = teeth; i >= 0; i--) {
      const x = arena.left - 30 + ((arena.width + 60) * i) / teeth;
      const dip = i % 2 === 0 ? 26 : -6;
      ctx.lineTo(x, bottom - 26 + dip + Math.sin(time * 2 + i) * 4);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  },
};

/** One mirror form, real or decoy. */
function drawMirrorForm(ctx, x, y, boss, pulsing, time) {
  polygon(ctx, x, y, boss.radius, 3, boss.flash > 0 ? "#ffffff" : boss.color, Math.PI);
  if (pulsing) {
    // The half-second core pulse that identifies the true one.
    const pulse = 0.6 + 0.4 * Math.sin(time * 22);
    withGlow(ctx, "rgba(255, 255, 255, 0.9)", 18, () => {
      circle(ctx, x, y, boss.radius * 0.34 * pulse, "#ffffff");
    });
  } else {
    circle(ctx, x, y, boss.radius * 0.24, "#2a0d3d");
  }
}

/**
 * The boss health bar, pinned under the safe area at the top of the screen.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/bosses.js').Boss} boss
 */
export function drawBossBar(ctx, boss) {
  if (boss.dead) return;
  const safe = viewport.safe;
  const left = 20 + safe.left;
  const width = viewport.width - 40 - safe.left - safe.right;
  const y = 42 + safe.top;
  const ratio = clamp(boss.health / boss.maxHealth, 0, 1);

  ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
  ctx.fillRect(left, y, width, 9);
  ctx.fillStyle = boss.color;
  ctx.fillRect(left, y, width * ratio, 9);

  // Phase dividers, so the player can see how close the next shift is.
  ctx.strokeStyle = "rgba(0, 0, 0, 0.6)";
  ctx.lineWidth = 2;
  for (let i = 1; i < boss.phaseCount; i++) {
    const x = left + (width * i) / boss.phaseCount;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y + 9);
    ctx.stroke();
  }

  text(ctx, boss.name, viewport.width / 2, y - 9, 11, COLORS.text);
}
