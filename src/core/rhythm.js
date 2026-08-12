/**
 * The musical clock.
 *
 * `beat` / `beatIndex` / `beatInBar` are **counted, not detected**: the track's tempo is a
 * known constant, so at 60 BPM a beat is exactly one second. This half of the clock advances
 * on the game's fixed timestep and never depends on audio, which is what keeps wave
 * scheduling, enemy cooldowns and every other simulation-critical timing deterministic and
 * reproducible from a seed — the headless QA simulator drives it with no audio at all and
 * gets byte-identical behaviour to a real device.
 *
 * `pulse` / `justBeat` / `justBar` are different: they are the *felt* beat, and they upgrade
 * to real detected kicks (see core/beatDetector.js) whenever the presentation layer is
 * feeding them in via `reportKick()`. main.js is the only caller of `reportKick()` — the
 * simulator and every piece of game logic never call it, so this upgrade is invisible to
 * anything that needs to stay deterministic. Read `rhythm.pulse` for "how in-the-pocket is
 * this instant", not `rhythm.beat`, if what you're driving is a visual or a movement flourish
 * rather than a scheduled event.
 *
 * When the track is actually playing, the counted half is additionally *phase-corrected*
 * toward the audio position rather than snapped to it, so it stays locked to the music
 * without ever jumping.
 */

import { MUSIC } from "../data/balance.js";
import { clamp } from "./math.js";

export const rhythm = {
  /** Beats elapsed, fractional. */
  beat: 0,
  /** Whole beats elapsed. */
  beatIndex: 0,
  /** Position inside the current bar, 0 .. beatsPerBar-1. */
  beatInBar: 0,
  /** True for the single step on which a new beat started. */
  justBeat: false,
  /** True on the first beat of a bar. */
  justBar: false,
  /** Seconds since the last beat. */
  sinceBeat: 0,
  /** 1 on the beat, decaying to 0 before the next. Drives visual pulses. */
  pulse: 0,
  /** Whether the clock is locked to real audio, as opposed to free-running on dt. */
  locked: false,
};

/** Current tempo. Changes with the floor, so it is state rather than a constant. */
let bpm = MUSIC.defaultBpm;

/** Whether the presentation layer is currently feeding real detected kicks in. */
let kickAvailable = false;
/** Seconds since the last real kick was reported. Grows every step; a kick resets it to 0. */
let sinceKick = Infinity;

/**
 * Feeds a real, audio-analysed kick into the clock, once per step.
 *
 * This is the only way `pulse` / `justBeat` / `justBar` ever learn about real audio, and it
 * is only ever called from main.js. `beat` / `beatIndex` / `beatInBar` — everything wave
 * scheduling and enemy cooldowns depend on — are never touched here, so feeding real kicks in
 * cannot desync the simulation; it only sharpens what the counted clock was already showing.
 * @param {boolean} available whether a real analyser is currently reading a playing track
 * @param {boolean} kick whether a kick was detected on this exact poll
 */
export function reportKick(available, kick) {
  kickAvailable = available;
  if (kick) sinceKick = 0;
}

/**
 * Sets the tempo, keeping the current beat position.
 *
 * The beat count is preserved rather than reset, so a tempo change does not restart the
 * musical phrase mid-fight; only the length of a beat changes from here on.
 * @param {number} nextBpm
 */
export function setBpm(nextBpm) {
  if (!Number.isFinite(nextBpm) || nextBpm <= 0) return;
  bpm = nextBpm;
}

export function currentBpm() {
  return bpm;
}

/** Seconds per beat at the current tempo. */
export function secondsPerBeat() {
  return 60 / bpm;
}

/** Musical subdivisions the game is allowed to snap to, in beats. */
const SUBDIVISIONS = [0.25, 0.5, 1, 2, 4];

/**
 * The musical subdivision closest to a wanted duration, in beats.
 *
 * This is what keeps the game feeling the same across a 60 BPM floor and a 200 BPM boss.
 * Expressing a rhythm in whole beats would make it three times faster on the boss track;
 * expressing it in seconds would take it off the grid entirely. Asking for "about half a
 * second, snapped to the grid" gives a constant *feel* that is always in time.
 * @param {number} seconds
 * @returns {number} beats
 */
export function beatsForDuration(seconds) {
  const spb = secondsPerBeat();
  let best = SUBDIVISIONS[0];
  let bestError = Infinity;
  for (const option of SUBDIVISIONS) {
    const error = Math.abs(option * spb - seconds);
    if (error < bestError) {
      bestError = error;
      best = option;
    }
  }
  return best;
}

