/**
 * Combat pipeline: the shot pattern, collisions and the damage resolution shared by every
 * source.
 *
 * All player damage flows through `landHit()`, which is the only place crits are rolled and
 * on-hit effects fire. That keeps abilities honest: whatever they modify, they modify once.
 */

import { emit, EVENTS } from "../core/events.js";
import { pointSegmentDistanceSq, TAU } from "../core/math.js";
import { COLORS, WEAPON_COLORS } from "../data/balance.js";
import { playerShots, enemyShots, fire, updateProjectiles } from "./projectiles.js";
import {
  enemies,
  damageEnemy,
  findNearestEnemy,
  applyStatuses,
  spreadStatuses,
  applyKnockback,
} from "./enemies.js";
import { damagePlayer, damageMultiplier } from "./player.js";
import { rerollEntireBuild } from "./abilities.js";
import { damageBoss, shieldBlocks, BOSSES } from "./bosses.js";
import { destroyPickupsInRadius, dropPickup } from "./pickups.js";
import { asteroids, hitAsteroid } from "./asteroids.js";
import { arena } from "./arena.js";
import { fieldAsteroids, hitFieldAsteroid } from "./asteroidfield.js";
import { bankOverload, tryBombardment } from "./arsenal.js";

/**
 * Fires one volley in the player's full pattern: the forward fan plus any rear, flank and
 * diagonal shots the build has bought.
 *
 * The forward fan **converges on the target** rather than spraying outward from it. Shots
 * leave from points spread across the body and all aim at the same place. A purely angular
 * fan looks the same but behaves very differently: with an even number of projectiles the
 * centre line is empty, so a small target at range slips between the shots and takes nothing
 * at all. That bug silently deleted the damage of every even multishot build.
 *
 * @param {import('./player.js').Player} player
 * @param {number} aimX @param {number} aimY unit vector toward the target
 * @param {number} damage
 * @param {boolean} crit
 * @param {number} [targetDistance] how far the aimed target is, for convergence
 * @param {boolean} [unlimitedRange] the boss carve-out: its shots must actually reach it even
 *   when it is standing farther off than the player's own weapon range stat allows, or the
 *   player visibly fires while every shot expires short of the target it was aimed at.
 */
/**
 * Recolours the shot itself when the build is inflicting a status on hit — a build running
 * poison reads as poison the instant it fires, not just once the tick starts showing on the
 * target. Never red or orange for any of these: those are already spoken for by damage,
 * danger and crit feedback everywhere else in the game, and a status colour that overlapped
 * would blur straight back into "just another shot".
 * @param {import('./abilities.js').Stats} s
 * @returns {string|null} null when nothing status-worthy is active — the weapon's own colour
 *   (or the base ally colour) takes over instead.
 */
function statusShotColor(s) {
  // Poison and acid share the same toxic-green family — acid a touch more yellow so the two
  // still read as distinct up close, poison the purer green.
  if (s.poison > 0) return "#5dff7a";
  if (s.acid > 0) return "#c8ff4d";
  if (s.chill > 0 || s.freezeChance > 0) return "#7ee8ff";
  // Burn would be red or orange by every intuition — that's exactly why it isn't here: a
  // warm gold instead, close enough to "fire" to still read as burning without colliding with
  // the game's own danger palette.
  if (s.burn > 0) return "#ffd166";
  return null;
}

function fireVolley(player, aimX, aimY, damage, crit, targetDistance = 0, unlimitedRange = false) {
  const s = player.stats;
  const baseAngle = Math.atan2(aimY, aimX);
  const life = unlimitedRange
    ? Math.max(s.range, targetDistance + 60) / s.projectileSpeed
    : s.range / s.projectileSpeed;
  const color = crit ? "#ffffff" : statusShotColor(s) ?? WEAPON_COLORS[s.weapon] ?? COLORS.ally;
  const radius = crit ? s.projectileSize * 1.5 : s.projectileSize;

  // Shots leave from a point out in front of the body, along their own firing direction —
  // matching the turret drawn there — rather than from the player's dead centre, which used
  // to make every bullet look like it appeared out of nowhere.
  const muzzle = s.size * 1.35;

  /**
   * @param {number} angle direction of travel
   * @param {number} [offset] lateral displacement of the muzzle, perpendicular to `angle`
   */
  const shoot = (angle, offset = 0) => {
    const px = player.x + Math.cos(angle) * muzzle + Math.cos(angle + Math.PI / 2) * offset;
    const py = player.y + Math.sin(angle) * muzzle + Math.sin(angle + Math.PI / 2) * offset;
    const shot = fire(
      playerShots,
      px,
      py,
      Math.cos(angle) * s.projectileSpeed,
      Math.sin(angle) * s.projectileSpeed,
      damage,
      life,
      color,
      radius,
    );
    shot.crit = crit;
    shot.pierce = s.pierce;
    shot.bounce = s.bounce;
    shot.homing = s.homing;
    shot.boomerang = Boolean(s.boomerang);
    shot.originX = px;
    shot.originY = py;
    // Mina Sismica: a real proximity fuse, not just a hitbox — these crawl along at a
    // fraction of ordinary speed and are meant to go off as soon as something wanders close,
    // the way an actual mine would, rather than needing a dead-on hit. Scales with whatever
    // the build's own explosionRadius has been stacked to, so a bigger blast also senses
    // further out.
    if (s.weapon === "mine") shot.proximityRadius = Math.max(40, s.explosionRadius * 0.75);
    // Estrella Fugaz: see GROW_RADIUS_PER_SEC/GROW_DAMAGE_PER_SEC in projectiles.js.
    if (s.weapon === "comet") shot.growing = true;
  };

  // Forward fan. Each shot starts off to one side and is angled back in so the whole volley
  // meets at the target. Spread controls how wide the muzzles sit, not how far apart the
  // shots end up.
  const count = s.projectiles;
  // Beyond this distance the convergence correction is negligible and clamping it keeps
  // the volley from crossing over itself at point-blank range.
  const convergeAt = Math.max(140, targetDistance);
  const halfWidth = s.spread * 55;

  for (let i = 0; i < count; i++) {
    const lateral = count === 1 ? 0 : (i / (count - 1) - 0.5) * 2 * halfWidth;
    // Angle the shot inward by exactly enough to meet the target line.
    const correction = Math.atan2(-lateral, convergeAt);
    shoot(baseAngle + correction, lateral);
  }

  for (let i = 0; i < s.backShots; i++) shoot(baseAngle + Math.PI);
  for (let i = 0; i < s.sideShots; i++) {
    shoot(baseAngle + Math.PI / 2);
    shoot(baseAngle - Math.PI / 2);
  }
  for (let i = 0; i < s.diagonalShots; i++) {
    for (let d = 0; d < 4; d++) shoot(baseAngle + Math.PI / 4 + (d * Math.PI) / 2);
  }
}

