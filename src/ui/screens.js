/**
 * DOM screens layered over the canvas. Menus live in the DOM because it renders text more
 * crisply and stays accessible; the combat HUD is drawn in the canvas instead.
 */

import { LANGUAGES, t, setLanguage } from "../data/texts.js";

const overlay = /** @type {HTMLElement} */ (document.getElementById("overlay"));

/**
 * Screens ignore input for a moment after appearing.
 *
 * Without this, one tap walks through several screens: the press that dismisses a screen
 * also activates whatever button lands under the finger next. On Android it is worse, since
 * the synthetic `click` arrives well after `pointerup`, on a DOM that has already changed.
 */
const INPUT_LOCKOUT_MS = 250;
let screenShownAt = 0;

/** Removes whatever screen is showing. */
export function clearScreen() {
  overlay.replaceChildren();
}

/** Mounts a screen and starts its input lockout. @param {HTMLElement} screen */
function present(screen) {
  clearScreen();
  overlay.append(screen);
  screenShownAt = performance.now();
}

/**
 * @param {string} label
 * @param {() => void} onClick
 */
function button(label, onClick) {
  const el = document.createElement("button");
  el.className = "btn";
  el.textContent = label;
  el.addEventListener("click", (event) => {
    if (performance.now() - screenShownAt < INPUT_LOCKOUT_MS) {
      event.preventDefault();
      return;
    }
    onClick();
  });
  return el;
}

/**
 * First-launch language picker. Shown once; the choice is persisted.
 * @param {(code: string) => void} onPick
 */
export function showLanguageScreen(onPick) {
  const screen = document.createElement("div");
  screen.className = "screen";

  const title = document.createElement("h1");
  title.textContent = "HeyRglite";
  const prompt = document.createElement("p");
  prompt.textContent = "Elige idioma · Choose language";
  screen.append(title, prompt);

  for (const language of LANGUAGES) {
    screen.append(
      button(language.label, () => {
        setLanguage(language.code);
        onPick(language.code);
      }),
    );
  }
  present(screen);
}

/**
 * Main menu. Entries without a phase behind them yet are not shown at all — an inert button
 * is worse than a missing one.
 * @param {{ onPlay: () => void }} actions
 */
export function showMenuScreen(actions) {
  const screen = document.createElement("div");
  screen.className = "screen";

  const title = document.createElement("h1");
  title.textContent = t("title");
  const tagline = document.createElement("p");
  tagline.textContent = `${t("tutorialMove")}. ${t("tutorialAuto")}.`;

  screen.append(title, tagline, button(t("play"), actions.onPlay));
  present(screen);
}

/**
 * @param {{ onResume: () => void, onQuit: () => void }} actions
 */
export function showPauseScreen(actions) {
  const screen = document.createElement("div");
  screen.className = "screen";

  const title = document.createElement("h1");
  title.textContent = t("paused");

  screen.append(
    title,
    button(t("resume"), actions.onResume),
    button(t("quitToMenu"), actions.onQuit),
  );
  present(screen);
}

/**
 * Death screen. Shows what the player achieved before offering the retry: the run has to be
 * legible as a story, not just a failure.
 * @param {{ time:number, kills:number }} summary
 * @param {{ onRetry: () => void, onMenu: () => void }} actions
 */
export function showDeathScreen(summary, actions) {
  const screen = document.createElement("div");
  screen.className = "screen";

  const title = document.createElement("h1");
  title.textContent = t("died");

  const minutes = Math.floor(summary.time / 60);
  const seconds = Math.floor(summary.time % 60);
  const stats = document.createElement("p");
  stats.textContent =
    `${t("survived")}: ${minutes}:${String(seconds).padStart(2, "0")}\n` +
    `${t("kills")}: ${summary.kills}`;
  stats.style.whiteSpace = "pre-line";

  screen.append(
    title,
    stats,
    button(t("retry"), actions.onRetry),
    button(t("quitToMenu"), actions.onMenu),
  );
  present(screen);
}
