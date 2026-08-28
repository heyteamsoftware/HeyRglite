/**
 * Entry point: wires the viewport, the loop, input and the state machine together.
 *
 * Phase 2 scope — one endless arena with four enemy archetypes, continuous auto-fire,
 * the shared damage pipeline and a death screen.
 */

import { createViewport, viewport, resize as resizeViewport } from "./core/viewport.js";
import { createLoop } from "./core/loop.js";
import { bindInput, release, onTap } from "./core/input.js";
import { tapAsteroidAt } from "./game/asteroids.js";
import { loadSave, saveGame, flushSave, resetSaveData } from "./core/storage.js";
import { signInSilently, submitScore, showLeaderboard, getPlayerName } from "./core/playgames.js";
import { on, EVENTS } from "./core/events.js";
import { setLanguage, t } from "./data/texts.js";
import { updateArena, confine, arenaCenter } from "./game/arena.js";
import { dropPickup } from "./game/pickups.js";
import { activateGirlfriend } from "./game/girlfriend.js";
import { preloadPortraits } from "./render/portraits.js";
import { triggerCruiserSupport } from "./game/cruiser.js";
import { triggerAllySquad } from "./game/allies.js";
import {
  createRun,
  updateRun,
  chooseAbility,
  autoChooseAbility,
  rerollChoices,
  enterTutorial,
  runScore,
} from "./game/run.js";
import { ABILITIES, ABILITIES_BY_ID } from "./data/abilities.js";
import { abilityLevelName } from "./game/abilities.js";
import {
  renderScene,
  drawRoomAnnouncement,
  drawFloorAnnouncement,
  drawCharacterAnnouncement,
  drawPedestalLabels,
  drawHintLabels,
  drawStarfield,
  drawMenuBackdrop,
  drawEclipseOverlay,
  drawPlayerHull,
} from "./render/scene.js";
import { renderHud, isPauseButtonHit } from "./render/hud.js";
import {
  initAudio,
  setAudioSettings,
  suspendAudio,
  resumeAudio,
  updateMusic,
  resetMusic,
  preloadTrack,
  preloadVoice,
  preloadSquelch,
  playTrackUrl,
  trackPosition,
  pollKick,
  pauseTrack,
  playVoice,
  stopVoice,
  BOSS_VOICE_VOLUME,
  setMothershipPresence,
  setRoomReverb,
} from "./core/audio.js";
import { enemies } from "./game/enemies.js";
import { enemyShots } from "./game/projectiles.js";
import { clamp } from "./core/math.js";
import { MUSIC, applyShipColor } from "./data/balance.js";
import { setBpm, reportKick } from "./core/rhythm.js";
import {
  updateEffects,
  drawEffects,
  beginShake,
  endShake,
  clearEffects,
  setEffectSettings,
  setEffectClarity,
  drawLowHealthVignette,
  flashAmount,
  aberrationAmount,
} from "./render/effects.js";
import { applyPost } from "./render/post.js";
import {
  attachFeedback,
  setHaptics,
  upgradeFeedback,
  DEATH_SCREEN_DELAY,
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
  showDeniedRewardScreen,
  showBuiltScreen,
  showResumePrompt,
  showModeIntroScreen,
} from "./ui/screens.js";
import {
  buildClassScreen,
  buildCodexScreen,
  buildSettingsScreen,
  buildJukeboxScreen,
  buildShipColorScreen,
} from "./ui/menus.js";
import { CLASSES } from "./data/meta.js";
import { bindBackButton, acquireWakeLock, releaseWakeLock } from "./core/platform.js";

/** @type {import('./core/storage.js').SaveData} */
let save;
/** @type {'language'|'menu'|'playing'|'paused'|'dead'|'choosing'} */
let mode = "language";
/** @type {import('./game/run.js').Run|null} */
let run = null;
/** A run quit back to the menu mid-flight, kept alive rather than discarded so "Jugar" can
 * offer to pick it back up. Cleared the instant the player either resumes it or explicitly
 * starts fresh — never carried past that choice. Only ever set from a run still in progress,
 * never from one that already ended (death/victory has its own menu return with nothing to
 * resume).
 * @type {import('./game/run.js').Run|null} */
let pausedRun = null;
/** The signed-in Play Games player's display name, for the menu's "Login: X" indicator.
 * Null until (if ever) signInSilently() succeeds and this resolves.
 * @type {string|null} */
let playerName = null;
/** A free-running clock for the menu's own animated backdrop — ticks whenever a run isn't. */
let menuTime = 0;
/**
 * Whether the choice screen is currently up. Tracked separately from `mode`, because an
 * orb-triggered choice leaves `mode` at `"playing"` (see `presentChoice()`) so the run keeps
 * simulating underneath it — `update()` would otherwise call `presentChoice()` again on
 * every single frame the choice stays open, since nothing else would be stopping it.
 */