/** How wide Lanzallamas' own cone opens — a real reach advantage over the whip's own
 *  point-blank 360°, but nowhere near a real gun's range: this is a weapon about standing your
 *  ground in the middle of a crowd, not sniping from across the room. The reach itself comes
 *  from the player's own `s.range` (the weapon's apply() sets it short, its Mk. II extends it),
 *  not a fixed constant — the same field findTarget() already uses to decide whether this
 *  weapon has anything in front of it worth ticking at all. */
const FLAME_HALF_ANGLE = 0.5;

/**
 * Lanzallamas: everything within range and inside the cone facing `aimX/aimY` takes a tick of
 * damage, routed through the exact same landHit() every ordinary bullet uses — lifesteal,
 * chain, on-kill explosions and (via s.burn, which the weapon's own apply() always sets) the
 * burn it's actually named for all just work, for free.
 * @param {import('./run.js').Run} run @param {{x:number,y:number}} player
 * @param {number} aimX @param {number} aimY @param {number} damage @param {boolean} crit
 * @param {number} range
 */
function fireFlameCone(run, player, aimX, aimY, damage, crit, range) {
  const baseAngle = Math.atan2(aimY, aimX);
  for (let i = 0; i < enemies.count; ) {
    const enemy = enemies.items[i];
    const dx = enemy.x - player.x;
    const dy = enemy.y - player.y;
    const distSq = dx * dx + dy * dy;
    const reach = range + enemy.size;
    if (distSq > reach * reach) {
      i++;
      continue;
    }
    let diff = Math.atan2(dy, dx) - baseAngle;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    if (Math.abs(diff) > FLAME_HALF_ANGLE) {
      i++;
      continue;
    }
    if (landHit(run, i, damage, crit, player.x, player.y)) continue;
    i++;
  }
}

/**
 * Auto-fire at the nearest enemy in range. Firing is continuous, including while moving:
 * the player's job is positioning and dodging, not trigger discipline.
 * @param {import('./run.js').Run} run
 * @param {number} dt
 */
export function updateAutoFire(run, dt) {
  const player = run.player;
  const weapon = run.weapon;
  const s = player.stats;

  // The boss room's own countdown holds the player's guns as well as the boss's. Gating only
  // the boss meant the fight was already being shot at through its entire "3, 2, 1" intro,
  // which read as the announcement being decorative rather than the actual start of the fight.
  if ((run.room?.bossIntroTime ?? 0) > 0) return;

  // Pending echo volleys fire on their own schedule, independent of the main cadence.
  for (let i = weapon.echoes.length - 1; i >= 0; i--) {
    const echo = weapon.echoes[i];
    echo.delay -= dt;
    if (echo.delay > 0) continue;
    fireVolley(player, echo.aimX, echo.aimY, echo.damage, false, echo.distance, echo.unlimited);
    weapon.echoes.splice(i, 1);
  }

  weapon.cooldown -= dt;
  if (weapon.cooldown > 0) return;

  const target = findTarget(run, player.x, player.y, s.range);
  if (!target) return;

  const dx = target.x - player.x;
  const dy = target.y - player.y;
  const distance = Math.hypot(dx, dy) || 1;
  const aimX = dx / distance;
  const aimY = dy / distance;
  player.aimX = aimX;
  player.aimY = aimY;

  weapon.cooldown = 1 / (s.fireRate * (s.jesterShuffle ? run.jesterFactors.fireRate : 1));

  let crit = run.rng.next() < s.critChance;
  // Eclipse: every shot fired during the blackout is a guaranteed crit — the one upside of
  // not being able to see anything.
  if (s.eclipseBlackout && run.eclipseActive > 0) crit = true;

  const multiplier = damageMultiplier(player, target.entity, distance, enemies.count);
  let damage = s.damage * multiplier * (crit ? s.critMultiplier : 1);

  // The chaotic pool: each of these is a flag rather than a stat because the whole point is
  // real per-shot randomness, not a fixed number recalcStats could just fold in once.
  if (s.chaosDamage) damage *= 0.3 + run.rng.next() * 2.7;
  if (s.coinflipDamage) damage *= run.rng.next() < 0.5 ? 2 : 0;
  if (s.generousCurse) damage *= 1 + run.curseDebt * 0.02;
  if (s.angerGrowth) damage *= 1 + Math.min(2, run.kills * 0.004);
  if (s.jesterShuffle) damage *= run.jesterFactors.damage;
  // Multiverso's forbidden pick — 1 outside its 1-room window, so this is always safe to apply.
  damage *= run.forbiddenDamageMult;

  // Lanzallamas never spawns a projectile at all — it hit-tests a cone in front of the player
  // directly, every tick, the same cadence (s.fireRate) any other weapon fires at. Burst/echo
  // are skipped for it: both queue a real fireVolley() call of their own, which would put
  // stray bullets on a build that is otherwise never meant to fire any.
  if (s.weapon === "flamethrower") {
    fireFlameCone(run, player, aimX, aimY, damage, crit, s.range);
    emit(EVENTS.SHOOT, { run, aimX, aimY, damage });
    return;
  }

  fireVolley(player, aimX, aimY, damage, crit, distance, target.unlimited);

  // Burst: extra volleys queued as very short echoes at full damage.
  for (let i = 0; i < s.burst; i++) {
    weapon.echoes.push({ delay: 0.08 * (i + 1), aimX, aimY, damage, distance, unlimited: target.unlimited });
  }
  // Echo: a delayed repeat at reduced damage.
  for (let i = 0; i < s.echo; i++) {
    weapon.echoes.push({
      delay: 0.22 * (i + 1),
      aimX,
      aimY,
      damage: damage * 0.5,
      distance,
      unlimited: target.unlimited,
    });
  }

  emit(EVENTS.SHOOT, { run, aimX, aimY, damage });
}

/**
 * Picks what the player is shooting at: the nearest enemy, or the boss when one is present.
 *
 * The boss lives outside the enemy pool, so targeting has to consider it explicitly.
 * Forgetting that is what made boss rooms unclearable: the player simply never fired. Exported
 * for girlfriend.js to reuse rather than growing its own, second copy of the same boss-vs-part-
 * vs-nearest-enemy priority — her shots land in the same shared `playerShots` pool the player's
 * own fire uses, so aiming her at whatever this returns is the whole fix; the actual damage
 * resolution already treats every shot in that pool the same way regardless of who fired it.
 * @param {import('./run.js').Run} run
 * @param {number} x @param {number} y @param {number} range
 * @returns {{x:number, y:number, entity:{health:number, maxHealth:number}|null, unlimited:boolean}|null}
 */
