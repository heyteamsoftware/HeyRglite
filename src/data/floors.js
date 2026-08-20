/**
 * The five floors. Each one has its own identity, enemy pool and difficulty shape.
 *
 * DATA ONLY: no imports from src/game/.
 *
 * The engine reads `FLOORS.length`, never the number five, so adding a sixth floor is a
 * matter of appending one object here and one boss module.
 */

/**
 * @typedef {object} FloorData
 * @property {number} index        1-based floor number
 * @property {string} name
 * @property {string} tint         wall colour, gives the floor its identity
 * @property {string} floorColor
 * @property {string[]} enemies    ids drawn from src/data/enemies.js
 * @property {string} boss         boss id
 * @property {number} doors        doors per combat room (elite rooms add one, capped at 3)
 * @property {[number, number]} waves  min and max waves per room
 * @property {number} healthScale  enemy health multiplier for this floor
 * @property {number} damageScale  enemy damage multiplier, deliberately gentler
 */

/** @type {FloorData[]} */
export const FLOORS = [
  {
    index: 1,
    name: "ORIGEN",
    tint: "#1d2839",
    floorColor: "#0a0f18",
    enemies: ["chaser", "darter", "shooter"],
    boss: "sentinel",
    doors: 1,
    waves: [2, 3],
    healthScale: 1,
    damageScale: 1,
  },
  {
    index: 2,
    name: "MUTACION",
    tint: "#243a2b",
    floorColor: "#0a1410",
    enemies: [
      "chaser",
      "darter",
      "shooter",
      "charger",
      "bomber",
      "splitter",
      "flanker",
      "invader",
      "eater",
      "sentry",
      "warden",
      "hiveling",
    ],
    boss: "swarm",
    doors: 2,
    waves: [2, 4],
    healthScale: 1.5,
    damageScale: 1.28,
  },
  {
    index: 3,
    name: "ABISMO",
    tint: "#2b2440",
    floorColor: "#0d0a18",
    enemies: [
      "darter",
      "shooter",
      "charger",
      "turret",
      "swarmling",
      "orbiter",
      "splitter",
      "flanker",
      "invader",
      "eater",
      "sentry",
      "warden",
      "replicant",
      "guardian",
      "hiveling",
    ],
    boss: "mirror",
    doors: 2,
    waves: [3, 4],
    // Balance pass: floors 3-5 used to grow health/damage at the same flat +0.5/+0.28 step as
    // floors 1-2, while the player's own power compounds across the run's ability picks —
    // the gap between what the player can do and what the room can take widens all through
    // the back half. From here on the scale steps up faster than it did earlier, so difficulty
    // keeps pace with the build instead of going flat.
    healthScale: 2.2,
    damageScale: 1.7,
  },
  {
    index: 4,
    name: "COLAPSO",
    tint: "#40312a",
    floorColor: "#150e0a",
    enemies: [
      "charger",
      "tank",
      "turret",
      "bomber",
      "healer",
      "shielder",
      "orbiter",
      "flanker",
      "invader",
      "eater",
      "sentry",
      "replicant",
      "guardian",
    ],
    boss: "clockmaker",
    doors: 3,
    waves: [3, 4],
    healthScale: 3.0,
    damageScale: 2.2,
  },
  {
    index: 5,
    name: "NUCLEO",
    tint: "#3d2233",
    floorColor: "#160a12",
    enemies: [
      "chaser",
      "darter",
      "shooter",
      "charger",
      "tank",
      "turret",
      "bomber",
      "healer",
      "shielder",
      "orbiter",
      "splitter",
      "swarmling",
      "flanker",
      "invader",
      "eater",
      "sentry",
      "warden",
      "replicant",
      "guardian",
      "hiveling",
    ],
    boss: "devourer",
    doors: 3,
    waves: [3, 4],
    healthScale: 4.0,
    damageScale: 2.8,
  },
];

/**
 * Room sequence for a floor: fixed, not shuffled, and identical on every floor. An opening
 * fight, two more combats, treasure, a rest stop and the shop each as their own room, an
 * élite gauntlet, and the boss.
 */
export const ROOM_SEQUENCE = [
  "combat",
  "combat",
  "combat",
  // Treasure and rest are the same room now: an ability pedestal and a healing pedestal
  // side by side, and taking either one locks the other — one visit, one choice, instead of
  // two separate rooms for what was always the same kind of decision.
  "treasure",
  "shop",
  // A guaranteed rare-or-better ability, paid for in permanent max health — the one place in
  // the game that trades a resource other than gold. The mechanic itself (see pedestalAvailable()
  // and usePedestal()'s "altar" cases in run.js) was already fully built; it just was not in
  // any floor's plan. Placed right before the élite gauntlet on purpose, so the choice of
  // whether to pay health for power is made right before the room that would make the player
  // regret spending it carelessly.
  "altar",
  "elite",
  "boss",
];
