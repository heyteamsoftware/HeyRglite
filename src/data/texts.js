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
    survived: "Has aguantado",
    kills: "Enemigos abatidos",
    retry: "REINTENTAR",
  },
  en: {
    title: "HeyRglite",
    chooseLanguage: "Choose language",
    play: "PLAY",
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
    survived: "Survived",
    kills: "Enemies killed",
    retry: "RETRY",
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
