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


/**
 * How far a turret's barrel actually reaches from its own mount point — i.e. where the muzzle
 * is. Its own function purely so drawMuzzleCharge() below can put the charge spark exactly on
 * the barrel tip without restating drawTurrets()'s internal scaling: a first version duplicated
 * the numbers by hand and had the mothership's own spark floating ~9px out past the end of its
 * gun, detached from it.
 * @param {number} size @param {boolean} embedded @param {number} lengthScale
 */
function turretBarrelLength(size, embedded, lengthScale) {
  const scale = (embedded ? 0.55 : 1) * lengthScale;
  // The embedded variant reads better with a stubbier barrel and a chunkier ball joint —
  // a short stub poking out of a fat socket, rather than a scaled-down copy of a lone
  // enemy's own long, thin barrel.
  return size * (embedded ? 0.85 : 1.5) * scale;
}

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
  const length = turretBarrelLength(size, embedded, lengthScale);
  const width = size * 0.3 * scale;
  const ballRadius = size * (embedded ? 0.5 : 0.32) * scale;
  const lateral = count === 2 ? size * (embedded ? 0.3 : 0.45) : 0;
  const perpX = -Math.sin(mountAngle);
  const perpY = Math.cos(mountAngle);

  // A neutral gunmetal/steel barrel rather than the old olive green — nothing else hostile in
  // the game reads as green (the enemy roster runs indigo/violet/blue, see data/enemies.js),
  // so a green cannon on a turret or riding a blue mothership always looked like it belonged
  // to a different game. Steel reads as "weapon" without competing with any enemy's own hue.
  const barrel = "#aab4c4";
  const joint = "#2a3444";
  const socket = "#141a24";

  const offsets = count === 2 ? [-1, 1] : [0];
  for (const side of offsets) {
    const bx = x + perpX * lateral * side;
    const by = y + perpY * lateral * side;
    if (embedded) circle(ctx, bx, by, size * 0.55 * scale, socket);
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(aimAngle);
    ctx.fillStyle = barrel;
    ctx.fillRect(0, -width / 2, length, width);
    ctx.restore();
    circle(ctx, bx, by, ballRadius, joint);
  }
}

/** How long before an actual shot the charge spark starts building — a flat window rather than
 *  a fraction of the turret's own fire interval, so a fast-firing turret doesn't read as
 *  permanently charged and a slow one doesn't wait almost its whole cycle to show anything. */
const MUZZLE_CHARGE_WINDOW = 0.28;

/**
 * A bright point building at a turret's own muzzle in the instant before it actually fires —
 * every turret-family enemy (the plain turret, the sentry, a keepDistance/orbit shooter, each
 * mothership cannon) already telegraphs its shot with nothing but the barrel's own aim; this
 * gives the exact moment a shot is about to leave somewhere to actually look. Reads purely off
 * the enemy's own existing fire-cooldown field — no new timing, no change to when a shot
 * actually goes out, just a light that grows as that number counts down to it.
 * @param {CanvasRenderingContext2D} ctx @param {number} mx @param {number} my
 * @param {number} aim @param {number} barrelLength @param {number} cooldown
 */
function drawMuzzleCharge(ctx, mx, my, aim, barrelLength, cooldown) {
  if (!(cooldown > 0) || cooldown > MUZZLE_CHARGE_WINDOW) return;
  const t = 1 - cooldown / MUZZLE_CHARGE_WINDOW;
  const tipX = mx + Math.cos(aim) * barrelLength;
  const tipY = my + Math.sin(aim) * barrelLength;
  withGlow(ctx, `rgba(255, 236, 200, ${(0.4 + t * 0.5).toFixed(2)})`, 5 + t * 7, () => {
    circle(ctx, tipX, tipY, 1.2 + t * 2.6, `rgba(255, 255, 255, ${(0.35 + t * 0.6).toFixed(2)})`);
  });
}
import { COLORS } from "../data/balance.js";
import { t } from "../data/texts.js";
import { arena } from "../game/arena.js";
import { SURVIVAL_DURATION } from "../game/room.js";
import { enemies, SNAKE_SEGMENT_SPACING, sampleSnakeTrail, TURRET_BEHAVIORS } from "../game/enemies.js";
import { playerShots, enemyShots } from "../game/projectiles.js";
import { pickups } from "../game/pickups.js";
import { missiles } from "../game/missiles.js";
import { rockets, mines, beams } from "../game/arsenal.js";
import { asteroids } from "../game/asteroids.js";
import { fieldAsteroids } from "../game/asteroidfield.js";
import {
  pedestalAvailable,
  TRANSITION_TIME,
  ORB_ACCEL_TIME,
  ORB_DECEL_TIME,
  BOSS_ORBIT_HOLD_TIME,
} from "../game/run.js";
import { MOTHERSHIP_TITAN_WARP_DELAY } from "../game/room.js";
import { CRUISER_DEPART_DURATION } from "../game/cruiser.js";
import { RARITY_COLORS } from "../data/abilities.js";
import { rhythm, currentBpm } from "../core/rhythm.js";
import { drawHitRipples, smoke, burst, gridDisplacement, gridWell } from "./effects.js";
import { drawPortraitSquare } from "./portraits.js";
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
  drawLight,
  hueToHex,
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
  // A real boss fight, or one of Modo Oleadas' own injected mini-bosses (see wavesmode.js,
  // which reuses this same `room.boss` slot on purpose to get this exact backdrop for free).
  const isBossRoom = Boolean(run.room?.boss);
  const isShopTreasureAltar =
    run.room?.type === "shop" || run.room?.type === "treasure" || run.room?.type === "altar";
  // The bounty hunter's own streak field stands in for whatever room it interrupted — see the
  // entity-level `!inBountyWarp` gates further down. The backdrop needs the same gate: the
  // streak field itself is only a thin additive overlay (see drawRoomTransition()), so without
  // this the interrupted room's own eclipse/planet just sits there fully visible underneath it
  // for the whole encounter, reading as "the old room is still there, behind the fight".
  const inBountyWarp = run.warpMode === "bounty";
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, viewport.width, viewport.height);
  drawStarfield(ctx, run.time, warpIntensity(run));
  ctx.fillStyle = theme?.floorColor ?? COLORS.floor;
  ctx.fillRect(arena.left, arena.top, arena.width, arena.height);
  // A boss room (real or one of Modo Oleadas' own mini-bosses) is eclipsed rather than lit by
  // its planet: the arena darkens and the sky above it is taken over by the occulted disc and
  // its corona. A shop, treasure or altar room borrows the exact same backdrop — none of the
  // three have a fight of their own to light either, so the same quiet gravity reads right for
  // them too. Modo Oleadas outside of a mini-boss moment gets an ordinary planet like any other
  // combat room, keyed off its own synthetic floor (see wavesModeFloor() in wavesmode.js).
  if (!inBountyWarp) {
    if (isBossRoom || isShopTreasureAltar) {
      ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
      ctx.fillRect(arena.left, arena.top, arena.width, arena.height);
      const boss = run.room?.boss;
      const bossHealthRatio = boss ? Math.max(0, boss.health / boss.maxHealth) : 1;
      drawEclipse(ctx, run.time, bossHealthRatio);
    } else if (theme && run.room) {
      drawBackgroundPlanet(ctx, theme, run.room.roomIndex, run.time, warpIntensity(run));
    }
  }
  const px = lerp(run.player.prevX, run.player.x, alpha);
  const py = lerp(run.player.prevY, run.player.y, alpha);
  drawFloorGrid(ctx, run.time, px, py, run.room?.boss?.hazards);
  drawHitRipples(ctx);
  drawLightPass(ctx, run, alpha);
  if (run.room?.clearWave) {
    // The wave's own fallback colour, whenever it doesn't carry an explicit one of its own —
    // never computed for a boss/shop/treasure/altar room, but the room-clear wave only ever
    // fires in a combat/elite room to begin with (see the `finisher` condition in landHit()),
    // and those are exactly the rooms theme+roomIndex always resolves a real planet colour for.
    const fallback = theme && run.room ? planetColorFor(theme, run.room.roomIndex) : undefined;
    drawClearWave(ctx, run.room.clearWave, fallback);
  }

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
  // The exit itself no longer renders for most room types — see the removed
  // drawDoors()/drawExitPortal() pair that used to draw a black-hole portal here. It is still
  // a real, walkable exit either way (isPlayerAtExit() in room.js). The altar is the one
  // exception: with no pedestal footprint drawn at its own exit point, the room read as having
  // nowhere obvious to leave from, so its own green portal is drawn back in below.
  if (run.room?.type === "altar" && run.room.exit.open) drawAltarExit(ctx, run.room.exit, run.time);
  drawJoystick(ctx);
  // The bounty hunter intercepts mid-jump, with the warp's own streak field standing in for
  // the room — the old room's own mines, asteroids, allied ships and (see drawPedestals just
  // below) any treasure/shop items still sitting unclaimed have no business still being
  // visible over that backdrop, so none of them draw while it's up (inBountyWarp is computed
  // once, near the top of this function, since the backdrop itself needs the same gate).
  // The boss is drawn under the bullets and enemies, since it is the backdrop of its fight.
  if (run.room?.boss) drawBoss(ctx, run.room.boss, run.time);
  // Left behind, not carried into the encounter: a room the bounty just interrupted mid-exit
  // is gone the moment the warp starts, the same way its enemies and hazards already were —
  // any pedestal it still had was never collected, and stays that way.
  if (run.room && !inBountyWarp) drawPedestals(ctx, run, run.time);
  if (run.room?.minefield && !inBountyWarp) drawMines(ctx, run.room.mines, run.time);
  if (run.vortices.length > 0) drawVortices(ctx, run.vortices, run.time);
  if (run.arsenal) drawBeaconMarkers(ctx, run.arsenal.shells, run.time);
  drawPickups(ctx, alpha, run.time);
  drawProjectiles(ctx, alpha, run.time);
  if (run.player.stats.constellation) drawConstellation(ctx, run.time);
  drawMissiles(ctx, alpha);
  drawArsenal(ctx, run, alpha);
  if (!inBountyWarp) drawAsteroids(ctx);
  if (!inBountyWarp && run.room?.cruiser?.alive) drawCruiser(ctx, run.room.cruiser);
  if (!inBountyWarp && run.room) {
    for (const cruiser of run.room.cruiserSquad) {
      if (cruiser.alive) drawCruiser(ctx, cruiser);
    }
  }
  if (!inBountyWarp && run.allySquad.active) drawAllySquad(ctx, run.allySquad, run.time);
  if (run.room) drawTitanWarp(ctx, run.room);
  if (run.comet.phase) drawComet(ctx, run.comet, run.time);

  // The tutorial hint, first-run hint and kill counter all used to be drawn right here, but
  // that put them through the bloom pass along with the fight itself — fine for the glowing
  // shapes everything else is, unreadable for text someone is meant to actually read while
  // dodging. drawHintLabels() draws the same thing again after post-processing; see its call
  // site in main.js.

  drawSnakeBody(ctx);
  drawEnemies(ctx, alpha);
  drawSummons(ctx, run);
  drawChainerLinks(ctx, run);
  if (run.bossVictoryPhase === "orbit") drawBossOrbit(ctx, run);
  if (run.bountyDragActive) drawBountyChain(ctx, run);
  if (run.girlfriend.active) drawGirlfriend(ctx, run.girlfriend, run.time);
  if (run.medicShip.active) drawMedicShip(ctx, run.medicShip, run.player, run.time);
  drawPlayer(ctx, run, alpha, run.time);
  // An orb jump's cruise leg holds `run.transition` at 0 for however long the player takes to
  // choose — it is still very much mid-jump, just not counting down. `inWarp` is the general
  // "is a jump of any kind actually happening" test; `drawRoomTransition` itself already
  // no-ops once `warpIntensity` drops near zero, so this only has to rule out "no jump at all".
  const inWarp = run.transition > 0 || run.warpMode === "orb" || run.warpMode === "bounty";
  if (inWarp) drawRoomTransition(ctx, run);
}

/**
 * The tutorial's own instructions, the first-run hint and the tutorial kill counter — every
 * piece of text the player is actually meant to read mid-fight, drawn as its own pass after
 * post-processing so bloom never touches it.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/run.js').Run} run
 * @param {string} hint
 */
export function drawHintLabels(ctx, run, hint) {
  if (hint) {
    if (run.tutorial) drawTutorialHint(ctx, hint, viewport.height * 0.4);
    else text(ctx, hint, viewport.width / 2, arena.top - 22, 13, COLORS.muted);
  }
  if (run.tutorial && run.tutorialState && run.tutorialState.phase !== "move") {
    const y = hint ? viewport.height * 0.4 + 46 : viewport.height * 0.4;
    drawTutorialHint(ctx, `${run.tutorialState.kills}/10`, y);
  }
  if (run.room?.survival) drawSurvivalTimer(ctx, run.room.survivalTimer, run.time);
}

/**
 * The survival room's own clock, front and centre — the whole room is "hold on until this
 * hits zero", so the readout has to carry real tension, not just state a number. A depleting
 * ring shows the whole 32s at a glance; the digits themselves punch on every tick and the
 * escalating colour/shake under 10s is what actually sells "this is closing in".
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} timeLeft seconds remaining
 * @param {number} time run clock, for the pulse/shake phase
 */
function drawSurvivalTimer(ctx, timeLeft, time) {
  const clamped = Math.max(0, timeLeft);
  const seconds = Math.ceil(clamped);
  const ratio = clamped / SURVIVAL_DURATION;
  const danger = seconds <= 10;
  const critical = seconds <= 5;

  // How long ago the displayed number last ticked over, 0 right at the tick and growing
  // through the second — driving a sharp punch-in that decays fast, so every single second
  // reads as an event instead of the number just quietly being different.
  const sinceTick = 1 - (clamped - Math.floor(clamped));
  const punch = Math.max(0, 1 - sinceTick / 0.16);

  // Escalating heartbeat once it's actually urgent: slow and gentle with time to spare, fast
  // and sharp in the closing seconds.
  const pulseSpeed = danger ? (critical ? 10 : 6) : 2.4;
  const pulseAmount = danger ? (critical ? 0.09 : 0.05) : 0.02;
  const pulse = 1 + Math.abs(Math.sin(time * pulseSpeed)) * pulseAmount;

  const color = critical
    ? lerpColor("#ff9d3d", "#ff3d3d", Math.abs(Math.sin(time * 12)))
    : danger
      ? "#ffb23d"
      : "#7de8ff";

  // A tight, deterministic jitter under 10s — the same trick every other "getting real"
  // moment in this game uses instead of reaching for Math.random().
  const shake = critical ? Math.sin(time * 47) * 2.2 : danger ? Math.sin(time * 29) * 1 : 0;

  const x = viewport.width / 2 + shake;
  const y = arena.top + 46;
  const radius = 26;

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(pulse * (1 + punch * 0.25), pulse * (1 + punch * 0.25));

  // The depleting ring: a full circle track, then the remaining-time arc drawn over it,
  // starting at 12 o'clock and sweeping clockwise as it drains — a clock winding down, not
  // just a number counting.
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, TAU);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
  ctx.lineWidth = 4;
  ctx.stroke();

  withGlow(ctx, color, critical ? 16 : 8, () => {
    ctx.beginPath();
    ctx.arc(0, 0, radius, -Math.PI / 2, -Math.PI / 2 + TAU * ratio);
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.stroke();

    ctx.font = fontString("700", 22);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = color;
    ctx.fillText(`${seconds}`, 0, 1);
  });

  ctx.restore();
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
 * How hard the ship is currently travelling, 0 when parked and 1 at the peak of a jump.
 *
 * A door or floor jump is a single arc: it rises, peaks exactly where the system behind the
 * streaks is swapped, and falls away as the new one settles — nothing else is waiting on the
 * player, so its whole shape is known the instant it starts.
 *
 * An orb jump (see `warpPhase` on the run) cannot be shaped that way, because its middle leg
 * has no fixed length — it holds at peak for however long the player takes to choose. So it is
 * three pieces instead of one curve: an ease-in to full thrust, a flat hold at 1 while
 * `warpPhase` sits at `"cruise"`, and an ease-out once the choice is made and `warpPhase`
 * becomes `"decel"`. Whatever shape applies, everything that reacts to the jump — the streak
 * field, the starfield, the planet's fall, the engine — reads this one number, so they can
 * never disagree about how fast the ship is supposedly going.
 * @param {import('../game/run.js').Run} run
 */
