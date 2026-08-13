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
    id: "sharp_edge", name: "Filo Afilado", desc: "+18% de daño",
    category: "offense", rarity: "common", maxStacks: 5,
    apply: (s, n) => { s.damage *= 1 + 0.18 * n; },
  }),
  ability({
    id: "heavy_core", name: "Núcleo Denso", desc: "+35% de daño, −12% de cadencia",
    category: "offense", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.damage *= 1 + 0.35 * n; s.fireRate *= Math.pow(0.88, n); },
  }),
  ability({
    id: "quick_trigger", name: "Gatillo Rápido", desc: "+15% de cadencia",
    category: "offense", rarity: "common", maxStacks: 5,
    apply: (s, n) => { s.fireRate *= 1 + 0.15 * n; },
  }),
  ability({
    id: "overclock", name: "Sobrecarga", desc: "+40% de cadencia, −15% de daño",
    category: "offense", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.fireRate *= 1 + 0.4 * n; s.damage *= Math.pow(0.85, n); },
  }),
  ability({
    id: "keen_eye", name: "Ojo Certero", desc: "+8% de probabilidad crítica",
    category: "offense", rarity: "common", maxStacks: 5, mutation: "eye",
    apply: (s, n) => { s.critChance += 0.08 * n; },
  }),
  ability({
    id: "deep_cut", name: "Corte Profundo", desc: "+0,5 al multiplicador crítico",
    category: "offense", rarity: "rare", maxStacks: 4,
    apply: (s, n) => { s.critMultiplier += 0.5 * n; },
  }),
  ability({
    id: "executioner", name: "Verdugo", desc: "Los críticos ejecutan por debajo del 12% de vida",
    category: "offense", rarity: "epic", maxStacks: 1, requires: ["keen_eye"],
    apply: (s) => { s.executeThreshold = Math.max(s.executeThreshold, 0.12); },
  }),
  ability({
    id: "long_barrel", name: "Cañón Largo", desc: "+20% de alcance",
    category: "offense", rarity: "common", maxStacks: 4,
    apply: (s, n) => { s.range *= 1 + 0.2 * n; },
  }),
  ability({
    id: "short_barrel", name: "Cañón Recortado", desc: "−25% de alcance, +45% de daño",
    category: "offense", rarity: "rare", maxStacks: 2, excludes: ["long_barrel"],
    apply: (s, n) => { s.range *= Math.pow(0.75, n); s.damage *= 1 + 0.45 * n; },
  }),
  ability({
    id: "velocity", name: "Aceleración", desc: "+25% de velocidad de proyectil",
    category: "offense", rarity: "common", maxStacks: 4,
    apply: (s, n) => { s.projectileSpeed *= 1 + 0.25 * n; },
  }),
  ability({
    id: "heavy_shot", name: "Proyectil Pesado", desc: "Proyectiles más grandes, +15% de daño, −15% de velocidad",
    category: "offense", rarity: "common", maxStacks: 4,
    apply: (s, n) => { s.projectileSize += 1.2 * n; s.damage *= 1 + 0.15 * n; s.projectileSpeed *= Math.pow(0.85, n); },
  }),
  ability({
    id: "point_blank", name: "A Bocajarro", desc: "+50% de daño a corta distancia",
    category: "offense", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.pointBlank = (s.pointBlank ?? 0) + 0.5 * n; },
  }),
  ability({
    id: "marksman", name: "Tirador", desc: "+45% de daño a larga distancia",
    category: "offense", rarity: "rare", maxStacks: 3, excludes: ["point_blank"],
    apply: (s, n) => { s.marksman = (s.marksman ?? 0) + 0.45 * n; },
  }),
  ability({
    id: "adrenaline", name: "Adrenalina", desc: "Hasta +60% de daño cuanto menos vida te queda",
    category: "offense", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.adrenaline += 0.6 * n; },
  }),
  ability({
    id: "momentum", name: "Impulso", desc: "Moverte acumula daño, hasta +40%",
    category: "offense", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.momentum = (s.momentum ?? 0) + 0.4 * n; },
  }),
  ability({
    id: "steady_aim", name: "Pulso Firme", desc: "Estar quieto acumula daño, hasta +50%",
    category: "offense", rarity: "epic", maxStacks: 2, excludes: ["momentum"],
    apply: (s, n) => { s.steady = (s.steady ?? 0) + 0.5 * n; },
  }),
  ability({
    id: "glass_cannon", name: "Cañón de Cristal", desc: "+80% de daño, −40% de vida máxima",
    category: "offense", rarity: "epic", maxStacks: 1, mutation: "crystal",
    apply: (s) => { s.damage *= 1.8; s.maxHealth *= 0.6; },
  }),
  ability({
    id: "rage", name: "Furia", desc: "Cada muerte da +3% de cadencia durante 4 s",
    category: "offense", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.rage = (s.rage ?? 0) + 0.03 * n; },
  }),
  ability({
    id: "first_strike", name: "Primer Golpe", desc: "+120% de daño contra enemigos a vida completa",
    category: "offense", rarity: "rare", maxStacks: 2,
    apply: (s, n) => { s.firstStrike = (s.firstStrike ?? 0) + 1.2 * n; },
  }),
  ability({
    id: "finisher", name: "Rematador", desc: "+100% de daño a enemigos por debajo del 30% de vida",
    category: "offense", rarity: "rare", maxStacks: 2,
    apply: (s, n) => { s.finisher = (s.finisher ?? 0) + 1 * n; },
  }),
  ability({
    id: "relentless", name: "Implacable", desc: "+6% de daño por cada enemigo vivo en la sala",
    category: "offense", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.crowdDamage = (s.crowdDamage ?? 0) + 0.06 * n; },
  }),
  ability({
    id: "duelist", name: "Duelista", desc: "+90% de daño cuando solo queda un enemigo",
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
    id: "tight_group", name: "Agrupación Cerrada", desc: "Cierra el abanico y +20% de daño",
    category: "pattern", rarity: "rare", maxStacks: 2, requires: ["split_shot"], excludes: ["wide_fan"],
    apply: (s, n) => { s.spread *= Math.pow(0.45, n); s.damage *= 1 + 0.2 * n; },
  }),
  ability({
    id: "rear_guard", name: "Retaguardia", desc: "Dispara también hacia atrás",
    category: "pattern", rarity: "rare", maxStacks: 2, mutation: "cannons",
    apply: (s, n) => { s.backShots += n; },
  }),
  ability({
    id: "flanks", name: "Flancos", desc: "Dispara también a los lados",
    category: "pattern", rarity: "rare", maxStacks: 2, mutation: "cannons",
    apply: (s, n) => { s.sideShots += n; },
  }),
  ability({
    id: "starburst", name: "Estrella", desc: "Añade las cuatro diagonales",
    category: "pattern", rarity: "epic", maxStacks: 1, requires: ["flanks"], mutation: "corona",
    apply: (s) => { s.diagonalShots += 1; },
  }),
  ability({
    id: "piercing", name: "Perforación", desc: "Los proyectiles atraviesan +1 enemigo",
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
    id: "burst_fire", name: "Ráfaga", desc: "+1 disparo por ráfaga, −10% de cadencia",
    category: "pattern", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.burst += n; s.fireRate *= Math.pow(0.9, n); },
  }),
  ability({
    id: "echo_shot", name: "Eco", desc: "Cada volea se repite al 50% de daño",
    category: "pattern", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.echo += n; },
  }),
  ability({
    id: "boomerang", name: "Bumerán", desc: "Los proyectiles vuelven hacia ti al agotar su alcance",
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
    id: "poison", name: "Veneno", desc: "Daño por veneno que ignora la armadura",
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
    id: "deep_freeze", name: "Congelación", desc: "12% de probabilidad de congelar durante 1,2 s",
    category: "elemental", rarity: "epic", maxStacks: 3, requires: ["frost"],
    apply: (s, n) => { s.freezeChance += 0.12 * n; },
  }),
  ability({
    id: "chain_lightning", name: "Cadena Eléctrica", desc: "Los impactos saltan a +1 enemigo",
    category: "elemental", rarity: "epic", maxStacks: 4, mutation: "core",
    apply: (s, n) => { s.chainCount += n; s.chainDamage = Math.max(s.chainDamage, 0.45); },
  }),
  ability({
    id: "conductive", name: "Conductivo", desc: "Las cadenas hacen un 80% más de daño",
    category: "elemental", rarity: "rare", maxStacks: 3, requires: ["chain_lightning"],
    apply: (s, n) => { s.chainDamage += 0.8 * n * 0.45; },
  }),
  ability({
    id: "acid", name: "Ácido", desc: "Los enemigos alcanzados reciben +20% de daño",
    category: "elemental", rarity: "rare", maxStacks: 3,
    apply: (s, n) => { s.acid = (s.acid ?? 0) + 0.2 * n; },
  }),
  ability({
    id: "detonation", name: "Detonación", desc: "Los enemigos explotan al morir",
    category: "elemental", rarity: "rare", maxStacks: 4, mutation: "flame",
    apply: (s, n) => { s.explosionRadius = Math.max(s.explosionRadius, 34 + 8 * n); s.explosionDamage += 5 * n; },
  }),
  ability({
    id: "void_mark", name: "Marca del Vacío", desc: "Ejecuta por debajo del 8% de vida",
    category: "elemental", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.executeThreshold = Math.max(s.executeThreshold, 0.08 * n); },
  }),
  ability({
    id: "elemental_fury", name: "Furia Elemental", desc: "+30% a todo el daño por estado",
    category: "elemental", rarity: "epic", maxStacks: 3,
    apply: (s, n) => { s.burn *= 1 + 0.3 * n; s.poison *= 1 + 0.3 * n; s.chainDamage *= 1 + 0.3 * n; },
  }),
];

