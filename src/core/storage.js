/**
 * Persistence with three fallback levels. The game must never crash because it could not
 * save: Capacitor Preferences on Android, localStorage in the browser, memory as last resort.
 *
 * Saves are versioned so a future update can migrate old data instead of wiping a player's run.
 */

import { CLASSES_BY_ID } from "../data/meta.js";

const KEY = "heyrglite.save";
export const SAVE_VERSION = 1;

/** @type {Map<string, string>} */
const memoryStore = new Map();

/** @type {{get:(k:string)=>Promise<string|null>, set:(k:string,v:string)=>Promise<void>}|null} */
let backend = null;

/** Picks the best available backend once, at startup. */
async function getBackend() {
  if (backend) return backend;

  // Capacitor Preferences, when running inside the Android shell.
  try {
    const capacitor = /** @type {any} */ (globalThis).Capacitor;
    if (capacitor?.Plugins?.Preferences) {
      const prefs = capacitor.Plugins.Preferences;
      backend = {
        async get(k) {
          const result = await prefs.get({ key: k });
          return result?.value ?? null;
        },
        async set(k, v) {
          await prefs.set({ key: k, value: v });
        },
      };
      return backend;
    }
  } catch {
    // Fall through to the next level.
  }

  // localStorage, when the browser allows it (private mode can throw on write).
  try {
    const probe = "__heyrglite_probe__";
    localStorage.setItem(probe, "1");
    localStorage.removeItem(probe);
    backend = {
      async get(k) {
        return localStorage.getItem(k);
      },
      async set(k, v) {
        localStorage.setItem(k, v);
      },
    };
    return backend;
  } catch {
    // Fall through to memory.
  }

  backend = {
    async get(k) {
      return memoryStore.get(k) ?? null;
    },
    async set(k, v) {
      memoryStore.set(k, v);
    },
  };
  return backend;
}

