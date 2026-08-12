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
    testFloor: "Probar piso",
    testBoss: "JEFE",
    lab: "LABORATORIO",
    codex: "CÓDICE",
    settings: "AJUSTES",
    back: "VOLVER",
    resume: "CONTINUAR",
    quitToMenu: "SALIR AL MENÚ",
    paused: "PAUSA",
    tutorialMove: "Arrastra el dedo para moverte",
    tutorialAuto: "Disparas solo. Tú esquiva",
    floor: "Piso",
    room: "Sala",
    died: "HAS CAÍDO",
    victory: "NÚCLEO ROTO",
    survived: "Has aguantado",
    reached: "Has llegado a",
    kills: "Enemigos abatidos",
    coresEarned: "Núcleos ganados",
    retry: "REINTENTAR",
    chooseUpgrade: "ELIGE UNA MEJORA",
    reroll: "OTRA TIRADA",
    cores: "Núcleos",
    upgrade: "MEJORAR",
    maxLevel: "MÁXIMO",
    classes: "CLASES",
    locked: "Bloqueada",
    beatBoss: "derrota a",
    select: "ELEGIR",
    selected: "ELEGIDA",
    sound: "Efectos",
    music: "Música",
    vibration: "Vibración",
    screenshake: "Sacudida",
    language: "Idioma",
    on: "SÍ",
    off: "NO",
    cat_offense: "Ataque",
    cat_pattern: "Patrones",
    cat_elemental: "Elementos",
    cat_defense: "Defensa",
    cat_utility: "Utilidad",
    cat_summon: "Invocaciones",
    cat_mutation: "Mutaciones",
    cat_legendary: "Legendarias",
  },
  en: {
    title: "HeyRglite",
    chooseLanguage: "Choose language",
    play: "PLAY",
    testFloor: "Test floor",
    testBoss: "BOSS",
    lab: "LAB",
    codex: "CODEX",
    settings: "SETTINGS",
    back: "BACK",
    resume: "RESUME",
    quitToMenu: "QUIT TO MENU",
    paused: "PAUSED",
    tutorialMove: "Drag your finger to move",
    tutorialAuto: "You fire on your own. Dodge",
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
