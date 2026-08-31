/**
 * Every tunable number in the game. Balancing means editing this file and nothing else.
 *
 * DATA ONLY: no imports from src/game/.
 */

export const PLAYER_BASE = {
  maxHealth: 100,
  /** Logical units per second at full stick deflection. */
  speed: 155,
  damage: 10,
  /** Shots per second. */
  fireRate: 2.4,
  projectileSpeed: 430,
  range: 560,
  critChance: 0.05,
  critMultiplier: 2,
  /** Half-extent of the base square, in logical units. */
  size: 9,
  /** Fraction of remaining distance left after one second. Lower means snappier. */
  moveSmoothing: 0.0005,
  /** Seconds of invulnerability after taking a hit. */
  invulnerability: 0.6,
};

export const ROOM = {
  /** Playable frame margins in logical units, added on top of the safe-area insets. */
  marginX: 14,
  // Room for the HUD's full-width health bar plus a clear line above the arena for the
  // contextual hint text (drawn at arena.top - 22) to sit in without the bar painting over it.
  marginTop: 96,
  marginBottom: 26,
};

/**
 * The soundtrack, and the tempo the whole game is timed against.
 *
 * `bpm` must match its file. It is not measured at runtime: the tempo is a known constant,
 * so it is declared here and counted, which is both cheaper and exact.
 *
 * The track is chosen by **room type**, not by floor: what a room asks of the player — a
 * decision, a fight, a swarm, a boss — is what its music should match, on every floor.
 * Difficulty still climbs with depth through enemy stats and wave size; the soundtrack tells
 * the player what *kind* of room they are in, consistently, floor after floor.
 *
 * Files live in public/audio/, which Vite copies verbatim into the Android assets.
 */
export const MUSIC = {
  /** Used before a track is playing, and by the headless simulator. */
  defaultBpm: 60,
  beatsPerBar: 4,
  /** Playback volume, separate from the synthesised sound effects. */
  volume: 0.55,

  /**
   * The main menu's one and only track — nothing else in the run ever plays it. Started on
   * the title screen's first touch, before any run exists.
   */
  mainMenuTrack: { bpm: 60, url: "audio/main_menu.mp3", name: "Estacion Cero" },

  /** Treasure, shop, altar and rest rooms: no fight, a decision to make. */
  pedestalTrack: { bpm: 10, url: "audio/10bpm_1.mp3", name: "Deriva Silenciosa" },

  /** Elite rooms draw one of these at random, each time — the same variety pool combat rooms use. */
  eliteTracks: [
    { bpm: 70, url: "audio/70bpm_1.mp3", name: "Cinturon de Asteroides" },
    { bpm: 100, url: "audio/100bpm_ic.mp3", name: "Contacto Hostil" },
    { bpm: 190, url: "audio/190bpm_gr.mp3", name: "Gravedad Roja" },
    { bpm: 190, url: "audio/190bpm_pr.mp3", name: "Protocolo de Purga" },
    { bpm: 190, url: "audio/190bpm_pr2.mp3", name: "Protocolo de Purga II" },
    { bpm: 120, url: "audio/120bpm_1.mp3", name: "Cumulo Estelar" },
    { bpm: 150, url: "audio/150bpm_1.mp3", name: "Corona Solar" },
    { bpm: 195, url: "audio/195bpm_1.mp3", name: "Vector de Colision" },
  ],

  /** Every boss room, on every floor. The tempo jump is the announcement. */
  bossTrack: { bpm: 200, url: "audio/200bpm_boss.mp3", name: "Umbral del Devorador" },

  /** Regular combat rooms draw one of these at random, each time — the run's opening room included. */
  combatTracks: [
    { bpm: 100, url: "audio/100bpm_1.mp3", name: "Patrulla Fronteriza" },
    { bpm: 170, url: "audio/170bpm_2.mp3", name: "Enjambre en Formacion" },
    { bpm: 170, url: "audio/170bpm_1.mp3", name: "Radiacion de Fondo" },
    { bpm: 170, url: "audio/170bpm_3.mp3", name: "Nebulosa en Llamas" },
    { bpm: 100, url: "audio/100bpm_ic.mp3", name: "Contacto Hostil" },
    { bpm: 190, url: "audio/190bpm_gr.mp3", name: "Gravedad Roja" },
    { bpm: 190, url: "audio/190bpm_pr.mp3", name: "Protocolo de Purga" },
    { bpm: 190, url: "audio/190bpm_pr2.mp3", name: "Protocolo de Purga II" },
    { bpm: 90, url: "audio/90bpm_1.mp3", name: "Marea Cosmica" },
    { bpm: 110, url: "audio/110bpm_1.mp3", name: "Deriva Orbital" },
    { bpm: 120, url: "audio/120bpm_1.mp3", name: "Cumulo Estelar" },
    { bpm: 130, url: "audio/130bpm_1.mp3", name: "Horizonte de Sucesos" },
    { bpm: 140, url: "audio/140bpm_1.mp3", name: "Viento Solar" },
    { bpm: 150, url: "audio/150bpm_1.mp3", name: "Corona Solar" },
    { bpm: 160, url: "audio/160bpm_1.mp3", name: "Fuga Hacia el Vacio" },
    { bpm: 180, url: "audio/180bpm_1.mp3", name: "Alarma de Colision" },
    { bpm: 195, url: "audio/195bpm_1.mp3", name: "Vector de Colision" },
    { bpm: 205, url: "audio/205bpm_1.mp3", name: "Sobrecarga de Motores" },
  ],
};