/* ------------------------------------------------------------------ *
 * 4. Defence and survival (16)
 * ------------------------------------------------------------------ */

const DEFENSIVE = [
  ability({
    id: "vitality", name: "Vitalidad", desc: "+25 de vida máxima",
    category: "defense", rarity: "common", maxStacks: 6,
    apply: (s, n) => { s.maxHealth += 25 * n; },
  }),
  ability({
    id: "titan", name: "Titán", desc: "+70% de vida, −15% de velocidad, cuerpo mayor",
    category: "defense", rarity: "epic", maxStacks: 1, mutation: "titan",
    apply: (s) => { s.maxHealth *= 1.7; s.speed *= 0.85; s.size *= 1.5; },
  }),
  ability({
    id: "tiny", name: "Diminuto", desc: "−30% de tamaño y +15% de velocidad, −15% de vida",
    category: "defense", rarity: "epic", maxStacks: 1, mutation: "tiny", excludes: ["titan"],
    apply: (s) => { s.size *= 0.7; s.speed *= 1.15; s.maxHealth *= 0.85; },
  }),
  ability({
    id: "plating", name: "Blindaje", desc: "+8% de reducción de daño",
    category: "defense", rarity: "common", maxStacks: 5, mutation: "shell",
    apply: (s, n) => { s.armor += 0.08 * n; },
  }),
  ability({
    id: "shield", name: "Escudo", desc: "+25 de escudo que se recarga fuera de combate",
    category: "defense", rarity: "rare", maxStacks: 4, mutation: "orbit",
    apply: (s, n) => { s.shieldMax += 25 * n; s.shieldRecharge = Math.max(s.shieldRecharge, 5); },
  }),
  ability({
    id: "fast_charge", name: "Recarga Rápida", desc: "El escudo se recarga el doble de rápido",
    category: "defense", rarity: "rare", maxStacks: 2, requires: ["shield"],
    apply: (s, n) => { s.shieldRecharge += 5 * n; },
  }),
  ability({
    id: "thorns", name: "Espinas", desc: "Devuelve daño al ser golpeado",
    category: "defense", rarity: "rare", maxStacks: 4, mutation: "spikes",
    apply: (s, n) => { s.thorns += 12 * n; },
  }),
  ability({
    id: "static_discharge", name: "Descarga", desc: "Al romperse el escudo, libera una onda eléctrica",
    category: "defense", rarity: "epic", maxStacks: 1, requires: ["shield"],
    apply: (s) => { s.shieldBurst = true; },
  }),
  ability({
    id: "evasion", name: "Evasión", desc: "+10% de probabilidad de esquivar",
    category: "defense", rarity: "rare", maxStacks: 4,
    apply: (s, n) => { s.dodge += 0.1 * n; },
  }),
  ability({
    id: "afterimage", name: "Estela", desc: "Al esquivar, una onda daña a los enemigos cercanos",
    category: "defense", rarity: "epic", maxStacks: 1, requires: ["evasion"], mutation: "wings",
    apply: (s) => { s.dodgeBlast = true; },
  }),
  ability({
    id: "lifesteal", name: "Robo de Vida", desc: "Recupera vida con parte del daño causado",
    category: "defense", rarity: "epic", maxStacks: 4, mutation: "tendrils",
    apply: (s, n) => { s.lifesteal += 0.015 * n; },
  }),
  ability({
    id: "regeneration", name: "Regeneración", desc: "+0,8 de vida por segundo",
    category: "defense", rarity: "rare", maxStacks: 4,
    apply: (s, n) => { s.regen += 0.8 * n; },
  }),
  ability({
    id: "second_wind", name: "Segundo Aliento", desc: "Revive una vez por partida con el 40% de vida",
    category: "defense", rarity: "epic", maxStacks: 2, mutation: "core",
    apply: (s, n) => { s.revives += n; },
  }),
  ability({
    id: "long_mercy", name: "Clemencia", desc: "+50% de duración de la invulnerabilidad",
    category: "defense", rarity: "common", maxStacks: 3,
    apply: (s, n) => { s.invulnerability *= 1 + 0.5 * n; },
  }),
  ability({
    id: "bulwark", name: "Baluarte", desc: "+20% de armadura, −20% de velocidad",
    category: "defense", rarity: "rare", maxStacks: 2, mutation: "shell",
    apply: (s, n) => { s.armor += 0.2 * n; s.speed *= Math.pow(0.8, n); },
  }),
  ability({
    id: "blood_pact", name: "Pacto de Sangre", desc: "−25% de vida máxima, +30% de cadencia y daño",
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
    id: "magnet", name: "Imán", desc: "+70% de radio de recogida",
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
    id: "wider_choice", name: "Abanico de Opciones", desc: "+1 opción al elegir recompensa",
    category: "utility", rarity: "epic", maxStacks: 2,
    apply: (s, n) => { s.choiceCount += n; },
  }),
  ability({
    id: "scout", name: "Explorador", desc: "Revela el tipo de las dos salas siguientes",
    category: "utility", rarity: "common", maxStacks: 1,
    apply: (s) => { s.scout = 2; },
  }),
  ability({
    id: "scavenger", name: "Carroñero", desc: "Los enemigos sueltan curación de vez en cuando",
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
    id: "orb", name: "Orbe", desc: "Un orbe gira a tu alrededor y daña al contacto",
    category: "summon", rarity: "rare", maxStacks: 6, mutation: "orbit",
    apply: (s, n) => { s.orbs += n; s.orbDamage = Math.max(s.orbDamage, 8); },
  }),
  ability({
    id: "heavy_orb", name: "Orbe Pesado", desc: "Los orbes hacen el triple de daño y giran más lento",
    category: "summon", rarity: "epic", maxStacks: 2, requires: ["orb"],
    apply: (s, n) => { s.orbDamage *= 1 + 2 * n; s.orbSpeed = (s.orbSpeed ?? 1) * Math.pow(0.7, n); },
  }),
  ability({
    id: "drone", name: "Dron", desc: "Un dron te sigue y dispara por su cuenta",
    category: "summon", rarity: "epic", maxStacks: 4, mutation: "orbit",
    apply: (s, n) => { s.drones += n; },
  }),
  ability({
    id: "turret_deploy", name: "Torreta", desc: "Despliega una torreta al entrar en cada sala",
    category: "summon", rarity: "epic", maxStacks: 3, mutation: "cannons",
    apply: (s, n) => { s.turrets += n; },
  }),
  ability({
    id: "damage_aura", name: "Aura Ardiente", desc: "Daña continuamente a los enemigos cercanos",
    category: "summon", rarity: "rare", maxStacks: 4, mutation: "flame",
    apply: (s, n) => { s.auraRadius = Math.max(s.auraRadius, 52 + 10 * n); s.auraDamage += 6 * n; },
  }),
  ability({
    id: "wide_aura", name: "Aura Extensa", desc: "+60% de radio de aura",
    category: "summon", rarity: "rare", maxStacks: 3, requires: ["damage_aura"],
    apply: (s, n) => { s.auraRadius *= 1 + 0.6 * n; },
  }),
  ability({
    id: "nova", name: "Nova", desc: "Una onda expansiva periódica",
    category: "summon", rarity: "epic", maxStacks: 3, mutation: "corona",
    apply: (s, n) => { s.nova = (s.nova ?? 0) + n; },
  }),
  ability({
    id: "black_hole", name: "Agujero Negro", desc: "Atrae periódicamente a los enemigos hacia un punto",
    category: "summon", rarity: "epic", maxStacks: 2, mutation: "shadow",
    apply: (s, n) => { s.blackHole = (s.blackHole ?? 0) + n; },
  }),
  ability({
    id: "swarm_guard", name: "Enjambre Defensivo", desc: "Pequeños fragmentos interceptan proyectiles enemigos",
    category: "summon", rarity: "epic", maxStacks: 3, mutation: "orbit",
    apply: (s, n) => { s.interceptors = (s.interceptors ?? 0) + n; },
  }),
  ability({
    id: "clone", name: "Clon", desc: "Un doble tuyo copia tus disparos al 40% de daño",
    category: "summon", rarity: "epic", maxStacks: 2, mutation: "double",
    apply: (s, n) => { s.clones = (s.clones ?? 0) + n; },
  }),
];

