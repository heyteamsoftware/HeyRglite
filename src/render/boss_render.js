/**
 * Boss rendering, including the telegraphy that makes every boss fair.
 *
 * A hazard is drawn in two clearly different states: a hollow outline while it is only a
 * warning, and a filled shape once it can actually hurt. The player must never have to
 * guess which of the two they are looking at.
 */

import { TAU } from "../core/math.js";
import { arena } from "../game/arena.js";
import {
  SHIELD_HALF_ARC,
  SHIELD_GAP,
  SERPENT_SEGMENT_RADIUS,
  shieldBarGeometry,
  serpentTail,
} from "../game/bosses.js";
import { circle, ring, polygon, withGlow, lerpColor } from "./draw.js";
import { smoke } from "./effects.js";

/** Bosses whose shields are straight barriers rather than an orbiting ring. */
const BOSS_SHIELD_BARS = /** @type {Set<string>} */ (new Set());
/** Bosses that carry no generic shield plates, because their own body is the defence. */
const BOSS_NO_SHIELDS = new Set(["devourer"]);

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/bosses.js').Boss} boss
 * @param {number} time
 */
export function drawBoss(ctx, boss, time) {
  if (boss.dead) return;

  drawHazards(ctx, boss, time);

  // No health bar any more — the boss's own body reddens as it takes damage, the same
  // language every other enemy already uses, near-death adding a fast pulse on top. Every
  // custom body function below reads `boss.color`, so the tint is swapped in for the one
  // draw call and restored right after, rather than threading a colour argument through five
  // separate body-drawing functions.
  const originalColor = boss.color;
  if (!(boss.flash > 0)) {
    const hurtRatio = 1 - boss.health / boss.maxHealth;
    let tinted = lerpColor(originalColor, "#ff2d2d", hurtRatio);
    if (hurtRatio > 0.82) {
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.02);
      tinted = lerpColor(tinted, "#ff2d2d", pulse);
    }
    if (hurtRatio > 0.6 && Math.random() < 0.35) {
      smoke(boss.x + (Math.random() - 0.5) * boss.radius, boss.y + (Math.random() - 0.5) * boss.radius, {
        size: boss.radius * 0.25,
        life: 1,
      });
    }
    boss.color = tinted;
  }

  // A switched-off boss is drawn dark and inert: no tint, no pulse, no life. It is scenery
  // now, and the golden orb it dropped is the only thing on screen that matters.
  if (boss.deactivated) boss.color = lerpColor(originalColor, "#05060a", 0.65);

  // Each boss draws its own body; the shared parts follow.
  const custom = BODY[boss.id];
  if (custom) custom(ctx, boss, time);
  else circle(ctx, boss.x, boss.y, boss.radius, boss.flash > 0 ? "#ffffff" : boss.color);

  boss.color = originalColor;

  drawParts(ctx, boss, time);
  drawShields(ctx, boss, time);
}

/**
 * The two shields covering a boss. Each is a thick arc wrapped around one half of the body,
 * and each shatters when the player finishes the phase that pays out its orb — so how much of
 * the fight is left is readable from the boss's silhouette without a single number.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/bosses.js').Boss} boss @param {number} time
 */
