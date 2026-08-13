/**
 * Enemy catalogue. Adding an enemy means adding one object here and nothing else.
 *
 * DATA ONLY: no imports from src/game/. Behaviour is named by a `behavior` key that the
 * enemy system resolves; the data never reaches into the engine.
 *
 * Twelve archetypes, each with a recognisable silhouette and a behaviour that asks the
 * player for something different. None of them is another enemy with more health.
 */

/**
 * @typedef {object} EnemyData
 * @property {string} id
 * @property {string} behavior   key resolved by src/game/enemies.js
 * @property {number} health
 * @property {number} speed      logical units per second
 * @property {number} contactDamage
 * @property {number} size       half-extent in logical units
 * @property {string} color
 * @property {number} [range]        preferred distance for ranged behaviours
 * @property {number} [fireRate]     shots per second
 * @property {number} [bulletSpeed]
 * @property {number} [bulletDamage]
 * @property {number} [telegraph]    seconds of wind-up before a dangerous move
 * @property {string} [shape]        'triangle' | 'diamond' | 'pentagon' | 'hexagon' | 'cross' | 'maw'
 *   The player is the only square in the game — every enemy shape is deliberately something
 *   else, so the silhouette alone always says "not you" before colour or size do.
 * @property {number} [armorArc]     frontal armour half-angle in radians; hits inside it are reduced
 * @property {string} [spawns]       enemy id produced on death or over time
 * @property {number} [spawnCount]
 * @property {number} [auraRadius]   healing or shielding reach
 * @property {number} [groupSize]    spawns this many together as a coordinated unit, sharing
 *   evenly-spaced slots around the player (see the "flank" behaviour); omitted or 1 for a
 *   normal solo spawn
 */

/** @type {EnemyData[]} */
export const ENEMIES = [
  {
    id: "chaser",
    behavior: "chase",
    health: 30,
    speed: 62,
    contactDamage: 8,
    size: 8,
    color: "#ff6b3d",
    shape: "pentagon",
  },
  {
    id: "darter",
    behavior: "chase",
    health: 16,
    speed: 112,
    contactDamage: 6,
    size: 6,
    color: "#ff9a5c",
    shape: "triangle",
  },
  {
    id: "shooter",
    behavior: "keepDistance",
    health: 26,
    speed: 48,
    contactDamage: 5,
    size: 8,
    color: "#e0574f",
    range: 190,
    fireRate: 0.8,
    bulletSpeed: 175,
    bulletDamage: 7,
    shape: "diamond",
  },
  {
    id: "charger",
    behavior: "charge",
    health: 46,
    speed: 44,
    contactDamage: 14,
    size: 10,
    color: "#ff4d6d",
    range: 260,
    telegraph: 0.75,
    shape: "triangle",
  },
  {
    id: "bomber",
    behavior: "bomb",
    health: 22,
    speed: 74,
    contactDamage: 0,
    size: 9,
    color: "#ffb03d",
    range: 46,
    telegraph: 0.7,
    bulletDamage: 26,
    shape: "diamond",
  },
  {
    id: "tank",
    behavior: "chase",
    health: 130,
    speed: 30,
    contactDamage: 16,
    size: 14,
    color: "#c05a3e",
    // Frontal armour: shots landing within this arc of its facing are heavily reduced,
    // so the player has to go around it instead of standing still and holding a line.
    armorArc: Math.PI / 2.2,
    shape: "hexagon",
  },
  {
    id: "splitter",
    behavior: "chase",
    health: 40,
    speed: 52,
    contactDamage: 9,
    size: 12,
    color: "#d764c0",
    spawns: "splitterling",
    spawnCount: 2,
    shape: "diamond",
  },
  {
    id: "splitterling",
    behavior: "chase",
    health: 14,
    speed: 84,
    contactDamage: 5,
    size: 6,
    color: "#e58fd6",
    shape: "diamond",
  },
  {
    id: "turret",
    behavior: "turret",
    health: 54,
    speed: 0,
    contactDamage: 6,
    size: 11,
    color: "#8f6bd6",
    fireRate: 0.5,
    bulletSpeed: 150,
    bulletDamage: 6,
    shape: "cross",
  },
  {
    id: "healer",
    behavior: "heal",
    health: 34,
    speed: 66,
    contactDamage: 4,
    size: 9,
    color: "#5dffa0",
    auraRadius: 105,
    shape: "pentagon",
  },
  {
    id: "swarmling",
    behavior: "chase",
    health: 6,
    speed: 128,
    contactDamage: 4,
    size: 4,
    color: "#ffd35c",
    shape: "triangle",
  },
  {
    id: "orbiter",
    behavior: "orbit",
    health: 28,
    speed: 96,
    contactDamage: 7,
    size: 7,
    color: "#4dd6ff",
    range: 130,
    fireRate: 0.55,
    bulletSpeed: 165,
    bulletDamage: 6,
    shape: "hexagon",
  },
  {
    id: "invader",
    behavior: "invade",
    health: 8,
    speed: 95,
    contactDamage: 5,
    size: 5,
    color: "#ffe37a",
    shape: "triangle",
    groupSize: 10,
  },
  {
    id: "eater",
    behavior: "scavenge",
    health: 24,
    speed: 84,
    contactDamage: 7,
    size: 9,
    color: "#a64dff",
    shape: "maw",
  },
  {
    id: "sentry",
    behavior: "sentry",
    health: 60,
    speed: 46,
    contactDamage: 10,
    size: 11,
    color: "#6b8f4d",
    shape: "hexagon",
  },
  {
    id: "mothershipMini",
    behavior: "mothership",
    health: 140,
    speed: 30,
    contactDamage: 12,
    size: 22,
    color: "#5c5470",
    shape: "hexagon",
  },
  {
    id: "mothership",
    behavior: "mothership",
    health: 480,
    speed: 24,
    contactDamage: 16,
    size: 34,
    color: "#463f5c",
    shape: "hexagon",
  },
  {
    id: "flanker",
    behavior: "flank",
    health: 20,
    speed: 70,
    contactDamage: 6,
    size: 7,
    color: "#ff7bd6",
    shape: "pentagon",
    groupSize: 3,
  },
  {
    id: "shielder",
    behavior: "shield",
    health: 38,
    speed: 58,
    contactDamage: 5,
    size: 9,
    color: "#7ea6ff",
    auraRadius: 95,
    shape: "cross",
  },
];

/** @type {Map<string, EnemyData>} */
export const ENEMIES_BY_ID = new Map(ENEMIES.map((enemy) => [enemy.id, enemy]));