/* ------------------------------------------------------------------ *
 * 7. Mutations (10) — these exist to change the silhouette, and each carries an effect
 * ------------------------------------------------------------------ */

const MUTATIONS = [
  ability({
    id: "mut_spikes", name: "Púas", desc: "Espinas y perforación",
    category: "mutation", rarity: "rare", maxStacks: 3, mutation: "spikes",
    apply: (s, n) => { s.thorns += 8 * n; s.pierce += n; },
  }),
  ability({
    id: "mut_eye", name: "Ojo Vigilante", desc: "Crítico y alcance",
    category: "mutation", rarity: "rare", maxStacks: 3, mutation: "eye",
    apply: (s, n) => { s.critChance += 0.05 * n; s.range *= 1 + 0.1 * n; },
  }),
  ability({
    id: "mut_wings", name: "Alas", desc: "Velocidad y esquiva",
    category: "mutation", rarity: "rare", maxStacks: 3, mutation: "wings",
    apply: (s, n) => { s.speed *= 1 + 0.1 * n; s.dodge += 0.06 * n; },
  }),
  ability({
    id: "mut_core", name: "Núcleo Ardiente", desc: "Aura y cadena eléctrica",
    category: "mutation", rarity: "epic", maxStacks: 2, mutation: "core",
    apply: (s, n) => { s.auraRadius = Math.max(s.auraRadius, 48); s.auraDamage += 4 * n; s.chainCount += n; s.chainDamage = Math.max(s.chainDamage, 0.4); },
  }),
  ability({
    id: "mut_shell", name: "Caparazón", desc: "Armadura y vida",
    category: "mutation", rarity: "rare", maxStacks: 3, mutation: "shell",
    apply: (s, n) => { s.armor += 0.06 * n; s.maxHealth += 15 * n; },
  }),
  ability({
    id: "mut_crystal", name: "Cristal", desc: "Escarcha y daño",
    category: "mutation", rarity: "rare", maxStacks: 3, mutation: "crystal",
    apply: (s, n) => { s.chill = Math.min(0.8, s.chill + 0.1 * n); s.damage *= 1 + 0.12 * n; },
  }),
  ability({
    id: "mut_shadow", name: "Sombra", desc: "Esquiva y velocidad, menos vida",
    category: "mutation", rarity: "epic", maxStacks: 2, mutation: "shadow",
    apply: (s, n) => { s.dodge += 0.1 * n; s.speed *= 1 + 0.08 * n; s.maxHealth *= Math.pow(0.92, n); },
  }),
  ability({
    id: "mut_tendrils", name: "Tentáculos", desc: "Veneno y robo de vida",
    category: "mutation", rarity: "epic", maxStacks: 2, mutation: "tendrils",
    apply: (s, n) => { s.poison += 2 * n; s.lifesteal += 0.01 * n; },
  }),
  ability({
    id: "mut_corona", name: "Corona", desc: "Nova y suerte",
    category: "mutation", rarity: "epic", maxStacks: 2, mutation: "corona",
    apply: (s, n) => { s.nova = (s.nova ?? 0) + n; s.luck += 0.15 * n; },
  }),
  ability({
    id: "mut_double", name: "Cuerpo Doble", desc: "Un clon y más vida",
    category: "mutation", rarity: "epic", maxStacks: 1, mutation: "double",
    apply: (s) => { s.clones = (s.clones ?? 0) + 1; s.maxHealth += 20; },
  }),
];

