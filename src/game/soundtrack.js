import { MUSIC } from "../data/balance.js";

/**
 * Picks the track a room plays, from the pools declared in src/data/balance.js.
 *
 * Selection lives in the game layer, not the data layer, because choosing among the combat
 * pool is a *random* decision — it consumes the run's seeded RNG, which is game state. Doing
 * that in a data file would violate the "data never behaves" rule; doing it in `main.js`
 * would consume the RNG from the presentation layer, which runs every frame and would
 * desync the seeded sequence that gameplay logic depends on. Room creation is the one place
 * this decision is made exactly once, deterministically, per room.
 * @param {import('../data/floors.js').FloorData} floor
 * @param {number} roomIndex 0-based position within the floor
 * @param {string} type room type from ROOM_SEQUENCE
 * @param {import('../core/rng.js').Rng} rng
 * @returns {{bpm:number, url:string}}
 */
export function pickRoomTrack(floor, roomIndex, type, rng) {
  // The very first room of the entire run: a coin flip between the two calm openers.
  if (floor.index === 1 && roomIndex === 0) return rng.pick(MUSIC.openingTracks);

  if (type === "elite") return MUSIC.eliteTrack;
  if (type === "boss") return MUSIC.bossTrack;
  if (type === "treasure" || type === "shop" || type === "altar" || type === "rest") {
    return MUSIC.pedestalTrack;
  }
  // Everything else is a regular combat room.
  return rng.pick(MUSIC.combatTracks);
}