export function findTarget(run, x, y, range) {
  const index = findNearestEnemy(x, y, range);
  /** @type {any} */
  let best = index >= 0 ? enemies.items[index] : null;
  let bestSq = best ? (best.x - x) ** 2 + (best.y - y) ** 2 : Infinity;

  const boss = run.room?.boss;
  if (boss && !boss.dead && !boss.deactivated) {
    // Living parts are the real targets while any remain, since the body cannot be hurt.
    const living = boss.parts.filter((part) => part.alive);
    if (living.length > 0) {
      /** @type {{x:number,y:number,entity:any,unlimited:boolean}|null} */
      let bestPart = null;
      for (const part of living) {
        const px = boss.x + part.ox;
        const py = boss.y + part.oy;
        const distSq = (px - x) ** 2 + (py - y) ** 2;
        if (distSq < bestSq) {
          bestSq = distSq;
          bestPart = { x: px, y: py, entity: part, unlimited: true };
        }
      }
      if (bestPart) return bestPart;
    } else {
      const distSq = (boss.x - x) ** 2 + (boss.y - y) ** 2;
      // A boss is always worth shooting, even beyond nominal range: it is the whole room.
      if (distSq < bestSq) return { x: boss.x, y: boss.y, entity: boss, unlimited: true };
    }
  }

  return best ? { x: best.x, y: best.y, entity: best, unlimited: false } : null;
}

/**
 * Advances projectiles and resolves every collision for the step.
 * @param {import('./run.js').Run} run
 * @param {number} dt
 * @returns {number} enemies killed this step
 */
export function updateCombat(run, dt) {
  updateProjectiles(playerShots, dt, run.player.stats, enemies);
  updateProjectiles(enemyShots, dt);

  const kills = resolvePlayerShots(run);
  resolveEnemyShots(run);
  resolveContact(run, dt);
  updateConstellation(run, dt);
  return kills;
}

/** How close an enemy has to sit to a constellation line to take its damage. */
/** Bumping into a drifting asteroid is a minor hazard, not a real threat — well under a mine. */
const ASTEROID_CONTACT_DAMAGE = 8;

const CONSTELLATION_RADIUS = 10;
/** Capped so a heavy multishot build doesn't turn this into an O(shots x enemies) blowout. */
const CONSTELLATION_MAX_LINKS = 6;

/**
 * Constelacion: every pair of consecutive live player shots is joined by a continuous damage
 * line, checked the same way a boss's beam weapon checks its own — point-to-segment distance,
 * not shot-to-shot collision. Shots are pooled in firing order, so "consecutive in the pool"
 * reads as "the last few fired", which is close enough to the intended dot-to-dot constellation
 * without tracking any extra state on each shot.
 * @param {import('./run.js').Run} run @param {number} dt
 */
function updateConstellation(run, dt) {
  const s = run.player.stats;
  if (!s.constellation || playerShots.count < 2) return;

  const damagePerSecond = s.damage * 0.6;
  const links = Math.min(playerShots.count - 1, CONSTELLATION_MAX_LINKS);
  for (let i = 0; i < links; i++) {
    const a = playerShots.items[i];
    const b = playerShots.items[i + 1];
    for (let e = 0; e < enemies.count; ) {
      const enemy = enemies.items[e];
      const reach = CONSTELLATION_RADIUS + enemy.size;
      if (pointSegmentDistanceSq(enemy.x, enemy.y, a.x, a.y, b.x, b.y) <= reach * reach) {
        if (damageEnemy(e, damagePerSecond * dt, false, a.x, a.y)) continue;
      }
      e++;
    }
  }
}

/**
 * Resolves one hit from any player source, including its on-hit package.
 * @param {import('./run.js').Run} run
 * @param {number} enemyIndex
 * @param {number} damage
 * @param {boolean} crit
 * @param {number} fromX @param {number} fromY
 * @returns {boolean} whether the enemy died
 */
export function landHit(run, enemyIndex, damage, crit, fromX, fromY) {
  const s = run.player.stats;
  const enemy = enemies.items[enemyIndex];
  const x = enemy.x;
  const y = enemy.y;

  applyStatuses(enemy, s, run.rng.next);

  // Execution thresholds are checked before the hit, so a marked enemy dies to the mark
  // rather than needing the damage to finish the job.
  if (s.executeThreshold > 0 && enemy.health / Math.max(1, enemy.maxHealth) <= s.executeThreshold) {
    damage = enemy.health + enemy.shield + 1;
  }

  // Whether this hit is about to empty the room entirely — the true last enemy of every wave,
  // not just the last one standing of the current wave. A room mid-waves can dip to a single
  // enemy between spawns; that used to trigger the finisher early, so it fired once per wave
  // instead of once per room. Requiring the last wave to have started and nothing left queued
  // behind a door is what pins it down to the actual final kill.
  const room = run.room;
  // The tutorial's own hand-built room has no real wave count (waveCount stays 0 the whole
  // time), so this would otherwise read true on every single one of its one-at-a-time kills
  // instead of just a real room's actual last one — a full destructive shockwave every kill,
  // capable of sweeping up the very next enemy the tutorial spawns before it's even landed.
  //
  // The floor's own guaranteed snake is left out of this headcount, the same way updateRoom()'s
  // own `remaining` in room.js already leaves it out when it decides the room is cleared — it
  // arrives on its own independent clock and is meant to be a lingering hazard the player can
  // leave alive. Counting it here too used to mean a room with the snake still wandering never
  // read as "down to the last enemy" at all: the real last kill landed with the snake still
  // alive, enemies.count was 2 instead of 1, finisher stayed false, and the room cleared (door
  // open, no gong) with none of the finisher's own payoff — silent and unannounced.
  let liveCount = 0;
  for (let i = 0; i < enemies.count; i++) {
    if (enemies.items[i].behavior !== "snake") liveCount++;
  }
  const finisher = Boolean(
    !run.tutorial &&
      room &&
      (room.type === "combat" || room.type === "elite") &&
      room.state === "fighting" &&
      room.waveIndex >= room.waveCount &&
      room.pending.length === 0 &&
      liveCount === 1,
  );
  const died = damageEnemy(enemyIndex, damage, crit, fromX, fromY, finisher);

  // Run telemetry, shown on the death screen and used by the QA simulator to tell
  // "never hit it" apart from "could not kill it".
  run.damageDealt += damage;
  run.shotsLanded++;
  if (damage > run.biggestHit) run.biggestHit = damage;

  if (s.lifesteal > 0) {
    const healed = damage * s.lifesteal;
    run.player.health = Math.min(s.maxHealth, run.player.health + healed);
  }

  if (s.chainCount > 0) chainFrom(run, x, y, damage * s.chainDamage, enemy);

  // Overload banks a slice of every hit and pays it back as one detonation at the cap.
  bankOverload(run, damage, x, y);

  if (died) {
    if (s.explosionRadius > 0) explode(run, x, y, s.explosionRadius, s.explosionDamage);
    if (s.contagion > 0) spreadStatuses(enemy, 70);
    chargeStar(run);
    if (finisher && room) startClearWave(room, x, y, true, FINISHER_CLEAR_WAVE_CROSS_TIME);
  }

  return died;
}