/**
 * Every distinct track in the game, named and deduplicated by URL, for the main menu's
 * jukebox — separate from the room-selection pools above, which repeat entries on purpose
 * (a track can belong to both the combat and elite rotations) and would otherwise list the
 * same song twice.
 * @type {{bpm:number, url:string, name:string}[]}
 */
export const JUKEBOX_TRACKS = (() => {
  const all = [
    MUSIC.mainMenuTrack,
    MUSIC.pedestalTrack,
    MUSIC.bossTrack,
    ...MUSIC.eliteTracks,
    ...MUSIC.combatTracks,
  ];
  const seen = new Set();
  const list = [];
  for (const track of all) {
    if (seen.has(track.url)) continue;
    seen.add(track.url);
    list.push(track);
  }
  return list;
})();

/**
 * The hull colours offered on the ship-colour screen next to "Arcade". Yellow (the game's
 * original colour) is always first and always the default; every unflagged entry here is
 * available from the very first launch. A `locked` entry stays a "?" square on the picker
 * until `save[entry.unlockFlag]` is true — see onDeath() in main.js for where each of these
 * actually flips. The former `mystery` placeholders are now real: one per real milestone
 * (beating Infinity, reaching Modo Oleadas' first mini-boss wave, beating a plain Arcade run,
 * and sticking around for ten runs total).
 */
export const SHIP_COLORS = [
  { id: "yellow", hex: "#faff33", glow: "rgba(250, 255, 51, 0.4)" },
  { id: "green", hex: "#2dffa0", glow: "rgba(45, 255, 160, 0.4)" },
  { id: "blue", hex: "#4d8cff", glow: "rgba(77, 140, 255, 0.4)" },
  { id: "violet", hex: "#b46bff", glow: "rgba(180, 107, 255, 0.4)" },
  { id: "white", hex: "#f4f7fb", glow: "rgba(244, 247, 251, 0.4)" },
  { id: "pink", hex: "#ff6edc", glow: "rgba(255, 110, 220, 0.4)", locked: true, unlockFlag: "pinkUnlocked" },
  // Beating a run in Modo Infinity — the exact same condition Infinity Hard's own unlock
  // already checks (see hardUnlocked in storage.js), reused rather than duplicated.
  { id: "indigo", hex: "#5d3dff", glow: "rgba(93, 61, 255, 0.4)", locked: true, unlockFlag: "hardUnlocked" },
  // Reaching Modo Oleadas' first mini-boss wave (25) — see WAVE_COLOR_MILESTONE in
  // wavesmode.js and its own check in onDeath().
  { id: "ember", hex: "#ff7a1a", glow: "rgba(255, 122, 26, 0.4)", locked: true, unlockFlag: "emberColorUnlocked" },
  // Beating a plain Arcade run — the same condition wavesModeUnlocked checks, set alongside
  // it in onDeath() rather than reusing that flag's own name here for clarity.
  { id: "crimson", hex: "#ff3d5c", glow: "rgba(255, 61, 92, 0.4)", locked: true, unlockFlag: "crimsonColorUnlocked" },
  // Ten runs played in total, win or lose — save.stats.runs already counts every one.
  { id: "steel", hex: "#9db4c9", glow: "rgba(157, 180, 201, 0.4)", locked: true, unlockFlag: "steelColorUnlocked" },
];

/**
 * A second row of hull colours, bought outright with cores instead of earned by a milestone —
 * see buildShipColorScreen() in ui/menus.js and save.purchasedColors. Priced in the order
 * they're listed, cheapest first, so working down the row is the natural order to buy in.
 *
 * Every one of these is deliberately far from every colour in SHIP_COLORS above (measured as
 * plain RGB distance — nothing fancy, just enough to catch "these two are basically the same
 * hue"): the original mint/coral/azure/lime sat close enough to the free green/crimson/blue/
 * yellow that paying for one of these could land a hull barely different from one already
 * owned for free, which defeats the entire point of a purchase. mint moved off green into a
 * true cyan, azure off the already-crowded blue/indigo/steel cluster into a saturated
 * electric blue, and lime off yellow into an actual green-leaning lime — coral and obsidian
 * were already clear of everything and are unchanged.
 */
