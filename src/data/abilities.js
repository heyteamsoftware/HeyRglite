/**
 * The 100 abilities.
 *
 * DATA ONLY: nothing here imports from src/game/. An ability describes itself and mutates a
 * plain stats object in `apply()`. Behaviour that cannot be expressed as a stat subscribes to
 * an engine hook instead. Adding ability 101 means adding one object to this file.
 *
 * Design rules these follow:
 *  - No ability is another ability with a different number. If two raise damage, they differ
 *    in cost, condition or synergy.
 *  - Every ability has an explicit `maxStacks`.
 *  - Legendaries reconfigure the weapon, are single-level and mutually exclusive.
 *  - Every ability produces something visible within five seconds of being taken.
 */

/**
 * @typedef {object} Ability
 * @property {string} id
 * @property {string} name
 * @property {string} desc
 * @property {string} category
 * @property {'common'|'rare'|'epic'|'legendary'} rarity
 * @property {number} maxStacks
 * @property {string[]} requires  ids that must be owned for this to appear
 * @property {string[]} excludes  ids that remove this from the pool
 * @property {string|null} mutation  visual layer key
 * @property {(stats: any, stacks: number) => void} apply
 * @property {Record<string, (payload:any, run:any)=>void>} [hooks]
 * @property {boolean} [chaotic]  true for the "rainbow" pool — rendered with an animated
 *   rainbow border on the choice screen instead of its rarity colour (see card-chaotic in
 *   styles.css), since these behave unpredictably rather than being a fixed stat bump
 * @property {boolean} [sparkle]  true for the one unique pink ability — rendered with its own
 *   glittering border (see card-sparkle in styles.css) instead of the rarity colour
 */

export const RARITY_WEIGHTS = { common: 60, rare: 26, epic: 11, legendary: 3 };

export const RARITY_COLORS = {
  common: "#b9c4d2",
  rare: "#4de2ff",
  epic: "#c77dff",
  legendary: "#ffb03d",
};

/**
 * Builds an ability, filling in the fields most of them leave at their neutral value.
 * @param {Partial<Ability> & {id:string, name:string, desc:string, category:string,
 *   rarity:Ability['rarity'], maxStacks:number, apply:Ability['apply']}} spec
 * @returns {Ability}
 */
function ability(spec) {
  return {
    requires: [],
    excludes: [],
    mutation: null,
    ...spec,
  };
}

/* ------------------------------------------------------------------ *
 * 1. Offensive stats (22)
 * ------------------------------------------------------------------ */

const OFFENSIVE = [
  ability({
    id: "sharp_edge", name: "Filo Afilado", desc: "+18% de dmg",
    category: "offense", rarity: "common", maxStacks: 5,
    apply: (s, n) => { s.damage *= 1 + 0.18 * n; },
  }),
  ability({
    id: "heavy_core", name: "Nucleo Denso", desc: "+35% de dmg, −12% de cadencia",
    category: "offense", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.damage *= 1 + 0.35 * n; s.fireRate *= Math.pow(0.88, n); },
  }),
  ability({
    id: "quick_trigger", name: "Gatillo Rapido", desc: "+15% de cadencia",
    category: "offense", rarity: "common", maxStacks: 5,
    apply: (s, n) => { s.fireRate *= 1 + 0.15 * n; },
  }),
  ability({
    id: "overclock", name: "Sobrecarga", desc: "+40% de cadencia, −15% de dmg",
    category: "offense", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.fireRate *= 1 + 0.4 * n; s.damage *= Math.pow(0.85, n); },
  }),
  ability({
    id: "keen_eye", name: "Ojo Certero", desc: "+8% de probabilidad critica",
    category: "offense", rarity: "common", maxStacks: 5, mutation: "eye",
    apply: (s, n) => { s.critChance += 0.08 * n; },
  }),
  ability({
    id: "deep_cut", name: "Corte Profundo", desc: "+0,5 al multiplicador critico",
    category: "offense", rarity: "rare", maxStacks: 4,
    apply: (s, n) => { s.critMultiplier += 0.5 * n; },
  }),
  ability({
    id: "executioner", name: "Verdugo", desc: "Los criticos ejecutan por debajo del 12% de vida",
    category: "offense", rarity: "epic", maxStacks: 1, requires: ["keen_eye"],
    apply: (s) => { s.executeThreshold = Math.max(s.executeThreshold, 0.12); },
  }),
  ability({
    id: "long_barrel", name: "Cannon Largo", desc: "+20% de alcance",
    category: "offense", rarity: "common", maxStacks: 4,
    apply: (s, n) => { s.range *= 1 + 0.2 * n; },
  }),
  ability({
    id: "short_barrel", name: "Cannon Recortado", desc: "−25% de alcance, +45% de dmg",
    category: "offense", rarity: "rare", maxStacks: 2, excludes: ["long_barrel"],
    apply: (s, n) => { s.range *= Math.pow(0.75, n); s.damage *= 1 + 0.45 * n; },
  }),
  ability({
    id: "velocity", name: "Aceleracion", desc: "+25% de velocidad de proyectil",
    category: "offense", rarity: "common", maxStacks: 4,
    apply: (s, n) => { s.projectileSpeed *= 1 + 0.25 * n; },
  }),
  ability({
    id: "heavy_shot", name: "Proyectil Pesado", desc: "Proyectiles mas grandes, +15% de dmg, −15% de velocidad",
    category: "offense", rarity: "common", maxStacks: 4,
    apply: (s, n) => { s.projectileSize += 1.2 * n; s.damage *= 1 + 0.15 * n; s.projectileSpeed *= Math.pow(0.85, n); },
  }),
  ability({
    id: "point_blank", name: "A Bocajarro", desc: "+50% de dmg a corta distancia",
    category: "offense", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.pointBlank = (s.pointBlank ?? 0) + 0.5 * n; },
  }),
  ability({
    id: "marksman", name: "Tirador", desc: "+45% de dmg a larga distancia",
    category: "offense", rarity: "rare", maxStacks: 3, excludes: ["point_blank"],
    apply: (s, n) => { s.marksman = (s.marksman ?? 0) + 0.45 * n; },
  }),
  ability({
    id: "adrenaline", name: "Adrenalina", desc: "Hasta +60% de dmg cuanto menos vida te queda",
    category: "offense", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.adrenaline += 0.6 * n; },
  }),
  ability({
    id: "momentum", name: "Impulso", desc: "Moverte acumula dmg, hasta +40%",
    category: "offense", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.momentum = (s.momentum ?? 0) + 0.4 * n; },
  }),
  ability({
    id: "steady_aim", name: "Pulso Firme", desc: "Estar quieto acumula dmg, hasta +50%",
    category: "offense", rarity: "epic", maxStacks: 2, excludes: ["momentum"],
    apply: (s, n) => { s.steady = (s.steady ?? 0) + 0.5 * n; },
  }),
  ability({
    id: "glass_cannon", name: "Cannon de Cristal", desc: "+80% de dmg, −40% de vida maxima",
    category: "offense", rarity: "epic", maxStacks: 1, mutation: "crystal",
    apply: (s) => { s.damage *= 1.8; s.maxHealth *= 0.6; },
  }),
  ability({
    id: "rage", name: "Furia", desc: "Cada muerte da +3% de cadencia durante 4 s",
    category: "offense", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.rage = (s.rage ?? 0) + 0.03 * n; },
  }),
  ability({
    id: "first_strike", name: "Primer Golpe", desc: "+120% de dmg contra enemigos a vida completa",
    category: "offense", rarity: "rare", maxStacks: 2,
    apply: (s, n) => { s.firstStrike = (s.firstStrike ?? 0) + 1.2 * n; },
  }),
  ability({
    id: "finisher", name: "Rematador", desc: "+100% de dmg a enemigos por debajo del 30% de vida",
    category: "offense", rarity: "rare", maxStacks: 2,
    apply: (s, n) => { s.finisher = (s.finisher ?? 0) + 1 * n; },
  }),
  ability({
    id: "relentless", name: "Implacable", desc: "+6% de dmg por cada enemigo vivo en la sala",
    category: "offense", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.crowdDamage = (s.crowdDamage ?? 0) + 0.06 * n; },
  }),
  ability({
    id: "duelist", name: "Duelista", desc: "+90% de dmg cuando solo queda un enemigo",
    category: "offense", rarity: "epic", maxStacks: 2, excludes: ["relentless"],
    apply: (s, n) => { s.duelist = (s.duelist ?? 0) + 0.9 * n; },
  }),
];

/* ------------------------------------------------------------------ *
 * 2. Shot patterns (12)
 * ------------------------------------------------------------------ */

const PATTERNS = [
  ability({
    id: "split_shot", name: "Disparo Doble", desc: "+1 proyectil en abanico",
    category: "pattern", rarity: "rare", maxStacks: 4, mutation: "cannons",
    apply: (s, n) => { s.projectiles += n; s.spread = Math.max(s.spread, 0.14 * (s.projectiles - 1)); },
  }),
  ability({
    id: "wide_fan", name: "Abanico Amplio", desc: "Duplica la apertura y +1 proyectil",
    category: "pattern", rarity: "rare", maxStacks: 2, requires: ["split_shot"],
    apply: (s, n) => { s.projectiles += n; s.spread *= 1 + 0.9 * n; },
  }),
  ability({
    id: "tight_group", name: "Agrupacion Cerrada", desc: "Cierra el abanico y +20% de dmg",
    category: "pattern", rarity: "rare", maxStacks: 2, requires: ["split_shot"], excludes: ["wide_fan"],
    apply: (s, n) => { s.spread *= Math.pow(0.45, n); s.damage *= 1 + 0.2 * n; },
  }),
  ability({
    id: "rear_guard", name: "Retaguardia", desc: "Dispara tambien hacia atras",
    category: "pattern", rarity: "rare", maxStacks: 2, mutation: "cannons",
    apply: (s, n) => { s.backShots += n; },
  }),
  ability({
    id: "flanks", name: "Flancos", desc: "Dispara tambien a los lados",
    category: "pattern", rarity: "rare", maxStacks: 2, mutation: "cannons",
    apply: (s, n) => { s.sideShots += n; },
  }),
  ability({
    id: "starburst", name: "Estrella", desc: "Mas las cuatro diagonales",
    category: "pattern", rarity: "epic", maxStacks: 1, requires: ["flanks"], mutation: "corona",
    apply: (s) => { s.diagonalShots += 1; },
  }),
  ability({
    id: "piercing", name: "Perforacion", desc: "Los proyectiles atraviesan +1 enemigo",
    category: "pattern", rarity: "rare", maxStacks: 4, mutation: "spikes",
    apply: (s, n) => { s.pierce += n; },
  }),
  ability({
    id: "ricochet", name: "Rebote", desc: "Los proyectiles rebotan +1 vez en las paredes",
    category: "pattern", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.bounce += n; },
  }),
  ability({
    id: "homing", name: "Guiado", desc: "Los proyectiles persiguen al objetivo",
    category: "pattern", rarity: "epic", maxStacks: 3, mutation: "eye",
    apply: (s, n) => { s.homing = Math.min(0.9, s.homing + 0.28 * n); },
  }),
  ability({
    id: "burst_fire", name: "Rafaga", desc: "+1 disparo por rafaga, −10% de cadencia",
    category: "pattern", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.burst += n; s.fireRate *= Math.pow(0.9, n); },
  }),
  ability({
    id: "echo_shot", name: "Eco", desc: "Cada volea se repite al 50% de dmg",
    category: "pattern", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.echo += n; },
  }),
  ability({
    id: "boomerang", name: "Bumeran", desc: "Los proyectiles vuelven hacia ti al agotar su alcance",
    category: "pattern", rarity: "epic", maxStacks: 1,
    apply: (s) => { s.boomerang = true; },
  }),
];

/* ------------------------------------------------------------------ *
 * 3. Elemental and status (12)
 * ------------------------------------------------------------------ */

const ELEMENTAL = [
  ability({
    id: "burn", name: "Quemadura", desc: "Los impactos incendian al enemigo",
    category: "elemental", rarity: "rare", maxStacks: 4, mutation: "flame",
    apply: (s, n) => { s.burn += 3 * n; },
  }),
  ability({
    id: "wildfire", name: "Incendio", desc: "Los enemigos que mueren ardiendo prenden a los cercanos",
    category: "elemental", rarity: "epic", maxStacks: 1, requires: ["burn"], mutation: "flame",
    apply: (s) => { s.contagion = Math.max(s.contagion, 1); },
  }),
  ability({
    id: "poison", name: "Veneno", desc: "Dano por veneno que ignora la armadura",
    category: "elemental", rarity: "rare", maxStacks: 4, mutation: "tendrils",
    apply: (s, n) => { s.poison += 2.5 * n; },
  }),
  ability({
    id: "plague", name: "Plaga", desc: "El veneno se contagia al morir el portador",
    category: "elemental", rarity: "epic", maxStacks: 1, requires: ["poison"], mutation: "tendrils",
    apply: (s) => { s.contagion = Math.max(s.contagion, 1); s.poison *= 1.3; },
  }),
  ability({
    id: "frost", name: "Escarcha", desc: "Los impactos ralentizan un 18%",
    category: "elemental", rarity: "common", maxStacks: 4, mutation: "crystal",
    apply: (s, n) => { s.chill = Math.min(0.8, s.chill + 0.18 * n); },
  }),
  ability({
    id: "deep_freeze", name: "Congelacion", desc: "12% de probabilidad de congelar durante 1,2 s",
    category: "elemental", rarity: "epic", maxStacks: 3, requires: ["frost"],
    apply: (s, n) => { s.freezeChance += 0.12 * n; },
  }),
  ability({
    id: "chain_lightning", name: "Cadena Electrica", desc: "Los impactos saltan a +1 enemigo",
    category: "elemental", rarity: "epic", maxStacks: 4, mutation: "core",
    apply: (s, n) => { s.chainCount += n; s.chainDamage = Math.max(s.chainDamage, 0.45); },
  }),
  ability({
    id: "conductive", name: "Conductivo", desc: "Las cadenas hacen un 80% mas de dmg",
    category: "elemental", rarity: "rare", maxStacks: 3, requires: ["chain_lightning"],
    apply: (s, n) => { s.chainDamage += 0.8 * n * 0.45; },
  }),
  ability({
    id: "acid", name: "Acido", desc: "Los enemigos alcanzados reciben +20% de dmg",
    category: "elemental", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.acid = (s.acid ?? 0) + 0.2 * n; },
  }),
  ability({
    id: "detonation", name: "Detonacion", desc: "Los enemigos explotan al morir",
    category: "elemental", rarity: "rare", maxStacks: 4, mutation: "flame",
    apply: (s, n) => { s.explosionRadius = Math.max(s.explosionRadius, 34 + 8 * n); s.explosionDamage += 5 * n; },
  }),
  ability({
    id: "void_mark", name: "Marca del Vacio", desc: "Ejecuta por debajo del 8% de vida",
    category: "elemental", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.executeThreshold = Math.max(s.executeThreshold, 0.08 * n); },
  }),
  ability({
    id: "elemental_fury", name: "Furia Elemental", desc: "+30% a todo el dmg por estado",
    category: "elemental", rarity: "epic", maxStacks: 3,
    apply: (s, n) => { s.burn *= 1 + 0.3 * n; s.poison *= 1 + 0.3 * n; s.chainDamage *= 1 + 0.3 * n; },
  }),
];