/** How fast an ordinary shockwave (an ally cruiser going down) crosses the arena — tuned to
 *  actually be watched, not just registered. A flat time-to-cross rather than a flat speed, so
 *  a wide phone screen and a narrow one both take the same beat to sweep, however far that
 *  physically is. */
export const CLEAR_WAVE_CROSS_TIME = 1.6;
/** The room's actual last kill gets a much slower sweep than any other clear-wave — this is
 *  the room's own punctuation mark, meant to be savoured on its own with nothing left to dodge,
 *  not a beat that has to keep pace with a fight still going on around it. */
export const FINISHER_CLEAR_WAVE_CROSS_TIME = 2.5;
/** The player's own final blast — twice as slow as an ordinary cruiser-style wave, since this
 *  is the very last thing the run has left to show and has nothing left competing for the
 *  screen's attention either. */
export const DEATH_CLEAR_WAVE_CROSS_TIME = CLEAR_WAVE_CROSS_TIME * 2;
/** A boss going down gets the grandest wave of all — a real "the room is being levelled"
 *  beat, not just a punctuation mark. Slower than even the player's own death wave, since the
 *  boss's four-explosion sendoff has already been building the moment for longer by the time
 *  this one starts. */
export const BOSS_CLEAR_WAVE_CROSS_TIME = CLEAR_WAVE_CROSS_TIME * 2.5;

/**
 * Starts the slow shockwave a real payoff moment sets off — see updateClearWave() in run.js
 * for what it does as it grows (deforms the grid, and — only when `destructive` — vaporises
 * any mine or loose asteroid still in the room) and drawClearWave() in scene.js for how it's
 * drawn. The room's actual last kill uses this destructively (see the `finisher` branch
 * above); an ally cruiser going down (see updateOneCruiser() in cruiser.js) reuses the exact
 * same wave purely for the spectacle — it has nothing left to prove by clearing hazards too.
 * @param {import('./room.js').Room} room @param {number} x @param {number} y
 * @param {boolean} [destructive]
 * @param {number} [crossTime] seconds to fully cross the arena — CLEAR_WAVE_CROSS_TIME unless
 *   the caller passes its own (the finisher wave uses FINISHER_CLEAR_WAVE_CROSS_TIME instead).
 * @param {string} [color] the ring's own colour. Left unset by default — the room's actual
 *   last kill and an ally cruiser going down both fall through to the room's own backdrop
 *   planet colour instead (see drawClearWave()'s own `fallbackColor` in scene.js), so the wave
 *   reads as belonging to the room it's sweeping rather than carrying a fixed colour of its
 *   own. The player's own death blast is the one caller that passes something explicit
 *   (COLORS.player, its equipped hull colour), which always wins over that fallback.
 */
export function startClearWave(room, x, y, destructive = true, crossTime = CLEAR_WAVE_CROSS_TIME, color = undefined) {
  // The full diagonal, not a fraction of it — the wave's own centre can land anywhere in the
  // arena (wherever the triggering kill/death/cruiser happened to be), and the diagonal is the
  // longest any two points inside a rectangle can be apart. Anything shorter than that risked
  // never actually reaching a far corner at all when the kill landed off-centre, which is what
  // was leaving the wave visibly not sweeping the whole room instead of merely reading as fast.
  const maxRadius = Math.hypot(arena.width, arena.height);
  room.clearWave = {
    x, y, radius: 0, maxRadius, speed: maxRadius / crossTime,
    destructive,
    color,
    // The radius the last grid-deforming pulse fired at — see updateClearWave() in run.js.
    pulsedAt: 0,
  };
}

/**
 * Feeds a kill into the star-power meter and lights it up once it is full.
 *
 * Charged by kills rather than by a timer on purpose: it should be the reward for clearing a
 * pack, arriving exactly when the room is at its busiest, instead of ticking over while the
 * player walks down an empty corridor.
 * @param {import('./run.js').Run} run
 */
function chargeStar(run) {
  const player = run.player;
  const s = player.stats;
  if (s.starKills <= 0 || s.starTime <= 0) return;
  // Already blazing: kills made during a window do not bank toward the next one, or a strong
  // build would chain them end to end and simply never be vulnerable again.
  if (player.starActive > 0) return;

  player.starCharge++;
  if (player.starCharge < s.starKills) return;

  player.starCharge = 0;
  player.starActive = s.starTime;
  emit(EVENTS.STAR_START, { x: player.x, y: player.y, duration: s.starTime });
}

/** Electric chain: jumps to the nearest untouched enemies. */
function chainFrom(run, x, y, damage, source) {
  const s = run.player.stats;
  const hit = new Set([source]);
  let cx = x;
  let cy = y;

  for (let jump = 0; jump < s.chainCount; jump++) {
    let bestIndex = -1;
    let bestSq = 150 * 150;
    for (let i = 0; i < enemies.count; i++) {
      const e = enemies.items[i];
      if (hit.has(e)) continue;
      const dx = e.x - cx;
      const dy = e.y - cy;
      const distSq = dx * dx + dy * dy;
      if (distSq < bestSq) {
        bestSq = distSq;
        bestIndex = i;
      }
    }
    if (bestIndex < 0) return;

    const target = enemies.items[bestIndex];
    hit.add(target);
    cx = target.x;
    cy = target.y;
    run.effects?.chain?.(x, y, cx, cy);
    damageEnemy(bestIndex, damage, false, x, y);
  }
}

/**
 * Area damage centred on a point. Used by detonation, singularity and the enemy missile.
 *
 * `destroysLoot` is off by default and only the enemy missile turns it on. The player's own
 * explosive builds run through this same function on *every kill*, so destroying loot
 * unconditionally meant an explosive weapon deleted the gold it had just earned — with the
 * Seismic Mine's 80-unit radius that is essentially the entire payout of the room.
 * @param {import('./run.js').Run} run
 * @param {number} x @param {number} y @param {number} radius @param {number} damage
 * @param {boolean} [destroysLoot]
 */
