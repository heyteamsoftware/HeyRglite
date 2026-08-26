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
    enemies: ["chaser", "darter", "shooter", "chainer"],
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
      "chainer",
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
      "chainer",
    ],
    boss: "mirror",
    doors: 2,
    // Capped at 3 (was [3,4], never dropping below 3) — a high-floor room with a wave size
    // that now holds steady per wave (see waveSize() in room.js) still adds up fast over 4 of
    // them back to back; capping the max, and letting a room roll as few as 2, gives these
    // late floors an actual light room now and then instead of every single one guaranteeing
    // at least 3 waves.
    waves: [2, 3],
    // Balance pass: floors 3-5 used to grow health/damage at the same flat +0.5/+0.28 step as
    // floors 1-2, while the player's own power compounds across the run's ability picks —
    // the gap between what the player can do and what the room can take widens all through
    // the back half. From here on the scale steps up faster than it did earlier, so difficulty
    // keeps pace with the build instead of going flat.
    //
    // Second pass: this floor's own step off floor 2 (+0.7 health, +0.42 damage) was the
    // single biggest jump on the whole curve — bigger than 2->3's neighbours on either side —
    // landing on a build that has only had floor 1 and 2's own two-or-so reward rooms to grow
    // into. Eased back so the escalation keeps climbing (floor 4 and 5 are untouched) without
    // this one step being the wall a still-forming build hits hardest.
    healthScale: 1.95,
    damageScale: 1.55,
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
      "chainer",
    ],
    boss: "clockmaker",
    doors: 3,
    // Capped at 3 (was [3,4], never dropping below 3) — a high-floor room with a wave size
    // that now holds steady per wave (see waveSize() in room.js) still adds up fast over 4 of
    // them back to back; capping the max, and letting a room roll as few as 2, gives these
    // late floors an actual light room now and then instead of every single one guaranteeing
    // at least 3 waves.
    waves: [2, 3],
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
      "chainer",
    ],
    boss: "devourer",
    doors: 3,
    // Capped at 3 (was [3,4], never dropping below 3) — a high-floor room with a wave size
    // that now holds steady per wave (see waveSize() in room.js) still adds up fast over 4 of
    // them back to back; capping the max, and letting a room roll as few as 2, gives these
    // late floors an actual light room now and then instead of every single one guaranteeing
    // at least 3 waves.
    waves: [2, 3],
    healthScale: 4.0,
    damageScale: 2.8,
  },
];

/**
 * @typedef {object} PlanRoom
 * @property {string} type room type — "combat" | "treasure" | "shop" | "altar" | "elite"
 * @property {boolean} reward whether a combat/elite room here pays out an ability choice on
 *   clear. Meaningless for "treasure"/"altar" (those always pay out through their own pedestal,
 *   independent of this table) and for "shop" (direct purchase, never a choice screen).
 */

/**
 * Per-floor room plans, one per floor, hand-tuned rather than shuffled — where the reward
 * screens land is as deliberate as the room types themselves, tuned down from "every clear
 * pays out" specifically so a full run lands around 15 abilities instead of 25-30. The boss
 * slot is appended automatically by generateFloorPlan() and always pays out (see
 * BOSS_STRIKE_COMPLETE in run.js) — it has no entry here.
 * @type {{ rooms: PlanRoom[], altarRandom?: boolean }[]}
 */
export const FLOOR_PLANS = [
  {
    // Floor 1: no altar yet — trading max health away wants a build worth protecting first,
    // not the very first room of the run. Treasure moved up to room 3 and the shop to room 5
    // so both land earlier in the floor; both the ability and heal pedestals in the treasure
    // room are free (see TREASURE_PRICE in pickups.js), and the shop already caps every price
    // to the player's own gold on floor 1 (see stockShop() in run.js) so at least one of its
    // three slots is always affordable on sight.
    rooms: [
      { type: "combat", reward: true },
      { type: "combat", reward: false },
      { type: "treasure", reward: false },
      { type: "combat", reward: false },
      { type: "shop", reward: false },
      { type: "combat", reward: false },
      { type: "elite", reward: false },
    ],
  },
  {
    // Floor 2: no fixed treasure or shop this time — the altar itself lands on a random slot
    // among the seven, so its own guaranteed reward is never in the same place twice.
    rooms: [
      { type: "combat", reward: false },
      { type: "combat", reward: true },
      { type: "combat", reward: false },
      { type: "combat", reward: true },
      { type: "combat", reward: false },
      { type: "combat", reward: true },
      { type: "combat", reward: false },
    ],
    altarRandom: true,
  },
  {
    rooms: [
      { type: "combat", reward: false },
      { type: "combat", reward: true },
      { type: "combat", reward: false },
      { type: "shop", reward: false },
      { type: "combat", reward: false },
      { type: "combat", reward: true },
      { type: "elite", reward: false },
    ],
  },
  {
    // Same shape as floor 3 — the difficulty curve does the differentiating, not the layout.
    rooms: [
      { type: "combat", reward: false },
      { type: "combat", reward: true },
      { type: "combat", reward: false },
      { type: "shop", reward: false },
      { type: "combat", reward: false },
      { type: "combat", reward: true },
      { type: "elite", reward: false },
    ],
  },
  {
    // Floor 5: the sparsest of all — two rewards on the way to the final boss (which, unlike
    // every earlier boss, grants none itself — see the floorIndex >= FLOOR_COUNT check in
    // BOSS_STRIKE_COMPLETE, run.js), nothing else.
    rooms: [
      { type: "combat", reward: false },
      { type: "combat", reward: true },
      { type: "combat", reward: false },
      { type: "combat", reward: false },
      { type: "combat", reward: false },
      { type: "combat", reward: true },
      { type: "elite", reward: false },
    ],
  },
];
