/**
 * Feel: particles, damage numbers, screenshake, hitstop and the impulses that make the floor
 * grid react to what happens on top of it.
 *
 * None of this changes the simulation. It reads game events and produces things to look at,
 * which is what separates a prototype from a game. It is also entirely skippable: the
 * headless simulator never loads this module.
 *
 * Everything bright is drawn additively (`lighter`): two sparks crossing sum their light into
 * white rather than stacking muddy alpha over each other, which is what makes a busy fight
 * read as energy instead of confetti. Smoke is the one exception and stays on normal alpha —
 * additive smoke would glow, which is the opposite of what smoke does.
 */

import { createPool } from "../core/pool.js";
import { TAU, clamp } from "../core/math.js";
import { viewport } from "../core/viewport.js";
import { fontString } from "./draw.js";
import { arena } from "../game/arena.js";

/* ---------------- Particles ---------------- */

function createParticle() {
  return {
    x: 0, y: 0, vx: 0, vy: 0,
    /** Previous position, so a fast particle can be drawn as the streak it actually is. */
    px: 0, py: 0,
    life: 0, maxLife: 1,
    size: 2, color: "#ffffff",
    /** 'spark' | 'shard' | 'ring' | 'streak' | 'smoke' */
    kind: "spark",
    rotation: 0, spin: 0,
    /** Drag per second. Smoke floats; sparks brake hard. */
    drag: 0.06,
    /** Additive light, or ordinary alpha (smoke). */
    additive: true,
    /** True only for the room-clear wave's own debris (see sweepingDebris() below) — reflects
     *  off the arena's own walls instead of just flying off past them, so a burst launched
     *  from one point actually keeps working the whole room over its life instead of crossing
     *  it once and vanishing off the edge. */
    bounce: false,
  };
}

function resetParticle(p) {
  p.life = 0;
  p.rotation = 0;
  p.spin = 0;
  p.kind = "spark";
  p.drag = 0.06;
  p.additive = true;
  p.bounce = false;
}

// A hard ceiling. Beyond this the screen is unreadable anyway, and readability beats spectacle.
const MAX_PARTICLES = 900;
const particles = createPool(createParticle, resetParticle, 320);

/** @type {{x:number,y:number,value:number,life:number,crit:boolean}[]} */
const damageNumbers = [];
const MAX_NUMBERS = 40;

let shake = 0;
let shakeX = 0;
let shakeY = 0;
/** Unit vector the shake leans along, so an impact shoves the screen instead of rattling it. */
let shakeDirX = 0;
let shakeDirY = 0;
let hitstop = 0;
let settings = { screenshake: true };

/** A full-screen white flash, decaying fast. Reserved for the biggest moments. */
let flash = 0;
/** How hard the frame is currently split into colour fringes. Brief, impact-only. */
let aberration = 0;

/**
 * Ripples through the floor grid when the player is hit. Kept as its own small list rather
 * than the general particle pool, because it is drawn as part of the *background* — inside
 * the arena's clip, under the grid's own brightness pass — not on top of the fight like a
 * spark or a shard.
 * @type {{x:number, y:number, age:number}[]}
 */
const hitRipples = [];
const MAX_HIT_RIPPLES = 3;
const HIT_RIPPLE_LIFE = 0.55;

/**
 * Shockwaves that physically push the floor grid's own vertices apart, as opposed to the
 * hit ripples above which only draw a ring. This is what turns the grid from a backdrop into
 * something the fight visibly happens *on*.
 * @type {{x:number, y:number, age:number, life:number, strength:number, radius:number}[]}
 */
const gridImpulses = [];
const MAX_GRID_IMPULSES = 10;

/** @param {number} x @param {number} y */
export function addHitRipple(x, y) {
  if (hitRipples.length >= MAX_HIT_RIPPLES) hitRipples.shift();
  hitRipples.push({ x, y, age: 0 });
}

/**
 * Pushes the floor grid outward from a point. Explosions use this; so does anything else that
 * should feel like it displaced the room rather than just drew over it.
 * @param {number} x @param {number} y
 * @param {number} strength peak displacement in logical units
 * @param {number} radius how far the push reaches
 * @param {number} [life] seconds to settle back
 */
export function addGridImpulse(x, y, strength, radius, life = 0.7) {
  if (gridImpulses.length >= MAX_GRID_IMPULSES) gridImpulses.shift();
  gridImpulses.push({ x, y, age: 0, life, strength, radius });
}