/** Everything that survives between runs. */
export function defaultSave() {
  return {
    /** null until the player picks one on first launch. */
    language: /** @type {string|null} */ (null),
    /** Shown in the UI as "Oro"/"Gold" — the meta currency, banked from whatever gold was
     * still unspent when a run ended (see onDeath() in main.js). Kept under its old internal
     * name rather than renamed to `gold`, which would collide with the per-run `run.gold`
     * balance this is banked from and force every reference here to be re-checked for which
     * one it actually meant. */
    cores: 0,
    /** Permanent Lab upgrade levels, keyed by upgrade id. */
    metaLevels: /** @type {Record<string, number>} */ ({}),
    /** Ability ids the player has seen, for the Codex. */
    discovered: /** @type {string[]} */ ([]),
    /** How recently each ability id has actually been picked, 0..1 — 1 the instant it's taken,
     *  decaying by roughly 1/18th every run started (see DECAY_PER_RUN in main.js) until it
     *  quietly disappears from here at 0. Read by weightFor() in abilities.js to shave up to
     *  25% off a freshly-picked ability's odds of being offered again — softly, and only for a
     *  while, so the pool keeps surfacing things the player hasn't reached for lately without
     *  ever locking out or ruling out a genuine favourite. This is history across every run the
     *  player has ever played, not anything reset per run — see run.abilityFamiliarity, the
     *  snapshot of this that createRun() actually reads from. */
    abilityFamiliarity: /** @type {Record<string, number>} */ ({}),
    /** Lore-cast character ids the player has actually met in a run, for the Codex's own Lore
     *  tab — "rgplayer" ships pre-discovered below (see the migrate() step) since the player is
     *  always themselves from the very first frame; the other twelve fill in the same
     *  as-you-go way `discovered` above does. */
    discoveredCharacters: /** @type {string[]} */ (["rgplayer"]),
    /** Enemy ids the player has actually met in a run, for the Codex's own Enemies tab — fills
     *  in the same as-you-go way discoveredCharacters above does, via EVENTS.ENEMY_SPAWNED. */
    discoveredEnemies: /** @type {string[]} */ ([]),
    /** Class ids the player owns — "core" free from the start, every other one bought with
     *  Oro (see CLASSES' own `cost` field in data/meta.js). Kept under its old name rather
     *  than renamed to something like `purchasedClasses` now that money bought them instead
     *  of a boss — same reasoning as `cores` staying `cores` after becoming "Oro" in the UI. */
    unlockedClasses: /** @type {string[]} */ (["core"]),
    selectedClass: "core",
    /** The Hangar's own "Energy Systems" panel — see defaultHangarEnergy() in data/meta.js
     *  for the shape and the 3/3/3/0 starting split. */
    hangarEnergy: /** @type {{damage:number, fireRate:number, speed:number, shield:number}} */ ({
      damage: 3,
      fireRate: 3,
      speed: 3,
      shield: 0,
    }),
    /** The Hangar's own installed weapon system — see HANGAR_WEAPONS in data/meta.js.
     *  "laser" (the free default) until the player buys and equips something else. */
    hangarWeapon: "laser",
    /** Weapon system ids bought outright with Oro — see HANGAR_WEAPONS' own `cost` field. */
    purchasedWeapons: /** @type {string[]} */ ([]),
    /** Highest Abyss tier cleared, 0 until the first victory. */
    abyss: 0,
    /** False until the player has played the tutorial once. "Jugar" is redirected to it on
     * first launch so nobody's very first room is the real game with no explanation. */
    tutorialDone: false,
    settings: { musicVolume: 1, voiceVolume: 1, sfxVolume: 1, vibration: true, screenshake: true },
    stats: {
      runs: 0,
      wins: 0,
      bestFloor: 0,
      bestWave: 0,
      // Three separate high scores, one per mode family — see runScore() in main.js for how
      // each is computed. Kept apart rather than one shared number because the three modes
      // are not comparable runs: Infinity's own pacing and Modo Oleadas' endless wave count
      // would either dwarf or never touch a plain Arcade score on a single number line. Arcade
      // Hard folds into bestScoreArcade rather than getting a fourth bucket — it is still
      // fundamentally the same mode, just a harder pacing of it.
      bestScoreArcade: 0,
      bestScoreInfinity: 0,
      bestScoreWaves: 0,
    },
    /** False until a plain Arcade run has actually ended once (death or victory) — Modo
     * Infinity's menu button stays hidden until then, so a brand-new player's very first run
     * is always a normal one. */
    infinityUnlocked: false,
    /** False until the player has actually won a run while in Modo Infinity — see onDeath()'s
     *  own `payload.won && run.infinityMode` check. Unlocks "INFINITY HARD" on the menu, a
     *  harder wave-pacing variant of Infinity for whoever's already beaten the normal one. */
    hardUnlocked: false,
    /** False until the player has actually won a plain Arcade run — unlocks "MODO OLEADAS" on
     *  the menu, an endless single-arena mode with its own event cadence (see wavesmode.js).
     *  Unlike infinityUnlocked above, merely finishing a run is not enough here — it has to be
     *  a win. */
    wavesModeUnlocked: false,
    /** The ship's own hull colour, picked from the colour screen next to "Arcade" — one of
     * SHIP_COLORS' ids, "yellow" (the game's original colour) by default. */
    shipColor: "yellow",
    /** Premium row's own ids the player has actually bought with cores — see
     *  SHIP_COLORS_PREMIUM in data/balance.js and buildShipColorScreen() in ui/menus.js. */
    purchasedColors: /** @type {string[]} */ ([]),
    /** True once the player has actually won a run (see onDeath()'s own `won` handling) while
     * the girlfriend had been met at some point in that same run (run.girlfriendMet) — the one
     * way the pink hull unlocks. */
    pinkUnlocked: false,
    /** True once a run has reached wave 25 of Modo Oleadas — unlocks the ember hull colour. */
    emberColorUnlocked: false,
    /** True once a plain Arcade run has actually been won — unlocks the crimson hull colour.
     *  The same condition wavesModeUnlocked checks, set alongside it rather than reusing that
     *  flag's own name here for clarity. */
    crimsonColorUnlocked: false,
    /** True once save.stats.runs has reached 10 — unlocks the steel hull colour. */
    steelColorUnlocked: false,
  };
}

/** @typedef {ReturnType<typeof defaultSave>} SaveData */

/**
 * Migrates a stored payload to the current version.
 * @param {number} version
 * @param {any} data
 * @returns {SaveData}
 */
