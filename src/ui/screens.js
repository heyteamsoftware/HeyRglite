/**
 * DOM screens layered over the canvas. Menus live in the DOM because it renders text more
 * crisply and stays accessible; the combat HUD is drawn in the canvas instead.
 */

import { LANGUAGES, t, setLanguage } from "../data/texts.js";
import { RARITY_COLORS, ABILITIES_BY_ID, abilityIconKey } from "../data/abilities.js";
import { COLORS } from "../data/balance.js";
import { drawPortrait } from "../render/portraits.js";
import { drawPlayerBody } from "../render/player_render.js";
import { drawMenuIcon } from "../render/menuicons.js";
import { describeAbility } from "./menus.js";

const overlay = /** @type {HTMLElement} */ (document.getElementById("overlay"));

/**
 * Screens ignore input for a moment after appearing.
 *
 * Without this, one tap walks through several screens: the press that dismisses a screen
 * also activates whatever button lands under the finger next. On Android it is worse, since
 * the synthetic `click` arrives well after `pointerup`, on a DOM that has already changed.
 */
const INPUT_LOCKOUT_MS = 300;
let screenShownAt = 0;

/** How long the outgoing screen takes to fade away — see fadeOutCurrentScreen() below. Matches
 *  the `screen-out` animation's own duration in styles.css; kept here too since the timeout
 *  that actually detaches the element has to agree with it. */
const SCREEN_OUT_MS = 220;

/**
 * Fades out and detaches whatever is currently in the overlay, if anything — the exit half of
 * the crossfade. `pointer-events: none` goes on immediately, not after the animation finishes:
 * a screen that is visually on its way out must never still catch a tap meant for whatever is
 * arriving on top of it.
 */
function fadeOutCurrentScreen() {
  // The last child, not the first: rapid navigation can leave an older screen still mid-fade
  // (each one's own removal is independently scheduled below), and it must be left alone —
  // only the most recently presented one is "current" and due to start fading out now.
  const previous = overlay.lastElementChild;
  if (!previous) return;
  previous.classList.add("screen-out");
  /** @type {HTMLElement} */ (previous).style.pointerEvents = "none";
  setTimeout(() => {
    if (previous.parentElement === overlay) previous.remove();
  }, SCREEN_OUT_MS);
}

/** Fades out whatever screen is showing, with nothing taking its place. */
export function clearScreen() {
  fadeOutCurrentScreen();
}

/**
 * Mounts a screen and starts its input lockout. The outgoing screen (if any) fades out at the
 * same time this one fades in — see fadeOutCurrentScreen() and the `screen-in`/`screen-out`
 * animations in styles.css — rather than being yanked away first, which is what made every
 * navigation read as a hard cut before crossfading the two.
 * @param {HTMLElement} screen
 */
function present(screen) {
  fadeOutCurrentScreen();
  overlay.append(screen);
  screenShownAt = performance.now();
}

/**
 * Wraps a click handler in the input lockout above, so a tap that dismissed the previous
 * screen cannot also activate whatever landed under the finger here.
 * @param {() => void} onClick
 */
function guarded(onClick) {
  return (/** @type {Event} */ event) => {
    if (performance.now() - screenShownAt < INPUT_LOCKOUT_MS) {
      event.preventDefault();
      return;
    }
    onClick();
  };
}

/**
 * @param {string} label
 * @param {() => void} onClick
 */
function button(label, onClick) {
  const el = document.createElement("button");
  el.className = "btn";
  el.textContent = label;
  el.addEventListener("click", guarded(onClick));
  return el;
}

/**
 * One of the main menu's extra-mode slots — always present, so the row itself never grows or
 * shrinks as modes unlock. Locked, it shows "?" and does nothing; unlocked, it's an ordinary
 * mode button.
 * @param {string} label @param {boolean} unlocked @param {() => void} onClick
 */
