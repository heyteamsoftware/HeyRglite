/**
 * Drawing primitives. Everything in the game is built from these, so the visual identity
 * stays consistent and there are no external assets to ship.
 */

import { TAU, lerp } from "../core/math.js";

/**
 * Blends two `#rrggbb` colours. Used for things that redden with damage rather than just
 * flashing white on a hit, like the mothership.
 * @param {string} from @param {string} to @param {number} t 0 = from, 1 = to
 */
export function lerpColor(from, to, t) {
  const a = parseInt(from.slice(1), 16);
  const b = parseInt(to.slice(1), 16);
  const r = Math.round(lerp((a >> 16) & 255, (b >> 16) & 255, t));
  const g = Math.round(lerp((a >> 8) & 255, (b >> 8) & 255, t));
  const bl = Math.round(lerp(a & 255, b & 255, t));
  return `rgb(${r}, ${g}, ${bl})`;
}

/**
 * Runs a draw callback with a glow, then restores the context.
 * Shadow blur is the single most expensive 2D operation, so it is opt-in per call.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} color
 * @param {number} blur
 * @param {() => void} body
 */
export function withGlow(ctx, color, blur, body) {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  body();
  ctx.restore();
}

/**
 * Filled square centred on (x, y). The player and most enemies are drawn from this.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x @param {number} y @param {number} half
 * @param {string} color @param {number} [rotation]
 */
export function square(ctx, x, y, half, color, rotation = 0) {
  ctx.save();
  ctx.translate(x, y);
  if (rotation !== 0) ctx.rotate(rotation);
  ctx.fillStyle = color;
  ctx.fillRect(-half, -half, half * 2, half * 2);
  ctx.restore();
}

/**
 * Regular polygon, centred and rotated. Enemy silhouettes are built from this so each
 * archetype is recognisable at a glance on a small screen.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x @param {number} y @param {number} radius @param {number} sides
 * @param {string} color @param {number} [rotation]
 */
export function polygon(ctx, x, y, radius, sides, color, rotation = 0) {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const angle = rotation + (i / sides) * TAU;
    const px = x + Math.cos(angle) * radius;
    const py = y + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

/**
 * Dispatches to the right silhouette for an enemy shape key.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} shape
 * @param {number} x @param {number} y @param {number} size
 * @param {string} color @param {number} [rotation]
 */
export function drawShape(ctx, shape, x, y, size, color, rotation = 0) {
  switch (shape) {
    case "triangle":
      polygon(ctx, x, y, size * 1.25, 3, color, rotation);
      break;
    case "diamond":
      polygon(ctx, x, y, size * 1.3, 4, color, rotation + Math.PI / 4);
      break;
    case "pentagon":
      polygon(ctx, x, y, size * 1.2, 5, color, rotation - Math.PI / 2);
      break;
    case "hexagon":
      polygon(ctx, x, y, size * 1.15, 6, color, rotation);
      break;
    case "oval": {
      // A flattened, wide ellipse — the mothership's saucer silhouette.
      ctx.beginPath();
      ctx.ellipse(x, y, size * 1.7, size * 0.85, rotation, 0, TAU);
      ctx.fillStyle = color;
      ctx.fill();
      break;
    }
    case "cross": {
      const arm = size * 0.42;
      ctx.fillStyle = color;
      ctx.fillRect(x - size, y - arm, size * 2, arm * 2);
      ctx.fillRect(x - arm, y - size, arm * 2, size * 2);
      break;
    }
    case "maw": {
      // A Pac-Man wedge cut out of a disc, facing `rotation` — the one shape in the game
      // that reads as an open mouth rather than a body.
      const bite = 0.55;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, size * 1.3, rotation + bite, rotation - bite + TAU);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      break;
    }
    default:
      square(ctx, x, y, size, color, rotation);
  }
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x @param {number} y @param {number} radius @param {string} color
 */
export function circle(ctx, x, y, radius, color) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x @param {number} y @param {number} radius
 * @param {string} color @param {number} [width]
 */
export function ring(ctx, x, y, radius, color, width = 1) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x @param {number} y @param {number} w @param {number} h
 * @param {string} color @param {number} [width]
 */
export function strokeRect(ctx, x, y, w, h, color, width = 1) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.strokeRect(x, y, w, h);
}

/**
 * Centred text in the game's UI voice: uppercase, wide tracking, no serif.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} value @param {number} x @param {number} y
 * @param {number} size @param {string} color @param {CanvasTextAlign} [align]
 */
export function text(ctx, value, x, y, size, color, align = "center") {
  ctx.font = `600 ${size}px "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillStyle = color;
  ctx.fillText(value, x, y);
}
