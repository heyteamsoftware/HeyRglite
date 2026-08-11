/**
 * The five bosses.
 *
 * Each is a state machine over phases, and each owns exactly one mechanic that appears
 * nowhere else in the game. None of them is "an enemy with more health".
 *
 * One rule binds all of them: **no attack may kill the player without at least 0.5 s of
 * visible telegraphy**, and every phase transition grants 1.5 s of breathing room to
 * reposition. Anything that violates that is a bug, not a difficulty choice.
 *
 * Adding a sixth boss means adding one entry to BOSSES and one floor to src/data/floors.js.
 */

import { TAU, angleDelta } from "../core/math.js";
import { COLORS } from "../data/balance.js";
import { arena } from "./arena.js";
import { enemyShots, fire } from "./projectiles.js";
import { spawnEnemy, enemies } from "./enemies.js";

/** Seconds of calm granted after every phase change. */
const PHASE_BREATHER = 1.5;
/** Minimum telegraphy before anything that can kill. */
export const MIN_TELEGRAPH = 0.5;

/**
 * @typedef {object} BossPart
 * @property {string} id
 * @property {number} ox @property {number} oy  offset from the boss body
 * @property {number} radius
 * @property {number} health @property {number} maxHealth
 * @property {boolean} alive
 * @property {number} flash
 */

/**
 * Creates a boss instance for a floor.
 * @param {string} id
 * @param {import('../data/floors.js').FloorData} floor
 */
export function createBoss(id, floor) {
  const data = BOSSES[id];
  if (!data) {
    console.warn(`Unknown boss "${id}".`);
    return null;
  }

  const health = data.health * floor.healthScale;
  const boss = {
    id,
    name: data.name,
    x: arena.left + arena.width * 0.5,
    y: arena.top + arena.height * (data.startY ?? 0.22),
    prevX: 0,
    prevY: 0,
    vx: 0,
    vy: 0,
    health,
    maxHealth: health,
    radius: data.radius,
    color: data.color,
    damageScale: floor.damageScale,
    /** 1-based phase index. */
    phase: 1,
    phaseCount: data.phases,
    /** Seconds elapsed in the current phase. */
    phaseTime: 0,
    /** Counts down after a phase change; the boss holds fire while it runs. */
    breather: PHASE_BREATHER,
    /** Generic attack timers, meaning is per-boss. */
    t1: 0,
    t2: 0,
    t3: 0,
    /** Free-form per-boss state. */
    angle: 0,
    state: "",
    stateTime: 0,
    telegraph: 0,
    aimX: 0,
    aimY: 1,
    flash: 0,
    parts: /** @type {BossPart[]} */ ([]),
    /** Mitosis units, used by the swarm. */
    units: /** @type {{x:number, y:number, angle:number}[]} */ ([]),
    /** Sweep-hand angles, used by the clockmaker. */
    handA: 0,
    handB: 0,
    plateAngle: 0,
    lastTick: -1,
    /** @type {any[]} */
    hazards: [],
    /** @type {any[]} */
    decoys: [],
    dead: false,
  };

  boss.prevX = boss.x;
  boss.prevY = boss.y;
  data.init?.(boss, floor);
  return boss;
}

/** @typedef {NonNullable<ReturnType<typeof createBoss>>} Boss */

/**
 * Advances a boss by one step and handles phase transitions.
 * @param {Boss} boss
 * @param {import('./run.js').Run} run
 * @param {number} dt
 */
export function updateBoss(boss, run, dt) {
  if (boss.dead) return;

  boss.prevX = boss.x;
  boss.prevY = boss.y;
  boss.phaseTime += dt;
  if (boss.flash > 0) boss.flash = Math.max(0, boss.flash - dt);

  // Phases advance on health thresholds, evenly spaced across the bar.
  const ratio = boss.health / boss.maxHealth;
  const targetPhase = Math.min(
    boss.phaseCount,
    1 + Math.floor((1 - ratio) * boss.phaseCount),
  );
  if (targetPhase > boss.phase) {
    boss.phase = targetPhase;
    boss.phaseTime = 0;
    // Every phase change buys the player a moment to reposition. Non-negotiable.
    boss.breather = PHASE_BREATHER;
    BOSSES[boss.id].onPhase?.(boss, run);
  }

  if (boss.breather > 0) {
    boss.breather -= dt;
    updateHazards(boss, run, dt);
    return;
  }

  BOSSES[boss.id].update(boss, run, dt);
  updateHazards(boss, run, dt);
}

