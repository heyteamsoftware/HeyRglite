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
import { createRun, updateRun, chooseAbility, rerollChoices } from "./game/run.js";
import { ABILITIES_BY_ID } from "./data/abilities.js";
import { renderScene } from "./render/scene.js";
import { renderHud } from "./render/hud.js";
import {
  clearScreen,
  showLanguageScreen,
  showMenuScreen,
  showPauseScreen,
  showDeathScreen,
  showChoiceScreen,
} from "./ui/screens.js";

/** @type {import('./core/storage.js').SaveData} */
let save;
/** @type {'language'|'menu'|'playing'|'paused'|'dead'|'choosing'} */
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
  run = createRun(undefined, save.metaLevels);
  mode = "playing";

  // Subscribed per run: createRun() clears listeners, so nothing leaks between expeditions.
  on(EVENTS.DEATH, onDeath);

  save.stats.runs++;
  saveGame(save);
  loop.reset();
}

/**
 * Presents whatever choice the run has decided to offer. The run owns the decision; this
 * only draws it.
 */
function presentChoice() {
  if (!run) return;
  mode = "choosing";
  release();
  showChoiceScreen(
    run.pendingChoices,
    { rerollsLeft: run.rerollsLeft },
    {
      onPick: (id) => {
        if (!run) return;
        chooseAbility(run, id);
        // Everything the player has ever been offered goes into the Codex.
        rememberDiscovered(run.acquired.map((entry) => entry.id));
        clearScreen();
        mode = "playing";
        loop.reset();
      },
      onReroll: () => {
        if (!run || !rerollChoices(run)) return;
        presentChoice();
      },
    },
  );
}

/** @param {string[]} ids */
function rememberDiscovered(ids) {
  let changed = false;
  for (const id of ids) {
    if (!save.discovered.includes(id)) {
      save.discovered.push(id);
      changed = true;
    }
  }
  if (changed) saveGame(save);
}

function onDeath(payload) {
  if (!run) return;
  mode = "dead";
  release();

  // Cores are the meta currency: earned for depth reached and for the run's kills, and
  // always kept, which is what makes a failed run still worth something.
  const earned = Math.round(run.floorIndex * 12 + run.roomIndex * 2 + run.kills * 0.4);
  save.cores += earned;
  save.stats.bestFloor = Math.max(save.stats.bestFloor, run.floorIndex);
  if (payload?.won) save.stats.wins++;
  saveGame(save);

  const build = run.acquired.map((entry) => {
    const ability = ABILITIES_BY_ID.get(entry.id);
    return entry.stacks > 1 ? `${ability?.name} x${entry.stacks}` : `${ability?.name}`;
  });

  showDeathScreen(
    {
      time: run.time,
      kills: run.kills,
      floor: run.floorIndex,
      room: run.roomIndex + 1,
      cores: earned,
      build,
      won: Boolean(payload?.won),
    },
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

  // The run raises this itself on a room clear; the interface reacts to it rather than
  // deciding when a reward happens.
  if (run.awaitingChoice) presentChoice();
}

/** @param {number} alpha */
function render(alpha) {
  if (run && mode !== "menu" && mode !== "language") {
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
