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
 * `bpm` must match the track. It is not measured at runtime: the tempo is a known constant,
 * so it is declared here and counted, which is both cheaper and exact.
 */
export const MUSIC = {
  bpm: 60,
  beatsPerBar: 4,
  /** Served from public/, so it is copied to the Android assets untouched. */
  trackUrl: "audio/60bpm_1.mp3",
  /** Playback volume, separate from the synthesised sound effects. */
  volume: 0.55,
};

export const COLORS = {
  background: "#05060a",
  floor: "#0a0f18",
  wall: "#1d2839",
  ally: "#4de2ff",
  allyGlow: "rgba(77, 226, 255, 0.35)",
  hostile: "#ff6b3d",
  hostileGlow: "rgba(255, 107, 61, 0.35)",
  /** Enemy bullets always use this exact colour, no matter the floor. Legibility first. */
  enemyBullet: "#ffcf4d",
  text: "#e8eef5",
  muted: "#8b97a8",
};
