/**
 * DOM screens layered over the canvas. Menus live in the DOM because it renders text more
 * crisply and stays accessible; the combat HUD is drawn in the canvas instead.
 */

import { LANGUAGES, t, setLanguage } from "../data/texts.js";
import { RARITY_COLORS } from "../data/abilities.js";
import { COLORS } from "../data/balance.js";
import { drawPortrait } from "../render/portraits.js";
import { drawPlayerBody } from "../render/player_render.js";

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

/** Renders the death screen's build summary as a compact list of ability names. */
function buildList(names) {
  const list = document.createElement("p");
  list.className = "build-list";
  list.textContent = names.join(" · ");
  return list;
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
 * Main menu. Every entry leads somewhere real: there are no placeholder buttons.
 * @param {{cores:number, bestFloor:number, wins:number, playerName:string|null, infinityUnlocked:boolean}} progress
 * @param {{ onPlay: () => void, onInfinityMode: () => void, onShipColor: () => void,
 *   onClasses: () => void, onCodex: () => void, onSettings: () => void, onJukebox: () => void,
 *   onLeaderboard: () => void,
 *   onTestScreens?: () => void, onTestGirlfriend?: () => void,
 *   onTestBounty?: () => void, onTestChainer?: () => void, onTestSnake?: () => void,
 *   onTestMedic?: () => void, onTestComms?: () => void, onTestCommsBalls?: () => void }} actions
 *   dev builds only: onTestScreens is absent in a production build, and its button is left out
 *   entirely rather than shown disabled. Same deal for
 *   onTestGirlfriend/onTestBounty/onTestChainer/onTestSnake/onTestMedic — temporary, only wired
 *   while those features are still being tuned.
 * @param {{ floorCount: number, selectedFloor: number, bossMode: boolean,
 *   onSelectFloor: (floor: number) => void, onToggleBoss: () => void }} [testTools]
 *   optional floor/boss jump so every floor and boss can be reached directly instead of
 *   played up to, for testing
 */
/**
 * Shown instead of jumping straight into a new run whenever a run was quit mid-flight —
 * offers to pick it back up or discard it and start clean.
 * @param {{ onResume: () => void, onNewRun: () => void }} actions
 */
export function showResumePrompt(actions) {
  const screen = document.createElement("div");
  screen.className = "screen";

  const title = document.createElement("h1");
  title.textContent = t("resumePrompt");

  screen.append(
    title,
    button(t("resume"), actions.onResume),
    button(t("newRun"), actions.onNewRun),
  );
  present(screen);
}

/**
 * Explains Modo Infinity before it starts: abilities are picked silently on the player's
 * behalf, and nothing ever pauses the run to ask about anything, for its whole length.
 * @param {{ onStart: () => void, onBack: () => void }} actions
 */
export function showInfinityIntroScreen(actions) {
  const screen = document.createElement("div");
  screen.className = "screen";

  const title = document.createElement("h1");
  title.textContent = t("infinityIntroTitle");

  const body = document.createElement("p");
  body.className = "menu-subtitle";
  body.style.whiteSpace = "pre-line";
  body.textContent = t("infinityIntroBody");

  screen.append(
    title,
    body,
    button(t("infinityStart"), actions.onStart),
    button(t("back"), actions.onBack),
  );
  present(screen);
}

export function showMenuScreen(progress, actions, testTools) {
  const screen = document.createElement("div");
  screen.className = "screen";

  const title = document.createElement("h1");
  title.textContent = t("title");

  // A small kanji/katakana subtitle under the wordmark — "galaxy war chronicle" and the
  // game's own name transliterated — purely decorative flavour text, not a translation the
  // language system needs to know about.
  const subtitle = document.createElement("p");
  subtitle.className = "menu-subtitle";
  subtitle.lang = "ja";
  subtitle.append(
    document.createTextNode("銀河戦記"),
    document.createElement("br"),
    document.createTextNode("ヘイルグライト"),
  );

  const playRow = document.createElement("div");
  playRow.className = "play-row";
  const colorButton = document.createElement("button");
  colorButton.className = "btn btn-color-swatch";
  colorButton.style.borderColor = COLORS.player;
  colorButton.style.background = `${COLORS.player}2e`;
  colorButton.setAttribute("aria-label", t("shipColor"));
  // A real replica of the current hull, in the current colour, rather than a flat swatch —
  // the same drawPlayerBody() the ship-color screen's own preview uses (see buildShipColorScreen
  // in menus.js), just smaller and static: nothing here needs to move to make the point.
  const shipPreview = document.createElement("canvas");
  shipPreview.className = "color-swatch-ship";
  shipPreview.width = 64;
  shipPreview.height = 64;
  colorButton.append(shipPreview);
  const previewCtx = /** @type {CanvasRenderingContext2D} */ (shipPreview.getContext("2d"));
  const previewPlayer = /** @type {any} */ ({
    stats: { size: 15, weapon: "" },
    mutations: [],
    velocityX: 0,
    velocityY: 0,
  });
  drawPlayerBody(previewCtx, previewPlayer, shipPreview.width / 2, shipPreview.height / 2, 0, true);
  colorButton.addEventListener("click", actions.onShipColor);
  playRow.append(button(t("play"), actions.onPlay), colorButton);
  screen.append(title, subtitle, playRow);
  // Hidden entirely, not shown-and-disabled, until a plain Arcade run has ended once — a
  // brand-new player never even sees the option until they've played the normal game first.
  if (progress.infinityUnlocked) screen.append(button(t("infinityMode"), actions.onInfinityMode));

  // Temporary: two direct one-tap tests for the newest additions, so they don't have to be
  // played up to for every check. Pulled the same way the old floor/boss jump was once these
  // are no longer actively being tuned — see onTestScreens's own note just above this function.
  if (actions.onTestGirlfriend) screen.append(button(t("testGirlfriend"), actions.onTestGirlfriend));
  if (actions.onTestBounty) screen.append(button(t("testBountyDirect"), actions.onTestBounty));
  if (actions.onTestChainer) screen.append(button(t("testChainer"), actions.onTestChainer));
  if (actions.onTestSnake) screen.append(button(t("testSnake"), actions.onTestSnake));
  if (actions.onTestMedic) screen.append(button(t("testMedic"), actions.onTestMedic));
  if (actions.onTestCommsBalls) {
    screen.append(button(t("testCommsBalls"), actions.onTestCommsBalls));
  }
  if (actions.onTestComms) screen.append(button(t("testComms"), actions.onTestComms));

  if (testTools) screen.append(floorPicker(testTools));

  screen.append(
    button(t("classes"), actions.onClasses),
    button(t("codex"), actions.onCodex),
    button(t("jukebox"), actions.onJukebox),
    button(t("leaderboard"), actions.onLeaderboard),
    button(t("settings"), actions.onSettings),
  );
  if (actions.onTestScreens) screen.append(button(t("testScreens"), actions.onTestScreens));
  screen.append(versionTag());
  // Absent entirely (not a "not signed in" placeholder) until Play Games sign-in actually
  // resolves — most of the time that is near-instant, but showing nothing in the meantime
  // beats showing something that reads as broken.
  if (progress.playerName) {
    const login = document.createElement("p");
    login.className = "version-tag";
    login.textContent = `${t("login")}: ${progress.playerName}`;
    screen.append(login);
  }
  present(screen);
}

/**
 * A floor jump and a boss toggle, so any floor or boss can be reached in one tap instead of
 * played through the whole run to get there.
 * @param {{ floorCount: number, selectedFloor: number, bossMode: boolean,
 *   onSelectFloor: (floor: number) => void, onToggleBoss: () => void }} testTools
 */
function floorPicker(testTools) {
  const wrap = document.createElement("div");
  wrap.className = "floor-picker";

  const label = document.createElement("span");
  label.className = "row-desc";
  label.textContent = t("testFloor");
  wrap.append(label);

  const row = document.createElement("div");
  row.className = "floor-picker-row";
  for (let floor = 1; floor <= testTools.floorCount; floor++) {
    const el = document.createElement("button");
    el.className = floor === testTools.selectedFloor ? "btn btn-small btn-active" : "btn btn-small";
    el.textContent = `${floor}`;
    el.addEventListener("click", () => testTools.onSelectFloor(floor));
    row.append(el);
  }
  const bossToggle = document.createElement("button");
  bossToggle.className = testTools.bossMode ? "btn btn-small btn-active" : "btn btn-small";
  bossToggle.textContent = t("testBoss");
  bossToggle.addEventListener("click", testTools.onToggleBoss);
  row.append(bossToggle);

  wrap.append(row);
  return wrap;
}

/**
 * The build's commit and timestamp, quiet at the bottom of the menu. This is the answer to
 * "did the install actually update?" during active development — computed at build time, so
 * there is no version number to remember to bump by hand.
 */
function versionTag() {
  const el = document.createElement("p");
  el.className = "version-tag";
  el.textContent = __BUILD_INFO__;
  return el;
}

/**
 * Mounts a prebuilt screen element from the menus module.
 * @param {HTMLElement} screen
 */
export function showBuiltScreen(screen) {
  present(screen);
}

/**
 * @param {{ onResume: () => void, onQuit: () => void }} actions
 */
/**
 * @param {{ onResume: () => void, onQuit: () => void }} actions
 * @param {{ build: string[], stats: {damage:number, fireRate:number, speed:number,
 *   maxHealth:number, armor:number, critChance:number} }} [state] absent for the tutorial,
 *   which has nothing worth summarising yet.
 */
export function showPauseScreen(actions, state) {
  const screen = document.createElement("div");
  screen.className = "screen";

  const title = document.createElement("h1");
  title.textContent = t("paused");
  screen.append(title);

  if (state) {
    const s = state.stats;
    const stats = document.createElement("p");
    stats.className = "row-desc";
    stats.style.whiteSpace = "pre-line";
    stats.textContent =
      `${t("statDamage")}: ${s.damage.toFixed(1)}  ${t("statFireRate")}: ${s.fireRate.toFixed(1)}/s\n` +
      `${t("statSpeed")}: ${Math.round(s.speed)}  ${t("statHealth")}: ${Math.round(s.maxHealth)}\n` +
      `${t("statArmor")}: ${Math.round(s.armor * 100)}%  ${t("statCrit")}: ${Math.round(s.critChance * 100)}%`;
    screen.append(stats);
    if (state.build.length > 0) screen.append(buildList(state.build));
  }

  screen.append(
    button(t("resume"), actions.onResume),
    button(t("quitToMenu"), actions.onQuit),
  );
  present(screen);
}

/**
 * Ability choice, offered on every room clear. This is where a run is actually decided, so
 * rarity is colour-coded and the description is the full text rather than a truncated one.
 * @param {import('../data/abilities.js').Ability[]} options
 * @param {{rerollsLeft:number}} state
 * @param {{ onPick: (id:string) => void, onReroll: () => void }} actions
 * @param {boolean} [cruising] true for the orb jump's mid-flight choice — the backdrop goes
 *   translucent instead of its usual near-solid black, since the whole point of asking here
 *   is that the jump is still visibly running behind it.
 */
export function showChoiceScreen(options, state, actions, cruising = false) {
  const screen = document.createElement("div");
  screen.className = cruising ? "screen choice choice-cruising" : "screen choice";

  const title = document.createElement("h2");
  title.className = "choice-title";
  title.textContent = t("chooseUpgrade");
  screen.append(title);

  for (const option of options) {
    const card = document.createElement("button");
    card.className = option.sparkle ? "card card-sparkle" : option.chaotic ? "card card-chaotic" : "card";
    const accent = RARITY_COLORS[option.rarity] ?? "#b9c4d2";
    if (!option.chaotic && !option.sparkle) card.style.borderColor = accent;

    const name = document.createElement("span");
    name.className = "card-name";
    if (!option.chaotic && !option.sparkle) name.style.color = accent;
    name.textContent = option.name;

    const desc = document.createElement("span");
    desc.className = "card-desc";
    desc.textContent = option.desc;

    card.append(name, desc);
    card.addEventListener("click", () => guard(() => actions.onPick(option.id)));
    screen.append(card);
  }

  // Rerolls are only shown when the player actually has one. A disabled button teaches
  // nothing that an absent one does not.
  if (state.rerollsLeft > 0) {
    screen.append(button(`${t("reroll")} (${state.rerollsLeft})`, actions.onReroll));
  }

  present(screen);
}

/**
 * Shows what the room's reward *would* have been, then denies it — used when the rescue
 * cruiser dies: the point is to make the loss concrete (these three, specifically, not just
 * "no reward") rather than to offer a real pick, so every card is inert and there is one
 * dismiss button instead of onPick/onReroll.
 * @param {import('../data/abilities.js').Ability[]} options
 * @param {string} reasonKey a TextKey naming why the reward was withheld
 * @param {() => void} onContinue
 */
export function showDeniedRewardScreen(options, reasonKey, onContinue) {
  const screen = document.createElement("div");
  screen.className = "screen choice";

  const title = document.createElement("h2");
  title.className = "choice-title";
  title.textContent = t(/** @type {any} */ (reasonKey));
  screen.append(title);

  for (const option of options) {
    const card = document.createElement("div");
    card.className = "card card-denied";
    card.style.borderColor = RARITY_COLORS[option.rarity] ?? "#b9c4d2";

    const name = document.createElement("span");
    name.className = "card-name";
    name.textContent = option.name;

    const desc = document.createElement("span");
    desc.className = "card-desc";
    desc.textContent = option.desc;

    card.append(name, desc);
    screen.append(card);
  }

  screen.append(button(t("continueLabel"), () => guard(onContinue)));
  present(screen);
}

/**
 * Runs an action unless the screen's input lockout is still active.
 * @param {() => void} action
 */
function guard(action) {
  if (performance.now() - screenShownAt < INPUT_LOCKOUT_MS) return;
  action();
}

/**
 * Death screen. Shows what the player achieved before offering the retry: the run has to be
 * legible as a story, not just a failure.
 * @param {{ time:number, kills:number, floor:number, room:number, damageDealt:number,
 *   damageTaken:number, cores:number, build:string[], won:boolean }} summary
 * @param {{ onRetry: () => void, onMenu: () => void }} actions
 */
export function showDeathScreen(summary, actions) {
  const screen = document.createElement("div");
  screen.className = "screen";

  const title = document.createElement("h1");
  title.textContent = summary.won ? t("victory") : t("died");
  if (summary.won) title.style.color = "#5dffa0";

  const minutes = Math.floor(summary.time / 60);
  const seconds = Math.floor(summary.time % 60);
  const stats = document.createElement("p");
  stats.textContent =
    `${t("reached")}: ${summary.floor}-${summary.room}\n` +
    `${t("survived")}: ${minutes}:${String(seconds).padStart(2, "0")}\n` +
    `${t("kills")}: ${summary.kills}\n` +
    `${t("damageDealt")}: ${Math.round(summary.damageDealt)}\n` +
    `${t("damageTaken")}: ${Math.round(summary.damageTaken)}\n` +
    `${t("coresEarned")}: +${summary.cores}`;
  stats.style.whiteSpace = "pre-line";

  screen.append(title, stats);
  if (summary.build.length > 0) screen.append(buildList(summary.build));
  screen.append(button(t("retry"), actions.onRetry), button(t("quitToMenu"), actions.onMenu));
  present(screen);
}

/** One floating test ball per communication exchange — id, portrait kind and its own lore
 *  name key, in the order they were introduced. */
const COMMS_TEST_BALLS = [
  { id: "medical", portrait: "medical", key: "lore_medical_name" },
  { id: "bounty", portrait: "bounty", key: "lore_bounty_name" },
  { id: "girlfriend", portrait: "gfplayer", key: "lore_gfplayer_name" },
  { id: "bomber", portrait: "bomber", key: "lore_bomber_name" },
  { id: "cruiser", portrait: "cruiser", key: "lore_cruiser_name" },
];

/**
 * A dev screen for previewing every character's communication exchange (their own line, then
 * the player's reply) without having to actually earn it in a run: one floating ball per
 * character, tap one and it starts a fresh test run that fires straight into that exchange.
 * @param {{ onPick: (id: string) => void, onBack: () => void }} actions
 */
export function showCommsTestScreen(actions) {
  const screen = document.createElement("div");
  screen.className = "screen";

  const title = document.createElement("h1");
  title.textContent = t("testComms");
  screen.append(title);

  const field = document.createElement("div");
  field.className = "comms-ball-field";
  screen.append(field);

  COMMS_TEST_BALLS.forEach(({ id, portrait, key }, i) => {
    const ball = document.createElement("button");
    ball.className = "comms-ball";
    // A slightly different bob period/offset per ball, so the field doesn't read as one
    // shape copy-pasted five times in sync.
    ball.style.animationDuration = `${2.6 + i * 0.35}s`;
    ball.style.animationDelay = `${-i * 0.4}s`;

    const canvas = document.createElement("canvas");
    canvas.width = 72;
    canvas.height = 72;
    const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
    ctx.translate(36, 38);
    drawPortrait(ctx, portrait);

    const label = document.createElement("span");
    label.textContent = t(/** @type {any} */ (key));

    ball.append(canvas, label);
    ball.addEventListener("click", (event) => {
      if (performance.now() - screenShownAt < INPUT_LOCKOUT_MS) {
        event.preventDefault();
        return;
      }
      actions.onPick(id);
    });
    field.append(ball);
  });

  screen.append(button(t("back"), actions.onBack));
  present(screen);
}