/* ------------------------------------------------------------------ *
 * 4. Defence and survival (16)
 * ------------------------------------------------------------------ */

const DEFENSIVE = [
  ability({
    id: "vitality", name: "Vitalidad", desc: "+25 de vida maxima",
    category: "defense", rarity: "common", maxStacks: 6,
    apply: (s, n) => { s.maxHealth += 25 * n; },
  }),
  ability({
    id: "titan", name: "Titan", desc: "+70% de vida, −15% de velocidad, cuerpo mayor",
    category: "defense", rarity: "epic", maxStacks: 1, mutation: "titan",
    apply: (s) => { s.maxHealth *= 1.7; s.speed *= 0.85; s.size *= 1.5; },
  }),
  ability({
    id: "tiny", name: "Diminuto", desc: "−30% de tamano y +15% de velocidad, −15% de vida",
    category: "defense", rarity: "epic", maxStacks: 1, mutation: "tiny", excludes: ["titan"],
    apply: (s) => { s.size *= 0.7; s.speed *= 1.15; s.maxHealth *= 0.85; },
  }),
  ability({
    id: "plating", name: "Blindaje", desc: "+8% de reduccion de dmg",
    category: "defense", rarity: "common", maxStacks: 5, mutation: "shell",
    apply: (s, n) => { s.armor += 0.08 * n; },
  }),
  ability({
    id: "shield", name: "Escudo", desc: "+25 de escudo que se recarga fuera de combate",
    category: "defense", rarity: "rare", maxStacks: 4, mutation: "orbit",
    apply: (s, n) => { s.shieldMax += 25 * n; s.shieldRecharge = Math.max(s.shieldRecharge, 5); },
  }),
  ability({
    id: "fast_charge", name: "Recarga Rapida", desc: "El escudo se recarga el doble de rapido",
    category: "defense", rarity: "rare", maxStacks: 2, requires: ["shield"],
    apply: (s, n) => { s.shieldRecharge += 5 * n; },
  }),
  ability({
    id: "thorns", name: "Espinas", desc: "Devuelve dmg al ser golpeado",
    category: "defense", rarity: "rare", maxStacks: 4, mutation: "spikes",
    apply: (s, n) => { s.thorns += 12 * n; },
  }),
  ability({
    id: "static_discharge", name: "Descarga", desc: "Al romperse el escudo, libera una onda electrica",
    category: "defense", rarity: "epic", maxStacks: 1, requires: ["shield"],
    apply: (s) => { s.shieldBurst = true; },
  }),
  ability({
    id: "evasion", name: "Evasion", desc: "+10% de probabilidad de esquivar",
    category: "defense", rarity: "rare", maxStacks: 4,
    apply: (s, n) => { s.dodge += 0.1 * n; },
  }),
  ability({
    id: "afterimage", name: "Estela", desc: "Al esquivar, una onda dana a los enemigos cercanos",
    category: "defense", rarity: "epic", maxStacks: 1, requires: ["evasion"], mutation: "wings",
    apply: (s) => { s.dodgeBlast = true; },
  }),
  ability({
    id: "lifesteal", name: "Robo de Vida", desc: "Recupera vida con parte del dmg causado",
    category: "defense", rarity: "epic", maxStacks: 4, mutation: "tendrils",
    apply: (s, n) => { s.lifesteal += 0.015 * n; },
  }),
  ability({
    id: "regeneration", name: "Regeneracion", desc: "+0,8 de vida por segundo",
    category: "defense", rarity: "rare", maxStacks: 4,
    apply: (s, n) => { s.regen += 0.8 * n; },
  }),
  ability({
    id: "second_wind", name: "Segundo Aliento", desc: "Revive una vez por partida con el 40% de vida",
    category: "defense", rarity: "epic", maxStacks: 2, mutation: "core",
    apply: (s, n) => { s.revives += n; },
  }),
  ability({
    id: "long_mercy", name: "Clemencia", desc: "+50% de duracion de la invulnerabilidad",
    category: "defense", rarity: "common", maxStacks: 3,
    apply: (s, n) => { s.invulnerability *= 1 + 0.5 * n; },
  }),
  ability({
    id: "bulwark", name: "Baluarte", desc: "+20% de armadura, −20% de velocidad",
    category: "defense", rarity: "rare", maxStacks: 2, mutation: "shell",
    apply: (s, n) => { s.armor += 0.2 * n; s.speed *= Math.pow(0.8, n); },
  }),
  ability({
    id: "blood_pact", name: "Pacto de Sangre", desc: "−25% de vida maxima, +30% de cadencia y dmg",
    category: "defense", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.maxHealth *= Math.pow(0.75, n); s.fireRate *= 1 + 0.3 * n; s.damage *= 1 + 0.3 * n; },
  }),
];

/* ------------------------------------------------------------------ *
 * 5. Utility and economy (10)
 * ------------------------------------------------------------------ */

const UTILITY = [
  ability({
    id: "swift", name: "Ligereza", desc: "+12% de velocidad de movimiento",
    category: "utility", rarity: "common", maxStacks: 5, mutation: "wings",
    apply: (s, n) => { s.speed *= 1 + 0.12 * n; },
  }),
  ability({
    id: "magnet", name: "Iman", desc: "+70% de radio de recogida",
    category: "utility", rarity: "common", maxStacks: 4,
    apply: (s, n) => { s.magnet *= 1 + 0.7 * n; },
  }),
  ability({
    id: "greed", name: "Codicia", desc: "+35% de oro",
    category: "utility", rarity: "common", maxStacks: 4,
    apply: (s, n) => { s.goldMultiplier += 0.35 * n; },
  }),
  ability({
    id: "fortune", name: "Fortuna", desc: "+20% de suerte al elegir habilidades",
    category: "utility", rarity: "rare", maxStacks: 4,
    apply: (s, n) => { s.luck += 0.2 * n; },
  }),
  ability({
    id: "haggler", name: "Regateo", desc: "−20% de precio en la tienda",
    category: "utility", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.shopDiscount = Math.min(0.7, s.shopDiscount + 0.2 * n); },
  }),
  ability({
    id: "reroll", name: "Reintento", desc: "+1 reroll de recompensa",
    category: "utility", rarity: "rare", maxStacks: 5,
    apply: (s, n) => { s.rerolls += n; },
  }),
  ability({
    id: "wider_choice", name: "Abanico de Opciones", desc: "+1 opcion al elegir recompensa",
    category: "utility", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.choiceCount += n; },
  }),
  ability({
    id: "scavenger", name: "Scav", desc: "Los enemigos sueltan curacion de vez en cuando",
    category: "utility", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.scavenge = (s.scavenge ?? 0) + 0.05 * n; },
  }),
  ability({
    id: "gambler", name: "Jugador", desc: "+50% de suerte, −15% de oro",
    category: "utility", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.luck += 0.5 * n; s.goldMultiplier *= Math.pow(0.85, n); },
  }),
];

/* ------------------------------------------------------------------ *
 * 6. Summons and orbitals (10)
 * ------------------------------------------------------------------ */

const SUMMONS = [
  ability({
    id: "orb", name: "Orbe", desc: "Un orbe gira a tu alrededor y dana al contacto",
    category: "summon", rarity: "rare", maxStacks: 6, mutation: "orbit",
    apply: (s, n) => { s.orbs += n; s.orbDamage = Math.max(s.orbDamage, 8); },
  }),
  ability({
    id: "heavy_orb", name: "Orbe Pesado", desc: "Los orbes hacen el triple de dmg y giran mas lento",
    category: "summon", rarity: "epic", maxStacks: 2, requires: ["orb"],
    apply: (s, n) => { s.orbDamage *= 1 + 2 * n; s.orbSpeed = (s.orbSpeed ?? 1) * Math.pow(0.7, n); },
  }),
  ability({
    id: "drone", name: "Dron", desc: "Un dron te sigue y dispara por su cuenta",
    category: "summon", rarity: "epic", maxStacks: 4, mutation: "orbit",
    apply: (s, n) => { s.drones += n; s.damage *= 0.95; },
  }),
  ability({
    id: "turret_deploy", name: "Torreta", desc: "Despliega una torreta al entrar en cada sala",
    category: "summon", rarity: "epic", maxStacks: 3, mutation: "cannons",
    apply: (s, n) => { s.turrets += n; },
  }),
  ability({
    id: "collector_drone", name: "Dron Recolector",
    desc: "Un dron que patrulla y te trae el oro y la vida que dejes atras",
    category: "summon", rarity: "rare", maxStacks: 2, mutation: "orbit",
    apply: (s, n) => { s.collectors += n; },
  }),
  ability({
    id: "damage_aura", name: "Aura Ardiente", desc: "Dana continuamente a los enemigos cercanos",
    category: "summon", rarity: "rare", maxStacks: 4, mutation: "flame",
    apply: (s, n) => { s.auraRadius = Math.max(s.auraRadius, 52 + 10 * n); s.auraDamage += 6 * n; },
  }),
  ability({
    id: "wide_aura", name: "Aura Extensa", desc: "+60% de radio de aura",
    category: "summon", rarity: "rare", maxStacks: 3, requires: ["damage_aura"],
    apply: (s, n) => { s.auraRadius *= 1 + 0.6 * n; },
  }),
  ability({
    id: "nova", name: "Nova", desc: "Una onda expansiva periodica",
    category: "summon", rarity: "epic", maxStacks: 3, mutation: "corona",
    apply: (s, n) => { s.nova = (s.nova ?? 0) + n; },
  }),
  ability({
    id: "black_hole", name: "Agujero Negro", desc: "Atrae periodicamente a los enemigos hacia un punto",
    category: "summon", rarity: "epic", maxStacks: 2, mutation: "shadow",
    apply: (s, n) => { s.blackHole = (s.blackHole ?? 0) + n; },
  }),
  ability({
    id: "swarm_guard", name: "Enjambre Defensivo", desc: "Pequenos fragmentos interceptan proyectiles enemigos",
    category: "summon", rarity: "epic", maxStacks: 3, mutation: "orbit",
    apply: (s, n) => { s.interceptors = (s.interceptors ?? 0) + n; },
  }),
  ability({
    id: "clone", name: "Clon", desc: "Un doble tuyo copia tus disparos al 40% de dmg",
    category: "summon", rarity: "epic", maxStacks: 2, mutation: "double",
    apply: (s, n) => { s.clones = (s.clones ?? 0) + n; },
  }),
];

/* ------------------------------------------------------------------ *
 * 7. Mutations (10) — these exist to change the silhouette, and each carries an effect
 * ------------------------------------------------------------------ */

const MUTATIONS = [
  ability({
    id: "mut_spikes", name: "Puas", desc: "Espinas y perforacion",
    category: "mutation", rarity: "rare", maxStacks: 3, mutation: "spikes",
    apply: (s, n) => { s.thorns += 8 * n; s.pierce += n; },
  }),
  ability({
    id: "mut_eye", name: "Ojo Vigilante", desc: "Critico y alcance",
    category: "mutation", rarity: "rare", maxStacks: 3, mutation: "eye",
    apply: (s, n) => { s.critChance += 0.05 * n; s.range *= 1 + 0.1 * n; },
  }),
  ability({
    id: "mut_wings", name: "Alas", desc: "Velocidad y esquiva",
    category: "mutation", rarity: "rare", maxStacks: 3, mutation: "wings",
    apply: (s, n) => { s.speed *= 1 + 0.1 * n; s.dodge += 0.06 * n; },
  }),
  ability({
    id: "mut_core", name: "Nucleo Ardiente", desc: "Aura y cadena electrica",
    category: "mutation", rarity: "epic", maxStacks: 2, mutation: "core",
    apply: (s, n) => { s.auraRadius = Math.max(s.auraRadius, 48); s.auraDamage += 4 * n; s.chainCount += n; s.chainDamage = Math.max(s.chainDamage, 0.4); },
  }),
  ability({
    id: "mut_shell", name: "Caparazon", desc: "Armadura y vida",
    category: "mutation", rarity: "rare", maxStacks: 3, mutation: "shell",
    apply: (s, n) => { s.armor += 0.06 * n; s.maxHealth += 15 * n; },
  }),
  ability({
    id: "mut_crystal", name: "Cristal", desc: "Escarcha y dmg",
    category: "mutation", rarity: "rare", maxStacks: 3, mutation: "crystal",
    apply: (s, n) => { s.chill = Math.min(0.8, s.chill + 0.1 * n); s.damage *= 1 + 0.12 * n; },
  }),
  ability({
    id: "mut_shadow", name: "Sombra", desc: "Esquiva y velocidad, menos vida",
    category: "mutation", rarity: "epic", maxStacks: 2, mutation: "shadow",
    apply: (s, n) => { s.dodge += 0.1 * n; s.speed *= 1 + 0.08 * n; s.maxHealth *= Math.pow(0.92, n); },
  }),
  ability({
    id: "mut_tendrils", name: "Tentaculos", desc: "Veneno y robo de vida",
    category: "mutation", rarity: "epic", maxStacks: 2, mutation: "tendrils",
    apply: (s, n) => { s.poison += 2 * n; s.lifesteal += 0.01 * n; },
  }),
  ability({
    id: "mut_corona", name: "Corona", desc: "Nova y suerte",
    category: "mutation", rarity: "epic", maxStacks: 2, mutation: "corona",
    apply: (s, n) => { s.nova = (s.nova ?? 0) + n; s.luck += 0.15 * n; },
  }),
  ability({
    id: "mut_double", name: "Cuerpo Doble", desc: "Un clon y mas vida",
    category: "mutation", rarity: "epic", maxStacks: 1, mutation: "double",
    apply: (s) => { s.clones = (s.clones ?? 0) + 1; s.maxHealth += 20; },
  }),
];

