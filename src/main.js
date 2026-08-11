/**
 * Entry point: wires the viewport, the loop, input and the state machine together.
 *
 * Phase 2 scope — one endless arena with four enemy archetypes, continuous auto-fire,
 * the shared damage pipeline and a death screen.
 */

import { createViewport, viewport } from "./core/viewport.js";
import { createLoop } from "./core/loop.js";
import { bindInput, release } from "./core/input.js";
import { loadSave, saveGame, flushSave } from "./core/storage.js";
import { on, EVENTS } from "./core/events.js";
import { setLanguage, t } from "./data/texts.js";
import { updateArena, confine } from "./game/arena.js";
import { createRun, updateRun } from "./game/run.js";
import { renderScene } from "./render/scene.js";
import { renderHud } from "./render/hud.js";
import {
  clearScreen,
  showLanguageScreen,
  showMenuScreen,
  showPauseScreen,
  showDeathScreen,
} from "./ui/screens.js";

/** @type {import('./core/storage.js').SaveData} */
let save;
/** @type {'language'|'menu'|'playing'|'paused'|'dead'} */
let mode = "language";
/** @type {import('./game/run.js').Run|null} */
let run = null;

const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById("game"));

async function boot() {
  createViewport(canvas);
  updateArena();
  bindInput(canvas);

  save = await loadSave();

  window.addEventListener("resize", () => {
    updateArena();
    // A resize can shrink the arena out from under the player; put them back inside.
    if (run) confine(run.player, run.player.stats.size);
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
  run = null;
  showMenuScreen({ onPlay: startRun });
}

function startRun() {
  clearScreen();
  updateArena();
  run = createRun();
  mode = "playing";

  // Subscribed per run: createRun() clears listeners, so nothing leaks between expeditions.
  on(EVENTS.DEATH, onDeath);

  save.stats.runs++;
  saveGame(save);
  loop.reset();
}

function onDeath() {
  if (!run) return;
  mode = "dead";
  release();
  showDeathScreen(
    { time: run.time, kills: run.kills },
    { onRetry: startRun, onMenu: enterMenu },
  );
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
  if (mode !== "playing" || !run) return;
  updateRun(run, dt);
}

/** @param {number} alpha */
function render(alpha) {
  if (run && (mode === "playing" || mode === "paused" || mode === "dead")) {
    // Frozen states render the settled position rather than an interpolated one.
    const frozen = mode !== "playing";
    const hint = run.time < 6 ? t("tutorialMove") : run.time < 12 ? t("tutorialAuto") : "";
    renderScene(run, frozen ? 1 : alpha, hint);
    renderHud(run);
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
