/**
 * The bounty hunter: a recurring rival, not part of any floor's normal pool. It intercepts the
 * player mid-jump between room 3 and room 4, on every floor — the warp's own streak field
 * stays up as the backdrop the whole time, as if the ship were boarded mid-flight rather than
 * having actually arrived anywhere. Floors 1 through 4 end in it fleeing once badly hurt, each
 * time meaner than the last: more health and damage, a permanent shield that grows floor over
 * floor, a second turret from floor 3 on, and missiles that come faster the further the player
 * has made it. Floor 5 is the one time it can actually be destroyed, and it shows up with
 * everything it picked up along the way — the sum of every earlier escape.
 */

import { arena, arenaCenter } from "./arena.js";
import { spawnEnemy, enemies } from "./enemies.js";
import { dropPickup } from "./pickups.js";
import { emit, EVENTS } from "../core/events.js";

/** Which floors the encounter fires on, and whether it can be killed there. Every floor gets a
 *  visit now; only the last one is fought to an actual finish. */
const ENCOUNTER_FLOORS = {
  1: { canFlee: true },
  2: { canFlee: true },
  3: { canFlee: true },
  4: { canFlee: true },
  5: { canFlee: false },
};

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
  // A room clear's own post-kill invulnerability (see the CLEAR_ROOM handler in run.js, which
  // sets this to Infinity right before the jump this encounter just intercepted) is only ever
  // meant to survive until whatever comes next actually starts — normally that's enterRoom(),
  // which clears it back to 0 the instant a fresh room's dangers become the player's to answer
  // to again. A bounty interception skips enterRoom() entirely (see beginTransition() in
  // run.js), so without this the player carried that Infinity into the entire duel and could
  // never be hit again for the rest of the run — this is that same reset, just for the one
  // path that doesn't go through enterRoom() to get it. HUNTER_ENTRY_DELAY still buys a real
  // beat before the hunter itself exists to actually swing at anyone.
  run.player.invulnerableFor = 0;
  run.bountyIntroTimer = HUNTER_ENTRY_DELAY;
  emit(EVENTS.BOUNTY_HUNTER_ENCOUNTER, { floorIndex: run.floorIndex });
}

/** Per-tier stat scale, one entry per floor 1-5 (tier = floorIndex - 1). Health and damage
 *  both climb every single meeting rather than jumping in the two or three big steps the
 *  three-floor version used — five real encounters now, so five real steps. */
const BOUNTY_HEALTH_SCALE = [1, 1.7, 2.7, 4.0, 5.6];
const BOUNTY_DAMAGE_SCALE = [1, 1.25, 1.55, 1.9, 2.3];
/** Fire-rate multiplier per tier, on top of the ship's own base rate. */
const BOUNTY_FIRE_RATE_SCALE = [1, 1.2, 1.45, 1.75, 2.1];
/** Permanent shield, as a fraction of that meeting's own max health. 0 until it actually has
 *  one to show off. */
const BOUNTY_SHIELD_FRACTION = [0, 0, 0.2, 0.3, 0.4];
/** How many turrets it mounts. One barrel through floor 2, both from floor 3 on. */
const BOUNTY_TURRET_COUNT = [1, 1, 2, 2, 2];
/** Missiles arrive faster each tier — this divides the interval, so higher is more frequent. */
const BOUNTY_MISSILE_RATE = [1, 1.15, 1.35, 1.6, 1.9];

/**
 * Drops the hunter itself into the arena, scaled up for however many times the player has
 * already met it this run. Called once the intro beat (see HUNTER_ENTRY_DELAY) has elapsed.
 * @param {import('./run.js').Run} run
 */
export function spawnBountyHunterShip(run) {
  const config = ENCOUNTER_FLOORS[run.floorIndex];
  const tier = Math.min(run.floorIndex - 1, BOUNTY_HEALTH_SCALE.length - 1);
  const healthScale = BOUNTY_HEALTH_SCALE[tier];
  const damageScale = BOUNTY_DAMAGE_SCALE[tier];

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
    // Every meeting arrives with a bigger arsenal than the last: faster guns throughout, a
    // second turret from floor 3, a permanent shield that grows alongside it, and missiles
    // that stop giving the player as much breathing room between them. Floor 1 alone gets
    // none of this — the player's very first look at it is still the plain, single-barrel
    // ship the lore describes as still learning its target.
    hunter.fireRate *= BOUNTY_FIRE_RATE_SCALE[tier];
    hunter.turretCount = BOUNTY_TURRET_COUNT[tier];
    hunter.shield = hunter.maxHealth * BOUNTY_SHIELD_FRACTION[tier];
    hunter.bountyMissileRate = BOUNTY_MISSILE_RATE[tier];
    hunter.bountyMissileTimer /= hunter.bountyMissileRate;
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
