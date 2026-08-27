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
import { emit, EVENTS } from "../core/events.js";
import { COLORS } from "../data/balance.js";
import { arena } from "./arena.js";
import { enemyShots, fire } from "./projectiles.js";
import { spawnEnemy, enemies } from "./enemies.js";
import { dropPickup } from "./pickups.js";
import { launchMissileFrom } from "./missiles.js";
import { t } from "../data/texts.js";
import { rhythm } from "../core/rhythm.js";

/** Seconds of calm granted after every phase change. */
const PHASE_BREATHER = 1.5;
/**
 * Half the angular width of one shield plate, and how fast the pair rotates.
 *
 * Two plates at this width leave roughly a quarter of the boss exposed at any moment, and the
 * rotation sweeps that opening around — so a boss behind both shields is hittable, but only
 * from the right side at the right time. Losing a plate each phase widens the opening, which
 * is what makes the fight visibly open up as it goes.
 */
export const SHIELD_HALF_ARC = 1.15;
const SHIELD_SPIN_RATE = 0.5;
/** How far out from the body the plates orbit, and how thick they are. */
export const SHIELD_GAP = 22;
const SHIELD_THICKNESS = 9;

/**
 * Where a bar-style shield sits and how wide each of its two segments is.
 *
 * The devourer is not a body with a centre — it is a mass filling the whole top of the
 * screen — so a ring orbiting `boss.x, boss.y` would sit buried inside it and block nothing
 * the player could see. Its shield is instead a pair of straight barriers strung across the
 * arena in front of the jaw, sliding sideways so the gap between them sweeps.
 * @param {Boss} boss
 */
export function shieldBarGeometry(boss) {
  const y = boss.y + arena.height * 0.24;
  const slide = Math.sin(boss.shieldSpin) * arena.width * 0.18;
  // Each bar covers under a third of the width, leaving a wide channel down the middle and
  // an opening at whichever edge the pair has slid away from. Sized deliberately generously:
  // at anything near half-width apiece the two of them met in the middle and sealed the
  // arena off completely, which made the boss unhittable rather than merely defended.
  const halfWidth = arena.width * 0.16;
  const centre = arena.left + arena.width * 0.5;
  return {
    y,
    halfWidth,
    centres: [centre - arena.width * 0.26 + slide, centre + arena.width * 0.26 + slide],
  };
}

/**
 * Whether a living shield plate stands between the boss and an incoming hit.
 *
 * Deliberately a standalone geometric test rather than something checked only once a shot is
 * already touching the body: a shield's whole job is to stop things short of the boss, so it
 * has to be able to block a bullet that would never have reached it.
 * @param {Boss} boss @param {number} x @param {number} y where the hit landed
 */
export function shieldBlocks(boss, x, y) {
  // A boss whose own body is its layered defence carries no generic plates at all.
  if (BOSSES[boss.id]?.shieldStyle === "none") return false;
  if (!boss.shields.some((s) => s.alive)) return false;

  if (BOSSES[boss.id]?.shieldStyle === "bar") {
    const bar = shieldBarGeometry(boss);
    if (Math.abs(y - bar.y) > SHIELD_THICKNESS) return false;
    for (let i = 0; i < boss.shields.length; i++) {
      if (!boss.shields[i].alive) continue;
      if (Math.abs(x - bar.centres[i]) <= bar.halfWidth) return true;
    }
    return false;
  }

  // Ring style: the plates only stop what actually crosses the band they occupy.
  const distance = Math.hypot(x - boss.x, y - boss.y);
  if (Math.abs(distance - (boss.radius + SHIELD_GAP)) > SHIELD_THICKNESS) return false;
  const incoming = Math.atan2(y - boss.y, x - boss.x);
  for (let i = 0; i < boss.shields.length; i++) {
    if (!boss.shields[i].alive) continue;
    const plate = boss.shieldSpin + i * Math.PI;
    if (angleDelta(incoming, plate) <= SHIELD_HALF_ARC) return true;
  }
  return false;
}
/** Minimum telegraphy before anything that can kill. */
export const MIN_TELEGRAPH = 0.5;

/* ---------------- The devourer's serpent ---------------- */

/** How many body segments it starts with — and therefore its phases and its orbs. */
export const SERPENT_SEGMENTS = 5;
/** Drawn radius of one body segment. */
export const SERPENT_SEGMENT_RADIUS = 19;
/** How far the head must travel before another trail point is laid down. */
const SERPENT_POINT_GAP = 7;
/** Trail points between one segment and the next, so spacing is speed-independent. */
const SERPENT_POINTS_PER = 5;
/** Hard cap on how long it can stay underground. Unreachable time has to be bounded. */
const SERPENT_BURROW_TIME = 1.3;
/** The tail part's radius at full health for its current segment. */
const SERPENT_TAIL_BASE_RADIUS = SERPENT_SEGMENT_RADIUS + 4;
/** Never shrinks past this fraction of its base size, or it would vanish before it dies. */
const SERPENT_TAIL_MIN_SCALE = 0.45;

/** @param {Boss} boss @returns {any} the hindmost living segment, or null */
export function serpentTail(boss) {
  for (let i = boss.units.length - 1; i >= 0; i--) {
    if (boss.units[i].alive) return boss.units[i];
  }
  return null;
}

/**
 * Picks a resurfacing edge, excluding whichever one it just dove through — reappearing right
 * back where it vanished a moment ago read as a glitch more often than as a real re-entry.
 * 0 = left, 1 = right, 2 = top, matching the resurface positions in always() below.
 * @param {import('../core/rng.js').Rng} rng @param {number} exclude
 */
function pickResurfaceEdge(rng, exclude) {
  const options = [0, 1, 2].filter((edge) => edge !== exclude);
  return options[rng.int(0, options.length - 1)];
}

/** @param {number} x @param {number} y */
function serpentOutside(x, y) {
  return x < arena.left || x > arena.right || y < arena.top || y > arena.bottom;
}

/**
 * Makes the current tail the boss's single destructible part.
 *
 * Everything about "only the tail can be hurt" falls out of this one fact: hitsBoss() refuses
 * the body outright while any part is standing, and damageBoss() routes every hit into the
 * nearest living part. So exposing exactly one part, and moving it onto the tail each frame,
 * is the whole rule. Its health is a fifth of the bar, which lines segment deaths up with
 * phase changes and therefore with the orbs.
 * @param {Boss} boss
 */
