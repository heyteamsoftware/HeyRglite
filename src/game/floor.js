/**
 * Floor structure: the ordered list of rooms the player walks through before the boss.
 *
 * Generation is seeded and constrained. The boss is always last and every other slot is
 * always fillable, so a floor that cannot be completed is structurally impossible rather
 * than merely unlikely.
 */

import { FLOORS, ROOM_SEQUENCE } from "../data/floors.js";

/**
 * Builds the room type sequence for a floor. The sequence is fixed and identical on every
 * floor, so this is just a copy — kept as a function (rather than exporting ROOM_SEQUENCE
 * directly to callers) so a future floor could still diverge from the shared plan without
 * changing every call site.
 * @param {import('../core/rng.js').Rng} rng
 * @param {number} floorIndex 1-based
 * @returns {string[]}
 */
export function generateFloorPlan(rng, floorIndex) {
  return ROOM_SEQUENCE.slice();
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
