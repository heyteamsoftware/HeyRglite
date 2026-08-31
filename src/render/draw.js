/**
 * Drawing primitives. Everything in the game is built from these, so the visual identity
 * stays consistent and there are no external assets to ship.
 */

import { TAU, lerp, clamp } from "../core/math.js";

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
 * A saturated hue as `#rrggbb`, for the "prism" hull colour's live spectrum cycle — a plain
 * `hsl(...)` CSS string would work for drawing directly, but every other colour in the game is
 * a hex string (see lerpColor above, which parses one), so anything reading COLORS.player
 * needs a hex value to keep working unmodified.
 * @param {number} hue 0-360
 */
export function hueToHex(hue) {
  const h = ((hue % 360) + 360) % 360;
  const c = 1;
  const x = 1 - Math.abs(((h / 60) % 2) - 1);
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (v) => Math.round(v * 255).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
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
  tracePolygon(ctx, x, y, radius, sides, rotation);
  ctx.fillStyle = color;
  ctx.fill();
}

/**
 * Builds a regular polygon path without painting it, so the same outline can be filled as a
 * dark hull and then stroked as a bright edge instead of being traced twice.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x @param {number} y @param {number} radius @param {number} sides
 * @param {number} [rotation]
 */
export function tracePolygon(ctx, x, y, radius, sides, rotation = 0) {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const angle = rotation + (i / sides) * TAU;
    const px = x + Math.cos(angle) * radius;
    const py = y + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/**
 * A cached soft light sprite per colour, drawn additively wherever something in the world
 * should actually illuminate the floor around it.
 *
 * Built once per colour and reused: `createRadialGradient` allocates, and a room full of
 * bullets would otherwise build a fresh gradient object for every light every frame.
 * @type {Map<string, HTMLCanvasElement>}
 */
const lightSprites = new Map();
const LIGHT_SPRITE_SIZE = 128;

/** @param {string} color @returns {HTMLCanvasElement|null} */
function lightSprite(color) {
  let sprite = lightSprites.get(color);
  if (sprite) return sprite;

  sprite = document.createElement("canvas");
  sprite.width = LIGHT_SPRITE_SIZE;
  sprite.height = LIGHT_SPRITE_SIZE;
  const sctx = sprite.getContext("2d");
  if (!sctx) return null;

  const half = LIGHT_SPRITE_SIZE / 2;
  const gradient = sctx.createRadialGradient(half, half, 0, half, half, half);
  // A steep falloff: a light should read as a source with a hot centre, not a flat disc.
  gradient.addColorStop(0, hexToRgba(color, 0.95));
  gradient.addColorStop(0.35, hexToRgba(color, 0.28));
  gradient.addColorStop(1, hexToRgba(color, 0));
  sctx.fillStyle = gradient;
  sctx.fillRect(0, 0, LIGHT_SPRITE_SIZE, LIGHT_SPRITE_SIZE);

  lightSprites.set(color, sprite);
  return sprite;
}

/** Accepts `#rrggbb` or an `rgb()` string and returns it at the given alpha. */
function hexToRgba(color, alpha) {
  if (color.startsWith("rgb")) {
    const nums = color.replace(/[^\d,]/g, "").split(",");
    return `rgba(${nums[0]}, ${nums[1]}, ${nums[2]}, ${alpha})`;
  }
  const v = parseInt(color.slice(1), 16);
  return `rgba(${(v >> 16) & 255}, ${(v >> 8) & 255}, ${v & 255}, ${alpha})`;
}

/**
 * Paints one light onto the floor. The caller is expected to have already switched the
 * context into `lighter`, so a whole pass of lights costs one composite change rather than
 * one per light.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x @param {number} y @param {number} radius
 * @param {string} color @param {number} intensity
 */
export function drawLight(ctx, x, y, radius, color, intensity) {
  const sprite = lightSprite(color);
  if (!sprite) return;
  ctx.globalAlpha = intensity;
  ctx.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
}

/**
 * How each polygon-based silhouette is built. Kept as data so the hull, the edge and the
 * inner detail all derive from one description instead of three parallel switch statements.
 * @type {Record<string, {sides:number, scale:number, turn:number}>}
 */
const POLY_SHAPES = {
  triangle: { sides: 3, scale: 1.25, turn: 0 },
  diamond: { sides: 4, scale: 1.3, turn: Math.PI / 4 },
  pentagon: { sides: 5, scale: 1.2, turn: -Math.PI / 2 },
  hexagon: { sides: 6, scale: 1.15, turn: 0 },
  square: { sides: 4, scale: 1.414, turn: Math.PI / 4 },
};

/** @param {string} shape @returns {number} how many edges this silhouette breaks into */
export function shapeSides(shape) {
  if (shape === "ufo") return 8;
  if (shape === "maw") return 6;
  if (shape === "cross") return 12;
  if (shape === "magnet") return 6;
  return POLY_SHAPES[shape]?.sides ?? 4;
}

/**
 * Dispatches to the right silhouette for an enemy shape key.
 *
 * Every shape is built the same way: a dark hull, a bright edge, and — on anything big enough
 * to carry it — a smaller echo of its own outline inside plus a lit core. A single flat fill
 * reads as a coloured blob; the same silhouette with an edge and an interior reads as a
 * machine, at no cost to how instantly recognisable it is at a glance.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} shape
 * @param {number} x @param {number} y @param {number} size
 * @param {string} color @param {number} [rotation]
 * @param {boolean} [solid] flat single-colour fill, used for the white hit flash where the
 *   whole point is that the internal structure momentarily disappears
 */
export function drawShape(ctx, shape, x, y, size, color, rotation = 0, solid = false) {
  const hull = solid ? color : lerpColor(color, "#05060a", 0.74);
  const edge = solid ? color : lerpColor(color, "#ffffff", 0.28);
  const line = clamp(size * 0.2, 0.9, 2.4);
  const detailed = !solid && size >= 7;

  const poly = POLY_SHAPES[shape];
  if (poly) {
    const radius = size * poly.scale;
    const turn = rotation + poly.turn;
    tracePolygon(ctx, x, y, radius, poly.sides, turn);
    ctx.fillStyle = hull;
    ctx.fill();
    if (!solid) {
      ctx.strokeStyle = edge;
      ctx.lineWidth = line;
      ctx.stroke();
    }
    if (detailed) {
      tracePolygon(ctx, x, y, radius * 0.52, poly.sides, turn);
      ctx.strokeStyle = color;
      ctx.lineWidth = line * 0.7;
      ctx.stroke();
      circle(ctx, x, y, size * 0.17, edge);
    }
    return;
  }

  switch (shape) {
    case "ufo": {
      // The classic arcade mystery-ship silhouette: a flattened saucer body with a bridge
      // dome riding its top edge, rather than a plain ellipse.
      const bodyW = size * 1.7;
      const bodyH = size * 0.62;
      const domeR = size * 0.62;

      ctx.save();
      ctx.translate(x, y);
      // Turned 90° left from its aim: the saucer reads as itself face-on rather than
      // side-on, whichever way it happens to be facing.
      ctx.rotate(rotation - Math.PI / 2);

      ctx.beginPath();
      ctx.ellipse(0, size * 0.12, bodyW, bodyH, 0, 0, TAU);
      ctx.fillStyle = hull;
      ctx.fill();
      if (!solid) {
        ctx.strokeStyle = edge;
        ctx.lineWidth = line;
        ctx.stroke();
        // A hull seam running the length of the saucer, so its bulk has some scale to it.
        ctx.beginPath();
        ctx.ellipse(0, size * 0.12, bodyW * 0.62, bodyH * 0.5, 0, 0, TAU);
        ctx.strokeStyle = color;
        ctx.lineWidth = line * 0.6;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(0, -size * 0.22, domeR, Math.PI, 0);
      ctx.closePath();
      ctx.fillStyle = hull;
      ctx.fill();
      if (!solid) {
        ctx.strokeStyle = edge;
        ctx.lineWidth = line;
        ctx.stroke();
      }

      // Three running lights along the saucer's leading edge.
      ctx.fillStyle = solid ? color : "rgba(255, 255, 255, 0.9)";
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
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rotation);
      ctx.beginPath();
      ctx.moveTo(-arm, -size);
      ctx.lineTo(arm, -size);
      ctx.lineTo(arm, -arm);
      ctx.lineTo(size, -arm);
      ctx.lineTo(size, arm);
      ctx.lineTo(arm, arm);
      ctx.lineTo(arm, size);
      ctx.lineTo(-arm, size);
      ctx.lineTo(-arm, arm);
      ctx.lineTo(-size, arm);
      ctx.lineTo(-size, -arm);
      ctx.lineTo(-arm, -arm);
      ctx.closePath();
      ctx.fillStyle = hull;
      ctx.fill();
      if (!solid) {
        ctx.strokeStyle = edge;
        ctx.lineWidth = line;
        ctx.stroke();
        circle(ctx, 0, 0, size * 0.26, color);
      }
      ctx.restore();
      break;
    }
    case "bee": {
      // A striped oval body with a pair of blurred wings beating either side of it. The wing
      // beat runs off the wall clock rather than any game state: it is fast enough that it
      // reads as a blur regardless, and nothing about it feeds the simulation.
      const beat = Math.sin(performance.now() * 0.045 + x) * 0.5 + 0.5;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rotation);

      if (!solid) {
        // Wings: translucent ovals that flatten and swell on the beat.
        ctx.fillStyle = "rgba(220, 240, 255, 0.5)";
        for (const side of [-1, 1]) {
          ctx.beginPath();
          ctx.ellipse(
            -size * 0.1,
            side * size * 0.85,
            size * 0.85,
            size * (0.3 + beat * 0.34),
            side * 0.5,
            0,
            TAU,
          );
          ctx.fill();
        }
      }

      // Body.
      ctx.beginPath();
      ctx.ellipse(0, 0, size * 1.25, size * 0.8, 0, 0, TAU);
      ctx.fillStyle = color;
      ctx.fill();

      if (!solid) {
        // Abdomen stripes, clipped to the body so they never run off its edge.
        ctx.save();
        ctx.clip();
        ctx.fillStyle = "rgba(20, 12, 0, 0.85)";
        for (const bx of [-0.15, 0.4, 0.9]) {
          ctx.fillRect(size * bx, -size, size * 0.3, size * 2);
        }
        ctx.restore();
        // A pale head at the front, so it has a direction of travel.
        circle(ctx, size * 1.05, 0, size * 0.34, lerpColor(color, "#ffffff", 0.5));
      }
      ctx.restore();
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
      ctx.fillStyle = hull;
      ctx.fill();
      if (!solid) {
        ctx.strokeStyle = edge;
        ctx.lineWidth = line;
        ctx.stroke();
        // A single eye, set back from the mouth so the wedge still reads as the front.
        circle(
          ctx,
          x - Math.cos(rotation) * size * 0.35,
          y - Math.sin(rotation) * size * 0.35,
          size * 0.2,
          edge,
        );
      }
      break;
    }
    case "circle": {
      // A plain ball — the snake's own body segments are nothing but these, chained together.
      ctx.beginPath();
      ctx.arc(x, y, size, 0, TAU);
      ctx.fillStyle = hull;
      ctx.fill();
      if (!solid) {
        ctx.strokeStyle = edge;
        ctx.lineWidth = line;
        ctx.stroke();
        circle(ctx, x, y, size * 0.4, color);
      }
      break;
    }
    case "magnet": {
      // A real horseshoe magnet: a U-shaped body with red and blue tipped poles at the open
      // end — the mouth itself, not the hull's back, faces `rotation`, so the tips are
      // whatever's actually being pulled (the chainer keeps `facing` aimed at its target the
      // whole time it's watching, charging or latched — see the "chainer" behaviour).
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rotation);
      const outerR = size * 1.05;
      const innerR = size * 0.55;
      const gap = 0.95; // half-angle of the open mouth, in radians

      ctx.beginPath();
      ctx.arc(0, 0, outerR, gap, TAU - gap);
      ctx.arc(0, 0, innerR, TAU - gap, gap, true);
      ctx.closePath();
      ctx.fillStyle = hull;
      ctx.fill();
      if (!solid) {
        ctx.strokeStyle = edge;
        ctx.lineWidth = line;
        ctx.stroke();
      }

      // The two pole tips, one red one blue, at the open end of the U.
      if (!solid) {
        const tipR = (outerR + innerR) / 2;
        const tipSize = (outerR - innerR) * 0.6;
        for (const side of [-1, 1]) {
          const a = side > 0 ? gap : -gap;
          circle(ctx, Math.cos(a) * tipR, Math.sin(a) * tipR, tipSize, side > 0 ? "#ff4d4d" : "#4d8cff");
        }
      }
      ctx.restore();
      break;
    }
    default:
      drawShape(ctx, "square", x, y, size, color, rotation, solid);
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
