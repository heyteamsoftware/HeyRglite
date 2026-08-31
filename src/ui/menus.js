/**
 * The out-of-run screens: Lab, Hangar, Codex and Settings.
 *
 * These are DOM, not canvas. They are text-heavy and scrollable, and the browser already
 * does text, scrolling and accessibility better than anything worth writing here.
 */

import { t } from "../data/texts.js";
import { ABILITIES, RARITY_COLORS, abilityIconKey } from "../data/abilities.js";
import {
  HANGAR_WEAPONS,
  HANGAR_ENERGY_TOTAL,
  HANGAR_ENERGY_MIN,
  HANGAR_ENERGY_MAX,
  HANGAR_SHIELD_MIN,
} from "../data/meta.js";
import { JUKEBOX_TRACKS, SHIP_COLORS, SHIP_COLORS_PREMIUM, applyShipColor, COLORS } from "../data/balance.js";
import { drawPlayerBody } from "../render/player_render.js";
import { drawMenuIcon } from "../render/menuicons.js";
import { drawPortraitSquare, onPortraitReady } from "../render/portraits.js";
import { ENEMIES } from "../data/enemies.js";
import { drawShape } from "../render/draw.js";
import { FLOORS } from "../data/floors.js";
import {
  playTrack,
  pauseTrack,
  resumeTrack,
  nextTrack,
  previousTrack,
  getPlayerState,
  onPlayerStateChange,
  downloadTrack as nativeDownloadTrack,
} from "../core/musicplayer.js";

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

/** Which mutation layer (see player_render.js's BACK_LAYERS/LAYER_ORDER) reads as each hangar
 *  weapon on the ship preview and in-run — the same visual language a run-time legendary pick
 *  of the equivalent weapon already uses (see wpn_rocketeer/wpn_vampire's own `mutation` field
 *  in data/abilities.js), so an installed weapon reads as belonging to the same family whether
 *  it came from the Hangar or from a run. "aura"/"laser" have no hull mutation of their own —
 *  the aura draws as a live ring around the ship already (see scene.js), and the base gun is
 *  just the base gun. */
const HANGAR_WEAPON_MUTATION = { missiles: "cannons", lifesteal: "tendrilsRed" };

/**
 * "Hangar de Combate": the ship-colour picker, the 9-point Energy Systems allocator and the
 * Weapon Systems selector, all under one roof — this replaced the old separate ship-colour
 * screen and the Classes screen outright (see storage.js's own migration, which refunds any
 * Oro a save had spent on a class). One live preview at the top reflects all three panels at
 * once: hull colour, a shield ring once Energy has any points in it, and the installed
 * weapon's own hull mutation.
 * @param {import('../core/storage.js').SaveData} save
 * @param {{ onBack: () => void, onChange: () => void }} actions
 * @returns {HTMLElement}
 */
