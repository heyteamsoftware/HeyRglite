/**
 * Feel: particles, damage numbers, screenshake and hitstop.
 *
 * None of this changes the simulation. It reads game events and produces things to look at,
 * which is what separates a prototype from a game. It is also entirely skippable: the
 * headless simulator never loads this module.
 */

import { createPool } from "../core/pool.js";
import { TAU, clamp } from "../core/math.js";
import { viewport } from "../core/viewport.js";
import { fontString } from "./draw.js";

/* ---------------- Particles ---------------- */

function createParticle() {
  return {
    x: 0, y: 0, vx: 0, vy: 0,
    life: 0, maxLife: 1,
    size: 2, color: "#ffffff",
    /** 'spark' | 'shard' | 'ring' */
    kind: "spark",
    rotation: 0, spin: 0,
  };
}

function resetParticle(p) {
  p.life = 0;
  p.rotation = 0;
  p.spin = 0;
  p.kind = "spark";
}

// A hard ceiling. Beyond this the screen is unreadable anyway, and readability beats spectacle.
const MAX_PARTICLES = 700;
const particles = createPool(createParticle, resetParticle, 256);

/** @type {{x:number,y:number,value:number,life:number,crit:boolean}[]} */
const damageNumbers = [];
const MAX_NUMBERS = 40;

let shake = 0;
let shakeX = 0;
let shakeY = 0;
let hitstop = 0;
let settings = { screenshake: true };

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

/** @param {number} x @param {number} y */
export function addHitRipple(x, y) {
  if (hitRipples.length >= MAX_HIT_RIPPLES) hitRipples.shift();
  hitRipples.push({ x, y, age: 0 });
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
 * @param {number} x @param {number} y @param {number} count
 * @param {string} color
 * @param {{speed?:number, spread?:number, angle?:number, size?:number, life?:number,
 *   kind?:string}} [options]
 */
export function burst(x, y, count, color, options = {}) {
  const { speed = 120, spread = TAU, angle = 0, size = 2.5, life = 0.4, kind = "spark" } = options;
  const budget = Math.min(count, MAX_PARTICLES - particles.count);

  for (let i = 0; i < budget; i++) {
    const p = particles.spawn();
    const a = angle + (Math.random() - 0.5) * spread;
    const v = speed * (0.4 + Math.random() * 0.8);
    p.x = x;
    p.y = y;
    p.vx = Math.cos(a) * v;
    p.vy = Math.sin(a) * v;
    p.maxLife = life * (0.6 + Math.random() * 0.8);
    p.life = p.maxLife;
    p.size = size * (0.6 + Math.random() * 0.8);
    p.color = color;
    p.kind = kind;
    p.rotation = Math.random() * TAU;
    p.spin = (Math.random() - 0.5) * 12;
  }
}

/**
 * An enemy death: the body comes apart into the primitives it was drawn from, which reads
 * as destruction without any authored animation.
 */
export function fragment(x, y, color, size) {
  burst(x, y, 8, color, { speed: 150, size: size * 0.45, life: 0.55, kind: "shard" });
}

/**
 * A wisp of smoke: slow, soft, long-lived compared to a spark. Used both for a slow-moving
 * ship's trail and for the near-death haze on motherships, bosses and the ally cruiser.
 * @param {number} x @param {number} y
 * @param {{count?:number, speed?:number, size?:number, life?:number}} [options]
 */
export function smoke(x, y, options = {}) {
  const { count = 1, speed = 14, size = 5, life = 1.1 } = options;
  burst(x, y, count, "rgba(190, 190, 200, 0.5)", { speed, spread: TAU, size, life, kind: "spark" });
}

/** An expanding ring, for explosions and shockwaves. */
export function shockwave(x, y, radius, color) {
  const p = particles.spawn();
  p.x = x;
  p.y = y;
  p.vx = 0;
  p.vy = 0;
  p.maxLife = 0.35;
  p.life = p.maxLife;
  p.size = radius;
  p.color = color;
  p.kind = "ring";
}

/** @param {number} x @param {number} y @param {number} value @param {boolean} crit */
export function damageNumber(x, y, value, crit) {
  if (damageNumbers.length >= MAX_NUMBERS) damageNumbers.shift();
  damageNumbers.push({ x, y, value, life: 0.7, crit });
}

/** Adds screenshake, capped so a busy moment cannot make the game unplayable. */
export function addShake(amount) {
  if (!settings.screenshake) return;
  shake = Math.min(14, shake + amount);
}

/** Freezes rendering briefly on a heavy hit. The simulation keeps its fixed step. */
export function addHitstop(seconds) {
  hitstop = Math.max(hitstop, seconds);
}

/** @returns {boolean} whether the world should hold still this frame */
export function isFrozen() {
  return hitstop > 0;
}

/** @param {number} dt */
export function updateEffects(dt) {
  if (hitstop > 0) hitstop = Math.max(0, hitstop - dt);

  const items = particles.items;
  for (let i = 0; i < particles.count; ) {
    const p = items[i];
    p.life -= dt;
    if (p.life <= 0) {
      particles.release(i);
      continue;
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    // Drag, so debris settles instead of flying off forever.
    const drag = Math.pow(0.06, dt);
    p.vx *= drag;
    p.vy *= drag;
    p.rotation += p.spin * dt;
    i++;
  }

  for (let i = hitRipples.length - 1; i >= 0; i--) {
    hitRipples[i].age += dt;
    if (hitRipples[i].age > HIT_RIPPLE_LIFE) hitRipples.splice(i, 1);
  }

  for (let i = damageNumbers.length - 1; i >= 0; i--) {
    const n = damageNumbers[i];
    n.life -= dt;
    n.y -= 34 * dt;
    if (n.life <= 0) damageNumbers.splice(i, 1);
  }

  if (shake > 0) {
    shake = Math.max(0, shake - dt * 30);
    shakeX = (Math.random() - 0.5) * shake;
    shakeY = (Math.random() - 0.5) * shake;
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

/** @param {CanvasRenderingContext2D} ctx */
export function drawEffects(ctx) {
  const items = particles.items;
  for (let i = 0; i < particles.count; i++) {
    const p = items[i];
    const fade = clamp(p.life / p.maxLife, 0, 1);
    ctx.save();
    ctx.globalAlpha = fade;

    if (p.kind === "ring") {
      // Rings expand as they fade, reading as a pressure wave.
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 3 * fade;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (1.4 - fade * 0.6), 0, TAU);
      ctx.stroke();
    } else if (p.kind === "shard") {
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size, -p.size, p.size * 2, p.size * 2);
    } else {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * fade, 0, TAU);
      ctx.fill();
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
  shake = 0;
  hitstop = 0;
}

export function particleCount() {
  return particles.count;
}
