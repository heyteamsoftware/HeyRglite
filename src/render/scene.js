/**
 * Scene renderer. Reads the game state and draws it; it never modifies anything.
 *
 * All positions are interpolated between the previous and current logic step using the
 * loop's alpha, so movement is smooth even though logic runs at a fixed 60 Hz.
 */

import { viewport } from "../core/viewport.js";
import { input, joystickHome, joystickRadius } from "../core/input.js";
import { lerp, clamp, TAU } from "../core/math.js";

/** How far the dasher's wind-up preview line reaches. Matches its actual travel distance. */
const DASH_PREVIEW_LENGTH = 230;

/** Behaviours that actually fire at the player, and so get a tracking turret drawn on them. */
const TURRET_BEHAVIORS = new Set(["keepDistance", "orbit", "turret", "sentry", "mothership"]);

/**
 * One or two small barrels riding an enemy's body, tracking `aimAngle` independently of
 * whatever the body itself is doing. A pair sits side by side rather than doubled up, so two
 * turrets actually reads as two guns rather than one drawn twice in the same spot.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x @param {number} y @param {number} aimAngle @param {number} size
 * @param {number} count 1 or 2
 * @param {boolean} [embedded] the mothership/cruiser variant: smaller, and sunk into the hull
 *   rather than sitting out on a lateral offset the way a lone enemy's does.
 * @param {number} [mountAngle] the hull-fixed axis the mount(s) sit along, when this differs
 *   from `aimAngle` — the mothership's belly mount never itself turns, only the barrel does.
 * @param {number} [lengthScale] shortens the barrel further than `embedded` already does.
 */
function drawTurrets(
  ctx,
  x,
  y,
  aimAngle,
  size,
  count,
  embedded = false,
  mountAngle = aimAngle,
  lengthScale = 1,
) {
  const scale = (embedded ? 0.55 : 1) * lengthScale;
  // The embedded variant reads better with a stubbier barrel and a chunkier ball joint —
  // a short stub poking out of a fat socket, rather than a scaled-down copy of a lone
  // enemy's own long, thin barrel.
  const length = size * (embedded ? 0.85 : 1.5) * scale;
  const width = size * 0.3 * scale;
  const ballRadius = size * (embedded ? 0.5 : 0.32) * scale;
  const lateral = count === 2 ? size * (embedded ? 0.3 : 0.45) : 0;
  const perpX = -Math.sin(mountAngle);
  const perpY = Math.cos(mountAngle);

  const offsets = count === 2 ? [-1, 1] : [0];
  for (const side of offsets) {
    const bx = x + perpX * lateral * side;
    const by = y + perpY * lateral * side;
    if (embedded) circle(ctx, bx, by, size * 0.55 * scale, "#1c2419");
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(aimAngle);
    ctx.fillStyle = "#d8e8c8";
    ctx.fillRect(0, -width / 2, length, width);
    ctx.restore();
    circle(ctx, bx, by, ballRadius, "#3a4a2e");
  }
}
import { COLORS } from "../data/balance.js";
import { arena } from "../game/arena.js";
import { enemies } from "../game/enemies.js";
import { playerShots, enemyShots } from "../game/projectiles.js";
import { pickups } from "../game/pickups.js";
import { missiles } from "../game/missiles.js";
import { asteroids } from "../game/asteroids.js";
import { pedestalAvailable, TRANSITION_TIME } from "../game/run.js";
import { MOTHERSHIP_TITAN_WARP_DELAY } from "../game/room.js";
import { CRUISER_DEPART_DURATION } from "../game/cruiser.js";
import { RARITY_COLORS } from "../data/abilities.js";
import { rhythm, currentBpm } from "../core/rhythm.js";
import { drawHitRipples, smoke } from "./effects.js";
import {
  square,
  circle,
  ring,
  strokeRect,
  text,
  drawShape,
  polygon,
  withGlow,
  lerpColor,
  fontString,
} from "./draw.js";
import { drawPlayerBody } from "./player_render.js";
import { drawBoss } from "./boss_render.js";

/**
 * @param {import('../game/run.js').Run} run
 * @param {number} alpha interpolation factor between the last two logic steps
 * @param {string} [hint] contextual tutorial line
 */
export function renderScene(run, alpha, hint) {
  const ctx = viewport.ctx;

  // Each floor tints its walls and ground, so progress is visible without a single word.
  const theme = run.room?.floor;
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, viewport.width, viewport.height);
  drawStarfield(ctx, run.time);
  ctx.fillStyle = theme?.floorColor ?? COLORS.floor;
  ctx.fillRect(arena.left, arena.top, arena.width, arena.height);
  if (theme && run.room) drawBackgroundPlanet(ctx, theme, run.room.roomIndex, run.time);
  drawFloorGrid(ctx, run.time);
  drawHitRipples(ctx);

  // The walls breathe with the beat. Kept to a brightness change on a line that is already
  // there: anything that added area or moved would compete with enemy bullets for attention,
  // and legibility of the fight outranks atmosphere every time.
  const wallPulse = 1.6 + rhythm.pulse * 2.2;
  strokeRect(
    ctx,
    arena.left,
    arena.top,
    arena.width,
    arena.height,
    theme?.tint ?? COLORS.wall,
    wallPulse,
  );

  if (run.room && run.room.alarmTime > 0) drawEliteAlarm(ctx, run.room, run.time);
  if (run.room) drawDoors(ctx, run.room, run.time);
  drawJoystick(ctx);
  // The boss is drawn under the bullets and enemies, since it is the backdrop of its fight.
  if (run.room?.boss) drawBoss(ctx, run.room.boss, run.time);
  if (run.room) drawPedestals(ctx, run, run.time);
  drawPickups(ctx, alpha, run.time);
  drawProjectiles(ctx, alpha, run.time);
  drawMissiles(ctx, alpha);
  drawAsteroids(ctx);
  if (run.room?.cruiser?.alive) drawCruiser(ctx, run.room.cruiser);
  if (run.allySquad.active) drawAllySquad(ctx, run.allySquad, run.time);
  if (run.room) drawTitanWarp(ctx, run.room);

  // Drawn under the enemies and the player rather than over everything: the tutorial's own
  // text used to sit on top of an enemy standing in front of it, which read as broken.
  if (hint) {
    if (run.tutorial) drawTutorialHint(ctx, hint, viewport.height * 0.4);
    else text(ctx, hint, viewport.width / 2, arena.top - 22, 13, COLORS.muted);
  }
  // The kill counter gets the same big, centred treatment as the instructions — stacked
  // below them so both can be on screen together without overlapping.
  if (run.tutorial && run.tutorialState && run.tutorialState.phase !== "move") {
    const y = hint ? viewport.height * 0.4 + 46 : viewport.height * 0.4;
    drawTutorialHint(ctx, `${run.tutorialState.kills}/10`, y);
  }

  drawEnemies(ctx, alpha);
  drawSummons(ctx, run);
  drawPlayer(ctx, run, alpha, run.time);
  if (run.transition > 0) drawRoomTransition(ctx, run);
}