export function buildHangarScreen(save, actions) {
  let rafId = 0;
  const stopPreview = () => cancelAnimationFrame(rafId);
  const { screen, body } = shell(t("hangar"), () => {
    stopPreview();
    actions.onBack();
  });

  // --- Top row: the live preview on the left, hull paint as a horizontal scroll strip to its
  // right instead of its own full-width block below — this is what actually buys Energy
  // Systems and Weapon Systems the room to sit above the fold without a scroll. ---
  const topRow = document.createElement("div");
  topRow.className = "hangar-top-row";
  body.append(topRow);

  const previewWrap = document.createElement("div");
  previewWrap.className = "color-preview";
  const canvas = document.createElement("canvas");
  canvas.width = 200;
  canvas.height = 200;
  previewWrap.append(canvas);
  topRow.append(previewWrap);

  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
  const previewPlayer = /** @type {any} */ ({
    stats: { size: 32, weapon: "" },
    mutations: /** @type {string[]} */ ([]),
    velocityX: 0,
    velocityY: 0,
  });
  const renderPreview = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    // `straight` held true: a fixed, always-nose-up pose reads far better here than whatever
    // heading the last real flight happened to leave behind.
    drawPlayerBody(ctx, previewPlayer, cx, cy, performance.now() / 1000, true);
    if (save.hangarEnergy.shield > 0) {
      ctx.save();
      ctx.strokeStyle = "rgba(126, 166, 255, 0.6)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, previewPlayer.stats.size + 9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    rafId = requestAnimationFrame(renderPreview);
  };
  const refreshPreviewWeapon = () => {
    const weapon = HANGAR_WEAPON_MUTATION[save.hangarWeapon];
    previewPlayer.mutations = weapon ? [weapon] : [];
  };
  refreshPreviewWeapon();
  renderPreview();

  // --- Panel 1: hull paint, as one horizontal scroll strip beside the preview. ---
  const paintCol = document.createElement("div");
  paintCol.className = "hangar-paint-col";
  topRow.append(paintCol);

  const paintTitle = document.createElement("h3");
  paintTitle.className = "hangar-panel-title";
  paintTitle.textContent = t("hangarPaint");
  paintCol.append(paintTitle);

  const paintScroller = document.createElement("div");
  paintScroller.className = "color-scroller";
  paintCol.append(paintScroller);

  const row = document.createElement("div");
  row.className = "color-row";
  paintScroller.append(row);

  const premiumRow = document.createElement("div");
  premiumRow.className = "color-row";
  paintScroller.append(premiumRow);

  const wallet = document.createElement("p");
  wallet.className = "wallet";
  const refreshWallet = () => {
    wallet.textContent = `${t("cores")}: ${save.cores}`;
  };
  refreshWallet();
  paintCol.append(wallet);

  // Selection is read straight off each swatch's own `data-color-id` rather than a parallel
  // list kept in sync by hand — the premium row rebuilds itself from scratch on every
  // purchase (see rebuildPremiumRow() below), and a list would just accumulate stale entries
  // for buttons that no longer exist every time that happened.
  const selectColor = (id) => {
    save.shipColor = id;
    applyShipColor(id);
    actions.onChange();
    refreshColors();
    // The preview reads COLORS.player live off the very next animation frame — no separate
    // redraw call needed here.
  };
  const refreshColors = () => {
    for (const el of [...row.children, ...premiumRow.children]) {
      const btn = /** @type {HTMLButtonElement} */ (el);
      btn.classList.toggle("color-selected", Boolean(btn.dataset.colorId) && btn.dataset.colorId === save.shipColor);
    }
  };

  for (const entry of SHIP_COLORS) {
    const unlocked = !entry.locked || Boolean(entry.unlockFlag && save[entry.unlockFlag]);

    const swatch = document.createElement("button");
    if (unlocked) {
      swatch.className = "btn btn-color-option";
      swatch.style.borderColor = entry.hex;
      swatch.style.background = `${entry.hex}2e`;
      swatch.dataset.colorId = entry.id;
      swatch.addEventListener("click", () => selectColor(entry.id));
    } else {
      swatch.className = "btn btn-color-option color-mystery";
      swatch.textContent = "?";
      swatch.disabled = true;
    }
    row.append(swatch);
  }

  // Buying a colour changes every other premium swatch's own affordability at once (the
  // wallet just dropped), so the whole row is rebuilt from scratch after a purchase rather
  // than patching one button in place — also how it's first built, below.
  function rebuildPremiumRow() {
    premiumRow.replaceChildren();
    for (const entry of SHIP_COLORS_PREMIUM) {
      const swatch = document.createElement("button");
      const purchased = save.purchasedColors.includes(entry.id);
      // The showpiece flags get their own look on the swatch itself, so the row previews what
      // buying it actually gets — a plain tinted square would undersell "this one cycles the
      // whole spectrum" or "this one glows".
      if (entry.rainbow) swatch.classList.add("color-swatch-prism");
      else if (entry.trail || entry.pulse) {
        swatch.classList.add("color-swatch-showpiece");
        swatch.style.color = entry.hex;
      }
      if (purchased) {
        swatch.classList.add("btn", "btn-color-option");
        if (!entry.rainbow) {
          swatch.style.borderColor = entry.hex;
          swatch.style.background = `${entry.hex}2e`;
        }
        swatch.dataset.colorId = entry.id;
        swatch.addEventListener("click", () => selectColor(entry.id));
      } else {
        // Not bought yet: the price stands in for the "?" the free row uses, tinted toward
        // the colour it's guarding so working down the row still reads as a row of colours,
        // not a row of plain price tags. Unaffordable ones stay tappable-looking but do
        // nothing on tap, same as the Lab's own out-of-reach upgrades — the player should see
        // what they're saving towards, not have it hidden until they can already afford it.
        const affordable = save.cores >= entry.cost;
        swatch.classList.add("btn", "btn-color-option", affordable ? "color-priced" : "color-mystery");
        if (affordable && !entry.rainbow) swatch.style.borderColor = entry.hex;
        swatch.textContent = `${entry.cost}`;
        swatch.addEventListener("click", () => {
          if (save.cores < entry.cost) return;
          save.cores -= entry.cost;
          save.purchasedColors.push(entry.id);
          selectColor(entry.id);
          refreshWallet();
          rebuildPremiumRow();
        });
      }
      premiumRow.append(swatch);
    }
    refreshColors();
  }

  rebuildPremiumRow();
  refreshColors();

  // --- Panel 2: Energy Systems — a zero-sum 9-point budget across four stats. Title and free-
  // points count share one line rather than two, since the count is really a subtitle of the
  // title, not its own paragraph. ---
  const energyTitle = document.createElement("h3");
  energyTitle.className = "hangar-panel-title";
  body.append(energyTitle);
  const freeCores = /** @type {HTMLElement} */ (document.createElement("span"));
  freeCores.className = "hangar-free-cores";

  /** @type {{key:'damage'|'fireRate'|'speed'|'shield', label:string, color:string}[]} */
  const ENERGY_ROWS = [
    { key: "damage", label: t("hangarStatDamage"), color: "#ff4d4d" },
    { key: "fireRate", label: t("hangarStatFireRate"), color: "#ffd24d" },
    { key: "speed", label: t("hangarStatSpeed"), color: "#4d9fff" },
    { key: "shield", label: t("hangarStatShield"), color: "#4de2ff" },
  ];

  const energyRowsEl = document.createElement("div");
  body.append(energyRowsEl);

  const spentEnergy = () =>
    save.hangarEnergy.damage + save.hangarEnergy.fireRate + save.hangarEnergy.speed + save.hangarEnergy.shield;

  const refreshEnergy = () => {
    const free = HANGAR_ENERGY_TOTAL - spentEnergy();
    energyTitle.textContent = `${t("hangarEnergy")} — `;
    freeCores.textContent = `${t("hangarFreeCores")}: ${free}`;
    energyTitle.append(freeCores);
    for (const rowEl of energyRowsEl.children) {
      const el = /** @type {HTMLElement} */ (rowEl);
      const key = /** @type {'damage'|'fireRate'|'speed'|'shield'} */ (el.dataset.statKey);
      const value = save.hangarEnergy[key];
      const min = key === "shield" ? HANGAR_SHIELD_MIN : HANGAR_ENERGY_MIN;
      const pips = /** @type {HTMLElement[]} */ ([...el.querySelectorAll(".hangar-pip")]);
      pips.forEach((pip, i) => pip.classList.toggle("hangar-pip-on", i < value));
      const minusBtn = /** @type {HTMLButtonElement} */ (el.querySelector(".hangar-minus"));
      const plusBtn = /** @type {HTMLButtonElement} */ (el.querySelector(".hangar-plus"));
      if (minusBtn) minusBtn.disabled = value <= min;
      if (plusBtn) plusBtn.disabled = value >= HANGAR_ENERGY_MAX || free <= 0;
    }
  };

  for (const rowDef of ENERGY_ROWS) {
    const rowEl = document.createElement("div");
    rowEl.className = "hangar-energy-row";
    rowEl.dataset.statKey = rowDef.key;

    const label = document.createElement("span");
    label.className = "hangar-energy-label";
    label.textContent = rowDef.label;
    label.style.color = rowDef.color;

    const minus = document.createElement("button");
    minus.className = "btn btn-small hangar-minus";
    minus.textContent = "-";
    minus.addEventListener("click", () => {
      const min = rowDef.key === "shield" ? HANGAR_SHIELD_MIN : HANGAR_ENERGY_MIN;
      if (save.hangarEnergy[rowDef.key] <= min) return;
      save.hangarEnergy[rowDef.key]--;
      actions.onChange();
      refreshEnergy();
    });

    const pipRow = document.createElement("span");
    pipRow.className = "hangar-pip-row";
    for (let i = 0; i < HANGAR_ENERGY_MAX; i++) {
      const pip = document.createElement("span");
      pip.className = "hangar-pip";
      pip.style.setProperty("--pip-color", rowDef.color);
      pipRow.append(pip);
    }

    const plus = document.createElement("button");
    plus.className = "btn btn-small hangar-plus";
    plus.textContent = "+";
    plus.addEventListener("click", () => {
      if (save.hangarEnergy[rowDef.key] >= HANGAR_ENERGY_MAX) return;
      if (HANGAR_ENERGY_TOTAL - spentEnergy() <= 0) return;
      save.hangarEnergy[rowDef.key]++;
      actions.onChange();
      refreshEnergy();
    });

    rowEl.append(label, minus, pipRow, plus);
    energyRowsEl.append(rowEl);
  }
  refreshEnergy();

  // --- Panel 3: Weapon Systems — one installed at a time, permanent once bought. ---
  const weaponTitle = document.createElement("h3");
  weaponTitle.className = "hangar-panel-title";
  weaponTitle.textContent = t("hangarWeapons");
  body.append(weaponTitle);

  const weaponRowsEl = document.createElement("div");
  body.append(weaponRowsEl);

  function rebuildWeapons() {
    weaponRowsEl.replaceChildren();
    for (const weapon of HANGAR_WEAPONS) {
      const owned = weapon.cost === 0 || save.purchasedWeapons.includes(weapon.id);
      const equipped = save.hangarWeapon === weapon.id;
      const rowEl = document.createElement("div");
      rowEl.className = owned ? "row" : "row row-locked";

      const info = document.createElement("div");
      info.className = "row-info";
      const name = document.createElement("span");
      name.className = "row-name";
      name.textContent = t(/** @type {any} */ (`hangarWeapon_${weapon.id}_name`));
      if (equipped) name.style.color = COLORS.player;
      const desc = document.createElement("span");
      desc.className = "row-desc";
      desc.textContent = t(/** @type {any} */ (`hangarWeapon_${weapon.id}_desc`));
      info.append(name, desc);
      rowEl.append(info);

      if (owned) {
        const select = button(
          equipped ? t("selected") : t("select"),
          () => {
            save.hangarWeapon = weapon.id;
            actions.onChange();
            refreshPreviewWeapon();
            rebuildWeapons();
          },
          "btn btn-small",
        );
        rowEl.append(select);
      } else {
        const affordable = save.cores >= weapon.cost;
        const buy = button(
          `${weapon.cost}`,
          () => {
            if (save.cores < weapon.cost) return;
            save.cores -= weapon.cost;
            save.purchasedWeapons.push(weapon.id);
            save.hangarWeapon = weapon.id;
            actions.onChange();
            refreshWallet();
            refreshPreviewWeapon();
            rebuildWeapons();
          },
          "btn btn-small btn-priced",
        );
        if (!affordable) buy.classList.add("btn-disabled");
        rowEl.append(buy);
      }
      weaponRowsEl.append(rowEl);
    }
  }
  rebuildWeapons();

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
  { forceRoomType: "combat", forceRoomVariant: "survival", textKey: "testSurvival" },
  { forceRoomType: "combat", forceRoomVariant: "minefield", textKey: "testMinefield" },
  { forceRoomType: "combat", forceRoomVariant: "asteroidField", textKey: "testAsteroidField" },
];

