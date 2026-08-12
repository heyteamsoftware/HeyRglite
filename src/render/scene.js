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
import { COLORS } from "../data/balance.js";
import { arena } from "../game/arena.js";
import { enemies } from "../game/enemies.js";
import { playerShots, enemyShots } from "../game/projectiles.js";
import { pickups } from "../game/pickups.js";
import { missiles } from "../game/missiles.js";
import { pedestalAvailable } from "../game/run.js";
import { RARITY_COLORS } from "../data/abilities.js";
import { rhythm, currentBpm } from "../core/rhythm.js";
import { drawHitRipples } from "./effects.js";
import {
  square,
  circle,
  ring,
  strokeRect,
  text,
  drawShape,
  polygon,
  withGlow,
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
  drawFloorGrid(ctx, run.time);
  drawBeatRipple(ctx, theme);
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
  drawEnemies(ctx, alpha);
  drawSummons(ctx, run);
  drawPlayer(ctx, run.player, alpha, run.time);

  if (hint) {
    text(ctx, hint, viewport.width / 2, arena.top - 22, 13, COLORS.muted);
  }
}

/**
 * A ring spreading out from the centre of the floor on every downbeat.
 *
 * Drawn under everything, in the floor's own tint and at very low opacity, so it is felt
 * more than seen. It marks the bar without ever being mistaken for something dangerous.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../data/floors.js').FloorData|undefined} theme
 */
function drawBeatRipple(ctx, theme) {
  const barProgress = (rhythm.beatInBar + (1 - Math.pow(rhythm.pulse, 1 / 2.6))) / 4;
  const radius = barProgress * Math.max(arena.width, arena.height) * 0.9;
  const fade = (1 - barProgress) * 0.16;
  if (fade <= 0.005) return;

  ctx.save();
  ctx.beginPath();
  ctx.rect(arena.left, arena.top, arena.width, arena.height);
  ctx.clip();
  ctx.globalAlpha = fade;
  ctx.strokeStyle = theme?.tint ?? COLORS.wall;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(arena.left + arena.width / 2, arena.top + arena.height / 2, radius, 0, Math.PI * 2);
  ctx.stroke();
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
 * Spawn points, and the blink that promises what is about to appear at them.
 *
 * These no longer sit on a wall — any point in the upper half of the arena can open — so
 * they are drawn as a floating diamond marker rather than a door plate flush against an edge.
 * The blink is still the game's contract with the player, drawn brightly on top of everything.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/room.js').Room} room
 * @param {number} time
 */
function drawDoors(ctx, room, time) {
  const MARKER_SIZE = 15;
  const THICKNESS = 7;

  for (const door of room.doors) {
    if (door.unlocked === false) {
      // Bolted shut: a hard red strobe, out of sync with the music on purpose, so it reads
      // as a threat instead of the usual friendly beat-telegraph.
      const strobe = 0.4 + 0.6 * Math.abs(Math.sin(time * 10));
      ctx.save();
      ctx.globalAlpha = 0.5 + strobe * 0.4;
      drawSpawnMarker(ctx, door, MARKER_SIZE, "#ff2d3d");
      ctx.restore();
      continue;
    }

    const blinking = door.telegraph > 0;
    // The warning flashes on the beat, which is also when the enemy will appear. The player
    // learns the timing from the music, not just from the light.
    const pulse = blinking ? 0.35 + 0.65 * rhythm.pulse : 0.22;
    ctx.save();
    ctx.globalAlpha = pulse;
    drawSpawnMarker(ctx, door, MARKER_SIZE, blinking ? door.color : "#3a4a63");
    ctx.restore();
  }

  // The exit is the one spawn-side object still fixed to the wall — the player always knows
  // exactly where to leave from, so it keeps the old door-plate look and reads differently
  // from every spawn point: green, wider, and it breathes.
  const exit = room.exit;
  if (exit.open) {
    const breathe = 0.7 + 0.3 * Math.sin(time * 4);
    ctx.save();
    ctx.globalAlpha = breathe;
    ctx.fillStyle = exit.color;
    ctx.shadowColor = exit.color;
    ctx.shadowBlur = 18;
    ctx.fillRect(exit.x - 23, exit.y - THICKNESS / 2, 46, THICKNESS);
    ctx.restore();
    ring(ctx, exit.x, exit.y + 14, 20, "rgba(93, 255, 160, 0.35)", 1.5);
  }
}

/** Draws one floating diamond spawn marker. */
function drawSpawnMarker(ctx, door, size, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(door.x, door.y - size / 2);
  ctx.lineTo(door.x + size / 2, door.y);
  ctx.lineTo(door.x, door.y + size / 2);
  ctx.lineTo(door.x - size / 2, door.y);
  ctx.closePath();
  ctx.fill();
}