/**
 * The tutorial's own instructions and kill counter: big, centred, impossible to miss over the
 * middle of the fight — unlike the small first-run hint every other room uses, this one has to
 * be readable at arm's length while actually dodging.
 * @param {CanvasRenderingContext2D} ctx @param {string} label @param {number} y
 */
function drawTutorialHint(ctx, label, y) {
  const x = viewport.width / 2;
  const size = 24;
  // A long instruction is split onto its own lines with "\n" rather than left to run off the
  // screen edge — this font in particular runs wide enough that "Arrastra el dedo para
  // moverte" no longer fits the phone's width on one line.
  const lines = label.split("\n");
  const lineHeight = size * 1.15;

  ctx.font = fontString("700", size);
  const width = Math.max(...lines.map((line) => ctx.measureText(line).width));
  const blockHeight = lineHeight * lines.length;
  const top = y - blockHeight / 2;

  ctx.save();
  ctx.fillStyle = "rgba(5, 6, 10, 0.72)";
  ctx.fillRect(x - width / 2 - 18, top - size * 0.35, width + 36, blockHeight + size * 0.7);
  ctx.restore();

  withGlow(ctx, "rgba(255, 255, 255, 0.55)", 10, () => {
    lines.forEach((line, i) => {
      text(ctx, line, x, top + lineHeight * (i + 0.5), size, "#ffffff");
    });
  });
}

/**
 * The beat between rooms: a lightspeed dash forward, stars streaking past, closing to a
 * white flash right as the next room actually loads — so the room change reads as the
 * player jumping to it, not as a screen simply swapping out from under them.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/run.js').Run} run
 */
function drawRoomTransition(ctx, run) {
  const progress = clamp(1 - run.transition / TRANSITION_TIME, 0, 1);
  const px = run.player.x;
  const py = run.player.y;

  ctx.save();
  ctx.beginPath();
  ctx.rect(arena.left, arena.top, arena.width, arena.height);
  ctx.clip();

  // Streaks radiate from the player and rush outward, exactly like a hyperspace jump — each
  // one fixed to its own angle (a cheap deterministic hash, not the seeded Rng, since this is
  // presentation only) so the field holds together frame to frame instead of sparkling.
  const streakCount = 40;
  const reach = Math.max(arena.width, arena.height);
  ctx.strokeStyle = "rgba(200, 230, 255, 0.8)";
  ctx.lineWidth = 2;
  for (let i = 0; i < streakCount; i++) {
    const angle = (i / streakCount) * TAU + Math.sin(i * 12.9898) * 0.15;
    const start = reach * 0.05 * progress;
    const end = reach * progress * progress * (0.4 + 0.6 * ((i % 5) / 5));
    if (end <= start) continue;
    ctx.globalAlpha = (1 - progress) * 0.7;
    ctx.beginPath();
    ctx.moveTo(px + Math.cos(angle) * start, py + Math.sin(angle) * start);
    ctx.lineTo(px + Math.cos(angle) * end, py + Math.sin(angle) * end);
    ctx.stroke();
  }

  // The flash closes the jump out: a fast ramp to white right at the end, so the cut to the
  // next room lands on a bright frame instead of a bare screen swap.
  ctx.globalAlpha = Math.pow(progress, 3);
  ctx.fillStyle = "#eaf4ff";
  ctx.fillRect(arena.left, arena.top, arena.width, arena.height);
  ctx.restore();
}

/** Seconds the banner text spends flying in, holding, then flying back out. */
const ANNOUNCE_IN = 0.4;
const ANNOUNCE_HOLD = 1.4;
const ANNOUNCE_OUT = 0.4;
const ANNOUNCE_TOTAL = ANNOUNCE_IN + ANNOUNCE_HOLD + ANNOUNCE_OUT;

/**
 * A room's name, announced the same way the room transition already reads as a jump: it
 * rushes in out of a hyperspace streak, holds long enough to actually read, then rushes back
 * out through the same streak in reverse — never a plain fade, always a passage.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} label
 * @param {number} elapsed seconds since the announcement started
 */
export function drawRoomAnnouncement(ctx, label, elapsed) {
  if (!label || elapsed < 0 || elapsed > ANNOUNCE_TOTAL) return;

  const x = viewport.width / 2;
  const y = viewport.height * 0.32;
  const size = 34;

  // `streak` is 1 at the start of the "in" leg and the end of the "out" leg (full-length,
  // just arrived or about to leave) and 0 through the hold — the same shape covers both legs
  // by mirroring progress around the middle of the animation.
  let alpha, scale, streak;
  if (elapsed < ANNOUNCE_IN) {
    const t = elapsed / ANNOUNCE_IN;
    alpha = t;
    scale = 2.6 - 1.6 * t;
    streak = 1 - t;
  } else if (elapsed > ANNOUNCE_TOTAL - ANNOUNCE_OUT) {
    const t = (elapsed - (ANNOUNCE_TOTAL - ANNOUNCE_OUT)) / ANNOUNCE_OUT;
    alpha = 1 - t;
    scale = 1 + 1.6 * t;
    streak = t;
  } else {
    alpha = 1;
    scale = 1;
    streak = 0;
  }

  ctx.save();
  ctx.globalAlpha = alpha;

  // The hyperspace streak: short radiating lines through the text, longest exactly when it is
  // still arriving or already leaving, gone entirely during the hold.
  if (streak > 0) {
    const streakCount = 20;
    const reach = 90 + streak * 220;
    ctx.strokeStyle = "rgba(220, 235, 255, 0.85)";
    ctx.lineWidth = 2;
    for (let i = 0; i < streakCount; i++) {
      const angle = (i / streakCount) * TAU + Math.sin(i * 12.9898) * 0.2;
      const start = reach * 0.15;
      const end = reach;
      ctx.globalAlpha = alpha * streak * 0.7;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(angle) * start, y + Math.sin(angle) * start);
      ctx.lineTo(x + Math.cos(angle) * end, y + Math.sin(angle) * end);
      ctx.stroke();
    }
    ctx.globalAlpha = alpha;
  }

  ctx.translate(x, y);
  ctx.scale(scale, scale);
  withGlow(ctx, "rgba(255, 255, 255, 0.6)", 14, () => {
    text(ctx, label, 0, 0, size, "#ffffff");
  });
  ctx.restore();
}