function drawShields(ctx, boss, time) {
  if (BOSS_NO_SHIELDS.has(boss.id)) return;
  ctx.save();

  // The devourer's barriers are straight bars strung across the arena in front of its jaw,
  // not a ring — it has no centre to orbit. Geometry comes from the simulation so what is
  // drawn and what stops bullets are the same thing.
  if (BOSS_SHIELD_BARS.has(boss.id)) {
    const bar = shieldBarGeometry(boss);
    for (let i = 0; i < boss.shields.length; i++) {
      if (!boss.shields[i].alive) continue;
      const shimmer = 0.55 + 0.2 * Math.sin(time * 2.2 + i);
      const cx = bar.centres[i];
      ctx.strokeStyle = `rgba(126, 200, 255, ${(shimmer * 0.55).toFixed(3)})`;
      ctx.lineWidth = 11;
      ctx.beginPath();
      ctx.moveTo(cx - bar.halfWidth, bar.y);
      ctx.lineTo(cx + bar.halfWidth, bar.y);
      ctx.stroke();

      ctx.strokeStyle = `rgba(200, 235, 255, ${shimmer.toFixed(3)})`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(cx - bar.halfWidth, bar.y);
      ctx.lineTo(cx + bar.halfWidth, bar.y);
      ctx.stroke();

      // Ribs, as on the ring plates.
      ctx.lineWidth = 1;
      ctx.strokeStyle = `rgba(200, 235, 255, ${(shimmer * 0.6).toFixed(3)})`;
      for (let r = -3; r <= 3; r++) {
        const rx = cx + (r / 3) * bar.halfWidth * 0.9;
        ctx.beginPath();
        ctx.moveTo(rx, bar.y - 5);
        ctx.lineTo(rx, bar.y + 5);
        ctx.stroke();
      }
    }
    ctx.restore();
    return;
  }

  const radius = boss.radius + SHIELD_GAP;
  for (let i = 0; i < boss.shields.length; i++) {
    if (!boss.shields[i].alive) continue;
    // The pair sit opposite each other and rotate together. The angle comes from the boss
    // itself, not from the wall clock: these plates actually stop bullets, so where they are
    // drawn and where they block have to be the same number.
    const spin = boss.shieldSpin + i * Math.PI;
    const shimmer = 0.55 + 0.2 * Math.sin(time * 2.2 + i);

    ctx.strokeStyle = `rgba(126, 200, 255, ${(shimmer * 0.55).toFixed(3)})`;
    ctx.lineWidth = 11;
    ctx.beginPath();
    ctx.arc(boss.x, boss.y, radius, spin - SHIELD_HALF_ARC, spin + SHIELD_HALF_ARC);
    ctx.stroke();

    ctx.strokeStyle = `rgba(200, 235, 255, ${shimmer.toFixed(3)})`;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(boss.x, boss.y, radius, spin - SHIELD_HALF_ARC, spin + SHIELD_HALF_ARC);
    ctx.stroke();

    // Ribs across the plate, so it reads as panelled armour rather than a painted band.
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(200, 235, 255, ${(shimmer * 0.6).toFixed(3)})`;
    for (let r = -2; r <= 2; r++) {
      const a = spin + r * 0.46;
      ctx.beginPath();
      ctx.moveTo(boss.x + Math.cos(a) * (radius - 5), boss.y + Math.sin(a) * (radius - 5));
      ctx.lineTo(boss.x + Math.cos(a) * (radius + 5), boss.y + Math.sin(a) * (radius + 5));
      ctx.stroke();
    }
  }
  ctx.restore();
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
    const left = Math.max(0, Math.min(1, part.health / part.maxHealth));

    // A weak point is the one place on a boss the player's fire actually accomplishes
    // anything, so it is marked as unmistakably as the game can manage: a target reticle
    // that closes in as the spot is worn down, an arc showing exactly how much of it is
    // left, and a hard flare on every hit landed.
    const reticle = part.radius + 10 + left * 12;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.strokeStyle = `rgba(255, 210, 61, ${(0.35 + 0.3 * pulse).toFixed(3)})`;
    ctx.lineWidth = 2;
    for (let i = 0; i < 4; i++) {
      const a = time * 1.3 + (i / 4) * TAU;
      ctx.beginPath();
      ctx.arc(px, py, reticle, a, a + 0.5);
      ctx.stroke();
    }
    // How much of this weak point is left, as a filling arc rather than a number.
    ctx.strokeStyle = "rgba(255, 240, 190, 0.85)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(px, py, part.radius + 6, -Math.PI / 2, -Math.PI / 2 + TAU * left);
    ctx.stroke();
    ctx.restore();

    withGlow(ctx, "rgba(255, 90, 90, 0.6)", 14, () => {
      circle(ctx, px, py, part.radius * pulse, part.flash > 0 ? "#ffffff" : "#ffe9a8");
    });
    circle(ctx, px, py, part.radius * 0.42, "#7a0f28");

    // The hit flare: a bright ring thrown off the moment damage lands, so every shot that
    // connects with the weak spot is visibly acknowledged.
    if (part.flash > 0) {
      const burst = part.flash / 0.06;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ring(ctx, px, py, part.radius + 14 * (1 - burst), `rgba(255, 255, 255, ${burst.toFixed(2)})`, 3);
      ctx.restore();
    }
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

  /**
   * A paper wasp nest hanging from the ceiling. The lobes are drawn in the nest's own local
   * space, rotated by the pendulum's angle, so the whole sack visibly swings as one object
   * when the player shoots it rather than sliding around as loose parts.
   */
  swarm(ctx, boss, time) {
    const color = boss.flash > 0 ? "#ffffff" : boss.color;
    const hull = lerpColor(color, "#05060a", 0.58);
    const shell = lerpColor(color, "#c8b58a", 0.55);

    // The tether runs from the ceiling anchor to the top lobe, which is the one that is
    // never stripped — so the sack always visibly hangs from the rope, however much of it
    // has already been shot away.
    const top = boss.units[0];
    const topX = boss.x + Math.sin(boss.handA) * -(top ? top.y : 0) + Math.cos(boss.handA) * (top ? top.x : 0);
    const topY = boss.y + Math.cos(boss.handA) * (top ? top.y : 0) + Math.sin(boss.handA) * (top ? top.x : 0);
    ctx.save();
    ctx.strokeStyle = shell;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(boss.anchorX, boss.anchorY);
    ctx.lineTo(topX, topY);
    ctx.stroke();
    circle(ctx, boss.anchorX, boss.anchorY, 5, shell);
    ctx.restore();

    ctx.save();
    ctx.translate(boss.x, boss.y);
    // Hangs along the tether, so a swung nest tilts with it instead of staying upright.
    ctx.rotate(boss.handA);

    for (const lobe of boss.units) {
      if (!lobe.alive) continue;
      const r = lobe.angle;
      withGlow(ctx, "rgba(123, 214, 122, 0.4)", 12, () => {
        ctx.beginPath();
        ctx.ellipse(lobe.x, lobe.y, r, r * 0.78, 0, 0, TAU);
        ctx.fillStyle = hull;
        ctx.fill();
      });
      ctx.strokeStyle = shell;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(lobe.x, lobe.y, r, r * 0.78, 0, 0, TAU);
      ctx.stroke();
      // The papery banding that makes a nest read as a nest and not a rock.
      ctx.strokeStyle = `rgba(200, 181, 138, 0.4)`;
      ctx.lineWidth = 1;
      for (const band of [-0.4, 0, 0.4]) {
        ctx.beginPath();
        ctx.ellipse(lobe.x, lobe.y + r * band * 0.7, r * (1 - Math.abs(band) * 0.5), r * 0.16, 0, 0, TAU);
        ctx.stroke();
      }
    }

    // The mouth, which is where the wasps actually come out — lit, and pulsing faster the
    // more broken the nest is, so the spawn point is never a mystery. It sits on the lowest
    // lobe still attached, so it moves up the sack as the bottom gets shot away.
    /** @type {any} */
    let last = null;
    for (const lobe of boss.units) if (lobe.alive) last = lobe;
    if (last) {
      const pulse = 0.6 + 0.4 * Math.sin(time * (4 + boss.phase * 2));
      withGlow(ctx, "rgba(255, 220, 120, 0.8)", 14, () => {
        circle(ctx, last.x, last.y + last.angle * 0.5, last.angle * 0.34 * pulse, "#2a1a08");
      });
      circle(ctx, last.x, last.y + last.angle * 0.5, last.angle * 0.18 * pulse, "#ffd76a");
    }
    ctx.restore();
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
    // The arms: the whole fight is reading these. Each is a segmented limb reaching for the
    // player rather than a plain sweeping hand, and a torn-off one leaves a visible stump so
    // the boss's own progress is legible from its silhouette alone.
    for (const arm of boss.arms) {
      const tipX = boss.x + Math.cos(arm.angle) * arm.length;
      const tipY = boss.y + Math.sin(arm.angle) * arm.length;

      if (!arm.alive) {
        // The stump: a short, dark broken stub where the limb used to be.
        ctx.save();
        ctx.strokeStyle = "rgba(90, 62, 26, 0.8)";
        ctx.lineWidth = 7;
        ctx.lineCap = "butt";
        ctx.beginPath();
        ctx.moveTo(boss.x, boss.y);
        ctx.lineTo(boss.x + Math.cos(arm.angle) * 34, boss.y + Math.sin(arm.angle) * 34);
        ctx.stroke();
        ctx.restore();
        continue;
      }

      ctx.save();
      // Brighter the further it is extended, so a grab telegraphs itself.
      const heat = 0.5 + arm.reach * 0.45;
      ctx.strokeStyle = `rgba(255, 176, 61, ${heat.toFixed(2)})`;
      ctx.lineWidth = 6;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(boss.x, boss.y);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();

      // Segment joints along the limb, so it reads as articulated machinery.
      const joints = Math.max(2, Math.round(arm.length / 46));
      ctx.fillStyle = "#c9a05c";
      for (let i = 1; i <= joints; i++) {
        const t = i / (joints + 1);
        ctx.beginPath();
        ctx.arc(boss.x + Math.cos(arm.angle) * arm.length * t, boss.y + Math.sin(arm.angle) * arm.length * t, 4, 0, TAU);
        ctx.fill();
      }

      // The grasping claw at the tip.
      ctx.strokeStyle = "#ffd9a0";
      ctx.lineWidth = 3;
      const spread = 0.5 + arm.reach * 0.5;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(
          tipX + Math.cos(arm.angle + side * spread) * 16,
          tipY + Math.sin(arm.angle + side * spread) * 16,
        );
        ctx.stroke();
      }
      ctx.restore();
    }

    // Rotating plates with one opening. The opening must be drawn exactly where the damage
    // check puts it — a telegraph that disagrees with the rule is worse than none. Gear teeth
    // along the closed arc turn the plain ring into an actual cog, without moving where the
    // gap itself is drawn.
    const GAP = 0.75;
    const ringR = boss.radius + 14;
    ctx.save();
    ctx.strokeStyle = "#c9a05c";
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.arc(boss.x, boss.y, ringR, boss.plateAngle + GAP, boss.plateAngle - GAP + TAU);
    ctx.stroke();

    // Teeth: short radial notches stamped along the same closed arc, skipping the gap itself.
    const teeth = 16;
    ctx.strokeStyle = "#8a6a3a";
    ctx.lineWidth = 3;
    for (let i = 0; i < teeth; i++) {
      const a = (i / teeth) * TAU;
      const rel = ((a - boss.plateAngle + Math.PI * 3) % TAU) - Math.PI;
      if (Math.abs(rel) < GAP) continue;
      ctx.beginPath();
      ctx.moveTo(boss.x + Math.cos(a) * (ringR + 3), boss.y + Math.sin(a) * (ringR + 3));
      ctx.lineTo(boss.x + Math.cos(a) * (ringR + 8), boss.y + Math.sin(a) * (ringR + 8));
      ctx.stroke();
    }

    // The opening itself, highlighted so the firing window is unmistakable.
    ctx.strokeStyle = "rgba(255, 240, 190, 0.85)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(boss.x, boss.y, ringR, boss.plateAngle - GAP, boss.plateAngle + GAP);
    ctx.stroke();
    ctx.restore();

    const bodyColor = boss.flash > 0 ? "#ffffff" : boss.color;
    polygon(ctx, boss.x, boss.y, boss.radius, 6, lerpColor(bodyColor, "#05060a", 0.5), boss.plateAngle);
    // A smaller cog nested inside the hex body, counter-rotating — machinery inside machinery.
    ctx.save();
    ctx.strokeStyle = bodyColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let s = 0; s < 6; s++) {
      const a = boss.plateAngle + (s / 6) * TAU;
      const px = boss.x + Math.cos(a) * boss.radius;
      const py = boss.y + Math.sin(a) * boss.radius;
      if (s === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
    for (let i = 0; i < 8; i++) {
      const a = -boss.plateAngle * 1.4 + (i / 8) * TAU;
      const r0 = boss.radius * 0.42;
      const r1 = boss.radius * 0.56;
      ctx.beginPath();
      ctx.moveTo(boss.x + Math.cos(a) * r0, boss.y + Math.sin(a) * r0);
      ctx.lineTo(boss.x + Math.cos(a) * r1, boss.y + Math.sin(a) * r1);
      ctx.stroke();
    }
    ctx.restore();
    circle(ctx, boss.x, boss.y, boss.radius * 0.35, "#fff0c0");
    circle(ctx, boss.x, boss.y, boss.radius * 0.14, "#8a6a3a");
  },

  /**
   * The serpent, drawn tail-first so the head overlaps the neck rather than the other way
   * round. Submerged segments are skipped entirely: that flag is what lets the body pour into
   * one edge and stream back out of another without a length of it stretched across the gap.
   */
  devourer(ctx, boss, time) {
    const color = boss.flash > 0 ? "#ffffff" : boss.color;
    const hull = lerpColor(color, "#05060a", 0.62);
    const tail = serpentTail(boss);

    for (let i = boss.units.length - 1; i >= 0; i--) {
      const unit = boss.units[i];
      if (!unit.alive || unit.sub) continue;
      const isTail = unit === tail;
      // Tapered toward the back, so the body reads as having a direction even when its
      // head is off-screen. The one segment actually being fought shrinks further still as
      // it wears down, reading its own health rather than sitting at one fixed size the
      // whole time it is the target — boss.parts[0] tracks exactly that.
      const r = isTail && boss.parts[0]
        ? boss.parts[0].radius
        : SERPENT_SEGMENT_RADIUS * (0.72 + 0.28 * (1 - i / boss.units.length));

      // The living tail is the only thing on this boss that can be hurt, so it is the only
      // thing lit up — the player should never have to guess which end to shoot. The pulse
      // itself quickens and brightens as this segment wears down, so the exact moment it is
      // about to give way reads as more urgent than the same segment did when it was fresh,
      // instead of one flat animation for the segment's entire life.
      if (isTail) {
        const worn = boss.parts[0] ? boss.parts[0].health / boss.parts[0].maxHealth : 1;
        const urgency = 1 - worn;
        const pulse = 0.75 + 0.25 * Math.sin(time * (6 + urgency * 6));
        ring(ctx, unit.x, unit.y, r + 9 * pulse, `rgba(255, 210, 61, ${(0.5 + urgency * 0.3).toFixed(2)})`, 2 + urgency * 1.5);
      }

      withGlow(ctx, isTail ? "rgba(255, 210, 61, 0.6)" : `${color}66`, isTail ? 16 : 10, () => {
        circle(ctx, unit.x, unit.y, r, hull);
      });
      ctx.strokeStyle = isTail ? "#ffd23d" : color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(unit.x, unit.y, r, 0, TAU);
      ctx.stroke();

      // Plated ribs along the flanks, angled with the direction the segment is travelling.
      ctx.strokeStyle = `${color}88`;
      ctx.lineWidth = 1.4;
      for (const side of [-1, 1]) {
        const a = unit.angle + side * 1.35;
        ctx.beginPath();
        ctx.moveTo(unit.x + Math.cos(a) * r * 0.5, unit.y + Math.sin(a) * r * 0.5);
        ctx.lineTo(unit.x + Math.cos(a) * r * 1.25, unit.y + Math.sin(a) * r * 1.25);
        ctx.stroke();
      }
      circle(ctx, unit.x, unit.y, r * 0.3, isTail ? "#ffd23d" : "#2a0810");
    }

    // The head, only while it is actually above ground.
    const headOut =
      boss.state === "burrowed" ||
      boss.x < arena.left ||
      boss.x > arena.right ||
      boss.y < arena.top ||
      boss.y > arena.bottom;
    if (headOut) return;

    const winding = boss.state === "winding";
    ctx.save();
    ctx.translate(boss.x, boss.y);
    ctx.rotate(boss.angle);

    // A wedge of a skull with a jaw that gapes as it winds up to strike, so the lunge is
    // telegraphed by the boss's own anatomy and not only by a line on the floor.
    const gape = winding ? 0.55 + 0.25 * Math.sin(time * 22) : 0.16;
    withGlow(ctx, `${color}99`, 16, () => {
      ctx.beginPath();
      ctx.moveTo(boss.radius * 1.15, 0);
      ctx.lineTo(boss.radius * 0.1, -boss.radius * 0.95);
      ctx.lineTo(-boss.radius * 0.85, -boss.radius * 0.6);
      ctx.lineTo(-boss.radius * 0.85, boss.radius * 0.6);
      ctx.lineTo(boss.radius * 0.1, boss.radius * 0.95);
      ctx.closePath();
      ctx.fillStyle = hull;
      ctx.fill();
    });
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Jaws.
    ctx.strokeStyle = "#ffd0d8";
    ctx.lineWidth = 3;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(boss.radius * 0.2, side * boss.radius * 0.5);
      ctx.lineTo(boss.radius * (1.15 + gape * 0.5), side * boss.radius * gape * 1.6);
      ctx.stroke();
    }

    // Eyes, brighter while winding up.
    const glare = winding ? "#fff2a8" : "#ffd23d";
    for (const side of [-1, 1]) {
      circle(ctx, -boss.radius * 0.1, side * boss.radius * 0.42, boss.radius * 0.16, glare);
    }
    ctx.restore();

    // The strike line, drawn only through the wind-up — same contract every other boss keeps.
    if (winding) {
      ctx.save();
      ctx.strokeStyle = "rgba(255, 77, 109, 0.55)";
      ctx.lineWidth = 3;
      ctx.setLineDash([9, 7]);
      ctx.beginPath();
      ctx.moveTo(boss.x, boss.y);
      ctx.lineTo(boss.x + boss.aimX * 460, boss.y + boss.aimY * 460);
      ctx.stroke();
      ctx.restore();
    }
  },

};

/**
 * One mirror form, real or decoy — drawn identically either way, since the whole point is
 * that only the core pulse tells them apart.
 *
 * It wears the player's own interceptor hull, in the boss's colour and pointing back at
 * them: the thing hunting you is wearing your face, which is a far stronger read on the
 * fight's actual mechanic than an abstract shard was.
 */
function drawMirrorForm(ctx, x, y, boss, pulsing, time) {
  const color = boss.flash > 0 ? "#ffffff" : boss.color;
  const r = boss.radius;
  const hull = lerpColor(color, "#05060a", 0.6);

  ctx.save();
  ctx.translate(x, y);
  // Nose down, facing the player at the bottom of the screen — the mirror image of the
  // player's own nose-up ship.
  ctx.rotate(Math.PI);

  // The same swept arrowhead the player flies, at the boss's own scale.
  const nose = -r * 1.15;
  const tailY = r;
  const wingY = r * 0.2;
  const wingSpan = r * 1.2;
  ctx.beginPath();
  ctx.moveTo(0, nose);
  ctx.lineTo(wingSpan, wingY);
  ctx.lineTo(r * 0.35, tailY);
  ctx.lineTo(0, r * 0.55);
  ctx.lineTo(-r * 0.35, tailY);
  ctx.lineTo(-wingSpan, wingY);
  ctx.closePath();
  withGlow(ctx, `${color}88`, 14, () => {
    ctx.fillStyle = hull;
    ctx.fill();
  });
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Spine and wing panel lines, matching the player's own hull detailing.
  ctx.strokeStyle = lerpColor(color, "#ffffff", 0.35);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, nose + r * 0.2);
  ctx.lineTo(0, r * 0.45);
  ctx.moveTo(0, wingY);
  ctx.lineTo(wingSpan * 0.8, wingY + r * 0.13);
  ctx.moveTo(0, wingY);
  ctx.lineTo(-wingSpan * 0.8, wingY + r * 0.13);
  ctx.stroke();
  ctx.restore();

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