export function explode(run, x, y, radius, damage, destroysLoot = false) {
  run.effects?.blast?.(x, y, radius);
  if (destroysLoot) destroyPickupsInRadius(x, y, radius);
  const radiusSq = radius * radius;
  // A strong blast throws bodies clear of it, falling off toward the edge of its own radius
  // rather than landing with the same shove right up against the rim as at the centre.
  const knockStrength = Math.min(EXPLOSION_KNOCK_CAP, radius * 3.2);
  // Counted so a single blast that happens to catch a whole crowd at once can pay out its own
  // reward below — see MULTI_KILL_THRESHOLD.
  let killedHere = 0;
  for (let i = 0; i < enemies.count; ) {
    const e = enemies.items[i];
    const dx = e.x - x;
    const dy = e.y - y;
    const distSq = dx * dx + dy * dy;
    if (distSq <= radiusSq) {
      const dist = Math.sqrt(distSq) || 1;
      applyKnockback(i, dx / dist, dy / dist, knockStrength * (1 - dist / (radius || 1)));
      // Caught in the blast, not just shoved by it: stunned long enough to just drift on the
      // knockback above rather than fighting it with its own steering the very same frame.
      e.frozenTime = Math.max(e.frozenTime, EXPLOSION_STUN_DURATION);
      if (damageEnemy(i, damage, false, x, y)) {
        killedHere++;
        continue;
      }
    }
    i++;
  }
  if (killedHere >= MULTI_KILL_THRESHOLD) {
    dropPickup("heal", x, y, MULTI_KILL_HEAL, run.rng.next);
    emit(EVENTS.MULTI_KILL, { x, y, count: killedHere });
  }

  // Asteroids catch it too — a rocket, a mine or anything else routed through here breaks one
  // the same way a direct shot would, loot included, rather than only ever enemies.
  for (let i = 0; i < asteroids.count; ) {
    const a = asteroids.items[i];
    const dx = a.x - x;
    const dy = a.y - y;
    if (dx * dx + dy * dy <= radiusSq) {
      hitAsteroid(i, run.rng);
      continue;
    }
    i++;
  }
  // The asteroid field's own rocks are deliberately left out of this: the player cannot break
  // them with anything they fire, splash damage included — see resolvePlayerShots()'s own note
  // on why the direct-hit path skips them the same way.

  // A minefield room's own static mines chain off a nearby blast too — a rocket, another
  // mine, anything routed through here sets off whatever it lands close enough to, the same
  // way it would if the player had walked into it.
  const mines = run.room?.mines;
  if (mines) {
    for (let i = mines.length - 1; i >= 0; i--) {
      const mine = mines[i];
      const dx = mine.x - x;
      const dy = mine.y - y;
      if (dx * dx + dy * dy > radiusSq) continue;
      mines.splice(i, 1);
      const trigger = mine.radius + MINE_CHAIN_TRIGGER_MARGIN;
      const pdxm = run.player.x - mine.x;
      const pdym = run.player.y - mine.y;
      if (pdxm * pdxm + pdym * pdym <= trigger * trigger) hurtPlayer(run, MINE_CHAIN_DAMAGE, mine.x, mine.y);
      emit(EVENTS.MINE_DETONATE, { x: mine.x, y: mine.y });
    }
  }

  // The player isn't spared either — close enough to a strong blast and it shoves them too.
  const player = run.player;
  const pdx = player.x - x;
  const pdy = player.y - y;
  const pDistSq = pdx * pdx + pdy * pdy;
  if (pDistSq <= radiusSq) {
    const pDist = Math.sqrt(pDistSq) || 1;
    const push = knockStrength * (1 - pDist / (radius || 1)) * 0.5;
    player.knockX = (player.knockX ?? 0) + (pdx / pDist) * push;
    player.knockY = (player.knockY ?? 0) + (pdy / pDist) * push;
  }
}

/**
 * Canon Magnetico: drags everything within range toward the point a shot just struck. See
 * fireVolley()'s hit-resolution loop for the only call site. `strength`/`radius` come straight
 * from the player's own pullStrength/pullRadius stats — 0 unless the weapon (or its Mk. II) is
 * actually equipped, in which case this is a no-op.
 * @param {number} x @param {number} y @param {number} strength @param {number} radius
 */
function pullNearbyEnemies(x, y, strength, radius) {
  if (radius <= 0) return;
  const radiusSq = radius * radius;
  for (let i = 0; i < enemies.count; i++) {
    const e = enemies.items[i];
    const dx = x - e.x;
    const dy = y - e.y;
    const distSq = dx * dx + dy * dy;
    if (distSq > radiusSq || distSq < 1) continue;
    const dist = Math.sqrt(distSq);
    // Falls off toward the edge of its own radius, same shape explode()'s own knockback uses —
    // an enemy right on top of the impact is already close enough, it's the ones at the rim
    // that need the strongest tug to actually close the gap.
    applyKnockback(i, dx / dist, dy / dist, strength * (1 - dist / radius));
  }
}

const VORTEX_PULL_STRENGTH = 320;
const VORTEX_DPS_FRACTION = 0.55;
/** Never more than this many wells active at once — a fast-firing build would otherwise carpet
 *  the room with them; the oldest one collapses to make room for a new one instead. */
const VORTEX_MAX_ACTIVE = 3;

/**
 * Opens a new gravity well at the point of impact — Vortice Anclado's own on-hit package, the
 * one weapon in the game that leaves a lingering hazard behind rather than resolving in the
 * instant it lands. `radius`/`duration` come from the player's own vortexRadius/vortexDuration
 * stats, so the Mk. II's own "bigger and longer-lasting" is a real, direct effect rather than a
 * cosmetic-only claim.
 * @param {import('./run.js').Run} run @param {number} x @param {number} y @param {number} damage
 * @param {number} radius @param {number} duration
 */
export function spawnVortex(run, x, y, damage, radius, duration) {
  if (radius <= 0) return;
  if (run.vortices.length >= VORTEX_MAX_ACTIVE) run.vortices.shift();
  run.vortices.push({ x, y, timeLeft: duration, radius, dps: damage * VORTEX_DPS_FRACTION });
  emit(EVENTS.VORTEX_OPEN, { x, y, radius });
}

/**
 * Advances every open vortex: pulls anything caught inside toward its centre and ticks damage
 * on it the whole time it stays there. Called once per frame from updateRun() regardless of
 * whether the run's build actually has Vortice Anclado, same as every other always-present
 * hazard list — the array is simply empty otherwise.
 * @param {import('./run.js').Run} run @param {number} dt
 */
export function updateVortices(run, dt) {
  const list = run.vortices;
  for (let i = list.length - 1; i >= 0; i--) {
    const v = list[i];
    v.timeLeft -= dt;
    if (v.timeLeft <= 0) {
      list.splice(i, 1);
      continue;
    }
    const radiusSq = v.radius * v.radius;
    for (let e = 0; e < enemies.count; ) {
      const enemy = enemies.items[e];
      const dx = v.x - enemy.x;
      const dy = v.y - enemy.y;
      const distSq = dx * dx + dy * dy;
      if (distSq > radiusSq || distSq < 1) {
        e++;
        continue;
      }
      const dist = Math.sqrt(distSq);
      applyKnockback(e, dx / dist, dy / dist, VORTEX_PULL_STRENGTH * dt);
      if (damageEnemy(e, v.dps * dt, false, v.x, v.y)) continue;
      e++;
    }
  }
}

