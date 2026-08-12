/**
 * Entry point: wires the viewport, the loop, input and the state machine together.
 *
 * Phase 2 scope — one endless arena with four enemy archetypes, continuous auto-fire,
 * the shared damage pipeline and a death screen.
 */

import { createViewport, viewport } from "./core/viewport.js";
import { createLoop } from "./core/loop.js";
import { bindInput, release, onTap } from "./core/input.js";
import { loadSave, saveGame, flushSave } from "./core/storage.js";
import { on, EVENTS } from "./core/events.js";
import { setLanguage, t } from "./data/texts.js";
import { updateArena, confine } from "./game/arena.js";
import { createRun, updateRun, chooseAbility, rerollChoices } from "./game/run.js";
import { FLOOR_COUNT } from "./game/floor.js";
import { ABILITIES_BY_ID } from "./data/abilities.js";
import { renderScene } from "./render/scene.js";
import { renderHud, isPauseButtonHit } from "./render/hud.js";
import {
  initAudio,
  setAudioSettings,
  suspendAudio,
  resumeAudio,
  updateMusic,
  resetMusic,
  preloadTrack,
  playTrackUrl,
  trackPosition,
  pollKick,
  pauseTrack,
} from "./core/audio.js";
import { MUSIC } from "./data/balance.js";
import { setBpm, reportKick } from "./core/rhythm.js";
import {
  updateEffects,
  drawEffects,
  beginShake,
  endShake,
  clearEffects,
  setEffectSettings,
  drawLowHealthVignette,
} from "./render/effects.js";
import {
  attachFeedback,
  setHaptics,
  upgradeFeedback,
  bossPhaseFeedback,
  markUserGesture,
} from "./game/feedback.js";
import {
  clearScreen,
  showLanguageScreen,
  showMenuScreen,
  showPauseScreen,
  showDeathScreen,
  showChoiceScreen,
  showBuiltScreen,
} from "./ui/screens.js";
import {
  buildLabScreen,
  buildClassScreen,
  buildCodexScreen,
  buildSettingsScreen,
} from "./ui/menus.js";
import { CLASSES } from "./data/meta.js";
import { bindBackButton, acquireWakeLock, releaseWakeLock } from "./core/platform.js";

/** @type {import('./core/storage.js').SaveData} */
let save;
/** @type {'language'|'menu'|'playing'|'paused'|'dead'|'choosing'} */
let mode = "language";
/** @type {import('./game/run.js').Run|null} */
let run = null;
/** Which floor a run opens on and whether it skips straight to the boss — set from the
 * main menu's floor picker, so any floor or boss can be reached in one tap for testing. */
let testFloor = 1;
let testBossMode = false;

const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById("game"));

async function boot() {
  createViewport(canvas);
  updateArena();
  bindInput(canvas);

  // A tap consumed here never reaches the joystick math anyway (short presses barely move
  // the stick), so this cannot steal movement from the player — it only catches quick taps,
  // which dragging to move never produces.
  onTap((x, y) => {
    if (mode === "playing" && isPauseButtonHit(x, y)) {
      enterPause();
      return true;
    }
    return false;
  });

  save = await loadSave();
  applySettings();

  // Browsers and the Android WebView both refuse to start audio before a gesture, so the
  // context is created on the player's very first touch and never before.
  // The menu's track starts loading immediately, but can only begin playing after a gesture.
  preloadTrack(MUSIC.openingTracks[0].url);

  const unlockAudio = () => {
    initAudio();
    applySettings();
    markUserGesture();
    // From the very first touch on the title screen. Once a run starts, syncMusicToRoom()
    // takes over and switches to whatever track that run's opening room actually drew.
    applyTrack(MUSIC.openingTracks[0]);
  };
  canvas.addEventListener("pointerdown", unlockAudio, { once: true });
  document.addEventListener("click", unlockAudio, { once: true });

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
      suspendAudio();
    } else {
      resumeAudio();
    }
  });
  window.addEventListener("blur", release);

  // Android's back button pauses a run rather than leaving it, and needs two presses to
  // exit from the menu.
  bindBackButton({
    isInRun: () => mode === "playing",
    onPause: enterPause,
    onBack: () => {
      // Any screen that is not the main menu treats back as "return to the menu".
      if (mode !== "menu" && mode !== "language") {
        enterMenu();
        return true;
      }
      return false;
    },
  });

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
  releaseWakeLock();
  showMenuScreen(
    { cores: save.cores, bestFloor: save.stats.bestFloor, wins: save.stats.wins },
    {
      onPlay: startRun,
      onLab: () => openPanel(buildLabScreen),
      onClasses: () => openPanel(buildClassScreen),
      onCodex: () =>
        showBuiltScreen(buildCodexScreen(save, { onBack: enterMenu })),
      onSettings: () => openPanel(buildSettingsScreen),
    },
    {
      floorCount: FLOOR_COUNT,
      selectedFloor: testFloor,
      bossMode: testBossMode,
      onSelectFloor: (floor) => {
        testFloor = floor;
        enterMenu();
      },
      onToggleBoss: () => {
        testBossMode = !testBossMode;
        enterMenu();
      },
    },
  );
}

