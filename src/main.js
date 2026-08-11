/**
 * Entry point: wires the viewport, the loop, input and the state machine together.
 *
 * Phase 1 scope — a square that moves with one finger inside a scaled arena, a language
 * picker on first launch, a menu, and a pause that survives losing focus.
 */

import { createViewport, viewport } from "./core/viewport.js";
import { createLoop } from "./core/loop.js";
import { bindInput, release } from "./core/input.js";
import { loadSave, saveGame, flushSave } from "./core/storage.js";
import { setLanguage, t } from "./data/texts.js";
import { updateArena, confine } from "./game/arena.js";
import { createPlayer, updatePlayer } from "./game/player.js";
import { renderScene } from "./render/scene.js";
import {
  clearScreen,
  showLanguageScreen,
  showMenuScreen,
  showPauseScreen,
} from "./ui/screens.js";

/** @type {import('./core/storage.js').SaveData} */
let save;
/** @type {'language'|'menu'|'playing'|'paused'} */
let mode = "language";
/** @type {import('./game/player.js').Player|null} */
let player = null;

const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById("game"));

async function boot() {
  createViewport(canvas);
  updateArena();
  bindInput(canvas);

  save = await loadSave();

  window.addEventListener("resize", () => {
    updateArena();
    // A resize can shrink the arena out from under the player; put them back inside.
    if (player) confine(player, player.stats.size);
  });

  // Losing focus must pause: a roguelite run should never tick while the phone is locked.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      release();
      if (mode === "playing") enterPause();
      flushSave();
    }
  });
  window.addEventListener("blur", release);

  loop.start();

  if (save.language) {
    setLanguage(save.language);
    enterMenu();
  } else {
    enterLanguagePicker();
  }
}

function enterLanguagePicker() {
  mode = "language";
  showLanguageScreen((code) => {
    save.language = code;
    saveGame(save);
    enterMenu();
  });
}

function enterMenu() {
  mode = "menu";
  player = null;
  showMenuScreen({ onPlay: startRun });
}

function startRun() {
  clearScreen();
  updateArena();
  player = createPlayer();
  mode = "playing";
  loop.reset();
}

function enterPause() {
  mode = "paused";
  release();
  showPauseScreen({
    onResume: () => {
      clearScreen();
      mode = "playing";
      // Discard the time spent in the menu so the game does not fast-forward on resume.
      loop.reset();
    },
    onQuit: enterMenu,
  });
}

/** @param {number} dt */
function update(dt) {
  if (mode !== "playing" || !player) return;
  updatePlayer(player, dt);
}

/** @param {number} alpha */
function render(alpha) {
  if ((mode === "playing" || mode === "paused") && player) {
    const hint = player.isStill ? t("tutorialStill") : t("tutorialMove");
    renderScene(player, mode === "paused" ? 1 : alpha, hint);
  } else {
    // Menus own the screen; keep the canvas clean behind them.
    viewport.ctx.fillStyle = "#05060a";
    viewport.ctx.fillRect(0, 0, viewport.width, viewport.height);
  }
}

const loop = createLoop(update, render);

boot().catch((error) => {
  console.error("Boot failed:", error);
});