export function warpIntensity(run) {
  if (run.warpMode === "bounty") {
    // The interception's own climb-out-then-descend jump ramps up and back down exactly like
    // an ordinary room change (same sin curve, same run.transition/transitionTotal) — this is
    // what makes it read as a real flight rather than a teleport into the fight. Once landed
    // (bountyWarping false) it holds at full streak intensity for the whole encounter instead:
    // the hunter boarded mid-flight, not a room the ship ever actually arrived in.
    if (!run.bountyWarping) return 1;
    if (run.transition <= 0) return 1;
    const total = run.transitionTotal || TRANSITION_TIME;
    const progress = clamp(1 - run.transition / total, 0, 1);
    return Math.sin(progress * Math.PI);
  }

  if (run.warpMode === "orb") {
    if (run.warpPhase === "accel") {
      const total = run.transitionTotal || ORB_ACCEL_TIME;
      const progress = clamp(1 - run.transition / total, 0, 1);
      return Math.sin(progress * (Math.PI / 2));
    }
    if (run.warpPhase === "cruise") return 1;
    if (run.warpPhase === "decel") {
      const total = run.transitionTotal || ORB_DECEL_TIME;
      const progress = clamp(1 - run.transition / total, 0, 1);
      return Math.cos(progress * (Math.PI / 2));
    }
    return 0;
  }

  if (run.transition <= 0) return 0;
  const total = run.transitionTotal || TRANSITION_TIME;
  const progress = clamp(1 - run.transition / total, 0, 1);
  return Math.sin(progress * Math.PI);
}

/**
 * The jump between systems: the ship accelerates, the world streams past it, and the next
 * system is already there when the streaks thin out again.
 *
 * There is no flash and no cut. The room behind this is swapped at the exact moment this
 * field is at its densest (see `updateWarp`), so the change of scenery happens inside the
 * blur rather than on a frame the player can catch. Streaks run vertically because the ship
 * flies *forward*, up the screen — the world falls past it, the same direction the floor grid
 * and the starfield already scroll, so the whole background agrees on which way is travel.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/run.js').Run} run
 */
function drawRoomTransition(ctx, run) {
  const thrust = warpIntensity(run);
  if (thrust <= 0.001) return;

  ctx.save();
  ctx.beginPath();
  ctx.rect(arena.left, arena.top, arena.width, arena.height);
  ctx.clip();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round";

  // Each streak keeps a fixed lane and a fixed phase from a cheap deterministic hash (this is
  // presentation only, so it deliberately does not touch the run's seeded Rng), which is what
  // stops the field from sparkling randomly frame to frame instead of flowing.
  const LANES = 46;
  const span = arena.height * 1.4;
  for (let i = 0; i < LANES; i++) {
    const hash = Math.abs(Math.sin(i * 12.9898) * 43758.5453);
    const lane = hash % 1;
    const depth = 0.35 + ((hash * 7) % 1) * 0.65;
    const x = arena.left + lane * arena.width;

    // Faster lanes are the near ones: longer, brighter, and further through their loop.
    const travel = (run.time * (900 * depth) + hash * 1000) % span;
    const y = arena.top - span * 0.2 + travel;
    const length = arena.height * (0.08 + 0.5 * depth) * thrust;

    ctx.globalAlpha = 0.5 * thrust * depth;
    ctx.strokeStyle = depth > 0.8 ? "rgba(220, 245, 255, 1)" : "rgba(150, 205, 255, 1)";
    ctx.lineWidth = 1 + depth * 1.8;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y + length);
    ctx.stroke();
  }

  // A soft wash right at the peak, standing in for the light of the whole sky smearing past.
  // Kept low and tinted rather than white: the point is that the player never loses sight of
  // their own ship, which a full blow-out would do.
  const bloomOut = Math.max(0, thrust - 0.55) / 0.45;
  if (bloomOut > 0) {
    ctx.globalAlpha = bloomOut * 0.22;
    ctx.fillStyle = "#9fd8ff";
    ctx.fillRect(arena.left, arena.top, arena.width, arena.height);
  }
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

/** Seconds a floor announcement spends arriving, holding, and receding again. Deliberately
 *  slower than the room banner's own 2.2s: a floor is a chapter, not a room. */
const FLOOR_CARD_IN = 1.1;
const FLOOR_CARD_HOLD = 1.5;
const FLOOR_CARD_OUT = 0.8;
const FLOOR_CARD_TOTAL = FLOOR_CARD_IN + FLOOR_CARD_HOLD + FLOOR_CARD_OUT;

/**
 * The floor's own name, arriving out of the dark at the end of a floor jump.
 *
 * Deliberately nothing like drawRoomAnnouncement(): that one rushes in on a hyperspace streak
 * and is gone in two seconds, because a room is a thing you pass through. A floor is a thing
 * you arrive at. So this one comes from very far away and very faint, resolving as it grows —
 * the name of the place readable long before it finishes settling — with a rule drawing itself
 * out from the centre underneath and the floor's own number sitting above it. The jump already
 * takes longer for a floor change; this is what that extra time is actually for.
 *
 * Always lit in the game's own signature cyan (`COLORS.ally`), not the floor's own wall tint —
 * a first version tried the tint, but every floor's tint is a deliberately dark, desaturated
 * colour meant to sit quietly behind a fight (see FLOORS in data/floors.js), which read as
 * barely-there text glowing almost the same shade as the black it sat on. A name this important
 * needs a colour chosen to be read, not one chosen to recede.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} name the floor's own name, e.g. "MUTACION"
 * @param {number} index 1-based floor number
 * @param {number} elapsed seconds since the announcement started
 */
export function drawFloorAnnouncement(ctx, name, index, elapsed) {
  if (!name || elapsed < 0 || elapsed > FLOOR_CARD_TOTAL) return;

  // Three legs: the approach out of the void, the hold, and the recede back into it.
  let travel, alpha;
  if (elapsed < FLOOR_CARD_IN) {
    const t = elapsed / FLOOR_CARD_IN;
    // Cubic ease-out: most of the distance is covered early, so the name spends the back half
    // of its approach almost still — arriving rather than flying past.
    travel = 1 - Math.pow(1 - t, 3);
    alpha = Math.min(1, t * 1.8);
  } else if (elapsed > FLOOR_CARD_TOTAL - FLOOR_CARD_OUT) {
    const t = (elapsed - (FLOOR_CARD_TOTAL - FLOOR_CARD_OUT)) / FLOOR_CARD_OUT;
    travel = 1 + t * 0.35;
    alpha = 1 - t;
  } else {
    travel = 1;
    alpha = 1;
  }

  const cx = viewport.width / 2;
  const cy = viewport.height * 0.42;
  // From a tenth of its final size to full: the whole approach is the scale, not a slide.
  const scale = 0.1 + travel * 0.9;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.textAlign = "center";

  // The floor number, small and above — the chapter mark.
  ctx.font = fontString("700", 13 * Math.max(0.6, scale));
  ctx.fillStyle = COLORS.ally;
  ctx.globalAlpha = alpha * 0.75;
  ctx.fillText(`${t("floorPrefix")} ${index}`, cx, cy - 34 * scale);

  // The name itself, lit by the game's own signature cyan rather than the floor's own tint —
  // see this function's own doc for why.
  ctx.globalAlpha = alpha;
  const size = 46 * scale;
  ctx.font = fontString("700", size);
  withGlow(ctx, COLORS.ally, 24 * travel, () => {
    ctx.fillStyle = "#f2f7ff";
    ctx.fillText(name, cx, cy);
  });

  // A rule drawing itself out from the centre under the name, finishing exactly as the name
  // settles — the underline arriving with it rather than being there waiting for it.
  const ruleWidth = 150 * travel;
  ctx.globalAlpha = alpha * 0.6;
  ctx.strokeStyle = COLORS.ally;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - ruleWidth, cy + 18 * scale);
  ctx.lineTo(cx + ruleWidth, cy + 18 * scale);
  ctx.stroke();

  ctx.restore();
}

/** Seconds the character card spends sliding in, holding, then sliding back out. */
const CHAR_CARD_IN = 0.35;
const CHAR_CARD_HOLD = 2.3;
const CHAR_CARD_OUT = 0.4;
const CHAR_CARD_TOTAL = CHAR_CARD_IN + CHAR_CARD_HOLD + CHAR_CARD_OUT;
const CHAR_CARD_HEIGHT = 78;
/** Side margin the full-width card leaves on each edge. */
const CHAR_CARD_MARGIN = 18;

/**
 * The visual-novel-style announcer card: a portrait and a line of dialogue in the same
 * bracket-cornered panel language the room-clear reward cards use, sliding in from the left
 * edge, holding long enough to read, then sliding back out. Triggered on demand by whichever
 * event wants to speak — see main.js's own MEDIC_SHIP_ARRIVE handler for the first user of it.
 * @param {CanvasRenderingContext2D} ctx @param {string} portrait @param {string} message
 * @param {number} elapsed seconds since the announcement started
 * @param {boolean} [atBottom] true while a boss is up — the boss itself, its health bar and
 *   phase furniture all live up top, so the transmission moves down by the joystick instead of
 *   overlapping them.
 */
export function drawCharacterAnnouncement(ctx, portrait, message, elapsed, atBottom) {
  if (!portrait || elapsed < 0 || elapsed > CHAR_CARD_TOTAL) return;

  let t;
  if (elapsed < CHAR_CARD_IN) {
    t = elapsed / CHAR_CARD_IN;
  } else if (elapsed > CHAR_CARD_TOTAL - CHAR_CARD_OUT) {
    t = 1 - (elapsed - (CHAR_CARD_TOTAL - CHAR_CARD_OUT)) / CHAR_CARD_OUT;
  } else {
    t = 1;
  }
  // Eased rather than linear, so the slide has a bit of a settle to it instead of stopping dead.
  const eased = 1 - (1 - t) * (1 - t);

  const cardWidth = viewport.width - CHAR_CARD_MARGIN * 2;
  const baseX = CHAR_CARD_MARGIN;
  // Sits right under the HUD's own health/shield bars (see hud.js's own top/barTop/shield
  // math) rather than down by the joystick, so it reads as a transmission coming in over the
  // status readout instead of floating in the middle of the play area. During a boss fight the
  // boss's own health bar and phase furniture already own that space, so the card drops to the
  // bottom edge instead, clear of the boss and its telegraphs.
  const y = atBottom
    ? viewport.height - viewport.safe.bottom - 16 - CHAR_CARD_HEIGHT
    : 16 + viewport.safe.top + 92;
  const x = baseX - cardWidth * (1 - eased);

  ctx.save();
  ctx.globalAlpha = eased;

  // The panel: dark teal glass with bright bracket corners, the same frame language the
  // reference mock uses rather than a plain rounded rect.
  ctx.fillStyle = "rgba(6, 20, 18, 0.92)";
  ctx.beginPath();
  ctx.roundRect(x, y, cardWidth, CHAR_CARD_HEIGHT, 6);
  ctx.fill();
  ctx.strokeStyle = "rgba(93, 255, 190, 0.35)";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const bracket = 14;
  ctx.strokeStyle = "#5dffbe";
  ctx.lineWidth = 2.4;
  for (const [cx, cy, dx, dy] of [
    [x, y, 1, 1],
    [x + cardWidth, y, -1, 1],
    [x, y + CHAR_CARD_HEIGHT, 1, -1],
    [x + cardWidth, y + CHAR_CARD_HEIGHT, -1, -1],
  ]) {
    ctx.beginPath();
    ctx.moveTo(cx, cy + bracket * dy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + bracket * dx, cy);
    ctx.stroke();
  }

  // How hard the speaker is talking this instant. The portraits are photographs, not sprite
  // sheets, so there are no mouth frames to cut between — what sells "this person is speaking"
  // instead is that the bust moves the way a talking head does. Three sines at rates that never
  // line up give a jittery, syllable-like envelope rather than a clean pulse, which is the
  // whole difference between speech and a heartbeat. It runs only through the card's hold
  // window: the slide in and the slide out are the transmission opening and closing, not
  // someone talking through them.
  const speaking = elapsed > CHAR_CARD_IN && elapsed < CHAR_CARD_TOTAL - CHAR_CARD_OUT;
  let voice = 0;
  if (speaking) {
    const s = elapsed - CHAR_CARD_IN;
    const wave =
      Math.sin(s * 21.3) * 0.5 + Math.sin(s * 13.7 + 1.4) * 0.32 + Math.sin(s * 31.1 + 0.6) * 0.18;
    // Rectified and floored: a speaker is silent between syllables, not smoothly oscillating
    // around a midpoint, so the negative half of the wave becomes a pause instead of a dip.
    voice = Math.max(0, wave);
  }

  // The portrait: a square, framed photo standing taller than the card itself — deliberately
  // overflowing the panel's own top/bottom edge rather than sitting inset inside it, so it
  // reads as something laid over the dialogue box, not an icon boxed into it.
  const portraitSize = CHAR_CARD_HEIGHT + 28;
  const portraitCx = x + 12 + portraitSize / 2;
  const portraitCy = y + CHAR_CARD_HEIGHT / 2;
  ctx.save();
  // Squash and stretch on the jaw axis, plus a small lift — a bust leaning into its own words.
  // Kept deliberately small: this has to read from the corner of the eye during a fight, and
  // anything larger turns a portrait into a bouncing icon.
  ctx.translate(portraitCx, portraitCy + voice * 1.6);
  ctx.scale(1 - voice * 0.018, 1 + voice * 0.045);
  withGlow(ctx, `rgba(93, 255, 190, ${(0.5 + voice * 0.35).toFixed(2)})`, 10 + voice * 8, () =>
    drawPortraitSquare(ctx, portrait, portraitSize),
  );
  ctx.restore();

  // A live level meter standing between the portrait and the line, driven by the same envelope.
  // Four bars at staggered phases, growing from a shared centre line: the unmistakable visual
  // grammar for "there is a voice coming through this channel right now", and the thing that
  // makes the card read as a transmission rather than a caption that happens to have a face on
  // it. Sitting here rather than under the text keeps it clear of a line that wraps to two rows.
  const meterX = portraitCx + portraitSize / 2 + 12;
  const meterMid = y + CHAR_CARD_HEIGHT / 2;
  ctx.fillStyle = "#5dffbe";
  for (let bar = 0; bar < 4; bar++) {
    const level = speaking
      ? Math.max(0.12, voice * (0.55 + 0.45 * Math.sin(elapsed * 24 + bar * 1.9)))
      : 0.12;
    const barHeight = 4 + level * 20;
    ctx.globalAlpha = eased * (0.3 + level * 0.7);
    ctx.fillRect(meterX + bar * 5, meterMid - barHeight / 2, 3, barHeight);
  }
  ctx.globalAlpha = eased;

  // The line itself, wrapped to whatever the portrait and the meter leave.
  const textX = meterX + 4 * 5 + 12;
  ctx.fillStyle = "#dffff2";
  ctx.font = fontString("700", 15);
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const maxWidth = x + cardWidth - 14 - textX;
  wrapText(ctx, message, textX, meterMid, maxWidth, 17);

  ctx.restore();
}

