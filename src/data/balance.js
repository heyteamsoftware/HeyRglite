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
  marginTop: 74,
  marginBottom: 26,
  /** Seconds a door blinks in the incoming enemy's colour before it spawns. */
  telegraphTime: 0.6,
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
   * The menu and the run's opening room. Index 0 is the one actually used — it starts
   * playing on the title screen's first touch, before any run exists, so the opening room
   * has to agree with that same choice rather than roll its own (see pickRoomTrack()).
   * Index 1 is kept in reserve for a future use that wants a second calm track.
   */
  openingTracks: [
    { bpm: 60, url: "audio/60bpm_1.mp3" },
    { bpm: 60, url: "audio/60bpm_2.mp3" },
  ],

  /** Treasure, shop, altar and rest rooms: no fight, a decision to make. */
  pedestalTrack: { bpm: 10, url: "audio/10bpm_1.mp3" },

  /** Elite rooms. */
  eliteTrack: { bpm: 70, url: "audio/70bpm_1.mp3" },

  /** Every boss room, on every floor. The tempo jump is the announcement. */
  bossTrack: { bpm: 200, url: "audio/200bpm_boss.mp3" },

  /** Regular combat rooms draw one of these at random, each time. */
  combatTracks: [
    { bpm: 100, url: "audio/100bpm_1.mp3" },
    { bpm: 170, url: "audio/170bpm_2.mp3" },
    { bpm: 170, url: "audio/170bpm_1.mp3" },
    { bpm: 170, url: "audio/170bpm_3.mp3" },
  ],
};

export const COLORS = {
  background: "#05060a",
  floor: "#0a0f18",
  wall: "#1d2839",
  ally: "#4de2ff",
  allyGlow: "rgba(77, 226, 255, 0.35)",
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
