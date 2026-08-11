/**
 * Synthesised audio. No files ship with the game: every sound is oscillators and envelopes,
 * built on demand.
 *
 * The context cannot exist until the player touches the screen — browsers and the Android
 * WebView both refuse to start audio before a gesture — so everything here is written to be
 * safely callable before that happens and simply do nothing.
 */

import { MUSIC } from "../data/balance.js";

/** @type {AudioContext|null} */
let ctx = null;
/** @type {GainNode|null} */
let master = null;
/** @type {GainNode|null} */
let sfxBus = null;
/** @type {GainNode|null} */
let musicBus = null;

let enabled = { sound: true, music: true };

/** Starts the audio context. Safe to call repeatedly; only the first call does work. */
export function initAudio() {
  if (ctx) {
    // Suspended contexts are common after backgrounding on Android.
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    return;
  }
  try {
    const Ctor = window.AudioContext ?? /** @type {any} */ (window).webkitAudioContext;
    if (!Ctor) return;
    ctx = new Ctor();
    master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);

    sfxBus = ctx.createGain();
    sfxBus.gain.value = 0.9;
    sfxBus.connect(master);

    musicBus = ctx.createGain();
    musicBus.gain.value = 0.35;
    musicBus.connect(master);
  } catch {
    // No audio on this device. The game is fully playable without it.
    ctx = null;
  }
}

/** @param {{sound?:boolean, music?:boolean}} settings */
export function setAudioSettings(settings) {
  enabled = { ...enabled, ...settings };
  if (musicBus) musicBus.gain.value = enabled.music ? 0.35 : 0;
  if (sfxBus) sfxBus.gain.value = enabled.sound ? 0.9 : 0;

  // The soundtracks are media elements, outside the mixer, so they are muted separately.
  for (const entry of tracks.values()) {
    if (entry.el) entry.el.volume = enabled.music ? MUSIC.volume : 0;
  }
  if (!enabled.music) pauseTrack();
  else playTrack();
}

/** Suspends and resumes with the app lifecycle. */
export function suspendAudio() {
  ctx?.suspend().catch(() => {});
  pauseTrack();
}
export function resumeAudio() {
  ctx?.resume().catch(() => {});
  playTrack();
}

/**
 * One shaped tone. Everything in the game is built from this.
 * @param {{type?:string, freq?:number, freqTo?:number, duration?:number, attack?:number,
 *   gain?:number, detune?:number, bus?:GainNode|null}} spec
 */
function tone({
  type = "sine",
  freq = 440,
  freqTo = 0,
  duration = 0.12,
  attack = 0.005,
  gain = 0.3,
  detune = 0,
  bus = sfxBus,
}) {
  if (!ctx || !bus) return;
  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();

    osc.type = /** @type {OscillatorType} */ (type);
    osc.frequency.setValueAtTime(freq, now);
    if (freqTo > 0) osc.frequency.exponentialRampToValueAtTime(freqTo, now + duration);
    osc.detune.value = detune;

    // A short attack and an exponential tail: percussive without clicking.
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(gain, now + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(env);
    env.connect(bus);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  } catch {
    // A failed sound must never interrupt a frame.
  }
}

/**
 * Filtered noise burst, for impacts and explosions.
 * @param {{duration?:number, gain?:number, cutoff?:number, sweepTo?:number}} spec
 */
function noise({ duration = 0.2, gain = 0.3, cutoff = 1200, sweepTo = 0 }) {
  if (!ctx || !sfxBus) return;
  try {
    const now = ctx.currentTime;
    const frames = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < frames; i++) data[i] = Math.random() * 2 - 1;

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(cutoff, now);
    if (sweepTo > 0) filter.frequency.exponentialRampToValueAtTime(sweepTo, now + duration);

    const env = ctx.createGain();
    env.gain.setValueAtTime(gain, now);
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    source.connect(filter);
    filter.connect(env);
    env.connect(sfxBus);
    source.start(now);
  } catch {
    // Ignored on purpose.
  }
}