/**
 * The swarm room's titan arriving: streaks converge in from both edges of the arena toward
 * where it's about to appear, tightening and brightening as its timer counts down, closing on
 * a flash right as it actually spawns — the same "passage" language as the room-announcement
 * banner and the room transition, scaled up to something arriving, not just being announced.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/room.js').Room} room
 */
function drawTitanWarp(ctx, room) {
  const incoming = room.mothershipSpawns.find((s) => s.enemyId === "mothershipTitan");
  if (!incoming) return;

  const progress = clamp(1 - incoming.timer / MOTHERSHIP_TITAN_WARP_DELAY, 0, 1);
  const x = incoming.x;
  const y = incoming.y;

  ctx.save();
  ctx.beginPath();
  ctx.rect(arena.left, arena.top, arena.width, arena.height);
  ctx.clip();

  const streakCount = 30;
  const halfWidth = arena.width * 0.6;
  ctx.strokeStyle = "rgba(255, 90, 130, 0.85)";
  ctx.lineWidth = 3;
  for (let i = 0; i < streakCount; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const lane = ((i / streakCount) * 0.9 + 0.05) * halfWidth;
    const originX = x + side * lane;
    const originY = y - 40 - (i % 5) * 14;
    // Each streak closes in from its own lane toward the arrival point, faster the closer
    // progress gets to 1 — a converging field rather than a uniform slide.
    const t = clamp(progress * (1.2 - (i % 4) * 0.08), 0, 1);
    const px = lerp(originX, x, t * t);
    const py = lerp(originY, y, t * t);
    ctx.globalAlpha = 0.15 + 0.55 * t;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px + (x - px) * 0.25, py + (y - py) * 0.25);
    ctx.stroke();
  }

  // The flash: closes the warp out right as the titan actually spawns.
  ctx.globalAlpha = Math.pow(progress, 6);
  ctx.fillStyle = "#ffe6ee";
  ctx.fillRect(arena.left, arena.top, arena.width, arena.height);

  ctx.restore();
}

/** Baseline forward-flight speed at 120 BPM, in grid units per second. */
const GRID_FLIGHT_SPEED = 70;

/**
 * Faint grid so motion reads against the background. The horizontal lines scroll toward the
 * player at a speed tied to the current track's tempo, so the floor reads as flying forward
 * beneath the ship rather than sitting still — faster music, faster flight. The vertical
 * lines stay put, which is what keeps it reading as a floor and not a sideways scroller.
 * @param {CanvasRenderingContext2D} ctx @param {number} time
 */
function drawFloorGrid(ctx, time) {
  const spacing = 40;
  ctx.save();
  ctx.beginPath();
  ctx.rect(arena.left, arena.top, arena.width, arena.height);
  ctx.clip();
  // The grid brightens on the beat. A tiny range on purpose: a strong flash on a full-screen
  // element would be exhausting over a twenty-minute run.
  ctx.strokeStyle = `rgba(77, 226, 255, ${(0.045 + rhythm.pulse * 0.05).toFixed(3)})`;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = arena.left; x <= arena.right; x += spacing) {
    ctx.moveTo(x, arena.top);
    ctx.lineTo(x, arena.bottom);
  }
  const speed = ((currentBpm() || 120) / 120) * GRID_FLIGHT_SPEED;
  const scroll = (time * speed) % spacing;
  for (let y = arena.top - spacing + scroll; y <= arena.bottom; y += spacing) {
    ctx.moveTo(arena.left, y);
    ctx.lineTo(arena.right, y);
  }
  ctx.stroke();
  ctx.restore();
}

/** Lazily-built starfield, positions fixed so stars don't jump between frames. */
/** @type {{x:number, y:number, size:number, speed:number, twinkle:number}[]|null} */
let stars = null;

/** Deterministic pseudo-random generator, seeded once — this is presentation only, never fed into the simulation, so it does not need the run's own seeded Rng. */
function buildStars() {
  const list = [];
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return (seed % 1000) / 1000;
  };
  const COUNT = 70;
  for (let i = 0; i < COUNT; i++) {
    list.push({
      x: rand(),
      y: rand(),
      size: 0.6 + rand() * 1.3,
      speed: 6 + rand() * 16,
      twinkle: rand() * TAU,
    });
  }
  return list;
}

/**
 * A very faint field of drifting stars behind the play area — the "flying through space"
 * backdrop the floor grid's forward motion implies. Kept subtle: low, twinkling opacity and
 * no colour beyond a cool white, since this is atmosphere, not something to read mid-fight.
 * @param {CanvasRenderingContext2D} ctx @param {number} time
 */