/* ------------------------------------------------------------------ *
 * 8. Legendary weapon transforms (8) — single level, mutually exclusive
 * ------------------------------------------------------------------ */

const LEGENDARY = [
  ability({
    id: "wpn_shotgun", name: "Escopeta", desc: "Ocho perdigones en cono, mucho dmg de cerca",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "cannons",
    apply: (s) => {
      s.weapon = "shotgun";
      s.projectiles = 8; s.spread = 0.85; s.damage *= 0.42;
      s.fireRate *= 0.62; s.range *= 0.55; s.projectileSpeed *= 1.15;
    },
  }),
  ability({
    id: "wpn_sniper", name: "Francotirador", desc: "Un disparo lento, perforante y devastador",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "eye",
    apply: (s) => {
      s.weapon = "sniper";
      // Was damage x4.5 — trimmed alongside the other legendaries flagged in the same pass.
      s.damage *= 4.0; s.fireRate *= 0.3; s.range *= 1.8;
      s.projectileSpeed *= 2.2; s.pierce += 3; s.critChance += 0.15;
    },
  }),
  ability({
    id: "wpn_minigun", name: "Metralleta", desc: "Cadencia altisima con dispersion",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "cannons",
    apply: (s) => {
      s.weapon = "minigun";
      s.fireRate *= 3.4; s.damage *= 0.36; s.spread = Math.max(s.spread, 0.24);
      s.projectileSize *= 0.8;
    },
  }),
  ability({
    id: "wpn_laser", name: "Laser Continuo", desc: "Un haz constante que atraviesa todo",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "core",
    apply: (s) => {
      s.weapon = "laser";
      s.fireRate *= 6; s.damage *= 0.22; s.pierce += 99;
      s.projectileSpeed *= 2.6; s.projectileSize *= 0.7;
    },
  }),
  ability({
    id: "wpn_railgun", name: "Riel", desc: "Carga lenta, atraviesa la sala entera",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "crystal",
    apply: (s) => {
      s.weapon = "railgun";
      // Was damage x7, range x2.4 — the best DPS-per-risk ratio of any legendary: it clears a
      // whole line of the room from a safe distance with almost no downside beyond the slow
      // cadence. Trimmed on both axes so it stays a real room-clearer without also being the
      // safest way to play.
      s.damage *= 5.5; s.fireRate *= 0.2; s.pierce += 99;
      s.projectileSpeed *= 3; s.range *= 2; s.projectileSize += 3;
    },
  }),
  ability({
    id: "wpn_swarm", name: "Enjambre", desc: "Muchos proyectiles guiados y debiles",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "tendrils",
    apply: (s) => {
      s.weapon = "swarm";
      s.projectiles += 5; s.spread = 1.2; s.damage *= 0.4;
      s.homing = Math.max(s.homing, 0.75); s.projectileSpeed *= 0.8;
    },
  }),
  ability({
    id: "wpn_boomerang", name: "Hoja Retornante", desc: "Proyectiles grandes que van y vuelven",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "orbit",
    apply: (s) => {
      s.weapon = "boomerang";
      s.boomerang = true; s.pierce += 5; s.damage *= 1.6;
      s.fireRate *= 0.75; s.projectileSize += 3; s.projectileSpeed *= 0.85;
    },
  }),
  ability({
    id: "wpn_singularity", name: "Singularidad", desc: "Cada disparo deja un pozo gravitatorio",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "shadow",
    apply: (s) => {
      s.weapon = "singularity";
      s.damage *= 1.2; s.fireRate *= 0.7;
      s.explosionRadius = Math.max(s.explosionRadius, 58);
      s.explosionDamage += 14;
      s.blackHole = (s.blackHole ?? 0) + 1;
    },
  }),
  ability({
    id: "wpn_whip", name: "Latigo Giratorio", desc: "Barrido cuerpo a cuerpo de 360°",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "spikes",
    apply: (s) => {
      s.weapon = "whip";
      // Was damage x2.4 AND fireRate x1.6 together — a pure buff on both axes at once, with
      // the melee range cut being the only cost, and the game's auto-navigation keeps the
      // player close to targets anyway so that cost rarely bites. Fire rate trimmed back to a
      // real trade-off against the damage gain instead of stacking with it.
      s.range *= 0.3; s.damage *= 2.4; s.fireRate *= 1.15;
      s.spread = 1.6; s.pierce += 99; s.projectileSpeed *= 3; s.projectileSize += 4;
    },
  }),
  ability({
    id: "wpn_chain", name: "Cadena Electrica", desc: "Cada disparo salta entre varios enemigos",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "tendrils",
    apply: (s) => {
      s.weapon = "chain";
      s.chainCount += 5; s.chainDamage = Math.max(s.chainDamage, 0.6);
      s.damage *= 0.75; s.fireRate *= 1.1; s.range *= 0.9;
    },
  }),
  ability({
    id: "wpn_mine", name: "Mina Sismica", desc: "Cargas lentas que detonan en area al pasar cerca de un enemigo",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "shell",
    apply: (s) => {
      s.weapon = "mine";
      s.projectileSpeed *= 0.05; s.damage *= 0.6; s.fireRate *= 0.45; s.pierce += 1;
      s.explosionRadius = Math.max(s.explosionRadius, 80);
      s.explosionDamage += 55;
    },
  }),
  ability({
    id: "wpn_ricochet", name: "Perdigones Rebotantes", desc: "Se multiplican rebotando en las paredes",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "cannons",
    apply: (s) => {
      s.weapon = "ricochet";
      s.projectiles += 3; s.bounce += 8; s.spread = Math.max(s.spread, 0.5);
      s.damage *= 0.85; s.fireRate *= 0.9;
    },
  }),
  ability({
    id: "wpn_focus", name: "Lente de Precision", desc: "Cadencia menor, criticos devastadores",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "eye",
    apply: (s) => {
      s.weapon = "focus";
      s.critChance += 0.4; s.critMultiplier += 1.3;
      s.fireRate *= 0.75; s.range *= 1.3; s.damage *= 1.1;
    },
  }),
  ability({
    id: "wpn_barrage", name: "Bateria de Artilleria", desc: "Cada disparo dispara toda una salva detras",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "cannons",
    apply: (s) => {
      s.weapon = "barrage";
      s.burst += 5; s.echo += 3; s.damage *= 0.65; s.fireRate *= 0.55;
    },
  }),
  ability({
    id: "wpn_vampire", name: "Colmillo Sanguijuela", desc: "Roba vida con cada golpe",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "wings",
    apply: (s) => {
      s.weapon = "vampire";
      s.lifesteal += 0.3; s.damage *= 1.35; s.fireRate *= 0.85; s.projectileSpeed *= 1.1;
    },
  }),
  ability({
    id: "wpn_drones", name: "Enjambre de Drones", desc: "El disparo propio da paso a drones autonomos",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "orbit",
    apply: (s) => {
      s.weapon = "drones";
      s.drones += 4; s.damage *= 0.6; s.fireRate *= 0.5;
    },
  }),
  ability({
    id: "wpn_tracer", name: "Rayo Trazador", desc: "Disparos rapidos y debiles que persiguen sin fallar",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "eye",
    apply: (s) => {
      s.weapon = "tracer";
      s.homing = Math.max(s.homing, 1); s.pierce += 2;
      s.fireRate *= 2.4; s.damage *= 0.45; s.projectileSpeed *= 1.5;
    },
  }),
  ability({
    id: "wpn_thorns", name: "Corona de Espinas", desc: "Descargas radiales periodicas mas frecuentes",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "spikes",
    apply: (s) => {
      s.weapon = "thorns";
      s.nova += 3; s.damage *= 0.7; s.fireRate *= 0.8;
    },
  }),
  ability({
    id: "wpn_detonator", name: "Detonador en Cadena", desc: "Cada salto de la cadena tambien explota",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "core",
    apply: (s) => {
      s.weapon = "detonator";
      s.chainCount += 3; s.chainDamage = Math.max(s.chainDamage, 0.5);
      s.explosionRadius = Math.max(s.explosionRadius, 40); s.explosionDamage += 18;
      s.damage *= 0.7; s.fireRate *= 0.8;
    },
  }),
  ability({
    id: "wpn_fusion", name: "Cannon de Fusion", desc: "Un solo disparo colosal, carga lenta",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "core",
    apply: (s) => {
      s.weapon = "fusion";
      s.projectiles = 1; s.damage *= 6.5; s.pierce += 99;
      s.projectileSize += 6; s.fireRate *= 0.16; s.range *= 2.2;
    },
  }),
];

/* ------------------------------------------------------------------ *
 * 9. Arsenal (18) — the heavy weapons that run on their own cadence
 *
 * These deliberately do not touch the main gun's stats. They bolt a second weapon system onto
 * the build, so a rocket pod and a legendary transform are additive rather than a choice, and
 * a build can end up genuinely bristling instead of just having bigger numbers.
 * ------------------------------------------------------------------ */

const ARSENAL = [
  ability({
    id: "rocket_pod", name: "Lanzacohetes", desc: "Dispara cohetes guiados que estallan en area",
    category: "arsenal", rarity: "rare", maxStacks: 3, mutation: "cannons",
    apply: (s, n) => {
      // Capped one rocket short of its own stack count — three stacks used to mean three
      // rockets; now it tops out at two.
      s.rockets = Math.max(s.rockets, Math.min(n, 2));
      s.rocketDamage += 20 * n;
      s.rocketRadius = Math.max(s.rocketRadius, 52);
      // Balance pass: a flat, one-time tax on the main gun for opening this system at all —
      // it no longer costs nothing to run several arsenal systems bolted onto an untouched
      // main weapon. Same tax on mine_layer, beam_emitter and drone below, for the same
      // reason. Small enough that specialising in one system barely notices it.
      s.damage *= 0.95; s.fireRate *= 0.95;
    },
  }),
  ability({
    id: "rocket_salvo", name: "Salva Cerrada", desc: "+2 cohetes por andanada",
    category: "arsenal", rarity: "epic", maxStacks: 2, requires: ["rocket_pod"], mutation: "cannons",
    apply: (s, n) => { s.rockets += 2 * n; },
  }),
  ability({
    id: "rocket_warhead", name: "Ojiva Pesada", desc: "Cohetes con +80% de dmg y radio mayor",
    category: "arsenal", rarity: "rare", maxStacks: 3, requires: ["rocket_pod"],
    apply: (s, n) => { s.rocketDamage *= 1 + 0.8 * n; s.rocketRadius += 16 * n; },
  }),
  ability({
    id: "rocket_autoload", name: "Carga Automatica", desc: "Andanadas de cohetes un 40% mas seguidas",
    category: "arsenal", rarity: "rare", maxStacks: 3, requires: ["rocket_pod"],
    apply: (s, n) => { s.rocketRate *= Math.pow(0.6, n); },
  }),
  ability({
    id: "rocket_swarm", name: "Enjambre de Cohetes", desc: "Muchos cohetes peque y muy rapidos",
    category: "arsenal", rarity: "epic", maxStacks: 1, requires: ["rocket_pod"],
    apply: (s) => { s.rockets += 3; s.rocketDamage *= 0.55; s.rocketRate *= 0.45; },
  }),
  ability({
    id: "rocket_thermobaric", name: "Carga Termobarica", desc: "Radio de explosion enorme, cadencia menor",
    category: "arsenal", rarity: "epic", maxStacks: 2, requires: ["rocket_pod"], mutation: "flame",
    apply: (s, n) => { s.rocketRadius += 40 * n; s.rocketDamage *= 1 + 0.5 * n; s.rocketRate *= Math.pow(1.35, n); },
  }),
  ability({
    id: "mine_layer", name: "Sembradora", desc: "Deja minas de proximidad a tu paso",
    category: "arsenal", rarity: "rare", maxStacks: 3, mutation: "shell",
    apply: (s, n) => {
      s.mines = Math.max(s.mines, n + 1); s.mineDamage += 30 * n;
      s.damage *= 0.95; s.fireRate *= 0.95;
    },
  }),
  ability({
    id: "mine_heavy", name: "Carga Sismica", desc: "Las minas hacen mas del doble de dmg",
    category: "arsenal", rarity: "rare", maxStacks: 3, requires: ["mine_layer"],
    apply: (s, n) => { s.mineDamage *= 1 + 1.1 * n; },
  }),
  ability({
    id: "mine_field", name: "Campo Minado", desc: "+2 minas activas a la vez",
    category: "arsenal", rarity: "epic", maxStacks: 2, requires: ["mine_layer"],
    apply: (s, n) => { s.mines += 2 * n; },
  }),
  ability({
    id: "mine_caltrop", name: "Abrojos", desc: "Minas mas debiles pero muchisimas",
    category: "arsenal", rarity: "epic", maxStacks: 1, requires: ["mine_layer"],
    apply: (s) => { s.mines += 3; s.mineDamage *= 0.5; },
  }),
  ability({
    id: "beam_emitter", name: "Emisor de Haz", desc: "Un rayo laser barre la sala cada pocos segundos",
    category: "arsenal", rarity: "epic", maxStacks: 3, mutation: "core",
    apply: (s, n) => {
      s.beamDamage += 40 * n;
      s.beamTime = Math.max(s.beamTime, 1.3);
      s.beamWidth = Math.max(s.beamWidth, 5);
      s.damage *= 0.95; s.fireRate *= 0.95;
    },
  }),
  ability({
    id: "beam_focus", name: "Lente Focal", desc: "El haz hace un 70% mas de dmg",
    category: "arsenal", rarity: "rare", maxStacks: 3, requires: ["beam_emitter"],
    apply: (s, n) => { s.beamDamage *= 1 + 0.7 * n; },
  }),
  ability({
    id: "beam_wide", name: "Haz Ancho", desc: "Un rayo mucho mas grueso",
    category: "arsenal", rarity: "rare", maxStacks: 3, requires: ["beam_emitter"],
    apply: (s, n) => { s.beamWidth += 7 * n; },
  }),
  ability({
    id: "beam_sustained", name: "Haz Sostenido", desc: "El rayo dura mas y vuelve antes",
    category: "arsenal", rarity: "epic", maxStacks: 2, requires: ["beam_emitter"],
    apply: (s, n) => { s.beamTime += 0.9 * n; s.beamRate *= Math.pow(0.7, n); },
  }),
  ability({
    id: "beam_lance", name: "Lanza de Luz", desc: "Un haz finisimo y devastador",
    category: "arsenal", rarity: "epic", maxStacks: 1, requires: ["beam_emitter"], mutation: "crystal",
    apply: (s) => { s.beamDamage *= 2.4; s.beamWidth = Math.max(3, s.beamWidth * 0.4); },
  }),
  ability({
    id: "arsenal_link", name: "Enlace de Arsenal", desc: "Cohetes y minas, todo a la vez",
    category: "arsenal", rarity: "epic", maxStacks: 1,
    apply: (s) => {
      s.rockets = Math.max(s.rockets, 1); s.rocketDamage += 16; s.rocketRadius = Math.max(s.rocketRadius, 48);
      s.mines = Math.max(s.mines, 1); s.mineDamage += 26;
    },
  }),
  ability({
    id: "munitions", name: "Municion Mejorada", desc: "+35% de dmg a cohetes, minas y haz",
    category: "arsenal", rarity: "rare", maxStacks: 4,
    apply: (s, n) => {
      s.rocketDamage *= 1 + 0.35 * n;
      s.mineDamage *= 1 + 0.35 * n;
      s.beamDamage *= 1 + 0.35 * n;
    },
  }),
  ability({
    id: "demolition", name: "Demolicion", desc: "+50% de radio en toda explosion propia",
    category: "arsenal", rarity: "rare", maxStacks: 3, mutation: "flame",
    apply: (s, n) => {
      s.rocketRadius *= 1 + 0.5 * n;
      s.explosionRadius *= 1 + 0.5 * n;
      s.explosionDamage *= 1 + 0.3 * n;
    },
  }),
];