/** Empties every open vortex — called wherever a room jump already clears missiles/effects
 *  behind, so a well from the room just left never lingers into the one arrived at. */
export function resetVortices(run) {
  run.vortices.length = 0;
}

/** Mirrors run.js's own MINE_DAMAGE/MINE_TRIGGER_MARGIN — kept as a local constant rather than
 *  imported to avoid a circular import (run.js already imports explode() from this file). */
const MINE_CHAIN_DAMAGE = 18;
const MINE_CHAIN_TRIGGER_MARGIN = 14;

/** Never enough to fling something off the arena outright — this reads as a shove, not a
 *  launch. Raised from 260: at that strength bodies barely travelled before friction caught
 *  up with them, which undersold how strong an explosion is meant to feel. */
const EXPLOSION_KNOCK_CAP = 420;
/** How long a body caught in an explosion is stunned — long enough to visibly drift on the
 *  knockback alone before its own behaviour takes back over. Extended alongside the stronger
 *  knockback above, so the whole tumble actually finishes before control comes back. */
const EXPLOSION_STUN_DURATION = 0.7;
/** How many kills one single blast has to land at once to count as a multi-kill. */
const MULTI_KILL_THRESHOLD = 10;
/** The heal a multi-kill blast leaves behind — well above an ordinary notable-kill drop (see
 *  NOTABLE_KILL_HEAL in run.js), since landing ten kills in one blast is rarer than any single
 *  enemy this game has. */
const MULTI_KILL_HEAL = 20;
/** A regular shot's own knockback is much lighter than an explosion's — a deflection, not a
 *  throw. */
const SHOT_KNOCK_CAP = 55;

/** Player bullets against enemies. @returns {number} kills */
function resolvePlayerShots(run) {
  let kills = 0;
  const shots = playerShots.items;

  const boss = run.room?.boss;

  for (let s = 0; s < playerShots.count; ) {
    const shot = shots[s];
    let consumed = false;

    // A shield plate in the way deflects the shot rather than swallowing it, and is tested
    // before the body itself: a barrier's whole job is to stop things short of the boss, so
    // it has to catch bullets that were never going to reach the body at all.
    if (boss && !boss.dead && !boss.deactivated && shieldBlocks(boss, shot.x, shot.y)) {
      // Reflected about the plate's own surface normal, then pushed clear so it cannot
      // immediately re-collide and jitter in place. The bar-style shield is a horizontal
      // barrier, so its normal is straight up; the ring's is the line out from the centre.
      let ux;
      let uy;
      if (BOSSES[boss.id]?.shieldStyle === "bar") {
        ux = 0;
        uy = shot.y > boss.y ? 1 : -1;
        shot.y += uy * 8;
      } else {
        const nx = shot.x - boss.x;
        const ny = shot.y - boss.y;
        const len = Math.hypot(nx, ny) || 1;
        ux = nx / len;
        uy = ny / len;
        shot.x = boss.x + ux * (len + 8);
        shot.y = boss.y + uy * (len + 8);
      }
      // v' = v - 2(v·n)n
      const dot = shot.vx * ux + shot.vy * uy;
      shot.vx -= 2 * dot * ux;
      shot.vy -= 2 * dot * uy;
      // A ricochet is not the shot's own bounce budget, and it must not live forever
      // pinballing around the room either.
      shot.life = Math.min(shot.life, 0.7);
      emit(EVENTS.SHIELD_BLOCK, { x: shot.x, y: shot.y, bossX: boss.x, bossY: boss.y });
      // Survives the bounce, so step past it rather than releasing it — and skip every other
      // collision test this frame, or it would register against whatever it was deflected
      // into while still sitting on the plate.
      s++;
      continue;
    }

    // The boss is checked first: it is the largest target and the one the player is aiming
    // at, so letting a minion soak the shot in front of it would feel wrong.
    if (boss && !boss.dead && !boss.deactivated && hitsBoss(boss, shot)) {
      // A boss may reduce incoming damage by direction, which is how the Clockmaker's
      // rotating plates work. The default is to take it in full.
      const factor = BOSSES[boss.id].hitFactor?.(boss, shot.x, shot.y) ?? 1;
      // Damage can no longer kill a boss at all — it only drives phases, and the strike wing
      // called in by the orbs is what finishes it (see allies.js, which is also where the
      // reward drop now lives). So there is deliberately no death branch here.
      damageBoss(boss, shot.damage * factor, shot.x, shot.y, run.rng);
      if (factor < 1) run.effects?.spark?.(shot.x, shot.y);

      if (run.player.stats.lifesteal > 0) {
        run.player.health = Math.min(
          run.player.stats.maxHealth,
          run.player.health + shot.damage * factor * run.player.stats.lifesteal,
        );
      }
      if (shot.pierce > 0) shot.pierce--;
      else {
        playerShots.release(s);
        continue;
      }
    }

    if (!consumed) {
      for (let a = 0; a < asteroids.count; a++) {
        const asteroid = asteroids.items[a];
        const reach = asteroid.radius + shot.radius;
        const distSq = pointSegmentDistanceSq(
          asteroid.x,
          asteroid.y,
          shot.prevX,
          shot.prevY,
          shot.x,
          shot.y,
        );
        if (distSq > reach * reach) continue;

        hitAsteroid(a, run.rng);
        if (shot.pierce > 0) shot.pierce--;
        else consumed = true;
        break;
      }
    }

    // The asteroid field's own rocks pass a shot straight through — unlike the ordinary rare
    // asteroid pool just above, these are a hazard to dodge, not a target: the room's own
    // clear condition is its wave pool (see room.js), and nothing the player fires ever counts
    // toward it.

    for (let e = 0; e < enemies.count && !consumed; e++) {
      const enemy = enemies.items[e];
      // A proximity-fused shot (Mina Sismica) senses far past its own visual hitbox — see
      // fireVolley()'s own note on where proximityRadius comes from.
      const reach = enemy.size + Math.max(shot.radius, shot.proximityRadius || 0);
      // Swept against the whole step, not just where the shot ended up.
      const distSq = pointSegmentDistanceSq(
        enemy.x,
        enemy.y,
        shot.prevX,
        shot.prevY,
        shot.x,
        shot.y,
      );
      if (distSq > reach * reach) continue;

      // A piercing shot must not hit the same enemy twice as it passes through.
      if (shot.hitList.includes(enemy)) continue;

      // A shielder's aura is a physical barrier now, the same language as a boss's shield
      // plates: it deflects the shot rather than quietly soaking it, so the player can see
      // exactly what is stopping their fire and where to aim instead. Left off the hit list
      // deliberately — once the shield itself is worn down, the very next shot lands for
      // real on the same enemy rather than needing a fresh shot to arrive.
      if (enemy.shield > 0) {
        const nx = shot.x - enemy.x;
        const ny = shot.y - enemy.y;
        const len = Math.hypot(nx, ny) || 1;
        const ux = nx / len;
        const uy = ny / len;
        shot.x = enemy.x + ux * (reach + 4);
        shot.y = enemy.y + uy * (reach + 4);
        const dot = shot.vx * ux + shot.vy * uy;
        shot.vx -= 2 * dot * ux;
        shot.vy -= 2 * dot * uy;
        shot.life = Math.min(shot.life, 0.7);
        enemy.shield = Math.max(0, enemy.shield - shot.damage);
        emit(EVENTS.SHIELD_BLOCK, { x: shot.x, y: shot.y, bossX: enemy.x, bossY: enemy.y });
        break;
      }

      shot.hitList.push(enemy);

      // A light shove along the shot's own travel direction — a glancing shot from the side
      // visibly nudges its target off-line. Capped low: this is a deflection, not the real
      // knockback a strong explosion gives.
      const shotSpeed = Math.hypot(shot.vx, shot.vy) || 1;
      applyKnockback(e, shot.vx / shotSpeed, shot.vy / shotSpeed, Math.min(SHOT_KNOCK_CAP, shot.damage * 1.5));

      if (landHit(run, e, shot.damage, shot.crit, shot.x, shot.y)) kills++;
      // A per-shot blast radius, rather than the player's own `explosionRadius` stat — used
      // by the bomber-role companion, whose shots detonate whether or not the build itself
      // ever picked the Detonacion ability.
      if (shot.blastRadius > 0) explode(run, shot.x, shot.y, shot.blastRadius, shot.damage);
      // Canon Magnetico: everything else nearby gets yanked toward the point of impact — the
      // same applyKnockback() every other push in the game uses, just aimed inward instead of
      // outward. Runs even on the hit that just died, harmlessly, since it's already gone from
      // the pool by the time a later frame would apply the pull.
      const ps = run.player.stats;
      if (ps.weapon === "magnet") pullNearbyEnemies(shot.x, shot.y, ps.pullStrength, ps.pullRadius);
      // Vortice Anclado: the hit itself is ordinary, but it also opens a well right where it
      // landed — see spawnVortex()'s own doc.
      if (ps.weapon === "vortex") spawnVortex(run, shot.x, shot.y, shot.damage, ps.vortexRadius, ps.vortexDuration);

      if (shot.pierce > 0) {
        shot.pierce--;
        break;
      }
      consumed = true;
      break;
    }

    if (consumed) playerShots.release(s);
    else s++;
  }
  return kills;
}