function drawStarfield(ctx, time) {
  if (!stars) stars = buildStars();
  ctx.save();
  ctx.fillStyle = "#dfe9ff";
  for (const star of stars) {
    const y = (((star.y * viewport.height + time * star.speed) % viewport.height) + viewport.height) % viewport.height;
    const x = star.x * viewport.width;
    ctx.globalAlpha = 0.08 + 0.05 * Math.sin(time * 0.8 + star.twinkle);
    ctx.beginPath();
    ctx.arc(x, y, star.size, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

/** @param {string} hex @param {number} alpha @returns {string} */
function hexToRgba(hex, alpha) {
  const v = parseInt(hex.slice(1), 16);
  const r = (v >> 16) & 255;
  const g = (v >> 8) & 255;
  const b = v & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * One muted, dusty tone per room — deliberately outside the enemy roster's palette. Every
 * enemy in the game is a saturated neon colour by design (see src/data/enemies.js), so these
 * are kept desaturated and clay-toned instead: even where a hue is nearby, nothing here could
 * ever be mistaken for a saturated neon threat up close.
 */
const PLANET_COLORS = [
  "#7fa8c9", // dusty blue
  "#c98f5f", // rust
  "#8f7fc9", // lavender grey
  "#6fae8f", // sage
  "#c97f9e", // dusty rose
  "#a89f6f", // olive
  "#5f8fc9", // steel blue
  "#c9a45f", // clay amber
  "#7f5fc9", // violet grey
  "#5fc9a4", // teal grey
  "#c9835f", // terracotta
  "#6f8fae", // slate blue
];

/**
 * A distant planet behind the grid — tucked half off one side of the arena and soft-edged (a
 * stack of fading rings rather than a hard circle) so it reads as backdrop, not as something
 * on the playfield. Side, height and colour all vary per individual room, from a combined
 * floor+room key, so no two rooms in a run share the same-looking backdrop.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../data/floors.js').FloorData} theme
 * @param {number} roomIndex
 * @param {number} time
 */
function drawBackgroundPlanet(ctx, theme, roomIndex, time) {
  const key = theme.index * 37 + roomIndex;
  const side = key % 2 === 0 ? 1 : -1;
  const radius = arena.height * 0.42;
  const color = PLANET_COLORS[key % PLANET_COLORS.length];

  // A continuous downward drift — the ship visibly travelling past it, not a painting sitting
  // still next to the arena — that loops back above the top once it exits the bottom, plus a
  // small side-to-side sway for an organic feel. Each room's own key offsets both, so no two
  // rooms ever show the same planet at the same point in its fall.
  const fallSpeed = 9;
  const fallRange = arena.height + radius * 4;
  const fallOffset = (time * fallSpeed + key * 97) % fallRange;
  const driftX = Math.sin(time * 0.09 + key) * 30;
  const cx = (side > 0 ? arena.right + radius * 0.25 : arena.left - radius * 0.25) + driftX;
  const cy = arena.top - radius * 2 + fallOffset;

  ctx.save();
  ctx.beginPath();
  ctx.rect(arena.left, arena.top, arena.width, arena.height);
  ctx.clip();

  // The blur: many concentric rings, each a little larger and fainter than the last, rather
  // than an actual canvas filter — cheap, and consistent across every WebView. Wider spacing
  // and a lower per-ring alpha than before spreads the same total haze over more distance,
  // reading as noticeably softer without darkening the core.
  for (let i = 14; i >= 1; i--) {
    ctx.globalAlpha = 0.028;
    ctx.fillStyle = hexToRgba(color, 1);
    ctx.beginPath();
    ctx.arc(cx, cy, radius * (1 + i * 0.09), 0, TAU);
    ctx.fill();
  }

  // The body itself, with a simple gradient so it reads as a sphere rather than a flat disc —
  // its own edges pulled down in opacity too, so it blends into the haze instead of stopping
  // at a hard rim.
  const gradient = ctx.createRadialGradient(
    cx - side * radius * 0.3,
    cy - radius * 0.3,
    radius * 0.05,
    cx,
    cy,
    radius,
  );
  gradient.addColorStop(0, hexToRgba(color, 0.75));
  gradient.addColorStop(0.7, hexToRgba(color, 0.4));
  gradient.addColorStop(1, hexToRgba(color, 0.12));
  ctx.globalAlpha = 1;
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, TAU);
  ctx.fill();

  ctx.restore();
}

/**
 * The élite room's security-alarm intro: a hard red pulse over the whole arena, fast enough
 * to read as a warning klaxon rather than the gentler beat-synced glows used everywhere else.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/room.js').Room} room
 * @param {number} time
 */
function drawEliteAlarm(ctx, room, time) {
  const strobe = 0.5 + 0.5 * Math.sin(time * 10);
  const fade = room.alarmTime / room.alarmDuration;
  ctx.save();
  ctx.globalAlpha = 0.16 + strobe * 0.22 * fade;
  ctx.fillStyle = "#ff2d3d";
  ctx.fillRect(arena.left, arena.top, arena.width, arena.height);
  ctx.restore();
  strokeRect(ctx, arena.left, arena.top, arena.width, arena.height, "#ff2d3d", 3 + strobe * 3);
}

/**
 * The exit, and nothing else. Spawn points are deliberately invisible: no door, no marker and
 * no warning — an enemy simply arrives.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/room.js').Room} room
 * @param {number} time
 */
function drawDoors(ctx, room, time) {
  const exit = room.exit;
  if (!exit.open) return;
  drawExitPortal(ctx, exit.x, exit.y, exit.color ?? "#5dffa0", time);
}

/**
 * A black hole where the exit used to be a door: a true-black void with a bright accretion
 * disk swirling around it, drawn in the exit's own colour so the room's identity survives the
 * redesign. It still breathes gently, the same cue the door used to give.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x @param {number} y @param {string} color @param {number} time
 */
function drawExitPortal(ctx, x, y, color, time) {
  const breathe = 0.85 + 0.15 * Math.sin(time * 4);
  const coreRadius = 14 * breathe;

  ctx.save();

  // The accretion disk: a few arcs at different radii, each rotating at its own rate so the
  // whole thing reads as swirling matter rather than a single spinning ring.
  for (let i = 0; i < 3; i++) {
    const radius = coreRadius + 8 + i * 7;
    const speed = 1.6 - i * 0.35;
    const start = time * speed + i * 2.1;
    ctx.globalAlpha = 0.5 - i * 0.12;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(x, y, radius, start, start + Math.PI * 1.1);
    ctx.stroke();
  }

  // Gravitational glow just outside the disk, soft enough to not compete with the void itself.
  const glow = ctx.createRadialGradient(x, y, coreRadius, x, y, coreRadius + 36);
  glow.addColorStop(0, `${color}55`);
  glow.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.globalAlpha = 0.8;
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(x, y, coreRadius + 36, 0, TAU);
  ctx.fill();

  // The void itself, on top of everything: true black, nothing shows through it.
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#000000";
  ctx.beginPath();
  ctx.arc(x, y, coreRadius, 0, TAU);
  ctx.fill();

  ctx.restore();
}

/** The joystick: an idle base at a fixed home when no finger is down, or the live stick
 *  wherever the current touch actually landed while one is. */
function drawJoystick(ctx) {
  const radius = joystickRadius();
  const pressed = input.active;
  const origin = pressed ? { x: input.originX, y: input.originY } : joystickHome();

  ring(ctx, origin.x, origin.y, radius, `rgba(77, 226, 255, ${pressed ? 0.18 : 0.08})`, 2);

  const knobX = pressed ? origin.x + input.x * radius * input.magnitude : origin.x;
  const knobY = pressed ? origin.y + input.y * radius * input.magnitude : origin.y;
  ring(ctx, knobX, knobY, radius * 0.28, `rgba(77, 226, 255, ${pressed ? 0.36 : 0.14})`, 2);
}

/**
 * Pedestals: what makes a treasure, shop, altar or rest room a room at all.
 *
 * Without these drawn, those rooms read as completely empty, because contact is the only
 * interface — there is nothing else on screen to tell the player anything is there.
 *
 * Each kind gets its own colour and its price written underneath, so the cost of stepping on
 * it is known *before* stepping on it. That matters most for the altar, which charges
 * maximum health.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/run.js').Run} run
 * @param {number} time
 */
function drawPedestals(ctx, run, time) {
  const room = run.room;
  if (!room) return;

  for (const item of room.pedestals) {
    // The same availability rule the game itself uses, so a pedestal never looks usable
    // when it is not, or dead when it is.
    const usable = pedestalAvailable(run, item);
    const style = PEDESTAL_STYLE[item.kind] ?? PEDESTAL_STYLE.ability;
    const isShop = item.kind === "shop";

    // Shop goods always keep their rarity colour, even when the player cannot afford them.
    // Greying them out would hide the rarity at exactly the moment it matters most: when
    // deciding whether this is worth saving up for. Affordability is carried by the price
    // instead.
    const baseColor = isShop ? (RARITY_COLORS[item.rarity] ?? style.color) : style.color;
    const color = usable || isShop ? baseColor : "#3a4759";
    const bob = usable ? Math.sin(time * 2.5 + item.x) * 2 : 0;
    const y = item.y + bob;

    // A ring on the floor marks the footprint the player has to step into.
    ring(ctx, item.x, item.y + 14, 20, `${color}55`, 1.5);

    if (item.taken) {
      // Spent pedestals stay visible but obviously used, so the room still reads as a room.
      ring(ctx, item.x, y, 11, "#2a3444", 2);
      continue;
    }

    withGlow(ctx, `${color}99`, 14, () => {
      polygon(ctx, item.x, y, 13, style.sides, color, style.rotation + time * style.spin);
    });
    polygon(ctx, item.x, y, 5, style.sides, "#ffffff", style.rotation + time * style.spin);

    // What it is, above the pedestal. Wrapped tight, because three of these sit side by side
    // on a phone and they must not run into each other.
    if (item.label) {
      drawGoodsName(ctx, item.label, item.x, item.y - 30, color);
    }

    // What it costs, below it, in the currency it is actually charged in.
    let price = "";
    let priceColor = usable ? color : "#6b7688";
    if (isShop || item.cost > 0) {
      // Treasure-room pedestals now cost gold too, so they get the same amber/red
      // affordability colour the shop already uses — the whole "can I afford this?" answer,
      // without having to glance up at the HUD and compare two numbers.
      price = `${item.cost}`;
      priceColor = run.gold >= item.cost ? "#ffc83d" : "#ff4d6d";
    } else if (item.kind === "altar") {
      price = `−${item.healthCost} PV`;
    } else if (item.kind === "heal") {
      price = "+40%";
    }

    if (price) text(ctx, price, item.x, item.y + 40, 13, priceColor);
  }
}

/**
 * Draws a goods name over two lines if it does not fit.
 *
 * Three shop slots share the width of a phone screen, so a long ability name would either
 * overlap its neighbours or get clipped. Splitting on a space keeps it readable.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} name @param {number} x @param {number} y @param {string} color
 */
function drawGoodsName(ctx, name, x, y, color) {
  const MAX_WIDTH = 100;
  ctx.font = fontString("700", 11);

  if (ctx.measureText(name).width <= MAX_WIDTH || !name.includes(" ")) {
    text(ctx, name, x, y, 11, color);
    return;
  }

  const space = name.lastIndexOf(" ");
  text(ctx, name.slice(0, space), x, y - 6, 11, color);
  text(ctx, name.slice(space + 1), x, y + 6, 11, color);
}

/** Per-kind pedestal looks. Shape and colour together, so each room type is recognisable. */
const PEDESTAL_STYLE = {
  /** Ability, paid in gold: the treasure room. */
  ability: { color: "#c77dff", sides: 6, rotation: 0, spin: 0.6 },
  heal: { color: "#5dffa0", sides: 4, rotation: Math.PI / 4, spin: 0.3 },
  gold: { color: "#ffc83d", sides: 4, rotation: Math.PI / 4, spin: 0.8 },
  /** Paid in maximum health, so it is the one hostile colour among them. */
  altar: { color: "#ff4d6d", sides: 3, rotation: Math.PI, spin: 0.4 },
  shop: { color: "#ffc83d", sides: 5, rotation: 0, spin: 0.5 },
};

/**
 * Loot on the floor.
 *
 * These have to be told apart from enemy bullets at a glance, and enemy bullets are yellow
 * circles. So loot is deliberately a different *shape*: a spinning diamond with a white core,
 * which reads as an object rather than a projectile even in peripheral vision. Colour alone
 * would not be enough, and enemy bullets keep their colour no matter what — a player must
 * never mistake a bullet for a coin.
 * @param {CanvasRenderingContext2D} ctx @param {number} alpha @param {number} time
 */
function drawPickups(ctx, alpha, time) {
  const items = pickups.items;
  for (let i = 0; i < pickups.count; i++) {
    const p = items[i];
    const x = lerp(p.prevX, p.x, alpha);
    const y = lerp(p.prevY, p.y, alpha);

    // A slow spin plus a gentle bob: unmistakably an item waiting to be picked up.
    const spin = time * 2.2 + i;
    const bob = Math.sin(time * 4 + i) * 1.2;

    if (p.kind === "heal") {
      const color = "#5dffa0";
      // A boss's own drop is worth several times an ordinary one — scaling the cross itself
      // is what makes that read at a glance, not just a bigger number once it's collected.
      const big = p.value > 15;
      const scale = big ? 2.2 : 1;
      withGlow(ctx, "rgba(93, 255, 160, 0.6)", big ? 20 : 10, () => {
        // A cross, which is the one shape nothing else in the game uses for the player's benefit.
        ctx.fillStyle = color;
        ctx.fillRect(x - 5 * scale, y + bob - 1.6 * scale, 10 * scale, 3.2 * scale);
        ctx.fillRect(x - 1.6 * scale, y + bob - 5 * scale, 3.2 * scale, 10 * scale);
      });
      if (big) ring(ctx, x, y + bob, 11, "rgba(93, 255, 160, 0.4)", 2);
      continue;
    }

    if (p.kind === "ability") {
      // Deliberately the largest, slowest, most insistent pickup in the game: this is the
      // reward for the room, not loot scattered off a corpse, and it reads that way from
      // across the arena. A solid disc rather than an outline, so it never gets mistaken
      // for a hazard telegraph — those are always hollow while warning.
      const pulse = 0.85 + 0.15 * Math.sin(time * 3);
      // Violet rather than the old rose-red: that used to sit almost on top of the enemy
      // bullet's own colour, so a stray orb in the middle of a fight read as one more shot.
      ring(ctx, x, y + bob, 15 * pulse, "rgba(180, 120, 255, 0.35)", 2);
      withGlow(ctx, "rgba(180, 120, 255, 0.85)", 20, () => {
        circle(ctx, x, y + bob, 9 * pulse, "#b478ff");
      });
      circle(ctx, x, y + bob, 3.5, "#f0e3ff");
      continue;
    }

    if (p.kind === "allyCall") {
      // The one blue pickup in the game — nothing else uses this hue, so it can never be
      // mistaken for gold, healing or the ability orb.
      const pulse = 0.85 + 0.15 * Math.sin(time * 3.4);
      ring(ctx, x, y + bob, 13 * pulse, "rgba(77, 226, 255, 0.35)", 2);
      withGlow(ctx, "rgba(77, 226, 255, 0.85)", 18, () => {
        circle(ctx, x, y + bob, 8 * pulse, COLORS.ally);
      });
      circle(ctx, x, y + bob, 3, "#eafcff");
      continue;
    }

    // Three cues at once, because a first pass with only the diamond still read too much
    // like a bullet in motion: a body that is nearly white where bullets are saturated, an
    // amber halo ring that no projectile has, and the spin. Kept translucent throughout —
    // loose coin, not solid loot.
    ctx.save();
    ctx.globalAlpha = 0.4;
    ring(ctx, x, y + bob, 8, "rgba(255, 200, 61, 0.55)", 1.5);
    withGlow(ctx, "rgba(255, 200, 61, 0.7)", 12, () => {
      polygon(ctx, x, y + bob, 6, 4, "#fff3c4", spin);
    });
    polygon(ctx, x, y + bob, 2.6, 4, "#ffffff", spin);
    ctx.restore();
  }
}

/**
 * Projectiles. Enemy bullets are drawn last and always in the same colour, at a floor size,
 * so they stay readable no matter how many effects the player has stacked.
 * @param {CanvasRenderingContext2D} ctx @param {number} alpha
 */
function drawProjectiles(ctx, alpha, time) {
  const ally = playerShots.items;
  for (let i = 0; i < playerShots.count; i++) {
    const p = ally[i];
    const x = lerp(p.prevX, p.x, alpha);
    const y = lerp(p.prevY, p.y, alpha);
    circle(ctx, x, y, p.radius, p.color);
  }

  // A slight flicker, out of phase per bullet so a whole volley doesn't blink in unison and
  // read as one flat strobe — each one pulses on its own beat.
  const hostile = enemyShots.items;
  for (let i = 0; i < enemyShots.count; i++) {
    const p = hostile[i];
    const x = lerp(p.prevX, p.x, alpha);
    const y = lerp(p.prevY, p.y, alpha);
    // Legibility floor: an enemy bullet is never smaller than this, whatever the source.
    const radius = Math.max(3.5, p.radius);
    const flicker = 0.75 + 0.25 * Math.sin(time * 9 + i * 1.7);
    circle(ctx, x, y, radius + 1.5, `rgba(255, 60, 70, ${(0.28 * flicker).toFixed(3)})`);
    circle(ctx, x, y, radius * flicker, COLORS.enemyBullet);
  }
}

/**
 * The homing missile's own body — distinct from a regular bullet, since it is a much bigger
 * threat with a much longer life. An elongated diamond, oriented along its direction of
 * travel, with a hot core so it never gets mistaken for scenery mid-flight.
 * @param {CanvasRenderingContext2D} ctx @param {number} alpha
 */
function drawMissiles(ctx, alpha) {
  const items = missiles.items;
  for (let i = 0; i < missiles.count; i++) {
    const m = items[i];
    const x = lerp(m.prevX, m.x, alpha);
    const y = lerp(m.prevY, m.y, alpha);
    const angle = Math.atan2(m.vy, m.vx);

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    withGlow(ctx, "rgba(255, 45, 61, 0.8)", 14, () => {
      ctx.fillStyle = "#ff2d3d";
      ctx.beginPath();
      ctx.moveTo(9, 0);
      ctx.lineTo(-5, 4);
      ctx.lineTo(-2, 0);
      ctx.lineTo(-5, -4);
      ctx.closePath();
      ctx.fill();
    });
    ctx.fillStyle = "#ffe3e3";
    ctx.beginPath();
    ctx.arc(2, 0, 2, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
}

/** A jagged rock silhouette, cheap and deterministic per asteroid via its own fixed seed. */
function drawAsteroids(ctx) {
  const items = asteroids.items;
  for (let i = 0; i < asteroids.count; i++) {
    const a = items[i];
    // Each rock's own corner count, rolled at spawn — no two asteroids in a room read as the
    // same silhouette copy-pasted.
    const points = a.sides ?? 8;
    ctx.save();
    ctx.translate(a.x, a.y);
    ctx.rotate(a.spin);
    ctx.fillStyle = "#7a6a58";
    ctx.strokeStyle = "#3a3128";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let p = 0; p < points; p++) {
      const angle = (p / points) * TAU;
      // A cheap deterministic wobble off the asteroid's own seed, so its silhouette stays
      // fixed frame to frame instead of crawling.
      const wobble = 0.7 + 0.3 * Math.sin(angle * 3 + a.seed) + 0.08 * Math.sin(angle * 5 + a.seed * 1.7);
      const r = a.radius * wobble;
      const px = Math.cos(angle) * r;
      const py = Math.sin(angle) * r;
      if (p === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

/**
 * The rescue cruiser: the player's own square language, stretched into a rectangle and drawn
 * with a small health bar above it — it can be shot down, so its condition has to be legible
 * at a glance the same way the player's own health is.
 * @param {CanvasRenderingContext2D} ctx
 * @param {ReturnType<typeof import('../game/cruiser.js').createCruiser>} cruiser
 */
function drawCruiser(ctx, cruiser) {
  const { x, y } = cruiser;

  // No health bar: its own body reddens with damage instead, the same language every other
  // ship in the game uses now.
  let bodyColor = COLORS.ally;
  if (cruiser.flash <= 0 && cruiser.health < cruiser.maxHealth) {
    bodyColor = lerpColor(COLORS.ally, "#ff2d2d", 1 - cruiser.health / cruiser.maxHealth);
  }

  // Departing: a quick shrink-and-streak out through hyperspace, the same passage language
  // the room transition and the titan's arrival both use.
  let scale = 1;
  let alpha = 1;
  if (cruiser.departing) {
    const t = clamp(1 - cruiser.departTimer / CRUISER_DEPART_DURATION, 0, 1);
    scale = 1 - t * 0.85;
    alpha = 1 - t;
    ctx.save();
    ctx.globalAlpha = alpha * 0.7;
    ctx.strokeStyle = "rgba(200, 230, 255, 0.9)";
    ctx.lineWidth = 2;
    for (let i = 0; i < 10; i++) {
      const angle = (i / 10) * TAU;
      const len = 10 + t * 60;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(angle) * 20, y + Math.sin(angle) * 20);
      ctx.lineTo(x + Math.cos(angle) * (20 + len), y + Math.sin(angle) * (20 + len));
      ctx.stroke();
    }
    ctx.restore();
  }

  // A faint smoke trail behind it as it drifts, and a heavier haze once it is badly hurt —
  // the same near-death smoke language every other big hull now uses.
  if (!cruiser.departing) {
    if (Math.random() < 0.5) {
      smoke(x - Math.cos(cruiser.facing) * cruiser.halfWidth, y - Math.sin(cruiser.facing) * cruiser.halfWidth, {
        size: 3.5,
        life: 0.9,
        speed: 6,
      });
    }
    if (cruiser.health < cruiser.maxHealth * 0.4 && Math.random() < 0.35) {
      smoke(x + (Math.random() - 0.5) * cruiser.halfWidth, y + (Math.random() - 0.5) * cruiser.halfWidth, {
        size: 5,
        life: 1,
      });
    }
  }

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.rotate(cruiser.facing + Math.PI / 2);
  ctx.scale(scale, scale);
  withGlow(ctx, COLORS.allyGlow, 14, () => {
    ctx.fillStyle = cruiser.flash > 0 ? "#ffffff" : bodyColor;
    ctx.fillRect(-cruiser.halfHeight, -cruiser.halfWidth, cruiser.halfHeight * 2, cruiser.halfWidth * 2);
  });
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(-cruiser.halfHeight * 0.4, -cruiser.halfWidth * 0.5, cruiser.halfHeight * 0.8, cruiser.halfWidth);
  ctx.restore();

  if (!cruiser.departing) {
    // Same belly-mounted model the mothership uses: sunk low into the hull rather than
    // riding out on the surface, with a shorter barrel to match.
    const perpX = -Math.sin(cruiser.facing);
    const perpY = Math.cos(cruiser.facing);
    const bellyX = x + Math.cos(cruiser.facing) * cruiser.halfHeight * 0.7;
    const bellyY = y + Math.sin(cruiser.facing) * cruiser.halfHeight * 0.7;
    for (const turret of cruiser.turrets) {
      const tx = bellyX + perpX * 22 * turret.offsetSide;
      const ty = bellyY + perpY * 22 * turret.offsetSide;
      drawTurrets(ctx, tx, ty, turret.aim, 10, 1, true, cruiser.facing, 0.7);
    }
  }
}

/**
 * The ally squad: three small ships, always facing left (their whole pass runs right to
 * left), with a speed streak trailing behind them while they're actually moving and a
 * bright muzzle flash under all three during the bombing pause.
 * @param {CanvasRenderingContext2D} ctx
 * @param {ReturnType<typeof import('../game/allies.js').createAllySquad>} squad
 * @param {number} time
 */
function drawAllySquad(ctx, squad, time) {
  const moving = squad.phase === "entering" || squad.phase === "leaving";
  for (const ship of squad.ships) {
    if (moving) {
      // A streak trailing to the right (behind, since travel is right-to-left) plus an
      // occasional smoke puff, so the pass reads as fast rather than gliding.
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = "rgba(200, 240, 255, 0.8)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(ship.x, ship.y);
      ctx.lineTo(ship.x + 46, ship.y);
      ctx.stroke();
      ctx.restore();
      if (Math.random() < 0.6) smoke(ship.x + 20, ship.y, { size: 3, life: 0.5, speed: 10 });
    }

    withGlow(ctx, COLORS.allyGlow, 12, () => {
      square(ctx, ship.x, ship.y, 11, COLORS.ally);
    });
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(ship.x - 3, ship.y - 4, 6, 8);
  }

  if (squad.phase === "bombing") {
    const cx = (arena.left + arena.right) / 2;
    const cy = (arena.top + arena.bottom) / 2;
    const pulse = 0.6 + 0.4 * Math.sin(time * 30);
    withGlow(ctx, "rgba(255, 243, 196, 0.9)", 40, () => {
      circle(ctx, cx, cy, 26 * pulse, "rgba(255, 243, 196, 0.5)");
    });
  }
}

/** @param {CanvasRenderingContext2D} ctx @param {number} alpha */
function drawEnemies(ctx, alpha) {
  const items = enemies.items;
  for (let i = 0; i < enemies.count; i++) {
    const e = items[i];
    const x = lerp(e.prevX, e.x, alpha);
    const y = lerp(e.prevY, e.y, alpha);

    // The charger's wind-up is the contract with the player: always visible before the dash.
    if (e.state === "winding") {
      drawChargeTelegraph(ctx, e, x, y);
    }

    // The bomber's fuse is as much a contract as the charger's line.
    if (e.state === "priming") {
      const swell = 1 + (1 - e.stateTime / Math.max(e.telegraph, 0.001)) * 0.6;
      ring(ctx, x, y, e.size * 2.2 * swell, "rgba(255, 176, 61, 0.45)", 2);
    }

    // The dasher's wind-up: a fast white strobe and a dotted line to where it is about to
    // blink to, so the "almost a teleport" burst is exactly as telegraphed as a slow attack.
    if (e.dashPhase === "winding") {
      const strobe = 0.4 + 0.6 * Math.abs(Math.sin(performance.now() * 0.02));
      ring(ctx, x, y, e.size * 1.8, `rgba(255, 255, 255, ${strobe.toFixed(2)})`, 2);
      ctx.save();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + e.dashAimX * DASH_PREVIEW_LENGTH, y + e.dashAimY * DASH_PREVIEW_LENGTH);
      ctx.stroke();
      ctx.restore();
    } else if (e.dashPhase === "dashing") {
      // A short streak trailing the burst, since at this speed the shape alone reads as a
      // blur rather than a square in motion.
      ctx.save();
      ctx.strokeStyle = e.color;
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = e.size;
      ctx.beginPath();
      ctx.moveTo(x - e.dashAimX * e.size * 2.5, y - e.dashAimY * e.size * 2.5);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.restore();
    }

    // A flanker mid-turbo gets a brief speed flare — the mini-burst that is meant to read as
    // "closing distance fast", separate from the dasher's much bigger teleport-style burst.
    if (e.behavior === "flank" && e.turboActive) {
      ring(ctx, x, y, e.size * 1.7, "rgba(255, 123, 214, 0.4)", 2);
    }

    const hit = e.flash > 0 || e.dashPhase === "dashing";
    // The flanker's spiral run has it strafing sideways more than facing forward, so it spins
    // on its own travelled speed instead of snapping to face the player like every other shape.
    const rotation = e.behavior === "flank" ? e.spinAngle : e.facing;
    // No enemy carries a health bar: its own body colour bleeds toward red as it takes
    // damage instead, so the fight stays readable without a strip of UI over every target.
    // Near death it pulses — a fast flicker between its reddened colour and pure red — which
    // is the one cue that reads as "about to die" without needing a number anywhere.
    let bodyColor = e.color;
    if (!hit && e.health < e.maxHealth) {
      const hurtRatio = 1 - e.health / e.maxHealth;
      bodyColor = lerpColor(e.color, "#ff2d2d", hurtRatio);
      if (hurtRatio > 0.82) {
        const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.02);
        bodyColor = lerpColor(bodyColor, "#ff2d2d", pulse);
      }
      // Heavy hulls leak smoke once they're badly hurt — a mothership dying reads as
      // machinery breaking down, not just a colour change. Trails from behind the hull
      // (opposite its facing) rather than from a random point over the body, so it reads as
      // an engine failing rather than the whole ship smouldering uniformly.
      if (e.behavior === "mothership" && hurtRatio > 0.6 && Math.random() < 0.35) {
        const behindX = x - Math.cos(e.facing) * e.size * 0.8 + (Math.random() - 0.5) * e.size * 0.3;
        const behindY = y - Math.sin(e.facing) * e.size * 0.8 + (Math.random() - 0.5) * e.size * 0.3;
        smoke(behindX, behindY, { size: e.size * 0.3, life: 0.9 });
      }
    }
    drawShape(ctx, e.shape, x, y, e.size, hit ? "#ffffff" : bodyColor, rotation);

    // Every enemy that actually fires at the player gets a small turret riding its body,
    // tracking independently of the body's own facing — this is what reads as "aiming at you"
    // rather than just a shape that happens to be shooting. `beatOffset` (0-2, fixed at spawn
    // off a position hash) deterministically decides one barrel or a symmetric pair, so the
    // same enemy always renders the same way across a replay.
    if (TURRET_BEHAVIORS.has(e.behavior)) {
      if (e.behavior === "mothership") {
        // Mounted low in the hull's own belly — e.facing always points straight down, so
        // that offset is fixed to the ship rather than swinging with the barrel's own aim.
        // The barrel itself is shorter than a lone enemy's, to read as built into the hull.
        const bellyX = x + Math.cos(e.facing) * e.size * 0.55;
        const bellyY = y + Math.sin(e.facing) * e.size * 0.55;
        drawTurrets(ctx, bellyX, bellyY, e.turretAim, e.size, e.turretCount, true, e.facing, 0.7);
      } else {
        // e.facing already tracks the player every step for these, so it doubles as the
        // barrel's aim without needing the player position here.
        drawTurrets(ctx, x, y, e.facing, e.size, e.turretCount);
      }
    }

    // A granted shield has to be visible, or killing the shielder first makes no sense.
    if (e.shield > 0) {
      ring(ctx, x, y, e.size + 4, "rgba(126, 166, 255, 0.7)", 2);
    }

    // Frontal armour is drawn as a thick arc on the protected side.
    if (e.armorArc > 0) {
      ctx.beginPath();
      ctx.arc(x, y, e.size + 3, e.facing - e.armorArc, e.facing + e.armorArc);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
      ctx.lineWidth = 3;
      ctx.stroke();
    }

  }
}

/** The red line a charger draws before dashing along it. */
function drawChargeTelegraph(ctx, e, x, y) {
  const length = 260;
  ctx.save();
  ctx.strokeStyle = "rgba(255, 77, 109, 0.5)";
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + e.aimX * length, y + e.aimY * length);
  ctx.stroke();
  ctx.restore();
}

/**
 * Everything fighting alongside the player.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/run.js').Run} run
 */
function drawSummons(ctx, run) {
  const { summons, player } = run;
  const TAU = Math.PI * 2;

  // The gravity well is drawn first and darkest, so it reads as a hole rather than an object.
  if (summons.well.active) {
    const pulse = 0.6 + 0.4 * Math.sin(run.time * 9);
    circle(ctx, summons.well.x, summons.well.y, 16 * pulse, "#1a0b26");
    ring(ctx, summons.well.x, summons.well.y, 200 * (1 - summons.well.life / 1.8), "rgba(160, 90, 255, 0.25)", 2);
  }

  if (player.stats.auraRadius > 0 && player.stats.auraDamage > 0) {
    ring(ctx, player.x, player.y, player.stats.auraRadius, "rgba(255, 140, 60, 0.28)", 2);
  }

  for (const orb of summons.orbs) {
    const ox = player.x + Math.cos(orb.angle) * 44;
    const oy = player.y + Math.sin(orb.angle) * 44;
    circle(ctx, ox, oy, 6, "#9de8ff");
  }

  for (const guard of summons.interceptors) {
    const gx = player.x + Math.cos(guard.angle) * 26;
    const gy = player.y + Math.sin(guard.angle) * 26;
    circle(ctx, gx, gy, 3, guard.cooldown > 0 ? "#41627a" : "#d6f4ff");
  }

  for (const drone of summons.drones) {
    polygon(ctx, drone.x, drone.y, 5, 3, "#9de8ff");
  }

  for (const turret of summons.turrets) {
    if (turret.x === 0 && turret.y === 0) continue;
    square(ctx, turret.x, turret.y, 6, "#7ee8c0");
    ring(ctx, turret.x, turret.y, 9, "rgba(126, 232, 192, 0.35)", 1);
  }

  ctx.save();
  ctx.globalAlpha = 0.45;
  for (const clone of summons.clones) {
    square(ctx, clone.x, clone.y, player.stats.size * 0.85, COLORS.ally);
  }
  ctx.restore();
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/run.js').Run} run
 * @param {number} alpha
 * @param {number} time
 */
function drawPlayer(ctx, run, alpha, time) {
  const player = run.player;
  let x = lerp(player.prevX, player.x, alpha);
  let y = lerp(player.prevY, player.y, alpha);

  // Invulnerability blinks fast enough to read as damage, slow enough to stay visible.
  if (player.invulnerableFor > 0 && Math.floor(player.invulnerableFor * 20) % 2 === 0) {
    return;
  }

  // A shield is drawn as a bubble, since it is the layer that breaks before health does.
  if (player.shield > 0) {
    const fill = player.shield / Math.max(1, player.stats.shieldMax);
    ring(ctx, x, y, player.stats.size + 9, `rgba(126, 166, 255, ${0.25 + fill * 0.5})`, 2);
  }

  // Falling into the black hole: drawn getting pulled toward the exit, shrinking and spinning
  // down to nothing, rather than the lightspeed dash simply playing on top of a normal-sized
  // ship still standing where it was.
  if (run.transition > 0 && run.room?.exit) {
    const progress = clamp(1 - run.transition / TRANSITION_TIME, 0, 1);
    const pull = Math.pow(progress, 1.6);
    x = lerp(x, run.room.exit.x, pull);
    y = lerp(y, run.room.exit.y, pull);
    const scale = Math.max(0.02, 1 - pull);
    const spin = progress * Math.PI * 6;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(spin);
    ctx.scale(scale, scale);
    ctx.translate(-x, -y);
    drawPlayerBody(ctx, player, x, y, time);
    ctx.restore();
    return;
  }

  drawPlayerBody(ctx, player, x, y, time);
}