/* ------------------------------------------------------------------ *
 * 8. Legendary weapon transforms (8) — single level, mutually exclusive
 * ------------------------------------------------------------------ */

const LEGENDARY = [
  ability({
    id: "wpn_shotgun", name: "Escopeta", desc: "Ocho perdigones en cono, mucho daño de cerca",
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
      s.damage *= 4.5; s.fireRate *= 0.3; s.range *= 1.8;
      s.projectileSpeed *= 2.2; s.pierce += 3; s.critChance += 0.15;
    },
  }),
  ability({
    id: "wpn_minigun", name: "Metralleta", desc: "Cadencia altísima con dispersión",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "cannons",
    apply: (s) => {
      s.weapon = "minigun";
      s.fireRate *= 3.4; s.damage *= 0.36; s.spread = Math.max(s.spread, 0.24);
      s.projectileSize *= 0.8;
    },
  }),
  ability({
    id: "wpn_laser", name: "Láser Continuo", desc: "Un haz constante que atraviesa todo",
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
      s.damage *= 7; s.fireRate *= 0.2; s.pierce += 99;
      s.projectileSpeed *= 3; s.range *= 2.4; s.projectileSize += 3;
    },
  }),
  ability({
    id: "wpn_swarm", name: "Enjambre", desc: "Muchos proyectiles guiados y débiles",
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
    id: "wpn_whip", name: "Látigo Giratorio", desc: "Barrido cuerpo a cuerpo de 360°",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "spikes",
    apply: (s) => {
      s.weapon = "whip";
      s.range *= 0.3; s.damage *= 2.4; s.fireRate *= 1.6;
      s.spread = 1.6; s.pierce += 99; s.projectileSpeed *= 3; s.projectileSize += 4;
    },
  }),
  ability({
    id: "wpn_chain", name: "Cadena Eléctrica", desc: "Cada disparo salta entre varios enemigos",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "tendrils",
    apply: (s) => {
      s.weapon = "chain";
      s.chainCount += 5; s.chainDamage = Math.max(s.chainDamage, 0.6);
      s.damage *= 0.75; s.fireRate *= 1.1; s.range *= 0.9;
    },
  }),
  ability({
    id: "wpn_mine", name: "Mina Sísmica", desc: "Cargas lentas que detonan en área al tocar",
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
    id: "wpn_focus", name: "Lente de Precisión", desc: "Cadencia menor, críticos devastadores",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "eye",
    apply: (s) => {
      s.weapon = "focus";
      s.critChance += 0.4; s.critMultiplier += 1.3;
      s.fireRate *= 0.75; s.range *= 1.3; s.damage *= 1.1;
    },
  }),
  ability({
    id: "wpn_barrage", name: "Batería de Artillería", desc: "Cada disparo dispara toda una salva detrás",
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
    id: "wpn_drones", name: "Enjambre de Drones", desc: "El disparo propio da paso a drones autónomos",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "orbit",
    apply: (s) => {
      s.weapon = "drones";
      s.drones += 4; s.damage *= 0.6; s.fireRate *= 0.5;
    },
  }),
  ability({
    id: "wpn_tracer", name: "Rayo Trazador", desc: "Disparos rápidos y débiles que persiguen sin fallar",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "eye",
    apply: (s) => {
      s.weapon = "tracer";
      s.homing = Math.max(s.homing, 1); s.pierce += 2;
      s.fireRate *= 2.4; s.damage *= 0.45; s.projectileSpeed *= 1.5;
    },
  }),
  ability({
    id: "wpn_thorns", name: "Corona de Espinas", desc: "Descargas radiales periódicas más frecuentes",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "spikes",
    apply: (s) => {
      s.weapon = "thorns";
      s.nova += 3; s.damage *= 0.7; s.fireRate *= 0.8;
    },
  }),
  ability({
    id: "wpn_detonator", name: "Detonador en Cadena", desc: "Cada salto de la cadena también explota",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "core",
    apply: (s) => {
      s.weapon = "detonator";
      s.chainCount += 3; s.chainDamage = Math.max(s.chainDamage, 0.5);
      s.explosionRadius = Math.max(s.explosionRadius, 40); s.explosionDamage += 18;
      s.damage *= 0.7; s.fireRate *= 0.8;
    },
  }),
  ability({
    id: "wpn_fusion", name: "Cañón de Fusión", desc: "Un solo disparo colosal, carga lenta",
    category: "legendary", rarity: "legendary", maxStacks: 1, mutation: "core",
    apply: (s) => {
      s.weapon = "fusion";
      s.projectiles = 1; s.damage *= 6.5; s.pierce += 99;
      s.projectileSize += 6; s.fireRate *= 0.16; s.range *= 2.2;
    },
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
];

/** @type {Map<string, Ability>} */
export const ABILITIES_BY_ID = new Map(ABILITIES.map((a) => [a.id, a]));

export const ABILITY_COUNT = ABILITIES.length;