/**
 * Advances timed hazards: telegraphed zones that become dangerous once their warning ends.
 * Shared by every boss so the telegraph contract has one implementation.
 */
function updateHazards(boss, run, dt) {
  const player = run.player;
  for (let i = boss.hazards.length - 1; i >= 0; i--) {
    const hazard = boss.hazards[i];
    hazard.life -= dt;

    if (hazard.warn > 0) {
      hazard.warn -= dt;
      // Still warning: harmless by construction.
      if (hazard.warn <= 0) hazard.active = true;
    } else if (hazard.active && hazard.damage > 0) {
      if (hazardHitsPlayer(hazard, player)) {
        run.hurt?.(hazard.damage * boss.damageScale, hazard.x, hazard.y);
        // A hazard damages at most once per activation window.
        hazard.damage = 0;
      }
    }

    if (hazard.life <= 0) boss.hazards.splice(i, 1);
  }
}

/** @param {any} hazard @param {{x:number,y:number,stats:{size:number}}} player */
function hazardHitsPlayer(hazard, player) {
  if (hazard.shape === "circle") {
    const dx = player.x - hazard.x;
    const dy = player.y - hazard.y;
    const reach = hazard.radius + player.stats.size;
    return dx * dx + dy * dy <= reach * reach;
  }
  // Rectangles, used for laser sweeps and column rain.
  return (
    Math.abs(player.x - hazard.x) <= hazard.halfW + player.stats.size &&
    Math.abs(player.y - hazard.y) <= hazard.halfH + player.stats.size
  );
}

/**
 * Queues a telegraphed hazard.
 * @param {Boss} boss
 * @param {object} spec
 */
export function addHazard(boss, spec) {
  boss.hazards.push({
    shape: "circle",
    x: 0,
    y: 0,
    radius: 40,
    halfW: 20,
    halfH: 20,
    warn: MIN_TELEGRAPH,
    life: 1.6,
    damage: 12,
    active: false,
    color: "#ff4d6d",
    ...spec,
  });
}

/** Fires one enemy bullet from the boss. */
function shoot(boss, x, y, angle, speed, damage, radius = 5) {
  fire(
    enemyShots,
    x,
    y,
    Math.cos(angle) * speed,
    Math.sin(angle) * speed,
    damage * boss.damageScale,
    8,
    COLORS.enemyBullet,
    radius,
  );
}

/** A ring of bullets, optionally with a gap the player can slip through. */
function ring(boss, count, speed, damage, offset = 0, gapAt = -1, gapWidth = 0) {
  for (let i = 0; i < count; i++) {
    const angle = offset + (i / count) * TAU;
    // The gap is the player's way through the ring, so it must be computed correctly.
    if (gapAt >= 0 && angleDelta(angle, gapAt) < gapWidth) continue;
    shoot(boss, boss.x, boss.y, angle, speed, damage);
  }
}

/** Damages a boss, routing through its parts when it has any exposed. */
export function damageBoss(boss, amount, x, y) {
  // While destructible parts remain, the body itself is invulnerable: the parts are the
  // fight, and letting the player ignore them would erase the mechanic.
  const living = boss.parts.filter((part) => part.alive);
  if (living.length > 0) {
    /** @type {BossPart|null} */
    let closest = null;
    let bestSq = Infinity;
    for (const part of living) {
      const px = boss.x + part.ox;
      const py = boss.y + part.oy;
      const dx = px - x;
      const dy = py - y;
      const distSq = dx * dx + dy * dy;
      if (distSq < bestSq && distSq <= (part.radius + 14) ** 2) {
        bestSq = distSq;
        closest = part;
      }
    }
    if (!closest) return false;

    closest.health -= amount;
    closest.flash = 0.06;
    if (closest.health <= 0) closest.alive = false;
    // Part damage still drains the bar, so progress is always visible.
    boss.health = Math.max(1, boss.health - amount);
    return false;
  }

  boss.health -= amount;
  boss.flash = 0.06;
  if (boss.health <= 0) {
    boss.health = 0;
    boss.dead = true;
    return true;
  }
  return false;
}