/**
 * The game's sound vocabulary. Each entry is deliberately short: this is a game where a lot
 * happens per second, and long sounds would turn into mush.
 */
export const sfx = {
  shoot: () => tone({ type: "square", freq: 620, freqTo: 300, duration: 0.06, gain: 0.06 }),
  hit: () => tone({ type: "triangle", freq: 340, freqTo: 180, duration: 0.05, gain: 0.09 }),
  crit: () => tone({ type: "square", freq: 880, freqTo: 420, duration: 0.09, gain: 0.12 }),
  kill: () => noise({ duration: 0.14, gain: 0.12, cutoff: 2400, sweepTo: 300 }),
  hurt: () => tone({ type: "sawtooth", freq: 200, freqTo: 70, duration: 0.22, gain: 0.22 }),
  dodge: () => tone({ type: "sine", freq: 900, freqTo: 1500, duration: 0.1, gain: 0.1 }),
  explosion: () => noise({ duration: 0.4, gain: 0.3, cutoff: 900, sweepTo: 120 }),
  pickup: () => tone({ type: "sine", freq: 880, freqTo: 1320, duration: 0.08, gain: 0.12 }),
  heal: () => tone({ type: "sine", freq: 520, freqTo: 780, duration: 0.25, gain: 0.14 }),
  door: () => tone({ type: "sine", freq: 180, freqTo: 90, duration: 0.35, gain: 0.16 }),
  upgrade: () => {
    // An ascending triad: the reward moment of the whole game.
    tone({ type: "triangle", freq: 523, duration: 0.16, gain: 0.16 });
    setTimeout(() => tone({ type: "triangle", freq: 659, duration: 0.16, gain: 0.16 }), 90);
    setTimeout(() => tone({ type: "triangle", freq: 784, duration: 0.3, gain: 0.18 }), 180);
  },
  bossPhase: () => {
    tone({ type: "sawtooth", freq: 110, freqTo: 55, duration: 0.7, gain: 0.24 });
    noise({ duration: 0.6, gain: 0.18, cutoff: 600, sweepTo: 80 });
  },
  victory: () => {
    [523, 659, 784, 1047].forEach((freq, i) => {
      setTimeout(() => tone({ type: "triangle", freq, duration: 0.4, gain: 0.2 }), i * 130);
    });
  },
  defeat: () => {
    [392, 330, 262, 196].forEach((freq, i) => {
      setTimeout(() => tone({ type: "sawtooth", freq, duration: 0.5, gain: 0.18 }), i * 160);
    });
  },
};

/* ------------------------------------------------------------------ *
 * The soundtrack
 * ------------------------------------------------------------------ */

/**
 * One entry per soundtrack file.
 *
 * Tracks are streamed through media elements rather than decoded into AudioBuffers. A single
 * eight megabyte MP3 decodes to tens of megabytes of raw PCM, and there are five of them —
 * holding all that in memory on a phone would be indefensible for something played start to
 * finish anyway.
 * @type {Map<string, {el: HTMLAudioElement, failed: boolean, ready: boolean}>}
 */
const tracks = new Map();
let currentUrl = "";

/** Creates, or returns, the element for a track. Returns null if it is known to be broken. */
function getTrack(url) {
  const existing = tracks.get(url);
  if (existing) return existing.failed ? null : existing;

  try {
    const el = new Audio();
    el.src = url;
    el.loop = true;
    el.preload = "auto";
    el.volume = MUSIC.volume;

    const entry = { el, failed: false, ready: false };
    el.addEventListener("canplaythrough", () => {
      entry.ready = true;
    });
    el.addEventListener("error", () => {
      // A missing file must not silence the game. It is marked failed, and the caller falls
      // back to the next best track.
      entry.failed = true;
      entry.ready = false;
    });

    tracks.set(url, entry);
    return entry;
  } catch {
    tracks.set(url, { el: /** @type {any} */ (null), failed: true, ready: false });
    return null;
  }
}

/** Starts preloading a track without playing it. */
export function preloadTrack(url) {
  getTrack(url);
}