/**
 * How many whole subdivisions of the given size have elapsed. Enemies read this to act on
 * the grid without each of them keeping its own timer.
 * @param {number} beatsPerStep
 */
export function stepIndex(beatsPerStep) {
  return Math.floor(rhythm.beat / beatsPerStep);
}

/**
 * Advances the clock by one fixed step.
 * @param {number} dt
 * @param {number} [audioPosition] playback position of the track in seconds, when playing
 */
export function updateRhythm(dt, audioPosition) {
  const spb = secondsPerBeat();
  const previous = Math.floor(rhythm.beat);

  rhythm.beat += dt / spb;

  // Phase correction. The audio element's reported position is only accurate to a few
  // milliseconds and updates in jumps, so it is used as a slow pull rather than a hard set:
  // a hard set would make enemies visibly stutter every time the browser rounded differently.
  if (typeof audioPosition === "number" && Number.isFinite(audioPosition) && audioPosition > 0) {
    const target = audioPosition / spb;
    const drift = target - rhythm.beat;

    if (Math.abs(drift) > 4) {
      // A big jump means the track looped or was seeked. Re-anchor immediately; smoothing
      // a four-beat gap would leave the game out of time for several seconds.
      rhythm.beat = target;
    } else {
      // Pull at most a fraction of the drift per second, which converges in under a second
      // and is far below the threshold where a human would notice a tempo change.
      rhythm.beat += drift * Math.min(1, dt * 2.5);
    }
    rhythm.locked = true;
  } else {
    rhythm.locked = false;
  }

  const whole = Math.floor(rhythm.beat);
  rhythm.beatIndex = whole;
  rhythm.beatInBar = ((whole % MUSIC.beatsPerBar) + MUSIC.beatsPerBar) % MUSIC.beatsPerBar;

  const fraction = rhythm.beat - whole;
  rhythm.sinceBeat = fraction * spb;

  // The counted, mathematical version of "just beat" and "pulse" — always computed, always
  // available, and what the simulator and every fallback path use.
  const countedJustBeat = whole !== previous;
  // A sharp attack and a quick decay reads as a pulse rather than a slow throb.
  const countedPulse = Math.pow(1 - fraction, 2.6);

  sinceKick += dt;
  if (kickAvailable) {
    // A real kick's decay is shaped the same way, but driven by actual elapsed time since a
    // detected transient instead of a mathematical beat fraction — this is what makes it
    // track a live performance's timing instead of an assumed constant tempo.
    const kickFraction = clamp(sinceKick / spb, 0, 1);
    rhythm.pulse = Math.pow(1 - kickFraction, 2.6);
    // "Just now" means the kick landed within the last step, not the last beat-fraction.
    rhythm.justBeat = sinceKick < dt * 1.5;
  } else {
    rhythm.pulse = countedPulse;
    rhythm.justBeat = countedJustBeat;
  }
  // Bar alignment always follows the counted clock: a real kick has no notion of "which bar".
  rhythm.justBar = rhythm.justBeat && rhythm.beatInBar === 0;
}

/** Resets the clock. Called when a run starts, so the first wave lands on a downbeat. */
export function resetRhythm() {
  rhythm.beat = 0;
  rhythm.beatIndex = 0;
  rhythm.beatInBar = 0;
  rhythm.justBeat = false;
  rhythm.justBar = false;
  rhythm.sinceBeat = 0;
  rhythm.pulse = 0;
  sinceKick = Infinity;
}

/**
 * Seconds from now until the n-th upcoming beat.
 *
 * This is what lets an event be scheduled *onto* the music: a door telegraph asks for the
 * time until two beats from now, blinks for exactly that long, and the enemy steps out
 * precisely on the beat.
 * @param {number} [beatsAhead]
 */
export function timeToBeat(beatsAhead = 1) {
  const spb = secondsPerBeat();
  const fraction = rhythm.beat - Math.floor(rhythm.beat);
  return (beatsAhead - fraction) * spb;
}

/**
 * Rounds a duration to a whole number of beats, never returning less than one.
 * Used to quantise enemy cooldowns so their attacks land on the music.
 * @param {number} seconds
 */
export function quantiseToBeats(seconds) {
  const spb = secondsPerBeat();
  return Math.max(1, Math.round(seconds / spb)) * spb;
}