/** Simple centred-vertically word wrap for the announcer card's own line. */
function wrapText(ctx, message, x, centerY, maxWidth, lineHeight) {
  const words = message.split(" ");
  const lines = [];
  let current = "";
  for (const word of words) {
    const attempt = current ? `${current} ${word}` : word;
    if (ctx.measureText(attempt).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = attempt;
    }
  }
  if (current) lines.push(current);
  const startY = centerY - ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((line, i) => ctx.fillText(line, x, startY + i * lineHeight));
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
  const incoming = room.mothershipSpawns.find(
    (s) => s.enemyId === "mothershipTitan" || s.enemyId === "mothershipMega",
  );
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
/** Reused across every grid vertex, so a frame of grid drawing allocates nothing. */
const gridOffset = { x: 0, y: 0 };
const gridPull = { x: 0, y: 0 };
/** How finely each grid line is chopped up before being displaced. */
const GRID_SEGMENT = 22;

/**
 * The floor grid — no longer a flat backdrop but a mesh that the fight physically deforms.
 *
 * Every vertex is pushed by any live explosion impulse and pulled into a shallow well under
 * the player, so blasts visibly punch holes in the floor and the ship drags the room along
 * with it. The lines are also brightened near the player, which is what stops the deformation
 * from being invisible on a dark grid.
 * @param {CanvasRenderingContext2D} ctx @param {number} time
 * @param {number} playerX @param {number} playerY
 */
function drawFloorGrid(ctx, time, playerX, playerY, hazards) {
  const spacing = 40;
  ctx.save();
  ctx.beginPath();
  ctx.rect(arena.left, arena.top, arena.width, arena.height);
  ctx.clip();

  // The grid brightens on the beat. A tiny range on purpose: a strong flash on a full-screen
  // element would be exhausting over a twenty-minute run.
  const base = 0.045 + rhythm.pulse * 0.05;
  ctx.strokeStyle = `rgba(77, 226, 255, ${base.toFixed(3)})`;
  ctx.lineWidth = 1;

  const speed = ((currentBpm() || 120) / 120) * GRID_FLIGHT_SPEED;
  const scroll = (time * speed) % spacing;

  /** @param {number} x @param {number} y */
  const vertex = (x, y) => {
    gridDisplacement(x, y, gridOffset);
    gridWell(x, y, playerX, playerY, gridPull);
    ctx.lineTo(x + gridOffset.x + gridPull.x, y + gridOffset.y + gridPull.y);
  };

  ctx.beginPath();
  for (let x = arena.left; x <= arena.right; x += spacing) {
    ctx.moveTo(x, arena.top);
    for (let y = arena.top; y <= arena.bottom; y += GRID_SEGMENT) vertex(x, y);
    vertex(x, arena.bottom);
  }
  for (let y = arena.top - spacing + scroll; y <= arena.bottom; y += spacing) {
    ctx.moveTo(arena.left, y);
    for (let x = arena.left; x <= arena.right; x += GRID_SEGMENT) vertex(x, y);
    vertex(arena.right, y);
  }
  ctx.stroke();

  // A brighter second pass of the same mesh only near the player, so the well under the ship
  // is actually legible rather than a deformation nobody can see. A radial gradient rather
  // than a flat colour, so the extra brightness actually fades out with distance instead of
  // stopping dead at the edge of the square region it's drawn over — a flat alpha there read
  // as a visible box around the ship.
  const reach = 190;
  const glow = ctx.createRadialGradient(playerX, playerY, 0, playerX, playerY, reach);
  const peak = base * 1.9;
  glow.addColorStop(0, `rgba(120, 240, 255, ${peak.toFixed(3)})`);
  glow.addColorStop(0.55, `rgba(120, 240, 255, ${(peak * 0.5).toFixed(3)})`);
  glow.addColorStop(1, "rgba(120, 240, 255, 0)");
  ctx.strokeStyle = glow;
  ctx.beginPath();
  for (let x = arena.left; x <= arena.right; x += spacing) {
    if (Math.abs(x - playerX) > reach) continue;
    ctx.moveTo(x, Math.max(arena.top, playerY - reach));
    for (let y = Math.max(arena.top, playerY - reach); y <= Math.min(arena.bottom, playerY + reach); y += GRID_SEGMENT) {
      vertex(x, y);
    }
  }
  for (let y = arena.top - spacing + scroll; y <= arena.bottom; y += spacing) {
    if (Math.abs(y - playerY) > reach) continue;
    ctx.moveTo(Math.max(arena.left, playerX - reach), y);
    for (let x = Math.max(arena.left, playerX - reach); x <= Math.min(arena.right, playerX + reach); x += GRID_SEGMENT) {
      vertex(x, y);
    }
  }
  ctx.stroke();

  // A boss telegraph bleeding up through the grid itself, not just floating over it — the
  // dashed outline in boss_render.js is still what tells the player the exact boundary; this
  // is what makes the floor itself look like it is reacting to the coming hit, brightening
  // as the warning counts down to firing.
  if (hazards) {
    for (const hazard of hazards) {
      if (hazard.warn <= 0) continue;
      const progress = 1 - hazard.warn / Math.max(0.001, hazard.warnMax ?? hazard.warn);
      const reachH = (hazard.shape === "circle" ? hazard.radius : Math.max(hazard.halfW, hazard.halfH)) + 70;
      const peakH = (base * 3 + 0.05) * (0.4 + 0.6 * progress);
      const glowH = ctx.createRadialGradient(hazard.x, hazard.y, 0, hazard.x, hazard.y, reachH);
      glowH.addColorStop(0, hexToRgba(hazard.color, peakH));
      glowH.addColorStop(0.6, hexToRgba(hazard.color, peakH * 0.4));
      glowH.addColorStop(1, hexToRgba(hazard.color, 0));
      ctx.strokeStyle = glowH;
      ctx.beginPath();
      for (let x = arena.left; x <= arena.right; x += spacing) {
        if (Math.abs(x - hazard.x) > reachH) continue;
        ctx.moveTo(x, Math.max(arena.top, hazard.y - reachH));
        for (let y = Math.max(arena.top, hazard.y - reachH); y <= Math.min(arena.bottom, hazard.y + reachH); y += GRID_SEGMENT) {
          vertex(x, y);
        }
      }
      for (let y = arena.top - spacing + scroll; y <= arena.bottom; y += spacing) {
        if (Math.abs(y - hazard.y) > reachH) continue;
        ctx.moveTo(Math.max(arena.left, hazard.x - reachH), y);
        for (let x = Math.max(arena.left, hazard.x - reachH); x <= Math.min(arena.right, hazard.x + reachH); x += GRID_SEGMENT) {
          vertex(x, y);
        }
      }
      ctx.stroke();
    }
  }

  ctx.restore();
}

/**
 * The room-clear shockwave: a slim, soft-edged ring riding the exact leading edge of
 * `run.room.clearWave`'s own growing radius (see startClearWave() in combat.js and
 * updateClearWave() in run.js, which is what actually vaporises anything it reaches — this is
 * only the picture of that, drawn every frame at whatever radius the real one has reached so
 * far). A second, fainter ring trails it, so the wave reads as a real front pushing outward
 * rather than a single expanding circle.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{x:number, y:number, radius:number, maxRadius:number, color?:string}} wave
 * @param {string} [fallbackColor] used whenever the wave itself carries no explicit colour (the
 *   room's actual last kill never sets one — see startClearWave()'s own default) — the room's
 *   own backdrop planet colour, computed by the caller via planetColorFor(), so the wave reads
 *   as belonging to the room it's sweeping rather than a fixed colour of its own. The player's
 *   own death blast and a few other callers still pass their own colour explicitly, which
 *   always wins over this.
 */
function drawClearWave(ctx, wave, fallbackColor) {
  const fade = 1 - clamp(wave.radius / wave.maxRadius, 0, 1);
  if (fade <= 0.01) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(arena.left, arena.top, arena.width, arena.height);
  ctx.clip();
  ctx.globalCompositeOperation = "lighter";
  const color = wave.color ?? fallbackColor ?? "#5dffa0";
  ring(ctx, wave.x, wave.y, wave.radius, hexToRgba(color, fade * 0.45), 3);
  ring(ctx, wave.x, wave.y, Math.max(0, wave.radius - 22), hexToRgba(color, fade * 0.18), 1.5);
  ctx.restore();
}

/** Lazily-built starfield, positions fixed so stars don't jump between frames. */
/** @type {{x:number, y:number, size:number, speed:number, brightness:number, layer:number, twinkle:number}[]|null} */
let stars = null;

/** Deterministic pseudo-random generator, seeded once — this is presentation only, never fed into the simulation, so it does not need the run's own seeded Rng. */
function buildStars() {
  const list = [];
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return (seed % 1000) / 1000;
  };

  // Three depth bands. The far band is dense, dim and barely moves; the near band is sparse,
  // bright and fast. Parallax between them is what turns a flat sheet of dots into distance.
  const BANDS = [
    { count: 90, size: [0.5, 1.0], speed: [3, 8], brightness: 0.1 },
    { count: 48, size: [0.8, 1.6], speed: [14, 26], brightness: 0.18 },
    { count: 18, size: [1.0, 2.0], speed: [46, 78], brightness: 0.26 },
  ];

  BANDS.forEach((band, layer) => {
    for (let i = 0; i < band.count; i++) {
      list.push({
        x: rand(),
        y: rand(),
        size: band.size[0] + rand() * (band.size[1] - band.size[0]),
        speed: band.speed[0] + rand() * (band.speed[1] - band.speed[0]),
        brightness: band.brightness,
        layer,
        twinkle: rand() * TAU,
      });
    }
  });
  return list;
}

/**
 * A very faint field of drifting stars behind the play area — the "flying through space"
 * backdrop the floor grid's forward motion implies. Kept subtle: low, twinkling opacity and
 * no colour beyond a cool white, since this is atmosphere, not something to read mid-fight.
 * @param {CanvasRenderingContext2D} ctx @param {number} time
 */
/**
 * Three bands of stars at different speeds, sizes and brightnesses, so the black behind the
 * arena has actual depth instead of being one flat sheet of dots. The nearest band moves fast
 * enough to be drawn as short streaks rather than points, which is what sells the sense of
 * travelling rather than hanging still.
 * @param {CanvasRenderingContext2D} ctx @param {number} time
 * @param {number} [warp] 0..1 jump intensity; stretches every star into a streak
 */
