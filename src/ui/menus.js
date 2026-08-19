/**
 * The out-of-run screens: Lab, Classes, Codex and Settings.
 *
 * These are DOM, not canvas. They are text-heavy and scrollable, and the browser already
 * does text, scrolling and accessibility better than anything worth writing here.
 */

import { t } from "../data/texts.js";
import { ABILITIES, RARITY_COLORS } from "../data/abilities.js";
import { META_UPGRADES, upgradeCost, CLASSES } from "../data/meta.js";
import { JUKEBOX_TRACKS } from "../data/balance.js";
import { playJukeboxTrack, stopJukebox, setJukeboxEndedHandler } from "../core/audio.js";

/**
 * @param {string} label
 * @param {() => void} onClick
 * @param {string} [className]
 */
function button(label, onClick, className = "btn") {
  const el = document.createElement("button");
  el.className = className;
  el.textContent = label;
  el.addEventListener("click", onClick);
  return el;
}

/** A screen with a title, a scrollable body and a back button. */
function shell(title, onBack) {
  const screen = document.createElement("div");
  screen.className = "screen panel";

  const heading = document.createElement("h2");
  heading.className = "panel-title";
  heading.textContent = title;

  const body = document.createElement("div");
  body.className = "panel-body";

  screen.append(heading, body, button(t("back"), onBack));
  return { screen, body };
}

/**
 * The Lab: spend cores on permanent upgrades.
 * @param {import('../core/storage.js').SaveData} save
 * @param {{ onBack: () => void, onChange: () => void }} actions
 * @returns {HTMLElement}
 */
export function buildLabScreen(save, actions) {
  const { screen, body } = shell(t("lab"), actions.onBack);

  const wallet = document.createElement("p");
  wallet.className = "wallet";
  const refreshWallet = () => {
    wallet.textContent = `${t("cores")}: ${save.cores}`;
  };
  refreshWallet();
  body.append(wallet);

  for (const upgrade of META_UPGRADES) {
    const row = document.createElement("div");
    row.className = "row";

    const info = document.createElement("div");
    info.className = "row-info";
    const name = document.createElement("span");
    name.className = "row-name";
    const desc = document.createElement("span");
    desc.className = "row-desc";
    desc.textContent = upgrade.desc;
    info.append(name, desc);

    const action = document.createElement("div");

    const refresh = () => {
      const level = save.metaLevels[upgrade.id] ?? 0;
      name.textContent = `${upgrade.name}  ${level}/${upgrade.levels}`;
      action.replaceChildren();

      if (level >= upgrade.levels) {
        const maxed = document.createElement("span");
        maxed.className = "row-max";
        maxed.textContent = t("maxLevel");
        action.append(maxed);
        return;
      }

      const cost = upgradeCost(upgrade, level);
      const buy = button(
        `${cost}`,
        () => {
          if (save.cores < cost) return;
          save.cores -= cost;
          save.metaLevels[upgrade.id] = level + 1;
          actions.onChange();
          refresh();
          refreshWallet();
        },
        "btn btn-small",
      );
      // Unaffordable upgrades stay visible but clearly out of reach: the player should see
      // what they are saving towards.
      if (save.cores < cost) buy.classList.add("btn-disabled");
      action.append(buy);
    };

    refresh();
    row.append(info, action);
    body.append(row);
  }

  return screen;
}

/** One boss per floor, in floor order — matches data/floors.js's `boss` field. */
const TEST_BOSSES = [
  { floor: 1, label: "EL CENTINELA" },
  { floor: 2, label: "EL ENJAMBRE" },
  { floor: 3, label: "EL ESPEJO" },
  { floor: 4, label: "EL RELOJERO" },
  { floor: 5, label: "EL DEVORADOR" },
];

/** Every forceable room type/variant combination, paired with the text key for its label. */
const TEST_ROOMS = [
  { forceRoomType: "combat", forceRoomVariant: "", textKey: "testCombat" },
  { forceRoomType: "elite", forceRoomVariant: "", textKey: "testElite" },
  { forceRoomType: "treasure", forceRoomVariant: "", textKey: "testTreasure" },
  { forceRoomType: "shop", forceRoomVariant: "", textKey: "testShop" },
  { forceRoomType: "altar", forceRoomVariant: "", textKey: "testAltar" },
  { forceRoomType: "combat", forceRoomVariant: "special", textKey: "testSpecial" },
  { forceRoomType: "combat", forceRoomVariant: "rescue", textKey: "testRescue" },
  { forceRoomType: "combat", forceRoomVariant: "mothershipSwarm", textKey: "testSwarm" },
];

