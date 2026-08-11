/**
 * Permanent progression: the Lab upgrades and the unlockable classes.
 *
 * DATA ONLY: no imports from src/game/.
 *
 * The whole Lab is capped at roughly +35% power. That is deliberate. The game has to be
 * completable from a fresh save, so these smooth the curve rather than win the run. A player
 * who beats the fifth boss should feel they did it, not that the Lab did.
 */

/**
 * @typedef {object} MetaUpgrade
 * @property {string} id     matches the key read by applyMetaUpgrades()
 * @property {string} name
 * @property {string} desc
 * @property {number} levels
 * @property {number} baseCost
 * @property {number} costStep  cost growth per level
 */

/** @type {MetaUpgrade[]} */
export const META_UPGRADES = [
  { id: "vitality", name: "Vitalidad", desc: "+5% de vida máxima por nivel", levels: 5, baseCost: 30, costStep: 25 },
  { id: "power", name: "Potencia", desc: "+4% de daño por nivel", levels: 5, baseCost: 35, costStep: 30 },
  { id: "cadence", name: "Cadencia", desc: "+3% de cadencia por nivel", levels: 5, baseCost: 35, costStep: 30 },
  { id: "agility", name: "Agilidad", desc: "+2% de velocidad por nivel", levels: 5, baseCost: 25, costStep: 20 },
  { id: "armor", name: "Armadura", desc: "+2% de reducción de daño por nivel", levels: 5, baseCost: 40, costStep: 35 },
  { id: "regeneration", name: "Regeneración", desc: "+0,2 de vida por segundo y nivel", levels: 5, baseCost: 45, costStep: 40 },
  { id: "fortune", name: "Fortuna", desc: "+8% de oro por nivel", levels: 5, baseCost: 25, costStep: 20 },
  { id: "luck", name: "Suerte", desc: "+6% de rareza por nivel", levels: 5, baseCost: 50, costStep: 45 },
  { id: "pocket", name: "Bolsillo", desc: "+15 de oro inicial por nivel", levels: 5, baseCost: 20, costStep: 18 },
  { id: "magnet", name: "Imán", desc: "+18 de radio de recogida por nivel", levels: 5, baseCost: 20, costStep: 15 },
  { id: "shield", name: "Escudo Inicial", desc: "+8 de escudo por nivel", levels: 5, baseCost: 45, costStep: 40 },
  { id: "rerolls", name: "Reintentos", desc: "+1 reroll por partida y nivel", levels: 5, baseCost: 60, costStep: 55 },
  { id: "startingGift", name: "Legado", desc: "Probabilidad de empezar con una habilidad", levels: 5, baseCost: 55, costStep: 50 },
  // Single level and expensive on purpose: a second life is the strongest thing the Lab sells.
  { id: "returnCore", name: "Núcleo de Retorno", desc: "Revives una vez por partida", levels: 1, baseCost: 400, costStep: 0 },
];

/** @type {Map<string, MetaUpgrade>} */
export const META_BY_ID = new Map(META_UPGRADES.map((u) => [u.id, u]));

/**
 * Cost of taking an upgrade from `level` to `level + 1`.
 * @param {MetaUpgrade} upgrade @param {number} level
 */
export function upgradeCost(upgrade, level) {
  return upgrade.baseCost + upgrade.costStep * level;
}

/**
 * Unlockable classes. They change the starting stat sheet and opening ability, never the
 * controls: a class is a different run, not a different game.
 *
 * @typedef {object} PlayerClass
 * @property {string} id
 * @property {string} name
 * @property {string} desc
 * @property {string} unlockedBy  boss id that unlocks it, '' for the default
 * @property {(stats:any)=>void} apply
 * @property {string[]} startingAbilities
 */

/** @type {PlayerClass[]} */
export const CLASSES = [
  {
    id: "core",
    name: "Núcleo",
    desc: "Equilibrado. Sin sorpresas.",
    unlockedBy: "",
    apply: () => {},
    startingAbilities: [],
  },
  {
    id: "swift",
    name: "Núcleo Ágil",
    desc: "Más rápido y evasivo, más frágil",
    unlockedBy: "sentinel",
    apply: (s) => {
      s.speed *= 1.2;
      s.dodge += 0.12;
      s.maxHealth *= 0.75;
    },
    startingAbilities: ["swift"],
  },
  {
    id: "dense",
    name: "Núcleo Denso",
    desc: "Resistente y blindado, dispara más lento",
    unlockedBy: "swarm",
    apply: (s) => {
      s.maxHealth *= 1.4;
      s.armor += 0.12;
      s.fireRate *= 0.8;
    },
    startingAbilities: ["plating"],
  },
  {
    id: "unstable",
    name: "Núcleo Inestable",
    desc: "Daño enorme, pero te dañas al disparar",
    unlockedBy: "mirror",
    apply: (s) => {
      s.damage *= 1.75;
      s.maxHealth *= 0.85;
      // Read by the run's fire loop; the cost is paid per volley.
      s.selfDamage = 0.6;
    },
    startingAbilities: ["sharp_edge"],
  },
  {
    id: "void",
    name: "Núcleo Vacío",
    desc: "Empiezas con una legendaria y la mitad de vida",
    unlockedBy: "clockmaker",
    apply: (s) => {
      s.maxHealth *= 0.5;
    },
    startingAbilities: ["wpn_sniper"],
  },
];

/** @type {Map<string, PlayerClass>} */
export const CLASSES_BY_ID = new Map(CLASSES.map((c) => [c.id, c]));

/**
 * Abyss difficulty tiers, unlocked after the first victory. Each adds a real modifier
 * rather than another health multiplier.
 */
export const ABYSS_TIERS = [
  { level: 1, name: "Abismo I", desc: "Los enemigos tienen escudo", enemyShield: 14 },
  { level: 2, name: "Abismo II", desc: "Menos curación y tienda más cara", healScale: 0.6, shopMarkup: 1.4 },
  { level: 3, name: "Abismo III", desc: "Los jefes tienen una fase extra", bossPhaseBonus: 1 },
  { level: 4, name: "Abismo IV", desc: "Salas con una oleada más", extraWaves: 1 },
  { level: 5, name: "Abismo V", desc: "Todo lo anterior, y sin rerolls", noRerolls: true, enemyShield: 20, healScale: 0.5, shopMarkup: 1.6, bossPhaseBonus: 1, extraWaves: 1 },
];
