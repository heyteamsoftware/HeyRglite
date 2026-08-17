/**
 * Drawing primitives. Everything in the game is built from these, so the visual identity
 * stays consistent and there are no external assets to ship.
 */

import { TAU, lerp } from "../core/math.js";

/**
 * The one font every canvas text draw uses, matching the CSS custom property the DOM screens
 * use — declared once here so the two can never drift apart, and so a font swap is a one-line
 * change instead of a five-file grep.
 */
export const FONT_FAMILY = '"SpaceAdventure", "Segoe UI", system-ui, sans-serif';

/** @param {string} weight @param {number} size @returns {string} a ready-to-assign ctx.font value */
export function fontString(weight, size) {
  return `${weight} ${size}px ${FONT_FAMILY}`;
}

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
    case "ufo": {
      // The classic arcade mystery-ship silhouette: a flattened saucer body with a row of
      // small domes riding along its top edge, rather than a plain ellipse.
      const bodyW = size * 1.7;
      const bodyH = size * 0.62;
      const domeR = size * 0.62;

      ctx.save();
      ctx.translate(x, y);
      // Turned 90° left from its aim: the saucer reads as itself face-on rather than
      // side-on, whichever way it happens to be facing.
      ctx.rotate(rotation - Math.PI / 2);

      // The saucer body.
      ctx.beginPath();
      ctx.ellipse(0, size * 0.12, bodyW, bodyH, 0, 0, TAU);
      ctx.fillStyle = color;
      ctx.fill();

      // The bridge dome, riding above the body rather than sunk into it.
      ctx.beginPath();
      ctx.arc(0, -size * 0.22, domeR, Math.PI, 0);
      ctx.fill();

      // Three small lights along the saucer's leading edge.
      ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
      for (const fx of [-0.62, 0, 0.62]) {
        ctx.beginPath();
        ctx.arc(bodyW * fx, size * 0.12, size * 0.13, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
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
  ctx.font = fontString("600", size);
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillStyle = color;
  ctx.fillText(value, x, y);
}