/* ------------------------------------------------------------------ *
 * 10. Panic buttons (16) — loud, limited, condition-triggered
 *
 * The unifying idea: none of these are always on. Each waits for a specific moment (a full
 * kill streak, a hit taken, a health threshold) and then pays out spectacularly. They exist so
 * that the worst moment of a run has a chance of becoming the best one.
 * ------------------------------------------------------------------ */

const PANIC = [
  ability({
    id: "star_core", name: "Nucleo Estelar", desc: "Cada 14 muertes te vuelves invencible y letal al contacto",
    category: "panic", rarity: "epic", maxStacks: 1, mutation: "corona",
    apply: (s) => {
      s.starKills = 14;
      s.starTime = 4;
      s.starDamage = 90;
      s.starSpeed = 1.3;
    },
  }),
  ability({
    id: "star_quick", name: "Ignicion Rapida", desc: "Necesitas 4 muertes menos para encenderte",
    category: "panic", rarity: "rare", maxStacks: 3, requires: ["star_core"],
    apply: (s, n) => { s.starKills = Math.max(4, s.starKills - 4 * n); },
  }),
  ability({
    id: "star_long", name: "Combustion Larga", desc: "+2 s de invencibilidad estelar",
    category: "panic", rarity: "rare", maxStacks: 3, requires: ["star_core"],
    apply: (s, n) => { s.starTime += 2 * n; },
  }),
  ability({
    id: "star_burn", name: "Estela Ardiente", desc: "El contacto estelar quema mucho mas",
    category: "panic", rarity: "epic", maxStacks: 2, requires: ["star_core"], mutation: "flame",
    apply: (s, n) => { s.starDamage *= 1 + 1.2 * n; },
  }),
  ability({
    id: "star_rush", name: "Embestida", desc: "Muchisima mas velocidad mientras brillas",
    category: "panic", rarity: "rare", maxStacks: 2, requires: ["star_core"], mutation: "wings",
    apply: (s, n) => { s.starSpeed += 0.35 * n; },
  }),
  ability({
    id: "deflector", name: "Deflector", desc: "Al recibir un golpe, rebotas las balas 2 s",
    category: "panic", rarity: "epic", maxStacks: 3, mutation: "orbit",
    apply: (s, n) => { s.reflectOnHit += 2 * n; },
  }),
  ability({
    id: "mirror_plating", name: "Blindaje Espejo", desc: "12% de las balas rebotan siempre",
    category: "panic", rarity: "epic", maxStacks: 4, mutation: "crystal",
    apply: (s, n) => { s.reflectChance += 0.12 * n; },
  }),
  ability({
    id: "return_to_sender", name: "Devuelto al Remitente", desc: "Las balas rebotadas hacen el triple de dmg",
    category: "panic", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.reflectDamage += 2 * n; },
  }),
  ability({
    id: "last_stand", name: "Ultima Linea", desc: "Al bajar del 35% de vida, cae un bombardeo. 1 uso",
    category: "panic", rarity: "epic", maxStacks: 3,
    apply: (s, n) => {
      s.bombardCharges += n;
      s.bombardThreshold = Math.max(s.bombardThreshold, 0.35);
      s.bombardShells = Math.max(s.bombardShells, 7);
    },
  }),
  ability({
    id: "carpet_bomb", name: "Alfombra de Bombas", desc: "+4 proyectiles por bombardeo",
    category: "panic", rarity: "rare", maxStacks: 3, requires: ["last_stand"],
    apply: (s, n) => { s.bombardShells += 4 * n; },
  }),
  ability({
    id: "early_warning", name: "Alerta Temprana", desc: "El bombardeo salta ya al 55% de vida",
    category: "panic", rarity: "rare", maxStacks: 1, requires: ["last_stand"],
    apply: (s) => { s.bombardThreshold = Math.max(s.bombardThreshold, 0.55); },
  }),
  ability({
    id: "overload_core", name: "Nucleo Sobrecargado", desc: "Acumulas parte del dmg y estalla al llenarse",
    category: "panic", rarity: "epic", maxStacks: 3, mutation: "core",
    apply: (s, n) => {
      s.overload += 0.18 * n;
      // The cap grows more slowly than the intake, so stacking makes it fire *more* often.
      s.overloadCap = Math.max(s.overloadCap, 260 + 90 * n);
    },
  }),
  ability({
    id: "hair_trigger", name: "Gatillo Sensible", desc: "La sobrecarga estalla con la mitad de carga",
    category: "panic", rarity: "rare", maxStacks: 2, requires: ["overload_core"],
    apply: (s, n) => { s.overloadCap *= Math.pow(0.55, n); },
  }),
  ability({
    id: "time_dilation", name: "Dilatacion Temporal", desc: "Los enemigos cercanos se mueven mas lento",
    category: "panic", rarity: "epic", maxStacks: 3, mutation: "shadow",
    apply: (s, n) => {
      s.timeWarpRadius = Math.max(s.timeWarpRadius, 96 + 18 * n);
      s.timeWarpStrength = Math.min(0.7, s.timeWarpStrength + 0.16 * n);
    },
  }),
  ability({
    id: "stasis_field", name: "Campo de Estasis", desc: "+70% de radio de dilatacion",
    category: "panic", rarity: "rare", maxStacks: 3, requires: ["time_dilation"],
    apply: (s, n) => { s.timeWarpRadius *= 1 + 0.7 * n; },
  }),
  ability({
    id: "phoenix", name: "Fenix", desc: "Revives con invencibilidad estelar en vez de simplemente revivir",
    category: "panic", rarity: "legendary", maxStacks: 1, requires: ["second_wind"], mutation: "corona",
    apply: (s) => {
      s.revives += 1;
      s.starKills = s.starKills > 0 ? Math.max(4, s.starKills - 4) : 10;
      s.starTime = Math.max(s.starTime, 5);
      s.starDamage = Math.max(s.starDamage, 110);
      s.starSpeed = Math.max(s.starSpeed, 1.35);
    },
  }),
];

/* ------------------------------------------------------------------ *
 * 11. Companions (8) — wingmen that arrive with the room and leave again
 * ------------------------------------------------------------------ */

const COMPANIONS = [
  ability({
    id: "wingman", name: "Escolta", desc: "Un aliado te acompana 14 s en cada sala",
    category: "companion", rarity: "epic", maxStacks: 3, mutation: "double",
    apply: (s, n) => {
      s.companions = Math.max(s.companions, n);
      s.companionTime = Math.max(s.companionTime, 14);
      s.companionDamage += 7 * n;
    },
  }),
  ability({
    id: "wing_squadron", name: "Escuadron", desc: "+2 escoltas por sala",
    category: "companion", rarity: "epic", maxStacks: 2, requires: ["wingman"],
    apply: (s, n) => { s.companions += 2 * n; },
  }),
  ability({
    id: "long_contract", name: "Contrato Largo", desc: "Las escoltas se quedan 10 s mas",
    category: "companion", rarity: "rare", maxStacks: 4, requires: ["wingman"],
    apply: (s, n) => { s.companionTime += 10 * n; },
  }),
  ability({
    id: "veteran_wing", name: "Escolta Veterana", desc: "Las escoltas hacen el doble de dmg",
    category: "companion", rarity: "epic", maxStacks: 3, requires: ["wingman"],
    apply: (s, n) => { s.companionDamage *= 1 + 1 * n; },
  }),
  ability({
    id: "permanent_wing", name: "Ala Permanente", desc: "Las escoltas ya no se marchan",
    category: "companion", rarity: "legendary", maxStacks: 1, requires: ["wingman"],
    apply: (s) => { s.companionTime = 9999; s.companionDamage *= 0.7; },
  }),
  ability({
    id: "mercenaries", name: "Mercenarios", desc: "Muchas escoltas, pero por poco tiempo",
    category: "companion", rarity: "epic", maxStacks: 1, requires: ["wingman"],
    apply: (s) => { s.companions += 3; s.companionTime = Math.max(5, s.companionTime * 0.45); },
  }),
  ability({
    id: "combined_arms", name: "Armas Combinadas", desc: "Una escolta, un dron y una torreta",
    category: "companion", rarity: "epic", maxStacks: 2, mutation: "orbit",
    apply: (s, n) => {
      s.companions = Math.max(s.companions, n);
      s.companionTime = Math.max(s.companionTime, 12);
      s.companionDamage += 5 * n;
      s.drones += n;
      s.turrets += n;
    },
  }),
  ability({
    id: "flight_school", name: "Academia de Vuelo", desc: "+40% de dmg a drones, clones y escoltas",
    category: "companion", rarity: "rare", maxStacks: 3,
    apply: (s, n) => {
      s.companionDamage *= 1 + 0.4 * n;
      // Drones and clones read the player's own damage, so this is where their share lands.
      s.damage *= 1 + 0.06 * n;
      s.orbDamage *= 1 + 0.4 * n;
    },
  }),
];

/* ------------------------------------------------------------------ *
 * 12. More offence (12)
 * ------------------------------------------------------------------ */

const OFFENSIVE_2 = [
  ability({
    id: "hollow_point", name: "Punta Hueca", desc: "+30% de dmg, −1 perforacion",
    category: "offense", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.damage *= 1 + 0.3 * n; s.pierce = Math.max(0, s.pierce - n); },
  }),
  ability({
    id: "opening_volley", name: "Andanada Inicial", desc: "+150% de dmg durante los primeros 20 s de cada sala",
    category: "offense", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.firstStrike = (s.firstStrike ?? 0) + 0.75 * n; s.damage *= 1 + 0.08 * n; },
  }),
  ability({
    id: "cold_blood", name: "Sangre Fria", desc: "+45% de dmg mientras tengas el escudo intacto",
    category: "offense", rarity: "rare", maxStacks: 3, requires: ["shield"],
    apply: (s, n) => { s.steady = (s.steady ?? 0) + 0.45 * n; s.shieldMax += 10 * n; },
  }),
  ability({
    id: "berserker", name: "Berserker", desc: "+25% de cadencia y dmg, pero pierdes armadura",
    category: "offense", rarity: "epic", maxStacks: 3,
    apply: (s, n) => { s.fireRate *= 1 + 0.25 * n; s.damage *= 1 + 0.25 * n; s.armor -= 0.08 * n; },
  }),
  ability({
    id: "precision", name: "Precision Quirurgica", desc: "+14% critico y +0,3 al multiplicador",
    category: "offense", rarity: "rare", maxStacks: 4, mutation: "eye",
    apply: (s, n) => { s.critChance += 0.14 * n; s.critMultiplier += 0.3 * n; },
  }),
  ability({
    id: "lucky_strike", name: "Golpe de Suerte", desc: "Los criticos explotan en un area peque",
    category: "offense", rarity: "epic", maxStacks: 2, requires: ["keen_eye"], mutation: "flame",
    apply: (s, n) => {
      s.explosionRadius = Math.max(s.explosionRadius, 30 + 10 * n);
      s.explosionDamage += 12 * n;
      s.critChance += 0.05 * n;
    },
  }),
  ability({
    id: "giant_slayer", name: "Mata Gigantes", desc: "+70% de dmg contra jefes y elites",
    category: "offense", rarity: "epic", maxStacks: 3,
    apply: (s, n) => { s.duelist = (s.duelist ?? 0) + 0.7 * n; },
  }),
  ability({
    id: "shrapnel", name: "Metralla", desc: "Cada muerte lanza esquirlas en todas direcciones",
    category: "offense", rarity: "rare", maxStacks: 3,
    apply: (s, n) => {
      s.explosionRadius = Math.max(s.explosionRadius, 36);
      s.explosionDamage += 9 * n;
      s.contagion = Math.max(s.contagion, 1);
    },
  }),
  ability({
    id: "focus_fire", name: "Fuego Concentrado", desc: "Cuanto mas cerca el objetivo, mas rapido disparas",
    category: "offense", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.pointBlank = (s.pointBlank ?? 0) + 0.3 * n; s.fireRate *= 1 + 0.1 * n; },
  }),
  ability({
    id: "war_machine", name: "Maquina de Guerra", desc: "+8% de dmg por cada arma pesada que lleves",
    category: "offense", rarity: "epic", maxStacks: 2,
    apply: (s, n) => {
      // Reads the sheet as it stands at this point in the acquisition order, which is exactly
      // the intent: it rewards a build that already committed to the heavy stuff.
      let systems = 0;
      if (s.rockets > 0) systems++;
      if (s.mines > 0) systems++;
      if (s.beamDamage > 0) systems++;
      if (s.turrets > 0) systems++;
      if (s.drones > 0) systems++;
      s.damage *= 1 + 0.08 * n * systems;
    },
  }),
  ability({
    id: "bloodlust", name: "Sed de Sangre", desc: "Cada muerte da cadencia acumulable durante mas tiempo",
    category: "offense", rarity: "rare", maxStacks: 4, requires: ["rage"],
    apply: (s, n) => { s.rage = (s.rage ?? 0) + 0.05 * n; s.fireRate *= 1 + 0.05 * n; },
  }),
  ability({
    id: "siege_mode", name: "Modo Asedio", desc: "Quieto disparas muchisimo mas, moviendote mucho menos",
    category: "offense", rarity: "epic", maxStacks: 2, excludes: ["momentum"],
    apply: (s, n) => { s.steady = (s.steady ?? 0) + 0.8 * n; s.speed *= Math.pow(0.88, n); },
  }),
];