/**
 * How far the grid is displaced at one point, summed over every live impulse.
 *
 * The falloff is a ring rather than a plain 1/d: displacement peaks a little way out from the
 * centre and returns to zero at the middle, which is what makes an explosion read as blowing a
 * hole in the mesh instead of dragging the whole thing toward one point.
 * @param {number} x @param {number} y
 * @param {{x:number, y:number}} out written in place, so this can run per grid vertex without
 *   allocating on every call
 */
export function gridDisplacement(x, y, out) {
  out.x = 0;
  out.y = 0;
  for (const imp of gridImpulses) {
    const dx = x - imp.x;
    const dy = y - imp.y;
    const dist = Math.hypot(dx, dy);
    if (dist > imp.radius || dist < 0.001) continue;

    const t = imp.age / imp.life;
    // Expands outward as it ages, and fades as it goes. The band is deliberately wide and
    // the decay deliberately gentle: a narrow, fast-fading wavefront is technically a
    // shockwave but visually a flicker, and the whole point of this is that an explosion
    // should be seen to shove the floor the same way the player's own hull dents it.
    const wavefront = imp.radius * t;
    const band = imp.radius * 0.6;
    const offset = Math.abs(dist - wavefront);
    if (offset > band) continue;

    const shape = Math.cos((offset / band) * (Math.PI / 2));
    const decay = 1 - t;
    const push = imp.strength * shape * decay;
    out.x += (dx / dist) * push;
    out.y += (dy / dist) * push;
  }
}

/**
 * A standing well in the grid under a point, which unlike an impulse never expires — the
 * player's own gravity on the floor. Returned separately so the caller can apply it every
 * frame without it having to live in the impulse list.
 * @param {number} x @param {number} y @param {number} sourceX @param {number} sourceY
 * @param {{x:number, y:number}} out
 */
export function gridWell(x, y, sourceX, sourceY, out) {
  const dx = x - sourceX;
  const dy = y - sourceY;
  const distSq = dx * dx + dy * dy;
  const RADIUS = 175;
  if (distSq > RADIUS * RADIUS || distSq < 0.001) {
    out.x = 0;
    out.y = 0;
    return;
  }
  const dist = Math.sqrt(distSq);
  const pull = (1 - dist / RADIUS) ** 2 * 13;
  out.x = -(dx / dist) * pull;
  out.y = -(dy / dist) * pull;
}

/**
 * Draws the active hit ripples. Called from the scene's background pass, not from
 * drawEffects(), so it renders under the fight rather than over it.
 * @param {CanvasRenderingContext2D} ctx
 */
export function drawHitRipples(ctx) {
  for (const r of hitRipples) {
    const t = r.age / HIT_RIPPLE_LIFE;
    const radius = 18 + t * 210;
    const alpha = (1 - t) * 0.4;
    if (alpha <= 0.01) continue;
    ctx.beginPath();
    ctx.arc(r.x, r.y, radius, 0, TAU);
    ctx.strokeStyle = `rgba(255, 70, 70, ${alpha.toFixed(3)})`;
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }
}

/** @param {{screenshake?:boolean}} next */
export function setEffectSettings(next) {
  settings = { ...settings, ...next };
}

/**
 * How much of its normal brightness the player's own effect layer is currently allowed. 1 is
 * untouched; a busy screen pushes it down (see setEffectClarity() below).
 */
let particleClarity = 1;

/**
 * Damps the whole particle layer when the arena gets dangerous.
 *
 * Every particle in this system belongs to the player's side of the fight — debris, muzzle
 * flashes, explosions, the trails a late build throws off by the dozen. Enemy bullets are not
 * particles at all; they are drawn by the scene. So turning this layer down is not a general
 * "less effects" quality setting, it is specifically the game getting out of its own way: the
 * moment there is genuinely a lot to dodge, the spectacle recedes and the threat stays at full
 * strength. Ramped rather than snapped by the caller, so it reads as the screen calming down
 * rather than as effects popping off.
 * @param {number} value 0..1, where 1 is the normal look
 */
export function setEffectClarity(value) {
  particleClarity = clamp(value, 0, 1);
}

