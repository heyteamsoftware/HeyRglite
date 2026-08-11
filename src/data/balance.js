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
  /** Used before a track is playing, and by the headless simulator. */
  defaultBpm: 60,
  beatsPerBar: 4,
  /** Playback volume, separate from the synthesised sound effects. */
  volume: 0.55,

  /**
   * One track per floor, getting faster as the run gets deeper. The tempo is declared here
   * rather than measured, and it must match the file: everything in the game is timed
   * against it.
   *
   * Files live in public/audio/, which Vite copies verbatim into the Android assets.
   */
  floorTracks: [
    { bpm: 60, url: "audio/60bpm_1.mp3" },
    { bpm: 70, url: "audio/70bpm_1.mp3" },
    { bpm: 100, url: "audio/100bpm_1.mp3" },
    { bpm: 170, url: "audio/170bpm_1.mp3" },
    // Floor 5 reuses the fastest floor track until it gets one of its own.
    { bpm: 170, url: "audio/170bpm_1.mp3" },
  ],

  /** Every boss room, on every floor. The tempo jump is the announcement. */
  bossTrack: { bpm: 200, url: "audio/200bpm_boss.mp3" },
};

/**
 * The track a room should be playing.
 *
 * Deliberately a pure function over data, with no audio involved, because the tempo is part
 * of the *simulation*: enemy movement and firing are timed against it. The headless QA
 * simulator calls this too, so it exercises floor five at 170 BPM and a boss at 200 rather
 * than testing every floor at the opening tempo.
 * @param {number} floorIndex 1-based
 * @param {boolean} isBoss
 */
export function trackForRoom(floorIndex, isBoss) {
  if (isBoss) return MUSIC.bossTrack;
  const index = Math.min(Math.max(floorIndex, 1), MUSIC.floorTracks.length) - 1;
  return MUSIC.floorTracks[index];
}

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