/** The six new elite archetypes (src/game/room.js's ELITE_ENEMY_IDS) — kept as a small local
 * copy so this screens module stays data-only rather than importing the game engine. */
const ELITE_TEST_IDS = [
  "duoElite",
  "summonerElite",
  "regenElite",
  "coreElite",
  "fragmenterElite",
  "temporalElite",
];

/**
 * The test menu: one tap to reach any room type/variant or any boss directly, with a build
 * already handed out so the room is actually worth looking at instead of a fresh, empty kit.
 * @param {{ onStartRoom: (forceRoomType: string, forceRoomVariant: string, floor: number,
 *   forceEnemyId?: string) => void, onStartBoss: (floor: number) => void,
 *   onBack: () => void }} actions
 */
export function buildTestScreen(actions) {
  const { screen, body } = shell(t("testScreens"), actions.onBack);

  // Which phase the room tests below run on. Every combat type is worth seeing on every
  // floor: the same elite room on floor 1 and on floor 5 are barely the same fight.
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
      renderEnemyButtons();
    }, floor === selectedFloor ? "btn btn-small btn-active" : "btn btn-small");
    floorButtons.push(el);
    floorRow.append(el);
  }
  body.append(floorRow);

  // A themed combat room (reusing the same "special" mechanic a real run occasionally rolls
  // on its own) pinned to one exact enemy id, instead of leaving it to chance — the list is
  // rebuilt whenever the floor selection changes, since not every enemy is in every floor's
  // own pool.
  const enemiesHeading = document.createElement("p");
  enemiesHeading.className = "row-desc";
  enemiesHeading.textContent = t("testEnemiesHeading");
  body.append(enemiesHeading);

  const enemiesRow = document.createElement("div");
  enemiesRow.className = "floor-picker-row";
  body.append(enemiesRow);

  function renderEnemyButtons() {
    enemiesRow.replaceChildren();
    const pool = FLOORS[selectedFloor - 1]?.enemies ?? [];
    for (const enemy of ENEMIES) {
      if (!pool.includes(enemy.id)) continue;
      enemiesRow.append(
        button(
          enemy.id,
          () => actions.onStartRoom("combat", "special", selectedFloor, enemy.id),
          "btn btn-small",
        ),
      );
    }
  }
  renderEnemyButtons();

  // The six new elite archetypes never appear in a floor's own enemy pool — they only ever
  // arrive via a forced "eliteTest" room — so they get their own fixed row instead of joining
  // the floor-filtered list above.
  const elitesHeading = document.createElement("p");
  elitesHeading.className = "row-desc";
  elitesHeading.textContent = t("testElitesHeading");
  body.append(elitesHeading);

  const elitesRow = document.createElement("div");
  elitesRow.className = "floor-picker-row";
  for (const eliteId of ELITE_TEST_IDS) {
    elitesRow.append(
      button(
        eliteId,
        () => actions.onStartRoom("combat", "eliteTest", selectedFloor, eliteId),
        "btn btn-small",
      ),
    );
  }
  body.append(elitesRow);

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
 * Builds the Codex detail card's real paragraph — a few full sentences on what an ability
 * actually does, composed from its own data (its one-line desc, its category, how far it
 * stacks, what it needs or excludes) rather than one hand-written blurb per ability. With 226
 * of them, a template grounded in real fields stays accurate forever; hand-written flavour
 * text would drift the moment any of those numbers changed.
 * @param {import('../data/abilities.js').Ability} ability
 * @returns {string}
 */