/**
 * @param {number} x @param {number} y @param {number} count
 * @param {string} color
 * @param {{speed?:number, spread?:number, angle?:number, size?:number, life?:number,
 *   kind?:string, inheritX?:number, inheritY?:number, drag?:number, additive?:boolean,
 *   bounce?:boolean}} [options]
 *   `inheritX/Y` carry the source's own velocity into the debris, so an explosion keeps the
 *   momentum of whatever just died instead of blooming symmetrically out of nowhere. `bounce`
 *   reflects the particle off the arena's own walls instead of letting it fly past them — see
 *   sweepingDebris() below, the only thing that sets it.
 */
export function burst(x, y, count, color, options = {}) {
  const {
    speed = 120,
    spread = TAU,
    angle = 0,
    size = 2.5,
    life = 0.4,
    kind = "spark",
    inheritX = 0,
    inheritY = 0,
    drag = 0.06,
    additive = true,
    bounce = false,
  } = options;
  const budget = Math.min(count, MAX_PARTICLES - particles.count);

  for (let i = 0; i < budget; i++) {
    const p = particles.spawn();
    const a = angle + (Math.random() - 0.5) * spread;
    const v = speed * (0.4 + Math.random() * 0.8);
    p.x = x;
    p.y = y;
    p.px = x;
    p.py = y;
    p.vx = Math.cos(a) * v + inheritX;
    p.vy = Math.sin(a) * v + inheritY;
    p.maxLife = life * (0.6 + Math.random() * 0.8);
    p.life = p.maxLife;
    p.size = size * (0.6 + Math.random() * 0.8);
    p.color = color;
    p.kind = kind;
    p.drag = drag;
    p.additive = additive;
    p.bounce = bounce;
    p.rotation = Math.random() * TAU;
    p.spin = (Math.random() - 0.5) * 12;
  }
}

/**
 * A big spray of debris that keeps bouncing off the arena's own walls instead of settling or
 * flying off past them — the room-clear wave's own signature, meant to read as the room itself
 * being swept out corner to corner rather than one more burst that fades where it started.
 * Long-lived and low-drag on purpose: this has to still be visibly working the room most of the
 * way through the wave's own several-second crossing, not burn out in the first half-second.
 * @param {number} x @param {number} y @param {string} color
 */
export function sweepingDebris(x, y, color) {
  burst(x, y, 26, color, {
    kind: "streak", speed: 340, size: 3.2, life: 2.2, drag: 0.55, bounce: true,
  });
  burst(x, y, 18, color, {
    kind: "shard", speed: 260, size: 2.6, life: 2.4, drag: 0.5, bounce: true,
  });
}

/**
 * An enemy death: the body comes apart into the primitives it was drawn from, which reads
 * as destruction without any authored animation. Half the debris is spun shards, half is
 * fast streaks, so it has both weight and energy.
 * @param {number} x @param {number} y @param {string} color @param {number} size
 * @param {number} [inheritX] @param {number} [inheritY] the dead body's own velocity
 */
export function fragment(x, y, color, size, inheritX = 0, inheritY = 0) {
  burst(x, y, 7, color, {
    speed: 150, size: size * 0.45, life: 0.55, kind: "shard", inheritX, inheritY,
  });
  burst(x, y, 9, color, {
    speed: 260, size: size * 0.3, life: 0.4, kind: "streak", inheritX, inheritY,
  });
}

/**
 * The edges of a dying shape flying apart: one streak per side of the silhouette, launched
 * along its own outward normal. A pentagon comes apart into five pieces of pentagon rather
 * than into generic confetti.
 * @param {number} x @param {number} y @param {string} color @param {number} size
 * @param {number} sides @param {number} [rotation]
 * @param {number} [inheritX] @param {number} [inheritY]
 */
export function shatterEdges(x, y, color, size, sides, rotation = 0, inheritX = 0, inheritY = 0) {
  const count = Math.min(sides, MAX_PARTICLES - particles.count);
  for (let i = 0; i < count; i++) {
    const a = rotation + ((i + 0.5) / sides) * TAU;
    const p = particles.spawn();
    const speed = 120 + Math.random() * 90;
    p.x = x + Math.cos(a) * size * 0.6;
    p.y = y + Math.sin(a) * size * 0.6;
    p.px = p.x;
    p.py = p.y;
    p.vx = Math.cos(a) * speed + inheritX;
    p.vy = Math.sin(a) * speed + inheritY;
    p.maxLife = 0.5 + Math.random() * 0.25;
    p.life = p.maxLife;
    p.size = size * 0.5;
    p.color = color;
    p.kind = "shard";
    p.drag = 0.12;
    p.additive = true;
    p.rotation = a;
    p.spin = (Math.random() - 0.5) * 9;
  }
}