let choiceScreenOpen = false;
/** Which floor a run opens on and whether it skips straight to the boss. No longer set from
 * the menu (the floor/boss picker was pulled out of it), so these just sit at their defaults
 * now — kept as `startRun()`'s own default values rather than removed outright. */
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

  // A direct tap on an asteroid breaks it, same as a shot would — its first crack, right
  // under the player's own finger, reads as a deliberate action rather than incidental fire.
  onTap((x, y) => {
    if (mode !== "playing" || !run) return false;
    return tapAsteroidAt(run, x, y);
  });

  save = await loadSave();
  applySettings();
  applyShipColor(save.shipColor);
  // Fire-and-forget: never awaited, never blocks boot. Succeeds quietly on a device already
  // signed into Play Games, does nothing otherwise — there is no explicit login button. Once
  // it resolves, re-render the menu (if that's still what's on screen) so the "Login: X"
  // indicator appears without the player having to do anything.
  signInSilently().then(async (ok) => {
    if (!ok) return;
    playerName = await getPlayerName();
    if (mode === "menu") enterMenu();
  });

  // Browsers and the Android WebView both refuse to start audio before a gesture, so the
  // context is created on the player's very first touch and never before.
  // The menu's track starts loading immediately, but can only begin playing after a gesture.
  preloadTrack(MUSIC.mainMenuTrack.url);
  preloadPortraits();

  const unlockAudio = () => {
    initAudio();
    applySettings();
    markUserGesture();
    // From the very first touch on the title screen. Once a run starts, syncMusicToRoom()
    // takes over and switches to whatever track that run's opening room actually drew.
    applyTrack(MUSIC.mainMenuTrack);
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
      // `!choiceScreenOpen` matters for the same reason bindBackButton()'s own isInRun check
      // needs it — the orb jump's mid-flight choice deliberately leaves `mode` at `"playing"`
      // (see presentChoice()) so the cruise keeps simulating underneath it. Without this,
      // backgrounding would pause right over that live choice screen, wiping its buttons off
      // the DOM; resuming would find `choiceScreenOpen` still true and nothing left on screen
      // to make the choice with, stranding the run. rAF already stops firing while hidden, so
      // skipping the pause here costs nothing — the screen just sits there, untouched, same as
      // it would for an ordinary pedestal choice.
      if (mode === "playing" && !choiceScreenOpen) enterPause();
      flushSave();
      suspendAudio();
    } else {
      resumeAudio();
      // The native shell re-hides the system bars on every focus regain (see MainActivity's
      // onWindowFocusChanged), with the same brief settling delay createViewport() already
      // works around at boot — this is that same fix, for coming back from the app switcher
      // or the lock screen rather than for the very first launch. Both the viewport and the
      // arena that is derived from it need re-measuring, unlike createViewport()'s own
      // re-trigger, which has to go through a dispatched event instead to reach this same
      // pair without a circular import between the two modules.
      setTimeout(() => {
        resizeViewport();
        updateArena();
      }, 120);
    }
  });
  window.addEventListener("blur", release);

  // Android's back button pauses a run rather than leaving it, and needs two presses to
  // exit from the menu.
  bindBackButton({
    // `!choiceScreenOpen` matters specifically for the orb jump's mid-flight choice, which
    // leaves `mode` at `"playing"` on purpose (see presentChoice()) — without this, back
    // would pause over it, and resuming would find `choiceScreenOpen` still true and never
    // re-present the screen the pause just erased, stranding the run on a choice with
    // nothing on screen to make it with. Falling through to onBack()'s menu exit instead
    // matches what already happens if back is pressed during an ordinary pedestal choice.
    isInRun: () => mode === "playing" && !choiceScreenOpen,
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

/**
 * Returns to the menu, preserving whatever run was in progress so "Jugar" can offer to
 * resume it. The tutorial and a run that already ended (death/victory already ran their own
 * summary screen before calling this) have nothing worth resuming, so only a genuine
 * mid-flight quit stashes anything.
 */
function enterMenu() {
  if (run && !run.over && !run.tutorial) pausedRun = run;
  mode = "menu";
  run = null;
  releaseWakeLock();
  // main_menu.mp3 belongs to the menu alone — coming back here (death, quitting mid-run)
  // always returns to it, whatever the last room happened to be playing.
  applyTrack(MUSIC.mainMenuTrack);
  // Every test-menu button — "PROBAR PANTALLAS", the floor/boss jump, the medic-ship and
  // comms-test shortcuts — is pulled from the menu, by request. Their own screens/handlers
  // (buildTestScreen(), showCommsTestScreen(), the floorPicker() UI) are left in place rather
  // than deleted, since they still work fine and cost nothing sitting unused; this is only
  // about what the menu itself offers. `onTestScreens` and the `testTools` argument are
  // simply omitted below — showMenuScreen()'s own `if (actions.onTestScreens)` / `if
  // (testTools)` checks are what keep those buttons off the menu.

  showMenuScreen(
    {
      cores: save.cores,
      bestFloor: save.stats.bestFloor,
      wins: save.stats.wins,
      playerName,
      infinityUnlocked: save.infinityUnlocked,
      hardUnlocked: save.hardUnlocked,
      wavesModeUnlocked: save.wavesModeUnlocked,
      bestWave: save.stats.bestWave,
    },
    {
      // Wrapped rather than passed directly: button() hands the click event through as the
      // first argument, which startRun() would otherwise misread as its options object.
      // A run quit mid-flight takes priority over everything else "Jugar" might do — offer to
      // pick it back up before ever considering a fresh one (and so before the first-launch
      // tutorial redirect below, which only matters when there is nothing to resume).
      onPlay: () => {
        if (pausedRun) {
          showResumePrompt({
            onResume: () => {
              const resumed = pausedRun;
              pausedRun = null;
              if (!resumed) return;
              run = resumed;
              mode = "playing";
              clearScreen();
              resumeAudio();
              syncMusicToRoom(resumed);
              loop.reset();
            },
            onNewRun: () => {
              pausedRun = null;
              if (!save.tutorialDone) {
                save.tutorialDone = true;
                saveGame(save);
                startRun({ tutorial: true });
                return;
              }
              startRun();
            },
          });
          return;
        }
        // On first launch "Jugar" is silently redirected into the tutorial — everyone plays
        // it at least once, whether they meant to open it or not. tutorialDone is set the
        // moment it starts, not when it finishes, so backing out mid-tutorial doesn't loop it
        // forever.
        if (!save.tutorialDone) {
          save.tutorialDone = true;
          saveGame(save);
          startRun({ tutorial: true });
          return;
        }
        startRun();
      },
      onInfinityMode: () => {
        showModeIntroScreen({
          titleKey: "infinityIntroTitle",
          bodyKey: "infinityIntroBody",
          onStart: () => startRun({ infinity: true }),
          onBack: enterMenu,
        });
      },
      onInfinityHard: () => {
        showModeIntroScreen({
          titleKey: "infinityHard",
          bodyKey: "infinityHardIntroBody",
          onStart: () => startRun({ infinity: true, hard: true }),
          onBack: enterMenu,
        });
      },
      onArcadeHard: () => {
        showModeIntroScreen({
          titleKey: "arcadeHard",
          bodyKey: "arcadeHardIntroBody",
          onStart: () => startRun({ hard: true }),
          onBack: enterMenu,
        });
      },
      onWavesMode: () => {
        showModeIntroScreen({
          titleKey: "wavesModeIntroTitle",
          bodyKey: "wavesModeIntroBody",
          onStart: () => startRun({ waves: true }),
          onBack: enterMenu,
        });
      },
      onShipColor: () => openPanel(buildShipColorScreen),
      onClasses: () => openPanel(buildClassScreen),
      onCodex: () =>
        showBuiltScreen(buildCodexScreen(save, { onBack: enterMenu })),
      // The menu's own track has to get out of the way — the jukebox plays through a
      // completely separate native player now, so the two would otherwise overlap. Leaving
      // the jukebox needs no explicit resume: enterMenu() already re-applies the menu track
      // itself on every return trip.
      onJukebox: () => {
        pauseTrack();
        showBuiltScreen(buildJukeboxScreen({ onBack: enterMenu }));
      },
      onSettings: () => openPanel(buildSettingsScreen),
      // Opens Google's own leaderboard overlay — no in-app screen to build or maintain. A
      // silent no-op on a device with no Play Games account, or in a browser during dev.
      onLeaderboard: () => showLeaderboard(),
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
      onReset: async () => {
        // A full wipe back to a fresh save. Reloading is the simplest way to get every
        // in-memory module — save, stats, unlocked classes, the lot — back to a consistent
        // zero state, rather than manually resetting each one by hand.
        await resetSaveData();
        location.reload();
      },
    }),
  );
}

/**
 * A plain combat room's round number matches its position within the current floor, 1-based
 * and reset every floor — room 1 of floor 2 says "round 1" again, exactly like room 1 of
 * floor 1 did, not a running count across the whole run.
 */
const ROUND_CLIPS = [1, 2, 3, 4, 5, 6, 7].map((n) => `audio/vo/round${n}.mp3`);

/** Per-boss encounter reaction, keyed by boss id — the player's own card/line the first moment
 *  a specific fight starts, instead of the generic "playerBigOne" every other boss falls back
 *  to (see the isBoss branch in announceRoom's playSequencedVoice callback below). */
const BOSS_ENCOUNTER_LINES = {
  devourer: ["playerVsDevourer", "audio/vo/player_vsdevorador.mp3"],
  clockmaker: ["playerVsClockmaker", "audio/vo/player_vsclock.mp3"],
  mirror: ["playerVsMirror", "audio/vo/player_vsespejo.mp3"],
  swarm: ["playerVsSwarm", "audio/vo/player_abejas.mp3"],
};

/** The character's own introduction — ten interchangeable lines, one picked at random the one
 *  time real floor 1's own 1-1 opens (see maybePlayStartLine() below). */
const PLAYER_START_LINES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/**
 * The character's own introduction, once per run, the first time real floor 1's own 1-1 opens.
 * Two different paths land here: a fresh non-tutorial run reaches it directly (through
 * startRun()'s own post-createRun block, before the ENTER_ROOM listener exists to hear that
 * first room), while a run that just finished the tutorial reaches the very same room through
 * advance()/enterRoom() instead — which does fire ENTER_ROOM — so this is called from both
 * places rather than just the first. The startLinePlayed latch (reset per run) keeps it to
 * exactly one line no matter which path got there.
 * @param {import('./game/run.js').Run} run @param {import('./game/room.js').Room|null} room
 */
function maybePlayStartLine(run, room) {
  if (startLinePlayed || !room || room.floor?.index !== 1 || room.roomIndex !== 0) return;
  startLinePlayed = true;
  const askedBy = run;
  const n = 1 + Math.floor(Math.random() * PLAYER_START_LINES.length);
  // A beat longer than the ordinary SILENT_REPLY_DELAY — this is the very first thing the
  // player hears from their own character, so it gets an extra second to let the room's own
  // arrival settle before he speaks, rather than talking the instant the screen appears.
  setTimeout(() => {
    if (!run || run !== askedBy) return;
    triggerCharacterAnnounce("rgplayer", t(/** @type {any} */ (`playerStart${n}`)), run.time);
    playSequencedVoice(`audio/vo/player_start${n}.mp3`);
  }, SILENT_REPLY_DELAY + 3000);
}

/** Boss battle chatter: one random line every so often while the fight is actually live. */
const BOSS_LINE_CLIPS = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `audio/vo/boss_scream${n}.mp3`);
/** The narrator's own dedicated line for this encounter — "BOUNTY HUNTER!" — the same role
 *  boss_fight.mp3/round1.mp3/elite_combat.mp3 play for every other room type. Used to live
 *  mixed into the character pool below with only a 1-in-5 chance of ever actually playing,
 *  and even then arriving on a blind delay instead of firing first like every other room's
 *  narrator line — this is what "the narrator doesn't always speak" turned out to be. */
const BOUNTY_ENCOUNTER_NARRATOR_CLIP = "audio/vo/bounty_hunter_intro.mp3";
/** The bounty hunter's own entrance line, picked at random each time it drops in — so three
 *  run-long encounters with the same rival never repeat the exact same line. */
const BOUNTY_INTRO_CLIPS = [
  "audio/vo/bh_2.mp3",
  "audio/vo/bh_3.mp3",
  "audio/vo/bh_4.mp3",
  "audio/vo/bh_5.mp3",
];
const BOSS_LINE_INTERVAL_MIN = 9;
const BOSS_LINE_INTERVAL_SPREAD = 7;
let bossLineTimer = BOSS_LINE_INTERVAL_MIN;

/**
 * The fight announcer: one voice line on entering a room worth calling out, plus a banner
 * text for the rooms distinctive enough to earn one (never a plain combat room, whose round
 * number is heard, not read). Silent for treasure, shop, rest and altar rooms.
 * @param {import('./game/room.js').Room|null} room
 * @param {number} time current run time, so the banner knows when it started
 */
function announceRoom(room, time) {
  if (!room || room.state !== "fighting") return;

  let clip = "";
  if (room.type === "boss") {
    clip = "audio/vo/boss_fight.mp3";
    triggerAnnounceText(t("roomType_boss"), time);
    // No comms card for the boss itself (see below), so its Lore entry has to unlock right
    // here instead of riding triggerCharacterAnnounce() the way every other cast member's does.
    if (room.boss) rememberDiscoveredCharacter(room.boss.id);
  } else if (room.type === "elite") {
    clip = "audio/vo/elite_combat.mp3";
    triggerAnnounceText(t("roomType_elite"), time);
  } else if (room.rescue) {
    clip = "audio/vo/proteger_aliados.mp3";
    triggerAnnounceText(t("hudRescue"), time);
  } else if (room.survival) {
    clip = "audio/vo/survival_zone.mp3";
    triggerAnnounceText(t("hudSurvival"), time);
  } else if (room.minefield) {
    clip = "audio/vo/mined_zone.mp3";
    triggerAnnounceText(t("hudMinefield"), time);
  } else if (room.asteroidField) {
    clip = "audio/vo/asteroides.mp3";
    triggerAnnounceText(t("hudAsteroidField"), time);
  } else if (room.special) {
    clip = "audio/vo/special_combat.mp3";
    triggerAnnounceText(t("hudSpecialCombat"), time);
  } else if (room.type === "combat") {
    clip = ROUND_CLIPS[Math.min(room.roomIndex, ROUND_CLIPS.length - 1)];
    triggerAnnounceText(`${t("hudRoundPrefix")} ${room.roomIndex + 1}`, time);
  } else if (room.type === "waves") {
    // No dedicated voice line recorded for this yet — the banner alone still marks the start
    // clearly. `clip` stays empty, so the guard right below returns before trying to play one.
    triggerAnnounceText(t("wavesMode"), time);
  }
  if (!clip) return;

  // The narrator's own line — queued through playSequencedVoice() like everything else, but
  // since a room's own intro is announced right as the room starts, in practice nothing else
  // has had a chance to grab the mic first, so this is what makes the narrator "go first" in
  // the vast majority of real cases.
  const isRescue = room.rescue;
  const isBoss = room.type === "boss";
  playSequencedVoice(
    clip,
    () => {
      // The distress call itself, chained right after the room's own intro line rather than
      // played over it — "protege al crucero" first, then the call for help, not both at once.
      // Routed through the same communication card every other ally uses, bomber portrait and
      // all, rather than a bare voice line with nothing on screen.
      if (isRescue) triggerCommunication("bomber", "protectAlliesHelp", "audio/vo/cruiser_help.mp3");
      // Every boss fight gets the player's own reaction card — no card for the boss itself,
      // just RGPlayer sizing up whatever just showed up. A few bosses get their own specific
      // line instead of the generic one; the rest fall back to "playerBigOne".
      if (isBoss && run) {
        const askedBy = run;
        const [textKey, clip] = BOSS_ENCOUNTER_LINES[room.boss?.id] ?? [
          "playerBigOne",
          "audio/vo/player_bigone.mp3",
        ];
        setTimeout(() => {
          if (!run || run !== askedBy) return;
          triggerCharacterAnnounce("rgplayer", t(/** @type {any} */ (textKey)), run.time);
          playSequencedVoice(clip);
        }, SILENT_REPLY_DELAY);
      }
    },
    // The narrator's own room-intro line — no face, no card, just the game itself announcing
    // what kind of room this is. Never a radio transmission.
    false,
  );
}