export function describeAbility(ability) {
  const sentences = [];

  // The one-line desc already sitting in the row is the actual mechanic — the paragraph opens
  // with it as a full sentence rather than paraphrasing it into something vaguer.
  const desc = t(/** @type {any} */ (`ability_${ability.id}_desc`)).trim();
  sentences.push(`${desc.charAt(0).toUpperCase()}${desc.slice(1)}${/[.!?]$/.test(desc) ? "" : "."}`);

  sentences.push(t(/** @type {any} */ (`catDesc_${ability.category}`)));

  if (ability.sparkle) {
    sentences.push(t("abilitySparkleInfo"));
  } else if (ability.maxStacks > 1) {
    sentences.push(t("abilityStacksInfo").replace("{n}", String(ability.maxStacks)));
  } else {
    sentences.push(t("abilityOneTimeInfo"));
  }

  if (ability.requires && ability.requires.length > 0) {
    const list = ability.requires
      .map((id) => (ABILITIES.find((a) => a.id === id) ? t(/** @type {any} */ (`ability_${id}_name`)) : id))
      .join(", ");
    sentences.push(t("abilityRequiresInfo").replace("{list}", list));
  }
  if (ability.excludes && ability.excludes.length > 0) {
    const list = ability.excludes
      .map((id) => (ABILITIES.find((a) => a.id === id) ? t(/** @type {any} */ (`ability_${id}_name`)) : id))
      .join(", ");
    sentences.push(t("abilityExcludesInfo").replace("{list}", list));
  }

  return sentences.join(" ");
}

