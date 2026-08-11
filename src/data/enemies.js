/**
 * Enemy catalogue. Adding an enemy means adding one object here and nothing else.
 *
 * DATA ONLY: no imports from src/game/. Behaviour is named by a `behavior` key that the
 * enemy system resolves; the data never reaches into the engine.
 *
 * Phase 2 ships four archetypes. The remaining eight of the twelve planned arrive in phase 6:
 * bomber, tank, splitter, turret, healer, swarm, orbiter and shielder.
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
  },
  {
    id: "darter",
    behavior: "chase",
    health: 16,
    speed: 112,
    contactDamage: 6,
    size: 6,
    color: "#ff9a5c",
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
  },
];

/** @type {Map<string, EnemyData>} */
export const ENEMIES_BY_ID = new Map(ENEMIES.map((enemy) => [enemy.id, enemy]));