/**
 * Opens one of the persistent-state panels, wiring the shared save-and-apply behaviour so
 * each panel does not have to repeat it.
 * @param {(save: any, actions: any) => HTMLElement} builder
 */
function openPanel(builder) {
  showBuiltScreen(
    builder(save, {
      onBack: enterMenu,
      onChange: () => {
        saveGame(save);
        applySettings();
        setLanguage(save.language ?? "es");
      },
    }),
  );
}

/** Pushes saved settings into every subsystem that cares. */
function applySettings() {
  setAudioSettings({ sound: save.settings.sound, music: save.settings.music });
  setEffectSettings({ screenshake: save.settings.screenshake });
  setHaptics(save.settings.vibration);
}

function startRun() {
  clearScreen();
  updateArena();
  clearEffects();
  resetMusic();
  // Development shortcut: ?room=shop makes every room a shop, so a specific room type can
  // be looked at immediately. Vite strips this branch out of a production build entirely.
  const forcedRoom = import.meta.env.DEV
    ? new URLSearchParams(location.search).get("room") ?? ""
    : "";

  run = createRun(undefined, save.metaLevels, save.selectedClass, forcedRoom, testFloor, testBossMode);
  mode = "playing";
  lastBossPhase = 0;
  musicSilenceTimer = 0;
  roomSilenced = false;

  // Subscribed per run: createRun() clears listeners, so nothing leaks between expeditions.
  on(EVENTS.DEATH, onDeath);
  on(EVENTS.FLOOR_CLEAR, () => {
    musicSilenceTimer = FLOOR_CLEAR_SILENCE;
    pauseTrack();
  });
  // A cleared fight goes quiet — no music while looting and deciding — and only picks back
  // up once the player has actually walked into the next room.
  on(EVENTS.CLEAR_ROOM, () => {
    roomSilenced = true;
    pauseTrack();
  });
  on(EVENTS.ENTER_ROOM, () => {
    roomSilenced = false;
  });
  attachFeedback(run);
  // Lets the beat clock phase-lock to the real music. Absent in the simulator by design.
  run.audioPosition = trackPosition;

  save.stats.runs++;
  saveGame(save);
  acquireWakeLock();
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
        upgradeFeedback();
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

/**
 * Unlocks the classes earned by how far the run got.
 *
 * Reaching floor N means the boss of floor N-1 was beaten, so the unlock is derived from
 * depth rather than tracked separately and risking the two disagreeing.
 * @param {number} floorReached
 * @param {boolean} won
 */
function unlockClasses(floorReached, won) {
  const bossesBeaten = won ? 5 : floorReached - 1;
  for (let i = 0; i < CLASSES.length; i++) {
    const playerClass = CLASSES[i];
    // CLASSES is ordered so index i is unlocked by the i-th boss.
    if (i <= bossesBeaten && !save.unlockedClasses.includes(playerClass.id)) {
      save.unlockedClasses.push(playerClass.id);
    }
  }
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
  unlockClasses(run.floorIndex, Boolean(payload?.won));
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
  // The music was still playing under a paused game, which reads as broken: the run has
  // frozen, but you can hear it hasn't. suspendAudio()/resumeAudio() already do exactly this
  // for the app-backgrounding case, so pause reuses the same pair rather than growing its own.
  suspendAudio();
  showPauseScreen({
    onResume: () => {
      clearScreen();
      mode = "playing";
      resumeAudio();
      // Discard the time spent in the menu so the game does not fast-forward on resume.
      loop.reset();
    },
    onQuit: () => {
      resumeAudio();
      enterMenu();
    },
  });
}

/** Tracks the boss phase so a change can be announced exactly once. */
let lastBossPhase = 0;

/** Seconds of real silence held after a floor clears, before its next track starts. */
const FLOOR_CLEAR_SILENCE = 1.1;
/** Counts down from FLOOR_CLEAR_SILENCE; music stays off while this is positive. */
let musicSilenceTimer = 0;
/** True from a room's last kill until the player walks into the next room. Music stays off. */
let roomSilenced = false;

/**
 * Switches to a track and tells the beat clock its tempo.
 *
 * The run already set the tempo from data. This only overrides it when a file is missing and
 * a different one has to stand in, because the clock must always count the beat the player
 * can actually hear, not the one that was asked for.
 * @param {{bpm:number, url:string}} wanted
 */
function applyTrack(wanted) {
  const allTracks = [
    ...MUSIC.openingTracks,
    MUSIC.pedestalTrack,
    MUSIC.eliteTrack,
    MUSIC.bossTrack,
    ...MUSIC.combatTracks,
  ];
  const candidates = [
    wanted,
    // Everything else, nearest tempo first.
    ...allTracks
      .filter((entry) => entry.url !== wanted.url)
      .sort((a, b) => Math.abs(a.bpm - wanted.bpm) - Math.abs(b.bpm - wanted.bpm)),
  ];

  for (const entry of candidates) {
    if (playTrackUrl(entry.url)) {
      // Only a stand-in needs to correct the clock; the wanted tempo is already set.
      if (entry.url !== wanted.url) setBpm(entry.bpm);
      return;
    }
  }
}

/**
 * Plays whichever track the current room already chose for itself, at room creation.
 * @param {import('./game/run.js').Run} run
 */
function syncMusicToRoom(run) {
  if (run.room?.track) applyTrack(run.room.track);
}

/** @param {number} dt */
function update(dt) {
  updateEffects(dt);
  if (mode !== "playing" || !run) return;

  // Fed into the rhythm clock before the run advances, so updateRun()'s own updateRhythm()
  // call reads this step's real kick the moment it runs. Only main.js ever calls this — the
  // simulator and every game module never do, which is what keeps a live audio signal from
  // ever becoming something the simulation depends on.
  const kickResult = pollKick();
  reportKick(kickResult.available, kickResult.kick);

  updateRun(run, dt);

  const boss = run.room?.boss;
  // Two independent reasons music can be held off: a cleared floor gets a fixed beat of
  // silence before its next track picks up, and a cleared room stays quiet — no fixed
  // duration, just quiet — until the player actually walks into the next one. Both the real
  // soundtrack and the procedural fallback are held off while either is active.
  if (musicSilenceTimer > 0) musicSilenceTimer -= dt;
  if (musicSilenceTimer <= 0 && !roomSilenced) {
    // Cheap to call every step: it only does work when the wanted track actually changes.
    syncMusicToRoom(run);
    updateMusic(dt, run.floorIndex, Boolean(boss && !boss.dead), Math.random);
  }

  // A phase change is a moment, and it gets announced once.
  if (boss && !boss.dead && boss.phase !== lastBossPhase) {
    if (lastBossPhase > 0) bossPhaseFeedback();
    lastBossPhase = boss.phase;
  } else if (!boss) {
    lastBossPhase = 0;
  }

  // The run raises this itself on a room clear; the interface reacts to it rather than
  // deciding when a reward happens.
  if (run.awaitingChoice) presentChoice();
}

/** @param {number} alpha */
function render(alpha) {
  const ctx = viewport.ctx;

  if (run && mode !== "menu" && mode !== "language") {
    // Frozen states render the settled position rather than an interpolated one.
    const frozen = mode !== "playing";
    const hint = run.time < 6 ? t("tutorialMove") : run.time < 12 ? t("tutorialAuto") : "";

    beginShake(ctx);
    renderScene(run, frozen ? 1 : alpha, hint);
    drawEffects(ctx);
    endShake(ctx);

    // The vignette and HUD sit outside the shake, or the interface would wobble too. The
    // pause button itself is only drawn while actually playing: every other state already
    // covers the canvas with a DOM screen, so it would be inert chrome underneath one.
    drawLowHealthVignette(ctx, run.player.health / run.player.stats.maxHealth);
    renderHud(run, mode === "playing");
  } else {
    // Menus own the screen; keep the canvas clean behind them.
    ctx.fillStyle = "#05060a";
    ctx.fillRect(0, 0, viewport.width, viewport.height);
  }
}

const loop = createLoop(update, render);

boot().catch((error) => {
  console.error("Boot failed:", error);
});
