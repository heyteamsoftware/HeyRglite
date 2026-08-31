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
  { id: "vitality", name: "Vitalidad", desc: "+5% de vida maxima por nivel", levels: 5, baseCost: 30, costStep: 25 },
  { id: "power", name: "Potencia", desc: "+4% de dmg por nivel", levels: 5, baseCost: 35, costStep: 30 },
  { id: "cadence", name: "Cadencia", desc: "+3% de cadencia por nivel", levels: 5, baseCost: 35, costStep: 30 },
  { id: "agility", name: "Agilidad", desc: "+2% de velocidad por nivel", levels: 5, baseCost: 25, costStep: 20 },
  { id: "armor", name: "Armadura", desc: "+2% de reduccion de dmg por nivel", levels: 5, baseCost: 40, costStep: 35 },
  { id: "regeneration", name: "Regeneracion", desc: "+0,2 de vida por segundo y nivel", levels: 5, baseCost: 45, costStep: 40 },
  { id: "fortune", name: "Fortuna", desc: "+8% de oro por nivel", levels: 5, baseCost: 25, costStep: 20 },
  { id: "luck", name: "Suerte", desc: "+6% de rareza por nivel", levels: 5, baseCost: 50, costStep: 45 },
  { id: "pocket", name: "Bolsillo", desc: "+15 de oro inicial por nivel", levels: 5, baseCost: 20, costStep: 18 },
  { id: "magnet", name: "Iman", desc: "+18 de radio de recogida por nivel", levels: 5, baseCost: 20, costStep: 15 },
  { id: "shield", name: "Escudo Inicial", desc: "+8 de escudo por nivel", levels: 5, baseCost: 45, costStep: 40 },
  { id: "rerolls", name: "Reintentos", desc: "+1 reroll por partida y nivel", levels: 5, baseCost: 60, costStep: 55 },
  { id: "startingGift", name: "Legado", desc: "Probabilidad de empezar con una habilidad", levels: 5, baseCost: 55, costStep: 50 },
  // Single level and expensive on purpose: a second life is the strongest thing the Lab sells.
  { id: "returnCore", name: "Nucleo de Retorno", desc: "Revives una vez por partida", levels: 1, baseCost: 400, costStep: 0 },
];

/**
 * Cost of taking an upgrade from `level` to `level + 1`.
 * @param {MetaUpgrade} upgrade @param {number} level
 */
export function upgradeCost(upgrade, level) {
  return upgrade.baseCost + upgrade.costStep * level;
}

/**
 * Purchasable classes. They change the starting stat sheet and opening ability, never the
 * controls: a class is a different run, not a different game.
 *
 * Every class past the free default costs Oro (see save.cores in storage.js, shown in the UI
 * as "Oro"/"Gold" — the meta currency banked from unspent gold at the end of a run) — no boss
 * or win-count gating any more. Listed cheapest to priciest, and priced to actually track
 * power: a class near the bottom of this list is a lateral, skill-dependent sidegrade with a
 * real downside; a class near the top is a straightforwardly stronger pick with less to give
 * up for it. See the price comment on each entry for the reasoning behind where it landed.
 *
 * @typedef {object} PlayerClass
 * @property {string} id
 * @property {string} name
 * @property {string} desc
 * @property {number} cost  Oro price. 0 for the free starting class.
 * @property {(stats:any)=>void} apply
 * @property {string[]} startingAbilities
 */

