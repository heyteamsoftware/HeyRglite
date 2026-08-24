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
 * @param {string} type room type — see FLOOR_PLANS in data/floors.js
 * @param {import('../core/rng.js').Rng} rng
 * @returns {{bpm:number, url:string}}
 */
export function pickRoomTrack(floor, roomIndex, type, rng) {
  // main_menu.mp3 belongs to the main menu alone — the run's opening room draws from the
  // regular combat pool like any other combat room, rather than inheriting the menu's track.
  if (type === "elite") return rng.pick(MUSIC.eliteTracks);
  if (type === "boss") return MUSIC.bossTrack;
  if (type === "treasure" || type === "shop" || type === "altar" || type === "rest") {
    return MUSIC.pedestalTrack;
  }
  // Everything else is a regular combat room.
  return rng.pick(MUSIC.combatTracks);
}