function armSerpentTail(boss) {
  const tail = serpentTail(boss);
  if (!tail) {
    boss.parts = [];
    return;
  }
  const share = boss.maxHealth / SERPENT_SEGMENTS;
  boss.parts = [
    {
      id: `segment${tail.index}`,
      ox: tail.x - boss.x,
      oy: tail.y - boss.y,
      radius: SERPENT_TAIL_BASE_RADIUS,
      health: share,
      maxHealth: share,
      alive: true,
      flash: 0,
    },
  ];
}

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
    // The Lore tab's own name for this boss (lore_<id>_name) doubles as the in-fight one — one
    // source of truth instead of a second, Spanish-only literal living here as `data.name`.
    name: t(/** @type {any} */ (`lore_${id}_name`)),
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
    t4: 0,
    /** The swarm's own damage-based cooldown between shedding fragments — see onHit(). */
    shardCooldown: 0,
    /** How many of its per-phase orbs this boss has already put on the floor. */
    orbsDropped: 0,
    /**
     * The two shields covering every boss. One shatters with each phase the player finishes,
     * and shattering it is what pays out that phase's orb — so the boss's remaining defences
     * and the player's remaining objectives are the same thing, read off one silhouette.
     */
    shields: [{ alive: true }, { alive: true }],
    /**
     * How far the shield pair has rotated, owned by the simulation rather than derived from
     * the wall clock in the renderer — these actually block shots, so where they are drawn
     * and where they stop bullets have to be the same number.
     */
    shieldSpin: 0,
    /**
     * Set when the final phase's health runs out. The boss stops attacking, stops moving and
     * stops being targetable; only the golden orb it just dropped is left to collect.
     */
    deactivated: false,
    /** Free-form per-boss state. */
    angle: 0,
    state: "",
    stateTime: 0,
    telegraph: 0,
    aimX: 0,
    aimY: 1,
    flash: 0,
    parts: /** @type {BossPart[]} */ ([]),
    /** The swarm's nest lobes, and the devourer serpent's body segments. */
    units: /** @type {any[]} */ ([]),
    /** The serpent's recorded path, newest point first. See the devourer's always(). */
    trail: /** @type {{x:number, y:number, sub:boolean}[]} */ ([]),
    /** Sweep-hand angles for the clockmaker; the swarm's pendulum angle and velocity. */
    handA: 0,
    handB: 0,
    /** The swarm nest's ceiling anchor and tether length. */
    anchorX: 0,
    anchorY: 0,
    tether: 0,
    /** The clockmaker's reaching arms, torn off one per phase. */
    arms: /** @type {{angle:number, length:number, reach:number, alive:boolean, cooldown:number}[]} */ ([]),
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
  boss.shieldSpin += dt * SHIELD_SPIN_RATE;
  if (boss.flash > 0) boss.flash = Math.max(0, boss.flash - dt);

  // Phases advance on health thresholds, evenly spaced across the bar.
  const ratio = boss.health / boss.maxHealth;
  const targetPhase = Math.min(
    boss.phaseCount,
    1 + Math.floor((1 - ratio) * boss.phaseCount),
  );
  if (targetPhase > boss.phase) {
    // Clearing phase 2 (moving from it into phase 3) gets its own event, independent of which
    // boss this is — the player's own "¿QUÉ ESTÁS DICIENDO?" line reacts to any boss reaching
    // this point, not a specific fight.
    if (boss.phase === 2) emit(EVENTS.BOSS_PHASE2_CLEARED, {});
    boss.phase = targetPhase;
    boss.phaseTime = 0;
    // Every phase change buys the player a moment to reposition. Non-negotiable.
    boss.breather = PHASE_BREATHER;
    BOSSES[boss.id].onPhase?.(boss, run);
  }

  // Orbs are paid out for *finishing* a phase, not for entering one: the first arrives when
  // the player has burned through phase one's share of the health bar, and each one shatters
  // one of the two shields covering the boss as it goes. A boss can no longer be shot to
  // death at all (see damageBoss), so these are the entire win condition, and driving the
  // loop off `orbsDropped` rather than the transition event means a phase skipped by one huge
  // hit still pays out everything it owes.
  // One short of the full set: the last orb is always the golden one, paid out below when the
  // final phase runs dry. Capping here matters for a boss whose phase count exceeds its orb
  // requirement (the swarm has four phases but asks for three) — without it, transitions
  // alone would complete the set and the boss would never reach its deactivated state.
  const owed = Math.min(boss.phase - 1, (BOSSES[boss.id].orbsRequired ?? boss.phaseCount) - 1);
  while (boss.orbsDropped < owed) {
    boss.orbsDropped++;
    const shield = boss.shields.find((s) => s.alive);
    if (shield) {
      shield.alive = false;
      // Purely presentational — the plate used to just vanish between one frame and the next
      // (see drawShields() in boss_render.js, which only ever draws a shield while `.alive`).
      emit(EVENTS.SHIELD_BREAK, { x: boss.x, y: boss.y });
    }
    dropBossOrb(boss, run);
  }

  // The final phase running out does not kill it — it switches it off. It stops attacking,
  // stops moving and stops being a valid target, but its last orb is a real pickup the player
  // has to go collect, exactly like the ones before it — same drop, same green (never golden:
  // dropBossOrb always passes value 0), same homing flight to the player and the same heal on
  // arrival. It used to be granted directly the instant the boss switched off, to dodge a boss
  // dying off-screen with one unreachable orb, but every bossOrb pickup already homes straight
  // to the player (see updatePickups() in pickups.js) — a boss fought into a corner can no
  // longer strand this one any more than it could the two before it, so there is no reason left
  // for the finishing orb to skip the same collect-it-yourself beat the rest of the fight had.
  if (!boss.deactivated && boss.phase >= boss.phaseCount && boss.health <= 1) {
    boss.deactivated = true;
    boss.hazards.length = 0;
    boss.orbsDropped++;
    dropBossOrb(boss, run);
    // Its death cry lands here, on being switched off — that is the moment the fight is
    // actually decided, not the later explosion, which is just the allies tidying up. The
    // victory sequence itself (the strike wing, the floor jump) only starts once the orb
    // dropped above is actually collected — see the BOSS_ORB handler in run.js.
    emit(EVENTS.BOSS_DOWNED, { x: boss.x, y: boss.y });
    // Whatever transient state the boss was in the instant it switched off — mid-lunge,
    // mid-burrow, halfway across an edge — must not be what the player is left staring at.
    // Give it one chance to snap itself into a resting pose that is guaranteed visible.
    BOSSES[boss.id].onDeactivate?.(boss, run);
  }

  // Anything that must keep running even while the boss is holding fire — the swarm's
  // pendulum, for one. Physics that stopped dead during every breather would leave the nest
  // frozen for the first second and a half of the fight and then snap into motion. This also
  // has to keep running after deactivation for bosses whose whole body is driven by it (the
  // serpent's trail), or the body freezes at whatever instant deactivation happened to land
  // on — which is how it was ending up stuck off-arena as a lone floating tail segment.
  BOSSES[boss.id].always?.(boss, run, dt);

  if (boss.deactivated) return;

  if (boss.breather > 0) {
    boss.breather -= dt;
    updateHazards(boss, run, dt);
    return;
  }

  BOSSES[boss.id].update(boss, run, dt);
  updateHazards(boss, run, dt);
}

/**
 * Lays down one of the orbs a boss pays out for finishing a phase (never the final one any
 * more — see the deactivation branch above for why that one is a direct grant now instead of
 * a pickup). Dropped a little way off the body rather than under it, so a set never stacks
 * into one indistinguishable pile.
 * @param {Boss} boss @param {import('./run.js').Run} run
 */
function dropBossOrb(boss, run) {
  const angle = run.rng ? run.rng.range(0, TAU) : boss.orbsDropped * 2.4;
  const reach = boss.radius + 30;
  const orb = dropPickup(
    "bossOrb",
    boss.x + Math.cos(angle) * reach,
    boss.y + Math.sin(angle) * reach,
    0,
    run.rng ? run.rng.next : Math.random,
  );
  // Boss orbs are not scattered loot: they fly steadily toward the player so a boss fought
  // into a corner never strands its own orbs somewhere awkward — see updatePickups()'s own
  // bossOrb-specific homing.
  orb.vx = 0;
  orb.vy = 0;
  return orb;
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
    } else if (hazard.active) {
      if (hazard.damage > 0 && hazardHitsPlayer(hazard, player)) {
        run.hurt?.(hazard.damage * boss.damageScale, hazard.x, hazard.y);
        // A hazard damages at most once per activation window.
        hazard.damage = 0;
      }
      if (hazard.bounce) reflectShotsOffHazard(hazard);
    }

    if (hazard.life <= 0) boss.hazards.splice(i, 1);
  }
}

/**
 * Flips the vertical velocity of any live enemy bullet caught inside a `bounce`-flagged
 * hazard — the mirror boss's own wall, currently the only thing that ever sets that flag.
 * Nudges the shot clear of the band the instant it reflects, or the same bullet would still
 * be sitting inside it next frame and get flipped straight back into an oscillation instead
 * of an actual bounce.
 * @param {any} hazard
 */