function modeSlot(label, unlocked, onClick) {
  const el = button(unlocked ? label : "?", unlocked ? onClick : () => {});
  el.classList.add("btn-infinity");
  if (!unlocked) el.classList.add("btn-locked");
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
  title.textContent = "HALCYON: THE LAST BATTLE";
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
 * @param {{cores:number, bestFloor:number, wins:number, playerName:string|null, infinityUnlocked:boolean, hardUnlocked:boolean, wavesModeUnlocked:boolean, bestWave:number}} progress
 * @param {{ onPlay: () => void, onInfinityMode: () => void, onInfinityHard: () => void, onArcadeHard: () => void, onWavesMode: () => void, onShipColor: () => void,
 *   onClasses: () => void, onCodex: () => void, onSettings: () => void, onJukebox: () => void,
 *   onLeaderboard: () => void,
 *   onTestScreens?: () => void, onTestGirlfriend?: () => void,
 *   onTestBounty?: () => void, onTestChainer?: () => void, onTestSnake?: () => void,
 *   onTestMedic?: () => void, onTestComms?: () => void, onTestCommsBalls?: () => void,
 *   onTestBosses?: () => void }} actions
 *   dev builds only: onTestScreens is absent in a production build, and its button is left out
 *   entirely rather than shown disabled. Same deal for
 *   onTestGirlfriend/onTestBounty/onTestChainer/onTestSnake/onTestMedic — temporary, only wired
 *   while those features are still being tuned. onTestBosses is the one exception in this
 *   group that stays wired in every build, by request — a standing way to jump straight into
 *   any boss fight while tuning them, not a one-off left over from testing a specific feature.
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
 * A short, one-screen explainer shown before any non-Arcade mode starts — Arcade itself needs
 * no introduction (it's the default, "Jugar"), but every variant on it gets one line or two
 * naming what's different before committing to it. One generic screen rather than one per mode:
 * the four callers (Infinity, Infinity Hard, Arcade Hard, Modo Oleadas) differ only in which
 * text keys they pass in.
 * @param {{ titleKey: import('../data/texts.js').TextKey, bodyKey: import('../data/texts.js').TextKey, onStart: () => void, onBack: () => void }} opts
 */
export function showModeIntroScreen({ titleKey, bodyKey, onStart, onBack }) {
  const screen = document.createElement("div");
  screen.className = "screen";

  const title = document.createElement("h1");
  title.textContent = t(titleKey);

  const body = document.createElement("p");
  body.className = "menu-subtitle";
  body.style.whiteSpace = "pre-line";
  body.textContent = t(bodyKey);

  screen.append(title, body, button(t("infinityStart"), onStart), button(t("back"), onBack));
  present(screen);
}

export function showMenuScreen(progress, actions, testTools) {
  const screen = document.createElement("div");
  screen.className = "screen screen-menu";

  const title = document.createElement("h1");
  title.textContent = t("title");

  const tagline = document.createElement("p");
  tagline.className = "menu-tagline";
  tagline.textContent = t("titleTagline");

  // A small kanji/katakana subtitle under the wordmark — "the last battle" and the colony's
  // own name (Halcyon, transliterated) — purely decorative flavour text, not a translation
  // the language system needs to know about.
  const subtitle = document.createElement("p");
  subtitle.className = "menu-subtitle";
  subtitle.lang = "ja";
  subtitle.append(
    document.createTextNode("最後の戦い"),
    document.createElement("br"),
    document.createTextNode("ハルシオン"),
  );

  screen.append(title, tagline, subtitle, shipHero(actions.onShipColor), statsStrip(progress));

  // The one filled button on the whole screen, in the hull's own colour: everything else here
  // is an outline, so what to tap to actually play reads before a single word is.
  const play = button(t("play"), actions.onPlay);
  play.classList.add("btn-play");
  play.style.background = COLORS.player;
  play.style.borderColor = COLORS.player;
  play.style.color = "#05060a";
  screen.append(play);
  // Every extra mode keeps its own slot on the menu from the very start, locked or not — a
  // brand-new player sees a row of "?" buttons rather than an empty space that only starts
  // growing once they've earned something, so there's always a visible sense of "more exists"
  // to play toward.
  screen.append(
    modeSlot(t("infinityMode"), progress.infinityUnlocked, actions.onInfinityMode),
    modeSlot(t("infinityHard"), progress.hardUnlocked, actions.onInfinityHard),
    modeSlot(t("arcadeHard"), progress.hardUnlocked, actions.onArcadeHard),
    modeSlot(t("wavesMode"), progress.wavesModeUnlocked, actions.onWavesMode),
  );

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

  if (actions.onTestBosses) screen.append(button(t("testBosses"), actions.onTestBosses));

  if (testTools) screen.append(floorPicker(testTools));

  screen.append(sectionTiles(progress, actions));
  if (actions.onTestScreens) screen.append(button(t("testScreens"), actions.onTestScreens));
  screen.append(versionTag());
  present(screen);
}

/**
 * The menu's centrepiece: the player's actual ship, flying in place in whatever colour they
 * picked, and tappable to go and change it. The same drawPlayerBody() the game itself draws
 * with — animated here rather than a still, since its engine flare is most of what makes the
 * hull read as a ship instead of an icon.
 * @param {() => void} onPick
 */
function shipHero(onPick) {
  const hero = document.createElement("button");
  hero.className = "menu-hero";
  hero.setAttribute("aria-label", t("shipColor"));
  hero.addEventListener("click", guarded(onPick));

  const canvas = document.createElement("canvas");
  canvas.className = "menu-hero-ship";
  canvas.width = 168;
  canvas.height = 168;
  hero.append(canvas);

  const chip = document.createElement("span");
  chip.className = "menu-hero-chip";
  chip.textContent = t("shipColor");
  chip.style.color = COLORS.player;
  chip.style.borderColor = COLORS.player;
  hero.append(chip);

  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
  const previewPlayer = /** @type {any} */ ({
    stats: { size: 26, weapon: "" },
    mutations: [],
    velocityX: 0,
    velocityY: 0,
  });
  const frame = () => {
    // Self-cancelling on detach: present() replaces the overlay's children wholesale on every
    // navigation, so the canvas leaving the document is the signal this loop is done. Far
    // harder to leak than wiring an explicit stop() into every possible way out of the menu —
    // and there are several (play, every panel, the back button).
    if (!canvas.isConnected) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // `straight` held true: a fixed nose-up pose, rather than whatever heading the last real
    // flight happened to leave behind in velocityX/Y.
    drawPlayerBody(ctx, previewPlayer, canvas.width / 2, canvas.height / 2, performance.now() / 1000, true);
    requestAnimationFrame(frame);
  };
  // Deferred rather than called straight away: `present()` has not appended this screen yet at
  // this point in the build, so an immediate first frame would find the canvas detached and
  // stop the loop before it ever started.
  requestAnimationFrame(frame);
  return hero;
}

/**
 * Career progress across every run so far. All three numbers were already being handed to this
 * screen and simply never drawn — the menu knew the player had 1200 cores and a floor-4 best
 * and said nothing about either.
 * @param {{cores:number, bestFloor:number, wins:number, bestWave:number}} progress
 */
function statsStrip(progress) {
  const strip = document.createElement("div");
  strip.className = "menu-stats";
  /** @type {[number, string, string][]} */
  const cells = [
    [progress.cores, t("menuCores"), "#ffc83d"],
    [progress.bestFloor, t("menuBestFloor"), COLORS.ally],
    [progress.wins, t("menuWins"), "#5dffa0"],
    [progress.bestWave, t("menuBestWave"), "#ff9a5c"],
  ];
  for (const [value, label, color] of cells) {
    const cell = document.createElement("div");
    cell.className = "menu-stat";
    const number = document.createElement("span");
    number.className = "menu-stat-value";
    number.style.color = color;
    number.textContent = `${value}`;
    const caption = document.createElement("span");
    caption.className = "menu-stat-label";
    caption.textContent = label;
    cell.append(number, caption);
    strip.append(cell);
  }
  return strip;
}

/** The five secondary sections, in the order they were stacked in before. */
const MENU_TILES = [
  { icon: "classes", label: "classes", action: "onClasses" },
  { icon: "codex", label: "codex", action: "onCodex" },
  { icon: "jukebox", label: "menuTileMusic", action: "onJukebox" },
  { icon: "leaderboard", label: "menuTileRanking", action: "onLeaderboard" },
  { icon: "settings", label: "settings", action: "onSettings" },
];

/**
 * Everything that is not "play", as a compact icon grid rather than five more full-width
 * pills — which is what let the play button above grow without the menu outgrowing the screen.
 * @param {{playerName:string|null}} progress @param {any} actions
 */
function sectionTiles(progress, actions) {
  const grid = document.createElement("div");
  grid.className = "menu-tiles";
  for (const entry of MENU_TILES) {
    grid.append(
      menuTile(entry.icon, t(/** @type {any} */ (entry.label)), COLORS.ally, actions[entry.action]),
    );
  }
  // The signed-in player fills the grid's own sixth slot instead of taking a line of its own —
  // quiet and untappable, since there is nothing to open. Absent entirely (not a "not signed
  // in" placeholder) until Play Games sign-in actually resolves: most of the time that is
  // near-instant, but showing nothing in the meantime beats showing something that reads as
  // broken.
  if (progress.playerName) grid.append(menuTile("login", progress.playerName, "#8b97a8", null));
  return grid;
}

/**
 * @param {string} icon a drawMenuIcon() kind @param {string} label @param {string} color
 * @param {(() => void)|null} onClick null for a display-only tile — it becomes a plain div
 *   rather than a disabled button, which would otherwise still read as something to press.
 */
function menuTile(icon, label, color, onClick) {
  const el = document.createElement(onClick ? "button" : "div");
  el.className = onClick ? "menu-tile" : "menu-tile menu-tile-quiet";

  const canvas = document.createElement("canvas");
  canvas.className = "menu-tile-icon";
  canvas.width = 48;
  canvas.height = 48;
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
  ctx.translate(canvas.width / 2, canvas.height / 2);
  drawMenuIcon(ctx, icon, 30, color);

  const caption = document.createElement("span");
  caption.className = "menu-tile-label";
  caption.textContent = label;

  el.append(canvas, caption);
  if (onClick) el.addEventListener("click", guarded(onClick));
  return el;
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
 * One ability row in the pause screen's own build list — the exact same icon/name/click-to-
 * expand shape the Codex's abilities tab uses (see buildAbilitiesTab() in menus.js), just fed
 * from the run's own acquired list instead of the full roster, and always "found" since
 * everything on it is something the player is actually carrying right now.
 * @param {import('../data/abilities.js').Ability} ability @param {number} stacks
 */
function pauseAbilityRow(ability, stacks) {
  const row = document.createElement("div");
  row.className = "row row-clickable";

  const icon = document.createElement("canvas");
  icon.className = "row-icon";
  icon.width = 40;
  icon.height = 40;
  const iconCtx = /** @type {CanvasRenderingContext2D} */ (icon.getContext("2d"));
  iconCtx.translate(20, 20);
  drawMenuIcon(iconCtx, abilityIconKey(ability), 26, RARITY_COLORS[ability.rarity]);

  const info = document.createElement("div");
  info.className = "row-info";
  const name = document.createElement("span");
  name.className = "row-name";
  name.style.color = RARITY_COLORS[ability.rarity];
  const abilityName = t(/** @type {any} */ (`ability_${ability.id}_name`));
  name.textContent = stacks > 1 ? `${abilityName} x${stacks}` : abilityName;
  const desc = document.createElement("span");
  desc.className = "row-desc";
  desc.textContent = t(/** @type {any} */ (`ability_${ability.id}_desc`));
  info.append(name, desc);
  row.append(icon, info);

  let detail = /** @type {HTMLElement|null} */ (null);
  row.addEventListener("click", () => {
    if (detail) {
      detail.remove();
      detail = null;
      return;
    }
    detail = document.createElement("div");
    detail.className = "row-detail";
    const paragraph = document.createElement("p");
    paragraph.className = "row-detail-paragraph";
    paragraph.textContent = describeAbility(ability);
    detail.append(paragraph);
    row.after(detail);
  });

  return row;
}

/**
 * @param {{ onResume: () => void, onQuit: () => void }} actions
 * @param {{ build: string[], acquired: {id:string, stacks:number}[],
 *   stats: {damage:number, fireRate:number, speed:number, maxHealth:number, armor:number,
 *   critChance:number} }} [state] absent for the tutorial, which has nothing worth summarising
 *   yet.
 */
export function showPauseScreen(actions, state) {
  const screen = document.createElement("div");
  screen.className = "screen panel";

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

    if (state.acquired.length > 0) {
      const body = document.createElement("div");
      body.className = "panel-body";
      for (const entry of state.acquired) {
        const ability = ABILITIES_BY_ID.get(entry.id);
        if (ability) body.append(pauseAbilityRow(ability, entry.stacks));
      }
      screen.append(body);
    }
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

    // Rarity + category, the same pairing the Codex's own ability detail shows — so a pick is
    // never a total mystery about what kind of thing it is before reading the full description.
    const meta = document.createElement("span");
    meta.className = "card-meta";
    const rarityLabel = document.createElement("span");
    rarityLabel.className = "card-rarity";
    rarityLabel.style.color = accent;
    rarityLabel.textContent = t(/** @type {any} */ (`rarity_${option.rarity}`));
    const categoryLabel = document.createElement("span");
    categoryLabel.className = "card-category";
    categoryLabel.textContent = t(/** @type {any} */ (`cat_${option.category}`));
    meta.append(rarityLabel, categoryLabel);

    const desc = document.createElement("span");
    desc.className = "card-desc";
    desc.textContent = t(/** @type {any} */ (`ability_${option.id}_desc`));

    card.append(name, meta, desc);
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

    const meta = document.createElement("span");
    meta.className = "card-meta";
    const rarityLabel = document.createElement("span");
    rarityLabel.className = "card-rarity";
    rarityLabel.style.color = RARITY_COLORS[option.rarity] ?? "#b9c4d2";
    rarityLabel.textContent = t(/** @type {any} */ (`rarity_${option.rarity}`));
    const categoryLabel = document.createElement("span");
    categoryLabel.className = "card-category";
    categoryLabel.textContent = t(/** @type {any} */ (`cat_${option.category}`));
    meta.append(rarityLabel, categoryLabel);

    const desc = document.createElement("span");
    desc.className = "card-desc";
    desc.textContent = t(/** @type {any} */ (`ability_${option.id}_desc`));

    card.append(name, meta, desc);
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
 *   damageTaken:number, cores:number, build:string[], won:boolean, score:number,
 *   bestScore:number, isNewBest:boolean }} summary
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

  // The score line sits apart from the stat block above rather than inside it — this is the
  // one number the run is actually being measured by, and "reason to come back" only works if
  // it reads as the headline, not as one more line among six. A new best gets its own colour
  // and its own label; falling short of the old one shows what that old one still is, so the
  // target for next time is always on screen.
  const scoreLine = document.createElement("p");
  scoreLine.className = "death-score";
  if (summary.isNewBest) {
    scoreLine.style.color = "#ffc83d";
    scoreLine.textContent = `${t("newBest")}: ${summary.score}`;
  } else {
    scoreLine.style.color = COLORS.muted;
    scoreLine.textContent = `${t("score")}: ${summary.score}  ·  ${t("menuBest")}: ${summary.bestScore}`;
  }

  screen.append(title, scoreLine, stats);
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