export const SHIP_COLORS_PREMIUM = [
  { id: "mint", hex: "#1de8ff", glow: "rgba(29, 232, 255, 0.4)", cost: 150 },
  { id: "coral", hex: "#ff8f6b", glow: "rgba(255, 143, 107, 0.4)", cost: 250 },
  { id: "azure", hex: "#0090ff", glow: "rgba(0, 144, 255, 0.4)", cost: 400, trail: true },
  { id: "lime", hex: "#8aff2e", glow: "rgba(138, 255, 46, 0.4)", cost: 600, trail: true },
  { id: "obsidian", hex: "#1a1a22", glow: "rgba(220, 220, 255, 0.5)", cost: 900, pulse: true },
  // The showpiece: cycles through the whole spectrum live, hull and trail both, rather than
  // holding one hex like every other colour — see resolvePlayerHue() in scene.js for the one
  // place that actually reads `rainbow` off the current colour entry.
  { id: "prism", hex: "#ff3d3d", glow: "rgba(255, 255, 255, 0.5)", cost: 1500, rainbow: true, trail: true },
];

/** Every hull colour in the game, both rows — the one list applyShipColor() and the death/
 *  pause-screen ship preview actually search, so a purchased premium colour resolves exactly
 *  like an earned one everywhere that reads a ship's own colour by id. */
export const ALL_SHIP_COLORS = [...SHIP_COLORS, ...SHIP_COLORS_PREMIUM];

/**
 * Applies a chosen hull colour to the shared palette every render function already reads
 * `COLORS.player`/`COLORS.playerGlow` from live — nothing downstream needs its own copy or a
 * prop threaded through, updating the shared object is enough to repaint everywhere at once.
 * @param {string} id one of SHIP_COLORS' own ids; anything unrecognised falls back to the
 *   first (yellow, the default).
 */
export function applyShipColor(id) {
  const entry = ALL_SHIP_COLORS.find((c) => c.id === id) ?? SHIP_COLORS[0];
  COLORS.player = entry.hex;
  COLORS.playerGlow = entry.glow;
  // Premium showpiece flags — read live by scene.js's drawPlayer() to spawn a colour trail,
  // pulse the hull's own glow, or cycle it through the spectrum. Plain colours carry none of
  // these, so they fall back to false rather than leaking the previous colour's flags.
  COLORS.playerTrail = Boolean(entry.trail);
  COLORS.playerPulse = Boolean(entry.pulse);
  COLORS.playerRainbow = Boolean(entry.rainbow);
}

export const COLORS = {
  background: "#05060a",
  floor: "#0a0f18",
  wall: "#1d2839",
  ally: "#4de2ff",
  allyGlow: "rgba(77, 226, 255, 0.35)",
  /**
   * The player's own ship only — a loud, saturated yellow distinct from every ally-cyan
   * thing (the cruiser, clones, the player's own shots), from the amber gold coin, and from
   * every enemy hue, so the one shape that actually matters is unmistakable at a glance in
   * a crowded fight.
   */
  player: SHIP_COLORS[0].hex,
  playerGlow: SHIP_COLORS[0].glow,
  playerTrail: false,
  playerPulse: false,
  playerRainbow: false,
  hostile: "#ff6b3d",
  hostileGlow: "rgba(255, 107, 61, 0.35)",
  /**
   * Enemy bullets always use this exact colour, no matter the floor. Legibility first.
   * Red rather than amber on purpose: amber was too close to gold pickups and the finisher's
   * bright flash, so a fast read of "is this a coin or a bullet" cost a beat it shouldn't.
   */
  enemyBullet: "#ff2d3d",
  text: "#e8eef5",
  muted: "#8b97a8",
};

/**
 * One shot colour per legendary weapon transform, grouped by the same flavour family as the
 * mutation each one already carries (fire, crystal, shadow, corona...) — so a build's bullets
 * read as belonging to what it turned into, not just to "the player", the moment it fires.
 * The base gun (no `weapon` set) keeps `COLORS.ally`.
 */
export const WEAPON_COLORS = {
  shotgun: "#ff8a3d",
  sniper: "#ffe066",
  minigun: "#ff5533",
  laser: "#4de2ff",
  railgun: "#7fd4ff",
  swarm: "#7dffb0",
  boomerang: "#5ec8ff",
  singularity: "#9b5cff",
  whip: "#ff4d6d",
  chain: "#fff066",
  mine: "#ff9d4d",
  ricochet: "#5ef2c4",
  focus: "#ffcf4d",
  barrage: "#ff7a3d",
  vampire: "#ff3d6b",
  drones: "#5ec8ff",
  tracer: "#ff7de0",
  thorns: "#ff5ec8",
  detonator: "#ff5c3d",
  fusion: "#fff3c4",
  rocketeer: "#ff8a3d",
  prism: "#c77dff",
  starlord: "#ffd54d",
  bulwark: "#7fa8d9",
  admiral: "#4de2ff",
  minefield: "#ff9d4d",
  doomsday: "#ff3d3d",
  overlord: "#b06bff",
  chronos: "#4dd9c7",
  arsenal: "#ff7a3d",
  magnet: "#8fa3ff",
  vortex: "#7a3dff",
  comet: "#ffb347",
  flamethrower: "#ff5e2e",
  beacon: "#5cffb0",
};