/**
 * A static, mechanical death — a turret or sentry, welded to one spot its whole life. It does
 * not fly apart the way a chaser does; it crumples where it stood, heavy and short-ranged,
 * with smoke hanging over the wreck rather than a bright burst.
 * @param {number} x @param {number} y @param {string} color @param {number} size
 * @param {number} sides @param {number} [rotation]
 */
export function collapseDebris(x, y, color, size, sides, rotation = 0) {
  const count = Math.min(sides, MAX_PARTICLES - particles.count);
  for (let i = 0; i < count; i++) {
    const a = rotation + ((i + 0.5) / sides) * TAU;
    const p = particles.spawn();
    const speed = 40 + Math.random() * 35;
    p.x = x + Math.cos(a) * size * 0.4;
    p.y = y + Math.sin(a) * size * 0.4;
    p.px = p.x;
    p.py = p.y;
    p.vx = Math.cos(a) * speed;
    p.vy = Math.sin(a) * speed;
    p.maxLife = 0.7 + Math.random() * 0.3;
    p.life = p.maxLife;
    p.size = size * 0.55;
    p.color = color;
    p.kind = "shard";
    // Heavy drag: the pieces stop almost where they land rather than skittering away, which
    // is the whole difference between "crumpled" and "burst".
    p.drag = 0.32;
    p.additive = true;
    p.rotation = a;
    p.spin = (Math.random() - 0.5) * 3;
  }
  lingeringSmoke(x, y, 3, size * 0.7);
}

/**
 * A shielded death — plating breaking apart rather than a body dissolving. Fewer, larger
 * rectangular pieces than an ordinary shatter, plus a bright metallic ring, so a shielder's
 * death reads as armour giving way, not flesh.
 * @param {number} x @param {number} y @param {string} color @param {number} size
 * @param {number} [inheritX] @param {number} [inheritY]
 */
export function shatterPlates(x, y, color, size, inheritX = 0, inheritY = 0) {
  burst(x, y, 5, color, {
    speed: 130, size: size * 0.7, life: 0.5, kind: "shard", inheritX, inheritY, drag: 0.1,
  });
  burst(x, y, 10, "#dfe8ef", {
    speed: 210, size: size * 0.16, life: 0.3, kind: "streak", inheritX, inheritY,
  });
  shockwave(x, y, size * 1.4, "#dfe8ef");
}

/**
 * A wisp of smoke: slow, soft, long-lived, and the one particle kind drawn on ordinary alpha
 * rather than additively — smoke that glowed would read as fire.
 * @param {number} x @param {number} y
 * @param {{count?:number, speed?:number, size?:number, life?:number}} [options]
 */
export function smoke(x, y, options = {}) {
  const { count = 1, speed = 14, size = 5, life = 1.1 } = options;
  burst(x, y, count, "rgba(150, 152, 165, 0.42)", {
    speed, spread: TAU, size, life, kind: "smoke", drag: 0.55, additive: false,
  });
}

/**
 * Smoke that hangs in the room long after the blast that made it — a fight leaves the arena
 * visibly worked over instead of instantly spotless.
 * @param {number} x @param {number} y @param {number} count @param {number} size
 */
export function lingeringSmoke(x, y, count, size) {
  burst(x, y, count, "rgba(130, 134, 150, 0.34)", {
    speed: 26, size, life: 2.6, kind: "smoke", drag: 0.72, additive: false,
  });
}

/** An expanding ring, for explosions and shockwaves. */
export function shockwave(x, y, radius, color) {
  const p = particles.spawn();
  p.x = x;
  p.y = y;
  p.px = x;
  p.py = y;
  p.vx = 0;
  p.vy = 0;
  p.maxLife = 0.35;
  p.life = p.maxLife;
  p.size = radius;
  p.color = color;
  p.kind = "ring";
  p.additive = true;
}

/**
 * The flash at the muzzle when a shot leaves: a few sparks thrown forward in a tight cone.
 * The player fires constantly, so this is deliberately tiny — it is texture, not an event.
 * @param {number} x @param {number} y @param {number} angle @param {string} color
 */
export function muzzleFlash(x, y, angle, color) {
  burst(x, y, 3, color, {
    speed: 210, spread: 0.7, angle, size: 1.9, life: 0.12, kind: "streak", drag: 0.02,
  });
}

