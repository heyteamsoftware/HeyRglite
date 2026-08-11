/**
 * Combat pipeline: auto-fire, collisions and the damage resolution shared by every source.
 *
 * All damage flows through resolveDamage(), which is the only place crits are rolled. That
 * keeps ability hooks honest: whatever they modify, they modify once and in one place.
 */

import { emit, EVENTS } from "../core/events.js";
import { playerShots, enemyShots, fire, updateProjectiles } from "./projectiles.js";
import { enemies, damageEnemy, findNearestEnemy } from "./enemies.js";
import { damagePlayer } from "./player.js";
import { COLORS } from "../data/balance.js";

/**
 * Rolls a crit and returns the final damage.
 * @param {{damage:number, critChance:number, critMultiplier:number}} stats
 * @param {() => number} random
 */
export function resolveDamage(stats, random) {
  const crit = random() < stats.critChance;
  return { amount: crit ? stats.damage * stats.critMultiplier : stats.damage, crit };
}

/**
 * Auto-fire at the nearest enemy in range. Firing is continuous, including while moving:
 * the player only has to worry about positioning and dodging.
 * @param {import('./player.js').Player} player
 * @param {number} dt
 * @param {() => number} random
 * @param {{cooldown:number}} weapon mutable firing timer, owned by the run
 */
export function updateAutoFire(player, dt, random, weapon) {
  weapon.cooldown -= dt;
  if (weapon.cooldown > 0) return;

  const targetIndex = findNearestEnemy(player.x, player.y, player.stats.range);
  if (targetIndex < 0) return;

  const target = enemies.items[targetIndex];
  const dx = target.x - player.x;
  const dy = target.y - player.y;
  const distance = Math.hypot(dx, dy) || 1;

  weapon.cooldown = 1 / player.stats.fireRate;

  const { amount, crit } = resolveDamage(player.stats, random);
  const shot = fire(
    playerShots,
    player.x,
    player.y,
    (dx / distance) * player.stats.projectileSpeed,
    (dy / distance) * player.stats.projectileSpeed,
    amount,
    // Lifetime derived from range so a shot dies exactly at the edge of its reach.
    player.stats.range / player.stats.projectileSpeed,
    crit ? "#ffffff" : COLORS.ally,
    crit ? 4.5 : 3,
  );
  shot.crit = crit;

  emit(EVENTS.SHOOT, { player, shot });
}

/**
 * Advances projectiles and resolves every collision for the frame.
 * @param {import('./player.js').Player} player
 * @param {number} dt
 * @returns {number} enemies killed this step
 */
export function updateCombat(player, dt) {
  updateProjectiles(playerShots, dt);
  updateProjectiles(enemyShots, dt);

  let kills = 0;
  kills += resolvePlayerShots();
  resolveEnemyShots(player);
  resolveContact(player);
  return kills;
}

/** Player bullets against enemies. @returns {number} kills */
function resolvePlayerShots() {
  let kills = 0;
  const shots = playerShots.items;

  for (let s = 0; s < playerShots.count; ) {
    const shot = shots[s];
    let consumed = false;

    for (let e = 0; e < enemies.count; e++) {
      const enemy = enemies.items[e];
      const reach = enemy.size + shot.radius;
      const dx = enemy.x - shot.x;
      const dy = enemy.y - shot.y;
      if (dx * dx + dy * dy > reach * reach) continue;

      // The shot's own position is where the hit came from, which is what the armour arc
      // needs to decide whether it landed on the protected side.
      if (damageEnemy(e, shot.damage, shot.crit, shot.x, shot.y)) kills++;

      if (shot.pierce > 0) {
        // Piercing shots survive but cannot hit the same enemy twice in one step.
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

/** Enemy bullets against the player. @param {import('./player.js').Player} player */
function resolveEnemyShots(player) {
  const shots = enemyShots.items;
  for (let s = 0; s < enemyShots.count; ) {
    const shot = shots[s];
    const reach = player.stats.size + shot.radius;
    const dx = player.x - shot.x;
    const dy = player.y - shot.y;

    if (dx * dx + dy * dy <= reach * reach) {
      if (damagePlayer(player, shot.damage)) {
        emit(EVENTS.DAMAGED, { amount: shot.damage, x: player.x, y: player.y });
      }
      enemyShots.release(s);
    } else {
      s++;
    }
  }
}

/** Bodily contact between enemies and the player. */
function resolveContact(player) {
  if (player.invulnerableFor > 0) return;
  for (let i = 0; i < enemies.count; i++) {
    const enemy = enemies.items[i];
    const reach = enemy.size + player.stats.size;
    const dx = enemy.x - player.x;
    const dy = enemy.y - player.y;
    if (dx * dx + dy * dy > reach * reach) continue;

    if (damagePlayer(player, enemy.contactDamage)) {
      emit(EVENTS.DAMAGED, { amount: enemy.contactDamage, x: player.x, y: player.y });
    }
    // One contact hit per step; invulnerability frames handle the rest.
    return;
  }
}