/**
 * One tap into any floor's boss fight, with a build already handed out — base stats against a
 * floor-five boss tests nothing but how fast the player dies. Reuses FLOORS directly rather
 * than a second hand-kept boss list, and the same lore_<id>_name key the HUD's own boss label
 * already reads, so a fifth entry here can never drift out of sync with either.
 * @param {{ onBack: () => void, onSelectBoss: (floor: number) => void }} actions
 */
export function buildBossTestScreen(actions) {
  const { screen, body } = shell(t("testBosses"), actions.onBack);

  for (const floor of FLOORS) {
    const row = document.createElement("div");
    row.className = "row";

    const name = document.createElement("span");
    name.className = "row-name";
    name.textContent = t(/** @type {any} */ (`lore_${floor.boss}_name`));
    row.append(name);

    row.append(
      button(`${t("testFloor")} ${floor.index}`, () => actions.onSelectBoss(floor.index), "btn btn-small"),
    );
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
  const discoveredCharacters = new Set(save.discoveredCharacters);
  const discoveredEnemies = new Set(save.discoveredEnemies);
  const { screen, body } = shell(
    `${t("codex")}  ${discovered.size}/${ABILITIES.length}`,
    actions.onBack,
  );

  const tabs = document.createElement("div");
  tabs.className = "codex-tabs";
  const loreTabBtn = button(t("codexTabLore"), () => showTab("lore"), "btn codex-tab");
  const enemiesTabBtn = button(t("codexTabEnemies"), () => showTab("enemies"), "btn codex-tab");
  const abilitiesTabBtn = button(t("codexTabAbilities"), () => showTab("abilities"), "btn codex-tab");
  tabs.append(loreTabBtn, enemiesTabBtn, abilitiesTabBtn);

  const content = document.createElement("div");
  content.className = "panel-body";
  content.style.padding = "0";
  content.style.width = "100%";

  /** @param {'abilities'|'enemies'|'lore'} tab */
  function showTab(tab) {
    abilitiesTabBtn.classList.toggle("tab-active", tab === "abilities");
    enemiesTabBtn.classList.toggle("tab-active", tab === "enemies");
    loreTabBtn.classList.toggle("tab-active", tab === "lore");
    content.replaceChildren();
    if (tab === "abilities") buildAbilitiesTab(content, discovered);
    else if (tab === "enemies") buildEnemiesTab(content, discoveredEnemies);
    else buildLoreTab(content, discoveredCharacters);
  }

  body.append(tabs, content);
  showTab("lore");

  return screen;
}

/**
 * The Codex's own "HABILIDADES" tab — every ability discovered so far, in silhouette until
 * then. Pulled out of buildCodexScreen() so it can be rebuilt on demand each time the tab
 * bar switches back to it, same as buildLoreTab() below.
 * @param {HTMLElement} body @param {Set<string>} discovered
 */
function buildAbilitiesTab(body, discovered) {
  const byCategory = new Map();
  for (const ability of ABILITIES) {
    if (!byCategory.has(ability.category)) byCategory.set(ability.category, []);
    byCategory.get(ability.category).push(ability);
  }

  for (const [category, list] of byCategory) {
    // Discovered first within each category, undiscovered pushed to the bottom — a stable
    // sort, so ties (either group, both already ordered however ABILITIES itself lists them)
    // keep that original order rather than being shuffled. The point is that opening a
    // category shows what you actually have to read about before the wall of "?" rows.
    list.sort((a, b) => Number(discovered.has(b.id)) - Number(discovered.has(a.id)));

    const heading = document.createElement("h3");
    heading.className = "codex-category";
    heading.textContent = `${t(/** @type {any} */ (`cat_${category}`))}  (${list.length})`;
    body.append(heading);

    for (const ability of list) {
      const found = discovered.has(ability.id);
      const row = document.createElement("div");
      row.className = found ? "row row-clickable" : "row row-locked";

      // A small square glyph for the ability's own category — offense, pattern, elemental...
      // — coloured by rarity like its name. Undiscovered rows still get one: `.row-locked`
      // already dims the whole row, and the category alone gives away far less than the name
      // or description would.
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
      name.style.color = found ? RARITY_COLORS[ability.rarity] : "#3a4759";
      // Undiscovered abilities keep their shape but not their identity, which is what makes
      // the list worth filling in.
      const abilityName = t(/** @type {any} */ (`ability_${ability.id}_name`));
      name.textContent = found ? abilityName : "?".repeat(Math.min(12, abilityName.length));
      const desc = document.createElement("span");
      desc.className = "row-desc";
      desc.textContent = found ? t(/** @type {any} */ (`ability_${ability.id}_desc`)) : "—";
      info.append(name, desc);
      row.append(icon, info);
      body.append(row);

      // A discovered ability expands into its own detail card on tap: a real paragraph
      // explaining what it actually does (built from its own data — category, stacking,
      // prerequisites — not just restating the one-line desc already in the row), followed
      // by the rarity/category/stacks/requires stat rows. Locked abilities have nothing to
      // show yet.
      if (found) {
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

          const rarityRow = document.createElement("div");
          rarityRow.className = "row-detail-stat";
          const rarityLabel = document.createElement("span");
          rarityLabel.textContent = t(/** @type {any} */ (`rarity_${ability.rarity}`));
          rarityLabel.style.color = RARITY_COLORS[ability.rarity];
          rarityLabel.style.fontWeight = "700";
          const catLabel = document.createElement("span");
          catLabel.textContent = t(/** @type {any} */ (`cat_${ability.category}`));
          rarityRow.append(rarityLabel, catLabel);
          detail.append(rarityRow);

          if (ability.maxStacks > 1) {
            const stacksRow = document.createElement("div");
            stacksRow.className = "row-detail-stat";
            const stacksLabel = document.createElement("span");
            stacksLabel.textContent = t("maxStacksLabel");
            const stacksValue = document.createElement("span");
            stacksValue.textContent = `x${ability.maxStacks}`;
            stacksRow.append(stacksLabel, stacksValue);
            detail.append(stacksRow);
          }

          if (ability.requires && ability.requires.length > 0) {
            const reqRow = document.createElement("div");
            reqRow.className = "row-detail-stat";
            const reqLabel = document.createElement("span");
            reqLabel.textContent = t("requiresLabel");
            const reqValue = document.createElement("span");
            reqValue.textContent = ability.requires
              .map((id) => (ABILITIES.find((a) => a.id === id) ? t(/** @type {any} */ (`ability_${id}_name`)) : id))
              .join(", ");
            reqRow.append(reqLabel, reqValue);
            detail.append(reqRow);
          }

          row.after(detail);
        });
      }
    }
  }
}