/**
 * Sparks thrown off an impact, sprayed back along the direction the shot came from instead of
 * puffed out radially — so a hit reads as something striking a surface from somewhere.
 * @param {number} x @param {number} y @param {number} angle direction of the incoming shot
 * @param {string} color @param {number} [count]
 */
export function impactSparks(x, y, angle, color, count = 6) {
  burst(x, y, count, color, {
    speed: 190, spread: 1.5, angle: angle + Math.PI, size: 1.7, life: 0.22, kind: "streak",
  });
}

/** @param {number} x @param {number} y @param {number} value @param {boolean} crit */
export function damageNumber(x, y, value, crit) {
  if (damageNumbers.length >= MAX_NUMBERS) damageNumbers.shift();
  damageNumbers.push({ x, y, value, life: 0.7, crit });
}

/**
 * Adds screenshake, capped so a busy moment cannot make the game unplayable.
 * @param {number} amount
 * @param {number} [dirX] @param {number} [dirY] direction the impact came from; the shake
 *   leans along it rather than rattling at random, so force has a direction.
 */
export function addShake(amount, dirX = 0, dirY = 0) {
  if (!settings.screenshake) return;
  shake = Math.min(16, shake + amount);
  const mag = Math.hypot(dirX, dirY);
  if (mag > 0.001) {
    shakeDirX = dirX / mag;
    shakeDirY = dirY / mag;
  } else {
    shakeDirX = 0;
    shakeDirY = 0;
  }
}

/** A white blow-out over the whole frame, for the one or two biggest moments in a run. */
export function addFlash(amount) {
  flash = Math.min(1, flash + amount);
}

/** Splits the frame into colour fringes briefly. Impact only; it is nauseating if sustained. */
export function addAberration(amount) {
  aberration = Math.min(1, aberration + amount);
}

/** @returns {number} 0..1 white-out for this frame */
export function flashAmount() {
  return flash;
}

/** @returns {number} 0..1 colour-fringe split for this frame */
export function aberrationAmount() {
  return aberration;
}

/** Freezes rendering briefly on a heavy hit. The simulation keeps its fixed step. */
export function addHitstop(seconds) {
  hitstop = Math.max(hitstop, seconds);
}

/** @param {number} dt */
export function updateEffects(dt) {
  if (hitstop > 0) hitstop = Math.max(0, hitstop - dt);
  if (flash > 0) flash = Math.max(0, flash - dt * 4.5);
  if (aberration > 0) aberration = Math.max(0, aberration - dt * 3.2);

  const items = particles.items;
  for (let i = 0; i < particles.count; ) {
    const p = items[i];
    p.life -= dt;
    if (p.life <= 0) {
      particles.release(i);
      continue;
    }
    p.px = p.x;
    p.py = p.y;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    // Reflects off the arena's own walls, losing a little energy each time, rather than
    // sailing straight past them — see sweepingDebris() above, the only thing that sets this.
    if (p.bounce) {
      const REBOUND = 0.72;
      if (p.x < arena.left) {
        p.x = arena.left + (arena.left - p.x);
        p.vx = Math.abs(p.vx) * REBOUND;
      } else if (p.x > arena.right) {
        p.x = arena.right - (p.x - arena.right);
        p.vx = -Math.abs(p.vx) * REBOUND;
      }
      if (p.y < arena.top) {
        p.y = arena.top + (arena.top - p.y);
        p.vy = Math.abs(p.vy) * REBOUND;
      } else if (p.y > arena.bottom) {
        p.y = arena.bottom - (p.y - arena.bottom);
        p.vy = -Math.abs(p.vy) * REBOUND;
      }
    }
    // Drag, so debris settles instead of flying off forever.
    const drag = Math.pow(p.drag, dt);
    p.vx *= drag;
    p.vy *= drag;
    // Smoke drifts upward as it cools rather than simply stopping where it was made.
    if (p.kind === "smoke") p.vy -= 9 * dt;
    p.rotation += p.spin * dt;
    i++;
  }

  for (let i = hitRipples.length - 1; i >= 0; i--) {
    hitRipples[i].age += dt;
    if (hitRipples[i].age > HIT_RIPPLE_LIFE) hitRipples.splice(i, 1);
  }

  for (let i = gridImpulses.length - 1; i >= 0; i--) {
    gridImpulses[i].age += dt;
    if (gridImpulses[i].age > gridImpulses[i].life) gridImpulses.splice(i, 1);
  }

  for (let i = damageNumbers.length - 1; i >= 0; i--) {
    const n = damageNumbers[i];
    n.life -= dt;
    n.y -= 34 * dt;
    if (n.life <= 0) damageNumbers.splice(i, 1);
  }

  if (shake > 0) {
    shake = Math.max(0, shake - dt * 30);
    // A directional shake leans two thirds along the impact and rattles for the rest, so it
    // still has life to it rather than being a clean slide.
    const jitterX = (Math.random() - 0.5) * shake;
    const jitterY = (Math.random() - 0.5) * shake;
    const lean = Math.sin(shake * 2.4) * shake;
    shakeX = jitterX * 0.55 + shakeDirX * lean * 0.7;
    shakeY = jitterY * 0.55 + shakeDirY * lean * 0.7;
  } else {
    shakeX = 0;
    shakeY = 0;
  }
}