/**
 * The test menu: one tap to reach any room type/variant or any boss directly, with a build
 * already handed out so the room is actually worth looking at instead of a fresh, empty kit.
 * @param {{ onStartRoom: (forceRoomType: string, forceRoomVariant: string, floor: number) => void,
 *   onStartBoss: (floor: number) => void, onBack: () => void }} actions
 */
export function buildTestScreen(actions) {
  const { screen, body } = shell(t("testScreens"), actions.onBack);

  // Which phase the room tests below run on. Every combat type is worth seeing on every
  // floor: the same élite room on floor 1 and on floor 5 are barely the same fight.
  let selectedFloor = 1;

  const floorHeading = document.createElement("p");
  floorHeading.className = "row-desc";
  floorHeading.textContent = t("testPhaseHeading");
  body.append(floorHeading);

  const floorRow = document.createElement("div");
  floorRow.className = "floor-picker-row";
  /** @type {HTMLButtonElement[]} */
  const floorButtons = [];
  for (let floor = 1; floor <= TEST_BOSSES.length; floor++) {
    const el = button(`${floor}`, () => {
      selectedFloor = floor;
      floorButtons.forEach((b, i) => {
        b.className = i + 1 === selectedFloor ? "btn btn-small btn-active" : "btn btn-small";
      });
    }, floor === selectedFloor ? "btn btn-small btn-active" : "btn btn-small");
    floorButtons.push(el);
    floorRow.append(el);
  }
  body.append(floorRow);

  const roomsHeading = document.createElement("p");
  roomsHeading.className = "row-desc";
  roomsHeading.textContent = t("testRoomsHeading");
  body.append(roomsHeading);

  const roomsRow = document.createElement("div");
  roomsRow.className = "floor-picker-row";
  for (const room of TEST_ROOMS) {
    roomsRow.append(
      button(
        t(/** @type {Parameters<typeof t>[0]} */ (room.textKey)),
        () => actions.onStartRoom(room.forceRoomType, room.forceRoomVariant, selectedFloor),
        "btn btn-small",
      ),
    );
  }
  body.append(roomsRow);

  const bossesHeading = document.createElement("p");
  bossesHeading.className = "row-desc";
  bossesHeading.textContent = t("testBossesHeading");
  body.append(bossesHeading);

  const bossesRow = document.createElement("div");
  bossesRow.className = "floor-picker-row";
  for (const boss of TEST_BOSSES) {
    bossesRow.append(button(boss.label, () => actions.onStartBoss(boss.floor), "btn btn-small"));
  }
  body.append(bossesRow);

  return screen;
}

/**
 * Class selection. Locked classes are shown with the boss that unlocks them, because that
 * is the reason to keep playing.
 * @param {import('../core/storage.js').SaveData} save
 * @param {{ onBack: () => void, onChange: () => void }} actions
 */
export function buildClassScreen(save, actions) {
  const { screen, body } = shell(t("classes"), actions.onBack);

  for (const playerClass of CLASSES) {
    const unlocked = save.unlockedClasses.includes(playerClass.id);
    const row = document.createElement("div");
    row.className = unlocked ? "row" : "row row-locked";

    const info = document.createElement("div");
    info.className = "row-info";
    const name = document.createElement("span");
    name.className = "row-name";
    name.textContent = playerClass.name;
    const desc = document.createElement("span");
    desc.className = "row-desc";
    desc.textContent = unlocked
      ? playerClass.desc
      : playerClass.unlockedBy
        ? `${t("locked")}: ${t("beatBoss")} ${playerClass.unlockedBy}`
        : `${t("locked")}: ${t("winRequiredLabel")} ${playerClass.winsRequired} ${t("timesLabel")}`;
    info.append(name, desc);
    row.append(info);

    if (unlocked) {
      const select = button(
        save.selectedClass === playerClass.id ? t("selected") : t("select"),
        () => {
          save.selectedClass = playerClass.id;
          actions.onChange();
          // Rebuilt rather than patched: fewer states to keep in sync.
          screen.replaceWith(buildClassScreen(save, actions));
        },
        "btn btn-small",
      );
      row.append(select);
    }
    body.append(row);
  }

  return screen;
}