export function drawStarfield(ctx, time, warp = 0) {
  if (!stars) stars = buildStars();
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  // Under thrust the whole sky is travelling, not just the near band: every star is pulled
  // into a streak and the field scrolls at jump speed. Doing it to the real starfield rather
  // than drawing a separate effect over the top is what makes the jump feel like the ship
  // moving through the same space it was already in.
  const rush = warp * warp;
  for (const star of stars) {
    const speed = star.speed * (1 + rush * 40);
    const y = (((star.y * viewport.height + time * speed) % viewport.height) + viewport.height) % viewport.height;
    const x = star.x * viewport.width;
    const twinkle = 0.75 + 0.25 * Math.sin(time * 0.8 + star.twinkle);
    ctx.globalAlpha = star.brightness * twinkle * (1 + warp * 1.6);

    const trail = star.layer === 2 ? speed * 0.045 : speed * 0.045 * rush;
    if (trail > 1.5) {
      ctx.strokeStyle = "#dfe9ff";
      ctx.lineWidth = star.size;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x, y - trail);
      ctx.lineTo(x, y);
      ctx.stroke();
    } else {
      ctx.fillStyle = star.layer === 0 ? "#9fb4dd" : "#dfe9ff";
      ctx.beginPath();
      ctx.arc(x, y, star.size, 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();
}

/**
 * The boss arena's eclipse: a dead black disc hanging over the room with its corona burning
 * around the rim. It sits behind the grid and above the floor, and the whole arena is dimmed
 * underneath it — a boss room should not look like a combat room with a bigger enemy in it.
 * @param {CanvasRenderingContext2D} ctx @param {number} time
 * @param {number} [healthRatio] 0..1, the live boss's own health share — 1 outside a real boss
 *   fight (shop/treasure/altar rooms borrow this same backdrop with no boss to read from, see
 *   renderScene()'s own call site). The corona reddens and gutters as it falls, the same
 *   reddening-toward-death cue every enemy and the boss's own body already use, so the whole
 *   sky reflects how the fight is going instead of sitting there as a fixed decal through it.
 */
function drawEclipse(ctx, time, healthRatio = 1) {
  const cx = arena.left + arena.width * 0.5;
  const cy = arena.top + arena.height * 0.3;
  const radius = arena.width * 0.42;
  const hurt = 1 - clamp(healthRatio, 0, 1);

  ctx.save();
  ctx.beginPath();
  ctx.rect(arena.left, arena.top, arena.width, arena.height);
  ctx.clip();

  // The corona: built from stacked rings rather than one gradient so it can breathe, with a
  // slow flicker that keeps it from reading as a static decal. The flicker itself sharpens and
  // quickens as the boss wears down — a calm breath early, a guttering candle near the end.
  const flicker = 0.85 + (0.15 + hurt * 0.25) * Math.sin(time * (1.7 + hurt * 3.5));
  ctx.globalCompositeOperation = "lighter";
  for (let i = 12; i >= 1; i--) {
    const t = i / 12;
    const alpha = (1 - t) ** 2.4 * (0.34 + hurt * 0.12) * flicker;
    ring(ctx, cx, cy, radius * (1 + t * 0.55), blendedRgba("#ffd696", "#ff4d3d", hurt * 0.8, alpha), radius * 0.09);
  }

  // Rays, turning slowly. Long, thin and few — a dozen would read as a cartoon sun. They speed
  // up with the same hurt ratio as everything else here, so the whole sky visibly agitates as
  // the fight nears its end instead of turning only redder.
  ctx.strokeStyle = blendedRgba("#ffe2b0", "#ff6b5c", hurt * 0.7, 0.09 * flicker);
  ctx.lineWidth = 2;
  for (let i = 0; i < 7; i++) {
    const a = time * (0.06 + hurt * 0.1) + (i / 7) * TAU;
    const inner = radius * 1.05;
    const outer = radius * (1.5 + 0.35 * Math.sin(time * 0.9 + i));
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * outer, cy + Math.sin(a) * outer);
    ctx.stroke();
  }

  // The occulting body itself: not quite pure black, so it still reads as an object rather
  // than a hole punched in the canvas. Its own rim glow reddens the same way the corona does.
  ctx.globalCompositeOperation = "source-over";
  circle(ctx, cx, cy, radius, "#02030a");
  ring(ctx, cx, cy, radius, blendedRgba("#ffecc8", "#ff8a72", hurt * 0.7, 0.55 * flicker), 2.2);

  ctx.restore();
}

/**
 * Bullets, the player and the ally cruiser actually lighting the floor they fly over. Drawn as
 * one additive pass between the grid and the fight, so the arena stops looking like flat
 * shapes floating on black and starts looking like a lit space.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/run.js').Run} run
 * @param {number} alpha
 */
function drawLightPass(ctx, run, alpha) {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";

  const player = run.player;
  drawLight(
    ctx,
    lerp(player.prevX, player.x, alpha),
    lerp(player.prevY, player.y, alpha),
    88,
    COLORS.player,
    0.15,
  );

  for (let i = 0; i < playerShots.count; i++) {
    const s = playerShots.items[i];
    drawLight(ctx, s.x, s.y, 46, COLORS.ally, 0.26);
  }
  for (let i = 0; i < enemyShots.count; i++) {
    const s = enemyShots.items[i];
    drawLight(ctx, s.x, s.y, 42, COLORS.enemyBullet, 0.3);
  }
  const cruiser = run.room?.cruiser;
  if (cruiser?.alive) drawLight(ctx, cruiser.x, cruiser.y, 110, COLORS.ally, 0.24);

  ctx.globalAlpha = 1;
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
 * Blends two hex colours *and* applies an alpha, in one step.
 *
 * Deliberately not `hexToRgba(lerpColor(a, b, t), alpha)`: lerpColor() in draw.js returns an
 * `rgb(...)` string, not a hex one, so feeding it to hexToRgba() above parses to NaN and
 * silently yields `rgba(0, 0, 0, alpha)` — pure black, which under the `lighter` composite the
 * eclipse's corona is drawn with means *invisible*, not merely wrong. The two helpers simply do
 * not compose, so anything needing both at once goes through here instead.
 * @param {string} from @param {string} to @param {number} t @param {number} alpha
 * @returns {string}
 */
function blendedRgba(from, to, t, alpha) {
  const a = parseInt(from.slice(1), 16);
  const b = parseInt(to.slice(1), 16);
  const r = Math.round(lerp((a >> 16) & 255, (b >> 16) & 255, t));
  const g = Math.round(lerp((a >> 8) & 255, (b >> 8) & 255, t));
  const bl = Math.round(lerp(a & 255, b & 255, t));
  return `rgba(${r}, ${g}, ${bl}, ${alpha})`;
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
/** A stand-in "floor" for the main menu's own planet — see drawMenuBackdrop() below, which has
 *  no real run/floor to read one from. Only `.index` is ever read by drawBackgroundPlanet(). */
const MENU_PLANET_THEME = { index: 2 };

/**
 * The same colour drawBackgroundPlanet() below picks for a room's own backdrop planet, pulled
 * out on its own so anything else drawn over that room — the room-clear wave, in particular —
 * can pick it up too rather than carrying a fixed colour of its own. Deterministic off the
 * exact same key (floor index and room index), so it always agrees with whatever planet is
 * actually on screen behind it.
 * @param {{index:number}} theme @param {number} roomIndex
 */
function planetColorFor(theme, roomIndex) {
  const key = theme.index * 37 + roomIndex;
  return PLANET_COLORS[key % PLANET_COLORS.length];
}

/** How long a planet swap takes to fully cross-fade — see drawBackgroundPlanet()'s own doc on
 *  why this only ever matters outside a real room warp. */
const PLANET_CROSSFADE_TIME = 2.5;
/** Last key drawn, and how far through a cross-fade away from it the backdrop currently is —
 *  module state rather than per-call, since drawBackgroundPlanet() itself is a pure function of
 *  (theme, roomIndex, time) with no run-scoped object to hang this off. */
let lastPlanetKey = /** @type {number|null} */ (null);
let lastPlanetTime = 0;
let planetFadeFrom = /** @type {number|null} */ (null);
let planetFadeElapsed = 0;

function drawBackgroundPlanet(ctx, theme, roomIndex, time, warp = 0) {
  const key = theme.index * 37 + roomIndex;
  const dt = Math.max(0, Math.min(0.25, time - lastPlanetTime));
  lastPlanetTime = time;

  // A real room warp already sells the change of scenery on its own (see the doc below on the
  // fall becoming a rush) — this cross-fade is only for Modo Oleadas' own tier changes, which
  // swap the planet mid-arena with no warp at all to cover for it, and used to just snap to a
  // different planet outright. Skipped entirely while an actual warp is under way, so the two
  // transition languages never fight each other.
  if (warp <= 0) {
    if (lastPlanetKey !== null && key !== lastPlanetKey) {
      planetFadeFrom = lastPlanetKey;
      planetFadeElapsed = 0;
    }
    if (planetFadeFrom !== null) {
      planetFadeElapsed += dt;
      if (planetFadeElapsed >= PLANET_CROSSFADE_TIME) {
        planetFadeFrom = null;
      } else {
        const progress = planetFadeElapsed / PLANET_CROSSFADE_TIME;
        drawOnePlanet(ctx, theme.index, planetFadeFrom, time, 0, 1 - progress);
        drawOnePlanet(ctx, theme.index, key, time, 0, progress);
        lastPlanetKey = key;
        return;
      }
    }
  }
  lastPlanetKey = key;
  drawOnePlanet(ctx, theme.index, key, time, warp, 1);
}

/**
 * The actual planet paint, keyed and positioned exactly as before — pulled out of
 * drawBackgroundPlanet() so a cross-fade can draw two of these (an outgoing and an incoming
 * key) at partial opacity instead of one at full.
 * @param {CanvasRenderingContext2D} ctx @param {number} themeIndex @param {number} key
 * @param {number} time @param {number} warp @param {number} alpha
 */
function drawOnePlanet(ctx, themeIndex, key, time, warp, alpha) {
  const side = key % 2 === 0 ? 1 : -1;
  const radius = arena.height * 0.42;
  const color = PLANET_COLORS[key % PLANET_COLORS.length];

  // A continuous downward drift — the ship visibly travelling past it, not a painting sitting
  // still next to the arena — that loops back above the top once it exits the bottom, plus a
  // small side-to-side sway for an organic feel. Each room's own key offsets both, so no two
  // rooms ever show the same planet at the same point in its fall.
  //
  // During a jump that drift becomes a rush: the same fall, many times faster, so the world
  // the player is leaving visibly drops away behind them and the one they arrive at comes up
  // to meet them. It is the same planet code either way — a jump is just this backdrop moving
  // at travel speed, which is exactly why the change of system never needs a cut.
  const fallSpeed = 9 + warp * 900;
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
    ctx.globalAlpha = 0.028 * alpha;
    ctx.fillStyle = hexToRgba(color, 1);
    ctx.beginPath();
    ctx.arc(cx, cy, radius * (1 + i * 0.09), 0, TAU);
    ctx.fill();
  }

  // Roughly a third of planets are ringed, a quarter carry a moon — deterministic off the same
  // key as everything else here, so a given room's planet never changes its mind about having
  // either from one frame to the next. Independent rolls, so both together is possible.
  const hasRings = key % 3 === 0;
  const hasMoon = key % 4 === 1;
  const ringTilt = 0.3 + (key % 5) * 0.05;
  const ringRx = radius * 1.85;
  const ringRy = radius * 0.5;

  // The ring's own back half, laid down before the body. The body's own fill fades to a low
  // alpha at its rim (see the gradient below — it's meant to blend into the haze, not read as
  // a hard-edged disc), which isn't opaque enough on its own to actually hide anything behind
  // it — so this half is explicitly clipped out of the planet's own disc area instead of
  // relying on the body drawn after it to cover it. That's what makes it read as passing
  // behind a solid sphere rather than just being the fainter of two overlapping strokes.
  if (hasRings) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.beginPath();
    ctx.rect(-ringRx * 1.5, -ringRx * 1.5, ringRx * 3, ringRx * 3);
    ctx.moveTo(radius, 0);
    ctx.arc(0, 0, radius, 0, TAU);
    ctx.clip("evenodd");
    ctx.rotate(ringTilt);
    ctx.globalAlpha = 0.3 * alpha;
    ctx.strokeStyle = hexToRgba(color, 1);
    ctx.lineWidth = radius * 0.2;
    ctx.beginPath();
    ctx.ellipse(0, 0, ringRx, ringRy, 0, Math.PI, TAU);
    ctx.stroke();
    ctx.restore();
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
  ctx.globalAlpha = alpha;
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, TAU);
  ctx.fill();

  // The ring's front half, over the body — plus one faint bright edge line for definition, same
  // trick a CD's rim catches light, kept subtle enough to stay inside the soft/hazy look
  // everything else on this backdrop already has.
  if (hasRings) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ringTilt);
    ctx.globalAlpha = 0.38 * alpha;
    ctx.strokeStyle = hexToRgba(color, 1);
    ctx.lineWidth = radius * 0.2;
    ctx.beginPath();
    ctx.ellipse(0, 0, ringRx, ringRy, 0, 0, Math.PI);
    ctx.stroke();
    ctx.globalAlpha = 0.12 * alpha;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = radius * 0.025;
    ctx.beginPath();
    ctx.ellipse(0, 0, ringRx, ringRy, 0, 0, Math.PI);
    ctx.stroke();
    ctx.restore();
  }

  // A small moon, drifting its own slow orbit around the planet — same soft-haze-plus-gradient
  // language as the planet itself, just scaled down.
  if (hasMoon) {
    const moonRadius = radius * 0.22;
    const moonAngle = time * 0.15 + key * 1.7;
    const moonOrbit = radius * 1.55;
    const mx = cx + Math.cos(moonAngle) * moonOrbit;
    const my = cy + Math.sin(moonAngle) * moonOrbit * 0.45;
    for (let i = 6; i >= 1; i--) {
      ctx.globalAlpha = 0.035 * alpha;
      ctx.fillStyle = hexToRgba(color, 1);
      ctx.beginPath();
      ctx.arc(mx, my, moonRadius * (1 + i * 0.12), 0, TAU);
      ctx.fill();
    }
    const moonGradient = ctx.createRadialGradient(
      mx - moonRadius * 0.3,
      my - moonRadius * 0.3,
      moonRadius * 0.05,
      mx,
      my,
      moonRadius,
    );
    moonGradient.addColorStop(0, hexToRgba(color, 0.75));
    moonGradient.addColorStop(0.7, hexToRgba(color, 0.4));
    moonGradient.addColorStop(1, hexToRgba(color, 0.12));
    ctx.globalAlpha = alpha;
    ctx.fillStyle = moonGradient;
    ctx.beginPath();
    ctx.arc(mx, my, moonRadius, 0, TAU);
    ctx.fill();
  }

  ctx.restore();
}

/**
 * The whole main-menu backdrop: a full-screen scrolling grid and an ordinary planet, the same
 * drawBackgroundPlanet() every combat room uses — swapped in for the earlier bespoke black-hole
 * centrepiece, which cost too much fill-rate for what it added. `arena` is already sized before
 * the menu ever shows (see updateArena() at boot in main.js), so this can call straight into
 * the real combat-room drawing code with a synthetic floor rather than needing a menu-only
 * variant. The travelling-through-space feel comes from the starfield itself (see main.js's own
 * drawStarfield() call, a small constant warp rather than anything drawn here).
 * @param {CanvasRenderingContext2D} ctx @param {number} time
 * @param {number} [bestFloor] the save's own deepest floor reached — folded into the same
 *   theme.index*37+roomIndex hash drawBackgroundPlanet() already keys its colour/side off, so
 *   the menu's planet genuinely changes as a player gets further rather than sitting on the
 *   same fixed one forever. A brand-new save (bestFloor 0) lands on the exact same planet the
 *   menu always used, so nothing changes for a first launch.
 */
export function drawMenuBackdrop(ctx, time, bestFloor = 0) {
  const w = viewport.width;
  const h = viewport.height;

  const theme = { index: MENU_PLANET_THEME.index + bestFloor };
  drawBackgroundPlanet(ctx, theme, 0, time, 0.1);

  // The same drifting-upward grid the arena uses, spanning the full screen and pulsing gently
  // on its own slow clock instead of a room's beat.
  const spacing = 44;
  const pulse = 0.05 + 0.02 * Math.sin(time * 0.9);
  ctx.save();
  ctx.strokeStyle = `rgba(77, 226, 255, ${pulse.toFixed(3)})`;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= w; x += spacing) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
  }
  const scroll = (time * 12) % spacing;
  for (let y = -spacing + scroll; y <= h; y += spacing) {
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * The elite room's security-alarm intro: a hard red pulse over the whole arena, fast enough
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
/**
 * The altar's own green portal, drawn once its exit actually opens — a slowly rotating vortex
 * of rings rather than a static circle, so it reads as something the room is doing rather
 * than a flat marker painted on the floor.
 * @param {CanvasRenderingContext2D} ctx @param {{x:number,y:number}} exit @param {number} time
 */
function drawAltarExit(ctx, exit, time) {
  withGlow(ctx, "rgba(93, 255, 160, 0.6)", 18, () => {
    for (let i = 0; i < 3; i++) {
      const radius = 10 + i * 7 + Math.sin(time * 2 + i) * 2;
      const alpha = 0.5 - i * 0.12;
      ring(ctx, exit.x, exit.y, radius, `rgba(93, 255, 160, ${alpha.toFixed(2)})`, 2);
    }
  });
  circle(ctx, exit.x, exit.y, 5, "#eafff2");
}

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
    // The name and price used to be drawn right here, but that put them through the bloom
    // pass with everything else — fine for a glowing icon, unreadable for 11px text sitting
    // right next to a neon glow. drawPedestalLabels() below draws the same text again, after
    // post-processing has already run, so it stays crisp. See renderScene()'s caller.
  }
}

/**
 * The pedestal name and price, drawn as a second pass over the finished, bloomed frame.
 *
 * Deliberately separate from drawPedestals(): the glowing marker belongs in the world and
 * should bloom like everything else, but the shop is the one place in the game where reading
 * small text quickly actually matters, and bloom is exactly what was making it swim.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/run.js').Run} run
 * @param {number} time
 */