/* ------------------------------------------------------------------ *
 * 13. More shot patterns (9)
 * ------------------------------------------------------------------ */

const PATTERNS_2 = [
  ability({
    id: "spiral_shot", name: "Espiral", desc: "Mas disparos laterales y diagonales",
    category: "pattern", rarity: "epic", maxStacks: 2, mutation: "corona",
    apply: (s, n) => { s.sideShots += n; s.diagonalShots += n; },
  }),
  ability({
    id: "full_circle", name: "Circulo Completo", desc: "Disparas en todas direcciones a la vez",
    category: "pattern", rarity: "epic", maxStacks: 1, requires: ["starburst"], mutation: "corona",
    apply: (s) => { s.backShots += 1; s.sideShots += 1; s.diagonalShots += 1; s.damage *= 0.85; },
  }),
  ability({
    id: "double_tap", name: "Doble Toque", desc: "+1 disparo por rafaga sin perder cadencia",
    category: "pattern", rarity: "epic", maxStacks: 3,
    apply: (s, n) => { s.burst += n; },
  }),
  ability({
    id: "long_echo", name: "Eco Prolongado", desc: "Los ecos hacen dmg completo",
    category: "pattern", rarity: "epic", maxStacks: 1, requires: ["echo_shot"],
    apply: (s) => { s.echo += 1; s.damage *= 1.15; },
  }),
  ability({
    id: "seeker_rounds", name: "Municion Buscadora", desc: "Guiado fuerte y +1 perforacion",
    category: "pattern", rarity: "epic", maxStacks: 2, mutation: "eye",
    apply: (s, n) => { s.homing = Math.min(0.95, s.homing + 0.35 * n); s.pierce += n; },
  }),
  ability({
    id: "wall_runner", name: "Corredor de Muros", desc: "+3 rebotes y los rebotes hacen mas dmg",
    category: "pattern", rarity: "rare", maxStacks: 3, requires: ["ricochet"],
    apply: (s, n) => { s.bounce += 3 * n; s.damage *= 1 + 0.12 * n; },
  }),
  ability({
    id: "railgun_rounds", name: "Municion de Riel", desc: "Proyectiles muchisimo mas rapidos y perforantes",
    category: "pattern", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.projectileSpeed *= 1 + 0.4 * n; s.pierce += n; },
  }),
  ability({
    id: "flak", name: "Fuego Antiaereo", desc: "Muchos proyectiles peque muy abiertos",
    category: "pattern", rarity: "epic", maxStacks: 2,
    apply: (s, n) => {
      s.projectiles += 2 * n;
      s.spread = Math.max(s.spread, 0.5);
      s.damage *= Math.pow(0.78, n);
      s.projectileSize = Math.max(1.5, s.projectileSize - 0.5 * n);
    },
  }),
  ability({
    id: "twin_link", name: "Cannons Gemelos", desc: "+1 proyectil y +1 disparo trasero",
    category: "pattern", rarity: "rare", maxStacks: 3, mutation: "cannons",
    apply: (s, n) => { s.projectiles += n; s.backShots += n; s.spread = Math.max(s.spread, 0.1 * s.projectiles); },
  }),
];

/* ------------------------------------------------------------------ *
 * 14. More elemental (9)
 * ------------------------------------------------------------------ */

const ELEMENTAL_2 = [
  ability({
    id: "napalm", name: "Napalm", desc: "Quemadura mucho mas fuerte y explosiones ardientes",
    category: "elemental", rarity: "epic", maxStacks: 3, requires: ["burn"], mutation: "flame",
    apply: (s, n) => { s.burn *= 1 + 0.9 * n; s.explosionDamage += 8 * n; s.explosionRadius = Math.max(s.explosionRadius, 34); },
  }),
  ability({
    id: "cryo_blast", name: "Estallido Criogenico", desc: "Congelas mas y los congelados reciben mas dmg",
    category: "elemental", rarity: "epic", maxStacks: 3, requires: ["frost"], mutation: "crystal",
    apply: (s, n) => { s.freezeChance += 0.1 * n; s.acid = (s.acid ?? 0) + 0.15 * n; },
  }),
  ability({
    id: "storm_caller", name: "Invocatormentas", desc: "Cadenas mucho mas largas y potentes",
    category: "elemental", rarity: "epic", maxStacks: 3, requires: ["chain_lightning"], mutation: "core",
    apply: (s, n) => { s.chainCount += 2 * n; s.chainDamage += 0.2 * n; },
  }),
  ability({
    id: "corrosion", name: "Corrosion", desc: "El acido tambien anula la armadura enemiga",
    category: "elemental", rarity: "rare", maxStacks: 3, requires: ["acid"], mutation: "tendrils",
    apply: (s, n) => { s.acid = (s.acid ?? 0) + 0.25 * n; s.poison += 1.5 * n; },
  }),
  ability({
    id: "virulence", name: "Virulencia", desc: "El veneno se propaga mucho mas lejos",
    category: "elemental", rarity: "epic", maxStacks: 2, requires: ["poison"], mutation: "tendrils",
    apply: (s, n) => { s.poison *= 1 + 0.6 * n; s.contagion = Math.max(s.contagion, 1); },
  }),
  ability({
    id: "hellfire", name: "Fuego Infernal", desc: "El aura arde muchisimo mas",
    category: "elemental", rarity: "epic", maxStacks: 3, requires: ["damage_aura"], mutation: "flame",
    apply: (s, n) => { s.auraDamage *= 1 + 0.9 * n; s.burn += 2 * n; },
  }),
  ability({
    id: "absolute_zero", name: "Cero Absoluto", desc: "Ralentizas al maximo a todo lo que tocas",
    category: "elemental", rarity: "epic", maxStacks: 1, requires: ["frost"], mutation: "crystal",
    apply: (s) => { s.chill = Math.min(0.8, s.chill + 0.35); s.timeWarpRadius = Math.max(s.timeWarpRadius, 80); s.timeWarpStrength = Math.max(s.timeWarpStrength, 0.2); },
  }),
  ability({
    id: "unstable_isotope", name: "Isotopo Inestable", desc: "Todo estado hace mas dmg, pero te quema a ti tambien",
    category: "elemental", rarity: "epic", maxStacks: 2,
    apply: (s, n) => {
      s.burn *= 1 + 0.5 * n;
      s.poison *= 1 + 0.5 * n;
      s.chainDamage *= 1 + 0.5 * n;
      s.selfDamage += 0.6 * n;
    },
  }),
  ability({
    id: "elemental_storm", name: "Tormenta Elemental", desc: "Un poco de todos los estados a la vez",
    category: "elemental", rarity: "rare", maxStacks: 3,
    apply: (s, n) => {
      s.burn += 2 * n;
      s.poison += 1.6 * n;
      s.chill = Math.min(0.8, s.chill + 0.08 * n);
      s.chainCount += n;
      s.chainDamage = Math.max(s.chainDamage, 0.4);
    },
  }),
];

/* ------------------------------------------------------------------ *
 * 15. More defence (11)
 * ------------------------------------------------------------------ */

const DEFENSIVE_2 = [
  ability({
    id: "hardpoint", name: "Punto Duro", desc: "+45 de escudo y recarga mas rapida",
    category: "defense", rarity: "rare", maxStacks: 4, mutation: "shell",
    apply: (s, n) => { s.shieldMax += 45 * n; s.shieldRecharge = Math.max(s.shieldRecharge, 6 + 2 * n); },
  }),
  ability({
    id: "overshield", name: "Sobreescudo", desc: "El escudo aguanta el doble pero tarda mas en volver",
    category: "defense", rarity: "epic", maxStacks: 2, requires: ["shield"],
    apply: (s, n) => { s.shieldMax *= 1 + 1 * n; s.shieldRecharge *= Math.pow(0.7, n); },
  }),
  ability({
    id: "nanobots", name: "Nanobots", desc: "+2,5 de vida por segundo",
    category: "defense", rarity: "rare", maxStacks: 4,
    apply: (s, n) => { s.regen += 2.5 * n; },
  }),
  ability({
    id: "field_medic", name: "Botiquin", desc: "Los enemigos sueltan curacion mucho mas a menudo",
    category: "defense", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.scavenge = (s.scavenge ?? 0) + 0.09 * n; },
  }),
  ability({
    id: "ablative", name: "Coraza Ablativa", desc: "+12% de armadura, pero te mueves algo peor",
    category: "defense", rarity: "rare", maxStacks: 4, mutation: "shell",
    apply: (s, n) => { s.armor += 0.12 * n; s.speed *= Math.pow(0.94, n); },
  }),
  ability({
    id: "ghost_step", name: "Paso Fantasma", desc: "+14% de esquiva y mas velocidad",
    category: "defense", rarity: "epic", maxStacks: 3, mutation: "shadow",
    apply: (s, n) => { s.dodge += 0.14 * n; s.speed *= 1 + 0.07 * n; },
  }),
  ability({
    id: "counterattack", name: "Contraataque", desc: "Al esquivar disparas una onda y rebotas balas 1 s",
    category: "defense", rarity: "epic", maxStacks: 2, requires: ["evasion"],
    apply: (s, n) => { s.dodgeBlast = true; s.reflectOnHit += 1 * n; },
  }),
  ability({
    id: "vampiric_field", name: "Campo Vampirico", desc: "El aura te cura parte de lo que quema",
    category: "defense", rarity: "epic", maxStacks: 3, requires: ["damage_aura"], mutation: "tendrils",
    apply: (s, n) => { s.lifesteal += 0.025 * n; s.auraDamage += 4 * n; },
  }),
  ability({
    id: "iron_will", name: "Voluntad de Hierro", desc: "+80 de vida maxima",
    category: "defense", rarity: "rare", maxStacks: 4,
    apply: (s, n) => { s.maxHealth += 80 * n; },
  }),
  ability({
    id: "guardian_swarm", name: "Enjambre Guardian", desc: "+2 interceptores que comen balas",
    category: "defense", rarity: "epic", maxStacks: 3, mutation: "orbit",
    apply: (s, n) => { s.interceptors = (s.interceptors ?? 0) + 2 * n; },
  }),
  ability({
    id: "immortal_frame", name: "Chasis Inmortal", desc: "Invulnerabilidad mucho mas larga tras cada golpe",
    category: "defense", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.invulnerability *= 1 + 0.8 * n; },
  }),
];

/* ------------------------------------------------------------------ *
 * 16. More utility (7)
 * ------------------------------------------------------------------ */

const UTILITY_2 = [
  ability({
    id: "prospector", name: "Prospector", desc: "+80% de oro y mas radio de recogida",
    category: "utility", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.goldMultiplier += 0.8 * n; s.magnet *= 1 + 0.3 * n; },
  }),
  ability({
    id: "war_chest", name: "Arcon de Guerra", desc: "Empiezas cada partida con mucho mas oro",
    category: "utility", rarity: "rare", maxStacks: 4,
    apply: (s, n) => { s.startingGold += 60 * n; },
  }),
  ability({
    id: "black_market", name: "Mercado Negro", desc: "Tienda mucho mas barata y una opcion mas",
    category: "utility", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.shopDiscount = Math.min(0.7, s.shopDiscount + 0.25 * n); s.choiceCount += n; },
  }),
  ability({
    id: "clairvoyance", name: "Clarividencia", desc: "Muchisima mas suerte al elegir",
    category: "utility", rarity: "epic", maxStacks: 3,
    apply: (s, n) => { s.luck += 0.4 * n; },
  }),
  ability({
    id: "second_chances", name: "Segundas Oportunidades", desc: "+2 rerolls de recompensa",
    category: "utility", rarity: "rare", maxStacks: 4,
    apply: (s, n) => { s.rerolls += 2 * n; },
  }),
  ability({
    id: "afterburner", name: "Postcombustion", desc: "+22% de velocidad de movimiento",
    category: "utility", rarity: "rare", maxStacks: 4, mutation: "wings",
    apply: (s, n) => { s.speed *= 1 + 0.22 * n; },
  }),
  ability({
    id: "salvage_rights", name: "Derecho de Salvamento", desc: "Oro, curacion y suerte, todo un poco mejor",
    category: "utility", rarity: "epic", maxStacks: 2,
    apply: (s, n) => {
      s.goldMultiplier += 0.3 * n;
      s.scavenge = (s.scavenge ?? 0) + 0.05 * n;
      s.luck += 0.15 * n;
      s.magnet *= 1 + 0.4 * n;
    },
  }),
];