/** @type {PlayerClass[]} */
export const CLASSES = [
  {
    id: "core",
    name: "Nucleo",
    desc: "Equilibrado. Sin sorpresas.",
    cost: 0,
    apply: () => {},
    startingAbilities: [],
  },
  // Cheapest: real identities, but each gives up as much as it gains — a sidegrade for a
  // player who wants a different feel more than a stronger one.
  {
    id: "phantom",
    name: "Nucleo Fantasma",
    desc: "Esquiva muchisimo, casi no aguanta un golpe",
    cost: 150,
    apply: (s) => {
      s.dodge += 0.22;
      s.speed *= 1.18;
      s.maxHealth *= 0.55;
    },
    startingAbilities: ["evasion"],
  },
  {
    id: "void",
    name: "Nucleo Vacio",
    desc: "Empiezas con una legendaria y la mitad de vida",
    cost: 300,
    apply: (s) => {
      s.maxHealth *= 0.5;
    },
    startingAbilities: ["wpn_sniper"],
  },
  {
    id: "swift",
    name: "Nucleo Agil",
    desc: "Mas rapido y evasivo, mas fragil",
    cost: 500,
    apply: (s) => {
      s.speed *= 1.2;
      s.dodge += 0.12;
      s.maxHealth *= 0.75;
    },
    startingAbilities: ["swift"],
  },
  // Mid tier: the downside stops outweighing the upside — each of these is a genuine net
  // gain over the default, not just a different shape of the same power.
  {
    id: "battery",
    name: "Nucleo Arsenal",
    desc: "Cohetes propios desde el inicio, pistola algo mas debil",
    cost: 750,
    apply: (s) => {
      // Was *0.85 — trimmed to a smaller tax on the main gun now that rocket_pod's own
      // damage is what the price tag is actually paying for, not a straight sidegrade.
      s.damage *= 0.92;
      s.fireRate *= 0.9;
    },
    startingAbilities: ["rocket_pod"],
  },
  {
    id: "unstable",
    name: "Nucleo Inestable",
    desc: "Dano enorme, pero te danas al disparar",
    cost: 1050,
    apply: (s) => {
      s.damage *= 1.75;
      s.maxHealth *= 0.85;
      // Read by the run's fire loop; the cost is paid per volley.
      s.selfDamage = 0.6;
    },
    startingAbilities: ["sharp_edge"],
  },
  {
    id: "ravenous",
    name: "Nucleo Devorador",
    desc: "Roba vida con cada golpe. Muy fragil",
    cost: 1400,
    apply: (s) => {
      s.damage *= 1.5;
      s.lifesteal += 0.06;
      s.maxHealth *= 0.65;
    },
    startingAbilities: ["wpn_vampire"],
  },
  // Top tier: the real reason to actually save up — each one is a clear step up in raw
  // power, not just a different way to play.
  {
    id: "dense",
    name: "Nucleo Denso",
    desc: "Resistente y blindado, dispara mas lento",
    cost: 1800,
    apply: (s) => {
      s.maxHealth *= 1.4;
      s.armor += 0.12;
      s.fireRate *= 0.8;
    },
    startingAbilities: ["plating"],
  },
  {
    id: "stellar",
    name: "Nucleo Estelar",
    desc: "Te enciendes con pocas muertes. Muy fragil",
    cost: 2300,
    apply: (s) => {
      // Baked straight into the stat sheet rather than granted through an ability: this is
      // the one class that hands out star power itself, from the very first kill of the run.
      s.starKills = 8;
      s.starTime = 3;
      s.starDamage = 55;
      s.starSpeed = 1.2;
      s.maxHealth *= 0.6;
    },
    startingAbilities: [],
  },
  {
    id: "absolute",
    name: "Nucleo Absoluto",
    desc: "Mejora todo un poco. La vida baja algo. La recompensa final",
    cost: 3000,
    apply: (s) => {
      // Health penalty was *0.5 — the most expensive class in the game reading as barely
      // stronger than the free one (once the health tax was weighed against five stat
      // buffs at once) undercut the entire point of a price tag this high. Eased to *0.65
      // so the "improves everything a little" pitch is actually true instead of a wash.
      s.damage *= 1.35;
      s.fireRate *= 1.15;
      s.speed *= 1.1;
      s.armor += 0.1;
      s.dodge += 0.08;
      s.maxHealth *= 0.65;
    },
    startingAbilities: ["sharp_edge", "vitality"],
  },
];

/** @type {Map<string, PlayerClass>} */
export const CLASSES_BY_ID = new Map(CLASSES.map((c) => [c.id, c]));

