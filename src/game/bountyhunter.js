/**
 * The bounty hunter: a recurring rival, not part of any floor's normal pool. It intercepts the
 * player mid-jump between room 3 and room 4, on floors 1, 3 and 5 only — the warp's own streak
 * field stays up as the backdrop the whole time, as if the ship were boarded mid-flight rather
 * than having actually arrived anywhere. Floors 1 and 3 end in it fleeing once badly hurt;
 * floor 5 is the one time it can actually be destroyed, and it comes with everything it's
 * picked up along the way.
 */

import { arena, arenaCenter } from "./arena.js";
import { spawnEnemy, enemies } from "./enemies.js";
import { dropPickup } from "./pickups.js";
import { emit, EVENTS } from "../core/events.js";

/** Which floors the encounter fires on, and whether it can be killed there. */
const ENCOUNTER_FLOORS = { 1: { canFlee: true }, 3: { canFlee: true }, 5: { canFlee: false } };

/** Beat before the hunter itself drops in — the player's own ship sits at the bottom of the
 *  grid first, with the new track already kicking in, so its arrival two seconds later reads
 *  as an interception rather than everything just appearing on screen at once. */
const HUNTER_ENTRY_DELAY = 2;

/**
 * Which room-exit a floor's encounter actually fires on, decided once when the floor starts
 * (see run.js's own call sites) rather than fixed to the same jump every time — the jump out
 * of room 3 (index 2, into room 4) or out of room 4 (index 3, into room 5), never both on the
 * same floor. -1 on any floor the bounty hunter doesn't visit at all.
 * @param {import('../core/rng.js').Rng} rng @param {number} floorIndex
 */
export function pickBountyTriggerRoomIndex(rng, floorIndex) {
  if (!Object.prototype.hasOwnProperty.call(ENCOUNTER_FLOORS, floorIndex)) return -1;
  return rng.chance(0.5) ? 2 : 3;
}

/**
 * Whether this is the exact moment to intercept — checked from beginTransition() in run.js
 * right as the player leaves whichever room this floor's own trigger picked (see
 * pickBountyTriggerRoomIndex()).
 * @param {import('./run.js').Run} run
 */
export function shouldInterceptForBountyHunter(run) {
  return (
    run.roomIndex === run.bountyTriggerRoomIndex &&
    run.bountyHunterFiredOnFloor !== run.floorIndex &&
    Object.prototype.hasOwnProperty.call(ENCOUNTER_FLOORS, run.floorIndex)
  );
}

/** How far below/above the bottom-of-grid resting spot the interception's own climb lands. */
export const BOUNTY_RESTING_FY = 0.82;

/**
 * Launches the interception itself: a real climb-out-and-descend jump, flown exactly like an
 * ordinary room change (see updateBountyWarp() in run.js) rather than a teleport — the old
 * asteroids/mines/allies left behind, same as any other jump. The actual encounter (the voice
 * line, the hunter's own entrance) only arms once that jump has actually landed; see
 * armBountyEncounter().
 * @param {import('./run.js').Run} run
 */
export function beginBountyWarp(run) {
  // Reserved immediately, not once the encounter actually arms — a second bounty check must
  // never fire again for this floor even while the jump is still mid-flight.
  run.bountyHunterFiredOnFloor = run.floorIndex;
  run.warpMode = "bounty";
  run.bountyWarping = true;
  run.warpStartX = run.player.x;
  run.warpStartY = run.player.y;
}

/**
 * The moment the interception jump actually lands: the hunter itself doesn't exist yet — see
 * updateBountyEncounter()'s own countdown — only the player's ship, the new track and the
 * intro voice line land this instant.
 * @param {import('./run.js').Run} run
 */
export function armBountyEncounter(run) {
  run.bountyIntroTimer = HUNTER_ENTRY_DELAY;
  emit(EVENTS.BOUNTY_HUNTER_ENCOUNTER, { floorIndex: run.floorIndex });
}

/**
 * Drops the hunter itself into the arena, scaled up for however many times the player has
 * already met it this run. Called once the intro beat (see HUNTER_ENTRY_DELAY) has elapsed.
 * @param {import('./run.js').Run} run
 */
export function spawnBountyHunterShip(run) {
  const config = ENCOUNTER_FLOORS[run.floorIndex];
  // Every rematch is meaningfully tougher: floor 3 roughly doubles floor 1, floor 5 doubles
  // floor 3 again and adds a real shield on top, on the way to being genuinely temible.
  const tier = run.floorIndex === 1 ? 0 : run.floorIndex === 3 ? 1 : 2;
  const healthScale = [1, 2.4, 5][tier];
  const damageScale = [1, 1.5, 2.1][tier];

  const center = arenaCenter();
  // Drops in from above rather than popping straight into position — spawned outside the grid
  // and walked in via the same `entering` system regular enemies use, so it visibly descends.
  const hunter = spawnEnemy("bountyHunter", center.x, arena.top - 90, healthScale);
  if (hunter) {
    hunter.entering = true;
    hunter.enterTargetX = center.x;
    hunter.enterTargetY = arena.top + 70;
    hunter.canFlee = config.canFlee;
    hunter.bountyFloor = run.floorIndex;
    hunter.contactDamage *= damageScale;
    hunter.bulletDamage *= damageScale;
    // The second and third meetings shoot noticeably faster and mount both barrels — the
    // "increasing arsenal" the encounter is supposed to read as.
    if (tier >= 1) hunter.fireRate *= 1.6;
    if (tier >= 2) {
      hunter.fireRate *= 1.3;
      hunter.turretCount = 2;
      hunter.shield = hunter.maxHealth * 0.35;
    }
  }
  return hunter;
}

/**
 * Whether the hunter is still actually in the fight — checked every frame to know when the
 * interrupted room3->room4 jump gets to resume.
 */
export function bountyHunterStillPresent() {
  for (let i = 0; i < enemies.count; i++) {
    if (enemies.items[i].id === "bountyHunter") return true;
  }
  return false;
}

/**
 * The live hunter enemy itself, or null once it's gone — used by updateBountyEncounter() in
 * run.js to drive the chain tug-of-war, which needs the actual enemy object (its position,
 * its own `state`) rather than just a yes/no presence check.
 */
export function getBountyHunter() {
  for (let i = 0; i < enemies.count; i++) {
    if (enemies.items[i].id === "bountyHunter") return enemies.items[i];
  }
  return null;
}

/**
 * Called the instant the encounter resolves — killed on floor 5, fled on floor 1/3. Only the
 * reward is handled here: the voice line for either outcome already fired early, straight out
 * of the bountyHunter behaviour itself (the shield going up on floor 1/3, the 2%-health taunt
 * on floor 5) — re-emitting it here would just play the same line twice.
 * @param {import('./run.js').Run} run
 */
export function resolveBountyEncounter(run) {
  const killed = ENCOUNTER_FLOORS[run.floorIndex]?.canFlee === false;
  if (killed) {
    dropPickup("gold", run.player.x, run.player.y - 40, 40, run.rng.next);
  }
}