/**
 * The Codex's own "ENEMIGOS" tab: every enemy the player has actually met, in the same order
 * ENEMIES lists them, drawn as its own real in-game silhouette — the same drawShape() call
 * scene.js's own drawEnemies() uses, just handed the enemy's own data instead of a live pool
 * entry, so there is no separate art asset to keep in sync with what a fight actually shows.
 * Undiscovered entries get the abilities tab's own silhouette treatment: a masked name, no
 * portrait, nothing to expand yet.
 * @param {HTMLElement} body @param {Set<string>} discoveredEnemies
 */
function buildEnemiesTab(body, discoveredEnemies) {
  const heading = document.createElement("h3");
  heading.className = "codex-category";
  heading.textContent = `${t("codexTabEnemies")}  (${discoveredEnemies.size}/${ENEMIES.length})`;
  body.append(heading);

  for (const enemy of ENEMIES) {
    const found = discoveredEnemies.has(enemy.id);
    const row = document.createElement("div");
    row.className = found ? "row" : "row row-locked";

    const portrait = document.createElement("canvas");
    portrait.className = "row-icon";
    portrait.width = 40;
    portrait.height = 40;
    if (found) {
      const ctx = /** @type {CanvasRenderingContext2D} */ (portrait.getContext("2d"));
      // Scaled and clamped rather than drawn at its real in-game size: a swarmling (size 4)
      // and the titan mothership (size 72) both have to actually fit and read in the same
      // small square, while still landing bigger than smaller so the spread is honest.
      const radius = Math.max(8, Math.min(17, 7 + enemy.size * 0.3));
      drawShape(ctx, enemy.shape ?? "pentagon", 20, 20, radius, enemy.color, 0, true);
    }

    const info = document.createElement("div");
    info.className = "row-info";
    const name = document.createElement("span");
    name.className = "row-name";
    const displayName = t(/** @type {any} */ (`enemy_${enemy.id}_name`));
    name.textContent = found ? displayName : "?".repeat(Math.min(10, displayName.length));
    const desc = document.createElement("span");
    desc.className = "row-desc";
    desc.textContent = found ? t(/** @type {any} */ (`enemy_${enemy.id}_desc`)) : "—";
    info.append(name, desc);
    row.append(portrait, info);
    body.append(row);
  }
}