/**
 * Which acoustic space a room actually is, as far as the reverb is concerned — see
 * ROOM_REVERB_SCALE in core/audio.js for what each key sounds like. A room's `type` alone is
 * not enough: an asteroid-field room and a corridor fight are both `"combat"` and should sound
 * nothing alike, so the variant flags are resolved here, most distinctive first.
 * @param {import('./game/room.js').Room|null|undefined} room
 * @returns {string}
 */
function reverbKeyFor(room) {
  if (!room) return "";
  if (room.asteroidField) return "asteroidField";
  if (room.survival) return "survival";
  if (room.rescue) return "rescue";
  if (room.minefield) return "minefield";
  return room.type;
}

/** The banner's own state: what it says and when it started. Empty label means "not showing". */
let announceLabel = "";
let announceStart = 0;

/** @param {string} label @param {number} time */
function triggerAnnounceText(label, time) {
  announceLabel = label;
  announceStart = time;
}

/** The floor announcement's own state — same "empty name means not showing" pattern as the
 *  banner above. `floorAnnounceIndex` is the last floor actually announced, which is what stops
 *  a re-entry into the same floor (a bounty interception resuming its jump, say) announcing it
 *  twice. */
let floorAnnounceName = "";
let floorAnnounceIndex = 0;
let floorAnnounceStart = 0;
/** Floor last announced, so arriving at the same one again never repeats it. -1 before any. */
let floorAnnounced = -1;
/** Latches once the character's own floor-1-1 introduction has played for the current run —
 *  see maybePlayStartLine(). Reset per run alongside floorAnnounced above. */
let startLinePlayed = false;

/** The character card's own state: portrait id, its line, and when it started. An empty
 *  portrait means "not showing" — same pattern the banner text above uses. */
let charAnnouncePortrait = "";
let charAnnounceText = "";
let charAnnounceStart = 0;
/** Seconds left until the next unprompted idle line — reset in startRun() and re-rolled every
 *  time one actually fires (see update()). */
let rgIdleTimer = 0;
/** @returns {number} */
function nextRgIdleDelay() {
  // Stretched to a quarter the original pace (was 45-90s) — see RG_CHATTER_SCALE's own doc.
  return (45 + Math.random() * 45) / RG_CHATTER_SCALE;
}
/** RGPlayer's unprompted banter (triggerRgLine's own calls) reads as too talkative at its
 *  original pace — every chance passed to triggerRgLine() and the idle timer above are scaled
 *  by this, cutting the actual chatter down to a quarter of what it was. Deliberately not
 *  applied to the *fixed* replies in the ally/rival exchanges (triggerCommunication() and its
 *  own PLAYER_REPLIES pool) — those stay exactly as often as the events that trigger them. */
const RG_CHATTER_SCALE = 0.25;

/**
 * Puts up the visual-novel-style announcer card: a portrait sliding in with a line of
 * dialogue. Used for events that deserve a face and a sentence rather than just the plain
 * banner text above — the medic ship's arrival is the first of these.
 * @param {string} portrait @param {string} message @param {number} time
 */
function triggerCharacterAnnounce(portrait, message, time) {
  charAnnouncePortrait = portrait;
  charAnnounceText = message;
  charAnnounceStart = time;
  // Every character-carded moment in the game funnels through this one function — the Lore
  // tab's own "met in a run" tracking piggybacks on it rather than needing its own call at
  // every individual trigger site.
  rememberDiscoveredCharacter(portrait);
}

/** The player's own generic thank-you pool — a random pick plays whenever an ally arrives
 *  without a specific response of its own (medical, bomber, cruiser). */
const PLAYER_REPLIES = [
  ["audio/vo/Player_ThankYou.mp3", "playerThankYou"],
  ["audio/vo/Player_YouAreTheBest.mp3", "playerYouAreTheBest"],
  ["audio/vo/Player_Amaze.mp3", "playerAmaze"],
  ["audio/vo/player_justintime.mp3", "playerJustInTime"],
];
/** Real time between a silent (no voice clip of its own) arrival line and the player's own
 *  reply — bomber and cruiser have no arrival mp3 yet, so there's no clip end to chain off. */
const SILENT_REPLY_DELAY = 1400;

/**
 * The shared two-beat exchange every ally/rival arrival plays: the character's own card (and
 * voice line, if it has one), then — once that finishes — the player's own reply card and
 * voice line right after. Mirrors the narrator-then-character ordering rule everywhere else in
 * this file: whoever arrives always speaks first, the player always answers second.
 * @param {string} portrait @param {string} lineTextKey @param {string} clip empty for a
 *   character with no arrival voice clip of its own — the reply still follows, just after a
 *   flat delay instead of the clip's own `onended`.
 * @param {[string,string]} [reply] a specific [clip, textKey] pair — bounty and the girlfriend
 *   each get one of their own rather than drawing from the generic pool above.
 * @param {number} [replyDelayMs] a fixed real-time delay for the reply instead of chaining off
 *   the line clip's own end — the bounty hunter's own encounter uses this so the reply lands
 *   at a set 7s from the encounter, not whenever that particular line happens to finish.
 */
function triggerCommunication(portrait, lineTextKey, clip, reply, replyDelayMs) {
  if (!run) return;
  // Captured once, up front: the clip's `onended` (or a timer) fires whenever the audio/timer
  // actually resolves, which can land well after the player has quit this run and started a
  // new one. Without pinning down which run asked for this exchange, `respond()` would fire
  // against whatever `run` now points to — a brand new run getting a leftover player reply
  // card the instant it starts, from a conversation it was never part of.
  const askedBy = run;
  triggerCharacterAnnounce(portrait, t(/** @type {any} */ (lineTextKey)), run.time);
  const [replyClip, replyTextKey] =
    reply ?? PLAYER_REPLIES[Math.floor(Math.random() * PLAYER_REPLIES.length)];
  const respond = () => {
    if (!run || run !== askedBy) return;
    triggerCharacterAnnounce("rgplayer", t(/** @type {any} */ (replyTextKey)), run.time);
    playSequencedVoice(replyClip);
  };
  if (replyDelayMs != null) setTimeout(respond, replyDelayMs);
  else if (clip) playSequencedVoice(clip, respond);
  else setTimeout(respond, SILENT_REPLY_DELAY);
}

/**
 * RGPlayer's own unprompted banter — 25 one-off lines (see public/audio/vo/rgplayer/), grouped
 * by the moment each one actually fits. No reply chain here: these are the player talking to
 * themselves, not a two-way exchange.
 */
const RG_LINE_GROUPS = {
  /** Clearing a room / a kill streak. */
  clear: [1, 2, 3, 4, 5],
  /** Picking up gold. */
  gold: [6, 7],
  /** A dodge, or any close call that reads as "that shouldn't have worked". */
  dodge: [9, 10, 11, 12],
  /** Taking a real hit. */
  hit: [13, 14, 15],
  /** Walking into a new combat/elite/boss room. */
  room: [16, 17, 18],
  /** Picking an epic or legendary ability. */
  rare: [19, 20],
  /** A revive — the only one of these moments the player is still around to actually see. */
  death: [21, 22],
  /** Background chatter with no trigger of its own — see the idle timer in update(). */
  idle: [23, 24, 25],
};
/** Minimum real seconds between any two RGPlayer banter lines, so the chatter reads as
 *  occasional colour rather than a running commentary talking over everything else. */
const RG_LINE_COOLDOWN = 14;
let rgLineCooldownUntil = 0;

/**
 * @param {keyof typeof RG_LINE_GROUPS} group @param {number} [chance] 0..1, checked before the
 *   cooldown so a group that's meant to be rare (gold, hit) doesn't eat the shared cooldown
 *   window on every single trigger.
 */
function triggerRgLine(group, chance = 1) {
  if (!run || performance.now() < rgLineCooldownUntil) return;
  const scaled = chance * RG_CHATTER_SCALE;
  if (scaled < 1 && Math.random() > scaled) return;
  const options = RG_LINE_GROUPS[group];
  const n = options[Math.floor(Math.random() * options.length)];
  rgLineCooldownUntil = performance.now() + RG_LINE_COOLDOWN * 1000;
  triggerCharacterAnnounce("rgplayer", t(/** @type {any} */ (`rgLine_${n}`)), run.time);
  playSequencedVoice(`audio/vo/rgplayer/${n}.mp3`);
}

/**
 * Hands out a number of distinct random abilities immediately, for the test menu — a fresh
 * empty kit is not what someone jumping straight to floor 4's treasure room wants to see.
 * Real randomness rather than the run's own seeded rng: this only ever runs from a menu
 * button, never inside the deterministic simulation.
 * @param {import('./game/run.js').Run} run @param {number} count
 */
function grantRandomTestAbilities(run, count) {
  const pool = ABILITIES.slice();
  for (let i = 0; i < count && pool.length > 0; i++) {
    const index = Math.floor(Math.random() * pool.length);
    chooseAbility(run, pool[index].id);
    pool.splice(index, 1);
  }
}