/**
 * Whether a shot is touching a boss, counting its destructible parts as part of its body.
 * @param {import('./bosses.js').Boss} boss
 * @param {any} shot
 */
function hitsBoss(boss, shot) {
  for (const part of boss.parts) {
    if (!part.alive) continue;
    const reach = part.radius + shot.radius;
    const distSq = pointSegmentDistanceSq(
      boss.x + part.ox,
      boss.y + part.oy,
      shot.prevX,
      shot.prevY,
      shot.x,
      shot.y,
    );
    if (distSq <= reach * reach) return true;
  }
  // With parts still standing the body itself cannot be hit, which is what forces the
  // player to engage with the mechanic rather than ignore it.
  if (boss.parts.some((part) => part.alive)) return false;

  const reach = boss.radius + shot.radius;
  const distSq = pointSegmentDistanceSq(
    boss.x,
    boss.y,
    shot.prevX,
    shot.prevY,
    shot.x,
    shot.y,
  );
  return distSq <= reach * reach;
}

/** Enemy bullets against the player. */
function resolveEnemyShots(run) {
  const player = run.player;
  const stats = player.stats;
  const shots = enemyShots.items;
  for (let s = 0; s < enemyShots.count; ) {
    const shot = shots[s];

    // Asteroids block enemy fire without taking any damage from it — real cover, not just
    // scenery. Only the player's own shots (resolvePlayerShots, above) actually break one.
    let blocked = false;
    for (let a = 0; a < asteroids.count && !blocked; a++) {
      const asteroid = asteroids.items[a];
      const reach = asteroid.radius + shot.radius;
      const distSq = pointSegmentDistanceSq(asteroid.x, asteroid.y, shot.prevX, shot.prevY, shot.x, shot.y);
      if (distSq <= reach * reach) blocked = true;
    }
    for (let a = 0; a < fieldAsteroids.count && !blocked; a++) {
      const asteroid = fieldAsteroids.items[a];
      const reach = asteroid.radius + shot.radius;
      const distSq = pointSegmentDistanceSq(asteroid.x, asteroid.y, shot.prevX, shot.prevY, shot.x, shot.y);
      if (distSq <= reach * reach) blocked = true;
    }
    if (blocked) {
      enemyShots.release(s);
      continue;
    }

    const reach = player.stats.size + shot.radius;
    // Enemy bullets are swept too: a fast boss projectile must never pass through the
    // player without being noticed.
    const distSq = pointSegmentDistanceSq(
      player.x,
      player.y,
      shot.prevX,
      shot.prevY,
      shot.x,
      shot.y,
    );

    if (distSq <= reach * reach) {
      // The deflector gets first refusal on every incoming round: while the field is up (or
      // on a lucky passive roll) the bullet is turned around and becomes the player's, rather
      // than being deleted. Sending it back as a *player* shot is the whole point — a
      // reflected wall of boss fire should be able to kill the thing that fired it.
      if (player.reflectFor > 0 || (stats.reflectChance > 0 && run.rng.next() < stats.reflectChance)) {
        const speed = Math.hypot(shot.vx, shot.vy) || 1;
        const away = Math.atan2(player.y - shot.y, player.x - shot.x) + Math.PI;
        const bounced = fire(
          playerShots,
          player.x + Math.cos(away) * (stats.size + 6),
          player.y + Math.sin(away) * (stats.size + 6),
          Math.cos(away) * speed,
          Math.sin(away) * speed,
          shot.damage * stats.reflectDamage,
          1.4,
          "#9dffe8",
          shot.radius,
        );
        bounced.originX = player.x;
        bounced.originY = player.y;
        emit(EVENTS.REFLECT_HIT, { x: shot.x, y: shot.y });
        enemyShots.release(s);
        continue;
      }
      hurtPlayer(run, shot.damage, shot.x, shot.y);
      enemyShots.release(s);
    } else {
      s++;
    }
  }
}

