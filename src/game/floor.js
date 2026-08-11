/**
 * Floor structure: the ordered list of rooms the player walks through before the boss.
 *
 * Generation is seeded and constrained. The boss is always last and every other slot is
 * always fillable, so a floor that cannot be completed is structurally impossible rather
 * than merely unlikely.
 */

import { FLOORS, ROOM_SEQUENCE } from "../data/floors.js";

/**
 * Builds the room type sequence for a floor.
 * @param {import('../core/rng.js').Rng} rng
 * @param {number} floorIndex 1-based
 * @returns {string[]}
 */
export function generateFloorPlan(rng, floorIndex) {
  const plan = ROOM_SEQUENCE.slice();
  const bossIndex = plan.length - 1;

  // Shuffle only the middle, so the opening is always a plain fight and the boss stays last.
  const middle = plan.slice(1, bossIndex);
  rng.shuffle(middle);

  // Floor 1 drops the shop: a player with no gold yet would find an empty room confusing.
  const result = [plan[0], ...middle, plan[bossIndex]];
  if (floorIndex === 1) {
    const shopAt = result.indexOf("shop");
    if (shopAt > 0) result[shopAt] = "combat";
  }

  return result;
}

/**
 * @param {number} floorIndex 1-based
 * @returns {import('../data/floors.js').FloorData}
 */
export function getFloor(floorIndex) {
  // Beyond the last authored floor the game loops the final one, so the structure never
  // depends on there being exactly five.
  const clamped = Math.min(Math.max(floorIndex, 1), FLOORS.length);
  return FLOORS[clamped - 1];
}

export const FLOOR_COUNT = FLOORS.length;