/** Every named face the Lore tab shows, in the order they're introduced in the story text. */
const LORE_CAST = [
  "rgplayer",
  "medical",
  "bounty",
  "gfplayer",
  "bomber",
  "cruiser",
  "mothership",
  "serpent",
  "sentinel",
  "swarm",
  "mirror",
  "clockmaker",
  "devourer",
];

/**
 * The Codex's own "LORE" tab: the campaign's story up top, then one card per named
 * character — portrait, role and a short bio — expanding into the fuller text on tap, the
 * same reveal-on-click language the abilities tab already uses for its own detail cards.
 * Undiscovered characters get the same silhouette treatment the abilities tab gives an
 * ability the player hasn't picked yet — met in an actual run before they'll say who they are.
 * @param {HTMLElement} body @param {Set<string>} discoveredCharacters
 */
function buildLoreTab(body, discoveredCharacters) {
  const heading = document.createElement("h3");
  heading.className = "codex-category";
  heading.textContent = `${t("codexTabLore")}  (${discoveredCharacters.size}/${LORE_CAST.length})`;
  body.append(heading);

  for (const id of LORE_CAST) {
    const found = discoveredCharacters.has(id);
    const card = document.createElement("div");
    card.className = found ? "lore-card" : "lore-card lore-card-locked";

    const portrait = document.createElement("canvas");
    portrait.className = "lore-portrait";
    portrait.width = 64;
    portrait.height = 64;
    if (found) {
      const ctx = /** @type {CanvasRenderingContext2D} */ (portrait.getContext("2d"));
      ctx.translate(32, 32);
      drawPortraitSquare(ctx, /** @type {any} */ (id), 60);
      // A real image asset can still be loading the first time this draws — see
      // onPortraitReady()'s own doc for why a static canvas needs this and the in-run announcer
      // card doesn't.
      onPortraitReady(id, () => {
        ctx.clearRect(-32, -32, 64, 64);
        drawPortraitSquare(ctx, /** @type {any} */ (id), 60);
      });
    }

    const info = document.createElement("div");
    info.className = "lore-card-info";
    const name = document.createElement("span");
    name.className = "lore-card-name";
    name.textContent = found
      ? t(/** @type {any} */ (`lore_${id}_name`))
      : "?".repeat(Math.min(10, t(/** @type {any} */ (`lore_${id}_name`)).length));
    const role = document.createElement("span");
    role.className = "lore-card-role";
    role.textContent = found ? t(/** @type {any} */ (`lore_${id}_role`)) : "—";
    info.append(name, role);

    card.append(portrait, info);
    body.append(card);

    if (!found) continue;

    let detail = /** @type {HTMLElement|null} */ (null);
    card.addEventListener("click", () => {
      if (detail) {
        detail.remove();
        detail = null;
        return;
      }
      detail = document.createElement("div");
      detail.className = "row-detail";
      const paragraph = document.createElement("p");
      paragraph.className = "row-detail-paragraph";
      paragraph.textContent = t(/** @type {any} */ (`lore_${id}_bio`));
      detail.append(paragraph);
      card.after(detail);
    });
  }
}

/**
 * Settings. Everything here is a toggle, and every toggle does something.
 * @param {import('../core/storage.js').SaveData} save
 * @param {{ onBack: () => void, onChange: () => void, onReset: () => void }} actions
 */