/** Pushes saved settings into every subsystem that cares. */
function applySettings() {
  setAudioSettings({
    musicVolume: save.settings.musicVolume,
    voiceVolume: save.settings.voiceVolume,
    sfxVolume: save.settings.sfxVolume,
  });
  setEffectSettings({ screenshake: save.settings.screenshake });
  setHaptics(save.settings.vibration);
}

/**
 * @param {{ tutorial?: boolean, forceRoomType?: string, forceRoomVariant?: string,
 *   forceEnemyId?: string, startFloor?: number, startAtBoss?: boolean,
 *   grantRandomAbilities?: number, infinity?: boolean, hard?: boolean, waves?: boolean,
 *   testMedic?: boolean,
 *   testCommsKind?: 'girlfriend'|'bounty'|'bomber'|'cruiser', testCommsBalls?: boolean }} [options]
 */
function startRun(options = {}) {
  const {
    tutorial = false,
    infinity = false,
    // Infinity Hard: only ever true alongside `infinity` — see the menu's own onInfinityHard.
    hard = false,
    // Modo Oleadas: mutually exclusive with infinity/hard in practice (the menu never offers
    // both at once), but nothing here enforces that — see createRun()'s own `wavesMode` param.
    waves = false,
    forceRoomType = "",
    forceRoomVariant = "",
    forceEnemyId = "",
    startFloor = testFloor,
    startAtBoss = testBossMode,
    // Any run that opens straight onto a boss hands out a build first: base stats against a
    // floor-five boss is not a test of the boss, it is a test of nothing. The test-menu boss
    // buttons pass this explicitly; the floor picker's own BOSS toggle gets it by default.
    grantRandomAbilities = startAtBoss ? 6 : 0,
    // The medic-ship test button: calls it in the instant the run starts, rather than waiting
    // on the real asteroid-drop roll.
    testMedic = false,
    // The comms-test screen's other four balls: which exchange to fire the instant the run
    // starts and every listener is wired up. Medical reuses testMedic above instead of this,
    // since it already exists and drops the real orb.
    testCommsKind = "",
    // Drops four coloured pickups spread across the arena — bombers, cruiser, the "protect
    // the allies" distress call, and medical — each the real orb its own real trigger drops,
    // so flying to one and touching it exercises the exact same collection path as a genuine
    // run rather than skipping straight to the result.
    testCommsBalls = false,
  } = options;

  clearScreen();
  updateArena();
  clearEffects();
  choiceScreenOpen = false;
  resetMusic();
  // Warmed up now rather than left to their own first `new Audio()` at the exact moment the
  // encounter needs them — the bounty hunter's own lines are the one voice cue in the game
  // that can fire well before the player has heard anything else this run, so there is no
  // earlier line's own cold-start to have quietly done this favour for them already.
  preloadVoice(BOUNTY_ENCOUNTER_NARRATOR_CLIP);
  for (const clip of BOUNTY_INTRO_CLIPS) preloadVoice(clip);
  preloadVoice("audio/vo/bounty_hunter_death.mp3");
  preloadVoice("audio/vo/girlfriend_join.mp3");
  preloadVoice("audio/vo/gf_goodbye.mp3");
  preloadVoice("audio/vo/player_goodbyegf.mp3");
  preloadVoice("audio/vo/medical2.mp3");
  for (const [clip] of PLAYER_REPLIES) preloadVoice(clip);
  preloadVoice("audio/vo/playervsbounty_youagain.mp3");
  preloadVoice("audio/vo/player_firstbounty.mp3");
  preloadVoice("audio/vo/player_bountywhere.mp3");
  preloadVoice("audio/vo/player_bountydeath.mp3");
  preloadVoice("audio/vo/okayerandgf_iloveyoutoo.mp3");
  preloadVoice("audio/vo/bombers_coming.mp3");
  preloadVoice("audio/vo/battle_cruiser_coming.mp3");
  preloadVoice("audio/vo/player_bigone.mp3");
  preloadVoice("audio/vo/player_bosssaying.mp3");
  preloadVoice("audio/vo/player_vsdevorador.mp3");
  preloadVoice("audio/vo/player_vsclock.mp3");
  preloadVoice("audio/vo/player_vsespejo.mp3");
  preloadVoice("audio/vo/player_abejas.mp3");
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9]) preloadVoice(`audio/vo/boss_scream${n}.mp3`);
  for (const n of PLAYER_START_LINES) preloadVoice(`audio/vo/player_start${n}.mp3`);
  for (let n = 1; n <= 25; n++) preloadVoice(`audio/vo/rgplayer/${n}.mp3`);
  preloadSquelch();
  // Development shortcut: ?room=shop makes every room a shop, so a specific room type can
  // be looked at immediately. Vite strips this branch out of a production build entirely.
  const devRoom = import.meta.env.DEV
    ? new URLSearchParams(location.search).get("room") ?? ""
    : "";

  decayAbilityFamiliarity();
  run = createRun(
    undefined,
    save.metaLevels,
    save.selectedClass,
    forceRoomType || devRoom,
    startFloor,
    startAtBoss,
    forceRoomVariant,
    forceEnemyId,
    waves,
    save.abilityFamiliarity,
  );
  run.infinityMode = infinity;
  run.hardMode = hard;
  if (tutorial) enterTutorial(run);
  if (grantRandomAbilities > 0) grantRandomTestAbilities(run, grantRandomAbilities);
  if (testMedic) run.player.health = run.player.stats.maxHealth * 0.4;
  mode = "playing";
  lastBossPhase = 0;
  musicSilenceTimer = 0;
  roomSilenced = false;
  // The voice mic has to be handed back explicitly too. Dying or quitting mid-line leaves
  // `voiceSilenced` true — its own release only ever comes from that clip's `onended`, which
  // the new run has no reason to wait on — and that flag is what gates the music (see
  // update()), so without this a run started at the wrong moment could play in total silence
  // from beginning to end. The queue is dropped for the same reason: lines banked behind a
  // line from the *last* run have no business talking over this one.
  voiceSilenced = false;
  voiceQueue.length = 0;
  // Belt and braces on top of triggerCommunication()'s own run-pinning: nothing from the last
  // run's conversation should still be on screen the instant this one's first frame renders.
  charAnnouncePortrait = "";
  // Same reasoning for the floor card, plus the "already announced" latch: a fresh run has to
  // be able to announce floor 1 again, which it could not if the last run left the latch set.
  floorAnnounceName = "";
  floorAnnounced = -1;
  startLinePlayed = false;
  rgLineCooldownUntil = 0;
  rgIdleTimer = nextRgIdleDelay();

  // Subscribed per run: createRun() clears listeners, so nothing leaks between expeditions.
  on(EVENTS.DEATH, onDeath);
  // The mothership family and the snake/chainer never get a comms card of their own — the
  // Lore tab counts actually meeting one on screen as "discovered" instead, the same way the
  // boss branch above does for a room's own boss. Every spawn, whatever its id, also fills in
  // the Codex's own Enemies tab the same way.
  on(EVENTS.ENEMY_SPAWNED, ({ id }) => {
    if (id === "mothership" || id === "mothershipMini" || id === "mothershipTitan" || id === "mothershipMega") {
      rememberDiscoveredCharacter("mothership");
    } else if (id === "snake" || id === "chainer") {
      rememberDiscoveredCharacter("serpent");
    }
    rememberDiscoveredEnemy(id);
  });
  // The bounty hunter intercepts mid-jump, right after the room it interrupted already fired
  // its own CLEAR_ROOM and went quiet — no ENTER_ROOM ever follows to lift that silence, since
  // there is no new room, just the encounter. Without this the whole fight stayed muted.
  on(EVENTS.BOUNTY_HUNTER_ENCOUNTER, () => {
    roomSilenced = false;
    musicSilenceTimer = 0;
    if (run) triggerAnnounceText(t("hudBountyHunter"), run.time);
    // announceRoom()'s own lines get this same ducking, but they only ever start after a
    // CLEAR_ROOM has already paused whatever was playing — voiceSilenced then just stops the
    // *next* track from starting over them. Here there's no such CLEAR_ROOM in between: room
    // 3's own track can still be actively playing the instant this fires, so ducking alone
    // left it running right through the line. Pausing it outright, not just holding off the
    // next sync, is what actually gives the line a silent room to land in.
    pauseTrack();
    // Pinned the same way triggerCommunication() itself pins the run its own reply chains off
    // — a clip's own `onended` can fire well after the player has quit and started a new run,
    // and without this check the tail of this chain would open a "bounty" conversation the
    // new run never actually had.
    const encounteredIn = run;
    if (!encounteredIn) return;
    // A real chain now, same shape announceRoom() already uses for every other room: the
    // narrator's own line goes first because it's queued first, full stop — not because
    // nothing else happened to be playing at the right moment. Its `onDone` is what plays the
    // bounty hunter's own line, and *that* clip's own `onDone` is what queues the player's
    // reply — each step only starts once the one before it has actually finished, so this can
    // never race, skip a step, or land out of order regardless of how long any one line runs.
    // The very first time this run ever meets the bounty hunter, the player has no idea who
    // just intercepted them — "you again" makes no sense yet. Every meeting after that really
    // is a rematch. Captured (and flipped) right here, once, rather than re-derived later —
    // bountyHunterFiredOnFloor gets overwritten with the current floor by beginBountyWarp()
    // before this handler ever runs, so it can't answer "have we met before" on its own.
    const isFirstMeeting = !encounteredIn.bountyMetBefore;
    encounteredIn.bountyMetBefore = true;
    playSequencedVoice(
      BOUNTY_ENCOUNTER_NARRATOR_CLIP,
      () => {
      if (run !== encounteredIn) return;
      const bountyClip = BOUNTY_INTRO_CLIPS[Math.floor(Math.random() * BOUNTY_INTRO_CLIPS.length)];
      // No card for the bounty hunter itself — only the player gets a communication card in
      // this encounter — so this is a bare playSequencedVoice() rather than
      // triggerCommunication(). A short fixed beat before it, same idea as
      // SILENT_REPLY_DELAY elsewhere, so it doesn't crash in the instant the narrator's line
      // ends.
      setTimeout(() => {
        if (run !== encounteredIn) return;
        playSequencedVoice(bountyClip, () => {
          if (!run || run !== encounteredIn) return;
          setTimeout(() => {
            if (!run || run !== encounteredIn) return;
            if (isFirstMeeting) {
              triggerCharacterAnnounce("rgplayer", t("playerFirstBounty"), run.time);
              playSequencedVoice("audio/vo/player_firstbounty.mp3");
            } else {
              triggerCharacterAnnounce("rgplayer", t("playerVsBountyAgain"), run.time);
              playSequencedVoice("audio/vo/playervsbounty_youagain.mp3");
            }
          }, SILENT_REPLY_DELAY);
        });
      }, SILENT_REPLY_DELAY);
      },
      // The narrator's own "BOUNTY HUNTER!" line — the character's own reply right after it
      // keeps the default radio treatment, only this one is exempt.
      false,
    );
  });
  // The kill itself still has no card of its own — a death cry needs no caption — but the
  // player gets the last word once it finishes, the same beat every other bounty outcome ends
  // on. Pinned to the run that asked for it, same reasoning as triggerCommunication()'s own
  // `askedBy` capture just above: this is the floor 5 finale, but the clip can still outlive a
  // quit-to-menu.
  on(EVENTS.BOUNTY_HUNTER_DEFEATED, () => {
    const askedBy = run;
    playSequencedVoice("audio/vo/bounty_hunter_death.mp3", () => {
      if (!run || run !== askedBy) return;
      triggerCharacterAnnounce("rgplayer", t("playerBountyDeath"), run.time);
      playSequencedVoice("audio/vo/player_bountydeath.mp3");
    });
  });
  // Fleeing is different: he's still there, taunting on the way out, so it gets the full
  // two-beat exchange every other arrival/departure does — his own card and line, then the
  // player's reply once it finishes.
  // Clearing any boss's phase 2 gets a one-off reaction card — no boss-side line first, just
  // RGPlayer muttering at whatever the boss just did to earn it. Fires for every boss, not one
  // specific fight, and pinned to the run that asked for it the same way triggerCommunication()
  // pins its own reply chains.
  on(EVENTS.BOSS_PHASE2_CLEARED, () => {
    if (!run) return;
    triggerCharacterAnnounce("rgplayer", t("playerBossSaying"), run.time);
    playSequencedVoice("audio/vo/player_bosssaying.mp3");
  });
  on(EVENTS.BOUNTY_HUNTER_FLED, () =>
    triggerCommunication("bounty", "bountyFlee", "audio/vo/bounty_hunter_death.mp3", [
      "audio/vo/player_bountywhere.mp3",
      "playerBountyWhere",
    ]),
  );
  // The girlfriend pickup: fires the instant she actually drops in — activateGirlfriend()
  // itself is guarded against re-firing while she's already present, but a second pickup
  // later in the same run (she leaves after her own two rooms, see girlfriend.js) plays this
  // same exchange again, which is the point — a real "welcome back", not a one-shot intro.
  on(EVENTS.GIRLFRIEND_JOIN, () =>
    triggerCommunication("gfplayer", "gfIncoming", "audio/vo/girlfriend_join.mp3", [
      "audio/vo/okayerandgf_iloveyoutoo.mp3",
      "playerLoveYouToo",
    ]),
  );
  // Her own scripted exit, two rooms after she joins — see updateGirlfriend()'s own departure
  // check for exactly when this fires.
  on(EVENTS.GIRLFRIEND_DEPART, () =>
    triggerCommunication("gfplayer", "gfGoodbye", "audio/vo/gf_goodbye.mp3", [
      "audio/vo/player_goodbyegf.mp3",
      "playerGoodbyeGf",
    ]),
  );
  // The medic ship's own entrance line. Fires from triggerMedicShip() itself (see
  // MEDIC_SHIP_ARRIVE's own doc) rather than the pickup, so the test-menu button gets the
  // same exchange too, not just a real asteroid drop.
  on(EVENTS.MEDIC_SHIP_ARRIVE, () => triggerCommunication("medical", "medicIncoming", "audio/vo/medical2.mp3"));
  // Test-menu only: the same distress call the rescue room's own announcer already plays (see
  // announceRoom()'s isRescue branch), reachable standalone from the comms-test screen's orb.
  on(EVENTS.EMERGENCY_CALL, () =>
    triggerCommunication("bomber", "protectAlliesHelp", "audio/vo/cruiser_help.mp3"),
  );
  // The summoned cruiser squad — the violet orb's call-in, not the scripted rescue room's own
  // ship. Reuses the existing "we need help" line that used to play unducked straight out of
  // feedback.js's own CRUISER_CALL handler; it's routed through here instead now so it goes
  // through the same narrator-first queue and gets the reply card too.
  on(EVENTS.CRUISER_SQUAD_ARRIVE, () =>
    triggerCommunication("cruiser", "cruiserIncoming", "audio/vo/battle_cruiser_coming.mp3"),
  );
  // The bomber squadron — the blue orb's three-ship sweep-and-bomb pass (see allies.js's own
  // triggerAllySquad). Same deal as the cruiser above: "audio/vo/bombers_coming.mp3" used to
  // play unducked out of feedback.js; moved here so it's ducked, queued behind the narrator,
  // and gets the reply card.
  on(EVENTS.ALLY_SQUAD_ARRIVE, () =>
    triggerCommunication("bomber", "bomberIncoming", "audio/vo/bombers_coming.mp3"),
  );
  // Whatever's on the comms channel — or waiting behind it — belongs to the room being left,
  // not wherever this jump lands. See cutVoiceQueue()'s own doc.
  on(EVENTS.ROOM_TRANSITION, cutVoiceQueue);
  on(EVENTS.FLOOR_CLEAR, () => {
    musicSilenceTimer = FLOOR_CLEAR_SILENCE;
    pauseTrack();
  });
  // A cleared fight goes quiet — no music while looting and deciding — and only picks back
  // up once the player has actually walked into the next room.
  on(EVENTS.CLEAR_ROOM, () => {
    roomSilenced = true;
    pauseTrack();
    triggerRgLine("clear", 0.5);
  });
  on(EVENTS.ENTER_ROOM, ({ room }) => {
    roomSilenced = false;
    setRoomReverb(reverbKeyFor(room));
    // Arriving on a floor for the first time gets the floor's own announcement, on top of (and
    // visually nothing like) whatever the room itself announces — see drawFloorAnnouncement().
    // Modo Oleadas' synthetic floors are skipped: it has no floors to arrive at, and its own
    // "MODO OLEADAS" banner already covers the start.
    if (run && !run.tutorial && !run.wavesMode && run.floorIndex !== floorAnnounced) {
      floorAnnounced = run.floorIndex;
      const floor = room.floor;
      if (floor) {
        floorAnnounceName = floor.name;
        floorAnnounceIndex = floor.index;
        floorAnnounceStart = run.time;
      }
    }
    // A beat of dead air right as the boss room opens, before its track picks up — the tempo
    // jump the boss track already announces lands harder out of real silence than cutting
    // straight over from whatever the elite room was playing.
    if (room.type === "boss") musicSilenceTimer = Math.max(musicSilenceTimer, BOSS_ENTRANCE_SILENCE);
    // The tutorial keeps its own calm menu track going; the fight announcer would fight it.
    if (run && !run.tutorial) announceRoom(room, run.time);
    // A run that just finished the tutorial lands on real floor 1's own 1-1 through this exact
    // event (see advance() in run.js) rather than through startRun()'s own post-createRun call
    // below — same room, same introduction, just arriving by the other door.
    if (run && !run.tutorial) maybePlayStartLine(run, room);
    if (room.type === "combat" || room.type === "elite" || room.type === "boss") {
      triggerRgLine("room", room.type === "boss" ? 1 : 0.3);
    }
  });
  // A real hit, a dodge, or a miracle revive — DAMAGED carries all three, so one listener
  // picks the right banter group per shape of the payload.
  on(EVENTS.DAMAGED, ({ dodged, revived, tookHullDamage }) => {
    if (revived) triggerRgLine("death", 1);
    else if (dodged) triggerRgLine("dodge", 0.15);
    else if (tookHullDamage) triggerRgLine("hit", 0.12);
  });
  on(EVENTS.PICKUP, ({ kind }) => {
    if (kind === "gold") triggerRgLine("gold", 0.03);
  });
  attachFeedback(run);
  // Lets the beat clock phase-lock to the real music. Absent in the simulator by design.
  run.audioPosition = trackPosition;

  // createRun() already entered the opening room before the ENTER_ROOM listener above
  // existed to hear it — so room 1-1 (or the tutorial's own room) gets its announcement here,
  // explicitly, the one time the event itself arrives too early to catch. Same reasoning for
  // the floor card just below: a player who has already done the tutorial once starts every
  // later run straight on real floor 1's own 1-1, through this exact same early call — without
  // this, floor 1 would silently never get announced for anyone past their very first run.
  if (!run.tutorial) {
    announceRoom(run.room, run.time);
    if (!run.wavesMode && run.room?.floor) {
      floorAnnounced = run.floorIndex;
      floorAnnounceName = run.room.floor.name;
      floorAnnounceIndex = run.room.floor.index;
      floorAnnounceStart = run.time;
    }
    maybePlayStartLine(run, run.room);
  }
  setRoomReverb(reverbKeyFor(run.room));
  // Only now, with every listener above already registered — collecting the orb below fires
  // MEDIC_CALL synchronously, and doing this any earlier meant the voice/announcement `on()`
  // calls above hadn't been wired up yet to hear it.
  if (testMedic) {
    // The real thing, not a shortcut: drops the actual orb an asteroid would, floating in the
    // arena's centre, so the test button exercises the whole pickup-then-call chain rather
    // than skipping straight to the ship.
    const center = arenaCenter();
    dropPickup("medicCall", center.x, center.y, 0, Math.random);
  }
  if (testCommsBalls) {
    // Same reasoning as testMedic above — the real orbs, just four of them spread across the
    // arena so each is its own deliberate flight rather than one stack in the middle.
    const center = arenaCenter();
    dropPickup("allyCall", center.x - 120, center.y - 90, 0, Math.random);
    dropPickup("cruiserCall", center.x + 120, center.y - 90, 0, Math.random);
    dropPickup("emergencyCall", center.x - 120, center.y + 90, 0, Math.random);
    dropPickup("medicCall", center.x + 120, center.y + 90, 0, Math.random);
  }
  if (testCommsKind === "girlfriend") activateGirlfriend(run);
  else if (testCommsKind === "cruiser") triggerCruiserSupport(run);
  else if (testCommsKind === "bounty") {
    // Matches the real encounter's own chain: narrator line first (always), then the bounty
    // hunter's own line, then the player's card+voice — each one only starting once the last
    // has actually finished.
    const testedIn = run;
    playSequencedVoice(
      BOUNTY_ENCOUNTER_NARRATOR_CLIP,
      () => {
        if (run !== testedIn) return;
        const bountyClip = BOUNTY_INTRO_CLIPS[Math.floor(Math.random() * BOUNTY_INTRO_CLIPS.length)];
        playSequencedVoice(bountyClip, () => {
          if (!run || run !== testedIn) return;
          triggerCharacterAnnounce("rgplayer", t("playerVsBountyAgain"), run.time);
          playSequencedVoice("audio/vo/playervsbounty_youagain.mp3");
        });
      },
      false,
    );
  } else if (testCommsKind === "bomber") {
    triggerAllySquad(run);
  }

  save.stats.runs++;
  saveGame(save);
  acquireWakeLock();
  loop.reset();
}