/* ------------------------------------------------------------------ *
 * 17. New legendary transforms (10)
 * ------------------------------------------------------------------ */

const LEGENDARY_2 = [
  ability({
    id: "wpn_rocketeer", name: "Artillero", desc: "Cambias la pistola por un lanzacohetes completo",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "cannons",
    apply: (s) => {
      s.weapon = "rocketeer";
      s.rockets = Math.max(s.rockets, 4);
      s.rocketDamage += 46;
      s.rocketRadius = Math.max(s.rocketRadius, 72);
      s.rocketRate *= 0.4;
      s.damage *= 0.7; s.fireRate *= 0.7;
    },
  }),
  ability({
    id: "wpn_prism", name: "Prisma", desc: "Un haz laser permanente que barre sin parar",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "core",
    apply: (s) => {
      s.weapon = "prism";
      // Was beamDamage +130 and beamRate *= 0.3 — at BEAM_INTERVAL 3.4s that cooldown (about
      // 1s) was shorter than the beam's own 2.6s active time, so a fresh beam was already
      // up before the last one finished: a piercing, auto-tracking, hits-everything-in-line
      // weapon with no real downtime and no need to even move. Cooldown now runs longer than
      // the beam stays lit, so there is a real gap between sweeps, and the damage is trimmed
      // to match a weapon that still hits every enemy in the room for free.
      s.beamDamage += 95;
      s.beamTime = Math.max(s.beamTime, 2.6);
      s.beamWidth = Math.max(s.beamWidth, 8);
      s.beamRate *= 0.65;
      s.damage *= 0.7; s.fireRate *= 0.8;
    },
  }),
  ability({
    id: "wpn_starlord", name: "Mr Estelar", desc: "Te enciendes cada pocas muertes, casi sin parar",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "corona",
    apply: (s) => {
      s.weapon = "starlord";
      s.starKills = 6;
      s.starTime = 5;
      s.starDamage = 140;
      s.starSpeed = 1.45;
      s.damage *= 0.8;
    },
  }),
  ability({
    id: "wpn_bulwark", name: "Fortaleza", desc: "Rebotas casi todo, pero disparas despacio",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "shell",
    apply: (s) => {
      s.weapon = "bulwark";
      s.reflectChance += 0.55;
      s.reflectDamage += 2;
      s.reflectOnHit += 2.5;
      s.armor += 0.2;
      s.maxHealth *= 1.3;
      s.fireRate *= 0.6; s.speed *= 0.85;
    },
  }),
  ability({
    id: "wpn_admiral", name: "Almirante", desc: "Una escuadra permanente pelea por ti",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "double",
    apply: (s) => {
      s.weapon = "admiral";
      s.companions = Math.max(s.companions, 4);
      s.companionTime = 9999;
      s.companionDamage += 13;
      s.drones += 2;
      s.damage *= 0.7; s.fireRate *= 0.85;
    },
  }),
  ability({
    id: "wpn_minefield", name: "Sembrador", desc: "Dejas un rastro constante de minas potentisimas",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "shell",
    apply: (s) => {
      s.weapon = "minefield";
      s.mines = Math.max(s.mines, 6);
      s.mineDamage += 130;
      s.damage *= 0.75; s.speed *= 1.15;
    },
  }),
  ability({
    id: "wpn_doomsday", name: "Juicio Final", desc: "Bombardeos repetidos cada vez que te hieren de gravedad",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "flame",
    apply: (s) => {
      s.weapon = "doomsday";
      s.bombardCharges += 5;
      s.bombardThreshold = Math.max(s.bombardThreshold, 0.7);
      s.bombardShells = Math.max(s.bombardShells, 12);
      s.maxHealth *= 1.25;
      s.damage *= 0.85;
    },
  }),
  ability({
    id: "wpn_overlord", name: "Sobrecarga Total", desc: "Todo el dmg se acumula y estalla constantemente",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "core",
    apply: (s) => {
      s.weapon = "overlord";
      s.overload += 0.6;
      s.overloadCap = 240;
      s.damage *= 0.75; s.fireRate *= 1.25;
    },
  }),
  ability({
    id: "wpn_chronos", name: "Cronos", desc: "Todo a tu alrededor se mueve a camara lenta",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "shadow",
    apply: (s) => {
      s.weapon = "chronos";
      s.timeWarpRadius = Math.max(s.timeWarpRadius, 210);
      s.timeWarpStrength = Math.max(s.timeWarpStrength, 0.6);
      s.chill = Math.min(0.8, s.chill + 0.3);
      s.fireRate *= 1.2; s.damage *= 0.8;
    },
  }),
  ability({
    id: "wpn_arsenal", name: "Arsenal Completo", desc: "Cohetes, minas y haz al maximo, pistola minima",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "cannons",
    apply: (s) => {
      s.weapon = "arsenal";
      s.rockets = Math.max(s.rockets, 3); s.rocketDamage += 30; s.rocketRadius = Math.max(s.rocketRadius, 60);
      s.mines = Math.max(s.mines, 3); s.mineDamage += 55;
      s.beamDamage += 55; s.beamTime = Math.max(s.beamTime, 1.6); s.beamWidth = Math.max(s.beamWidth, 6);
      s.rocketRate *= 0.65; s.beamRate *= 0.65;
      s.damage *= 0.6; s.fireRate *= 0.7;
    },
  }),
  ability({
    id: "wpn_magnet", name: "Canon Magnetico", desc: "Cada impacto arrastra a los enemigos cercanos hacia el",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "tendrils",
    apply: (s) => {
      s.weapon = "magnet";
      s.damage *= 1.15; s.projectileSpeed *= 0.85; s.projectileSize *= 1.3;
      s.pullStrength = 220; s.pullRadius = 100;
    },
  }),
  ability({
    id: "wpn_vortex", name: "Vortice Anclado", desc: "Cada impacto abre un pozo gravitatorio que arrastra y daña",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "shadow",
    apply: (s) => {
      s.weapon = "vortex";
      s.damage *= 0.85; s.fireRate *= 0.55; s.projectileSpeed *= 0.7;
      s.vortexRadius = 90; s.vortexDuration = 3.2;
    },
  }),
  ability({
    id: "wpn_comet", name: "Estrella Fugaz", desc: "El proyectil crece en tamaño y dmg cuanto mas vuela",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "corona",
    apply: (s) => {
      s.weapon = "comet";
      s.damage *= 0.7; s.fireRate *= 0.6; s.range *= 1.4; s.projectileSize *= 1.2;
      s.cometGrowth = 1;
    },
  }),
  ability({
    id: "wpn_flamethrower", name: "Lanzallamas", desc: "Cono corto y continuo de fuego, quema todo lo que toca",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "flame",
    apply: (s) => {
      s.weapon = "flamethrower";
      s.fireRate = Math.max(s.fireRate, 11);
      s.damage *= 0.16; s.range = 130;
      s.burn = Math.max(s.burn, s.damage * 0.6);
    },
  }),
  ability({
    id: "wpn_beacon", name: "Baliza Orbital", desc: "Marca al enemigo mas cercano y llama un bombardeo periodico",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "core",
    apply: (s) => {
      s.weapon = "beacon";
      s.fireRate = 0.05; s.damage *= 0.3;
      s.beaconRate = 1;
    },
  }),
];

/* ------------------------------------------------------------------ *
 * 11b. Overcharge (30) — the second level for a weapon transform already owned.
 *
 * A legendary is maxStacks:1 and, once owned, hasWeaponTransform() removes every other
 * legendary from the pool outright (see rollChoices() in game/abilities.js) — so meeting the
 * same weapon card a second time used to mean nothing at all, and meeting a *different* one
 * meant nothing could ever be done with it either. These give the repeat encounter a real
 * prize: one Mk. II per weapon, gated by `requires` on its own base id so it only ever enters
 * the pool once that weapon is actually equipped, deliberately kept off the "legendary"
 * category so hasWeaponTransform()'s own exclusion never touches it.
 *
 * Each one pushes further into what its base already traded for — the same stats the original
 * touched, not a new mechanic bolted on — plus a flat damage bump, since a weapon this deep
 * into its own build has earned the raw number too. `rarity: "legendary"` on purpose: this is
 * still the loudest card the reward screen can deal, just a different way of being one.
 * ------------------------------------------------------------------ */

const OVERCHARGE = [
  ability({
    id: "wpn_shotgun_mk2", name: "Escopeta Mk. II", desc: "Diez perdigones, +25% de dmg",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_shotgun"], mutation: "cannons",
    apply: (s) => { s.projectiles += 2; s.damage *= 1.25; s.fireRate *= 1.1; },
  }),
  ability({
    id: "wpn_sniper_mk2", name: "Francotirador Mk. II", desc: "+60% de dmg, +2 de perforacion",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_sniper"], mutation: "eye",
    apply: (s) => { s.damage *= 1.6; s.pierce += 2; s.critChance += 0.08; },
  }),
  ability({
    id: "wpn_minigun_mk2", name: "Metralleta Mk. II", desc: "+50% de cadencia, +25% de dmg",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_minigun"], mutation: "cannons",
    apply: (s) => { s.fireRate *= 1.5; s.damage *= 1.25; },
  }),
  ability({
    id: "wpn_laser_mk2", name: "Laser Continuo Mk. II", desc: "+80% de dmg, proyectil mas ancho",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_laser"], mutation: "core",
    apply: (s) => { s.damage *= 1.8; s.projectileSize += 1.2; },
  }),
  ability({
    id: "wpn_railgun_mk2", name: "Riel Mk. II", desc: "+40% de dmg, +30% de velocidad de carga",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_railgun"], mutation: "crystal",
    apply: (s) => { s.damage *= 1.4; s.fireRate *= 1.3; },
  }),
  ability({
    id: "wpn_swarm_mk2", name: "Enjambre Mk. II", desc: "+4 proyectiles, +25% de dmg",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_swarm"], mutation: "tendrils",
    apply: (s) => { s.projectiles += 4; s.damage *= 1.25; s.homing = Math.max(s.homing, 0.9); },
  }),
  ability({
    id: "wpn_boomerang_mk2", name: "Hoja Retornante Mk. II", desc: "+3 de perforacion, +30% de dmg",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_boomerang"], mutation: "orbit",
    apply: (s) => { s.pierce += 3; s.damage *= 1.3; s.fireRate *= 1.15; },
  }),
  ability({
    id: "wpn_singularity_mk2", name: "Singularidad Mk. II", desc: "Pozos mas grandes, +25% de dmg",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_singularity"], mutation: "shadow",
    apply: (s) => {
      s.explosionRadius = Math.max(s.explosionRadius, 78);
      s.explosionDamage += 10; s.damage *= 1.25;
    },
  }),
  ability({
    id: "wpn_whip_mk2", name: "Latigo Giratorio Mk. II", desc: "+40% de dmg, mas alcance de barrido",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_whip"], mutation: "spikes",
    apply: (s) => { s.damage *= 1.4; s.range *= 1.2; },
  }),
  ability({
    id: "wpn_chain_mk2", name: "Cadena Electrica Mk. II", desc: "+3 saltos, +25% de dmg",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_chain"], mutation: "tendrils",
    apply: (s) => { s.chainCount += 3; s.chainDamage = Math.max(s.chainDamage, 0.75); s.damage *= 1.25; },
  }),
  ability({
    id: "wpn_mine_mk2", name: "Mina Sismica Mk. II", desc: "Radio y dmg de explosion mayores",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_mine"], mutation: "shell",
    apply: (s) => {
      s.explosionRadius = Math.max(s.explosionRadius, 105);
      s.explosionDamage += 35; s.fireRate *= 1.25;
    },
  }),
  ability({
    id: "wpn_ricochet_mk2", name: "Perdigones Rebotantes Mk. II", desc: "+2 proyectiles, +6 rebotes",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_ricochet"], mutation: "cannons",
    apply: (s) => { s.projectiles += 2; s.bounce += 6; s.damage *= 1.25; },
  }),
  ability({
    id: "wpn_focus_mk2", name: "Lente de Precision Mk. II", desc: "+20% critico, +0,6 al multiplicador",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_focus"], mutation: "eye",
    apply: (s) => { s.critChance += 0.2; s.critMultiplier += 0.6; s.damage *= 1.2; },
  }),
  ability({
    id: "wpn_barrage_mk2", name: "Bateria de Artilleria Mk. II", desc: "+3 de salva, +2 de eco",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_barrage"], mutation: "cannons",
    apply: (s) => { s.burst += 3; s.echo += 2; s.damage *= 1.25; },
  }),
  ability({
    id: "wpn_vampire_mk2", name: "Colmillo Sanguijuela Mk. II", desc: "+20% de robo de vida, +25% de dmg",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_vampire"], mutation: "wings",
    apply: (s) => { s.lifesteal += 0.2; s.damage *= 1.25; },
  }),
  ability({
    id: "wpn_drones_mk2", name: "Enjambre de Drones Mk. II", desc: "+3 drones, +25% de dmg",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_drones"], mutation: "orbit",
    apply: (s) => { s.drones += 3; s.damage *= 1.25; },
  }),
  ability({
    id: "wpn_tracer_mk2", name: "Rayo Trazador Mk. II", desc: "+50% de cadencia, +25% de dmg",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_tracer"], mutation: "eye",
    apply: (s) => { s.fireRate *= 1.5; s.damage *= 1.25; },
  }),
  ability({
    id: "wpn_thorns_mk2", name: "Corona de Espinas Mk. II", desc: "+2 descargas, +25% de dmg",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_thorns"], mutation: "spikes",
    apply: (s) => { s.nova += 2; s.damage *= 1.25; },
  }),
  ability({
    id: "wpn_detonator_mk2", name: "Detonador en Cadena Mk. II", desc: "+2 saltos, mas radio de explosion",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_detonator"], mutation: "core",
    apply: (s) => {
      s.chainCount += 2; s.explosionRadius = Math.max(s.explosionRadius, 58);
      s.explosionDamage += 12; s.damage *= 1.2;
    },
  }),
  ability({
    id: "wpn_fusion_mk2", name: "Cannon de Fusion Mk. II", desc: "+40% de dmg, +40% de velocidad de carga",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_fusion"], mutation: "core",
    apply: (s) => { s.damage *= 1.4; s.fireRate *= 1.4; },
  }),
  ability({
    id: "wpn_rocketeer_mk2", name: "Artillero Mk. II", desc: "+2 cohetes, mas dmg y radio",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_rocketeer"], mutation: "cannons",
    apply: (s) => {
      s.rockets = Math.max(s.rockets, 6); s.rocketDamage += 20;
      s.rocketRadius = Math.max(s.rocketRadius, 88); s.rocketRate *= 1.3;
    },
  }),
  ability({
    id: "wpn_prism_mk2", name: "Prisma Mk. II", desc: "Haz mas ancho, +40% de dmg",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_prism"], mutation: "core",
    apply: (s) => { s.beamDamage += 40; s.beamWidth = Math.max(s.beamWidth, 12); s.beamRate *= 1.2; },
  }),
  ability({
    id: "wpn_starlord_mk2", name: "Mr Estelar Mk. II", desc: "Se enciende antes, arde mas fuerte",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_starlord"], mutation: "corona",
    apply: (s) => { s.starKills = Math.max(2, s.starKills - 2); s.starDamage += 45; s.starTime += 1.5; },
  }),
  ability({
    id: "wpn_bulwark_mk2", name: "Fortaleza Mk. II", desc: "+20% de reflejo, +25% de dmg reflejado",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_bulwark"], mutation: "shell",
    apply: (s) => { s.reflectChance += 0.2; s.reflectDamage += 1; s.armor += 0.08; },
  }),
  ability({
    id: "wpn_admiral_mk2", name: "Almirante Mk. II", desc: "+2 naves de escuadra, +25% de su dmg",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_admiral"], mutation: "double",
    apply: (s) => { s.companions = Math.max(s.companions, 6); s.companionDamage *= 1.25; },
  }),
  ability({
    id: "wpn_minefield_mk2", name: "Sembrador Mk. II", desc: "+3 minas activas, +30% de su dmg",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_minefield"], mutation: "shell",
    apply: (s) => { s.mines = Math.max(s.mines, 9); s.mineDamage *= 1.3; },
  }),
  ability({
    id: "wpn_doomsday_mk2", name: "Juicio Final Mk. II", desc: "+3 cargas, dispara mas bajo el umbral",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_doomsday"], mutation: "flame",
    apply: (s) => {
      s.bombardCharges += 3; s.bombardThreshold = Math.min(0.95, s.bombardThreshold + 0.1);
      s.bombardShells += 4;
    },
  }),
  ability({
    id: "wpn_overlord_mk2", name: "Sobrecarga Total Mk. II", desc: "Acumula y estalla mas fuerte",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_overlord"], mutation: "core",
    apply: (s) => { s.overload += 0.35; s.overloadCap += 80; },
  }),
  ability({
    id: "wpn_chronos_mk2", name: "Cronos Mk. II", desc: "Mas alcance y fuerza de ralentizacion",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_chronos"], mutation: "shadow",
    apply: (s) => {
      s.timeWarpRadius += 70; s.timeWarpStrength = Math.min(0.85, s.timeWarpStrength + 0.15);
      s.chill = Math.min(0.9, s.chill + 0.15);
    },
  }),
  ability({
    id: "wpn_arsenal_mk2", name: "Arsenal Completo Mk. II", desc: "Cohetes, minas y haz aun mas fuertes",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_arsenal"], mutation: "cannons",
    apply: (s) => {
      s.rocketDamage += 18; s.mineDamage += 30; s.beamDamage += 25;
      s.rocketRate *= 1.2; s.beamRate *= 1.2;
    },
  }),
  ability({
    id: "wpn_magnet_mk2", name: "Canon Magnetico Mk. II", desc: "Tirón mas fuerte y de mayor alcance",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_magnet"], mutation: "tendrils",
    apply: (s) => { s.damage *= 1.3; s.projectileSize *= 1.2; s.pullStrength *= 1.35; s.pullRadius *= 1.25; },
  }),
  ability({
    id: "wpn_vortex_mk2", name: "Vortice Anclado Mk. II", desc: "Pozos mas grandes y duraderos",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_vortex"], mutation: "shadow",
    apply: (s) => { s.damage *= 1.35; s.fireRate *= 1.15; s.vortexRadius *= 1.3; s.vortexDuration *= 1.3; },
  }),
  ability({
    id: "wpn_comet_mk2", name: "Estrella Fugaz Mk. II", desc: "Crece aun mas rapido, mas dmg base",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_comet"], mutation: "corona",
    apply: (s) => { s.damage *= 1.4; s.range *= 1.2; s.cometGrowth *= 1.5; },
  }),
  ability({
    id: "wpn_flamethrower_mk2", name: "Lanzallamas Mk. II", desc: "Cono mas largo, quemadura mas fuerte",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_flamethrower"], mutation: "flame",
    apply: (s) => { s.damage *= 1.5; s.range += 30; s.burn *= 1.4; },
  }),
  ability({
    id: "wpn_beacon_mk2", name: "Baliza Orbital Mk. II", desc: "Marca mas a menudo, +30% de dmg del impacto",
    category: "overcharge", rarity: "legendary", maxStacks: 1, requires: ["wpn_beacon"], mutation: "core",
    apply: (s) => { s.beaconRate *= 0.65; s.damage *= 1.3; },
  }),
];