/**
 * The Codex: all 100 abilities, discovered ones revealed and the rest in silhouette.
 * @param {import('../core/storage.js').SaveData} save
 * @param {{ onBack: () => void }} actions
 */
export function buildCodexScreen(save, actions) {
  const discovered = new Set(save.discovered);
  const { screen, body } = shell(
    `${t("codex")}  ${discovered.size}/${ABILITIES.length}`,
    actions.onBack,
  );

  const byCategory = new Map();
  for (const ability of ABILITIES) {
    if (!byCategory.has(ability.category)) byCategory.set(ability.category, []);
    byCategory.get(ability.category).push(ability);
  }

  for (const [category, list] of byCategory) {
    const heading = document.createElement("h3");
    heading.className = "codex-category";
    heading.textContent = `${t(/** @type {any} */ (`cat_${category}`))}  (${list.length})`;
    body.append(heading);

    for (const ability of list) {
      const found = discovered.has(ability.id);
      const row = document.createElement("div");
      row.className = found ? "row" : "row row-locked";

      const info = document.createElement("div");
      info.className = "row-info";
      const name = document.createElement("span");
      name.className = "row-name";
      name.style.color = found ? RARITY_COLORS[ability.rarity] : "#3a4759";
      // Undiscovered abilities keep their shape but not their identity, which is what makes
      // the list worth filling in.
      name.textContent = found ? ability.name : "?".repeat(Math.min(12, ability.name.length));
      const desc = document.createElement("span");
      desc.className = "row-desc";
      desc.textContent = found ? ability.desc : "—";
      info.append(name, desc);
      row.append(info);
      body.append(row);
    }
  }

  return screen;
}

/**
 * Settings. Everything here is a toggle, and every toggle does something.
 * @param {import('../core/storage.js').SaveData} save
 * @param {{ onBack: () => void, onChange: () => void, onReset: () => void }} actions
 */
export function buildSettingsScreen(save, actions) {
  const { screen, body } = shell(t("settings"), actions.onBack);

  /** @type {[keyof typeof save.settings, string][]} */
  const toggles = [
    ["sound", t("sound")],
    ["music", t("music")],
    ["vibration", t("vibration")],
    ["screenshake", t("screenshake")],
  ];

  for (const [key, label] of toggles) {
    const row = document.createElement("div");
    row.className = "row";

    const name = document.createElement("span");
    name.className = "row-name";
    name.textContent = label;

    const toggle = button(
      save.settings[key] ? t("on") : t("off"),
      () => {
        save.settings[key] = !save.settings[key];
        toggle.textContent = save.settings[key] ? t("on") : t("off");
        toggle.classList.toggle("btn-disabled", !save.settings[key]);
        actions.onChange();
      },
      "btn btn-small",
    );
    if (!save.settings[key]) toggle.classList.add("btn-disabled");

    row.append(name, toggle);
    body.append(row);
  }

  // Language can be changed after the first launch, not only at it.
  const langRow = document.createElement("div");
  langRow.className = "row";
  const langName = document.createElement("span");
  langName.className = "row-name";
  langName.textContent = t("language");
  langRow.append(
    langName,
    button(
      save.language === "es" ? "Español" : "English",
      () => {
        save.language = save.language === "es" ? "en" : "es";
        actions.onChange();
        screen.replaceWith(buildSettingsScreen(save, actions));
      },
      "btn btn-small",
    ),
  );
  body.append(langRow);

  // A visual break before the two standalone actions below — neither is a toggle, so they
  // don't belong in the row layout above.
  const divider = document.createElement("div");
  divider.className = "panel-divider";
  body.append(divider);

  body.append(
    button(
      t("resetData"),
      () => {
        // A native confirm rather than a second custom screen: this is a rare, destructive,
        // one-shot action, exactly what confirm() is for.
        if (window.confirm(t("resetConfirm"))) actions.onReset();
      },
      "btn btn-danger",
    ),
  );

  body.append(
    button(
      t("donate"),
      () => {
        window.open("https://paypal.me/aidanciyo", "_blank");
      },
      "btn",
    ),
  );

  return screen;
}

/**
 * The soundtrack jukebox: every track in the game, named, playable on its own or as a
 * continuous playlist, and downloadable.
 *
 * Playback state (which track, playlist mode) is local to this screen's own closure rather
 * than the save file — it is a listening session, not something that should persist or
 * follow the player back into a run.
 * @param {{ onBack: () => void }} actions
 * @returns {HTMLElement}
 */