export function drawPedestalLabels(ctx, run, time) {
  const room = run.room;
  if (!room) return;

  for (const item of room.pedestals) {
    if (item.taken) continue;
    const usable = pedestalAvailable(run, item);
    const style = PEDESTAL_STYLE[item.kind] ?? PEDESTAL_STYLE.ability;
    const isShop = item.kind === "shop";
    const baseColor = isShop ? (RARITY_COLORS[item.rarity] ?? style.color) : style.color;
    const color = usable || isShop ? baseColor : "#3a4759";
    const bob = usable ? Math.sin(time * 2.5 + item.x) * 2 : 0;

    if (item.label) drawGoodsName(ctx, item.label, item.x, item.y - 30, color);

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
    if (price) text(ctx, price, item.x, item.y + bob + 40, 13, priceColor);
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
/**
 * A minefield room's static hazards: a dim red core with a slow pulsing ring, planted and
 * motionless — the danger reads from stillness, not motion, so it never gets mistaken for a
 * bullet or a pickup.
 * @param {CanvasRenderingContext2D} ctx @param {{x:number,y:number,radius:number}[]} mines
 * @param {number} time
 */
function drawMines(ctx, mines, time) {
  for (let i = 0; i < mines.length; i++) {
    const mine = mines[i];
    const pulse = 0.5 + 0.5 * Math.sin(time * 2.4 + i * 1.7);
    ctx.save();
    ctx.globalAlpha = 0.35 + pulse * 0.25;
    ctx.strokeStyle = "#ff5d3d";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(mine.x, mine.y, mine.radius * (0.75 + pulse * 0.25), 0, Math.PI * 2);
    ctx.stroke();

    ctx.globalAlpha = 0.9;
    ctx.fillStyle = "#5a1a10";
    ctx.beginPath();
    ctx.arc(mine.x, mine.y, mine.radius * 0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ff5d3d";
    ctx.beginPath();
    ctx.arc(mine.x, mine.y, mine.radius * 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

/**
 * Vortice Anclado's own open wells — a slowly-rotating ring of short inward-facing streaks, so
 * the pull direction reads even in a single still frame, not just from watching enemies drift.
 * @param {CanvasRenderingContext2D} ctx @param {{x:number,y:number,radius:number,timeLeft:number}[]} vortices
 * @param {number} time
 */
function drawVortices(ctx, vortices, time) {
  for (let i = 0; i < vortices.length; i++) {
    const v = vortices[i];
    // Fades out over its last half-second rather than popping out of existence.
    const alpha = Math.min(1, v.timeLeft / 0.5);
    ctx.save();
    ctx.globalAlpha = alpha;
    withGlow(ctx, "rgba(122, 61, 255, 0.55)", 16, () => {
      ring(ctx, v.x, v.y, v.radius * 0.9, "rgba(122, 61, 255, 0.35)", 2);
    });
    const spin = time * 1.6 + i * 2.1;
    ctx.strokeStyle = "#b28cff";
    ctx.lineWidth = 2;
    const streaks = 8;
    for (let s = 0; s < streaks; s++) {
      const a = spin + (s / streaks) * TAU;
      const outer = v.radius * 0.85;
      const inner = outer - 12;
      ctx.beginPath();
      ctx.moveTo(v.x + Math.cos(a) * outer, v.y + Math.sin(a) * outer);
      ctx.lineTo(v.x + Math.cos(a) * inner, v.y + Math.sin(a) * inner);
      ctx.stroke();
    }
    circle(ctx, v.x, v.y, 6, "#2a0a5e");
    ctx.restore();
  }
}

/**
 * Baliza Orbital's own telegraph — a tightening reticle over whatever it just marked, so the
 * strike lands as a payoff the player actually saw coming rather than an ambush. Reads straight
 * off run.arsenal.shells; ordinary bombardment shells (no `marker`) are left untouched, same as
 * they always have been.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{x:number,y:number,delay:number,radius?:number,marker?:boolean}[]} shells
 * @param {number} time
 */
function drawBeaconMarkers(ctx, shells, time) {
  for (let i = 0; i < shells.length; i++) {
    const shell = shells[i];
    if (!shell.marker) continue;
    // 1 the instant it's marked, tightening to 0 right as the strike lands.
    const progress = clamp(shell.delay / 1.1, 0, 1);
    const pulse = 0.6 + 0.4 * Math.sin(time * 10);
    ctx.save();
    ctx.globalAlpha = 0.55 + pulse * 0.25;
    ctx.strokeStyle = "#5cffb0";
    ctx.lineWidth = 2;
    ring(ctx, shell.x, shell.y, 10 + progress * 26, "rgba(92, 255, 176, 0.6)", 2);
    // Four corner ticks closing in on the centre, the universal "targeted" shape.
    const r = 10 + progress * 26;
    for (let c = 0; c < 4; c++) {
      const a = (c / 4) * TAU + Math.PI / 4;
      const x1 = shell.x + Math.cos(a) * r;
      const y1 = shell.y + Math.sin(a) * r;
      const x2 = shell.x + Math.cos(a) * (r - 6);
      const y2 = shell.y + Math.sin(a) * (r - 6);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.restore();
  }
}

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

    if (p.kind === "bossOrb") {
      // The single most important object in a boss room — the fight cannot be won without
      // every one of them — so it is the loudest pickup in the game: a bright multi-ring
      // beacon that no amount of bullet clutter can bury. The last one is gold and louder
      // still, since by then it is the only thing left in the room worth looking at.
      // The final one is gold: a dense, hard, intensely lit bead rather than a bigger green
      // one. Deliberately *not* given rays or a wide corona — that read as a small sun
      // hanging in the arena instead of as an object to go and pick up.
      const golden = p.value > 0;
      const pulse = 0.9 + 0.1 * Math.sin(time * (golden ? 7 : 4));
      const core = golden ? "#ffcf1a" : "#5dffa0";
      const halo = golden ? "255, 207, 26" : "93, 255, 160";
      const rings = golden ? 2 : 3;
      for (let r = rings; r >= 1; r--) {
        ring(ctx, x, y + bob, (10 + r * 6) * pulse, `rgba(${halo}, ${0.3 / r})`, 2);
      }
      withGlow(ctx, `rgba(${halo}, 0.95)`, golden ? 20 : 24, () => {
        circle(ctx, x, y + bob, (golden ? 9.5 : 10) * pulse, core);
      });
      // A tight white-hot centre is what makes it read as intense rather than merely big.
      circle(ctx, x, y + bob, golden ? 4.5 : 4, "#fffdf0");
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

    if (p.kind === "medicCall") {
      // Its own green, distinct from the plain heal cross's paler shade — this one calls in
      // a whole ship, not a handful of HP.
      const pulse = 0.85 + 0.15 * Math.sin(time * 3);
      ring(ctx, x, y + bob, 13 * pulse, "rgba(70, 230, 140, 0.35)", 2);
      withGlow(ctx, "rgba(70, 230, 140, 0.85)", 18, () => {
        circle(ctx, x, y + bob, 8 * pulse, "#2fdc7f");
      });
      ctx.fillStyle = "#eafff2";
      ctx.fillRect(x - 4, y + bob - 1.4, 8, 2.8);
      ctx.fillRect(x - 1.4, y + bob - 4, 2.8, 8);
      continue;
    }

    if (p.kind === "emergencyCall") {
      // Test-menu only: a flare-orange pulse, distinct from every other pickup's own hue —
      // reads as a distress beacon rather than a reward.
      const pulse = 0.8 + 0.2 * Math.sin(time * 5);
      ring(ctx, x, y + bob, 14 * pulse, "rgba(255, 140, 40, 0.4)", 2);
      withGlow(ctx, "rgba(255, 140, 40, 0.9)", 20, () => {
        circle(ctx, x, y + bob, 8 * pulse, "#ff8c28");
      });
      circle(ctx, x, y + bob, 3, "#fff3e0");
      continue;
    }

    if (p.kind === "cruiserCall") {
      // Its own hue too, and bigger than the ally-squad orb — this one calls in something a
      // whole size class larger, and it should look like it before it is even collected.
      const pulse = 0.85 + 0.15 * Math.sin(time * 2.6);
      ring(ctx, x, y + bob, 16 * pulse, "rgba(255, 154, 61, 0.35)", 2);
      ring(ctx, x, y + bob, 10 * pulse, "rgba(255, 154, 61, 0.5)", 1.5);
      withGlow(ctx, "rgba(255, 154, 61, 0.9)", 22, () => {
        circle(ctx, x, y + bob, 9 * pulse, "#ff9a3d");
      });
      circle(ctx, x, y + bob, 3.5, "#fff5e8");
      continue;
    }

    if (p.kind === "girlfriendCall") {
      // Her own pink, the exact hue the pinkUnlocked ship colour uses (see SHIP_COLORS in
      // balance.js) — the same find that unlocks it should look like it while still on the
      // ground. Previously had no dedicated case at all and fell through to the plain gold
      // coin below, which is why it never actually read as pink in game.
      const pulse = 0.85 + 0.15 * Math.sin(time * 3.2);
      ring(ctx, x, y + bob, 14 * pulse, "rgba(255, 110, 220, 0.35)", 2);
      withGlow(ctx, "rgba(255, 110, 220, 0.9)", 20, () => {
        circle(ctx, x, y + bob, 8.5 * pulse, "#ff6edc");
      });
      circle(ctx, x, y + bob, 3, "#fff0fb");
      continue;
    }

    if (p.kind === "soul") {
      // El Coleccionista de Almas' own coin: the exact same diamond-and-ring shape gold uses
      // below, just bleached to white — the shape says "this is loot", the colour says "not
      // gold any more" the instant this ability is picked up.
      ctx.save();
      ctx.globalAlpha = 0.45;
      ring(ctx, x, y + bob, 8, "rgba(244, 244, 251, 0.55)", 1.5);
      withGlow(ctx, "rgba(244, 244, 251, 0.7)", 12, () => {
        polygon(ctx, x, y + bob, 6, 4, "#ffffff", spin);
      });
      polygon(ctx, x, y + bob, 2.6, 4, "#ffffff", spin);
      ctx.restore();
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

/** How long Eclipse's blackout lasts — mirrors ECLIPSE_DURATION in run.js. */
const ECLIPSE_DURATION = 1;

/**
 * Eclipse's blackout: a full-screen fade to black and back, not a hard cut — the "efecto
 * fundido a negro" the ability was asked for. `elapsed` is `run.eclipseActive`, which counts
 * up from just-triggered to ECLIPSE_DURATION, so the fade shape is entirely a function of it:
 * eased in over the first fifth, held solid through the middle, eased back out over the last
 * fifth.
 * @param {CanvasRenderingContext2D} ctx @param {number} elapsed seconds into the blackout
 */
export function drawEclipseOverlay(ctx, elapsed) {
  const progress = clamp(elapsed / ECLIPSE_DURATION, 0, 1);
  const fadeFraction = 0.2;
  let alpha;
  if (progress < fadeFraction) alpha = progress / fadeFraction;
  else if (progress > 1 - fadeFraction) alpha = (1 - progress) / fadeFraction;
  else alpha = 1;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, viewport.width, viewport.height);
  ctx.restore();
}

/**
 * Constelacion: a faint line joining each consecutive pair of live player shots — the actual
 * damage line combat.js's updateConstellation() checks against, drawn at full opacity so its
 * reach is never a guess.
 * @param {CanvasRenderingContext2D} ctx @param {number} time
 */
function drawConstellation(ctx, time) {
  if (playerShots.count < 2) return;
  const links = Math.min(playerShots.count - 1, 6);
  const items = playerShots.items;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.strokeStyle = "#c77dff";
  ctx.lineWidth = 1.6;
  ctx.globalAlpha = 0.5 + 0.15 * Math.sin(time * 6);
  for (let i = 0; i < links; i++) {
    ctx.beginPath();
    ctx.moveTo(items[i].x, items[i].y);
    ctx.lineTo(items[i + 1].x, items[i + 1].y);
    ctx.stroke();
  }
  ctx.restore();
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

/**
 * The player's heavy arsenal: rockets in flight, mines on the deck, and the beams.
 *
 * Drawn in that order deliberately — the beam is the loudest thing on screen when it is up,
 * so it goes last and sits over everything else it is cutting through.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/run.js').Run} run
 * @param {number} alpha
 */
function drawArsenal(ctx, run, alpha) {
  // --- Rockets: the player's own, deliberately blue-white so they are never confused with
  // the red enemy missiles drawn just above. Same silhouette, opposite colour: the shape
  // says "missile", the colour says whose.
  for (let i = 0; i < rockets.count; i++) {
    const r = rockets.items[i];
    const x = lerp(r.prevX, r.x, alpha);
    const y = lerp(r.prevY, r.y, alpha);
    const angle = Math.atan2(r.vy, r.vx);

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    withGlow(ctx, "rgba(120, 220, 255, 0.85)", 14, () => {
      ctx.fillStyle = "#8fe4ff";
      ctx.beginPath();
      ctx.moveTo(10, 0);
      ctx.lineTo(-6, 4.5);
      ctx.lineTo(-3, 0);
      ctx.lineTo(-6, -4.5);
      ctx.closePath();
      ctx.fill();
    });
    // Fins, so it reads as ordnance rather than a fast bullet.
    ctx.strokeStyle = "#d8f6ff";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-4, -4.5);
    ctx.lineTo(-8, -6.5);
    ctx.moveTo(-4, 4.5);
    ctx.lineTo(-8, 6.5);
    ctx.stroke();
    ctx.restore();
  }

  // --- Mines: a dim, blinking shell while arming, a live spiked disc once hot. The two
  // states have to be unmistakable, because one is safe to stand on and the other is not.
  for (let i = 0; i < mines.count; i++) {
    const m = mines.items[i];
    const arming = m.arm > 0;
    const blink = 0.5 + 0.5 * Math.sin(m.pulse * (arming ? 9 : 4));

    if (arming) {
      ring(ctx, m.x, m.y, 7, `rgba(140, 160, 180, ${(0.3 + blink * 0.3).toFixed(3)})`, 1.5);
      circle(ctx, m.x, m.y, 3, "#5b6b7a");
      continue;
    }

    withGlow(ctx, "rgba(255, 176, 61, 0.6)", 12, () => {
      circle(ctx, m.x, m.y, 5.5, "#2a1a08");
    });
    ctx.strokeStyle = "#ffb03d";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(m.x, m.y, 5.5, 0, TAU);
    ctx.stroke();
    // Prongs around the casing, turning slowly so a live mine is visibly alive.
    ctx.lineWidth = 1.4;
    for (let p = 0; p < 6; p++) {
      const a = m.pulse * 0.8 + (p / 6) * TAU;
      ctx.beginPath();
      ctx.moveTo(m.x + Math.cos(a) * 5.5, m.y + Math.sin(a) * 5.5);
      ctx.lineTo(m.x + Math.cos(a) * 9, m.y + Math.sin(a) * 9);
      ctx.stroke();
    }
    circle(ctx, m.x, m.y, 2, blink > 0.5 ? "#ffe9a8" : "#ff6b3d");
    // The trigger radius, faint — the player has to be able to read where it will go off.
    ring(ctx, m.x, m.y, 34, `rgba(255, 176, 61, ${(0.06 + blink * 0.06).toFixed(3)})`, 1);
  }

  // --- Beams: an actual lance of light, not a line of dots. Built from three stacked
  // strokes (wide soft halo, solid body, white-hot core) which is what sells it as a beam
  // rather than a thick line, plus a flare at the muzzle and a scorch where it lands.
  for (let i = 0; i < beams.count; i++) {
    const b = beams.items[i];
    // Punches in fast and fades out over its tail, so it has a visible strike and release.
    const t = b.maxLife > 0 ? b.life / b.maxLife : 0;
    const intensity = Math.min(1, t * 3.5) * (0.75 + 0.25 * Math.sin(run.time * 40));

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";

    ctx.strokeStyle = `rgba(90, 200, 255, ${(0.16 * intensity).toFixed(3)})`;
    ctx.lineWidth = b.width * 4.5;
    ctx.beginPath();
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(b.endX, b.endY);
    ctx.stroke();

    ctx.strokeStyle = `rgba(150, 230, 255, ${(0.5 * intensity).toFixed(3)})`;
    ctx.lineWidth = b.width * 1.8;
    ctx.beginPath();
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(b.endX, b.endY);
    ctx.stroke();

    ctx.strokeStyle = `rgba(255, 255, 255, ${(0.95 * intensity).toFixed(3)})`;
    ctx.lineWidth = Math.max(1.5, b.width * 0.55);
    ctx.beginPath();
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(b.endX, b.endY);
    ctx.stroke();

    // Muzzle flare, pulsing hard at the emitter.
    const flare = b.width * (2.2 + 0.5 * Math.sin(run.time * 32));
    circle(ctx, b.x, b.y, flare * intensity, `rgba(200, 245, 255, ${(0.5 * intensity).toFixed(3)})`);
    circle(ctx, b.x, b.y, flare * 0.5 * intensity, `rgba(255, 255, 255, ${(0.8 * intensity).toFixed(3)})`);
    ctx.restore();
  }
}

/**
 * A lumpy rock silhouette, cheap and deterministic per asteroid via its own fixed seed. Less
 * spiky than a plain wobbled polygon reads — real asteroids are rounded and cratered, not
 * star-shaped — and a rim-lit gradient plus a couple of crater pits sell the "rock", not
 * just "irregular blob".
 */
/**
 * The comet event: a pulsing warning line the full length of its eventual flight path during
 * the "warning" phase, then the comet itself — a bright core with a long trailing tail — once
 * it actually crosses during "firing".
 * @param {CanvasRenderingContext2D} ctx
 * @param {ReturnType<typeof import('../game/comet.js').createCometState>} comet
 * @param {number} time
 */
function drawComet(ctx, comet, time) {
  if (comet.phase === "warning") {
    const pulse = 0.4 + 0.35 * Math.abs(Math.sin(time * 10));
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.strokeStyle = "#ff5c3d";
    ctx.globalAlpha = pulse;
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 10]);
    ctx.beginPath();
    ctx.moveTo(comet.fromX, comet.fromY);
    ctx.lineTo(comet.toX, comet.toY);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (comet.phase !== "firing") return;

  const dirX = Math.cos(comet.angle);
  const dirY = Math.sin(comet.angle);
  const tailLength = 140;

  ctx.save();
  ctx.globalCompositeOperation = "lighter";

  // The tail: a tapering gradient stroke behind the core, along the exact line it travels.
  const tailGradient = ctx.createLinearGradient(
    comet.x - dirX * tailLength,
    comet.y - dirY * tailLength,
    comet.x,
    comet.y,
  );
  tailGradient.addColorStop(0, "rgba(255, 140, 61, 0)");
  tailGradient.addColorStop(1, "rgba(255, 220, 160, 0.9)");
  ctx.strokeStyle = tailGradient;
  ctx.lineWidth = 26;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(comet.x - dirX * tailLength, comet.y - dirY * tailLength);
  ctx.lineTo(comet.x, comet.y);
  ctx.stroke();

  // The core: a bright white-hot centre over a warm orange body.
  circle(ctx, comet.x, comet.y, 22, "#ff5c3d");
  circle(ctx, comet.x, comet.y, 12, "#ffe9c4");
  ctx.restore();
}

/** @param {CanvasRenderingContext2D} ctx @param {{items: any[], count: number}} pool */
function drawAsteroidPool(ctx, pool) {
  const items = pool.items;
  for (let i = 0; i < pool.count; i++) {
    const a = items[i];
    // Each rock's own corner count, rolled at spawn — no two asteroids in a room read as the
    // same silhouette copy-pasted. More points than before, and less wobble amplitude, so the
    // outline reads as lumpy rather than jagged.
    const points = Math.max(10, a.sides ?? 10);
    ctx.save();
    ctx.translate(a.x, a.y);
    ctx.rotate(a.spin);

    // A soft directional gradient rather than a flat fill — one side catches the light, the
    // other falls into shadow, which is most of what makes a silhouette read as a solid,
    // roughly-spherical body instead of a flat painted shape.
    const gradient = ctx.createLinearGradient(-a.radius, -a.radius, a.radius, a.radius);
    gradient.addColorStop(0, "#9c8a72");
    gradient.addColorStop(0.55, "#7a6a58");
    gradient.addColorStop(1, "#4a3f34");

    ctx.fillStyle = gradient;
    ctx.strokeStyle = "#2e261f";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let p = 0; p < points; p++) {
      const angle = (p / points) * TAU;
      // A cheap deterministic wobble off the asteroid's own seed, so its silhouette stays
      // fixed frame to frame instead of crawling. Tighter than before (0.82..1.0 rather than
      // 0.4..1.0) — a lumpy boulder, not a spiky asterisk.
      const wobble = 0.88 + 0.09 * Math.sin(angle * 3 + a.seed) + 0.03 * Math.sin(angle * 5 + a.seed * 1.7);
      const r = a.radius * wobble;
      const px = Math.cos(angle) * r;
      const py = Math.sin(angle) * r;
      if (p === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Two or three craters, deterministically placed from the asteroid's own seed so they
    // never crawl or reshuffle between frames — small dark pits with a thin rim highlight.
    const craterCount = 2 + (Math.floor(a.seed * 3.7) % 2);
    for (let c = 0; c < craterCount; c++) {
      const ca = a.seed * (2.1 + c * 1.9) + c * 2.4;
      const cd = a.radius * (0.25 + 0.35 * Math.abs(Math.sin(a.seed * (1.3 + c))));
      const cx = Math.cos(ca) * cd;
      const cy = Math.sin(ca) * cd;
      const cr = a.radius * (0.14 + 0.08 * Math.abs(Math.sin(a.seed * (0.6 + c * 2))));
      ctx.fillStyle = "rgba(30, 24, 18, 0.55)";
      ctx.beginPath();
      ctx.arc(cx, cy, cr, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = "rgba(160, 140, 115, 0.35)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx - cr * 0.25, cy - cr * 0.25, cr * 0.85, 0, TAU);
      ctx.stroke();
    }

    ctx.restore();
  }
}

/**
 * The snake's own body, minus its tail: the generic per-enemy render pass already draws one
 * plain ball at `e.x/e.y`, which is kept pinned to the current tail (the one hittable point —
 * see the "snake" behaviour in enemies.js). Everything ahead of that, up to the head, is purely
 * decorative and drawn here, sampled off the same recorded trail the tail itself comes from.
 * @param {CanvasRenderingContext2D} ctx
 */
function drawSnakeBody(ctx) {
  for (let i = 0; i < enemies.count; i++) {
    const e = enemies.items[i];
    if (e.behavior !== "snake" || e.snakeSegments <= 1) continue;
    for (let seg = 0; seg < e.snakeSegments - 1; seg++) {
      const p = sampleSnakeTrail(e.snakeTrail, seg * SNAKE_SEGMENT_SPACING);
      if (!p) continue;
      const bodyColor = e.flash > 0 ? "#ffffff" : e.snakeEnraged ? "#ff2d2d" : e.color;
      circle(ctx, p.x, p.y, e.size * 0.92, lerpColor(bodyColor, "#05060a", 0.74));
      ring(ctx, p.x, p.y, e.size * 0.92, lerpColor(bodyColor, "#ffffff", 0.28), 1.4);
    }
  }
}

/**
 * Every live chainer currently latched on gets its own drawn chain to whichever it's actually
 * hauling on — the player, or the ally ship if that's what was closer when it latched (see
 * enemies.js's own closer-of-the-two targeting). A short, taut, slightly jittery link, since
 * unlike the bounty hunter's own long haul this is a close, violent hold, not a slow reel-in.
 * @param {CanvasRenderingContext2D} ctx @param {import('../game/run.js').Run} run
 */
function drawChainerLinks(ctx, run) {
  const player = run.player;
  const girlfriend = run.girlfriend;
  for (let i = 0; i < enemies.count; i++) {
    const e = enemies.items[i];
    if (e.behavior !== "chainer" || e.state !== "chaining") continue;

    // Whichever of the two is actually closer, same tie-break the enemy's own AI uses.
    let tx = player.x;
    let ty = player.y;
    if (girlfriend.active) {
      const dPlayer = (player.x - e.x) ** 2 + (player.y - e.y) ** 2;
      const dGirl = (girlfriend.x - e.x) ** 2 + (girlfriend.y - e.y) ** 2;
      if (dGirl < dPlayer) {
        tx = girlfriend.x;
        ty = girlfriend.y;
      }
    }

    const dx = tx - e.x;
    const dy = ty - e.y;
    const dist = Math.hypot(dx, dy) || 1;
    const jitter = Math.sin(performance.now() * 0.05 + i * 7) * 2.5;
    const nx = -dy / dist;
    const ny = dx / dist;

    ctx.save();
    ctx.strokeStyle = "#c9455c";
    ctx.lineWidth = 2.4;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.moveTo(e.x, e.y);
    ctx.lineTo(e.x + dx * 0.5 + nx * jitter, e.y + dy * 0.5 + ny * jitter);
    ctx.lineTo(tx, ty);
    ctx.stroke();
    ctx.restore();
  }
}

/**
 * The chain tug-of-war: the real, physical link is between the hunter and the player — it's
 * the hunter doing the dragging, walking itself toward a fixed green portal and towing the
 * player along behind on the chain the whole way. The portal never pulls on its own; it's only
 * ever the destination. Tautness and colour on the real chain climb with how close the player
 * actually is to the hunter; the thin guide line to the portal just shows how much leash the
 * hunter itself still has left to close.
 * @param {CanvasRenderingContext2D} ctx @param {import('../game/run.js').Run} run
 */
function drawBountyChain(ctx, run) {
  /** @type {any} */
  let hunter = null;
  for (let i = 0; i < enemies.count; i++) {
    if (enemies.items[i].id === "bountyHunter") {
      hunter = enemies.items[i];
      break;
    }
  }
  if (!hunter) return;

  const player = run.player;
  const portalX = run.bountyPortalX;
  const portalY = run.bountyPortalY;

  const dx = hunter.x - player.x;
  const dy = hunter.y - player.y;
  const dist = Math.hypot(dx, dy) || 1;
  // How taut the actual chain is — the only thing the rope's own colour and thickness react
  // to, since that's the link doing the real dragging.
  const tension = clamp(1 - dist / 340, 0, 1);
  const color = lerpColor("#9db4ff", "#ff3d3d", tension);

  // A slight zig-zag along the line, tighter and faster as tension climbs, rather than a
  // dead-straight rope — reads as something under load, not a ruler.
  const links = Math.max(4, Math.round(dist / 26));
  const wobbleAmp = 4 + tension * 6;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4 + tension * 2.4;
  ctx.globalAlpha = 0.85;
  ctx.beginPath();
  ctx.moveTo(player.x, player.y);
  for (let i = 1; i < links; i++) {
    const t = i / links;
    const px = player.x + dx * t;
    const py = player.y + dy * t;
    const side = i % 2 === 0 ? 1 : -1;
    const wobble = Math.sin(performance.now() * 0.018 + i) * wobbleAmp * side;
    const nx = -dy / dist;
    const ny = dx / dist;
    ctx.lineTo(px + nx * wobble, py + ny * wobble);
  }
  ctx.lineTo(hunter.x, hunter.y);
  ctx.stroke();

  // A thin, undulation-free guide from the hunter to the portal — not a physical pull, just
  // showing how much of its own advance the hunter still has left before the leash runs out.
  ctx.globalAlpha = 0.3;
  ctx.lineWidth = 1.4;
  ctx.setLineDash([6, 7]);
  ctx.beginPath();
  ctx.moveTo(hunter.x, hunter.y);
  ctx.lineTo(portalX, portalY);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // How close the player specifically is to the portal — the only thing that actually decides
  // capture — separate from the rope's own tension, since the hunter closing distance doesn't
  // by itself mean the player is anywhere near it yet.
  const portalDist = Math.hypot(portalX - player.x, portalY - player.y);
  const portalProximity = clamp(1 - portalDist / 520, 0, 1);
  withGlow(ctx, "rgba(93, 255, 160, 0.7)", 22, () => {
    for (let i = 0; i < 3; i++) {
      const radius = (12 + i * 9) * (0.7 + portalProximity * 0.5);
      const alpha = 0.55 - i * 0.13;
      ring(ctx, portalX, portalY, radius, `rgba(93, 255, 160, ${alpha.toFixed(2)})`, 2);
    }
  });
}

/** Both asteroid pools share the same silhouette — the field's own rocks are just a second,
 *  denser, non-looting population layered on top of the ordinary rare one. */
function drawAsteroids(ctx) {
  drawAsteroidPool(ctx, asteroids);
  drawAsteroidPool(ctx, fieldAsteroids);
}

/**
 * The rescue cruiser: the player's own square language, stretched into a rectangle and drawn
 * with a small health bar above it — it can be shot down, so its condition has to be legible
 * at a glance the same way the player's own health is.
 * @param {CanvasRenderingContext2D} ctx
 * @param {ReturnType<typeof import('../game/cruiser.js').createCruiser>} cruiser
 */
function drawCruiser(ctx, cruiser) {
  let { x, y } = cruiser;

  // No health bar: its own body reddens with damage instead, the same language every other
  // ship in the game uses now.
  let bodyColor = COLORS.ally;
  if (cruiser.flash <= 0 && cruiser.health < cruiser.maxHealth) {
    bodyColor = lerpColor(COLORS.ally, "#ff2d2d", 1 - cruiser.health / cruiser.maxHealth);
  }

  // Departing: a shrink-and-streak out through hyperspace, the same passage language the room
  // transition and the titan's arrival both use — now with actual outward travel added
  // (render-only; the simulation's own cruiser.x/y never move once departing starts, so this
  // costs nothing to combat logic), so it reads as the ship deliberately leaving in the
  // direction it's facing rather than just shrinking in place wherever it happened to drift to.
  let scale = 1;
  let alpha = 1;
  if (cruiser.departing) {
    const t = clamp(1 - cruiser.departTimer / CRUISER_DEPART_DURATION, 0, 1);
    scale = 1 - t * 0.85;
    alpha = 1 - t;
    const travel = t * t * 340;
    x += Math.cos(cruiser.facing) * travel;
    y += Math.sin(cruiser.facing) * travel;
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
  // the same near-death smoke language every other big hull now uses. The rescue ship's own
  // trail is much heavier throughout, whatever its health — it's meant to read as visibly
  // crippled the whole way across, not just once it's actually low.
  if (!cruiser.departing) {
    const wounded = cruiser.variant === "rescue";
    if (Math.random() < (wounded ? 0.95 : 0.5)) {
      smoke(x - Math.cos(cruiser.facing) * cruiser.halfWidth, y - Math.sin(cruiser.facing) * cruiser.halfWidth, {
        size: wounded ? 6 : 3.5,
        life: wounded ? 1.4 : 0.9,
        speed: wounded ? 10 : 6,
      });
    }
    if (cruiser.health < cruiser.maxHealth * 0.4 && Math.random() < 0.35) {
      smoke(x + (Math.random() - 0.5) * cruiser.halfWidth, y + (Math.random() - 0.5) * cruiser.halfWidth, {
        size: 5,
        life: 1,
      });
    }
  }

  // A real capital ship rather than a rectangle: a tapered hull with a raised bridge, a spine
  // running its length, sponsons out on both flanks and a bank of engines at the stern. Built
  // in its own local space — nose pointing along +X — and rotated into place once.
  const hw = cruiser.halfWidth;
  const hh = cruiser.halfHeight;
  const hull = cruiser.flash > 0 ? "#ffffff" : lerpColor(bodyColor, "#05060a", 0.66);
  const edge = cruiser.flash > 0 ? "#ffffff" : bodyColor;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.rotate(cruiser.facing);
  ctx.scale(scale, scale);

  // Engine bank at the stern, burning continuously.
  if (!cruiser.departing) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const burn = 0.72 + 0.28 * Math.sin(performance.now() * 0.012);
    ctx.lineCap = "round";
    for (const side of [-0.55, 0, 0.55]) {
      ctx.strokeStyle = COLORS.ally;
      ctx.globalAlpha = 0.6 * burn;
      ctx.lineWidth = hh * 0.42;
      ctx.beginPath();
      ctx.moveTo(-hw * 0.98, hh * side);
      ctx.lineTo(-hw * (1.05 + 0.32 * burn), hh * side);
      ctx.stroke();
    }
    ctx.restore();
  }

  withGlow(ctx, COLORS.allyGlow, 16, () => {
    // Hull: blunt stern, long flanks, tapered nose.
    ctx.beginPath();
    ctx.moveTo(hw, 0);
    ctx.lineTo(hw * 0.5, -hh);
    ctx.lineTo(-hw * 0.72, -hh);
    ctx.lineTo(-hw, -hh * 0.55);
    ctx.lineTo(-hw, hh * 0.55);
    ctx.lineTo(-hw * 0.72, hh);
    ctx.lineTo(hw * 0.5, hh);
    ctx.closePath();
    ctx.fillStyle = hull;
    ctx.fill();
    ctx.strokeStyle = edge;
    ctx.lineWidth = 2;
    ctx.stroke();
  });

  // Flank sponsons — the blisters the turrets are actually mounted in.
  ctx.fillStyle = hull;
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1.4;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(-hw * 0.05, hh * 0.92 * side, hw * 0.3, hh * 0.34, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();
  }

  // Spine, and the bridge sitting on it.
  ctx.strokeStyle = `rgba(77, 226, 255, 0.55)`;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(-hw * 0.8, 0);
  ctx.lineTo(hw * 0.72, 0);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(hw * 0.34, -hh * 0.5);
  ctx.lineTo(hw * 0.05, -hh * 0.5);
  ctx.lineTo(hw * 0.05, hh * 0.5);
  ctx.lineTo(hw * 0.34, hh * 0.5);
  ctx.closePath();
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  // Running lights down the flanks.
  ctx.fillStyle = "#eafcff";
  for (const fx of [-0.5, -0.15, 0.2]) {
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(hw * fx, hh * 0.78 * side, hh * 0.1, 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();

  if (!cruiser.departing) {
    // Seated in the flank sponsons drawn above rather than floating over the hull, using the
    // same recessed model the motherships carry.
    const cos = Math.cos(cruiser.facing);
    const sin = Math.sin(cruiser.facing);
    const alongX = -hw * 0.05;
    for (const turret of cruiser.turrets) {
      const acrossY = hh * 0.92 * turret.offsetSide;
      const tx = x + cos * alongX - sin * acrossY;
      const ty = y + sin * alongX + cos * acrossY;
      drawTurrets(ctx, tx, ty, turret.aim, 11, 1, true, cruiser.facing, 0.7);
    }
  }
}

/**
 * The ally squad: both the small sweep and the boss-killing strike wing fly the same shape now
 * — a continuous bottom-to-top pass, engine trailing the whole way, that never actually stops
 * to bomb. Bigger hulls than the old stop-and-drop version, since there's no longer a held
 * moment for a small ship to read clearly in.
 * @param {CanvasRenderingContext2D} ctx
 * @param {ReturnType<typeof import('../game/allies.js').createAllySquad>} squad
 * @param {number} time
 */
/**
 * "Tu Novia Se Une A La Batalla": a small pink triangular hull with a steady sparkle drip —
 * distinct from both the player's own square silhouette and the yellow/orange allied squad,
 * since she reads as a second character, not a summon.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/girlfriend.js').GirlfriendState} g
 * @param {number} time
 */
function drawGirlfriend(ctx, g, time) {
  const half = 11;
  ctx.save();
  ctx.translate(g.x, g.y);
  ctx.rotate(g.facing + Math.PI / 2);

  withGlow(ctx, "rgba(255, 110, 220, 0.6)", 14, () => {
    ctx.beginPath();
    ctx.moveTo(0, -half * 1.3);
    ctx.lineTo(half, half * 0.9);
    ctx.lineTo(0, half * 0.5);
    ctx.lineTo(-half, half * 0.9);
    ctx.closePath();
    ctx.fillStyle = "#ff6edc";
    ctx.fill();
    ctx.strokeStyle = "#ffe3f8";
    ctx.lineWidth = 1.6;
    ctx.stroke();
  });
  circle(ctx, 0, -half * 0.1, half * 0.32, "#ffffff");
  ctx.restore();

  // A slow, ambient drip of sparkle motes — independent of combat, just there.
  if (g.sparkleTimer <= 0) {
    g.sparkleTimer = 0.12;
    const angle = time * 3 + g.x * 0.01;
    burst(g.x + Math.cos(angle) * half * 1.6, g.y + Math.sin(angle) * half * 1.6, 1, "#ffd6f5");
  }
}

/**
 * The medic ship: a small green cross-hulled ally, chained to the player while it's actually
 * healing. Same zig-zag chain language as the bounty hunter's own (see drawBountyChain), just
 * calmer — green, thinner, and never taut, since nothing here is pulling against anything.
 * @param {CanvasRenderingContext2D} ctx @param {ReturnType<typeof import('../game/medicship.js').createMedicShip>} m
 * @param {any} player @param {number} time
 */
function drawMedicShip(ctx, m, player, time) {
  if (m.phase === "attached") {
    const dx = player.x - m.x;
    const dy = player.y - m.y;
    const dist = Math.hypot(dx, dy) || 1;
    const links = Math.max(3, Math.round(dist / 22));
    ctx.save();
    ctx.strokeStyle = "rgba(70, 230, 140, 0.7)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(m.x, m.y);
    for (let i = 1; i < links; i++) {
      const t = i / links;
      const px = m.x + dx * t;
      const py = m.y + dy * t;
      const side = i % 2 === 0 ? 1 : -1;
      const wobble = Math.sin(time * 5 + i) * 2.5 * side;
      const nx = -dy / dist;
      const ny = dx / dist;
      ctx.lineTo(px + nx * wobble, py + ny * wobble);
    }
    ctx.lineTo(player.x, player.y);
    ctx.stroke();
    ctx.restore();

    // A slow drip of green sparks off the chain — reads as "actively healing" at a glance.
    if (Math.random() < 0.3) {
      const t = Math.random();
      burst(m.x + dx * t, m.y + dy * t, 1, "#5dffa0", { speed: 20, size: 1.6, life: 0.4 });
    }

    // The orbit's own trailing streak: a fading arc behind the ship's current position rather
    // than a fixed ring, so the shield reads as something the ship is actively sweeping around
    // the player, not a static prop sitting over them.
    const trailSpan = 1.3;
    const segments = 14;
    ctx.save();
    ctx.lineCap = "round";
    for (let i = 0; i < segments; i++) {
      const t0 = i / segments;
      const t1 = (i + 1) / segments;
      const a0 = m.orbitAngle - trailSpan * t0;
      const a1 = m.orbitAngle - trailSpan * t1;
      ctx.globalAlpha = 0.45 * (1 - t0);
      ctx.strokeStyle = "#46e68c";
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(player.x, player.y, dist, a0, a1, true);
      ctx.stroke();
    }
    ctx.restore();

    // The shield dome itself, over the player — a double ring that flexes gently, reading as
    // a real barrier rather than a decal. Its own colour and pulse never touch the trail's own
    // alpha loop, so the two stay legible as separate layers even when they overlap.
    const shieldPulse = 0.9 + 0.1 * Math.sin(time * 6);
    ring(ctx, player.x, player.y, player.stats.size + 14 * shieldPulse, "rgba(93, 255, 160, 0.28)", 2);
    ring(ctx, player.x, player.y, player.stats.size + 9, "rgba(93, 255, 160, 0.4)", 1.4);
  }

  // A slow halo pulse behind the hull — the same "something benevolent is here" read the heal
  // pickup's own ring gives, just carried by the ship itself instead of a marker on the ground.
  const halo = 0.85 + 0.15 * Math.sin(time * 3.2);
  ring(ctx, m.x, m.y, 15 * halo, "rgba(70, 230, 140, 0.3)", 1.6);

  ctx.save();
  ctx.translate(m.x, m.y);
  ctx.rotate(m.facing + Math.PI / 2);

  // Engine flare first, so the hull draws over its base — a bright core fading into a longer
  // translucent tail, the same nozzle-with-a-bright-core language every other ship in the
  // game uses for its own thrust.
  const flare = 0.7 + 0.3 * Math.sin(time * 20 + m.x * 0.05);
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.strokeStyle = "rgba(140, 255, 190, 0.55)";
  ctx.lineWidth = 3;
  ctx.globalAlpha = flare;
  ctx.beginPath();
  ctx.moveTo(-3, 11);
  ctx.lineTo(-3, 11 + 8 * flare);
  ctx.moveTo(3, 11);
  ctx.lineTo(3, 11 + 8 * flare);
  ctx.stroke();
  ctx.restore();

  withGlow(ctx, "rgba(70, 230, 140, 0.75)", 16, () => {
    // A sleek shuttle silhouette — swept wings and a pointed nose, rather than the plain
    // ellipse hull it started with — with twin fins so it reads as piloted, not a drone.
    ctx.beginPath();
    ctx.moveTo(0, -13);
    ctx.lineTo(5, -3);
    ctx.lineTo(14, 8);
    ctx.lineTo(7, 10);
    ctx.lineTo(4, 6);
    ctx.lineTo(-4, 6);
    ctx.lineTo(-7, 10);
    ctx.lineTo(-14, 8);
    ctx.lineTo(-5, -3);
    ctx.closePath();
    ctx.fillStyle = "#1a8a4c";
    ctx.fill();
    ctx.strokeStyle = "#bdffd8";
    ctx.lineWidth = 1.4;
    ctx.stroke();
  });

  // A pale cockpit dome up front, same pale-canopy treatment the player's own hull gets.
  circle(ctx, 0, -5, 3.2, "#eafff2");

  // The cross emblem, kept small and lit rather than filling the whole hull — a badge, not
  // the ship's entire silhouette.
  withGlow(ctx, "rgba(220, 255, 235, 0.9)", 6, () => {
    ctx.fillStyle = "#eafff2";
    ctx.fillRect(-4, 0.6, 8, 2.4);
    ctx.fillRect(-1.2, -2.2, 2.4, 8);
  });
  ctx.restore();
}

function drawAllySquad(ctx, squad, time) {
  // Straight up, always — both modes fly bottom-to-top now, nothing left that travels sideways.
  const tailX = 0;
  const tailY = 1;

  for (const ship of squad.ships) {
    // A streak trailing behind, opposite the direction of travel, plus an occasional smoke
    // puff, so the pass reads as fast rather than gliding — drawn every frame now, since the
    // squad is never actually holding still any more.
    ctx.save();
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = "rgba(200, 240, 255, 0.8)";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(ship.x, ship.y);
    ctx.lineTo(ship.x + tailX * 60, ship.y + tailY * 60);
    ctx.stroke();
    ctx.restore();
    if (Math.random() < 0.6) {
      smoke(ship.x + tailX * 26, ship.y + tailY * 26, { size: 4, life: 0.55, speed: 12 });
    }

    // A bright engine flame at the tail, same nozzle-with-a-bright-core language every other
    // ship in the game uses.
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const flare = 0.75 + 0.25 * Math.sin(time * 24 + ship.x * 0.05);
    ctx.strokeStyle = COLORS.ally;
    ctx.globalAlpha = 0.6 * flare;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(ship.x + tailX * 10, ship.y + tailY * 10);
    ctx.lineTo(ship.x + tailX * 22, ship.y + tailY * 22);
    ctx.stroke();
    ctx.restore();

    withGlow(ctx, COLORS.allyGlow, 16, () => {
      ctx.save();
      ctx.translate(ship.x, ship.y);
      ctx.rotate(-Math.PI / 2);
      ctx.beginPath();
      ctx.moveTo(16, 0);
      ctx.lineTo(-10, -12);
      ctx.lineTo(-10, 12);
      ctx.closePath();
      ctx.fillStyle = COLORS.ally;
      ctx.fill();
      ctx.restore();
    });
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(ship.x - 4, ship.y - 4, 8, 8);
  }

  // The bomb's own flash and shockwave are handled entirely by feedback.js's own
  // ALLY_SQUAD_BOMB listener now — there's no separate "bombing" phase to hold a pulse on any
  // more, since neither wing ever actually stops.
}

/**
 * The motherships get a hull of their own rather than the shared saucer silhouette: a broad
 * armoured shell with a stepped superstructure, a lit launch bay along the underside that the
 * swarmlings visibly come out of, and running lights down the rim. They are the biggest thing
 * in the room short of a boss and should be the most built.
 * @param {CanvasRenderingContext2D} ctx
 * @param {any} e one entry from the enemy pool
 * @param {number} x @param {number} y @param {string} color @param {boolean} flashing
 */
function drawMothershipHull(ctx, e, x, y, color, flashing) {
  const s = e.size;
  const hull = flashing ? "#ffffff" : lerpColor(color, "#05060a", 0.72);
  const edge = flashing ? "#ffffff" : lerpColor(color, "#ffffff", 0.3);
  const line = clamp(s * 0.09, 1.2, 3);

  ctx.save();
  ctx.translate(x, y);
  // e.facing is pinned straight down for every mothership, so the hull is authored the same
  // way: wide across the screen, launch bay underneath.
  ctx.rotate(e.facing - Math.PI / 2);

  // Main shell.
  ctx.beginPath();
  ctx.moveTo(-s * 1.75, 0);
  ctx.lineTo(-s * 1.1, -s * 0.5);
  ctx.lineTo(s * 1.1, -s * 0.5);
  ctx.lineTo(s * 1.75, 0);
  ctx.lineTo(s * 1.15, s * 0.62);
  ctx.lineTo(-s * 1.15, s * 0.62);
  ctx.closePath();
  ctx.fillStyle = hull;
  ctx.fill();
  ctx.strokeStyle = edge;
  ctx.lineWidth = line;
  ctx.stroke();

  if (!flashing) {
    // Stepped superstructure on the spine.
    ctx.beginPath();
    ctx.moveTo(-s * 0.72, -s * 0.5);
    ctx.lineTo(-s * 0.46, -s * 0.92);
    ctx.lineTo(s * 0.46, -s * 0.92);
    ctx.lineTo(s * 0.72, -s * 0.5);
    ctx.closePath();
    ctx.fillStyle = hull;
    ctx.fill();
    ctx.strokeStyle = edge;
    ctx.lineWidth = line * 0.8;
    ctx.stroke();

    // The bridge dome, lit.
    ctx.beginPath();
    ctx.arc(0, -s * 0.92, s * 0.26, Math.PI, 0);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();

    // Launch bay: a lit slot along the belly, pulsing on the spawn cooldown so the ship
    // visibly charges before it throws another swarmling out.
    const charge = 1 - clamp(e.cooldown / 1.6, 0, 1);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.35 + charge * 0.6;
    ctx.fillRect(-s * 0.85, s * 0.42, s * 1.7, s * 0.22);
    ctx.restore();
    ctx.strokeStyle = edge;
    ctx.lineWidth = line * 0.6;
    ctx.strokeRect(-s * 0.85, s * 0.42, s * 1.7, s * 0.22);

    // Armour ribs and rim lights.
    ctx.strokeStyle = `rgba(255, 255, 255, 0.22)`;
    ctx.lineWidth = line * 0.55;
    for (const fx of [-0.95, -0.5, 0.5, 0.95]) {
      ctx.beginPath();
      ctx.moveTo(s * fx, -s * 0.46);
      ctx.lineTo(s * fx, s * 0.58);
      ctx.stroke();
    }
    ctx.fillStyle = "#ffffff";
    for (const fx of [-1.35, -0.75, 0.75, 1.35]) {
      ctx.beginPath();
      ctx.arc(s * fx, s * 0.08, s * 0.09, 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** @param {CanvasRenderingContext2D} ctx @param {number} alpha */
function drawEnemies(ctx, alpha) {
  const items = enemies.items;
  for (let i = 0; i < enemies.count; i++) {
    const e = items[i];
    const x = lerp(e.prevX, e.x, alpha);
    const y = lerp(e.prevY, e.y, alpha);

    // Same rule the player's own ship follows: past the grid's own top or bottom edge there
    // is nothing to be drawn over but the HUD strip or open black, so anything still outside
    // — most visibly something walking in via the `entering` system — simply isn't drawn
    // until it has actually crossed into the grid.
    if (y < arena.top || y > arena.bottom) continue;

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

    // No white hit-flash any more — the body's own reddening (below) is the only damage cue,
    // so a mothership taking a volley of hits doesn't strobe. The dash burst keeps its own
    // white flare, since that's a movement telegraph, not a damage reaction.
    const hit = e.dashPhase === "dashing";
    // The flanker's spiral run has it strafing sideways more than facing forward, so it spins
    // on its own travelled speed instead of snapping to face the player like every other shape.
    // Tumbling from a real explosion overrides whatever the behaviour itself wanted to face —
    // an unconscious body doesn't hold a heading.
    const rotation = (e.behavior === "flank" ? e.spinAngle : e.facing) + (e.knockSpin || 0);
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

      // The bounty hunter only: it visibly comes apart as it takes damage, shedding real
      // fragments rather than just reddening — the harder it's been hit, the more often a
      // piece breaks loose. Never while it's already shielded and running; a ship that's
      // decided to flee isn't shedding parts any more, it's just leaving.
      if (e.id === "bountyHunter" && e.state !== "shielding" && e.state !== "fleeing") {
        if (Math.random() < 0.02 + hurtRatio * 0.1) {
          burst(x + (Math.random() - 0.5) * e.size, y + (Math.random() - 0.5) * e.size, 2, "#8a94a3", {
            kind: "shard",
            speed: 55,
            size: 3,
            life: 0.7,
            inheritX: e.vx * 0.3,
            inheritY: e.vy * 0.3,
          });
        }
      }
    }

    // The snake's own enraged state: the last thing left alive turns hostile (see the
    // "snake" behaviour in enemies.js), and reads as such — pure red, the same colour every
    // other enemy only reaches right before it dies, but worn openly here as a warning instead.
    if (!hit && e.behavior === "snake" && e.snakeEnraged) {
      bodyColor = "#ff2d2d";
    }

    // Poison: a pulsing green tint over whatever colour the body already is — including its
    // own damage-reddened one — plus the occasional rising bead, so the tick damage itself is
    // something to actually watch happen rather than a number quietly draining off health.
    if (!hit && e.poisonTime > 0) {
      const poisonPulse = 0.55 + 0.45 * Math.sin(performance.now() * 0.012 + e.phase);
      bodyColor = lerpColor(bodyColor, "#5dff7a", 0.3 + 0.25 * poisonPulse);
      if (Math.random() < 0.16) {
        burst(x + (Math.random() - 0.5) * e.size, y - e.size * 0.3, 1, "#5dff7a", {
          kind: "smoke",
          speed: 16,
          size: 2.2,
          life: 0.55,
          drag: 0.5,
          additive: false,
        });
      }
    }

    // Engine nozzles: drawn behind whatever direction the body is actually travelling, with a
    // length taken from its real speed. This is the single cue that stops a room full of
    // shapes from looking like shapes sliding on a plane — everything alive is under thrust.
    // Each flame now has a bright core right at the hull, the same "nozzle" punctuation the
    // player's own engine uses, so the fire visibly comes from a port instead of just trailing
    // off the body like a comet.
    // The bounty hunter is the one exception — no exhaust at all, on purpose: it orbits the
    // player facing them the whole time, and a nozzle plainly showing which way it's actually
    // travelling would give its next move away before it happens.
    // Fleeing reads as an actual jump to hyperspace, not just a fast retreat — a burst of
    // streak lines rushing past it, the same visual language the player's own warp jumps use,
    // rather than the ordinary engine nozzle every other enemy gets (which it never shows at
    // all — see the exclusion just below).
    if (e.id === "bountyHunter" && e.fleeing) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.strokeStyle = "rgba(200, 235, 255, 0.85)";
      ctx.lineCap = "round";
      for (let i = 0; i < 6; i++) {
        const sx = x + (Math.random() - 0.5) * e.size * 3.4;
        const len = 40 + Math.random() * 70;
        ctx.globalAlpha = 0.35 + Math.random() * 0.4;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(sx, y + e.size * 1.5);
        ctx.lineTo(sx, y + e.size * 1.5 + len);
        ctx.stroke();
      }
      ctx.restore();
    }

    // The chainer and the snake are excluded too — the chainer's own watch-then-commit read
    // depends on giving nothing away before it actually moves, and the snake has no engines
    // to speak of, just a body winding through the room.
    const speed = Math.hypot(e.vx, e.vy);
    if (speed > 12 && !hit && e.id !== "bountyHunter" && e.behavior !== "chainer" && e.behavior !== "snake") {
      const dirX = e.vx / speed;
      const dirY = e.vy / speed;
      const len = Math.min(e.size * 2.6, speed * 0.075);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.lineCap = "round";
      const flare = 0.75 + 0.25 * Math.sin(performance.now() * 0.03 + e.phase);
      for (const side of e.size >= 9 ? [-0.4, 0.4] : [0]) {
        const ox = -dirY * e.size * side;
        const oy = dirX * e.size * side;
        const nozzleX = x - dirX * e.size * 0.8 + ox;
        const nozzleY = y - dirY * e.size * 0.8 + oy;
        ctx.strokeStyle = e.color;
        ctx.globalAlpha = 0.5 * flare;
        ctx.lineWidth = e.size * 0.34;
        ctx.beginPath();
        ctx.moveTo(nozzleX, nozzleY);
        ctx.lineTo(nozzleX - dirX * len, nozzleY - dirY * len);
        ctx.stroke();
        ctx.globalAlpha = 0.85 * flare;
        circle(ctx, nozzleX, nozzleY, e.size * 0.16, "#ffffff");
      }
      ctx.restore();
    }

    // Squash and stretch along the direction of travel, plus a slow idle breath. A shape that
    // deforms with its own motion reads as a body under load; a rigid one reads as a sprite.
    const stretch = 1 + Math.min(0.22, speed * 0.0013);
    const breath = 1 + Math.sin(performance.now() * 0.0021 + e.phase) * 0.028;
    ctx.save();
    ctx.translate(x, y);
    if (speed > 12) {
      const moveAngle = Math.atan2(e.vy, e.vx);
      ctx.rotate(moveAngle);
      ctx.scale(stretch * breath, (1 / stretch) * breath);
      ctx.rotate(-moveAngle);
    } else {
      ctx.scale(breath, breath);
    }
    ctx.translate(-x, -y);
    if (e.behavior === "mothership") {
      drawMothershipHull(ctx, e, x, y, hit ? "#ffffff" : bodyColor, hit);
    } else {
      drawShape(ctx, e.shape, x, y, e.size, hit ? "#ffffff" : bodyColor, rotation, hit);
    }
    ctx.restore();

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
        // The cannon's own cooldown, not `e.cooldown` — that one times the swarmling launch
        // bay (see mothership() in enemies.js), which is not what this barrel fires.
        drawMuzzleCharge(
          ctx, bellyX, bellyY, e.turretAim,
          turretBarrelLength(e.size, true, 0.7),
          e.cannonCooldown,
        );
      } else {
        // e.facing already tracks the player every step for these, so it doubles as the
        // barrel's aim without needing the player position here.
        drawTurrets(ctx, x, y, e.facing, e.size, e.turretCount);
        drawMuzzleCharge(ctx, x, y, e.facing, turretBarrelLength(e.size, false, 1), e.cooldown);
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

  // The time-dilation field: a slow, wide ripple rather than a hard edge, so it reads as a
  // region of thick air the enemies are wading through instead of a solid barrier.
  const warpRadius = player.stats.timeWarpRadius;
  if (warpRadius > 0 && player.stats.timeWarpStrength > 0) {
    ctx.save();
    for (let i = 0; i < 3; i++) {
      const phase = (run.time * 0.28 + i / 3) % 1;
      ctx.strokeStyle = `rgba(170, 130, 255, ${(0.22 * (1 - phase)).toFixed(3)})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(player.x, player.y, warpRadius * (0.55 + phase * 0.45), 0, TAU);
      ctx.stroke();
    }
    ctx.restore();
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

  // The collector: a small ring rather than a solid shape, since it never fights — nothing
  // about its silhouette should read as a threat the way every other summon here does.
  for (const collector of summons.collectors) {
    ring(ctx, collector.x, collector.y, 5, "#c8f2d8", 1.4);
    circle(ctx, collector.x, collector.y, 1.8, "#c8f2d8");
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

  // Wingmen: solid little gold fighters, pointedly not ghosts — a clone is a copy of you and
  // is drawn faded to say so, while an escort is another ship that actually turned up. The
  // last couple of seconds blink, so their leaving is never a surprise.
  for (const mate of summons.companions) {
    const leaving = mate.life < 2.5;
    ctx.save();
    if (leaving) ctx.globalAlpha = 0.35 + 0.65 * Math.abs(Math.sin(run.time * 12));
    withGlow(ctx, "rgba(255, 210, 126, 0.55)", 10, () => {
      ctx.fillStyle = "#ffd27e";
      ctx.beginPath();
      ctx.moveTo(mate.x, mate.y - 7);
      ctx.lineTo(mate.x + 5.5, mate.y + 5);
      ctx.lineTo(mate.x, mate.y + 2.5);
      ctx.lineTo(mate.x - 5.5, mate.y + 5);
      ctx.closePath();
      ctx.fill();
    });
    circle(ctx, mate.x, mate.y + 4, 1.6, "#fff4d6");
    ctx.restore();
  }

  // Parasito: a small pink turret, blinking out over its last half-second so its disappearance
  // reads as expiring rather than just vanishing off-frame.
  for (const p of summons.parasites) {
    const alpha = p.life < 0.5 ? 0.3 + 0.7 * Math.abs(Math.sin(run.time * 20)) : 1;
    ctx.save();
    ctx.globalAlpha = alpha;
    square(ctx, p.x, p.y, 5, "#ff7de8");
    ring(ctx, p.x, p.y, 8, "rgba(255, 125, 232, 0.35)", 1);
    ctx.restore();
  }
}

/**
 * The boss-victory beat: the full set of collected orbs, reduced to a bare count the moment
 * they were picked up, made visible again — circling the ship for one lap before the strike
 * wing that actually spends them is called in. A trophy shot, not a mechanic.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/run.js').Run} run
 */
function drawBossOrbit(ctx, run) {
  const player = run.player;
  const progress = 1 - Math.max(0, run.bossVictoryTimer) / BOSS_ORBIT_HOLD_TIME;
  // Spirals in slightly over the hold rather than sitting at a fixed radius, so the beat has
  // its own visible motion instead of reading as a static ring bolted onto the ship.
  const radius = 30 - progress * 10;
  const spin = run.time * 3.2;

  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  for (let i = 0; i < run.bossOrbs; i++) {
    const angle = spin + (i / run.bossOrbs) * TAU;
    const ox = player.x + Math.cos(angle) * radius;
    const oy = player.y + Math.sin(angle) * radius;
    withGlow(ctx, "rgba(180, 120, 255, 0.8)", 16, () => {
      circle(ctx, ox, oy, 5, "#b478ff");
    });
    circle(ctx, ox, oy, 2, "#f0e3ff");
  }
  ctx.restore();
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/run.js').Run} run
 * @param {number} alpha
 * @param {number} time
 */
/** Matches HEAL_GLOW_DURATION in feedback.js — the glow's own full lifespan, used here only to
 *  normalise its fade-out ramp. */
const HEAL_GLOW_FADE = 0.9;

/**
 * The "prism" hull colour cycles through the whole spectrum instead of holding one hex value.
 * Both drawPlayer() and drawPlayerHull() call this with their own `time` each frame — driven
 * purely off `time` rather than any stored state, so the two independent calls land on the
 * same hue without needing to coordinate.
 * @param {number} time
 */
function resolvePlayerRainbow(time) {
  if (!COLORS.playerRainbow) return;
  const hue = (time * 70) % 360;
  COLORS.player = hueToHex(hue);
  COLORS.playerGlow = `rgba(255, 255, 255, 0.5)`;
}

function drawPlayer(ctx, run, alpha, time) {
  resolvePlayerRainbow(time);
  const player = run.player;
  // The player's own death blast (see feedback.js's DEATH handler) is centred exactly on the
  // ship's own position and starts growing the instant it fires — the hull has no business
  // still sitting there, intact, at the middle of its own explosion. Gone the moment that wave
  // exists, same as an ordinary asteroid or mine caught in it (see updateClearWave() in run.js,
  // which is what is actually consuming everything nearby — this only stops drawing the one
  // thing it was never going to sweep up on its own, since the player isn't in the enemies
  // pool it sweeps).
  if (run.over && run.room?.clearWave) return;
  let x = lerp(player.prevX, player.x, alpha);
  let y = lerp(player.prevY, player.y, alpha);

  // A jump's fly-out/fly-in deliberately sends the ship outside the grid — that's the whole
  // point, a real departure and arrival rather than a hidden mid-jump swap. But the grid is
  // the entire stage: past its own top or bottom edge there is nothing to be drawn over except
  // the HUD strip or open black, so the ship simply isn't drawn out there at all rather than
  // floating in either.
  if (y < arena.top || y > arena.bottom) return;

  // Premium hull colours with a trail leave a short streak of their own colour behind the
  // ship while it's actually moving — one small additive spark a frame is plenty at 60fps
  // without ever competing with the particle budget a real fight needs.
  if (COLORS.playerTrail) {
    const speed = Math.hypot(player.velocityX || 0, player.velocityY || 0);
    if (speed > 20) {
      burst(x, y, 1, COLORS.player, {
        speed: 8,
        spread: 0.5,
        angle: Math.atan2(-(player.velocityY || 0), -(player.velocityX || 0)),
        size: player.stats.size * 0.24,
        life: 0.32,
        kind: "spark",
        drag: 0.15,
        additive: true,
      });
    }
  }

  // A slow breathing halo for the heaviest premium colours — distinct from every other ring
  // drawn here (shield, star power, invulnerability) by sitting on `time` alone with no other
  // trigger, so it reads as the hull's own paint rather than a run state.
  if (COLORS.playerPulse) {
    const beat = 0.5 + 0.5 * Math.sin(time * 2.2);
    withGlow(ctx, COLORS.playerGlow, 8 + beat * 10, () => {
      ring(ctx, x, y, player.stats.size + 4 + beat * 2, `rgba(255, 255, 255, ${(0.15 + 0.25 * beat).toFixed(3)})`, 1.5);
    });
  }

  // Invulnerability used to blank the ship out on alternate frames, which read as the player
  // disappearing at the exact moment they most need to see where they are. Now the hull stays
  // on screen and is wrapped in a spinning containment ring instead: the same information,
  // without ever taking the player's own position away from them.
  let invulnerable = 0;
  if (player.invulnerableFor > 0) {
    invulnerable = clamp(player.invulnerableFor, 0, 1);
    const spin = time * 7;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 3; i++) {
      const a = spin + (i / 3) * TAU;
      ctx.strokeStyle = `rgba(255, 255, 255, ${(0.35 + 0.25 * Math.sin(time * 18)).toFixed(3)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, player.stats.size + 11, a, a + 1.1);
      ctx.stroke();
    }
    ctx.restore();
    ctx.globalAlpha = 0.55 + 0.45 * Math.abs(Math.sin(time * 16));
  }

  // A soft green glow left by a heal pickup — fades out over its own last beat rather than
  // cutting off, and stays subtle throughout: this is a quiet confirmation, not an event that
  // needs to compete with a hit flash or a pickup burst for attention.
  if (player.healGlowFor > 0) {
    const glowAlpha = Math.min(1, player.healGlowFor / HEAL_GLOW_FADE) * 0.3;
    withGlow(ctx, `rgba(93, 255, 160, ${(glowAlpha * 0.6).toFixed(3)})`, 14, () => {
      ring(ctx, x, y, player.stats.size + 6, `rgba(93, 255, 160, ${glowAlpha.toFixed(3)})`, 2.5);
    });
  }

  // El Coleccionista de Almas: every banked soul orbits the hull as a small white mote, so the
  // player can see their own protection thinning out one loss at a time and read how close the
  // ring is to filling up and discharging — the same "count it at a glance" job the shield
  // bubble's own fill ratio does one line down.
  if (run.player.stats.soulCollector && run.soulCount > 0) {
    const orbitRadius = player.stats.size + 16;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < run.soulCount; i++) {
      const angle = time * 1.6 + (i / run.soulCount) * TAU;
      const sx = x + Math.cos(angle) * orbitRadius;
      const sy = y + Math.sin(angle) * orbitRadius;
      circle(ctx, sx, sy, 2.4, "rgba(244, 244, 251, 0.9)");
    }
    ctx.restore();
  }

  // A shield is drawn as a bubble, since it is the layer that breaks before health does.
  if (player.shield > 0) {
    const fill = player.shield / Math.max(1, player.stats.shieldMax);
    ring(ctx, x, y, player.stats.size + 9, `rgba(126, 166, 255, ${0.25 + fill * 0.5})`, 2);
  }

  // The deflector: a hard, faceted bubble that visibly *is* a surface, so a player watching
  // bullets bounce understands what bounced them.
  if (player.reflectFor > 0) {
    const half = player.stats.size + 13;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.strokeStyle = `rgba(157, 255, 232, ${(0.35 + 0.25 * Math.sin(time * 14)).toFixed(3)})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i <= 8; i++) {
      const a = time * 1.6 + (i / 8) * TAU;
      const px = x + Math.cos(a) * half;
      const py = y + Math.sin(a) * half;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  // Star power: the ship becomes the brightest thing on the board. Rotating spikes plus a
  // hot corona — the visual promise is "nothing can touch me", so it is deliberately louder
  // than any other player state in the game.
  if (player.starActive > 0) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const beat = 0.72 + 0.28 * Math.sin(time * 22);
    const reach = player.stats.size + 20;

    for (let i = 0; i < 8; i++) {
      const a = time * 5 + (i / 8) * TAU;
      const long = (i % 2 === 0 ? 1 : 0.62) * reach * beat;
      ctx.strokeStyle = `rgba(255, 232, 130, ${(0.55 * beat).toFixed(3)})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * player.stats.size * 0.6, y + Math.sin(a) * player.stats.size * 0.6);
      ctx.lineTo(x + Math.cos(a) * long, y + Math.sin(a) * long);
      ctx.stroke();
    }
    circle(ctx, x, y, (player.stats.size + 7) * beat, `rgba(255, 214, 92, ${(0.3 * beat).toFixed(3)})`);
    ring(ctx, x, y, reach * beat, `rgba(255, 255, 210, ${(0.5 * beat).toFixed(3)})`, 2);
    ctx.restore();
  }

  // Mid-jump the ship is flown, not swallowed: it stays full size, keeps its own position and
  // simply burns harder, because the player still has the stick. The old version pulled it
  // into the exit and spun it down to nothing, which is precisely the "the screen is taking
  // over now" feeling the continuous jump exists to get rid of. Same `inWarp` reasoning as
  // drawRoomTransition() above: an orb jump's cruise leg is still mid-jump with a bare
  // `run.transition` of 0.
  const jumping = run.transition > 0 || run.warpMode === "orb" || run.warpMode === "bounty";
  if (jumping) {
    const thrust = warpIntensity(run);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    ctx.strokeStyle = COLORS.player;
    ctx.globalAlpha = 0.5 * thrust;
    ctx.lineWidth = player.stats.size * 0.7;
    ctx.beginPath();
    ctx.moveTo(x, y + player.stats.size);
    ctx.lineTo(x, y + player.stats.size + player.stats.size * 6 * thrust);
    ctx.stroke();
    ctx.restore();
  }

  // The invulnerability fade above writes globalAlpha directly; put it back so nothing drawn
  // after the player inherits a half-transparent context.
  if (invulnerable > 0) ctx.globalAlpha = 1;
  // The hull itself is deliberately NOT drawn here — see drawPlayerHull()'s own doc for why.
}

/**
 * The player's own hull, redrawn crisp on top of the whole bloomed, aberrated frame — called
 * separately from main.js, after applyPost() rather than as part of renderScene(). Bloom runs
 * once over the entire composited scene; smearing the one shape the player has to track through
 * everything else cost it exactly the clarity a fight always needs most. Every other
 * player-state effect (the shield bubble, the invulnerability ring, star power's corona, the
 * jump's own thrust flame) stays in drawPlayer() above, ahead of bloom, since those are
 * genuinely meant to glow — only the hull itself is exempted.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../game/run.js').Run} run
 * @param {number} alpha interpolation factor between the last two logic steps
 * @param {number} time
 */
export function drawPlayerHull(ctx, run, alpha, time) {
  resolvePlayerRainbow(time);
  const player = run.player;
  // Same cutout as drawPlayer() above, for the same reason — see its own comment. Both passes
  // draw the ship every frame otherwise, so skipping only one would leave the crisp hull
  // redraw floating on screen by itself once the bloomed layer beneath it stops drawing it.
  if (run.over && run.room?.clearWave) return;
  const x = lerp(player.prevX, player.x, alpha);
  const y = lerp(player.prevY, player.y, alpha);
  // Same off-grid cutout as drawPlayer() above — see its own comment for why.
  if (y < arena.top || y > arena.bottom) return;
  const jumping = run.transition > 0 || run.warpMode === "orb" || run.warpMode === "bounty";
  drawPlayerBody(ctx, player, x, y, time, jumping);
}
