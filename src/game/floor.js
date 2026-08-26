/**
 * Floor structure: the ordered list of rooms the player walks through before the boss.
 *
 * Generation is seeded and constrained. The boss is always last and every other slot is
 * always fillable, so a floor that cannot be completed is structurally impossible rather
 * than merely unlikely.
 */

import { FLOORS, FLOOR_PLANS } from "../data/floors.js";

/**
 * Builds the room type sequence for a floor, and the parallel table saying which of those
 * rooms pays out an ability reward on clear — see FLOOR_PLANS in data/floors.js for why the
 * two are hand-tuned per floor rather than following one fixed pattern.
 * @param {import('../core/rng.js').Rng} rng
 * @param {number} floorIndex 1-based
 * @returns {{types: string[], rewards: boolean[], cometRoomIndex: number, snakeRoomIndices: number[], allyRoomIndex: number}}
 */
export function generateFloorPlan(rng, floorIndex) {
  const clamped = Math.min(Math.max(floorIndex, 1), FLOOR_PLANS.length);
  const source = FLOOR_PLANS[clamped - 1];
  const types = source.rooms.map((room) => room.type);
  const rewards = source.rooms.map((room) => room.reward);

  // Floor 2's altar has no fixed slot: it bumps one random room aside instead, so its own
  // guaranteed reward is never in a predictable place. Whichever slot it lands on stops
  // mattering for `rewards` — an altar always pays out through its own pedestal, never
  // through the combat/elite reward gate this table drives.
  if (source.altarRandom) {
    const altarIndex = rng.int(0, types.length - 1);
    types[altarIndex] = "altar";
  }

  types.push("boss");
  // The boss slot's own reward is unconditional and handled entirely by
  // BOSS_STRIKE_COMPLETE in run.js — this entry exists only so `rewards` stays the same
  // length as `types`.
  rewards.push(true);

  // The comet event lands in exactly one combat room this floor, chosen now rather than left
  // to a per-room roll — that is what guarantees "once per floor" instead of "usually once,
  // sometimes zero, rarely two".
  // 1-1 stays the player's one gentle first look at the loop — never a comet on top of it.
  const combatIndices = types.reduce((acc, t, i) => {
    if (t === "combat" && !(floorIndex === 1 && i === 0)) acc.push(i);
    return acc;
  }, /** @type {number[]} */ ([]));
  const cometRoomIndex = combatIndices.length > 0 ? rng.pick(combatIndices) : -1;

  // The snake: one guaranteed appearance per floor on floors 1-3, two on floors 4 and 5 (see
  // room.js's own CHAINER_FLOOR_LIMIT for the chainer's matching floor-4/5 bump), in any room
  // that actually fights (combat or elite — a shop or altar never enters combat at all, so
  // queuing it there would just be a wasted encounter). Picked the same "guaranteed, not left
  // to chance" way the comet is, and independently of it — sharing a room with the comet, or
  // with each other, is fine, none of them interact. Same 1-1 exemption as the comet: the
  // player's first room stays a plain introduction.
  const snakeRoomIndices = /** @type {number[]} */ ([]);
  const snakeCount = floorIndex >= 4 ? 2 : 1;
  const fightIndices = types.reduce((acc, t, i) => {
    if ((t === "combat" || t === "elite") && !(floorIndex === 1 && i === 0)) acc.push(i);
    return acc;
  }, /** @type {number[]} */ ([]));
  const pool = [...fightIndices];
  for (let n = 0; n < snakeCount && pool.length > 0; n++) {
    const pickIndex = rng.int(0, pool.length - 1);
    snakeRoomIndices.push(pool[pickIndex]);
    pool.splice(pickIndex, 1);
  }

  // The rare allies: Halcyona, the medic ship and the cruiser each rolled independently, off an
  // asteroid, at 2%/2%/1.2% — a real find, but with only a handful of asteroids drifting through
  // a whole floor, plenty of floors go by without any of the three ever showing up at all. One
  // room per floor is picked in advance, the same "guaranteed, not left to chance" way the comet
  // and the snake are above, and independently of both — sharing a room with either is fine.
  // Whether the forced encounter actually fires is decided at that room's own entry (see
  // enterRoom() in run.js): if the ordinary low-probability roll already produced one of the
  // three earlier in the floor, this slot quietly does nothing rather than doubling up.
  const allyRoomIndex = fightIndices.length > 0 ? rng.pick(fightIndices) : -1;

  return { types, rewards, cometRoomIndex, snakeRoomIndices, allyRoomIndex };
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
