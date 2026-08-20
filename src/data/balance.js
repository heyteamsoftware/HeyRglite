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
  mainMenuTrack: { bpm: 60, url: "audio/main_menu.mp3", name: "Estación Cero" },

  /** Treasure, shop, altar and rest rooms: no fight, a decision to make. */
  pedestalTrack: { bpm: 10, url: "audio/10bpm_1.mp3", name: "Deriva Silenciosa" },

  /** Elite rooms draw one of these at random, each time — the same variety pool combat rooms use. */
  eliteTracks: [
    { bpm: 70, url: "audio/70bpm_1.mp3", name: "Cinturón de Asteroides" },
    { bpm: 100, url: "audio/100bpm_ic.mp3", name: "Contacto Hostil" },
    { bpm: 190, url: "audio/190bpm_gr.mp3", name: "Gravedad Roja" },
    { bpm: 190, url: "audio/190bpm_pr.mp3", name: "Protocolo de Purga" },
    { bpm: 190, url: "audio/190bpm_pr2.mp3", name: "Protocolo de Purga II" },
    { bpm: 120, url: "audio/120bpm_1.mp3", name: "Cúmulo Estelar" },
    { bpm: 150, url: "audio/150bpm_1.mp3", name: "Corona Solar" },
    { bpm: 195, url: "audio/195bpm_1.mp3", name: "Vector de Colisión" },
  ],

  /** Every boss room, on every floor. The tempo jump is the announcement. */
  bossTrack: { bpm: 200, url: "audio/200bpm_boss.mp3", name: "Umbral del Devorador" },

  /** Regular combat rooms draw one of these at random, each time — the run's opening room included. */
  combatTracks: [
    { bpm: 100, url: "audio/100bpm_1.mp3", name: "Patrulla Fronteriza" },
    { bpm: 170, url: "audio/170bpm_2.mp3", name: "Enjambre en Formación" },
    { bpm: 170, url: "audio/170bpm_1.mp3", name: "Radiación de Fondo" },
    { bpm: 170, url: "audio/170bpm_3.mp3", name: "Nebulosa en Llamas" },
    { bpm: 100, url: "audio/100bpm_ic.mp3", name: "Contacto Hostil" },
    { bpm: 190, url: "audio/190bpm_gr.mp3", name: "Gravedad Roja" },
    { bpm: 190, url: "audio/190bpm_pr.mp3", name: "Protocolo de Purga" },
    { bpm: 190, url: "audio/190bpm_pr2.mp3", name: "Protocolo de Purga II" },
    { bpm: 90, url: "audio/90bpm_1.mp3", name: "Marea Cósmica" },
    { bpm: 110, url: "audio/110bpm_1.mp3", name: "Deriva Orbital" },
    { bpm: 120, url: "audio/120bpm_1.mp3", name: "Cúmulo Estelar" },
    { bpm: 130, url: "audio/130bpm_1.mp3", name: "Horizonte de Sucesos" },
    { bpm: 140, url: "audio/140bpm_1.mp3", name: "Viento Solar" },
    { bpm: 150, url: "audio/150bpm_1.mp3", name: "Corona Solar" },
    { bpm: 160, url: "audio/160bpm_1.mp3", name: "Fuga Hacia el Vacío" },
    { bpm: 180, url: "audio/180bpm_1.mp3", name: "Alarma de Colisión" },
    { bpm: 195, url: "audio/195bpm_1.mp3", name: "Vector de Colisión" },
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
  player: "#faff33",
  playerGlow: "rgba(250, 255, 51, 0.4)",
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
};