export function buildJukeboxScreen(actions) {
  const { screen, body } = shell(t("jukebox"), () => {
    stopJukebox();
    actions.onBack();
  });

  /** @type {string|null} currently playing track url, or null when stopped */
  let playingUrl = null;
  let playlistMode = false;
  /** @type {HTMLElement|null} */
  let nowPlayingLabel = null;
  /** @type {Map<string, HTMLButtonElement>} */
  const playButtons = new Map();
  /** @type {HTMLButtonElement|null} */
  let playAllButton = null;

  const setPlaying = (url) => {
    playingUrl = url;
    for (const [trackUrl, el] of playButtons) {
      const isPlaying = trackUrl === url;
      el.textContent = isPlaying ? "❚❚" : "▶";
      el.classList.toggle("btn-active", isPlaying);
    }
    if (nowPlayingLabel) {
      const track = JUKEBOX_TRACKS.find((entry) => entry.url === url);
      nowPlayingLabel.textContent = track ? `${t("jukeboxNowPlaying")}: ${track.name}` : "";
    }
  };

  const playAt = (index, loop) => {
    const track = JUKEBOX_TRACKS[index];
    if (!track) return;
    playJukeboxTrack(track.url, loop);
    setPlaying(track.url);
  };

  const stopAll = () => {
    stopJukebox();
    setPlaying(null);
    playlistMode = false;
    if (playAllButton) {
      playAllButton.textContent = t("jukeboxPlayAll");
      playAllButton.classList.remove("btn-active");
    }
  };

  // The playlist auto-advances only while it is actually the playlist playing — a single
  // track tapped on its own always loops (see playJukeboxTrack's default), so `ended` never
  // fires for it and this handler only ever matters in playlist mode.
  setJukeboxEndedHandler(() => {
    if (!playlistMode) return;
    const currentIndex = JUKEBOX_TRACKS.findIndex((entry) => entry.url === playingUrl);
    const nextIndex = (currentIndex + 1) % JUKEBOX_TRACKS.length;
    // Every track but the last one in the playlist keeps `loop` off so it can hand off to
    // the next; the last one loops back to keep the room from ever falling silent.
    playAt(nextIndex, nextIndex !== JUKEBOX_TRACKS.length - 1);
  });

  const playAllBtn = button(t("jukeboxPlayAll"), () => {
    if (playlistMode) {
      stopAll();
      return;
    }
    playlistMode = true;
    playAllBtn.textContent = t("jukeboxStop");
    playAllBtn.classList.add("btn-active");
    playAt(0, JUKEBOX_TRACKS.length > 1 ? false : true);
  });
  playAllButton = playAllBtn;
  body.append(playAllButton);

  nowPlayingLabel = document.createElement("p");
  nowPlayingLabel.className = "row-desc";
  body.append(nowPlayingLabel);

  const list = document.createElement("div");
  list.className = "jukebox-list";

  JUKEBOX_TRACKS.forEach((track, index) => {
    const row = document.createElement("div");
    row.className = "row";

    const name = document.createElement("span");
    name.className = "row-name";
    name.textContent = track.name;

    const playBtn = button("▶", () => {
      if (playingUrl === track.url) {
        stopAll();
        return;
      }
      playlistMode = false;
      if (playAllButton) {
        playAllButton.textContent = t("jukeboxPlayAll");
        playAllButton.classList.remove("btn-active");
      }
      playAt(index, true);
    }, "btn btn-small");
    playButtons.set(track.url, playBtn);

    const downloadBtn = button("⬇", () => downloadTrack(track), "btn btn-small");
    downloadBtn.title = t("jukeboxDownload");

    row.append(name, playBtn, downloadBtn);
    list.append(row);
  });

  body.append(list);
  return screen;
}

/**
 * Saves a track to the device via the browser's own download flow — a Blob and a temporary
 * `<a download>` click, no native plugin required. This relies on the Android WebView's own
 * download handling, which is standard on modern versions but worth a real-device check.
 * @param {{url:string, name:string}} track
 */
async function downloadTrack(track) {
  try {
    const response = await fetch(track.url);
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = `${track.name.replace(/[^a-z0-9]+/gi, "_")}.mp3`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 4000);
  } catch {
    // Offline, or the WebView refused the fetch — the track simply doesn't download; nothing
    // else in the screen depends on this succeeding.
  }
}