function migrate(version, data) {
  // Version 1 is the first release: nothing to migrate yet. Future versions chain here.
  const base = defaultSave();

  // The Hangar replaced Classes outright — nothing left in the game ever reads
  // selectedClass/unlockedClasses again (see recalcStats()'s own classId, permanently "core"
  // now). A save that had spent real Oro on a class gets every one of those costs refunded
  // back into cores here, once, rather than that spend just quietly evaporating.
  const oldClasses = Array.isArray(data?.unlockedClasses) ? data.unlockedClasses : [];
  let refund = 0;
  for (const id of oldClasses) {
    if (id === "core") continue;
    refund += CLASSES_BY_ID.get(id)?.cost ?? 0;
  }
  const cores = (typeof data?.cores === "number" ? data.cores : base.cores) + refund;

  return {
    ...base,
    ...data,
    cores,
    selectedClass: "core",
    metaLevels: { ...base.metaLevels, ...(data?.metaLevels ?? {}) },
    abilityFamiliarity: { ...base.abilityFamiliarity, ...(data?.abilityFamiliarity ?? {}) },
    hangarEnergy: { ...base.hangarEnergy, ...(data?.hangarEnergy ?? {}) },
    hangarWeapon: typeof data?.hangarWeapon === "string" ? data.hangarWeapon : base.hangarWeapon,
    purchasedWeapons: Array.isArray(data?.purchasedWeapons) ? data.purchasedWeapons : base.purchasedWeapons,
    discovered: Array.isArray(data?.discovered) ? data.discovered : base.discovered,
    discoveredCharacters: Array.isArray(data?.discoveredCharacters)
      ? data.discoveredCharacters
      : base.discoveredCharacters,
    discoveredEnemies: Array.isArray(data?.discoveredEnemies)
      ? data.discoveredEnemies
      : base.discoveredEnemies,
    unlockedClasses: Array.isArray(data?.unlockedClasses)
      ? data.unlockedClasses
      : base.unlockedClasses,
    purchasedColors: Array.isArray(data?.purchasedColors) ? data.purchasedColors : base.purchasedColors,
    // musicVolume/sfxVolume replaced the old on/off `music`/`sound` booleans — a save written
    // before the sliders existed still has those, never the new numeric fields, so an old
    // `false` becomes 0 and an old `true` (or nothing at all) falls through to the default of
    // full volume. voiceVolume has no old boolean to migrate from; it simply defaults on.
    settings: {
      ...base.settings,
      ...(data?.settings ?? {}),
      musicVolume:
        typeof data?.settings?.musicVolume === "number"
          ? data.settings.musicVolume
          : data?.settings?.music === false
            ? 0
            : base.settings.musicVolume,
      sfxVolume:
        typeof data?.settings?.sfxVolume === "number"
          ? data.settings.sfxVolume
          : data?.settings?.sound === false
            ? 0
            : base.settings.sfxVolume,
    },
    stats: { ...base.stats, ...(data?.stats ?? {}) },
  };
}

/** Reads the save, falling back to defaults on any problem. @returns {Promise<SaveData>} */
export async function loadSave() {
  try {
    const store = await getBackend();
    const raw = await store.get(KEY);
    if (!raw) return defaultSave();
    const parsed = JSON.parse(raw);
    return migrate(parsed?.version ?? 0, parsed?.data ?? {});
  } catch {
    // Corrupt or unreadable save: start clean rather than block the player.
    return defaultSave();
  }
}

let writeTimer = 0;
/** @type {SaveData|null} */
let pending = null;

/**
 * Queues a debounced write. Never called per frame; state changes are infrequent.
 * @param {SaveData} data
 */
export function saveGame(data) {
  pending = data;
  clearTimeout(writeTimer);
  writeTimer = window.setTimeout(flushSave, 250);
}

/**
 * Wipes all saved progress back to a fresh save, immediately (not debounced) — this is a
 * deliberate, one-shot action, not a routine state change worth batching with the next one.
 */
export async function resetSaveData() {
  pending = null;
  clearTimeout(writeTimer);
  const payload = JSON.stringify({ version: SAVE_VERSION, data: defaultSave() });
  try {
    const store = await getBackend();
    await store.set(KEY, payload);
  } catch {
    // Nothing more to do; the caller reloads regardless.
  }
}

/** Writes immediately. Used when the app is being backgrounded. */
export async function flushSave() {
  if (!pending) return;
  const payload = JSON.stringify({ version: SAVE_VERSION, data: pending });
  pending = null;
  try {
    const store = await getBackend();
    await store.set(KEY, payload);
  } catch {
    // Saving failed. The run continues; losing meta progress beats crashing.
  }
}