/**
 * Presents whatever choice the run has decided to offer. The run owns the decision; this
 * only draws it.
 *
 * A shop/treasure/altar choice still freezes play, the way it always has — there is no jump
 * running underneath it to keep alive. An orb choice does not: the jump that launched the
 * instant the orb was collected is holding at cruise specifically so this screen can sit on
 * top of it without stopping anything, so `mode` stays `"playing"` for it and the simulation
 * keeps running underneath. `choiceScreenOpen` (rather than `mode`) is what stops this
 * function being called again on every one of those still-simulating frames — see its use at
 * the bottom of `update()`.
 */
function presentChoice() {
  if (!run) return;
  const activeRun = run;
  const cruising = activeRun.choiceFromOrb;
  choiceScreenOpen = true;
  release();
  if (!cruising) mode = "choosing";
  // Every card gets its real level in its name — "V2", "V3"... — the instant it's already
  // owned. Display-only copies handed straight to the screen, deliberately *not* written back
  // into run.pendingChoices: that array is game state the run itself re-reads (the orb jump
  // banks and restores it, autoChooseAbility picks from it), and a doctored name living there
  // would both leak into those paths and re-suffix itself if this ever ran twice.
  const cards = activeRun.pendingChoices.map((option) => ({
    ...option,
    name: abilityLevelName(option, activeRun.acquired),
  }));
  showChoiceScreen(
    cards,
    { rerollsLeft: run.rerollsLeft },
    {
      onPick: (id) => {
        if (!run) return;
        const picked = ABILITIES_BY_ID.get(id);
        if (picked?.rarity === "epic" || picked?.rarity === "legendary") triggerRgLine("rare", 1);
        chooseAbility(run, id);
        if (picked) bumpAbilityFamiliarity(id);
        // Only a weapon transform gets its own family-voiced sound (see upgradeFeedback()) —
        // passing the mutation for anything else would misfire for the few common/rare/epic
        // abilities that also carry one purely for their Codex icon (see menuicons.js).
        upgradeFeedback(picked?.category === "legendary" ? (picked.mutation ?? null) : null);
        // Everything the player has ever been offered goes into the Codex.
        rememberDiscovered(run.acquired.map((entry) => entry.id));
        clearScreen();
        choiceScreenOpen = false;
        if (!cruising) {
          mode = "playing";
          loop.reset();
        }
      },
      onReroll: () => {
        if (!run || !rerollChoices(run)) return;
        presentChoice();
      },
    },
    cruising,
  );
}

