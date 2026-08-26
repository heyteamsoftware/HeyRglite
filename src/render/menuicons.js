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

  /** Codex ability categories, one glyph each — see cat_* below for what they stand in for. */

  /** Offense: a crosshair. */
  cat_offense(ctx) {
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, 6, 0, Math.PI * 2);
    ctx.stroke();
    for (const [x1, y1, x2, y2] of [
      [0, -9, 0, -4],
      [0, 4, 0, 9],
      [-9, 0, -4, 0],
      [4, 0, 9, 0],
    ]) {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    dot(ctx, 0, 0, 1.6);
  },

  /** Pattern: a fan of shots diverging from one muzzle. */
  cat_pattern(ctx) {
    ctx.lineWidth = 1.8;
    for (const angle of [-0.55, 0, 0.55]) {
      ctx.beginPath();
      ctx.moveTo(0, 8);
      ctx.lineTo(Math.sin(angle) * 8, 8 - Math.cos(angle) * 15);
      ctx.stroke();
    }
  },

  /** Elemental: a flame. */
  cat_elemental(ctx) {
    ctx.beginPath();
    ctx.moveTo(0, 9);
    ctx.quadraticCurveTo(-7, 3, -3, -4);
    ctx.quadraticCurveTo(-3, 0, 0, -2);
    ctx.quadraticCurveTo(0, -7, 4, -9);
    ctx.quadraticCurveTo(2, -2, 6, 1);
    ctx.quadraticCurveTo(8, 6, 0, 9);
    ctx.closePath();
    ctx.fill();
  },

  /** Defense: a shield. */
  cat_defense(ctx) {
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(7, -5.5);
    ctx.lineTo(7, 1);
    ctx.quadraticCurveTo(7, 7, 0, 9.5);
    ctx.quadraticCurveTo(-7, 7, -7, 1);
    ctx.lineTo(-7, -5.5);
    ctx.closePath();
    ctx.lineWidth = 1.8;
    ctx.stroke();
  },

  /** Utility: a wrench. */
  cat_utility(ctx) {
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-6, 7);
    ctx.lineTo(3, -2);
    ctx.stroke();
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(-7.5, 8.5, 3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(6, -5, 4, Math.PI * 0.15, Math.PI * 1.35);
    ctx.stroke();
  },

  /** Summon: a small drone, a diamond hull with one eye. */
  cat_summon(ctx) {
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(7, 0);
    ctx.lineTo(0, 8);
    ctx.lineTo(-7, 0);
    ctx.closePath();
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.globalAlpha = 0.7;
    dot(ctx, 0, 0, 2);
    ctx.globalAlpha = 1;
  },

  /** Mutation: a spiral, standing in for something reshaping itself. */
  cat_mutation(ctx) {
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    let a = 0;
    let r = 1;
    ctx.moveTo(0, 0);
    for (let i = 0; i < 60; i++) {
      a += 0.35;
      r += 0.15;
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.stroke();
  },

  /** Legendary: a five-point star. */
  cat_legendary(ctx) {
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const outerAngle = -Math.PI / 2 + (i / 5) * Math.PI * 2;
      const innerAngle = outerAngle + Math.PI / 5;
      const ox = Math.cos(outerAngle) * 9;
      const oy = Math.sin(outerAngle) * 9;
      const ix = Math.cos(innerAngle) * 3.6;
      const iy = Math.sin(innerAngle) * 3.6;
      if (i === 0) ctx.moveTo(ox, oy);
      else ctx.lineTo(ox, oy);
      ctx.lineTo(ix, iy);
    }
    ctx.closePath();
    ctx.fill();
  },

  /** Chaos: a jagged, unpredictable zigzag. */
  cat_chaos(ctx) {
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-8, 6);
    ctx.lineTo(-3, -7);
    ctx.lineTo(1, 2);
    ctx.lineTo(5, -8);
    ctx.lineTo(8, 5);
    ctx.stroke();
  },

  /** Companion: two small wingmen, side by side. */
  cat_companion(ctx) {
    bust(ctx, -5, 0, 0.75);
    bust(ctx, 5, 0, 0.75);
  },

  /** Arsenal: a missile, nose up. */
  cat_arsenal(ctx) {
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(3, -1);
    ctx.lineTo(3, 6);
    ctx.lineTo(-3, 6);
    ctx.lineTo(-3, -1);
    ctx.closePath();
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-3, 6);
    ctx.lineTo(-6, 9);
    ctx.moveTo(3, 6);
    ctx.lineTo(6, 9);
    ctx.stroke();
  },

  /** Panic: an alert triangle. */
  cat_panic(ctx) {
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(8, 8);
    ctx.lineTo(-8, 8);
    ctx.closePath();
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(0, -3);
    ctx.lineTo(0, 2.5);
    ctx.stroke();
    dot(ctx, 0, 5.5, 1.3);
  },
};