/**
 * The Hangar's own "Energy Systems" panel: a zero-sum, 9-point budget spread across four
 * stats, replacing the old fixed per-class stat sheet with something the player actually
 * tunes themselves. 1..5 per stat, 3/3/3/0 to start (already 9 points spent) — see
 * applyHangarEnergy() in game/abilities.js for what each point is actually worth.
 * @typedef {'damage'|'fireRate'|'speed'|'shield'} HangarStat
 */
export const HANGAR_ENERGY_TOTAL = 9;
export const HANGAR_ENERGY_MIN = 1;
export const HANGAR_ENERGY_MAX = 5;
/** Shield alone is allowed to sit at 0 — it's the one stat with no real effect below its own
 *  first point (no shield at all is a coherent build, "1 sliver of a shield" barely is). */
export const HANGAR_SHIELD_MIN = 0;
/** @returns {{damage:number, fireRate:number, speed:number, shield:number}} */
export function defaultHangarEnergy() {
  return { damage: 3, fireRate: 3, speed: 3, shield: 0 };
}

/**
 * The Hangar's own "Weapon Systems" panel: one installed at a time, permanent once bought —
 * unlike an in-run ability pick, this is part of the ship itself from the very first shot of
 * every run from then on. Priced and scaled down from the equivalent in-run legendary pick
 * (see wpn_rocketeer/wpn_vampire in data/abilities.js) specifically because it's permanent and
 * stacks with whatever the run itself draws on top — a full legendary-strength version applied
 * for free at the start of every single run would swallow a big chunk of the reward a real
 * in-run pick of the same weapon is supposed to feel like.
 * @typedef {object} HangarWeapon
 * @property {string} id
 * @property {string} name
 * @property {string} desc
 * @property {number} cost Oro price. 0 for the free starting weapon.
 * @property {(stats:any)=>void} apply
 */
/** @type {HangarWeapon[]} */
export const HANGAR_WEAPONS = [
  {
    id: "laser",
    name: "Laser Stock",
    desc: "El cannon de serie. Fiable, sin sorpresas.",
    cost: 0,
    apply: () => {},
  },
  {
    id: "missiles",
    name: "Misiles",
    desc: "Lanza cohetes propios junto a tu arma principal",
    cost: 500,
    apply: (s) => {
      s.weapon = "rocketeer";
      s.rockets = Math.max(s.rockets, 2);
      s.rocketDamage += 22;
      s.rocketRadius = Math.max(s.rocketRadius, 48);
      s.damage *= 0.9;
    },
  },
  {
    id: "aura",
    name: "Aura",
    desc: "Un aura de dano constante alrededor de tu nave",
    cost: 650,
    apply: (s) => {
      s.auraRadius = Math.max(s.auraRadius, 72);
      s.auraDamage += 11;
    },
  },
  {
    id: "lifesteal",
    name: "Robo de Vida",
    desc: "Cada impacto te devuelve parte del dano como vida",
    cost: 800,
    apply: (s) => {
      s.weapon = "vampire";
      s.lifesteal += 0.15;
      s.damage *= 1.15;
      s.fireRate *= 0.94;
    },
  },
];

/** @type {Map<string, HangarWeapon>} */
export const HANGAR_WEAPONS_BY_ID = new Map(HANGAR_WEAPONS.map((w) => [w.id, w]));

/**
 * Abyss difficulty tiers, unlocked after the first victory. Each adds a real modifier
 * rather than another health multiplier.
 */
export const ABYSS_TIERS = [
  { level: 1, name: "Abismo I", desc: "Los enemigos tienen escudo", enemyShield: 14 },
  { level: 2, name: "Abismo II", desc: "Menos curacion y tienda mas cara", healScale: 0.6, shopMarkup: 1.4 },
  { level: 3, name: "Abismo III", desc: "Los jefes tienen una fase extra", bossPhaseBonus: 1 },
  { level: 4, name: "Abismo IV", desc: "Salas con una oleada mas", extraWaves: 1 },
  { level: 5, name: "Abismo V", desc: "Todo lo anterior, y sin rerolls", noRerolls: true, enemyShield: 20, healScale: 0.5, shopMarkup: 1.6, bossPhaseBonus: 1, extraWaves: 1 },
];