export function buildSettingsScreen(save, actions) {
  const { screen, body } = shell(t("settings"), actions.onBack);

  /** @type {[keyof typeof save.settings, string][]} */
  const volumeSliders = [
    ["musicVolume", t("music")],
    ["voiceVolume", t("voices")],
    ["sfxVolume", t("sound")],
  ];

  for (const [key, label] of volumeSliders) {
    const row = document.createElement("div");
    row.className = "row row-slider";

    const info = document.createElement("div");
    info.className = "row-slider-info";
    const name = document.createElement("span");
    name.className = "row-name";
    name.textContent = label;
    const percent = document.createElement("span");
    percent.className = "row-slider-value";
    const refreshPercent = () => {
      percent.textContent = `${Math.round(/** @type {number} */ (save.settings[key]) * 100)}%`;
    };
    refreshPercent();
    info.append(name, percent);

    const slider = document.createElement("input");
    slider.type = "range";
    slider.className = "volume-slider";
    slider.min = "0";
    slider.max = "100";
    slider.step = "5";
    slider.value = `${Math.round(/** @type {number} */ (save.settings[key]) * 100)}`;
    // `input` fires continuously while dragging, so the level actually being heard changes
    // live under the thumb — waiting for `change` (fires once, on release) would mean
    // dragging past the right spot with no audio feedback until the finger lifts.
    slider.addEventListener("input", () => {
      /** @type {any} */ (save.settings)[key] = Number(slider.value) / 100;
      refreshPercent();
      actions.onChange();
    });

    row.append(info, slider);
    body.append(row);
  }

  /** @type {[keyof typeof save.settings, string][]} */
  const toggles = [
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
        /** @type {any} */ (save.settings)[key] = !save.settings[key];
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
 * The soundtrack jukebox: every track in the game, named, downloadable, and played through a
 * real player — the native `MusicPlayerPlugin`, which keeps going with system notification
 * and lock-screen controls even once this screen (or the app itself) is backgrounded. Leaving
 * the screen deliberately does not stop it; that would defeat the point of putting it in the
 * notification in the first place. Only the transport controls, or the notification's own
 * dismiss, actually stop it.
 * @param {{ onBack: () => void }} actions
 * @returns {HTMLElement}
 */
export function buildJukeboxScreen(actions) {
  const { screen, body } = shell(t("jukebox"), () => {
    unsubscribe();
    actions.onBack();
  });

  /** @type {HTMLElement|null} */
  let nowPlayingLabel = null;
  /** @type {HTMLButtonElement|null} */
  let playPauseButton = null;
  /** @type {Map<number, HTMLElement>} */
  const rows = new Map();

  let currentIndex = -1;
  let playing = false;

  const render = () => {
    const track = JUKEBOX_TRACKS[currentIndex];
    if (nowPlayingLabel) {
      nowPlayingLabel.textContent = track ? `${t("jukeboxNowPlaying")}: ${track.name}` : "";
    }
    if (playPauseButton) playPauseButton.textContent = playing ? "❚❚" : "▶";
    for (const [index, row] of rows) {
      row.classList.toggle("btn-active", index === currentIndex);
    }
  };

  // The system notification, a headset button, or the lock screen can all change playback
  // without this screen having done anything — this is what keeps the UI honest against that.
  const unsubscribe = onPlayerStateChange((state) => {
    currentIndex = state.index;
    playing = state.playing;
    render();
  });

  getPlayerState().then((state) => {
    currentIndex = state.index;
    playing = state.playing;
    render();
  });

  const transport = document.createElement("div");
  transport.className = "row";
  const prevBtn = button("⏮", () => previousTrack(), "btn btn-small");
  const playBtn = button("▶", () => {
    if (playing) {
      pauseTrack();
    } else if (currentIndex >= 0) {
      resumeTrack();
    } else {
      playTrack(JUKEBOX_TRACKS, 0);
    }
  }, "btn btn-small");
  playPauseButton = playBtn;
  const nextBtn = button("⏭", () => nextTrack(), "btn btn-small");
  transport.append(prevBtn, playBtn, nextBtn);
  body.append(transport);

  nowPlayingLabel = document.createElement("p");
  nowPlayingLabel.className = "row-desc";
  body.append(nowPlayingLabel);
  render();

  const list = document.createElement("div");
  list.className = "jukebox-list";

  JUKEBOX_TRACKS.forEach((track, index) => {
    const row = document.createElement("div");
    row.className = "row";
    rows.set(index, row);

    const name = document.createElement("span");
    name.className = "row-name";
    name.textContent = track.name;

    const playBtn = button("▶", () => playTrack(JUKEBOX_TRACKS, index), "btn btn-small");

    const downloadBtn = button("⬇", async () => {
      downloadBtn.disabled = true;
      const path = await downloadTrack(track);
      downloadBtn.textContent = path ? "✓" : "✕";
      setTimeout(() => {
        downloadBtn.textContent = "⬇";
        downloadBtn.disabled = false;
      }, 1600);
    }, "btn btn-small");
    downloadBtn.title = t("jukeboxDownload");

    row.append(name, playBtn, downloadBtn);
    list.append(row);
  });

  body.append(list);
  return screen;
}

/**
 * Saves a track into the device's public Downloads/Halcyon folder via the native plugin,
 * which also raises a Toast with the path — the earlier Blob-and-`<a download>` version left
 * the player with no idea where (or whether) the file actually went.
 * @param {{url:string, name:string}} track
 * @returns {Promise<string|null>} the display path on success, shown by the caller as a ✓/✕
 *   on the button.
 */
async function downloadTrack(track) {
  const fileName = `${track.name.replace(/[^a-z0-9]+/gi, "_")}.mp3`;
  return nativeDownloadTrack(track.url, fileName);
}
