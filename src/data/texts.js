/**
 * Every user-facing string. Adding a language means adding one object here.
 *
 * DATA ONLY: this file must not import anything from src/game/.
 */

export const LANGUAGES = [
  { code: "es", label: "Español" },
  { code: "en", label: "English" },
];

export const TEXTS = {
  es: {
    title: "HeyRglite",
    chooseLanguage: "Elige idioma",
    play: "JUGAR",
    tutorial: "TUTORIAL",
    testFloor: "Probar piso",
    testBoss: "JEFE",
    testScreens: "PROBAR PANTALLAS",
    testCombat: "Combate",
    testElite: "Elite",
    testTreasure: "Tesoro",
    testShop: "Tienda",
    testAltar: "Altar",
    testSpecial: "Especial",
    testRescue: "Rescate crucero",
    testSwarm: "Nodrizas",
    testRoomsHeading: "Tipos de sala",
    testPhaseHeading: "Fase",
    testBossesHeading: "Jefes",
    lab: "LABORATORIO",
    codex: "CODICE",
    settings: "AJUSTES",
    back: "VOLVER",
    resume: "CONTINUAR",
    quitToMenu: "SALIR AL MENU",
    paused: "PAUSA",
    tutorialMove: "Arrastra el dedo\npara moverte",
    tutorialAuto: "Disparas solo.\nTu esquiva",
    tutorialPickup: "Recoge la mejora",
    floor: "Piso",
    room: "Sala",
    died: "HAS CAIDO",
    victory: "NUCLEO ROTO",
    survived: "Has aguantado",
    reached: "Has llegado a",
    kills: "Enemigos abatidos",
    coresEarned: "Nucleos ganados",
    retry: "REINTENTAR",
    chooseUpgrade: "ELIGE UNA MEJORA",
    reroll: "OTRA TIRADA",
    cores: "Nucleos",
    upgrade: "MEJORAR",
    maxLevel: "MAXIMO",
    classes: "CLASES",
    locked: "Bloqueada",
    beatBoss: "derrota a",
    select: "ELEGIR",
    selected: "ELEGIDA",
    sound: "Efectos",
    music: "Musica",
    vibration: "Vibracion",
    screenshake: "Sacudida",
    language: "Idioma",
    on: "SI",
    off: "NO",
    cat_offense: "Ataque",
    cat_pattern: "Patrones",
    cat_elemental: "Elementos",
    cat_defense: "Defensa",
    cat_utility: "Utilidad",
    cat_summon: "Invocaciones",
    cat_mutation: "Mutaciones",
    cat_legendary: "Legendarias",
    resetData: "REINICIAR DATOS",
    resetConfirm: "¿Seguro? Se borrara todo el progreso.",
    donate: "INVITAME A UN CAFE",
  },
  en: {
    title: "HeyRglite",
    chooseLanguage: "Choose language",
    play: "PLAY",
    tutorial: "TUTORIAL",
    testFloor: "Test floor",
    testBoss: "BOSS",
    testScreens: "TEST SCREENS",
    testCombat: "Combat",
    testElite: "Elite",
    testTreasure: "Treasure",
    testShop: "Shop",
    testAltar: "Altar",
    testSpecial: "Special",
    testRescue: "Rescue cruiser",
    testSwarm: "Motherships",
    testRoomsHeading: "Room types",
    testPhaseHeading: "Phase",
    testBossesHeading: "Bosses",
    lab: "LAB",
    codex: "CODEX",
    settings: "SETTINGS",
    back: "BACK",
    resume: "RESUME",
    quitToMenu: "QUIT TO MENU",
    paused: "PAUSED",
    tutorialMove: "Drag your finger\nto move",
    tutorialAuto: "You fire on your own.\nDodge",
    tutorialPickup: "Grab the upgrade",
    floor: "Floor",
    room: "Room",
    died: "YOU FELL",
    victory: "CORE BROKEN",
    survived: "Survived",
    reached: "Reached",
    kills: "Enemies killed",
    coresEarned: "Cores earned",
    retry: "RETRY",
    chooseUpgrade: "CHOOSE AN UPGRADE",
    reroll: "REROLL",
    cores: "Cores",
    upgrade: "UPGRADE",
    maxLevel: "MAX",
    classes: "CLASSES",
    locked: "Locked",
    beatBoss: "defeat",
    select: "SELECT",
    selected: "SELECTED",
    sound: "Sound",
    music: "Music",
    vibration: "Vibration",
    screenshake: "Screenshake",
    language: "Language",
    on: "ON",
    off: "OFF",
    cat_offense: "Offense",
    cat_pattern: "Patterns",
    cat_elemental: "Elements",
    cat_defense: "Defense",
    cat_utility: "Utility",
    cat_summon: "Summons",
    cat_mutation: "Mutations",
    cat_legendary: "Legendary",
    resetData: "RESET DATA",
    resetConfirm: "Are you sure? All progress will be lost.",
    donate: "BUY ME A COFFEE",
  },
};

/** @typedef {keyof typeof TEXTS.es} TextKey */

let current = "es";

/** @param {string} code */
export function setLanguage(code) {
  if (code in TEXTS) current = code;
}

export function getLanguage() {
  return current;
}

/**
 * Looks up a string. Falls back to the key itself so a missing translation is visible
 * during development rather than rendering as an empty label.
 * @param {TextKey} key
 */
export function t(key) {
  const table = /** @type {Record<string, string>} */ (
    TEXTS[/** @type {'es'|'en'} */ (current)]
  );
  return table[key] ?? key;
}
