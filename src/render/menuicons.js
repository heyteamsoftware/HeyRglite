/**
 * The main menu's own section icons, drawn from the same primitives as the rest of the game
 * rather than shipped as an icon font or a sprite sheet — same reasoning as portraits.js and
 * player_render.js: there are no external assets in this project, and an icon that is drawn
 * scales cleanly to whatever size the tile happens to be.
 *
 * Every icon is authored in a 24-unit box centred on (0, 0), so `drawMenuIcon` can scale one
 * set of coordinates to any tile size without each icon needing to know its own.
 */

/** The box every icon below is drawn in, before scaling. */
const ICON_BOX = 24;

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} kind one of the ICONS keys below
 * @param {number} size the drawn icon's width/height in device-independent pixels
 * @param {string} color
 */
export function drawMenuIcon(ctx, kind, size, color) {
  const draw = ICONS[kind];
  if (!draw) return;
  ctx.save();
  ctx.scale(size / ICON_BOX, size / ICON_BOX);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  draw(ctx);
  ctx.restore();
}

/** @param {CanvasRenderingContext2D} ctx @param {number} cx @param {number} cy @param {number} r */
function dot(ctx, cx, cy, r) {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * One pilot bust: a helmet dome over a pair of shoulders. The shared building block for both
 * the crew icon and the single-pilot login icon below.
 * @param {CanvasRenderingContext2D} ctx @param {number} cx @param {number} cy @param {number} scale
 */
function bust(ctx, cx, cy, scale) {
  dot(ctx, cx, cy - 3 * scale, 3.1 * scale);
  ctx.beginPath();
  ctx.moveTo(cx - 5 * scale, cy + 5 * scale);
  ctx.quadraticCurveTo(cx, cy - 0.5 * scale, cx + 5 * scale, cy + 5 * scale);
  ctx.closePath();
  ctx.fill();
}

/** @type {Record<string, (ctx: CanvasRenderingContext2D) => void>} */
const ICONS = {
  /** Classes: a crew of three, the one in front reading as the pick. */
  classes(ctx) {
    ctx.globalAlpha = 0.45;
    bust(ctx, -6, -1, 0.72);
    bust(ctx, 6, -1, 0.72);
    ctx.globalAlpha = 1;
    bust(ctx, 0, 2, 1);
  },

  /** Codex: an open book, its two leaves meeting at the spine. */
  codex(ctx) {
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(0, -7);
      ctx.lineTo(side * 9, -5);
      ctx.lineTo(side * 9, 7);
      ctx.lineTo(0, 5);
      ctx.closePath();
      ctx.stroke();
    }
    // A couple of text lines per leaf, so it reads as a book rather than an envelope.
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1.2;
    for (const side of [-1, 1]) {
      for (const y of [-1.5, 1.5]) {
        ctx.beginPath();
        ctx.moveTo(side * 2.5, y);
        ctx.lineTo(side * 7, y - side * 0.4);
        ctx.stroke();
      }
    }
  },

  /** Soundtrack: a beamed pair of notes. */
  jukebox(ctx) {
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(-3, 5);
    ctx.lineTo(-3, -6);
    ctx.lineTo(8, -8);
    ctx.lineTo(8, 3);
    ctx.stroke();
    dot(ctx, -5.5, 5, 2.6);
    dot(ctx, 5.5, 3, 2.6);
  },

  /** Leaderboard: a three-step podium, tallest in the middle. */
  leaderboard(ctx) {
    const bars = [
      [-8.5, 0, 5.5],
      [-2.75, -5, 5.5],
      [3, -2.5, 5.5],
    ];
    for (const [x, top, w] of bars) {
      ctx.globalAlpha = top === -5 ? 1 : 0.55;
      ctx.fillRect(x, top, w, 8 - top);
    }
  },

  /** Settings: a toothed ring. */
  settings(ctx) {
    const teeth = 8;
    ctx.lineWidth = 2.4;
    for (let i = 0; i < teeth; i++) {
      const angle = (i / teeth) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(angle) * 5.5, Math.sin(angle) * 5.5);
      ctx.lineTo(Math.cos(angle) * 8.5, Math.sin(angle) * 8.5);
      ctx.stroke();
    }
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 4.6, 0, Math.PI * 2);
    ctx.stroke();
  },

  /** The signed-in pilot. */
  login(ctx) {
    bust(ctx, 0, 1, 1.15);
  },
};