/** Applies the shake offset. Must be paired with endShake(). */
export function beginShake(ctx) {
  if (shake <= 0) return;
  ctx.save();
  ctx.translate(shakeX, shakeY);
}

export function endShake(ctx) {
  if (shake <= 0) return;
  ctx.restore();
}

/**
 * Every particle, in two passes: the additive ones together under one composite switch, then
 * smoke on ordinary alpha. Batching the composite change rather than toggling it per particle
 * matters — switching `globalCompositeOperation` is one of the more expensive things a 2D
 * context does.
 * @param {CanvasRenderingContext2D} ctx
 */
export function drawEffects(ctx) {
  const items = particles.items;

  for (let pass = 0; pass < 2; pass++) {
    const additivePass = pass === 0;
    ctx.save();
    ctx.globalCompositeOperation = additivePass ? "lighter" : "source-over";

    for (let i = 0; i < particles.count; i++) {
      const p = items[i];
      if (p.additive !== additivePass) continue;
      // `fade` drives geometry as well as opacity below (line widths, radii), so clarity is
      // folded into the alpha only — dimming the layer must not also shrink it, or a busy
      // screen would read as the particles being wrong rather than as deliberately quiet.
      const fade = clamp(p.life / p.maxLife, 0, 1);
      ctx.globalAlpha = fade * particleClarity;

      if (p.kind === "ring") {
        // Rings expand as they fade, reading as a pressure wave.
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 3 * fade;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (1.4 - fade * 0.6), 0, TAU);
        ctx.stroke();
      } else if (p.kind === "streak") {
        // Drawn as the line it actually travelled this frame: at these speeds a dot reads as
        // a dot, while the same motion drawn as a segment reads as light.
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.size * fade;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(p.px, p.py);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      } else if (p.kind === "shard") {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size, -p.size * 0.3, p.size * 2, p.size * 0.6);
        ctx.restore();
      } else if (p.kind === "smoke") {
        // Grows as it dissipates, and never fully opaque.
        ctx.fillStyle = p.color;
        ctx.globalAlpha = fade * 0.5 * particleClarity;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (1.9 - fade), 0, TAU);
        ctx.fill();
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * fade, 0, TAU);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  for (const n of damageNumbers) {
    ctx.save();
    ctx.globalAlpha = clamp(n.life / 0.7, 0, 1);
    ctx.font = fontString("700", n.crit ? 17 : 12);
    ctx.textAlign = "center";
    ctx.fillStyle = n.crit ? "#fff2a8" : "#e8eef5";
    ctx.fillText(String(Math.round(n.value)), n.x, n.y);
    ctx.restore();
  }
}

/** A red vignette that deepens as the player's health falls. */
export function drawLowHealthVignette(ctx, ratio) {
  if (ratio > 0.35) return;
  const intensity = (1 - ratio / 0.35) * 0.55;
  const gradient = ctx.createRadialGradient(
    viewport.width / 2,
    viewport.height / 2,
    viewport.height * 0.25,
    viewport.width / 2,
    viewport.height / 2,
    viewport.height * 0.62,
  );
  gradient.addColorStop(0, "rgba(255, 0, 40, 0)");
  gradient.addColorStop(1, `rgba(255, 0, 40, ${intensity.toFixed(3)})`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, viewport.width, viewport.height);
}

export function clearEffects() {
  particles.clear();
  damageNumbers.length = 0;
  hitRipples.length = 0;
  gridImpulses.length = 0;
  shake = 0;
  hitstop = 0;
  flash = 0;
  aberration = 0;
}