/**
 * Shows the "you lost this" screen when the rescue cruiser's death withheld a room's reward
 * — see the CLEAR_ROOM handler's cruiser.destroyed branch in run.js. Always freezes play: the
 * room is already cleared and the exit already open, there is nothing running underneath this
 * worth keeping alive the way an orb choice's cruise leg is.
 */
function presentDeniedReward() {
  if (!run) return;
  const activeRun = run;
  const options = activeRun.deniedChoices.map((option) => ({
    ...option,
    name: abilityLevelName(option, activeRun.acquired),
  }));
  const reason = activeRun.deniedReason;
  choiceScreenOpen = true;
  release();
  mode = "choosing";
  showDeniedRewardScreen(options, reason, () => {
    if (!run) return;
    run.deniedChoices = [];
    run.deniedReason = "";
    clearScreen();
    choiceScreenOpen = false;
    mode = "playing";
    loop.reset();
  });
}

/** How much of an ability's familiarity wears off with every run started — see
 *  abilityFamiliarity's own doc in storage.js. ~18 runs to fully forget one pick. */
const FAMILIARITY_DECAY_PER_RUN = 1 / 18;

/** Marks an ability as freshly picked — full familiarity, softening its own odds of showing up
 *  again for a while. Called from the choice screen's onPick, the one place a pick actually
 *  becomes permanent (chooseAbility() itself runs for the tutorial's practice pickup too,
 *  which should not count toward this). */
function bumpAbilityFamiliarity(id) {
  save.abilityFamiliarity[id] = 1;
  saveGame(save);
}

/** Wears every tracked ability's familiarity down by one run's worth, dropping anything that's
 *  fully faded back to 0 rather than letting the save file grow forever. Called once, right
 *  before a fresh run actually starts (see startRun()) — this is real-world recency across the
 *  player's whole save, not anything that should move mid-run. */
