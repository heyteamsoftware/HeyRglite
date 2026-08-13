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
    name: "MUTACIÓN",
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
    ],
    boss: "mirror",
    doors: 2,
    waves: [3, 4],
    healthScale: 2,
    damageScale: 1.56,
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
    ],
    boss: "clockmaker",
    doors: 3,
    waves: [3, 4],
    healthScale: 2.5,
    damageScale: 1.84,
  },
  {
    index: 5,
    name: "NÚCLEO",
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
    ],
    boss: "devourer",
    doors: 3,
    waves: [3, 4],
    healthScale: 3,
    damageScale: 2.12,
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
  "treasure",
  "rest",
  "shop",
  "elite",
  "boss",
];

/** Door anchors, expressed as fractions of the arena so they survive any aspect ratio. */
export const DOOR_SLOTS = [
  { id: "topCenter", fx: 0.5, fy: 0, side: "top" },
  { id: "topLeft", fx: 0.22, fy: 0, side: "top" },
  { id: "topRight", fx: 0.78, fy: 0, side: "top" },
  { id: "leftMid", fx: 0, fy: 0.42, side: "left" },
  { id: "rightMid", fx: 1, fy: 0.42, side: "right" },
];