/* ================================================================== *
 * The five bosses
 * ================================================================== */

/** @type {Record<string, any>} */
export const BOSSES = {
  /**
   * FLOOR 1 — THE SENTINEL
   * Mechanic: radial patterns and space denial. It teaches the player to read a pattern and
   * find the gap, which every later boss assumes they can do.
   */
  sentinel: {
    name: "EL CENTINELA",
    health: 900,
    radius: 34,
    color: "#ff6b3d",
    phases: 3,
    startY: 0.2,
    update(boss, run, dt) {
      const player = run.player;
      boss.angle += dt * 0.9;

      // Phase 1: a rotating spiral and a slow drift toward the player.
      if (boss.phase === 1) {
        boss.x += Math.sign(player.x - boss.x) * 22 * dt;
        boss.t1 -= dt;
        if (boss.t1 <= 0) {
          boss.t1 = 0.22;
          shoot(boss, boss.x, boss.y, boss.angle, 140, 9);
          shoot(boss, boss.x, boss.y, boss.angle + Math.PI, 140, 9);
        }
        return;
      }

      // Phase 2: telegraphed side-to-side charges, plus summoned chasers.
      if (boss.phase === 2) {
        boss.t2 -= dt;
        if (boss.state === "" || boss.state === "idle") {
          boss.x += Math.sign(player.x - boss.x) * 30 * dt;
          if (boss.t2 <= 0) {
            boss.state = "winding";
            boss.stateTime = 0.8;
            boss.aimX = Math.sign(player.x - boss.x) || 1;
            boss.aimY = 0;
          }
        } else if (boss.state === "winding") {
          boss.stateTime -= dt;
          if (boss.stateTime <= 0) {
            boss.state = "dashing";
            boss.stateTime = 0.7;
          }
        } else if (boss.state === "dashing") {
          boss.stateTime -= dt;
          boss.x += boss.aimX * 460 * dt;
          if (boss.x < arena.left + boss.radius || boss.x > arena.right - boss.radius) {
            boss.aimX *= -1;
          }
          if (boss.stateTime <= 0) {
            boss.state = "idle";
            boss.t2 = 2.4;
          }
        }

        boss.t1 -= dt;
        if (boss.t1 <= 0) {
          boss.t1 = 0.3;
          shoot(boss, boss.x, boss.y, boss.angle * 1.6, 150, 9);
        }
        boss.t3 -= dt;
        if (boss.t3 <= 0) {
          boss.t3 = 6;
          for (let i = 0; i < 3; i++) {
            spawnEnemy("chaser", arena.left + arena.width * (0.25 + i * 0.25), arena.top + 30, 1);
          }
        }
        return;
      }

      // Phase 3: counter-rotating spirals plus concentric rings with a moving gap.
      boss.x += Math.sin(boss.phaseTime * 0.8) * 40 * dt;
      boss.t1 -= dt;
      if (boss.t1 <= 0) {
        boss.t1 = 0.16;
        shoot(boss, boss.x, boss.y, boss.angle * 2, 150, 8);
        shoot(boss, boss.x, boss.y, -boss.angle * 2, 150, 8);
      }
      boss.t2 -= dt;
      if (boss.t2 <= 0) {
        boss.t2 = 2.6;
        // The gap moves each time, so the pattern is learnable but never static.
        ring(boss, 22, 115, 10, 0, (boss.phaseTime * 1.3) % TAU, 0.42);
      }
    },
  },

  /**
   * FLOOR 2 — THE SWARM
   * Mechanic: mitosis. It splits at every quarter of health lost, into units sharing one
   * health pool. Punishes single-target builds, rewards area damage.
   */
  swarm: {
    name: "EL ENJAMBRE",
    health: 1300,
    radius: 40,
    color: "#7bd67a",
    phases: 4,
    startY: 0.25,
    init(boss) {
      // Units are modelled as parts that are always alive: they are where the body is, not
      // separate weak points. `alive` stays true so the body remains the damage target.
        boss.units = [{ x: boss.x, y: boss.y, angle: 0 }];
    },
    onPhase(boss) {
      // Each split doubles the unit count, up to eight.
      const next = Math.min(8, boss.units.length * 2);
      const added = next - boss.units.length;
      for (let i = 0; i < added; i++) {
        const source = boss.units[i % boss.units.length];
        boss.units.push({ x: source.x, y: source.y, angle: (i / added) * TAU });
      }
      // Splitting releases a shockwave, telegraphed by the breather that precedes it.
      addHazard(boss, {
        shape: "circle",
        x: boss.x,
        y: boss.y,
        radius: 110,
        warn: 0.6,
        life: 1.2,
        damage: 14,
        color: "#7bd67a",
      });
    },
    update(boss, run, dt) {
      const player = run.player;
      // Smaller units move faster, so the fight accelerates as it fragments.
      const speed = 40 + boss.units.length * 9;
      const unitRadius = boss.radius / Math.sqrt(boss.units.length);

      for (const unit of boss.units) {
        unit.angle += dt * 0.8;
        const dx = player.x - unit.x;
        const dy = player.y - unit.y;
        const distance = Math.hypot(dx, dy) || 1;
        unit.x += (dx / distance) * speed * dt;
        unit.y += (dy / distance) * speed * dt;

        // Contact with a unit is the main threat, so it is telegraphed by proximity alone
        // and kept slow enough to outrun.
        if (distance < unitRadius + player.stats.size) {
          run.hurt?.(10 * boss.damageScale, unit.x, unit.y);
        }
      }

      // The body follows the centroid, which is what the player's shots target.
      let cx = 0;
      let cy = 0;
      for (const unit of boss.units) {
        cx += unit.x;
        cy += unit.y;
      }
      boss.x = cx / boss.units.length;
      boss.y = cy / boss.units.length;

      boss.t1 -= dt;
      if (boss.t1 <= 0) {
        boss.t1 = Math.max(0.9, 2.2 - boss.units.length * 0.15);
        for (const unit of boss.units) {
          const angle = Math.atan2(player.y - unit.y, player.x - unit.x);
          shoot(boss, unit.x, unit.y, angle, 130, 8);
        }
      }
    },
  },

  /**
   * FLOOR 3 — THE MIRROR
   * Mechanic: identification. It mirrors the player horizontally and splits into decoys;
   * only the real one takes damage, and hitting a decoy costs the player. Punishes firing
   * without looking, which the game's automatic targeting makes tempting.
   */
  mirror: {
    name: "EL ESPEJO",
    health: 1500,
    radius: 30,
    color: "#c77dff",
    phases: 3,
    startY: 0.16,
    update(boss, run, dt) {
      const player = run.player;
      // Mirrored horizontally around the arena centre: the player controls its position,
      // which is the whole idea.
      const center = arena.left + arena.width / 2;
      const targetX = center - (player.x - center);

      // It only mirrors while it is not winding up. Holding still through its own telegraph
      // is what makes the fight winnable: the tell that identifies the real one is also the
      // window in which it can be punished. Without this it dodges forever and the fight
      // stalls, which is exactly what the simulator caught.
      if (boss.telegraph <= 0) {
        boss.x += (targetX - boss.x) * Math.min(1, dt * 2.4);
      }

      // The core pulses half a second before every attack. That pulse is the tell that
      // distinguishes the real one from the decoys.
      boss.telegraph = Math.max(0, boss.telegraph - dt);

      boss.t1 -= dt;
      if (boss.t1 <= 0 && boss.telegraph <= 0) {
        // A generous wind-up: this is the fight's whole rhythm, not a reflex check.
        boss.telegraph = 0.9;
        boss.t1 = boss.phase >= 2 ? 1.5 : 2.1;
        boss.state = "aiming";
      } else if (boss.state === "aiming" && boss.telegraph <= 0) {
        boss.state = "";
        const angle = Math.atan2(player.y - boss.y, player.x - boss.x);
        const shots = 3 + boss.phase;
        for (let i = 0; i < shots; i++) {
          shoot(boss, boss.x, boss.y, angle + (i - (shots - 1) / 2) * 0.2, 190, 10);
        }
      }

      // Phase 2 onward: decoys. Only the body can be damaged; the decoys are drawn the same.
      if (boss.phase >= 2 && boss.decoys.length === 0) {
        for (let i = 0; i < 2; i++) {
          boss.decoys.push({ x: boss.x, y: boss.y, offset: (i === 0 ? -1 : 1) * 90 });
        }
      }
      for (const decoy of boss.decoys) {
        const wanted = boss.x + decoy.offset;
        decoy.x += (wanted - decoy.x) * Math.min(1, dt * 2);
        decoy.y = boss.y + Math.sin(boss.phaseTime * 2 + decoy.offset) * 12;
      }

      // Phase 3: mirror walls that bounce everything, including its own fire.
      if (boss.phase >= 3) {
        boss.t2 -= dt;
        if (boss.t2 <= 0) {
          boss.t2 = 3.4;
          const y = arena.top + arena.height * (0.45 + Math.sin(boss.phaseTime) * 0.15);
          addHazard(boss, {
            shape: "rect",
            x: arena.left + arena.width / 2,
            y,
            halfW: arena.width * 0.34,
            halfH: 5,
            warn: 0.7,
            life: 2.4,
            damage: 13,
            color: "#c77dff",
          });
        }
      }
    },
  },

  /**
   * FLOOR 4 — THE CLOCKMAKER
   * Mechanic: a repeating temporal sweep and a firing window. Two hands sweep the arena at
   * different rates, and the core is only exposed when the gap in its rotating plates lines
   * up. It is a rhythm puzzle, not a reflex test: the pattern repeats exactly, like a clock.
   */
  clockmaker: {
    name: "EL RELOJERO",
    health: 1500,
    radius: 36,
    color: "#ffb03d",
    phases: 3,
    startY: 0.15,
    init(boss) {
      boss.handA = 0;
      boss.handB = Math.PI;
      // Four plates with one gap between them; the gap is the only firing window.
      boss.plateAngle = 0;
    },
    update(boss, run, dt) {
      const player = run.player;
      // Direction inverts in phase 2, which is the one thing the player must relearn.
      const direction = boss.phase >= 2 ? -1 : 1;
      boss.handA += dt * 0.75 * direction;
      boss.handB -= dt * 1.15 * direction;
      // Fast enough that the firing window comes around every few seconds: this is meant to
      // be a rhythm to play into, not a wait.
      boss.plateAngle += dt * 2.2;

      // The hands are lethal along their length; being under one is the hazard.
      for (const [angle, length] of [
        [boss.handA, arena.height * 0.55],
        [boss.handB, arena.height * 0.34],
      ]) {
        const dx = player.x - boss.x;
        const dy = player.y - boss.y;
        const distance = Math.hypot(dx, dy);
        if (distance > length || distance < 20) continue;
        const playerAngle = Math.atan2(dy, dx);
        // A narrow angular width, because the hand's approach is fully visible.
        if (angleDelta(playerAngle, angle) < 0.13) {
          run.hurt?.(14 * boss.damageScale, boss.x, boss.y);
        }
      }

      // Frozen bombs that detonate when their hour completes.
      boss.t1 -= dt;
      if (boss.t1 <= 0) {
        boss.t1 = 2.2;
        addHazard(boss, {
          shape: "circle",
          x: player.x,
          y: player.y,
          radius: 54,
          // A long fuse: this is the boss's fairest attack and the player's cue to move.
          warn: 1.4,
          life: 1.9,
          damage: 16,
          color: "#ffb03d",
        });
      }

      // Phase 2 onward: twelve hour-turrets firing in sequence.
      if (boss.phase >= 2) {
        boss.t2 -= dt;
        if (boss.t2 <= 0) {
          boss.t2 = 0.34;
          const hour = Math.floor(boss.phaseTime * 3) % 12;
          const angle = (hour / 12) * TAU;
          const radius = boss.radius + 22;
          shoot(
            boss,
            boss.x + Math.cos(angle) * radius,
            boss.y + Math.sin(angle) * radius,
            angle,
            160,
            9,
          );
        }
      }

      // Phase 3: dense-time zones that slow the player inside them.
      if (boss.phase >= 3) {
        boss.t3 -= dt;
        if (boss.t3 <= 0) {
          boss.t3 = 4;
          addHazard(boss, {
            shape: "circle",
            x: arena.left + arena.width * (0.25 + 0.5 * ((boss.phaseTime * 0.3) % 1)),
            y: arena.top + arena.height * 0.7,
            radius: 70,
            warn: 0.8,
            life: 3.4,
            damage: 10,
            color: "#c9a05c",
          });
        }
      }
    },
    /**
     * Damage multiplier for a shot arriving from a given direction.
     *
     * The plates deflect rather than nullify. Blocking outright quadrupled its effective
     * health and turned the fight into a stalemate, which the simulator caught: hitting the
     * window should be rewarded, but missing it must not stop the fight dead.
     */
    hitFactor(boss, fromX, fromY) {
      const angleToShot = Math.atan2(fromY - boss.y, fromX - boss.x);
      return angleDelta(angleToShot, boss.plateAngle) < 0.9 ? 1 : 0.25;
    },
  },

  /**
   * FLOOR 5 — THE DEVOURER
   * Mechanic: colossal mass and destructible weak points. It fills the entire upper half of
   * the screen, halving the play area, and its three eyes must be destroyed before the core
   * opens. Designed for a vertical phone screen specifically: its body runs off both edges.
   */
  devourer: {
    name: "EL DEVORADOR",
    health: 2600,
    radius: 90,
    color: "#ff4d6d",
    phases: 4,
    startY: 0.02,
    init(boss) {
      // Three eyes across the body. Each destroyed one advances the fight and removes an
      // attack, so the fight visibly gets less busy as the player wins.
      const spread = arena.width * 0.3;
      const eyes = [-1, 0, 1];
      boss.parts = eyes.map((offset, index) => ({
        id: `eye${index}`,
        ox: offset * spread,
        oy: arena.height * 0.12,
        radius: 22,
        health: 320,
        maxHealth: 320,
        alive: true,
        flash: 0,
      }));
      // The body sits above the top edge: the player only ever sees its underside.
      boss.y = arena.top - arena.height * 0.06;
    },
    update(boss, run, dt) {
      const player = run.player;
      boss.x = arena.left + arena.width / 2 + Math.sin(boss.phaseTime * 0.4) * 18;
      const livingEyes = boss.parts.filter((part) => part.alive).length;

      // Attack 1 — telegraphed columns of rain. Always available.
      boss.t1 -= dt;
      if (boss.t1 <= 0) {
        boss.t1 = 1.9;
        const columns = 2 + boss.phase;
        for (let i = 0; i < columns; i++) {
          const x = arena.left + arena.width * ((i + 0.5) / columns) + Math.sin(boss.phaseTime + i) * 20;
          addHazard(boss, {
            shape: "rect",
            x,
            y: arena.top + arena.height * 0.6,
            halfW: 26,
            halfH: arena.height * 0.4,
            // Shadows on the ground, well ahead of the strike.
            warn: 0.9,
            life: 1.5,
            damage: 15,
            color: "#ff4d6d",
          });
        }
      }

      // Attack 2 — eye lasers, one per living eye. Removing eyes removes lasers.
      if (livingEyes > 0) {
        boss.t2 -= dt;
        if (boss.t2 <= 0) {
          boss.t2 = 2.6;
          for (const part of boss.parts) {
            if (!part.alive) continue;
            const ex = boss.x + part.ox;
            const ey = boss.y + part.oy;
            const angle = Math.atan2(player.y - ey, player.x - ex);
            for (let i = -1; i <= 1; i++) shoot(boss, ex, ey, angle + i * 0.16, 170, 11);
          }
        }
      }

      // Attack 3 — spat enemies, from phase 2.
      if (boss.phase >= 2) {
        boss.t3 -= dt;
        if (boss.t3 <= 0) {
          boss.t3 = 5.5;
          for (let i = 0; i < 2 + boss.phase; i++) {
            spawnEnemy("swarmling", boss.x + (i - 2) * 30, arena.top + 40, 1);
          }
        }
      }

      // Final phase, with every eye destroyed: the core is open and everything fires at
      // once. No new attacks by design — the player already knows all of them, and the
      // finale should test execution rather than teach.
      if (livingEyes === 0 && boss.phase >= 3) {
        boss.angle += dt * 1.2;
        if (Math.floor(boss.phaseTime * 4) !== boss.lastTick) {
          boss.lastTick = Math.floor(boss.phaseTime * 4);
          ring(boss, 14, 120, 10, boss.angle, boss.angle + Math.PI, 0.5);
        }
      }
    },
  },
};

/** Enemy pool cleanup helper used by the room when a boss dies. */
export function clearBossMinions() {
  enemies.clear();
}