/** The floating joystick, drawn only while a finger is down. */
function drawJoystick(ctx) {
  // Drawn at all times, at its one fixed home, so the thumb has something to return to
  // instead of a stick that only exists once it has already been touched.
  const home = joystickHome();
  const radius = joystickRadius();
  const pressed = input.active;

  ring(ctx, home.x, home.y, radius, `rgba(77, 226, 255, ${pressed ? 0.18 : 0.08})`, 2);

  const knobX = pressed ? home.x + input.x * radius * input.magnitude : home.x;
  const knobY = pressed ? home.y + input.y * radius * input.magnitude : home.y;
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
    if (isShop) {
      price = `${item.cost}`;
      // Amber when affordable, red when not. This is the whole "can I buy this?" answer,
      // without having to glance up at the HUD and compare two numbers.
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
  ctx.font = `700 11px "Segoe UI", system-ui, sans-serif`;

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
  /** Free ability: the treasure room. */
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
      withGlow(ctx, "rgba(93, 255, 160, 0.6)", 10, () => {
        // A cross, which is the one shape nothing else in the game uses for the player's benefit.
        ctx.fillStyle = color;
        ctx.fillRect(x - 5, y + bob - 1.6, 10, 3.2);
        ctx.fillRect(x - 1.6, y + bob - 5, 3.2, 10);
      });
      continue;
    }

    if (p.kind === "ability") {
      // Deliberately the largest, slowest, most insistent pickup in the game: this is the
      // reward for the room, not loot scattered off a corpse, and it reads that way from
      // across the arena. A solid disc rather than an outline, so it never gets mistaken
      // for a hazard telegraph — those are always hollow while warning.
      const pulse = 0.85 + 0.15 * Math.sin(time * 3);
      ring(ctx, x, y + bob, 15 * pulse, "rgba(255, 77, 109, 0.35)", 2);
      withGlow(ctx, "rgba(255, 77, 109, 0.85)", 20, () => {
        circle(ctx, x, y + bob, 9 * pulse, "#ff4d6d");
      });
      circle(ctx, x, y + bob, 3.5, "#ffe3e8");
      continue;
    }

    // Three cues at once, because a first pass with only the diamond still read too much
    // like a bullet in motion: a body that is nearly white where bullets are saturated, an
    // amber halo ring that no projectile has, and the spin.
    ring(ctx, x, y + bob, 8, "rgba(255, 200, 61, 0.55)", 1.5);
    withGlow(ctx, "rgba(255, 200, 61, 0.7)", 12, () => {
      polygon(ctx, x, y + bob, 6, 4, "#fff3c4", spin);
    });
    polygon(ctx, x, y + bob, 2.6, 4, "#ffffff", spin);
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

/** @param {CanvasRenderingContext2D} ctx @param {number} alpha */
function drawEnemies(ctx, alpha) {
  const items = enemies.items;
  for (let i = 0; i < enemies.count; i++) {
    const e = items[i];
    const x = lerp(e.prevX, e.x, alpha);
    const y = lerp(e.prevY, e.y, alpha);

    // A faint link back to the squad leader, so a formed group visibly reads as one unit
    // flying in together rather than several enemies that happen to be near each other.
    if (e.squadId !== 0 && e.squadSlot > 0) {
      const leader = items.find((o) => o.squadId === e.squadId && o.squadSlot === 0);
      if (leader) {
        const lx = lerp(leader.prevX, leader.x, alpha);
        const ly = lerp(leader.prevY, leader.y, alpha);
        ctx.save();
        ctx.strokeStyle = "rgba(255, 255, 255, 0.18)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(lx, ly);
        ctx.stroke();
        ctx.restore();
      }
    }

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
    drawShape(ctx, e.shape, x, y, e.size, hit ? "#ffffff" : e.color, rotation);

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

    // Health pips only once damaged, so a full room is not covered in bars.
    if (e.health < e.maxHealth) {
      const width = e.size * 2;
      const ratio = clamp(e.health / e.maxHealth, 0, 1);
      ctx.fillStyle = "rgba(0, 0, 0, 0.5)";
      ctx.fillRect(x - e.size, y - e.size - 5, width, 2);
      ctx.fillStyle = COLORS.hostile;
      ctx.fillRect(x - e.size, y - e.size - 5, width * ratio, 2);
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
 * @param {import('../game/player.js').Player} player
 * @param {number} alpha
 * @param {number} time
 */
function drawPlayer(ctx, player, alpha, time) {
  const x = lerp(player.prevX, player.x, alpha);
  const y = lerp(player.prevY, player.y, alpha);

  // Invulnerability blinks fast enough to read as damage, slow enough to stay visible.
  if (player.invulnerableFor > 0 && Math.floor(player.invulnerableFor * 20) % 2 === 0) {
    return;
  }

  // A shield is drawn as a bubble, since it is the layer that breaks before health does.
  if (player.shield > 0) {
    const fill = player.shield / Math.max(1, player.stats.shieldMax);
    ring(ctx, x, y, player.stats.size + 9, `rgba(126, 166, 255, ${0.25 + fill * 0.5})`, 2);
  }

  drawPlayerBody(ctx, player, x, y, time);
}
