/**
 * Combat pipeline: the shot pattern, collisions and the damage resolution shared by every
 * source.
 *
 * All player damage flows through `landHit()`, which is the only place crits are rolled and
 * on-hit effects fire. That keeps abilities honest: whatever they modify, they modify once.
 */

import { emit, EVENTS } from "../core/events.js";
import { pointSegmentDistanceSq } from "../core/math.js";
import { COLORS } from "../data/balance.js";
import { playerShots, enemyShots, fire, updateProjectiles } from "./projectiles.js";
import {
  enemies,
  damageEnemy,
  findNearestEnemy,
  applyStatuses,
  spreadStatuses,
} from "./enemies.js";
import { damagePlayer, damageMultiplier } from "./player.js";
import { damageBoss, BOSSES } from "./bosses.js";
import { destroyPickupsInRadius, dropPickup } from "./pickups.js";
import { asteroids, hitAsteroid } from "./asteroids.js";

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
function fireVolley(player, aimX, aimY, damage, crit, targetDistance = 0, unlimitedRange = false) {
  const s = player.stats;
  const baseAngle = Math.atan2(aimY, aimX);
  const life = unlimitedRange
    ? Math.max(s.range, targetDistance + 60) / s.projectileSpeed
    : s.range / s.projectileSpeed;
  const color = crit ? "#ffffff" : COLORS.ally;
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

  weapon.cooldown = 1 / s.fireRate;

  const crit = run.rng.next() < s.critChance;
  const multiplier = damageMultiplier(player, target.entity, distance, enemies.count);
  const damage = s.damage * multiplier * (crit ? s.critMultiplier : 1);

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
 * Forgetting that is what made boss rooms unclearable: the player simply never fired.
 * @param {import('./run.js').Run} run
 * @param {number} x @param {number} y @param {number} range
 * @returns {{x:number, y:number, entity:{health:number, maxHealth:number}|null, unlimited:boolean}|null}
 */
function findTarget(run, x, y, range) {
  const index = findNearestEnemy(x, y, range);
  let best = index >= 0 ? enemies.items[index] : null;
  let bestSq = best ? (best.x - x) ** 2 + (best.y - y) ** 2 : Infinity;

  const boss = run.room?.boss;
  if (boss && !boss.dead) {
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
  resolveContact(run);
  return kills;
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
  const finisher = Boolean(
    room &&
      (room.type === "combat" || room.type === "elite") &&
      room.state === "fighting" &&
      room.waveIndex >= room.waveCount &&
      room.pending.length === 0 &&
      enemies.count === 1,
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

  if (died) {
    if (s.explosionRadius > 0) explode(run, x, y, s.explosionRadius, s.explosionDamage);
    if (s.contagion > 0) spreadStatuses(enemy, 70);
  }

  return died;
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
  for (let i = 0; i < enemies.count; ) {
    const e = enemies.items[i];
    const dx = e.x - x;
    const dy = e.y - y;
    if (dx * dx + dy * dy <= radiusSq) {
      if (damageEnemy(i, damage, false, x, y)) continue;
    }
    i++;
  }
}

/** Player bullets against enemies. @returns {number} kills */
function resolvePlayerShots(run) {
  let kills = 0;
  const shots = playerShots.items;

  const boss = run.room?.boss;

  for (let s = 0; s < playerShots.count; ) {
    const shot = shots[s];
    let consumed = false;

    // The boss is checked first: it is the largest target and the one the player is aiming
    // at, so letting a minion soak the shot in front of it would feel wrong.
    if (boss && !boss.dead && hitsBoss(boss, shot)) {
      // A boss may reduce incoming damage by direction, which is how the Clockmaker's
      // rotating plates work. The default is to take it in full.
      const factor = BOSSES[boss.id].hitFactor?.(boss, shot.x, shot.y) ?? 1;
      const justDied = damageBoss(boss, shot.damage * factor, shot.x, shot.y);
      if (factor < 1) run.effects?.spark?.(shot.x, shot.y);
      if (justDied) {
        emit(EVENTS.BOSS_DEATH, { x: boss.x, y: boss.y, color: boss.color, radius: boss.radius });
        // A boss always leaves a big heal orb behind — scaled off the player's own max
        // health rather than a flat number, so it stays meaningful at any point in a run.
        dropPickup("heal", boss.x, boss.y, run.player.stats.maxHealth * 0.35, run.rng.next);
      }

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

    for (let e = 0; e < enemies.count && !consumed; e++) {
      const enemy = enemies.items[e];
      const reach = enemy.size + shot.radius;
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
      shot.hitList.push(enemy);

      if (landHit(run, e, shot.damage, shot.crit, shot.x, shot.y)) kills++;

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
  const shots = enemyShots.items;
  for (let s = 0; s < enemyShots.count; ) {
    const shot = shots[s];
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
      hurtPlayer(run, shot.damage, shot.x, shot.y);
      enemyShots.release(s);
    } else {
      s++;
    }
  }
}

/** Bodily contact between enemies and the player. */
function resolveContact(run) {
  const player = run.player;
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
  const result = damagePlayer(player, amount, run.rng.next);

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
  emit(EVENTS.DAMAGED, {
    amount,
    x: player.x,
    y: player.y,
    fromX,
    fromY,
    revived: result.revived,
  });
}

/** Radial burst of player damage. Powers Nova and the shield discharge. */
export function nova(run, radius, damage) {
  explode(run, run.player.x, run.player.y, radius, damage);
}