function decayAbilityFamiliarity() {
  const table = save.abilityFamiliarity;
  let changed = false;
  for (const id of Object.keys(table)) {
    const next = table[id] - FAMILIARITY_DECAY_PER_RUN;
    if (next <= 0) {
      delete table[id];
    } else {
      table[id] = next;
    }
    changed = true;
  }
  if (changed) saveGame(save);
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

/** @param {string} id one of LORE_CAST's own ids, see ui/menus.js */
function rememberDiscoveredCharacter(id) {
  if (save.discoveredCharacters.includes(id)) return;
  save.discoveredCharacters.push(id);
  saveGame(save);
}

/** @param {string} id an ENEMIES id, see data/enemies.js */
function rememberDiscoveredEnemy(id) {
  if (save.discoveredEnemies.includes(id)) return;
  save.discoveredEnemies.push(id);
  saveGame(save);
}

function onDeath(payload) {
  if (!run) return;
  mode = "dead";
  release();
  setMothershipPresence(false);
  // A real defeat cuts the music the instant control is lost, rather than letting it keep
  // playing under the whole death sequence (two small blasts, then the big one and its own
  // sweep — see feedback.js's DEATH handler) — the explosion is the only thing that should be
  // heard from here on, not a track still going underneath it. A win has nothing to silence:
  // sfx.victory() plays over the same track that's already been playing all run.
  if (!payload?.won) pauseTrack();

  // The meta currency is called "Oro" in the UI and is still stored under the old internal
  // name `save.cores` (kept as-is rather than migrated, to avoid rewriting every existing
  // player's save data for a rename with no functional difference). It used to be a synthetic
  // formula off depth-reached and kills, disconnected from anything the player actually saw
  // happen; now it is simply whatever gold was still in your pocket when the run ended —
  // banked instead of lost, so gold collected but never spent at a shop is never wasted, and
  // the incentive to actually go pick more of it up is real rather than incidental.
  const earned = Math.round(run.gold);
  save.cores += earned;
  // Modo Oleadas' own synthetic floorIndex (see wavesmode.js) tracks its internal difficulty
  // tier, not real Arcade depth — it must never feed the Arcade "best floor" stat.
  if (!run.wavesMode) save.stats.bestFloor = Math.max(save.stats.bestFloor, run.floorIndex);
  if (run.wavesMode) save.stats.bestWave = Math.max(save.stats.bestWave, run.room?.waveIndex ?? 0);
  if (payload?.won) save.stats.wins++;
  // The pink hull: winning a run the girlfriend was ever picked up in — run.girlfriendMet
  // stays true for the rest of the run even after her own two rooms end and she leaves (see
  // girlfriend.js), so checking it here at the very end still catches a win that happened long
  // after she'd already said goodbye, not just one while she was still on screen.
  if (payload?.won && run.girlfriendMet) save.pinkUnlocked = true;
  // A plain Arcade run just ended, one way or another — Modo Infinity unlocks from here on.
  if (!run.infinityMode && !run.wavesMode) save.infinityUnlocked = true;
  // Beating Infinity itself (not just surviving one) unlocks its own harder variant.
  if (payload?.won && run.infinityMode) save.hardUnlocked = true;
  // Modo Oleadas unlocks only by actually winning a plain Arcade run — unlike Infinity above,
  // "the run ended" is not enough here; see the mode's own request: "una vez que el jugador se
  // haya pasado el modo arcade".
  if (payload?.won && !run.infinityMode && !run.wavesMode) {
    save.wavesModeUnlocked = true;
    // Same condition, a second, differently-named flag: the crimson hull colour's own unlock,
    // kept separate from wavesModeUnlocked so SHIP_COLORS reads as "beat Arcade" rather than
    // pointing at a flag named after an unrelated mode.
    save.crimsonColorUnlocked = true;
  }
  // The ember hull colour: reaching Modo Oleadas' own first mini-boss wave (25) — see
  // wavesmode.js's own MINIBOSS milestone, the same number reused here rather than a second
  // constant to keep in sync.
  if (run.wavesMode && (run.room?.waveIndex ?? 0) >= 25) save.emberColorUnlocked = true;
  // The steel hull colour: sticking around for ten runs, win or lose — save.stats.runs already
  // counts every one, incremented the instant a run starts (see startRun()).
  if (save.stats.runs >= 10) save.steelColorUnlocked = true;

  // The run's own score, and whether it's a new personal best for its mode — see runScore()
  // and save.stats.bestScoreArcade/Infinity/Waves above.
  const score = runScore(run, Boolean(payload?.won));
  const scoreBucket = run.wavesMode
    ? "bestScoreWaves"
    : run.infinityMode
      ? "bestScoreInfinity"
      : "bestScoreArcade";
  const isNewBest = score > save.stats[scoreBucket];
  save.stats[scoreBucket] = Math.max(save.stats[scoreBucket], score);
  saveGame(save);

  // The online leaderboard is Arcade-only: Infinity's own pacing and Modo Oleadas' endless
  // wave count are not honest points of comparison against a plain Arcade run (or against each
  // other), so putting all three on one shared ranking would have meant whichever mode simply
  // racks up the biggest raw numbers dominating a board that says nothing about who is best at
  // what. Arcade Hard still counts — it is the same mode, just a harder pacing of it, and the
  // score formula already reflects that through the depth actually reached.
  if (!run.wavesMode && !run.infinityMode) submitScore(score);

  const build = describeBuild(run).build;
  // Captured now, not read off `run` later: retrying must land back in whichever mode this
  // run actually was, infinity, hard, waves or arcade, not silently default back to arcade.
  const wasInfinity = run.infinityMode;
  const wasHard = run.hardMode;
  const wasWaves = run.wavesMode;

  // A real defeat holds off putting the results screen up over the canvas until the ship's own
  // three-beat death sequence (see feedback.js's DEATH handler) has actually finished playing,
  // sweep and all — DEATH_SCREEN_DELAY is exported from there so the two can never drift out
  // of sync with each other. A win has nothing to wait for: there is no ship-death moment to
  // see, so it cuts to the results screen the instant it's ready, same as it always has.
  const deathScreenDelay = payload?.won ? 0 : DEATH_SCREEN_DELAY;
  // Captured now rather than read off `run` inside the timeout below: `run` itself is a mutable
  // outer binding (could in principle be reassigned before this fires), and every value the
  // screen needs is already known at this exact point anyway.
  const deathStats = {
    time: run.time,
    kills: run.kills,
    floor: run.floorIndex,
    // Modo Oleadas' own `roomIndex` is a sentinel (see WAVES_MODE_ROOM_INDEX), meaningless
    // as a room count — the wave reached is the number worth showing instead.
    room: run.wavesMode ? (run.room?.waveIndex ?? 0) : run.roomIndex + 1,
    damageDealt: run.damageDealt,
    damageTaken: run.damageTaken,
    cores: earned,
    build,
    won: Boolean(payload?.won),
    score,
    bestScore: save.stats[scoreBucket],
    isNewBest,
  };
  setTimeout(() => {
    showDeathScreen(deathStats, {
      onRetry: () => startRun({ infinity: wasInfinity, hard: wasHard, waves: wasWaves }),
      onMenu: enterMenu,
    });
  }, deathScreenDelay);
}

function enterPause() {
  mode = "paused";
  release();
  // The music was still playing under a paused game, which reads as broken: the run has
  // frozen, but you can hear it hasn't. suspendAudio()/resumeAudio() already do exactly this
  // for the app-backgrounding case, so pause reuses the same pair rather than growing its own.
  suspendAudio();
  showPauseScreen(
    {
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
    },
    run && !run.tutorial ? describeBuild(run) : undefined,
  );
}

/** The current build, in the same shape the death screen and pause screen both show it. */
function describeBuild(run) {
  const s = run.player.stats;
  return {
    build: run.acquired.map((entry) => {
      const ability = ABILITIES_BY_ID.get(entry.id);
      const abilityName = ability ? t(/** @type {any} */ (`ability_${ability.id}_name`)) : undefined;
      return entry.stacks > 1 ? `${abilityName} x${entry.stacks}` : `${abilityName}`;
    }),
    // The pause screen's own clickable build list needs the real ability objects, not just
    // the death screen's flattened display strings above — passed through as acquired instead
    // of re-deriving it a second time there.
    acquired: run.acquired,
    stats: {
      damage: s.damage,
      fireRate: s.fireRate,
      speed: s.speed,
      maxHealth: s.maxHealth,
      armor: s.armor,
      critChance: s.critChance,
    },
  };
}

/** Tracks the boss phase so a change can be announced exactly once. */
let lastBossPhase = 0;

/** Seconds of real silence held after a floor clears, before its next track starts. */
const FLOOR_CLEAR_SILENCE = 1.1;
/** Seconds of real silence held the instant a boss room opens, before its track picks up. */
const BOSS_ENTRANCE_SILENCE = 0.6;
/** Counts down from FLOOR_CLEAR_SILENCE; music stays off while this is positive. */
let musicSilenceTimer = 0;
/** True from a room's last kill until the player walks into the next room. Music stays off. */
let roomSilenced = false;
/** True while a voice line — narrator or character — currently owns the mic. Music stays off
 *  until it ends. */
let voiceSilenced = false;
/** Character lines that tried to play while the mic was already taken — the narrator's own
 *  room-intro line always wins that race (see playSequencedVoice()), so anything that would
 *  have talked over it waits here and plays right after, in the order it arrived. */
/** @type {{clip:string, onDone?:() => void, radio:boolean}[]} */
const voiceQueue = [];

/**
 * Cuts the mic outright: whatever's currently playing stops mid-word, and everything still
 * queued behind it is thrown away rather than allowed to play out. Used when a room jump makes
 * every one of those lines stale at once (see the ROOM_TRANSITION handler below) — a girlfriend
 * line about the fight that just ended, or a narrator banner for the room being left, has
 * nothing left to say once the ship is already jumping to the next one.
 */
function cutVoiceQueue() {
  voiceQueue.length = 0;
  voiceSilenced = false;
  stopVoice();
}

/** Pops and plays whatever's next in the queue, or releases the mic if nothing's waiting. */
function releaseOrAdvanceVoice() {
  const next = voiceQueue.shift();
  if (!next) {
    voiceSilenced = false;
    return;
  }
  playVoice(
    next.clip,
    () => {
      next.onDone?.();
      releaseOrAdvanceVoice();
    },
    undefined,
    next.radio,
  );
}

/**
 * The one door every voice line in the game goes through — narrator and character both. If
 * the mic is free it plays immediately; if something else already has it, it queues instead of
 * talking over it. Since the narrator's own room-intro line (see announceRoom()) is always the
 * first thing to grab the mic for a given moment, everything else naturally waits its turn
 * behind it rather than overlapping — narrator first, always, no exceptions.
 * @param {string} clip @param {() => void} [onDone]
 * @param {boolean} [radio] passed straight through to playVoice() — see its own doc in
 *   audio.js. Defaults true; callers for the narrator's own lines pass false explicitly.
 */
function playSequencedVoice(clip, onDone, radio = true) {
  if (voiceSilenced) {
    voiceQueue.push({ clip, onDone, radio });
    return;
  }
  voiceSilenced = true;
  playVoice(
    clip,
    () => {
      onDone?.();
      releaseOrAdvanceVoice();
    },
    undefined,
    radio,
  );
}

/**
 * Switches to a track and tells the beat clock its tempo.
 *
 * The run already set the tempo from data. This only overrides it when a file is missing and
 * a different one has to stand in, because the clock must always count the beat the player
 * can actually hear, not the one that was asked for.
 * @param {{bpm:number, url:string}} wanted
 */
function applyTrack(wanted) {
  // mainMenuTrack is deliberately left out here: it belongs to the main menu alone, so a
  // missing in-game track must never fall back to it. The menu's own call still reaches it
  // fine, since `wanted` is always tried first regardless of what's in this list.
  const allTracks = [
    MUSIC.pedestalTrack,
    MUSIC.bossTrack,
    ...MUSIC.eliteTracks,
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
/**
 * How crowded the screen has to get before the game starts turning its own spectacle down, and
 * how far down it is willing to go. Below the floor nothing happens at all — an ordinary fight
 * looks exactly as it always did. Past the ceiling the effect is at full strength and stops
 * deepening, so a genuinely extreme moment never fades the arena out entirely.
 */
const CLARITY_BULLET_FLOOR = 18;
const CLARITY_BULLET_CEILING = 70;
/** How much of the light show survives at the ceiling. */
const CLARITY_MIN = 0.45;
/** Seconds to fall to a new lower clarity, and to climb back up from one. Falling is faster:
 *  the screen has to clear the instant it gets dangerous, but must not flicker bright again
 *  between two volleys of the same fight. */
const CLARITY_FALL = 0.18;
const CLARITY_RISE = 0.9;

let clarity = 1;

/**
 * Eases `clarity` toward whatever the current bullet count justifies, then hands the result to
 * both consumers: the particle layer (effects.js) and the bloom pass (post.js). Lives in the
 * fixed-step update rather than in render() so the ramp runs on real simulation time.
 * @param {number} dt
 */
function updateClarity(dt) {
  const bullets = enemyShots.count;
  const t = clamp(
    (bullets - CLARITY_BULLET_FLOOR) / (CLARITY_BULLET_CEILING - CLARITY_BULLET_FLOOR),
    0,
    1,
  );
  const target = 1 - (1 - CLARITY_MIN) * t;
  const rate = target < clarity ? CLARITY_FALL : CLARITY_RISE;
  // Exponential approach rather than a linear step, so the ramp is frame-rate independent and
  // settles smoothly instead of overshooting on a long frame.
  clarity += (target - clarity) * Math.min(1, dt / rate);
  setEffectClarity(clarity);
}

function update(dt) {
  updateEffects(dt);
  if (mode !== "playing" || !run) {
    menuTime += dt;
    // Nothing to dodge on a menu or a pause: the arena's full look comes back.
    clarity += (1 - clarity) * Math.min(1, dt / CLARITY_RISE);
    setEffectClarity(clarity);
    // The death sequence's own final blast (see feedback.js's DEATH handler) still has to
    // finish sweeping through the room after control is already gone and mode has already
    // flipped to "dead" — updateRun() itself now keeps just that one system moving once
    // `run.over` is set (see its own early branch), everything else stays exactly where it
    // died. Skipped whenever there's nothing left animating, so a run that ends any other way
    // (menu, pause, victory) never pays for a check it has no use for.
    if (mode === "dead" && run?.room?.clearWave) updateRun(run, dt);
    return;
  }

  updateClarity(dt);

  // Fed into the rhythm clock before the run advances, so updateRun()'s own updateRhythm()
  // call reads this step's real kick the moment it runs. Only main.js ever calls this — the
  // simulator and every game module never do, which is what keeps a live audio signal from
  // ever becoming something the simulation depends on.
  const kickResult = pollKick();
  reportKick(kickResult.available, kickResult.kick);

  updateRun(run, dt);

  // RGPlayer's own idle chatter — no trigger of its own, just a long random wait re-rolled
  // every time one actually lands (triggerRgLine's own cooldown still applies on top, so this
  // firing while another line is already on screen just quietly no-ops and tries again later).
  rgIdleTimer -= dt;
  if (rgIdleTimer <= 0) {
    rgIdleTimer = nextRgIdleDelay();
    triggerRgLine("idle");
  }

  // The one looping sound in the game: on for as long as any mothership is alive in the
  // room, off the instant the last one is gone.
  let mothershipPresent = false;
  for (let i = 0; i < enemies.count; i++) {
    if (enemies.items[i].behavior === "mothership") {
      mothershipPresent = true;
      break;
    }
  }
  setMothershipPresence(mothershipPresent);

  const boss = run.room?.boss;
  // Three independent reasons music can be held off: a cleared floor gets a fixed beat of
  // silence before its next track picks up, a cleared room stays quiet — no fixed duration,
  // just quiet — until the player actually walks into the next one, and the announcer's own
  // line gets the room to itself, music picking up only once it has actually finished. All
  // three hold off both the real soundtrack and the procedural fallback.
  if (musicSilenceTimer > 0) musicSilenceTimer -= dt;
  // run.over guards this specifically because it can flip true mid-frame: updateRun() just
  // above is what emits DEATH, and onDeath()'s own pauseTrack() call (see its own comment)
  // runs synchronously inside that emit, before execution ever gets here. Without this check,
  // playTrackUrl() in audio.js sees the same track URL as already current and — exactly
  // because it's now paused — resumes it right back, undoing the death sequence's own silence
  // the same frame it was set.
  if (musicSilenceTimer <= 0 && !roomSilenced && !voiceSilenced && !run.over) {
    // A bounty hunter interception gets its own track — the most intense one on hand — rather
    // than staying on whatever the just-cleared room was playing.
    if (run.warpMode === "bounty") applyTrack(MUSIC.bossTrack);
    else syncMusicToRoom(run);
    updateMusic(dt, run.floorIndex, Boolean(boss && !boss.dead), Math.random);
  }

  // A phase change is a moment, and it gets announced once.
  if (boss && !boss.dead && boss.phase !== lastBossPhase) {
    if (lastBossPhase > 0) bossPhaseFeedback();
    lastBossPhase = boss.phase;
  } else if (!boss) {
    lastBossPhase = 0;
  }

  // Occasional battle chatter, once the boss is actually fighting — never during its own
  // 3-2-1 intro, and never overlapping the room-intro announcer line.
  if (boss && !boss.dead && run.room && run.room.bossIntroTime <= 0 && !voiceSilenced) {
    bossLineTimer -= dt;
    if (bossLineTimer <= 0) {
      bossLineTimer = BOSS_LINE_INTERVAL_MIN + Math.random() * BOSS_LINE_INTERVAL_SPREAD;
      playVoice(
        BOSS_LINE_CLIPS[Math.floor(Math.random() * BOSS_LINE_CLIPS.length)],
        undefined,
        BOSS_VOICE_VOLUME,
        // A boss's own screams during the fight — a monster noise, not speech over a channel.
        false,
      );
    }
  } else if (!boss || boss.dead) {
    bossLineTimer = BOSS_LINE_INTERVAL_MIN;
  }

  // The run raises this itself on a room clear; the interface reacts to it rather than
  // deciding when a reward happens. Edge-triggered on `choiceScreenOpen` rather than firing
  // every frame `awaitingChoice` is true — for a shop/treasure choice `mode` leaving
  // "playing" already prevented that, but an orb choice deliberately leaves `mode` alone (see
  // presentChoice()), so this update() body keeps running every frame the choice is up and
  // needs its own guard against re-presenting the same screen 60 times a second.
  // Modo Infinity's whole point: the same reward machinery fires exactly as it always does,
  // but nothing ever freezes to ask about it — the pick happens transparently and play never
  // pauses. rememberDiscovered still runs so the Codex fills in the same as any other run.
  if (run.infinityMode) {
    if (run.awaitingChoice) {
      const before = run.acquired.length;
      autoChooseAbility(run);
      if (run.acquired.length > before) rememberDiscovered([run.acquired[before].id]);
    }
    if (run.deniedReason) {
      run.deniedChoices = [];
      run.deniedReason = "";
    }
    return;
  }

  if (run.awaitingChoice && !choiceScreenOpen) presentChoice();
  if (run.deniedReason && !choiceScreenOpen) presentDeniedReward();
}

/**
 * The tutorial's own on-screen instructions, one step at a time — null outside the tutorial,
 * so the caller falls back to the ordinary first-run hint instead.
 * @param {import('./game/run.js').Run} run
 * @returns {string|null}
 */
function tutorialHint(run) {
  const s = run.tutorialState;
  if (!run.tutorial || !s) return null;
  if (s.phase === "move") return t("tutorialMove");
  // Stays up for the whole first kill — long enough to actually read while the first enemy
  // is still alive — and clears the instant it dies, rather than on a fixed timer.
  if (s.phase === "kill" && s.kills === 0) return t("tutorialAuto");
  if (s.phase === "collect") return t("tutorialPickup");
  return "";
}

/** @param {number} alpha */
function render(alpha) {
  const ctx = viewport.ctx;

  if (run && mode !== "menu" && mode !== "language") {
    // Frozen states render the settled position rather than an interpolated one.
    const frozen = mode !== "playing";
    // The ordinary first-run hint that used to fill in here for 1-1 outside the tutorial is
    // gone — everyone's actual first run now goes through the real tutorial first, so a second,
    // shorter repeat of the same instructions on top of that just read as redundant.
    const hint = tutorialHint(run) ?? "";

    beginShake(ctx);
    renderScene(run, frozen ? 1 : alpha, hint);
    drawEffects(ctx);
    endShake(ctx);

    // The vignette and HUD sit outside the shake, or the interface would wobble too. The
    // pause button itself is only drawn while actually playing: every other state already
    // covers the canvas with a DOM screen, so it would be inert chrome underneath one.
    // Bloom, colour fringing and the white blow-out all run over the finished fight, but
    // under the HUD: text that bloomed would smear into an unreadable glow, and the interface
    // has to stay crisp no matter how much light the arena is throwing around.
    applyPost(flashAmount(), aberrationAmount(), clarity);
    // The ship's own hull, redrawn crisp on top of the now-bloomed frame — see
    // drawPlayerHull()'s own doc in scene.js for why only the hull, and not the shield/
    // invulnerability/star-power effects still drawn (and still bloomed) inside renderScene().
    drawPlayerHull(ctx, run, frozen ? 1 : alpha, run.time);
    // Every piece of text the player has to actually read mid-fight, redrawn crisp on top of
    // the now-bloomed frame — see drawPedestalLabels()/drawHintLabels()'s own comments in
    // scene.js for why these are a second pass instead of being part of the world itself.
    // Left out during a bounty warp for the same reason drawPedestals() itself is in scene.js
    // — this text belongs to whatever room the interception just interrupted, not to it.
    if (run.room && run.warpMode !== "bounty") drawPedestalLabels(ctx, run, run.time);
    drawHintLabels(ctx, run, hint);

    drawLowHealthVignette(ctx, run.player.health / run.player.stats.maxHealth);
    if (run.eclipseActive > 0) drawEclipseOverlay(ctx, run.eclipseActive);
    renderHud(run, mode === "playing");
    // Outside the shake and the HUD both — this is announcing the room, not part of the
    // fight itself.
    if (announceLabel) drawRoomAnnouncement(ctx, announceLabel, run.time - announceStart);
    // Drawn after the room banner so the floor's own name sits over it on the one frame both
    // are up — arriving somewhere outranks announcing which room of it you landed in.
    if (floorAnnounceName) {
      drawFloorAnnouncement(ctx, floorAnnounceName, floorAnnounceIndex, run.time - floorAnnounceStart);
    }
    if (charAnnouncePortrait) {
      // Bosses and their health bar/phase furniture live up top — during a boss room the card
      // moves to the bottom edge instead of overlapping them.
      drawCharacterAnnouncement(
        ctx,
        charAnnouncePortrait,
        charAnnounceText,
        run.time - charAnnounceStart,
        run.room?.boss != null,
      );
    }
  } else {
    // The DOM menu owns the screen, but the canvas behind it isn't wasted any more — the same
    // starfield and bloom the fight uses keep drifting under it, so the title screen doesn't
    // read as a different, flatter piece of software from the game it opens into.
    ctx.fillStyle = "#05060a";
    ctx.fillRect(0, 0, viewport.width, viewport.height);
    // A small constant warp rather than 0 — the stars stretch and drift just enough to read as
    // an actual interstellar cruise behind the menu, not the stationary sky a fight pauses on.
    drawStarfield(ctx, menuTime, 0.1);
    drawMenuBackdrop(ctx, menuTime, save.stats.bestFloor);
    applyPost(0, 0);
  }
}

const loop = createLoop(update, render);

boot().catch((error) => {
  console.error("Boot failed:", error);
});
