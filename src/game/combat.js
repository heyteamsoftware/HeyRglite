/**
 * Combat pipeline: the shot pattern, collisions and the damage resolution shared by every
 * source.
 *
 * All player damage flows through `landHit()`, which is the only place crits are rolled and
 * on-hit effects fire. That keeps abilities honest: whatever they modify, they modify once.
 */

import { emit, EVENTS } from "../core/events.js";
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

/**
 * Fires one volley in the player's full pattern: the forward fan plus any rear, flank and
 * diagonal shots the build has bought.
 * @param {import('./player.js').Player} player
 * @param {number} aimX @param {number} aimY unit vector toward the target
 * @param {number} damage
 * @param {boolean} crit
 */
function fireVolley(player, aimX, aimY, damage, crit) {
  const s = player.stats;
  const baseAngle = Math.atan2(aimY, aimX);
  const life = s.range / s.projectileSpeed;
  const color = crit ? "#ffffff" : COLORS.ally;
  const radius = crit ? s.projectileSize * 1.5 : s.projectileSize;

  /** @param {number} angle */
  const shoot = (angle) => {
    const shot = fire(
      playerShots,
      player.x,
      player.y,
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
    shot.originX = player.x;
    shot.originY = player.y;
  };

  // Forward fan, centred on the aim.
  const count = s.projectiles;
  for (let i = 0; i < count; i++) {
    const offset = count === 1 ? 0 : (i / (count - 1) - 0.5) * s.spread;
    shoot(baseAngle + offset);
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
    fireVolley(player, echo.aimX, echo.aimY, echo.damage, false);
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

  weapon.cooldown = 1 / s.fireRate;

  const crit = run.rng.next() < s.critChance;
  const multiplier = damageMultiplier(player, target.entity, distance, enemies.count);
  const damage = s.damage * multiplier * (crit ? s.critMultiplier : 1);

  fireVolley(player, aimX, aimY, damage, crit);

  // Burst: extra volleys queued as very short echoes at full damage.
  for (let i = 0; i < s.burst; i++) {
    weapon.echoes.push({ delay: 0.08 * (i + 1), aimX, aimY, damage });
  }
  // Echo: a delayed repeat at reduced damage.
  for (let i = 0; i < s.echo; i++) {
    weapon.echoes.push({ delay: 0.22 * (i + 1), aimX, aimY, damage: damage * 0.5 });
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
 * @returns {{x:number, y:number, entity:{health:number, maxHealth:number}|null}|null}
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
      /** @type {{x:number,y:number,entity:any}|null} */
      let bestPart = null;
      for (const part of living) {
        const px = boss.x + part.ox;
        const py = boss.y + part.oy;
        const distSq = (px - x) ** 2 + (py - y) ** 2;
        if (distSq < bestSq) {
          bestSq = distSq;
          bestPart = { x: px, y: py, entity: part };
        }
      }
      if (bestPart) return bestPart;
    } else {
      const distSq = (boss.x - x) ** 2 + (boss.y - y) ** 2;
      // A boss is always worth shooting, even beyond nominal range: it is the whole room.
      if (distSq < bestSq) return { x: boss.x, y: boss.y, entity: boss };
    }
  }

  return best ? { x: best.x, y: best.y, entity: best } : null;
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

  const died = damageEnemy(enemyIndex, damage, crit, fromX, fromY);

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

/** Area damage centred on a point. Used by detonation and singularity. */
export function explode(run, x, y, radius, damage) {
  run.effects?.blast?.(x, y, radius);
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
      const exposed = BOSSES[boss.id].isExposed?.(boss, shot.x, shot.y) ?? true;
      if (exposed) {
        damageBoss(boss, shot.damage, shot.x, shot.y);
        if (run.player.stats.lifesteal > 0) {
          run.player.health = Math.min(
            run.player.stats.maxHealth,
            run.player.health + shot.damage * run.player.stats.lifesteal,
          );
        }
      } else {
        // Blocked by the plates: the shot is spent, and the deflection is the feedback.
        run.effects?.spark?.(shot.x, shot.y);
      }
      if (shot.pierce > 0) shot.pierce--;
      else {
        playerShots.release(s);
        continue;
      }
    }

    for (let e = 0; e < enemies.count; e++) {
      const enemy = enemies.items[e];
      const reach = enemy.size + shot.radius;
      const dx = enemy.x - shot.x;
      const dy = enemy.y - shot.y;
      if (dx * dx + dy * dy > reach * reach) continue;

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
    const dx = boss.x + part.ox - shot.x;
    const dy = boss.y + part.oy - shot.y;
    const reach = part.radius + shot.radius;
    if (dx * dx + dy * dy <= reach * reach) return true;
  }
  // With parts still standing the body itself cannot be hit, which is what forces the
  // player to engage with the mechanic rather than ignore it.
  if (boss.parts.some((part) => part.alive)) return false;

  const dx = boss.x - shot.x;
  const dy = boss.y - shot.y;
  const reach = boss.radius + shot.radius;
  return dx * dx + dy * dy <= reach * reach;
}

/** Enemy bullets against the player. */
function resolveEnemyShots(run) {
  const player = run.player;
  const shots = enemyShots.items;
  for (let s = 0; s < enemyShots.count; ) {
    const shot = shots[s];
    const reach = player.stats.size + shot.radius;
    const dx = player.x - shot.x;
    const dy = player.y - shot.y;

    if (dx * dx + dy * dy <= reach * reach) {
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
