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
import { square, circle, ring, polygon, tracePolygon, withGlow, lerpColor } from "./draw.js";

/**
 * Draw order for mutation layers. Fixed rather than acquisition-ordered, so the same build
 * always looks the same and back layers never cover front ones.
 */
const LAYER_ORDER = [
  "shadow",
  "wings",
  "tendrils",
  "tendrilsRed",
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
 * @param {boolean} [straight] true mid-jump: the hull eases to pointing straight up instead of
 *   toward `player.velocityX/Y`, which updatePlayer() stops touching for the whole jump and
 *   which could otherwise hold whatever stale diagonal the ship happened to be moving in the
 *   instant the exit triggered — a jump is meant to read as a clean vertical climb/descent,
 *   never a ship flying up sideways.
 */
export function drawPlayerBody(ctx, player, x, y, time, straight = false) {
  const half = player.stats.size;
  const mutations = new Set(player.mutations);

  // Behind-the-body layers first.
  for (const layer of LAYER_ORDER) {
    if (!mutations.has(layer)) continue;
    const draw = BACK_LAYERS[layer];
    if (draw) draw(ctx, x, y, half, time, player);
  }

  // The interceptor: a swept arrowhead with a V-tail and a single motor. Unlike the old
  // symmetric hull, this shape has an actual front — so the whole model now turns to face
  // where it's heading (see headingAngle()) instead of just leaning into it, or a sharp
  // swept wing would spend half its time pointed sideways at its own direction of travel.
  const speed = Math.hypot(player.velocityX, player.velocityY);
  const heading = headingAngle(player, speed, straight);
  drawEngineFlame(ctx, player, x, y, half, speed, heading);

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(heading);
  ctx.translate(-x, -y);

  const hullFill = lerpColor(COLORS.player, "#05060a", 0.68);
  // Drawn nose-up in local space (toward -Y) since `heading` already carries the real facing;
  // the V-tail flares out behind, wings mid-hull.
  const nose = -half * 1.3;
  const tailY = half * 1.15;
  const wingY = half * 0.25;
  const wingSpan = half * 1.35;

  // Deliberately drawn flat, with no glow at all: the player's own hull was the one thing on
  // screen whose shape had stopped being readable, because a glow pass here plus the
  // full-frame bloom over the top washed the silhouette into a yellow smear. The outline
  // carries the shape now, and the bloom still catches the engine and the cockpit.
  ctx.beginPath();
  ctx.moveTo(x, y + nose);
  ctx.lineTo(x + wingSpan, y + wingY);
  ctx.lineTo(x + half * 0.4, y + tailY);
  ctx.lineTo(x, y + half * 0.62);
  ctx.lineTo(x - half * 0.4, y + tailY);
  ctx.lineTo(x - wingSpan, y + wingY);
  ctx.closePath();
  ctx.fillStyle = hullFill;
  ctx.fill();
  ctx.strokeStyle = COLORS.player;
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // A spine line down the middle, and wing panel lines.
  ctx.strokeStyle = "rgba(250, 255, 51, 0.5)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, y + nose + half * 0.2);
  ctx.lineTo(x, y + half * 0.5);
  ctx.moveTo(x, y + wingY);
  ctx.lineTo(x + wingSpan * 0.8, y + wingY + half * 0.15);
  ctx.moveTo(x, y + wingY);
  ctx.lineTo(x - wingSpan * 0.8, y + wingY + half * 0.15);
  ctx.stroke();

  // Cockpit, set forward on the spine.
  square(ctx, x, y + nose * 0.35, half * 0.28, "#ffffff");
  ctx.restore();

  const weaponMark = WEAPON_MARKS[player.stats.weapon];
  if (weaponMark) weaponMark(ctx, x, y, half, time);

  for (const layer of LAYER_ORDER) {
    if (!mutations.has(layer)) continue;
    const draw = FRONT_LAYERS[layer];
    if (draw) draw(ctx, x, y, half, time, player);
  }
}

/**
 * The interceptor has an actual front, unlike the old symmetric hull, so it has to turn to
 * face where it's going rather than just lean into it — a swept arrowhead sliding sideways
 * nose-first would look broken. Held as a smoothed direction *vector*, not an angle: lerping
 * an angle directly breaks at the ±180° wrap, lerping the vector it comes from doesn't.
 */
let headingDirX = 0;
let headingDirY = -1;
let lastHeadingTime = 0;

/**
 * @param {import('../game/player.js').Player} player @param {number} speed
 * @param {boolean} [straight] see drawPlayerBody's own doc — forces the target to straight up.
 * @returns {number} radians to rotate the hull so its nose (drawn along local -Y) points
 *   toward the direction of travel, holding its last heading rather than snapping back to
 *   "up" the moment the ship coasts to a stop.
 */
function headingAngle(player, speed, straight = false) {
  const now = performance.now();
  const dt = lastHeadingTime ? Math.min(0.1, (now - lastHeadingTime) / 1000) : 0;
  lastHeadingTime = now;

  const targetX = straight ? 0 : speed > 8 ? player.velocityX / speed : headingDirX;
  const targetY = straight ? -1 : speed > 8 ? player.velocityY / speed : headingDirY;
  const t = 1 - Math.exp(-9 * dt);
  headingDirX += (targetX - headingDirX) * t;
  headingDirY += (targetY - headingDirY) * t;
  const mag = Math.hypot(headingDirX, headingDirY) || 1;
  headingDirX /= mag;
  headingDirY /= mag;
  return Math.atan2(headingDirX, -headingDirY);
}

/**
 * The engine, burning from the tail regardless of which way the hull is currently rotated,
 * scaled to how hard the ship is being pushed. Idles to a small flicker when standing still
 * rather than cutting out entirely, so the ship never looks powered down mid-fight.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/player.js').Player} player
 * @param {number} x @param {number} y @param {number} half @param {number} speed
 * @param {number} heading the hull's own current facing, from headingAngle()
 */
function drawEngineFlame(ctx, player, x, y, half, speed, heading) {
  const flicker = 0.7 + 0.3 * Math.sin(performance.now() * 0.045);
  const thrust = Math.min(1, speed / 300);
  const length = half * (0.5 + thrust * 2.1) * flicker;
  if (length < half * 0.3) return;

  // The tail sits at local (0, +1.15·half) before rotation — the nose is at local (0, -1.3·half),
  // see drawPlayerBody(). Rotating (0, +1) by `heading` gives (-sinθ, cosθ), which is the tail's
  // real position and the direction the flame burns, independent of instantaneous velocity so
  // it never flickers to a different angle than the hull it's attached to.
  const tailX = -Math.sin(heading) * half * 1.15;
  const tailY = Math.cos(heading) * half * 1.15;
  const dirX = -Math.sin(heading);
  const dirY = Math.cos(heading);

  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round";
  ctx.strokeStyle = COLORS.player;
  ctx.globalAlpha = 0.75 * (0.5 + thrust * 0.5);
  ctx.lineWidth = half * 0.44;
  ctx.beginPath();
  ctx.moveTo(x + tailX, y + tailY);
  ctx.lineTo(x + dirX * (half * 1.15 + length), y + dirY * (half * 1.15 + length));
  ctx.stroke();
  ctx.globalAlpha = 0.85;
  circle(ctx, x + tailX, y + tailY, half * 0.24 * flicker, "#ffffff");
  ctx.restore();

  drawSideThrusters(ctx, player, x, y, half, heading, flicker);
}

/**
 * Two small lateral jets, either side of the hull just behind the cockpit — fire only the one
 * opposing whatever sideways slide the ship actually has right now, the same way a real
 * manoeuvring thruster corrects a drift rather than burning symmetrically all the time. Reads
 * as the ship actively fighting a hard turn instead of just sliding through it.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/player.js').Player} player
 * @param {number} x @param {number} y @param {number} half @param {number} heading
 * @param {number} flicker
 */
function drawSideThrusters(ctx, player, x, y, half, heading, flicker) {
  const dirX = -Math.sin(heading);
  const dirY = Math.cos(heading);
  // The component of velocity perpendicular to where the nose is pointing — how hard the hull
  // is sliding sideways through its own turn, independent of forward speed.
  const rightX = dirY;
  const rightY = -dirX;
  const lateral = player.velocityX * rightX + player.velocityY * rightY;

  const THRESHOLD = 70;
  if (Math.abs(lateral) < THRESHOLD) return;
  const strength = Math.min(1, (Math.abs(lateral) - THRESHOLD) / 220);

  // The jet fires from the side the ship is sliding *toward* — it is pushing back against
  // the slide — which puts it on the trailing edge of the turn, opposite the lean.
  const side = Math.sign(lateral);
  const jetX = x + rightX * half * side * 0.95 - dirX * half * 0.3;
  const jetY = y + rightY * half * side * 0.95 - dirY * half * 0.3;
  const length = half * (0.5 + strength * 1.1) * flicker;

  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round";
  ctx.strokeStyle = COLORS.ally;
  ctx.globalAlpha = 0.55 * strength;
  ctx.lineWidth = half * 0.22;
  ctx.beginPath();
  ctx.moveTo(jetX, jetY);
  ctx.lineTo(jetX + rightX * side * length, jetY + rightY * side * length);
  ctx.stroke();
  ctx.restore();
}

/**
 * One distinct mark per legendary weapon, keyed by `player.stats.weapon` (set by that
 * ability's `apply()`, e.g. `"shotgun"`). Independent of the mutation-layer system above:
 * several legendaries share a `mutation` key for their stat-sheet bookkeeping, but every one
 * of them gets its own silhouette here so no two weapons ever read as the same build.
 * @type {Record<string, (ctx: CanvasRenderingContext2D, x: number, y: number, half: number, time: number) => void>}
 */
const WEAPON_MARKS = {
  shotgun(ctx, x, y, half, time) {
    // A fixed spread of pellets out front, like a held choke pattern.
    ctx.fillStyle = "#ffb03d";
    for (let i = -3; i <= 3; i++) {
      const lateral = i * half * 0.32;
      const forward = half * 1.7 + Math.abs(i) * half * 0.2;
      circle(ctx, x - lateral * 0.2, y - forward, 1.6, "#ffb03d");
    }
  },
  sniper(ctx, x, y, half, time) {
    // A long scope line and a crosshair ring well out in front.
    ctx.strokeStyle = "rgba(255, 90, 90, 0.85)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y - half);
    ctx.lineTo(x, y - half * 3.4);
    ctx.stroke();
    ring(ctx, x, y - half * 3.4, 4, "rgba(255, 90, 90, 0.85)", 1.4);
  },
  minigun(ctx, x, y, half, time) {
    // Three rotating barrels, like an old rotary cannon.
    const spin = time * 14;
    ctx.strokeStyle = "#dfe8f5";
    ctx.lineWidth = 2;
    for (let i = 0; i < 3; i++) {
      const angle = spin + (i / 3) * TAU;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(angle) * half * 0.3, y - half * 0.8);
      ctx.lineTo(x + Math.cos(angle) * half * 0.3, y - half * 1.9);
      ctx.stroke();
    }
  },
  laser(ctx, x, y, half, time) {
    // A thin, always-on beam pulsing in brightness.
    const pulse = 0.5 + 0.5 * Math.sin(time * 10);
    ctx.strokeStyle = `rgba(255, 70, 70, ${0.4 + pulse * 0.5})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y - half);
    ctx.lineTo(x, y - half * 4.2);
    ctx.stroke();
  },
  railgun(ctx, x, y, half, time) {
    // A single glowing rail, charging and discharging on a slow cycle.
    const charge = (time * 0.6) % 1;
    ctx.fillStyle = `rgba(120, 200, 255, ${0.35 + charge * 0.5})`;
    ctx.fillRect(x - 2, y - half * 3, 4, half * 2 * charge);
    ctx.strokeStyle = "rgba(120, 200, 255, 0.7)";
    ctx.lineWidth = 1;
    ctx.strokeRect(x - 2, y - half * 3, 4, half * 2);
  },
  swarm(ctx, x, y, half, time) {
    // Small guided motes, each on its own loose orbit.
    ctx.fillStyle = "#ffea00";
    for (let i = 0; i < 5; i++) {
      const angle = time * 2.2 + (i / 5) * TAU;
      const r = half * 2.1 + Math.sin(time * 3 + i) * 3;
      circle(ctx, x + Math.cos(angle) * r, y + Math.sin(angle) * r, 1.6, "#ffea00");
    }
  },
  boomerang(ctx, x, y, half, time) {
    // Two curved blades orbiting, matching the weapon's own out-and-back travel.
    ctx.strokeStyle = "#7bd67a";
    ctx.lineWidth = 2.4;
    for (const sign of [-1, 1]) {
      const angle = time * 3 * sign;
      ctx.beginPath();
      ctx.arc(x + Math.cos(angle) * half * 2, y + Math.sin(angle) * half * 2, half * 0.6, 0, Math.PI * 1.3);
      ctx.stroke();
    }
  },
  singularity(ctx, x, y, half, time) {
    // A miniature of the room's own black hole, orbiting close.
    const angle = time * 2;
    const ox = x + Math.cos(angle) * half * 1.9;
    const oy = y + Math.sin(angle) * half * 1.9;
    ring(ctx, ox, oy, 4, "rgba(150, 80, 255, 0.6)", 1.4);
    circle(ctx, ox, oy, 2, "#000000");
  },
  whip(ctx, x, y, half, time) {
    // A single blade sweeping the full circle.
    const angle = time * 5;
    ctx.strokeStyle = "#ff9a5c";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(angle) * half * 2.4, y + Math.sin(angle) * half * 2.4);
    ctx.stroke();
  },
  chain(ctx, x, y, half, time) {
    // A small jagged spark, like a held-back arc of electricity.
    ctx.strokeStyle = "#ffe066";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x - half * 0.6, y - half * 1.6);
    ctx.lineTo(x - half * 0.1, y - half * 2.1);
    ctx.lineTo(x - half * 0.5, y - half * 2.4);
    ctx.lineTo(x, y - half * 3);
    ctx.stroke();
  },
  mine(ctx, x, y, half, time) {
    // Two small charges trailing behind, ready to drop.
    ctx.fillStyle = "#ff6d00";
    circle(ctx, x - half * 1.3, y + half * 1.2, 3, "#ff6d00");
    circle(ctx, x + half * 1.3, y + half * 1.4, 2.4, "#ff6d00");
  },
  ricochet(ctx, x, y, half, time) {
    // A dashed diamond, tracing the bounce pattern.
    ctx.strokeStyle = "#5dd9ff";
    ctx.lineWidth = 1.4;
    ctx.setLineDash([3, 3]);
    ctx.strokeRect(x - half * 1.6, y - half * 1.6, half * 3.2, half * 3.2);
    ctx.setLineDash([]);
  },
  focus(ctx, x, y, half, time) {
    // A lens out front, sharpening into focus on a slow pulse.
    const pulse = 0.6 + 0.4 * Math.sin(time * 3);
    ring(ctx, x, y - half * 2.2, 5 * pulse, "rgba(255, 255, 255, 0.8)", 1.2);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.6)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x - 5, y - half * 2.2);
    ctx.lineTo(x + 5, y - half * 2.2);
    ctx.moveTo(x, y - half * 2.2 - 5);
    ctx.lineTo(x, y - half * 2.2 + 5);
    ctx.stroke();
  },
  barrage(ctx, x, y, half, time) {
    // A trailing rank of small squares, the salvo waiting its turn.
    ctx.fillStyle = "#c9d6e6";
    for (let i = 0; i < 3; i++) {
      ctx.fillRect(x - 2, y + half * 1.4 + i * 6, 4, 3);
    }
  },
  vampire(ctx, x, y, half, time) {
    // Droplets, falling slowly, refilled on a loop.
    ctx.fillStyle = "#ff4d6d";
    for (let i = 0; i < 2; i++) {
      const fall = ((time * 0.7 + i * 0.5) % 1) * half * 2;
      ctx.beginPath();
      ctx.moveTo(x - half * 0.9 + i * half * 1.8, y - half * 0.4 + fall);
      ctx.lineTo(x - half * 0.75 + i * half * 1.8, y + half * 0.3 + fall);
      ctx.lineTo(x - half * 1.05 + i * half * 1.8, y + half * 0.3 + fall);
      ctx.closePath();
      ctx.fill();
    }
  },
  drones(ctx, x, y, half, time) {
    // Small hexes orbiting wide, distinct from the swarm's tighter motes.
    ctx.fillStyle = "#ff6ec7";
    for (let i = 0; i < 3; i++) {
      const angle = -time * 1.6 + (i / 3) * TAU;
      polygon(
        ctx,
        x + Math.cos(angle) * half * 2.6,
        y + Math.sin(angle) * half * 2.6,
        2.4,
        6,
        "#ff6ec7",
        angle,
      );
    }
  },
  tracer(ctx, x, y, half, time) {
    // A short dotted trail, always chasing.
    ctx.fillStyle = "#5dffa0";
    for (let i = 0; i < 4; i++) {
      circle(ctx, x, y - half * (1.4 + i * 0.6), 1.2, "#5dffa0");
    }
  },
  thorns(ctx, x, y, half, time) {
    // A thin ring of short spikes, distinct from the spikes mutation's thicker set.
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1;
    for (let i = 0; i < 10; i++) {
      const angle = (i / 10) * TAU + time * 0.6;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(angle) * half * 1.5, y + Math.sin(angle) * half * 1.5);
      ctx.lineTo(x + Math.cos(angle) * half * 1.9, y + Math.sin(angle) * half * 1.9);
      ctx.stroke();
    }
  },
  detonator(ctx, x, y, half, time) {
    // Expanding rings, the chain of explosions waiting to happen.
    const t = (time * 1.2) % 1;
    ring(ctx, x, y, half * (1.4 + t * 1.4), `rgba(255, 140, 60, ${0.6 * (1 - t)})`, 1.4);
  },
  fusion(ctx, x, y, half, time) {
    // One heavy, slow-pulsing core out front — the single colossal shot charging up.
    const pulse = 0.7 + 0.3 * Math.sin(time * 2);
    withGlow(ctx, "rgba(150, 210, 255, 0.9)", 12, () => {
      circle(ctx, x, y - half * 1.8, half * 0.55 * pulse, "#c8ecff");
    });
  },
  rocketeer(ctx, x, y, half, time) {
    // A pair of loaded tubes riding the wings, echoing the rocket pod ability's own mark.
    ctx.fillStyle = "#8fe4ff";
    for (const side of [-1, 1]) {
      ctx.fillRect(x + side * half * 1.5 - 1.5, y - half * 0.2, 3, half * 1.1);
      circle(ctx, x + side * half * 1.5, y - half * 0.2, 2, "#d8f6ff");
    }
  },
  prism(ctx, x, y, half, time) {
    // A standing lance of light, always lit rather than pulsing on a cycle — the weapon it
    // represents never actually turns off.
    const shimmer = 0.6 + 0.4 * Math.sin(time * 16);
    ctx.strokeStyle = `rgba(200, 245, 255, ${shimmer.toFixed(2)})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y - half);
    ctx.lineTo(x, y - half * 3.6);
    ctx.stroke();
  },
  starlord(ctx, x, y, half, time) {
    // A faint permanent corona, hinting at the invincibility the weapon keeps circling back to.
    const pulse = 0.5 + 0.5 * Math.sin(time * 4);
    for (let i = 0; i < 5; i++) {
      const angle = time * 3 + (i / 5) * TAU;
      const r = half * (1.5 + pulse * 0.3);
      circle(ctx, x + Math.cos(angle) * r, y + Math.sin(angle) * r, 1.4, "#ffe882");
    }
  },
  bulwark(ctx, x, y, half, time) {
    // A faceted plate hugging the hull, standing in for the deflector field always running.
    tracePolygon(ctx, x, y, half * 1.7, 7, time * 0.6);
    ctx.strokeStyle = "rgba(157, 255, 232, 0.7)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
  },
  admiral(ctx, x, y, half, time) {
    // A small pennant, the flagship marker for a build that fights through its own squadron.
    ctx.fillStyle = "#ffd27e";
    ctx.beginPath();
    ctx.moveTo(x, y - half * 1.9);
    ctx.lineTo(x + half * 0.9, y - half * 1.55);
    ctx.lineTo(x, y - half * 1.2);
    ctx.closePath();
    ctx.fill();
  },
  minefield(ctx, x, y, half, time) {
    // A steady trickle of small charges dropping straight from the tail.
    ctx.fillStyle = "#ffb03d";
    for (let i = 0; i < 3; i++) {
      const fall = ((time * 0.9 + i / 3) % 1) * half * 2.2;
      circle(ctx, x + (i - 1) * half * 0.7, y + half * 0.8 + fall, 2, "#ffb03d");
    }
  },
  doomsday(ctx, x, y, half, time) {
    // A held warhead marker, dim until it is actually spent — bright red, unmissable.
    const pulse = 0.5 + 0.5 * Math.sin(time * 5);
    withGlow(ctx, `rgba(255, 90, 90, ${(0.5 + pulse * 0.3).toFixed(2)})`, 10, () => {
      polygon(ctx, x, y - half * 1.9, half * 0.4, 3, "#ff5a5a", Math.PI);
    });
  },
  overlord(ctx, x, y, half, time) {
    // A slowly filling ring, standing in for the damage bank charging toward its release.
    const fill = (time * 0.5) % 1;
    ctx.strokeStyle = "rgba(199, 125, 255, 0.35)";
    ctx.lineWidth = 2;
    ring(ctx, x, y, half * 1.6, "rgba(199, 125, 255, 0.35)", 2);
    ctx.strokeStyle = "#c77dff";
    ctx.beginPath();
    ctx.arc(x, y, half * 1.6, -Math.PI / 2, -Math.PI / 2 + TAU * fill);
    ctx.stroke();
  },
  chronos(ctx, x, y, half, time) {
    // A slow, oversized clock hand sweeping — everything else on screen is running behind it.
    const angle = time * 0.8;
    ctx.strokeStyle = "rgba(170, 130, 255, 0.75)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(angle) * half * 2.2, y + Math.sin(angle) * half * 2.2);
    ctx.stroke();
    ring(ctx, x, y, half * 2.2, "rgba(170, 130, 255, 0.25)", 1);
  },
  arsenal(ctx, x, y, half, time) {
    // A little of everything: a tube, a charge and a flicker of light, since the weapon
    // itself is every heavy system running at once.
    ctx.fillStyle = "#8fe4ff";
    ctx.fillRect(x + half * 1.4 - 1.5, y - half * 0.2, 3, half * 0.9);
    ctx.fillStyle = "#ffb03d";
    circle(ctx, x - half * 1.3, y + half * 1.1, 2, "#ffb03d");
    const pulse = 0.5 + 0.5 * Math.sin(time * 14);
    ctx.strokeStyle = `rgba(200, 245, 255, ${pulse.toFixed(2)})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y - half);
    ctx.lineTo(x, y - half * 2.6);
    ctx.stroke();
  },
};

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

  // Same shape as tendrils above, recoloured blood-red — the Hangar's Lifesteal weapon uses
  // this one (see HANGAR_WEAPON_MUTATION in ui/menus.js) rather than the green poison tendrils,
  // so a lifesteal build reads as "draining" rather than "poisoned".
  tendrilsRed(ctx, x, y, half, time) {
    ctx.strokeStyle = "#ff3d5c";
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
    square(ctx, x + half * 1.6, y + half * 0.8, half * 0.8, COLORS.player);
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