/**
 * Switches to a track, pausing whatever was playing.
 * @param {string} url
 * @returns {boolean} whether this track is usable
 */
export function playTrackUrl(url) {
  const entry = getTrack(url);
  if (!entry || entry.failed) return false;

  if (currentUrl === url) {
    // Already the current track: just make sure it is running, since a gesture or a resume
    // may have been needed.
    if (enabled.music && entry.el.paused) entry.el.play().catch(() => {});
    return true;
  }

  const previous = currentUrl ? tracks.get(currentUrl) : null;
  try {
    previous?.el?.pause();
  } catch {
    // Ignored.
  }

  currentUrl = url;
  if (enabled.music) entry.el.play().catch(() => {});
  return true;
}

/** Resumes whatever track is current. */
export function playTrack() {
  if (currentUrl) playTrackUrl(currentUrl);
}

export function pauseTrack() {
  try {
    if (currentUrl) tracks.get(currentUrl)?.el?.pause();
  } catch {
    // Ignored.
  }
}

/**
 * Current playback position in seconds, or undefined when the track is not actually
 * playing. The rhythm clock uses this to stay in phase, and falls back to counting on its
 * own when it is absent.
 */
export function trackPosition() {
  const entry = currentUrl ? tracks.get(currentUrl) : null;
  if (!entry || entry.failed || entry.el.paused) return undefined;
  const position = entry.el.currentTime;
  return Number.isFinite(position) && position > 0 ? position : undefined;
}

/** Whether a real soundtrack is carrying the music, as opposed to the procedural fallback. */
export function hasTrack() {
  const entry = currentUrl ? tracks.get(currentUrl) : null;
  return Boolean(entry) && !entry?.failed;
}

/* ------------------------------------------------------------------ *
 * Procedural music, used when no soundtrack file is available
 * ------------------------------------------------------------------ */

/** Scales per floor, so each one has its own colour without any authored audio. */
const SCALES = [
  [0, 2, 3, 5, 7, 8, 10], // natural minor — Origin
  [0, 2, 3, 5, 7, 9, 10], // dorian — Mutation
  [0, 1, 3, 5, 7, 8, 10], // phrygian — Abyss
  [0, 2, 4, 6, 7, 9, 11], // lydian, uneasy — Collapse
  [0, 1, 4, 5, 7, 8, 11], // double harmonic — Core
];

let musicTimer = 0;
let musicStep = 0;

/**
 * Advances the music. Called once per frame with the current floor and whether a boss is
 * present; there is no loop to repeat, so it never becomes obvious.
 * @param {number} dt
 * @param {number} floorIndex
 * @param {boolean} bossFight
 * @param {() => number} random
 */
export function updateMusic(dt, floorIndex, bossFight, random) {
  // The soundtrack wins when it exists. Layering the procedural arpeggio on top of an
  // authored track would just be noise.
  if (hasTrack()) return;
  if (!ctx || !musicBus || !enabled.music) return;

  musicTimer -= dt;
  if (musicTimer > 0) return;

  // Boss rooms run at double time, which is most of what makes them feel urgent.
  const beat = bossFight ? 0.28 : 0.42;
  musicTimer = beat;
  musicStep++;

  const scale = SCALES[Math.min(floorIndex, SCALES.length) - 1];
  const root = 55 * Math.pow(2, (floorIndex - 1) / 12);

  // Bass on the downbeat.
  if (musicStep % 4 === 0) {
    tone({ type: "triangle", freq: root, duration: beat * 3, gain: 0.16, bus: musicBus });
  }

  // An arpeggio that wanders rather than repeating, so no loop point is audible.
  const degree = scale[Math.floor(random() * scale.length)];
  const octave = bossFight ? 3 : 2 + Math.floor(random() * 2);
  const freq = root * Math.pow(2, octave + degree / 12);
  tone({
    type: bossFight ? "sawtooth" : "sine",
    freq,
    duration: beat * 1.6,
    gain: bossFight ? 0.09 : 0.06,
    bus: musicBus,
  });
}

export function resetMusic() {
  musicStep = 0;
  musicTimer = 0;
}