function reflectShotsOffHazard(hazard) {
  for (let i = 0; i < enemyShots.count; i++) {
    const shot = enemyShots.items[i];
    if (Math.abs(shot.x - hazard.x) > hazard.halfW) continue;
    if (Math.abs(shot.y - hazard.y) > hazard.halfH + 6) continue;
    shot.vy = -shot.vy;
    const dir = Math.sign(shot.vy) || (shot.y < hazard.y ? -1 : 1);
    shot.y = hazard.y + dir * (hazard.halfH + 7);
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
  const hazard = {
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
    warnMax: 0,
    ...spec,
  };
  // Captured once, after spec is applied, so the floor glow (see drawFloorGrid) can ramp its
  // brightness against how much of the telegraph is actually left rather than an assumed
  // constant — a boss whose warn time varies by phase still gets an accurate build-up.
  hazard.warnMax = hazard.warn;
  boss.hazards.push(hazard);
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

/**
 * Damages a boss, routing through its parts when it has any exposed.
 * @param {Boss} boss @param {number} amount @param {number} x @param {number} y
 * @param {import('../core/rng.js').Rng} [rng] only the swarm's onHit hook actually needs
 *   this — passed through from whichever system landed the hit (a player shot or an
 *   asteroid), so that reaction stays on the run's own seeded rng like everything else.
 */
export function damageBoss(boss, amount, x, y, rng) {
  // A switched-off boss takes nothing: the fight is already decided and the only thing left
  // to do is collect the golden orb. Shooting a corpse-in-waiting would muddy that.
  if (boss.deactivated) return false;

  // A shield plate in the way stops the hit outright. Checked here rather than at the call
  // site so every source of damage obeys it — player shots, asteroids and anything added
  // later — instead of the rule living in one branch of the bullet loop.
  if (shieldBlocks(boss, x, y)) return false;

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

    // A weak point can never absorb more than it has left, and the overflow is thrown away
    // rather than carried into the bar behind it.
    //
    // Without this cap a single big volley drains the whole boss at once: the health bar is
    // what drives phase changes, so one overkill hit vaults several thresholds, and any boss
    // that retires a body part per phase loses its entire body in one frame. That is exactly
    // how the serpent came apart — kill the tail, and the rest of it vanished with it.
    const applied = Math.min(amount, closest.health);
    closest.health -= applied;
    closest.flash = 0.06;
    // Some bosses own the life and death of their own parts (see `partsManaged`), because a
    // part retiring itself mid-frame would leave the body momentarily unprotected.
    if (closest.health <= 0 && !BOSSES[boss.id]?.partsManaged) closest.alive = false;
    // Part damage still drains the bar, so progress is always visible.
    boss.health = Math.max(1, boss.health - applied);
    return false;
  }

  // Damage no longer kills a boss — it only drives it through its phases, and each phase
  // sheds one of the orbs that actually finish it (see updateBoss and triggerBossStrike).
  // Health therefore floors just above zero rather than reaching it: the bar still reads as
  // progress, but running it out is not the win condition any more.
  boss.health = Math.max(1, boss.health - amount);
  boss.flash = 0.06;
  BOSSES[boss.id]?.onHit?.(boss, amount, x, y, rng);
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
    orbsRequired: 3,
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
          // Opens at a gentler pace and tightens toward the phase's real rate over its first
          // six seconds — the room visibly wakes up instead of being at full density from the
          // very first shot, which is the one phase in the fight that never used to ramp at
          // all.
          const ramp = Math.min(1, boss.phaseTime / 6);
          boss.t1 = 0.34 - ramp * 0.12;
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
            // The wall itself becomes a brief hazard right where the dash hit it, so bouncing
            // off an edge is a fresh moment to react to rather than a silent change of
            // direction — the impact used to carry no threat of its own at all.
            addHazard(boss, {
              shape: "circle",
              x: boss.x,
              y: boss.y,
              radius: 46,
              warn: MIN_TELEGRAPH,
              life: 0.6,
              damage: 10,
              color: "#ff6b3d",
            });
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
          // A little jitter on each chaser's own spawn point, so three fights in a row don't
          // drop the same trio in the same three spots — clamped well inside the arena so a
          // chaser never spawns overlapping the side walls.
          for (let i = 0; i < 3; i++) {
            const jitter = run.rng ? run.rng.range(-0.06, 0.06) : 0;
            const fx = arena.left + arena.width * Math.min(0.92, Math.max(0.08, 0.25 + i * 0.25 + jitter));
            spawnEnemy("chaser", fx, arena.top + 30, 1);
          }
        }
        return;
      }

      // Phase 3: counter-rotating spirals plus concentric rings with a moving gap.
      boss.x += Math.sin(boss.phaseTime * 0.8) * 40 * dt;
      boss.t1 -= dt;
      if (boss.t1 <= 0) {
        boss.t1 = 0.16;
        // A small kick on the beat: bolts launch a touch faster right as the pulse lands, so
        // the spiral visibly breathes with the same rhythm every other wall/pulse effect in
        // the game already follows, instead of firing on a clock with no relation to it.
        const kick = 150 * (1 + rhythm.pulse * 0.15);
        shoot(boss, boss.x, boss.y, boss.angle * 2, kick, 8);
        shoot(boss, boss.x, boss.y, -boss.angle * 2, kick, 8);
      }
      boss.t2 -= dt;
      if (boss.t2 <= 0) {
        boss.t2 = 2.6;
        // The gap moves each time, so the pattern is learnable but never static — and it
        // narrows a little the longer the phase runs, so "find the gap" keeps asking a bit
        // more of the player instead of staying exactly as forgiving on the tenth ring as the
        // first. Floored well short of actually closing, so it is always still passable.
        const gapWidth = Math.max(0.3, 0.42 - Math.min(0.12, boss.phaseTime * 0.006));
        ring(boss, 22, 115, 10, 0, (boss.phaseTime * 1.3) % TAU, gapWidth);
      }
    },
  },

  /**
   * FLOOR 2 — THE SWARM
   * Mechanic: a wasp nest hung from the ceiling. It is a physical object before it is an
   * enemy — every shot that lands shoves it, and it swings on its tether like the sack of
   * paper it is. It never chases; it pours wasps out instead, and each phase tears another
   * chunk off it until the last one splits it open and empties the whole hive at once.
   */
  swarm: {
    name: "EL ENJAMBRE",
    orbsRequired: 3,
    health: 1300,
    radius: 42,
    color: "#7bd67a",
    phases: 4,
    startY: 0.16,
    init(boss) {
      // Where the tether is nailed to the ceiling. The nest hangs and swings below it, so
      // this is fixed for the whole fight and the body's own position derives from it.
      boss.anchorX = boss.x;
      boss.anchorY = arena.top + 6;
      boss.tether = 96;
      // handA is the swing angle, handB its angular velocity: a plain pendulum, integrated
      // in always() and kicked by onHit(). Reusing the clockmaker's generic fields rather
      // than adding two more to every boss in the game. It starts hanging dead still and
      // straight down — every bit of motion it ever has comes from being shot.
      boss.handA = 0;
      boss.handB = 0;
      // Placed on the tether right away, so the body never jumps from its spawn point to its
      // hanging position on the first frame that physics runs.
      boss.x = boss.anchorX;
      boss.y = boss.anchorY + boss.tether;
      // The nest itself: a stack of lobes hanging off the tether, index 0 at the top where
      // the rope is tied. Lobes are stripped from the *bottom* as it takes damage (see
      // update), so what is left is always still hanging from the rope rather than floating
      // detached in mid-air.
      boss.units = [];
      const lobes = 8;
      for (let i = 0; i < lobes; i++) {
        const t = i / (lobes - 1);
        boss.units.push({
          // Local offsets from the nest's centre, widest in the middle like a real nest.
          x: (i % 2 === 0 ? 1 : -1) * boss.radius * 0.26 * (1 - Math.abs(t - 0.5) * 1.2),
          y: (t - 0.5) * boss.radius * 1.6,
          angle: boss.radius * (0.52 - Math.abs(t - 0.5) * 0.5),
          alive: true,
        });
      }
    },
    /**
     * Being shot shoves it. The impulse is signed by which side of the tether the hit landed
     * on, so shooting from the left pushes it right and vice versa — the nest reacts like a
     * hanging object rather than a static sprite that happens to lose health.
     */
    onHit(boss, amount, x, y, rng) {
      // Which side of the tether the hit landed on decides which way it swings, and how far
      // out along the sack decides how much leverage it had. Deliberately a big impulse: the
      // whole read of this boss is that shooting it visibly shoves it, and a subtle nudge
      // reads as no reaction at all.
      const lever = Math.max(-1, Math.min(1, (x - boss.x) / boss.radius));
      // A minimum bite even on a dead-centre hit, so no shot ever looks like it did nothing.
      const push = (Math.abs(lever) < 0.2 ? (lever >= 0 ? 0.2 : -0.2) : lever);
      // Modest per-hit: a fast weapon lands a dozen of these a second, and a big impulse
      // saturated the velocity cap almost instantly, which read as the nest being flung
      // sideways rather than swinging.
      boss.handB -= push * Math.min(0.5, 0.08 + amount * 0.012);
      if (!rng) return;
      // A hit also shakes a loose wasp out, on the same cooldown-plus-chance pairing as
      // before: the chance stops a fast weapon firing this every tick, the damage cooldown
      // stops one heavy burst emptying it.
      boss.shardCooldown = (boss.shardCooldown ?? 0) - amount;
      if (boss.shardCooldown > 0 || !rng.chance(0.3)) return;
      boss.shardCooldown = 24;
      // Shaken loose from roughly the side that got hit, not a flat random spot on the sack —
      // the same "it reacts to where you actually shot it" physicality the swing itself
      // already has.
      spawnEnemy("wasp", boss.x + lever * 12 + rng.range(-8, 8), boss.y + boss.radius * 0.7, 1);
    },
    onPhase(boss, run) {
      // The tether pays out as the nest gets lighter — it swings wider and slower the more
      // of itself it has lost. Which lobes are gone is handled continuously in update(),
      // off the health bar, rather than in lumps here.
      boss.tether += 30;
      boss.handB += 1.4;

      // The final phase splits it open: the whole hive comes out at once. This is the moment
      // the fight is built around, so the number is deliberately absurd — they are the
      // weakest enemy in the game and the room wipes them when the boss dies.
      if (boss.phase >= boss.phaseCount) {
        // Standing right under the nest when it bursts got a face full of a hundred bees at
        // once even at half speed — cut further still when the player is caught close, so the
        // finale is a wall to cut through rather than a coin-flip on where the player happened
        // to be standing.
        const player = run.player;
        const distToNest = Math.hypot(player.x - boss.x, player.y - boss.y);
        const burstSpeed = distToNest < 150 ? 0.35 : 0.5;
        for (let i = 0; i < 100; i++) {
          const a = (i / 100) * TAU * 3;
          const r = boss.radius * (0.4 + (i % 7) * 0.16);
          const bee = spawnEnemy("wasp", boss.x + Math.cos(a) * r, boss.y + Math.sin(a) * r, 1);
          if (bee) bee.speed *= burstSpeed;
        }
      } else {
        // Every other phase just coughs out a burst as the chunk tears free.
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * TAU;
          spawnEnemy("wasp", boss.x + Math.cos(a) * boss.radius, boss.y + Math.sin(a) * boss.radius, 1);
        }
      }

      // Debris from the torn chunk, telegraphed by the breather that precedes it — sized off
      // the tether the nest is now swinging on, so a chunk torn free late in the fight (a
      // longer tether, a wider swing) leaves visibly more wreckage than the first one did.
      addHazard(boss, {
        shape: "circle",
        x: boss.x,
        y: boss.y,
        radius: 90 + (boss.tether - 96) * 0.35,
        warn: 0.6,
        life: 1.2,
        damage: 14,
        color: "#7bd67a",
      });
    },
    /**
     * The pendulum and the nest falling apart both run every single frame, breather or not —
     * this is a physical object hanging in the room, and an object that freezes solid for a
     * second and a half at the start of the fight and then lurches into motion reads as
     * broken rather than as physics.
     */
    always(boss, run, dt) {
      // The nest comes apart continuously as it takes damage, not in lumps at phase changes:
      // lobes die off the *bottom* of the stack, so whatever survives is still hanging from
      // the rope. One lobe is always kept, or there would be nothing left on the tether.
      const ratio = Math.max(0, boss.health / boss.maxHealth);
      const shouldLive = Math.max(1, Math.ceil(boss.units.length * ratio));
      for (let i = 0; i < boss.units.length; i++) {
        const unit = boss.units[i];
        const nowAlive = i < shouldLive;
        // A quick, harmless puff right where a lobe just gave out — the erosion itself runs
        // continuously and silently otherwise, which left the nest visibly shrinking with no
        // single moment that ever announced "that piece just went".
        if (unit.alive && !nowAlive) {
          addHazard(boss, {
            shape: "circle",
            x: boss.x + unit.x,
            y: boss.y + unit.y,
            radius: 18,
            warn: 0,
            life: 0.3,
            damage: 0,
            color: "#7bd67a",
          });
        }
        unit.alive = nowAlive;
      }

      // Pendulum: gravity pulls the swing back toward straight down, damping bleeds it off.
      // The nest is never driven toward the player — all of its motion is either gravity or
      // the player's own shots, which is what makes shooting it feel physical. Damping is
      // deliberately light so a hit keeps it swinging for a good few seconds afterwards.
      boss.handB += -Math.sin(boss.handA) * 2.6 * dt;
      boss.handB *= Math.pow(0.72, dt);
      boss.handB = Math.max(-2.2, Math.min(2.2, boss.handB));
      boss.handA += boss.handB * dt;
      // Never swings past horizontal: beyond that it would be resting on the ceiling rather
      // than hanging from it, and the sack would leave the arena entirely.
      boss.handA = Math.max(-1.2, Math.min(1.2, boss.handA));
      boss.x = boss.anchorX + Math.sin(boss.handA) * boss.tether;
      boss.y = boss.anchorY + Math.cos(boss.handA) * boss.tether;
    },
    update(boss, run, dt) {
      const player = run.player;

      // Wasps pour out continuously, faster the more broken the nest is.
      boss.t1 -= dt;
      if (boss.t1 <= 0) {
        boss.t1 = Math.max(0.35, 1.5 - boss.phase * 0.28);
        spawnEnemy("wasp", boss.x, boss.y + boss.radius * 0.7, 1);
      }

      // And it spits at the player on its own slower clock, so standing still at range is
      // never safe either.
      boss.t2 -= dt;
      if (boss.t2 <= 0) {
        boss.t2 = Math.max(1.1, 2.4 - boss.phase * 0.3);
        const angle = Math.atan2(player.y - boss.y, player.x - boss.x);
        // Widens by two more bolts once it has lost real mass — the same "faster/denser the
        // more broken it is" curve its own wasp stream and cooldowns already follow, just
        // applied to the spit as well instead of leaving it the one attack that stays flat
        // the whole fight.
        const spreads = boss.phase >= 3 ? [-0.34, -0.17, 0, 0.17, 0.34] : [-0.22, 0, 0.22];
        for (const spread of spreads) {
          shoot(boss, boss.x, boss.y, angle + spread, 130, 8);
        }
      }
    },
  },

  /**
   * FLOOR 3 — THE MIRROR
   * Mechanic: identification. It wears the player's own hull and splits into three copies
   * from the outset. All three mirror the player, all three shoot, and all three are valid
   * targets — but only one of them is real, and every phase burns one copy away until the
   * last one has nowhere left to hide. Punishes firing without looking, which the game's
   * automatic targeting makes tempting.
   */
  mirror: {
    name: "EL ESPEJO",
    orbsRequired: 3,
    // Was 1500, level with floor 4's clockmaker — too much bar for a floor 3 player's gear,
    // which is why simulated runs were seen grinding through its later phases for ages
    // despite steady hits landing. Trimmed to sit ahead of the floor 1 sentinel without
    // matching a boss two floors later.
    health: 1150,
    radius: 30,
    color: "#c77dff",
    phases: 3,
    startY: 0.16,
    init(boss) {
      // Two decoys from the very start rather than from phase 2: the fight is "which of the
      // three is it" for its whole length, not just its back half.
      boss.decoys = [
        { x: boss.x - 90, y: boss.y, offset: -90 },
        { x: boss.x + 90, y: boss.y, offset: 90 },
      ];
      // The line the whole trio bobs around — stored once so the real boss's own bob (added
      // below) stays anchored to wherever it actually spawned instead of a second hardcoded
      // constant duplicating startY.
      boss.baseY = boss.y;
    },
    onPhase(boss) {
      // Each phase burns one copy off, so the identification problem visibly narrows: three
      // candidates, then two, then only the real one left standing.
      if (boss.decoys.length > 0) {
        const gone = boss.decoys.pop();
        if (gone) {
          addHazard(boss, {
            shape: "circle",
            x: gone.x,
            y: gone.y,
            radius: 80,
            warn: 0.6,
            life: 1.1,
            damage: 12,
            color: "#c77dff",
          });
        }
      }
    },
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
      //
      // The vertical bob runs on this same gate, and applies to the real boss now, not just
      // the decoys below — it used to sit dead flat in Y for the whole fight while both
      // decoys bobbed, which was an inadvertent tell all on its own: the one holding
      // suspiciously still was always the real one. All three now share the same idle motion
      // and all three now freeze together the instant the telegraph starts, so the pulse is
      // the only thing that is ever allowed to single one out.
      if (boss.telegraph <= 0) {
        boss.x += (targetX - boss.x) * Math.min(1, dt * 2.4);
        boss.y = boss.baseY + Math.sin(boss.phaseTime * 2) * 12;
      }

      // The core pulses half a second before every attack. That pulse is the tell that
      // distinguishes the real one from the decoys.
      boss.telegraph = Math.max(0, boss.telegraph - dt);

      boss.t1 -= dt;
      if (boss.t1 <= 0 && boss.telegraph <= 0) {
        // A generous wind-up: this is the fight's whole rhythm, not a reflex check.
        boss.telegraph = 0.9;
        // A third, tighter step for the final phase — the two earlier steps already tighten
        // from 2.1s to 1.5s at phase 2; phase 3 used to just keep the phase-2 rate for the
        // rest of the fight instead of asking anything more by the end.
        boss.t1 = boss.phase >= 3 ? 1.15 : boss.phase >= 2 ? 1.5 : 2.1;
        boss.state = "aiming";
      } else if (boss.state === "aiming" && boss.telegraph <= 0) {
        boss.state = "";
        const shots = 3 + boss.phase;
        // Every copy fires, not just the real one — otherwise which one shot at you would
        // give the answer away for free, and the whole identification puzzle collapses.
        for (const source of [boss, ...boss.decoys]) {
          const angle = Math.atan2(player.y - source.y, player.x - source.x);
          for (let i = 0; i < shots; i++) {
            shoot(boss, source.x, source.y, angle + (i - (shots - 1) / 2) * 0.2, 190, 10);
          }
        }
      }

      for (const decoy of boss.decoys) {
        // Held still through the telegraph too, same reasoning as the real boss just above —
        // three things frozen together tell the player nothing; the pulse alone still does.
        if (boss.telegraph <= 0) {
          // Down to the last decoy, a fixed left/right slot made the puzzle a one-time
          // coin-flip: check the one remaining spot and the question is answered for good.
          // Letting it drift slowly to the opposite side keeps some real uncertainty alive
          // for as long as it's still up.
          const offset = boss.decoys.length === 1 ? Math.sin(boss.phaseTime * 0.35) * 90 : decoy.offset;
          const wanted = boss.x + offset;
          decoy.x += (wanted - decoy.x) * Math.min(1, dt * 2);
          decoy.y = boss.baseY + Math.sin(boss.phaseTime * 2 + decoy.offset) * 12;
        }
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
            // The one hazard flag that actually makes good on "bounces everything, including
            // its own fire" — see reflectShotsOffHazard() in updateHazards(). Scoped to the
            // boss's own bullets rather than the player's, so this stays entirely the mirror's
            // own trick instead of a general physics change every other hazard would need to
            // account for too.
            bounce: true,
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
    orbsRequired: 3,
    health: 1500,
    radius: 36,
    color: "#ffb03d",
    phases: 3,
    startY: 0.15,
    init(boss) {
      // Two clock hands, but they no longer merely sweep: each one actively reaches for the
      // player, stretching out toward them and drawing back in. Every phase tears one off,
      // so the boss visibly loses limbs as the fight goes on.
      boss.arms = [
        { angle: 0, length: 60, reach: 0, alive: true, cooldown: 0.6 },
        { angle: Math.PI, length: 60, reach: 0, alive: true, cooldown: 2.1 },
      ];
      // Four plates with one gap between them; the gap is the only firing window.
      boss.plateAngle = 0;
      // Counts down to the next residual spark at a torn-off arm's own socket — see its use
      // in update(). Armed only once the first arm is actually gone.
      boss.emberTimer = 0;
    },
    onPhase(boss) {
      // One arm torn off per phase, in order — the clock literally losing its hands.
      const arm = boss.arms.find((a) => a.alive);
      if (arm) {
        arm.alive = false;
        addHazard(boss, {
          shape: "circle",
          x: boss.x + Math.cos(arm.angle) * arm.length,
          y: boss.y + Math.sin(arm.angle) * arm.length,
          radius: 70,
          warn: 0.6,
          life: 1.1,
          damage: 13,
          color: "#ffb03d",
        });
        boss.emberTimer = 1.4;
      }
    },
    update(boss, run, dt) {
      const player = run.player;
      // Fast enough that the firing window comes around every few seconds: this is meant to
      // be a rhythm to play into, not a wait. A small kick right on the beat ties the sweep
      // itself to the same pulse the walls and the sentinel's own spiral already answer to,
      // instead of running on a clock with no relation to the music — bounded to a tenth of
      // the base rate, so the window still arrives on the same schedule it always has.
      boss.plateAngle += dt * 2.2 * (1 + rhythm.pulse * 0.1);

      // A dead arm's own socket still throws the odd spark, on top of the one debris burst
      // its own tearing-off already left — a torn limb otherwise went completely quiet again
      // the instant its own phase-change hazard finished, as if it had never been there.
      if (boss.emberTimer > 0) {
        boss.emberTimer -= dt;
        if (boss.emberTimer <= 0) {
          const deadArm = boss.arms.find((a) => !a.alive);
          if (deadArm) {
            addHazard(boss, {
              shape: "circle",
              x: boss.x + Math.cos(deadArm.angle) * deadArm.length,
              y: boss.y + Math.sin(deadArm.angle) * deadArm.length,
              radius: 14,
              warn: 0,
              life: 0.35,
              damage: 0,
              color: "#ffb03d",
            });
            boss.emberTimer = 1.6;
          }
        }
      }

      // The arms reach: each turns toward the player at a limited rate and extends in a slow
      // grab, then draws back. Limited turn plus a visible extension is what keeps a limb
      // that can reach the whole arena fair — the player can always see it coming and step
      // out of its line.
      const maxReach = arena.height * 0.55;
      for (const arm of boss.arms) {
        if (!arm.alive) continue;
        const wanted = Math.atan2(player.y - boss.y, player.x - boss.x);
        // Turn toward the player, the short way round.
        let delta = ((wanted - arm.angle + Math.PI * 3) % TAU) - Math.PI;
        arm.angle += Math.max(-1.1 * dt, Math.min(1.1 * dt, delta));

        arm.cooldown -= dt;
        if (arm.cooldown <= 0) {
          // A grab cycle: extend hard, then retract and wait.
          arm.reach = 1;
          arm.cooldown = 3.2;
        }
        arm.reach = Math.max(0, arm.reach - dt * 0.42);
        const wantLength = 60 + arm.reach * (maxReach - 60);
        arm.length += (wantLength - arm.length) * Math.min(1, dt * 3.2);

        // Lethal along its length, as the hands always were.
        const dx = player.x - boss.x;
        const dy = player.y - boss.y;
        const distance = Math.hypot(dx, dy);
        if (distance > arm.length || distance < 20) continue;
        if (angleDelta(Math.atan2(dy, dx), arm.angle) < 0.15) {
          run.hurt?.(14 * boss.damageScale, boss.x, boss.y);
        }
      }

      // Mortar bombs, lobbed onto where the player is standing. A long fuse: this is the
      // boss's fairest attack and the player's cue to move. A small, capped lead on the
      // player's own current heading — not a hard read of where they'll actually be, just
      // enough that drifting in a straight line stops being the unconditionally correct
      // answer every single time. The warning itself is untouched: still the same 1.4s fuse
      // on the same size circle, so the read stays exactly as fair as it always was.
      boss.t1 -= dt;
      if (boss.t1 <= 0) {
        boss.t1 = 2.2;
        const leadX = player.x + Math.max(-40, Math.min(40, player.velocityX * 0.35));
        const leadY = player.y + Math.max(-40, Math.min(40, player.velocityY * 0.35));
        addHazard(boss, {
          shape: "circle",
          x: leadX,
          y: leadY,
          radius: 54,
          warn: 1.4,
          life: 1.9,
          damage: 16,
          color: "#ffb03d",
        });
      }

      // And guided missiles alongside them, so the mortar's "just walk away" answer is not
      // the whole fight. They steer, so the player has to actually break line rather than
      // stroll out of a circle.
      boss.t4 -= dt;
      if (boss.t4 <= 0) {
        boss.t4 = Math.max(2.4, 4.6 - boss.phase * 0.7);
        launchMissileFrom(boss.x, boss.y + boss.radius, player.x, player.y);
      }

      // Phase 2 onward: twelve hour-turrets firing in sequence. Reads its own position off
      // plateAngle rather than a second, unrelated clock — the boss's whole identity is a
      // single sweeping mechanism, not two independent timers that happen to share a name.
      if (boss.phase >= 2) {
        boss.t2 -= dt;
        if (boss.t2 <= 0) {
          boss.t2 = 0.34;
          const hour = Math.floor((boss.plateAngle / TAU) * 12) % 12;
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

      // Phase 3: it comes off its mounting entirely — tearing left and right across the top
      // of the arena and throwing missile salvos as it goes. By this point it has lost both
      // arms, so the fight needs a new threat to replace them, and a boss that has visibly
      // come apart thrashing around is a better last act than one that sits still.
      if (boss.phase >= 3) {
        // A pair of sine waves at unrelated frequencies rather than one: a single sine reads
        // as a metronome the player can stand still and time, two read as erratic.
        const sweep =
          Math.sin(boss.phaseTime * 2.3) * 0.42 + Math.sin(boss.phaseTime * 3.9 + 1.1) * 0.18;
        const wantX = arena.left + arena.width * (0.5 + sweep);
        boss.x += (wantX - boss.x) * Math.min(1, dt * 4.5);

        boss.t3 -= dt;
        if (boss.t3 <= 0) {
          // Salvos, not a stream: a burst of four with a real gap after it, so there is
          // always a window to close in and shoot back.
          boss.t3 = 3.2;
          boss.state = "salvo";
          boss.stateTime = 0;
          boss.lastTick = 0;
        }
        if (boss.state === "salvo") {
          boss.stateTime += dt;
          const fired = boss.lastTick;
          const due = Math.floor(boss.stateTime / 0.18);
          if (due > fired && fired < 4) {
            boss.lastTick = fired + 1;
            // A little jitter on top of the fixed fan, so four missiles a salvo doesn't read
            // as the exact same four launch points on a loop every 3.2s.
            const jitter = run.rng ? run.rng.range(-6, 6) : 0;
            const spread = (fired - 1.5) * 26 + jitter;
            launchMissileFrom(boss.x + spread, boss.y + boss.radius, player.x, player.y);
          }
          if (fired >= 4) boss.state = "";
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
   *
   * Mechanic: a segmented serpent that must be eaten from the tail forward. Only its hindmost
   * living segment can be hurt, so the whole fight is a navigation problem — the dangerous end
   * hunts the player while the vulnerable end runs away from them.
   *
   * The body is not a set of positions the boss steers independently. It is the head's own
   * history: every segment sits on a point the head has already travelled through. That one
   * decision buys three things for free — genuine snaking motion, a body that streams in and
   * out of the arena in the right order when it burrows, and the property the whole fight
   * hangs on: when the head commits to diving off an edge, the tail is the last thing still
   * inside, so its escape is also the player's best window.
   *
   * It gets faster and sharper with every segment it loses, so the fight accelerates as it is
   * won rather than petering out. The telegraph floor is never scaled with it: MIN_TELEGRAPH
   * is a promise, not a difficulty knob.
   */
  devourer: {
    name: "EL DEVORADOR",
    // Its own body is its layered defence — a generic shield on top would be redundant, and
    // would sit in the wrong place anyway, since the "boss" proper is only ever the head.
    shieldStyle: "none",
    // Segments live and die by phase changes alone (see onPhase). damageBoss must never
    // retire the tail part itself, or the body would be left unguarded for the rest of the
    // frame and the "only the tail is vulnerable" rule would lapse.
    partsManaged: true,
    // One orb per segment. Five segments, five phases, five orbs: each segment carries a
    // fifth of the health bar, so killing one advances exactly one phase and pays out
    // exactly one orb through the ordinary per-phase machinery in updateBoss.
    orbsRequired: 5,
    // Was 2600: with only one small point ever hittable (the tail), the old total made it
    // the tankiest fight in the game by a wide margin even though its hitbox is the
    // smallest. Trimmed down closer to the pack.
    health: 1900,
    radius: 26,
    color: "#ff4d6d",
    phases: 5,
    startY: 0.18,
    init(boss) {
      boss.units = [];
      for (let i = 0; i < SERPENT_SEGMENTS; i++) {
        boss.units.push({ x: boss.x, y: boss.y, alive: true, index: i, sub: false, angle: 0 });
      }
      // The trail the body rides on, newest point first. Seeded with the spawn position so a
      // freshly created serpent starts stacked up rather than scattered across the origin.
      boss.trail = [];
      for (let i = 0; i < SERPENT_SEGMENTS * SERPENT_POINTS_PER + 10; i++) {
        boss.trail.push({ x: boss.x, y: boss.y, sub: false });
      }
      boss.angle = Math.PI / 2;
      boss.state = "";
      boss.stateTime = 0;
      // Which edge it last dove through, and whether this dive's own resurface point has
      // already been rolled — see the "burrowed" branch in always().
      boss.lastDiveEdge = 2;
      boss.resurfaceChosen = false;
      // The tail is modelled as the boss's one and only destructible part, which is what
      // makes the rest of the body unhittable: hitsBoss() refuses the body outright while any
      // part still stands, and damageBoss routes every hit into the nearest living one.
      armSerpentTail(boss);
    },
    // Switching off can land the head mid-lunge, mid-turn or burrowed off-arena — any of
    // which would otherwise freeze it there permanently, since always() stops steering it
    // once deactivated. Snap it to a calm, fully-on-arena rest pose so the player is always
    // left looking at the whole body, tail glowing, rather than a lone floating segment.
    onDeactivate(boss) {
      boss.state = "";
      boss.stateTime = 0;
      boss.x = Math.max(arena.left + 60, Math.min(arena.right - 60, boss.x));
      boss.y = Math.max(arena.top + 60, Math.min(arena.bottom - 60, boss.y));
      // Lay down a short straight run of fresh, all-visible trail behind the resting head so
      // every segment has somewhere on-arena to sit immediately, instead of waiting for the
      // old (possibly submerged) trail to scroll out over the next several seconds.
      const backX = -Math.cos(boss.angle);
      const backY = -Math.sin(boss.angle);
      const count = SERPENT_SEGMENTS * SERPENT_POINTS_PER + 10;
      boss.trail = [];
      for (let i = 0; i < count; i++) {
        boss.trail.push({
          x: boss.x + backX * i * SERPENT_POINT_GAP,
          y: boss.y + backY * i * SERPENT_POINT_GAP,
          sub: false,
        });
      }
    },
    onPhase(boss) {
      // A phase change means a segment's share of the bar just ran out. The phase number is
      // the single source of truth for how much body is left — a loop rather than one kill,
      // because a big enough hit can vault two thresholds at once and updateBoss reports that
      // as a single jump. Killing exactly one segment there would leave the body and the orb
      // count permanently out of step with each other.
      const wantAlive = Math.max(1, SERPENT_SEGMENTS - (boss.phase - 1));
      while (boss.units.filter((u) => u.alive).length > wantAlive) {
        const tail = serpentTail(boss);
        if (!tail) break;
        addHazard(boss, {
          shape: "circle",
          x: tail.x,
          y: tail.y,
          radius: 74,
          warn: 0.6,
          life: 1.1,
          damage: 14,
          color: "#ff4d6d",
        });
        tail.alive = false;
      }
      armSerpentTail(boss);
      // Down to the very last segment, the tail and the head are nearly the same point — the
      // finishing blow otherwise landed with barely more room to breathe than any other phase
      // change, despite being the one moment in the fight where the dangerous end and the
      // vulnerable end are hardest to tell apart. A slightly longer breather here, and only
      // here, matches the risk to the moment instead of treating every transition the same.
      if (wantAlive === 1) boss.breather = PHASE_BREATHER + 0.6;
    },
    /**
     * Movement and the body both run every frame, breather or not: a serpent that froze
     * mid-slither for a second and a half after every segment would read as broken.
     */
    always(boss, run, dt) {
      const player = run.player;
      const alive = boss.units.filter((u) => u.alive).length;
      // Losing weight sharpens its turning and attacks, but never its raw speed — a faster
      // serpent every segment lost made it outrun the player entirely by the time it was
      // down to one, with no way to actually put distance on it.
      const agility = 1 + (SERPENT_SEGMENTS - alive) * 0.26;
      const speed = 132;

      boss.stateTime += dt;

      // Deactivated, it holds the resting pose onDeactivate snapped it into rather than
      // continuing to hunt, wind up or dive — but the trail/segment bookkeeping below still
      // has to run so that pose actually reaches the body instead of leaving it stuck one
      // frame behind.
      if (boss.deactivated) {
        // fallthrough to trail/segment sync
      } else if (boss.state === "burrowed") {
        // Underground: it keeps travelling, but none of it is drawn or collides until it
        // surfaces. Hard-capped, because a boss that cannot be reached cannot be beaten.
        boss.x += Math.cos(boss.angle) * speed * 1.5 * dt;
        boss.y += Math.sin(boss.angle) * speed * 1.5 * dt;

        // The resurface point is rolled a beat before it's actually used, and marked with a
        // brief ripple right there — it used to only ever appear at the exact instant it
        // became real, with nothing telling the player where to look first.
        const warnAt = SERPENT_BURROW_TIME - 0.4;
        if (!boss.resurfaceChosen && boss.stateTime >= warnAt) {
          boss.resurfaceChosen = true;
          // Excludes whichever edge it just dove through, so it never resurfaces right back
          // where it vanished a moment ago. Surfaces aimed back across the arena so it always
          // re-enters rather than skimming straight back out the side it appeared from.
          //
          // The entry point has to land *inside* the hunting state's own "gone too far, dive"
          // margin (30px past the edge, below) — placing it at 40px used to mean the very
          // first hunting frame after resurfacing saw itself as already out of bounds and
          // dove straight back under, forever, without a single visible frame in between.
          // That is what was leaving the serpent as a stuck, invisible "ball".
          const edge = run.rng ? pickResurfaceEdge(run.rng, boss.lastDiveEdge) : (boss.lastDiveEdge + 1) % 3;
          if (edge === 0) {
            boss.resurfaceX = arena.left - 12;
            boss.resurfaceY = arena.top + arena.height * (run.rng ? run.rng.range(0.15, 0.7) : 0.4);
            boss.resurfaceAngle = 0;
          } else if (edge === 1) {
            boss.resurfaceX = arena.right + 12;
            boss.resurfaceY = arena.top + arena.height * (run.rng ? run.rng.range(0.15, 0.7) : 0.4);
            boss.resurfaceAngle = Math.PI;
          } else {
            boss.resurfaceX = arena.left + arena.width * (run.rng ? run.rng.range(0.2, 0.8) : 0.5);
            boss.resurfaceY = arena.top - 12;
            boss.resurfaceAngle = Math.PI / 2;
          }
          addHazard(boss, {
            shape: "circle",
            x: boss.resurfaceX,
            y: boss.resurfaceY,
            radius: 40,
            warn: 0,
            life: 0.4,
            damage: 0,
            color: "#ff4d6d",
          });
        }

        if (boss.stateTime > SERPENT_BURROW_TIME) {
          boss.x = boss.resurfaceX;
          boss.y = boss.resurfaceY;
          boss.angle = boss.resurfaceAngle;
          boss.state = "";
          boss.stateTime = 0;
          boss.resurfaceChosen = false;
        }
      } else if (boss.state === "winding") {
        // Coiled to strike: it holds still and aims. The telegraph never drops below the
        // game's own floor, however agile it has become.
        boss.aimX = player.x - boss.x;
        boss.aimY = player.y - boss.y;
        const len = Math.hypot(boss.aimX, boss.aimY) || 1;
        boss.aimX /= len;
        boss.aimY /= len;
        boss.angle = Math.atan2(boss.aimY, boss.aimX);
        if (boss.stateTime >= Math.max(MIN_TELEGRAPH, 0.85 - (agility - 1) * 0.2)) {
          boss.state = "lunging";
          boss.stateTime = 0;
        }
      } else if (boss.state === "lunging") {
        boss.x += boss.aimX * speed * 2.6 * dt;
        boss.y += boss.aimY * speed * 2.6 * dt;
        if (boss.stateTime > 0.55) {
          boss.state = "";
          boss.stateTime = 0;
        }
      } else {
        // Hunting: a limited turn toward the player, so it arcs around rather than tracking
        // like a homing missile and can always be sidestepped.
        const wanted = Math.atan2(player.y - boss.y, player.x - boss.x);
        const delta = ((wanted - boss.angle + Math.PI * 3) % TAU) - Math.PI;
        const turn = 1.5 * agility * dt;
        boss.angle += Math.max(-turn, Math.min(turn, delta));
        boss.x += Math.cos(boss.angle) * speed * dt;
        boss.y += Math.sin(boss.angle) * speed * dt;

        // Leaving under its own steam counts as burrowing: it dives rather than bouncing off
        // an invisible wall, which is what makes the arena feel open at its edges.
        const out =
          boss.x < arena.left - 30 ||
          boss.x > arena.right + 30 ||
          boss.y < arena.top - 30 ||
          boss.y > arena.bottom + 30;
        if (out) {
          boss.state = "burrowed";
          boss.stateTime = 0;
          // Which edge it actually left through — read by the resurface pick above, which
          // excludes it so the serpent never re-emerges right where it just vanished.
          if (boss.x < arena.left - 30) boss.lastDiveEdge = 0;
          else if (boss.x > arena.right + 30) boss.lastDiveEdge = 1;
          else boss.lastDiveEdge = 2;
        }
      }

      // Record the head's path. Points are laid down by distance travelled rather than once
      // per frame, so the body's spacing does not change with its speed. Anything recorded
      // from outside the arena is flagged submerged: those points are neither drawn nor
      // collided, which is what lets it vanish into one edge and stream back out of another
      // without a body stretched across the gap in between.
      const head = boss.trail[0];
      if (!head || Math.hypot(boss.x - head.x, boss.y - head.y) >= SERPENT_POINT_GAP) {
        const submerged = boss.state === "burrowed" || serpentOutside(boss.x, boss.y);
        boss.trail.unshift({ x: boss.x, y: boss.y, sub: submerged });
        const cap = SERPENT_SEGMENTS * SERPENT_POINTS_PER + 10;
        if (boss.trail.length > cap) boss.trail.length = cap;
      }

      // Segments ride the trail, each a fixed distance further back than the last. Points are
      // only laid down once every SERPENT_POINT_GAP of travel (see above), so snapping a
      // segment straight to boss.trail[at] moves it in visible ~7px steps every few frames
      // instead of every frame — the "tirones" (jerks) in the body. leadDist is how far the
      // head has travelled past the newest recorded point on this exact frame (0 up to just
      // under SERPENT_POINT_GAP); subtracting it from each segment's nominal distance-behind-
      // head and walking the trail array by that amount gives a fractional index to lerp
      // between, so segments glide continuously in step with the head instead of hopping
      // between whole trail points.
      const leadDist = Math.hypot(boss.x - boss.trail[0].x, boss.y - boss.trail[0].y);
      for (const unit of boss.units) {
        const target = Math.max(0, (unit.index + 1) * SERPENT_POINTS_PER * SERPENT_POINT_GAP - leadDist);
        const idx = target / SERPENT_POINT_GAP;
        const i0 = Math.min(Math.floor(idx), boss.trail.length - 1);
        const i1 = Math.min(i0 + 1, boss.trail.length - 1);
        const frac = i0 === i1 ? 0 : idx - i0;
        const p0 = boss.trail[i0];
        const p1 = boss.trail[i1];
        if (!p0) continue;
        unit.x = p0.x + (p1.x - p0.x) * frac;
        unit.y = p0.y + (p1.y - p0.y) * frac;
        unit.sub = p0.sub;
        // p0 sits closer to the head than p1 (lower trail index), so this points toward the
        // head — the segment's forward-facing direction, same as the old ahead-based calc.
        unit.angle = Math.atan2(p0.y - p1.y, p0.x - p1.x);
      }

      // The living tail is the boss's one part, so its offset has to follow it every frame.
      const tail = serpentTail(boss);
      const part = boss.parts[0];
      if (tail && part) {
        part.ox = tail.x - boss.x;
        part.oy = tail.y - boss.y;
        // The part is deliberately immortal, and its health is recomputed from the boss's
        // own bar rather than being allowed to drain to zero on its own.
        //
        // This matters more than it looks. hitsBoss() only refuses the body while some part
        // is still standing, so the instant this part died of its own accord the whole
        // serpent — head included — became a legal target and the "only the tail is
        // vulnerable" rule silently evaporated. Segment deaths are owned by onPhase and
        // nothing else; this part just reports how far through the current segment the
        // player is.
        const share = boss.maxHealth / SERPENT_SEGMENTS;
        const aliveCount = boss.units.filter((u) => u.alive).length;
        part.alive = true;
        part.maxHealth = share;
        part.health = Math.max(1, boss.health - (aliveCount - 1) * share);
        // Visibly wearing down, not just a health number ticking somewhere unseen: the
        // segment being fought shrinks as it is worn out, down to a minimum so it never
        // disappears (and stays a fair target) before it actually dies.
        const worn = part.health / part.maxHealth;
        part.radius = SERPENT_TAIL_BASE_RADIUS * (SERPENT_TAIL_MIN_SCALE + (1 - SERPENT_TAIL_MIN_SCALE) * worn);
      }

      // Body contact. The head is the worst of it; the rest is a moving wall.
      if (!serpentOutside(boss.x, boss.y) && boss.state !== "burrowed") {
        if (Math.hypot(player.x - boss.x, player.y - boss.y) < boss.radius + player.stats.size) {
          run.hurt?.(18 * boss.damageScale, boss.x, boss.y);
        }
      }
      for (const unit of boss.units) {
        if (!unit.alive || unit.sub) continue;
        const reach = SERPENT_SEGMENT_RADIUS + player.stats.size;
        if (Math.hypot(player.x - unit.x, player.y - unit.y) < reach) {
          run.hurt?.(10 * boss.damageScale, unit.x, unit.y);
        }
      }
    },
    update(boss, run, dt) {
      const player = run.player;
      const alive = boss.units.filter((u) => u.alive).length;
      const agility = 1 + (SERPENT_SEGMENTS - alive) * 0.26;
      if (boss.state === "burrowed") return;

      // Spit: a fan from the mouth, so hanging back at range is not free either.
      boss.t1 -= dt;
      if (boss.t1 <= 0 && boss.state === "") {
        boss.t1 = Math.max(1, 2.4 / agility);
        const angle = Math.atan2(player.y - boss.y, player.x - boss.x);
        for (const spread of [-0.26, 0, 0.26]) {
          shoot(boss, boss.x, boss.y, angle + spread, 170, 10);
        }
      }

      // Lunge: winds up, then strikes in a straight line. The wind-up is both the warning and
      // the player's opening to break for the tail while the head is committed elsewhere.
      boss.t2 -= dt;
      if (boss.t2 <= 0 && boss.state === "") {
        boss.t2 = Math.max(2.2, 4.2 / agility);
        boss.state = "winding";
        boss.stateTime = 0;
      }

      // Tail lash: without it, reaching the weak point would be free damage forever. This is
      // what gives the fight its actual rhythm — close in, ride out the lash, land hits.
      const tail = serpentTail(boss);
      boss.t4 -= dt;
      if (tail && !tail.sub && boss.t4 <= 0) {
        if (Math.hypot(player.x - tail.x, player.y - tail.y) < 120) {
          // Now scales with agility like the spit and the lunge already do — the lash used to
          // sit on a flat cooldown the whole fight, the one attack left that never sharpened
          // as the serpent lost segments and got faster everywhere else.
          boss.t4 = Math.max(1.4, 2.6 / agility);
          addHazard(boss, {
            shape: "circle",
            x: tail.x,
            y: tail.y,
            radius: 86,
            warn: MIN_TELEGRAPH + 0.15,
            life: 1,
            damage: 15,
            color: "#ff8098",
          });
        }
      }
    },
  },
};