/* ------------------------------------------------------------------ *
 * 11c. Synergy support (10) — a second, smaller tier of upgrade for each of the five new
 * weapons, same requires-gated shape as the Mk. IIs above but not exclusive with them: a
 * weapon can pick up both its Mk. II and one or two of these, since none of them touch the
 * same fields the Mk. II already claimed.
 * ------------------------------------------------------------------ */

const WEAPON_SYNERGY = [
  ability({
    id: "magnet_reach", name: "Campo Magnetico Extendido", desc: "+40% de alcance del tiron",
    category: "overcharge", rarity: "rare", maxStacks: 2, requires: ["wpn_magnet"], mutation: "tendrils",
    apply: (s, n) => { s.pullRadius *= 1 + 0.4 * n; },
  }),
  ability({
    id: "magnet_cluster", name: "Nucleo de Aglomeracion", desc: "Tiron mucho mas fuerte, +15% de dmg",
    category: "overcharge", rarity: "epic", maxStacks: 1, requires: ["wpn_magnet"], mutation: "tendrils",
    apply: (s) => { s.pullStrength *= 1.5; s.damage *= 1.15; },
  }),
  ability({
    id: "vortex_lingering", name: "Anclaje Prolongado", desc: "Los pozos duran +35% mas",
    category: "overcharge", rarity: "rare", maxStacks: 2, requires: ["wpn_vortex"], mutation: "shadow",
    apply: (s, n) => { s.vortexDuration *= 1 + 0.35 * n; },
  }),
  ability({
    id: "vortex_wide", name: "Horizonte de Sucesos", desc: "Pozos un 30% mas grandes",
    category: "overcharge", rarity: "epic", maxStacks: 1, requires: ["wpn_vortex"], mutation: "shadow",
    apply: (s) => { s.vortexRadius *= 1.3; },
  }),
  ability({
    id: "comet_swift", name: "Cola Ligera", desc: "+30% de cadencia de Estrella Fugaz",
    category: "overcharge", rarity: "rare", maxStacks: 2, requires: ["wpn_comet"], mutation: "corona",
    apply: (s, n) => { s.fireRate *= 1 + 0.3 * n; },
  }),
  ability({
    id: "comet_heavy", name: "Nucleo Denso Estelar", desc: "Crece mucho mas rapido en vuelo",
    category: "overcharge", rarity: "epic", maxStacks: 1, requires: ["wpn_comet"], mutation: "corona",
    apply: (s) => { s.cometGrowth *= 1.6; s.projectileSize *= 1.15; },
  }),
  ability({
    id: "flame_reach", name: "Boquilla Larga", desc: "+25 de alcance del cono de fuego",
    category: "overcharge", rarity: "rare", maxStacks: 2, requires: ["wpn_flamethrower"], mutation: "flame",
    apply: (s, n) => { s.range += 25 * n; },
  }),
  ability({
    id: "flame_wildfire", name: "Fuego Salvaje", desc: "+50% de quemadura, +30% de dmg",
    category: "overcharge", rarity: "epic", maxStacks: 1, requires: ["wpn_flamethrower"], mutation: "flame",
    apply: (s) => { s.burn *= 1.5; s.damage *= 1.3; },
  }),
  ability({
    id: "beacon_focus", name: "Enlace Prioritario", desc: "Marca un 20% mas a menudo",
    category: "overcharge", rarity: "rare", maxStacks: 2, requires: ["wpn_beacon"], mutation: "core",
    apply: (s, n) => { s.beaconRate *= Math.pow(0.8, n); },
  }),
  ability({
    id: "beacon_devastation", name: "Ojiva Pesada Orbital", desc: "+40% de dmg del impacto marcado",
    category: "overcharge", rarity: "epic", maxStacks: 1, requires: ["wpn_beacon"], mutation: "core",
    apply: (s) => { s.damage *= 1.4; },
  }),
];

/* ------------------------------------------------------------------ *
 * 11d. General synergy (40) — a second wave across the existing stat sheet, same shape as the
 * OFFENSIVE_2/PATTERNS_2/etc. "second tier" sections above: nothing here needs new engine
 * code, every field already has a real call site somewhere in the game, this just reaches
 * fields that had at most one card touching them before.
 * ------------------------------------------------------------------ */

const GENERAL_SYNERGY = [
  // --- Common (6) ---
  ability({
    id: "reflexes", name: "Reflejos", desc: "+4% de esquiva",
    category: "defense", rarity: "common", maxStacks: 4,
    apply: (s, n) => { s.dodge += 0.04 * n; },
  }),
  ability({
    id: "steady_aim_2", name: "Punteria Estable", desc: "+5% de prob. de critico",
    category: "offense", rarity: "common", maxStacks: 4,
    apply: (s, n) => { s.critChance += 0.05 * n; },
  }),
  ability({
    id: "light_plating", name: "Blindaje Ligero", desc: "+6% de armadura",
    category: "defense", rarity: "common", maxStacks: 4,
    apply: (s, n) => { s.armor += 0.06 * n; },
  }),
  ability({
    id: "robustness", name: "Robustez", desc: "+8% de vida maxima",
    category: "defense", rarity: "common", maxStacks: 5,
    apply: (s, n) => { s.maxHealth *= 1 + 0.08 * n; },
  }),
  ability({
    id: "initial_thrust", name: "Impulso Inicial", desc: "+12% de velocidad de proyectil",
    category: "offense", rarity: "common", maxStacks: 4,
    apply: (s, n) => { s.projectileSpeed *= 1 + 0.12 * n; },
  }),
  ability({
    id: "deep_pockets", name: "Bolsillos Grandes", desc: "+15 de oro inicial",
    category: "utility", rarity: "common", maxStacks: 3,
    apply: (s, n) => { s.startingGold += 15 * n; },
  }),

  // --- Rare (16) ---
  ability({
    id: "residual_discharge", name: "Descarga Residual", desc: "+1 salto de cadena, +15% de su dmg",
    category: "elemental", rarity: "rare", maxStacks: 2,
    apply: (s, n) => { s.chainCount += n; s.chainDamage += 0.15 * n; },
  }),
  ability({
    id: "thorn_skin", name: "Piel de Espinas", desc: "+30% de espinas",
    category: "defense", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.thorns += 0.3 * n; },
  }),
  ability({
    id: "chain_reaction", name: "Reaccion en Cadena", desc: "Los estados se contagian mas lejos",
    category: "elemental", rarity: "rare", maxStacks: 2,
    apply: (s, n) => { s.contagion += n; },
  }),
  ability({
    id: "progressive_freeze", name: "Congelacion Progresiva", desc: "+15% de frio, +5% de prob. de congelar",
    category: "elemental", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.chill = Math.min(0.8, s.chill + 0.15 * n); s.freezeChance += 0.05 * n; },
  }),
  ability({
    id: "corrosive_core", name: "Nucleo Corrosivo", desc: "+20% de vulnerabilidad por acido",
    category: "elemental", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.acid += 0.2 * n; },
  }),
  ability({
    id: "light_escort", name: "Escolta Ligera", desc: "+1 dron de combate",
    category: "summon", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.drones += n; },
  }),
  ability({
    id: "support_turret", name: "Torreta de Apoyo", desc: "+1 torreta propia",
    category: "summon", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.turrets += n; },
  }),
  ability({
    id: "personal_interceptor", name: "Interceptor Personal", desc: "+1 interceptor de proyectiles",
    category: "summon", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.interceptors += n; },
  }),
  ability({
    id: "partial_clone", name: "Clon Parcial", desc: "+1 clon fantasma que dispara contigo",
    category: "summon", rarity: "rare", maxStacks: 2,
    apply: (s, n) => { s.clones += n; },
  }),
  ability({
    id: "tracker_drone", name: "Dron Rastreador", desc: "+2 de alcance efectivo de recogida",
    category: "utility", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.collectors += 2 * n; },
  }),
  ability({
    id: "periodic_pulse", name: "Pulso Periodico", desc: "+1 onda de choque periodica",
    category: "elemental", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.nova += n; },
  }),
  ability({
    id: "minor_well", name: "Pozo Menor", desc: "+1 pozo gravitatorio periodico",
    category: "elemental", rarity: "rare", maxStacks: 2,
    apply: (s, n) => { s.blackHole += n; },
  }),
  ability({
    id: "contact_aura", name: "Aura de Contacto", desc: "+40 de radio de aura, +8 de su dmg",
    category: "elemental", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.auraRadius += 40 * n; s.auraDamage += 8 * n; },
  }),
  ability({
    id: "explorer_luck", name: "Suerte del Explorador", desc: "+15% de suerte, +10% de oro",
    category: "utility", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.luck += 0.15 * n; s.goldMultiplier *= 1 + 0.1 * n; },
  }),
  ability({
    id: "haggler_2", name: "Comerciante", desc: "+15% de descuento en tiendas",
    category: "utility", rarity: "rare", maxStacks: 2,
    apply: (s, n) => { s.shopDiscount = Math.min(0.6, s.shopDiscount + 0.15 * n); },
  }),
  ability({
    id: "second_look", name: "Repeticion", desc: "+1 repeticion de eleccion",
    category: "utility", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.rerolls += n; },
  }),

  // --- Epic (18) ---
  ability({
    id: "cold_executioner", name: "Verdugo Frio", desc: "+8% de umbral de ejecucion, +10% de dmg",
    category: "offense", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.executeThreshold += 0.08 * n; s.damage *= 1 + 0.1 * n; },
  }),
  ability({
    id: "partial_rebirth", name: "Renacer Parcial", desc: "+1 resurreccion",
    category: "defense", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.revives += n; },
  }),
  ability({
    id: "stolen_vitality", name: "Vitalidad Robada", desc: "+6% de robo de vida, +1% de regen",
    category: "defense", rarity: "epic", maxStacks: 3,
    apply: (s, n) => { s.lifesteal += 0.06 * n; s.regen += 0.01 * n; },
  }),
  ability({
    id: "reactive_shield", name: "Escudo Reactivo", desc: "+25 de escudo, +3 de su recarga",
    category: "defense", rarity: "epic", maxStacks: 3,
    apply: (s, n) => { s.shieldMax += 25 * n; s.shieldRecharge += 3 * n; },
  }),
  ability({
    id: "shield_burst_2", name: "Explosion de Escudo", desc: "El escudo roto detona, +15 de escudo",
    category: "defense", rarity: "epic", maxStacks: 1,
    apply: (s) => { s.shieldBurst = true; s.shieldMax += 15; },
  }),
  ability({
    id: "dodge_blast_2", name: "Esquiva Explosiva", desc: "Esquivar detona, +8% de esquiva",
    category: "defense", rarity: "epic", maxStacks: 1,
    apply: (s) => { s.dodgeBlast = true; s.dodge += 0.08; },
  }),
  ability({
    id: "growing_fury", name: "Furia Creciente", desc: "+25% de dmg por furia acumulada",
    category: "offense", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.rage += 0.25 * n; },
  }),
  ability({
    id: "firm_stance", name: "Paso Firme", desc: "+30% de dmg parado quieto",
    category: "offense", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.steady += 0.3 * n; },
  }),
  ability({
    id: "constant_drive", name: "Impulso Constante", desc: "+30% de dmg en movimiento",
    category: "offense", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.momentum += 0.3 * n; },
  }),
  ability({
    id: "sight_picture", name: "Punto de Mira", desc: "+35% de dmg a larga distancia",
    category: "offense", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.marksman += 0.35 * n; },
  }),
  ability({
    id: "frontal_clash", name: "Choque Frontal", desc: "+35% de dmg a bocajarro",
    category: "offense", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.pointBlank += 0.35 * n; },
  }),
  ability({
    id: "absolute_coldblood", name: "Sangre Fria Absoluta", desc: "+40% de dmg con poca vida",
    category: "offense", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.adrenaline += 0.4 * n; },
  }),
  ability({
    id: "hostile_crowd", name: "Multitud Hostil", desc: "+5% de dmg por enemigo vivo en sala",
    category: "offense", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.crowdDamage += 0.05 * n; },
  }),
  ability({
    id: "duel_to_death", name: "Duelo a Muerte", desc: "+50% de dmg contra el ultimo enemigo",
    category: "offense", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.duelist += 0.5 * n; },
  }),
  ability({
    id: "opening_strike", name: "Primer Impacto", desc: "+30% de dmg a enemigos a vida llena",
    category: "offense", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.firstStrike += 0.3 * n; },
  }),
  ability({
    id: "mercy_strike", name: "Golpe de Gracia", desc: "+40% de dmg a enemigos casi muertos",
    category: "offense", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.finisher += 0.4 * n; },
  }),
  ability({
    id: "orb_swarm", name: "Enjambre de Orbes", desc: "+1 orbe orbital, +6 de su dmg",
    category: "summon", rarity: "epic", maxStacks: 3,
    apply: (s, n) => { s.orbs += n; s.orbDamage += 6 * n; },
  }),
  ability({
    id: "heavy_extra_orb", name: "Orbe Pesado Extra", desc: "Orbes mas lentos, +14 de su dmg",
    category: "summon", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.orbSpeed *= Math.pow(0.85, n); s.orbDamage += 14 * n; },
  }),
];