/** Bodily contact between enemies and the player. @param {number} dt */
function resolveContact(run, dt) {
  const player = run.player;

  // Star power inverts contact entirely: instead of the player taking a hit for touching
  // something, whatever they touch burns. Checked before the invulnerability early-return
  // below, since star power *is* invulnerability and would otherwise skip its own offence.
  if (player.starActive > 0 && player.stats.starDamage > 0) {
    const reachBonus = player.stats.size + 10;
    for (let i = 0; i < enemies.count; ) {
      const enemy = enemies.items[i];
      const reach = enemy.size + reachBonus;
      if ((enemy.x - player.x) ** 2 + (enemy.y - player.y) ** 2 <= reach * reach) {
        // Scaled by the step so it reads as burning through a crowd rather than one huge
        // hit landing on whoever happened to be touching on one particular frame.
        if (damageEnemy(i, player.stats.starDamage * dt, false, player.x, player.y)) continue;
      }
      i++;
    }
  }

  if (player.invulnerableFor > 0) return;
  for (let i = 0; i < enemies.count; i++) {
    const enemy = enemies.items[i];
    if (enemy.contactDamage <= 0) continue;
    const reach = enemy.size + player.stats.size;
    const dx = enemy.x - player.x;
    const dy = enemy.y - player.y;
    if (dx * dx + dy * dy > reach * reach) continue;

    hurtPlayer(run, enemy.contactDamage, enemy.x, enemy.y);
    // Thorns answer the enemy that actually touched the player.
    if (player.stats.thorns > 0) {
      damageEnemy(i, player.stats.thorns, false, player.x, player.y);
    }
    // One contact hit per step; invulnerability frames handle the rest.
    return;
  }

  // Ramming a drifting asteroid: a minor incidental hazard, not a real threat — small damage,
  // and it splits same as a shot would, but with no loot. Loot stays exclusive to being shot.
  for (let i = 0; i < asteroids.count; i++) {
    const a = asteroids.items[i];
    const reach = a.radius + player.stats.size;
    const dx = a.x - player.x;
    const dy = a.y - player.y;
    if (dx * dx + dy * dy > reach * reach) continue;

    hurtPlayer(run, ASTEROID_CONTACT_DAMAGE, a.x, a.y);
    hitAsteroid(i, run.rng, false);
    return;
  }

  // Same treatment for the asteroid field's own rocks — they never dropped loot to begin
  // with, so there's no separate "no loot" flag needed here.
  for (let i = 0; i < fieldAsteroids.count; i++) {
    const a = fieldAsteroids.items[i];
    const reach = a.radius + player.stats.size;
    const dx = a.x - player.x;
    const dy = a.y - player.y;
    if (dx * dx + dy * dy > reach * reach) continue;

    hurtPlayer(run, ASTEROID_CONTACT_DAMAGE, a.x, a.y);
    hitFieldAsteroid(i, run.rng);
    return;
  }
}

/**
 * Routes incoming damage through the player's defences and fires the reactive abilities.
 * @param {import('./run.js').Run} run
 * @param {number} amount
 * @param {number} fromX @param {number} fromY
 */
export function hurtPlayer(run, amount, fromX, fromY) {
  const player = run.player;
  const s = player.stats;

  // El Coleccionista de Almas: an orbiting soul throws itself into the hit instead of the ship
  // taking it — a full negation per soul, not a percentage reduction, so the ring visibly
  // thins out one loss at a time and the player can see exactly how much protection is left.
  if (s.soulCollector && run.soulCount > 0) {
    run.soulCount--;
    emit(EVENTS.SOUL_BLOCK, { x: player.x, y: player.y, fromX, fromY });
    return;
  }

  const healthBefore = player.health;
  const result = damagePlayer(player, amount, run.rng.next);
  run.damageTaken += Math.max(0, healthBefore - player.health);

  if (result.dodged) {
    // Afterimage: dodging is turned into offence.
    if (s.dodgeBlast) explode(run, player.x, player.y, 70, s.damage * 0.8);
    emit(EVENTS.DAMAGED, { dodged: true, x: player.x, y: player.y });
    return;
  }
  if (!result.hit) return;

  if (result.shieldBroke && s.shieldBurst) {
    explode(run, player.x, player.y, 95, s.damage * 1.2);
  }

  // Renacer aleatorio: coming back from a revive with the exact same build defeats the whole
  // point of the ability, so the revive itself is the trigger to throw the build away and
  // draw a fresh one.
  if (result.revived && s.randomRebirth) rerollEntireBuild(run);

  // Taking a hit is what arms the deflector: it is a counter-punch, not a permanent wall.
  if (s.reflectOnHit > 0) {
    player.reflectFor = Math.max(player.reflectFor, s.reflectOnHit);
  }
  // And dropping low is what calls the cavalry, checked here because this is the only place
  // that knows the health bar just moved.
  tryBombardment(run);

  emit(EVENTS.DAMAGED, {
    amount,
    x: player.x,
    y: player.y,
    fromX,
    fromY,
    revived: result.revived,
    shielded: result.shielded,
    tookHullDamage: result.tookHullDamage,
  });
}

/** Radial burst of player damage. Powers Nova and the shield discharge. */
export function nova(run, radius, damage) {
  explode(run, run.player.x, run.player.y, radius, damage);
}

/** El Coleccionista de Almas: how many souls fill the orbit before they discharge, and that
 *  discharge's own bolt count (one per soul — literal, not just a visual approximation),
 *  damage and speed. */
export const SOUL_ORBIT_MAX = 20;
const SOUL_DISCHARGE_DAMAGE_MULT = 0.55;
const SOUL_DISCHARGE_SPEED = 420;
const SOUL_DISCHARGE_LIFE = 0.85;

/**
 * El Coleccionista de Almas: the full ring of orbiting souls launches outward at once, an even
 * burst covering the whole room, then the count resets to 0 to start collecting again. Reuses
 * the ordinary player-shot pool and pipeline (see fire() in projectiles.js, and landHit() via
 * updateCombat()'s own collision pass) so every bolt gets lifesteal, chain, on-kill effects —
 * everything an ordinary shot already gets — for free, rather than being its own bespoke
 * damage source.
 * @param {import('./run.js').Run} run
 */
export function dischargeSouls(run) {
  const player = run.player;
  const s = player.stats;
  for (let i = 0; i < SOUL_ORBIT_MAX; i++) {
    const angle = (i / SOUL_ORBIT_MAX) * TAU;
    const shot = fire(
      playerShots,
      player.x,
      player.y,
      Math.cos(angle) * SOUL_DISCHARGE_SPEED,
      Math.sin(angle) * SOUL_DISCHARGE_SPEED,
      s.damage * SOUL_DISCHARGE_DAMAGE_MULT,
      SOUL_DISCHARGE_LIFE,
      "#f4f4fb",
      4,
    );
    shot.pierce = 3;
  }
  emit(EVENTS.SOUL_DISCHARGE, { x: player.x, y: player.y });
}