/* ------------------------------------------------------------------ *
 * 12. Chaotic (13) — the "rainbow" pool. Wild, unpredictable, single-level. Every one of
 * these is checked by its own stat flag from specific engine call sites (run.js's
 * updateChaoticAbilities()/KILL listener, combat.js's updateAutoFire()/updateConstellation())
 * rather than folding into an ordinary numeric stat, since the whole point of each is real
 * per-shot, per-kill or per-tick randomness that a fixed multiplier can't express.
 * ------------------------------------------------------------------ */

const CHAOTIC = [
  ability({
    id: "chaos_damage", name: "Caos Cuantico",
    desc: "Cada disparo hace entre 0.3x y 3x de daño al azar",
    category: "chaos", rarity: "legendary", maxStacks: 1, chaotic: true,
    excludes: ["coinflip_damage"],
    apply: (s) => { s.chaosDamage = true; },
  }),
  ability({
    id: "soul_swap", name: "Intercambio de Almas",
    desc: "15% de posibilidades al matar de intercambiar tu posicion con un enemigo vivo",
    category: "chaos", rarity: "epic", maxStacks: 1, chaotic: true,
    apply: (s) => { s.soulSwapChance = 0.15; },
  }),
  ability({
    id: "bullet_shield", name: "Escudo de Balas Orbital",
    desc: "Tus balas giran en circulo a tu alrededor, formando un escudo que se mueve contigo",
    category: "chaos", rarity: "epic", maxStacks: 1, chaotic: true, mutation: "orbit",
    apply: (s) => {
      s.orbs += 5;
      s.orbDamage = Math.max(s.orbDamage, 16);
      s.orbSpeed = (s.orbSpeed ?? 1) * 1.35;
    },
  }),
  ability({
    id: "coinflip_damage", name: "Doble o Nada",
    desc: "Cada disparo: 50% del doble de daño, 50% de no hacer nada",
    category: "chaos", rarity: "legendary", maxStacks: 1, chaotic: true,
    excludes: ["chaos_damage"],
    apply: (s) => { s.coinflipDamage = true; },
  }),
  ability({
    id: "parasite", name: "Parasito",
    desc: "10% de posibilidades al matar de dejar una torreta de 2s en el sitio",
    category: "chaos", rarity: "rare", maxStacks: 1, chaotic: true,
    apply: (s) => { s.parasiteChance = 0.1; },
  }),
  ability({
    id: "generous_curse", name: "Maldicion Generosa",
    desc: "Pierdes 1 de vida maxima por segundo, tu daño sube sin limite mientras dure",
    category: "chaos", rarity: "legendary", maxStacks: 1, chaotic: true,
    apply: (s) => { s.generousCurse = true; },
  }),
  ability({
    id: "random_rebirth", name: "Renacer Aleatorio",
    desc: "Al usar una vida extra, tu build entera se descarta y se sortea de cero",
    category: "chaos", rarity: "epic", maxStacks: 1, chaotic: true,
    requires: ["second_wind"],
    apply: (s) => { s.randomRebirth = true; },
  }),
  ability({
    id: "multiverse_choice", name: "Multiverso",
    desc: "Cada eleccion de habilidad ofrece una 4ª opcion prohibida: x3.5 de daño 1 sola sala",
    category: "chaos", rarity: "legendary", maxStacks: 1, chaotic: true,
    apply: (s) => { s.multiverseChoice = true; },
  }),
  ability({
    id: "jester_shuffle", name: "El Bufon",
    desc: "Cada 15s baraja tu daño, cadencia y velocidad entre si, sin cambiar el total",
    category: "chaos", rarity: "epic", maxStacks: 1, chaotic: true,
    apply: (s) => { s.jesterShuffle = true; },
  }),
  ability({
    id: "anger_growth", name: "El Precio de la Ira",
    desc: "Cuanta mas gente hayas matado, mas grande te haces y mas daño haces",
    category: "chaos", rarity: "epic", maxStacks: 1, chaotic: true,
    apply: (s) => { s.angerGrowth = true; },
  }),
  ability({
    id: "constellation", name: "Constelacion",
    desc: "Tus ultimos disparos se conectan entre si con una linea de daño continuo",
    category: "chaos", rarity: "rare", maxStacks: 1, chaotic: true,
    apply: (s) => { s.constellation = true; },
  }),
  ability({
    id: "eclipse_blackout", name: "Eclipse",
    desc: "Cada 15s la pantalla se funde a negro 1s; todo lo que disparas ahi es critico",
    category: "chaos", rarity: "epic", maxStacks: 1, chaotic: true,
    apply: (s) => { s.eclipseBlackout = true; },
  }),
  ability({
    id: "soul_collector", name: "El Coleccionista de Almas",
    desc: "Los enemigos sueltan almas en vez de oro; orbitan protegiendote y al llegar a 20 estallan en todas direcciones",
    category: "chaos", rarity: "legendary", maxStacks: 1, chaotic: true,
    apply: (s) => { s.soulCollector = true; },
  }),
];

/** @type {Ability[]} */
export const ABILITIES = [
  ...OFFENSIVE,
  ...PATTERNS,
  ...ELEMENTAL,
  ...DEFENSIVE,
  ...UTILITY,
  ...SUMMONS,
  ...MUTATIONS,
  ...LEGENDARY,
  ...ARSENAL,
  ...PANIC,
  ...COMPANIONS,
  ...OFFENSIVE_2,
  ...PATTERNS_2,
  ...ELEMENTAL_2,
  ...DEFENSIVE_2,
  ...UTILITY_2,
  ...LEGENDARY_2,
  ...OVERCHARGE,
  ...WEAPON_SYNERGY,
  ...GENERAL_SYNERGY,
  ...CHAOTIC,
];

/** @type {Map<string, Ability>} */
export const ABILITIES_BY_ID = new Map(ABILITIES.map((a) => [a.id, a]));

export const ABILITY_COUNT = ABILITIES.length;

/**
 * Which small icon (see menuicons.js's ICONS map) the Codex draws next to an ability — picked
 * from what the ability's own `apply()` actually touches, not just its broad category, so two
 * abilities in the same category read as visibly different things (a pure damage buff and a
 * crit-chance buff are both "offense", but nothing about them otherwise looks alike).
 *
 * A prioritised list of stat-name checks against `apply.toString()` rather than a 226-entry
 * hand-maintained table: every ability already states exactly what it does in its own code, so
 * asking it directly can't drift out of sync with a separate mapping the way a hardcoded list
 * eventually would. Order matters — checked most-distinctive-first, so a dual-effect ability
 * (say, +damage/−fire-rate) lands on whichever of the two reads as its more specific trait
 * rather than always the same one. Falls all the way back to the category glyph only for the
 * handful of abilities that genuinely don't touch any single recognisable stat on their own
 * (the chaos pool's own bespoke flags, mostly).
 * @param {Ability} ability
 * @returns {string} a drawMenuIcon() kind
 */
export function abilityIconKey(ability) {
  // Matched on the property name alone, with a leading "." to tell a bare stat (".damage")
  // apart from a compound one that happens to contain it (".rocketDamage") — never on "s.",
  // since a production build's minifier is free to rename that local parameter (property
  // names themselves are not mangled by the build this project uses, confirmed by grepping the
  // built bundle), and matching against the renamed local would silently stop working there
  // while still passing in dev.
  const src = ability.apply.toString();
  const has = (...names) => names.some((name) => src.includes(name));

  if (has("starKills", "starDamage", "starSpeed", "starTime")) return "ico_star";
  if (has("bombardCharges", "bombardThreshold", "bombardShells")) return "cat_panic";
  if (has("chainCount", "chainDamage")) return "ico_lightning";
  if (has(".burn")) return "cat_elemental";
  if (has(".poison")) return "ico_poison";
  if (has(".chill", "freezeChance")) return "ico_frost";
  if (has(".acid")) return "ico_acid";
  if (has("explosionDamage", "explosionRadius")) return "ico_explosion";
  if (has("shieldMax", "shieldRecharge", "shieldBurst")) return "ico_shield_energy";
  if (has(".thorns", "reflect")) return "cat_defense";
  if (has(".armor")) return "cat_defense";
  if (has("maxHealth")) return "ico_health";
  if (has(".regen", "lifesteal")) return "ico_regen";
  if (has(".dodge")) return "ico_dodge";
  if (has("critChance", "critMultiplier")) return "ico_crit";
  if (has(".pierce")) return "ico_pierce";
  if (has(".bounce")) return "ico_bounce";
  if (has("homing")) return "ico_homing";
  if (has("projectiles", "spread", "backShots", "sideShots", "diagonalShots", "burst", "echo")) {
    return "cat_pattern";
  }
  if (has("interceptors")) return "cat_defense";
  if (has("invulnerability", "revives")) return "ico_health";
  if (has(".damage")) return "cat_offense";
  if (has("fireRate")) return "ico_firerate";
  if (has(".range", "projectileSpeed", ".speed")) return "ico_speed";
  if (has("luck", "goldMultiplier", "shopDiscount", "startingGold")) return "ico_luck";
  if (has("rerolls", "choiceCount")) return "ico_dice";
  if (has("magnet")) return "ico_magnet";
  if (has("rockets", "rocketDamage", "rocketRadius", "rocketRate")) return "cat_arsenal";
  if (has(".mines", "mineDamage")) return "cat_arsenal";
  if (has("beamDamage", "beamWidth", "beamTime", "beamRate")) return "cat_arsenal";
  if (has(".turrets")) return "cat_arsenal";
  if (has(".drones")) return "cat_summon";
  if (has(".orbs", "orbDamage", "orbSpeed")) return "cat_summon";
  if (has("auraRadius", "auraDamage", "nova", "blackHole", "timeWarp", "overload")) return "ico_aura";
  if (has("companions", "companionDamage", "companionTime")) return "cat_companion";
  if (has(".clones")) return "cat_companion";
  if (has(".weapon")) return "ico_weapon";
  if (ability.category === "chaos") return "cat_chaos";
  return `cat_${ability.category}`;
}
