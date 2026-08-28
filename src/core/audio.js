/**
 * Synthesised audio. No files ship with the game: every sound is oscillators and envelopes,
 * built on demand.
 *
 * The context cannot exist until the player touches the screen — browsers and the Android
 * WebView both refuse to start audio before a gesture — so everything here is written to be
 * safely callable before that happens and simply do nothing.
 */

import { MUSIC } from "../data/balance.js";
import { clamp } from "./math.js";
import { getLanguage } from "../data/texts.js";

/** @type {AudioContext|null} */
let ctx = null;
/** @type {GainNode|null} */
let master = null;
/** @type {GainNode|null} */
let sfxBus = null;
/** @type {GainNode|null} */
let musicBus = null;
/** Where soundtrack playback is routed once a track has been tapped for kick detection. */
/** @type {GainNode|null} */
let trackBus = null;
/** Convolution reverb, fed by a synthetic impulse response — no audio files, same as everything else here. */
/** @type {ConvolverNode|null} */
let reverb = null;
/** @type {GainNode|null} */
let reverbSend = null;

/** User volume levels, 0..1 each, independent of one another — see setAudioSettings(). 0 is
 *  the same as the old on/off toggles' "off"; anything in between is new. */
let levels = { musicVolume: 1, voiceVolume: 1, sfxVolume: 1 };

/** The real MP3 soundtrack's own target volume at the current music level — every place that
 *  used to assign the bare `MUSIC.volume` constant to a track element now reads this instead,
 *  so the slider actually reaches the music however it happens to be playing. */
function trackTargetVolume() {
  return MUSIC.volume * levels.musicVolume;
}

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

    trackBus = ctx.createGain();
    trackBus.gain.value = 1;
    trackBus.connect(master);

    // A reverb tail, generated rather than loaded: the impulse response is exponentially
    // decaying stereo noise, the standard way to build an algorithmic reverb with nothing
    // but the Web Audio API. Used sparingly — only the room-clearing kill sends to it — so it
    // reads as a deliberate flourish rather than a wash over every sound.
    reverb = ctx.createConvolver();
    reverb.buffer = createImpulseResponse(ctx, 1.6, 2.6);
    reverbSend = ctx.createGain();
    reverbSend.gain.value = 0.6;
    reverb.connect(reverbSend);
    reverbSend.connect(master);

    // Any track element created before the context existed (preloadTrack() runs at boot,
    // well before the player's first gesture) still needs its analyser wired up now.
    for (const entry of tracks.values()) attachAnalyser(entry);
  } catch {
    // No audio on this device. The game is fully playable without it.
    ctx = null;
  }
}

/** The reverb send's own resting level, before any per-room scaling below. */
const BASE_REVERB_SEND = 0.6;

/**
 * How roomy every sound that sends to reverb feels, by what kind of space the player is
 * actually standing in. The keys are not raw room types: a combat room floating in an asteroid
 * belt and a combat room in a corridor are the same `type` and should sound nothing alike, so
 * the caller resolves the room's own variant flags into one of these first (see reverbKeyFor()
 * in main.js).
 *
 * The scale runs from enclosed to open, and it is a real spread rather than a nudge — a value
 * this far apart is what makes two rooms sound like different places instead of like the same
 * place with the knob moved:
 *
 *  - The decision rooms are *interiors*. A shop, a vault, a shrine: walls close enough to touch,
 *    so their reverb is short and tight. This is the opposite of what these used to do (they
 *    had the longest tail in the game), and the old version was the wrong read — a long tail
 *    made a shop sound like a cathedral rather than like somewhere you had stepped inside.
 *  - A fight stays dry and close. The room sounding huge during combat costs clarity for
 *    atmosphere, which is never the trade to make while something is shooting at you.
 *  - A boss arena and the endless Modo Oleadas arena open up for their scale.
 *  - An asteroid field is open vacuum with nothing to bounce off but rock, and gets by far the
 *    longest tail in the game — it is the one room that should sound like nowhere at all.
 * @type {Record<string, number>}
 */
const ROOM_REVERB_SCALE = {
  // Interiors: walls you could reach out and touch.
  shop: 0.35,
  treasure: 0.4,
  altar: 0.5,
  // Fights: close and dry, so the mix stays legible.
  combat: 0.6,
  elite: 0.65,
  minefield: 0.6,
  rescue: 0.75,
  survival: 0.8,
  // Open arenas.
  boss: 1,
  waves: 1.2,
  // Open vacuum.
  asteroidField: 1.9,
};

/** @param {string} [roomType] */
export function setRoomReverb(roomType) {
  if (!reverbSend) return;
  reverbSend.gain.value = BASE_REVERB_SEND * (ROOM_REVERB_SCALE[roomType ?? ""] ?? 1);
}

/**
 * Where in the stereo field the next sounds are placed, -1 hard left to 1 hard right.
 *
 * Sticky rather than passed per call: essentially every gameplay sound originates from
 * feedback.js, which already knows where in the arena the event happened, so it sets this once
 * per event and every tone the event goes on to make inherits it. Sounds that belong to the
 * player or to the interface rather than to a place — a pickup, a menu blip, a room-clear gong —
 * reset it to 0 first, so nothing ever inherits a stale position from the last explosion.
 */
let sfxPan = 0;

/**
 * @param {number} pan -1..1. Clamped, so a caller can hand it a raw ratio without checking.
 */
export function setSfxPan(pan) {
  sfxPan = clamp(pan, -1, 1);
}

/**
 * Builds the node a sound should connect to instead of the bus, when it needs placing in the
 * stereo field — a panner wired to the bus. Returns the bus itself when the sound is centred
 * (by far the common case), so a centred sound costs exactly what it always did and no extra
 * node is created for it.
 * @param {GainNode|null} bus
 * @returns {AudioNode|null}
 */
function panned(bus) {
  if (!ctx || !bus) return bus;
  // Below this the offset is inaudible and the node would be pure overhead.
  if (Math.abs(sfxPan) < 0.02) return bus;
  try {
    const panner = ctx.createStereoPanner();
    // Never hard-panned, however far off-centre the source is: a sound that vanishes completely
    // from one ear reads as a bug on headphones, and the arena is only a few hundred units wide.
    panner.pan.value = sfxPan * 0.75;
    panner.connect(bus);
    return panner;
  } catch {
    // StereoPannerNode is missing on a few old WebViews. Centred audio is the right fallback.
    return bus;
  }
}

/** @param {{musicVolume?:number, voiceVolume?:number, sfxVolume?:number}} settings each 0..1 */
export function setAudioSettings(settings) {
  levels = { ...levels, ...settings };
  if (musicBus) musicBus.gain.value = 0.35 * levels.musicVolume;
  if (sfxBus) sfxBus.gain.value = 0.9 * levels.sfxVolume;

  // The soundtracks are media elements, outside the mixer, so they are set separately.
  for (const entry of tracks.values()) {
    if (entry.el) entry.el.volume = trackTargetVolume();
  }
  if (levels.musicVolume <= 0) pauseTrack();
  else playTrack();
}

/**
 * Suspends and resumes with the app lifecycle — screen off, app backgrounded, or a real run
 * being paused. The jukebox is unaffected by either of these: it runs through the native
 * `MusicPlayerPlugin`'s own foreground service (see core/musicplayer.js), entirely independent
 * of this WebView audio system and its lifecycle.
 */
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
 *   gain?:number, detune?:number, bus?:GainNode|null, reverbAmount?:number}} spec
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
  reverbAmount = 0,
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
    // The dry path is the one that gets placed in the stereo field; the reverb send below stays
    // centred on purpose, since a room's own tail comes from everywhere, not from the source.
    env.connect(panned(bus) ?? bus);

    if (reverbAmount > 0 && reverb) {
      const wet = ctx.createGain();
      wet.gain.value = reverbAmount;
      env.connect(wet);
      wet.connect(reverb);
    }

    osc.start(now);
    osc.stop(now + duration + 0.02);
  } catch {
    // A failed sound must never interrupt a frame.
  }
}

/**
 * Generates a synthetic impulse response for the convolution reverb: exponentially decaying
 * stereo noise, the textbook way to build an algorithmic reverb without a recorded sample.
 * @param {AudioContext} context @param {number} duration seconds @param {number} decay
 */
function createImpulseResponse(context, duration, decay) {
  const length = Math.floor(context.sampleRate * duration);
  const buffer = context.createBuffer(2, length, context.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
    }
  }
  return buffer;
}

/**
 * Filtered noise burst, for impacts and explosions.
 * @param {{duration?:number, gain?:number, cutoff?:number, sweepTo?:number, reverbAmount?:number}} spec
 */
function noise({ duration = 0.2, gain = 0.3, cutoff = 1200, sweepTo = 0, reverbAmount = 0 }) {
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
    env.connect(panned(sfxBus) ?? sfxBus);

    // An optional send to the reverb tail, in parallel with the dry signal above — the
    // explosion is heard twice: once close and sharp, once as a decaying wash a beat behind.
    if (reverbAmount > 0 && reverb) {
      const wet = ctx.createGain();
      wet.gain.value = reverbAmount;
      env.connect(wet);
      wet.connect(reverb);
    }

    source.start(now);
  } catch {
    // Ignored on purpose.
  }
}

/**
 * Per-archetype death timbres, read by sfx.killFor(id). Every entry is a noise() spec: higher
 * cutoff/shorter duration reads as small and quick, lower cutoff/longer duration reads as
 * heavy — matched loosely to each enemy's own size and speed rather than picked at random.
 * @type {Record<string, {duration:number, gain:number, cutoff:number, sweepTo:number}>}
 */
const KILL_VARIANTS = {
  default: { duration: 0.1, gain: 0.06, cutoff: 2400, sweepTo: 300 },
  chaser: { duration: 0.11, gain: 0.07, cutoff: 1900, sweepTo: 260 },
  darter: { duration: 0.07, gain: 0.055, cutoff: 3200, sweepTo: 500 },
  shooter: { duration: 0.12, gain: 0.065, cutoff: 2100, sweepTo: 220 },
  charger: { duration: 0.16, gain: 0.09, cutoff: 1400, sweepTo: 160 },
  bomber: { duration: 0.14, gain: 0.08, cutoff: 1700, sweepTo: 140 },
  tank: { duration: 0.26, gain: 0.11, cutoff: 800, sweepTo: 90 },
  splitter: { duration: 0.13, gain: 0.075, cutoff: 1600, sweepTo: 200 },
  splitterling: { duration: 0.06, gain: 0.045, cutoff: 3600, sweepTo: 600 },
  turret: { duration: 0.2, gain: 0.1, cutoff: 1000, sweepTo: 110 },
  healer: { duration: 0.1, gain: 0.06, cutoff: 2600, sweepTo: 700 },
  swarmling: { duration: 0.05, gain: 0.04, cutoff: 4200, sweepTo: 800 },
  orbiter: { duration: 0.1, gain: 0.06, cutoff: 2800, sweepTo: 350 },
  shielder: { duration: 0.15, gain: 0.08, cutoff: 1300, sweepTo: 150 },
  flanker: { duration: 0.09, gain: 0.06, cutoff: 3000, sweepTo: 450 },
  invader: { duration: 0.045, gain: 0.035, cutoff: 4500, sweepTo: 900 },
  eater: { duration: 0.13, gain: 0.08, cutoff: 1500, sweepTo: 180 },
  sentry: { duration: 0.22, gain: 0.1, cutoff: 900, sweepTo: 100 },
  mothershipMini: { duration: 0.3, gain: 0.13, cutoff: 600, sweepTo: 70 },
  mothership: { duration: 0.4, gain: 0.16, cutoff: 450, sweepTo: 50 },
};

/**
 * Per-weapon shot timbres, read by sfx.shootFor(weapon). Grouped by the weapon's own
 * character — rapid cannons stay punchy and short, beams hum rather than snap, heavy ordnance
 * drops low, precision weapons ring bright and clean — the same loose, by-feel grouping
 * KILL_VARIANTS uses for deaths, applied to the sound the player hears constantly instead of
 * only when something dies.
 * @type {Record<string, {type:OscillatorType, freq:number, freqTo:number, duration:number, gain:number}>}
 */
const SHOOT_VARIANTS = {
  default: { type: "square", freq: 620, freqTo: 300, duration: 0.05, gain: 0.122 },
  shotgun: { type: "square", freq: 500, freqTo: 200, duration: 0.06, gain: 0.135 },
  minigun: { type: "square", freq: 700, freqTo: 400, duration: 0.03, gain: 0.081 },
  barrage: { type: "square", freq: 550, freqTo: 250, duration: 0.05, gain: 0.122 },
  ricochet: { type: "square", freq: 650, freqTo: 350, duration: 0.04, gain: 0.108 },
  arsenal: { type: "square", freq: 600, freqTo: 300, duration: 0.05, gain: 0.122 },
  sniper: { type: "triangle", freq: 1400, freqTo: 700, duration: 0.09, gain: 0.176 },
  focus: { type: "triangle", freq: 1600, freqTo: 900, duration: 0.07, gain: 0.162 },
  tracer: { type: "triangle", freq: 1200, freqTo: 1600, duration: 0.04, gain: 0.095 },
  laser: { type: "sine", freq: 900, freqTo: 850, duration: 0.05, gain: 0.081 },
  prism: { type: "sine", freq: 950, freqTo: 900, duration: 0.05, gain: 0.081 },
  railgun: { type: "sawtooth", freq: 1800, freqTo: 200, duration: 0.14, gain: 0.216 },
  swarm: { type: "triangle", freq: 800, freqTo: 1100, duration: 0.05, gain: 0.095 },
  chain: { type: "square", freq: 1000, freqTo: 1400, duration: 0.04, gain: 0.108 },
  detonator: { type: "sawtooth", freq: 400, freqTo: 150, duration: 0.08, gain: 0.149 },
  thorns: { type: "triangle", freq: 750, freqTo: 1000, duration: 0.05, gain: 0.108 },
  boomerang: { type: "sine", freq: 500, freqTo: 700, duration: 0.06, gain: 0.122 },
  drones: { type: "square", freq: 900, freqTo: 600, duration: 0.03, gain: 0.081 },
  admiral: { type: "square", freq: 900, freqTo: 600, duration: 0.03, gain: 0.081 },
  singularity: { type: "sine", freq: 150, freqTo: 80, duration: 0.12, gain: 0.189 },
  overlord: { type: "sine", freq: 160, freqTo: 70, duration: 0.12, gain: 0.189 },
  chronos: { type: "sine", freq: 200, freqTo: 120, duration: 0.1, gain: 0.162 },
  whip: { type: "sawtooth", freq: 1000, freqTo: 300, duration: 0.05, gain: 0.176 },
  mine: { type: "square", freq: 250, freqTo: 120, duration: 0.09, gain: 0.162 },
  minefield: { type: "square", freq: 250, freqTo: 120, duration: 0.09, gain: 0.162 },
  bulwark: { type: "square", freq: 300, freqTo: 150, duration: 0.08, gain: 0.149 },
  doomsday: { type: "sawtooth", freq: 280, freqTo: 100, duration: 0.1, gain: 0.176 },
  vampire: { type: "triangle", freq: 450, freqTo: 250, duration: 0.07, gain: 0.135 },
  fusion: { type: "sine", freq: 1600, freqTo: 400, duration: 0.16, gain: 0.22 },
  starlord: { type: "triangle", freq: 1300, freqTo: 1700, duration: 0.06, gain: 0.149 },
  // Was falling through to `default` — a heavy launcher deserves its own low, percussive
  // report rather than the base gun's generic snap.
  rocketeer: { type: "sawtooth", freq: 320, freqTo: 90, duration: 0.1, gain: 0.15 },
  magnet: { type: "sawtooth", freq: 260, freqTo: 480, duration: 0.09, gain: 0.135 },
  vortex: { type: "sine", freq: 130, freqTo: 60, duration: 0.14, gain: 0.2 },
  comet: { type: "triangle", freq: 700, freqTo: 1400, duration: 0.1, gain: 0.15 },
  flamethrower: { type: "sawtooth", freq: 180, freqTo: 220, duration: 0.06, gain: 0.1 },
  beacon: { type: "sine", freq: 500, freqTo: 900, duration: 0.12, gain: 0.14 },
};

/**
 * The game's sound vocabulary. Each entry is deliberately short: this is a game where a lot
 * happens per second, and long sounds would turn into mush.
 */
/**
 * The voice each family of weapon transform speaks in — see sfx.legendary() below, which plays
 * the same three-part shape through whichever of these the weapon belongs to.
 *
 * `root` sets the pitch the whole event is built around, `fall` is where the strike lands
 * relative to it (a fifth down reads heroic, a tritone down reads wrong on purpose), and the
 * noise burst's own length and colour are what separate a metallic clang from a roar.
 * @type {Record<string, {chargeType:string, strikeType:string, root:number, fall:number,
 *   grit:number, cutoff:number}>}
 */
const WEAPON_FAMILY_SOUND = {
  /** Guns, barrels, blades. A struck-metal clang. */
  steel: { chargeType: "sawtooth", strikeType: "square", root: 220, fall: 1.0, grit: 0.3, cutoff: 2600 },
  /** Lenses and sights. Thin, bright, precise — glass rather than metal. */
  glass: { chargeType: "triangle", strikeType: "triangle", root: 440, fall: 1.5, grit: 0.16, cutoff: 5200 },
  /** Reactors and cores. A pure tone winding up, almost no grit at all. */
  energy: { chargeType: "sine", strikeType: "sine", root: 330, fall: 2.0, grit: 0.14, cutoff: 3400 },
  /** Crystalline hulls. Rings high and long, like something struck that then refuses to stop. */
  crystal: { chargeType: "triangle", strikeType: "triangle", root: 523, fall: 2.0, grit: 0.2, cutoff: 6000 },
  /** Chains, tendrils, anything electric. A sawtooth crack. */
  arc: { chargeType: "sawtooth", strikeType: "sawtooth", root: 392, fall: 1.33, grit: 0.22, cutoff: 4200 },
  /** Singularities and time. Low, dark, and it falls to a tritone rather than a fifth. */
  shadow: { chargeType: "sine", strikeType: "sawtooth", root: 110, fall: 0.71, grit: 0.42, cutoff: 900 },
  /** Armour and casings. A dull, heavy stone thud with almost no ring to it. */
  stone: { chargeType: "square", strikeType: "square", root: 147, fall: 0.75, grit: 0.5, cutoff: 700 },
  /** Fire and blood. The longest, roughest burst of the set. */
  fire: { chargeType: "sawtooth", strikeType: "sawtooth", root: 175, fall: 0.8, grit: 0.62, cutoff: 1500 },
  /** Stars and coronas. Blazing and high, the brightest thing in the game. */
  corona: { chargeType: "triangle", strikeType: "sine", root: 659, fall: 1.5, grit: 0.26, cutoff: 7000 },
};

/**
 * Which of the voices above a weapon speaks in, keyed by the `mutation` its own ability already
 * declares (see data/abilities.js). Reusing that field rather than inventing a second grouping
 * means a weapon can never sound like one family while visibly being another: the two are the
 * same fact read twice.
 * @type {Record<string, string>}
 */
export const WEAPON_MUTATION_FAMILY = {
  cannons: "steel",
  spikes: "steel",
  double: "steel",
  eye: "glass",
  core: "energy",
  crystal: "crystal",
  tendrils: "arc",
  orbit: "crystal",
  shadow: "shadow",
  shell: "stone",
  wings: "fire",
  flame: "fire",
  corona: "corona",
};

export const sfx = {
  // Shoot, hit, kill and pickup are the four sounds that fire the most per minute by a wide
  // margin — often dozens of times in a few seconds during a busy wave. Kept quiet on
  // purpose: at the original gains they piled up into a wash of noise well before anything
  // else in the mix did. Shoot specifically needs to stay a *constant, audible texture*
  // through the run rather than fade into inaudibility — soft, not silent.
  // Raised from 0.05: at the old gain it read as barely-there under everything else once a
  // room got busy, and the player asked for it to actually be heard.
  shoot: () => tone({ type: "square", freq: 620, freqTo: 300, duration: 0.05, gain: 0.09 }),
  // Weapon-specific version of the above — same role, but reads as belonging to whatever the
  // build turned into instead of always sounding like the base gun.
  shootFor: (/** @type {string} */ weapon) => {
    tone(SHOOT_VARIANTS[weapon] ?? SHOOT_VARIANTS.default);
  },
  hit: () => tone({ type: "triangle", freq: 340, freqTo: 180, duration: 0.045, gain: 0.07 }),
  crit: () => tone({ type: "square", freq: 880, freqTo: 420, duration: 0.09, gain: 0.16 }),
  // A distinct death timbre per archetype, so a busy room doesn't read as one kill sound
  // repeated forty times. Grouped loosely by the enemy's own character rather than authored
  // one at a time: small/fast things get a bright, quick tick; heavy things get a lower,
  // longer thud.
  // `pitch` scales the noise burst's own cutoff/sweep — the closest thing a filtered-noise
  // death has to a note — so a kill streak can climb without changing which archetype's
  // timbre is playing. feedback.js is what actually tracks the streak; this just applies
  // whatever multiplier it's given.
  killFor: (/** @type {string} */ id, /** @type {number} */ pitch = 1) => {
    const spec = KILL_VARIANTS[id] ?? KILL_VARIANTS.default;
    noise({ ...spec, cutoff: spec.cutoff * pitch, sweepTo: spec.sweepTo * pitch });
  },
  hurt: () => tone({ type: "sawtooth", freq: 200, freqTo: 70, duration: 0.22, gain: 0.22 }),
  // A sub-bass "lub-dub" under low health — two short thumps, the second quieter and a beat
  // behind the first, the same asymmetric rhythm a real heartbeat has rather than a flat
  // metronome tick.
  heartbeat: () => {
    tone({ type: "sine", freq: 62, freqTo: 40, duration: 0.16, attack: 0.005, gain: 0.24 });
    setTimeout(
      () => tone({ type: "sine", freq: 54, freqTo: 34, duration: 0.14, attack: 0.005, gain: 0.15 }),
      130,
    );
  },
  // A hit the shield actually caught — bright and metallic, the opposite shape of hurt's dull
  // downward sawtooth, so "that cost you nothing" is audibly distinct from "that cost you
  // health" even in the middle of a loud fight.
  shieldHit: () => {
    tone({ type: "triangle", freq: 1400, freqTo: 900, duration: 0.08, gain: 0.14 });
    noise({ duration: 0.05, gain: 0.08, cutoff: 5000, sweepTo: 2000 });
  },
  dodge: () => tone({ type: "sine", freq: 900, freqTo: 1500, duration: 0.1, gain: 0.1 }),
  explosion: () => noise({ duration: 0.4, gain: 0.3, cutoff: 900, sweepTo: 120 }),
  // A jet roar passing by — the ally squad's own engines the instant they launch, sustained
  // and sweeping rather than a short pop, so it reads as something flying through rather than
  // detonating. A bright noise sweep down in pitch (the doppler drop as it passes) layered
  // over a low sustained rumble for the body of the roar.
  jetPass: () => {
    noise({ duration: 1.1, gain: 0.22, cutoff: 3200, sweepTo: 700, reverbAmount: 0.35 });
    tone({
      type: "sawtooth",
      freq: 180,
      freqTo: 90,
      duration: 1.2,
      attack: 0.08,
      gain: 0.14,
      reverbAmount: 0.3,
    });
  },
  // A mid-weight step up from explosion() and down from bossDeath() — a mothership or the
  // ally cruiser going down deserves more than the same pop a stray mine gets, but the boss
  // still has to remain the single loudest thing in the game. Same layering recipe as
  // finisherBoom/bossDeath (a sharp crack, a low rumble, a settling aftershock) just scaled
  // to sit between them.
  bigExplosion: () => {
    noise({ duration: 0.18, gain: 0.28, cutoff: 2400, sweepTo: 160, reverbAmount: 0.78 });
    noise({ duration: 0.7, gain: 0.2, cutoff: 550, sweepTo: 60, reverbAmount: 0.85 });
    tone({
      type: "sawtooth",
      freq: 90,
      freqTo: 40,
      duration: 1.0,
      attack: 0.015,
      gain: 0.18,
      reverbAmount: 0.8,
    });
    setTimeout(() => noise({ duration: 0.35, gain: 0.14, cutoff: 300, sweepTo: 55, reverbAmount: 0.85 }), 150);
  },
  // The room-clearing kill: a punchier core hit plus a real convolution-reverb tail, so the
  // last enemy of a fight sounds like it detonated in the space, not just another kill noise.
  finisherBoom: () => {
    noise({ duration: 0.16, gain: 0.22, cutoff: 2200, sweepTo: 200, reverbAmount: 0.85 });
    noise({ duration: 0.5, gain: 0.14, cutoff: 700, sweepTo: 90, reverbAmount: 0.7 });
  },
  // The room-clear gong: a low fundamental plus two slightly detuned, inharmonic partials —
  // real gongs and bells never ring in a clean harmonic series, which is what stops this
  // from just sounding like a long sine wave. A slow attack and a multi-second reverb tail
  // give the "ommmmm" the player asked for, distinct from every short, punchy sound in the
  // rest of the game.
  gong: () => {
    // Raised an octave from the original 110Hz fundamental: that register barely reproduces
    // on a phone's built-in speaker, which was making the whole gong read as silent even
    // though it was firing correctly.
    tone({ type: "sine", freq: 220, duration: 2.6, attack: 0.06, gain: 0.26, reverbAmount: 0.9 });
    tone({
      type: "triangle",
      freq: 220 * 1.506,
      duration: 2.2,
      attack: 0.08,
      gain: 0.16,
      reverbAmount: 0.9,
    });
    tone({
      type: "sine",
      freq: 220 * 2.87,
      duration: 1.8,
      attack: 0.1,
      gain: 0.1,
      reverbAmount: 0.9,
    });
  },
  pickup: () => tone({ type: "sine", freq: 880, freqTo: 1320, duration: 0.06, gain: 0.06 }),
  // A softer, lower cousin of pickup — gold is the single most frequent collectible in the
  // game, so it stays deliberately understated next to the ability orb's brighter chime.
  coin: () => tone({ type: "sine", freq: 720, freqTo: 980, duration: 0.045, gain: 0.035 }),
  heal: () => tone({ type: "sine", freq: 520, freqTo: 780, duration: 0.25, gain: 0.14 }),
  // A pickup lost, not collected — eaten, or caught in a blast. A quick downward puff, the
  // opposite shape of coin/pickup's rising chimes.
  poof: () => noise({ duration: 0.08, gain: 0.05, cutoff: 1400, sweepTo: 250 }),
  door: () => tone({ type: "sine", freq: 180, freqTo: 90, duration: 0.35, gain: 0.16 }),
  upgrade: () => {
    // An ascending triad: the reward moment of the whole game.
    setSfxPan(0);
    tone({ type: "triangle", freq: 523, duration: 0.16, gain: 0.16 });
    setTimeout(() => tone({ type: "triangle", freq: 659, duration: 0.16, gain: 0.16 }), 90);
    setTimeout(() => tone({ type: "triangle", freq: 784, duration: 0.3, gain: 0.18 }), 180);
  },
  /**
   * Taking a weapon transform — the one pick that does not add to the build so much as replace
   * it. It used to share `upgrade()` above with every +18% damage in the game, which meant the
   * single loudest decision a run can make sounded exactly like its quietest.
   *
   * The shape is the same for all of them so it always reads as the same *kind* of event: a
   * charge sweeping up out of nothing, a hard strike on the transformation itself, then a long
   * tail underneath. What changes per family is the timbre and the interval that strike lands
   * on — so a fire weapon and a shadow weapon are recognisably the same moment happening to two
   * different machines.
   * @param {string} family one of WEAPON_FAMILY_SOUND's keys; anything else falls back to steel
   */
  legendary: (/** @type {string} */ family) => {
    setSfxPan(0);
    const voice = WEAPON_FAMILY_SOUND[family] ?? WEAPON_FAMILY_SOUND.steel;
    // The charge: a long sweep up to the strike, so the hit itself is arrived at rather than
    // just played.
    tone({
      type: voice.chargeType, freq: voice.root * 0.5, freqTo: voice.root * 1.5,
      duration: 0.34, attack: 0.18, gain: 0.11,
    });
    setTimeout(() => {
      // The strike: the loudest single sound in the game outside a boss death.
      tone({
        type: voice.strikeType, freq: voice.root * 2, freqTo: voice.root * voice.fall,
        duration: 0.5, gain: 0.26, reverbAmount: 0.5,
      });
      noise({ duration: voice.grit, gain: 0.16, cutoff: voice.cutoff, sweepTo: 120, reverbAmount: 0.4 });
    }, 300);
    setTimeout(() => {
      // The tail: a low fifth left ringing under everything, which is what makes it land as a
      // transformation that has happened rather than a noise that has finished.
      tone({ type: "sine", freq: voice.root * 0.75, duration: 1.1, gain: 0.15, reverbAmount: 0.6 });
    }, 420);
  },
  bossPhase: () => {
    tone({ type: "sawtooth", freq: 110, freqTo: 55, duration: 0.7, gain: 0.24 });
    noise({ duration: 0.6, gain: 0.18, cutoff: 600, sweepTo: 80 });
  },
  // The biggest sound in the game, reserved for the one moment that earns it: a boss actually
  // dying. Layered like finisherBoom but scaled way up — a sharp crack, a huge low rumble that
  // sits under everything else for a couple of seconds, and a rising-then-falling sawtooth
  // sweep for the "structure coming apart" read. Heavy reverb throughout so it fills the room.
  bossDeath: () => {
    noise({ duration: 0.22, gain: 0.32, cutoff: 2600, sweepTo: 150, reverbAmount: 0.9 });
    noise({ duration: 1.1, gain: 0.24, cutoff: 500, sweepTo: 40, reverbAmount: 0.95 });
    tone({ type: "sawtooth", freq: 60, freqTo: 30, duration: 1.6, attack: 0.02, gain: 0.22, reverbAmount: 0.85 });
    tone({ type: "square", freq: 220, freqTo: 40, duration: 0.9, attack: 0.01, gain: 0.14, reverbAmount: 0.85 });
    // A second, delayed thump — the wreckage settling — so it reads as one big event with
    // aftershock rather than a single instantaneous pop.
    setTimeout(() => noise({ duration: 0.5, gain: 0.18, cutoff: 350, sweepTo: 60, reverbAmount: 0.9 }), 220);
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
  /**
   * The room-to-room jump: three staggered layers, loud from the first instant.
   *
   * The original version led with a quiet charge-up tone before the loud part — reasonable
   * on its own, but a room clear fires a burst of coin/heal pickup chimes (from
   * collectGroundLoot()) at that exact same moment, and the quiet lead-in was getting
   * buried under them and effectively never heard at all. This leads with the loudest layer
   * instead of building up to it.
   *   1. Launch — a bright dual-oscillator sweep, a low sub-thump for physical weight, and a
   *      sharp noise crack, all firing together at t=0, loud enough to cut through whatever
   *      else the room clear is making noise about.
   *   2. Doppler tail — a long descending sweep plus a matching noise wash falling in pitch,
   *      the sound of something rocketing away into the distance, given room to actually
   *      finish via the reverb send.
   *   3. Sparkle — one high chime timed to land as the streak field is thinning out.
   */
  warp: () => {
    tone({
      type: "sawtooth",
      freq: 320,
      freqTo: 2600,
      duration: 0.5,
      attack: 0.008,
      gain: 0.3,
      reverbAmount: 0.5,
    });
    tone({
      type: "square",
      freq: 200,
      freqTo: 1600,
      duration: 0.4,
      attack: 0.008,
      gain: 0.2,
      reverbAmount: 0.45,
    });
    tone({ type: "sine", freq: 65, freqTo: 40, duration: 0.3, attack: 0.004, gain: 0.32 });
    noise({ duration: 0.14, gain: 0.34, cutoff: 4500, sweepTo: 1200 });

    setTimeout(() => {
      tone({
        type: "sine",
        freq: 1800,
        freqTo: 300,
        duration: 0.9,
        attack: 0.02,
        gain: 0.16,
        reverbAmount: 0.7,
      });
      noise({ duration: 0.85, gain: 0.2, cutoff: 3000, sweepTo: 200, reverbAmount: 0.75 });
    }, 90);

    setTimeout(
      () =>
        tone({
          type: "triangle",
          freq: 2400,
          freqTo: 3200,
          duration: 0.3,
          attack: 0.02,
          gain: 0.09,
          reverbAmount: 0.85,
        }),
      380,
    );
  },
};

/* ------------------------------------------------------------------ *
 * The mothership's own ambient hum
 * ------------------------------------------------------------------ */

/**
 * The one looping (rather than one-shot) sound in the game: a low sci-fi wail that plays for
 * as long as at least one mothership is alive in the room, so its presence is heard as well as
 * seen — the classic UFO "wooOOwooOOwoo" rather than a flat drone. An LFO sweeps the
 * oscillator's own pitch up and down to get that, fast and wide enough to actually read as a
 * siren rather than a barely-there wobble.
 * @type {{osc:OscillatorNode, lfo:OscillatorNode, gain:GainNode}|null}
 */
let mothershipHum = null;

/**
 * Starts or stops the hum to match whether a mothership is currently present. Safe to call
 * every frame — it only does work on an actual change of state.
 * @param {boolean} present
 */
export function setMothershipPresence(present) {
  if (!ctx || !sfxBus) return;
  if (present && !mothershipHum) {
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(170, now);

      const lfo = ctx.createOscillator();
      lfo.type = "sine";
      // Faster and wider than before — the old sweep (0.3Hz, ±55Hz) read as barely more than
      // a wavering hum. This is tuned to actually land as a UFO-style wail: a full up-down
      // cycle in under two seconds, swinging widely enough either side of the base pitch to
      // be unmistakably a siren rather than a drone with a slight wobble.
      lfo.frequency.value = 0.55;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 85;
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.09, now + 0.8);

      osc.connect(gain);
      gain.connect(sfxBus);
      osc.start(now);
      lfo.start(now);
      mothershipHum = { osc, lfo, gain };
    } catch {
      // A failed sound must never interrupt a frame.
    }
  } else if (!present && mothershipHum) {
    const hum = mothershipHum;
    mothershipHum = null;
    try {
      const now = ctx.currentTime;
      hum.gain.gain.cancelScheduledValues(now);
      hum.gain.gain.setValueAtTime(hum.gain.gain.value, now);
      hum.gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);
      hum.osc.stop(now + 0.45);
      hum.lfo.stop(now + 0.45);
    } catch {
      // Ignored on purpose.
    }
  }
}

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
 * `source`/`analyser` are attached lazily by attachAnalyser() once a context exists; the
 * remaining fields are the kick detector's own per-track running state (see pollKick()),
 * added the first time that track is polled so each track's calibration is independent.
 * @type {Map<string, {el: HTMLAudioElement, failed: boolean, ready: boolean,
 *   source?: MediaElementAudioSourceNode, analyser?: AnalyserNode, timeBuffer?: Uint8Array,
 *   history?: Float32Array, historyIndex?: number, historyFilled?: number,
 *   lastKickTime?: number}>}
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
    el.volume = trackTargetVolume();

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
    attachAnalyser(entry);
    return entry;
  } catch {
    tracks.set(url, { el: /** @type {any} */ (null), failed: true, ready: false });
    return null;
  }
}

/**
 * Taps a track's output for kick detection, once, the first time a context exists to tap it
 * with. Safe to call repeatedly — every call after the first is a no-op.
 *
 * `createMediaElementSource` detaches the element from its default audio output the moment it
 * is called, so the playback path has to be rebuilt through the Web Audio graph explicitly
 * (`source → trackBus → master`) or the track would go silent the instant this runs. The
 * analysis path (`source → lowpass → analyser`) is separate and never touches destination —
 * an AnalyserNode reads whatever passes through it regardless of what its own output feeds.
 */
function attachAnalyser(entry) {
  if (!ctx || !trackBus || entry.source || entry.failed || !entry.el) return;
  try {
    const source = ctx.createMediaElementSource(entry.el);
    source.connect(trackBus);

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = "lowpass";
    // Kick/bass range: this is deliberately not a full-spectrum analyser, so a busy melody
    // over a steady beat cannot mask the beat itself.
    lowpass.frequency.value = 150;
    source.connect(lowpass);

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0;
    lowpass.connect(analyser);

    entry.source = source;
    entry.analyser = analyser;
  } catch {
    // Some browsers refuse a second MediaElementSource on the same element, or refuse under
    // certain security/autoplay conditions. Detection quietly stays unavailable; every
    // consumer already falls back to the counted clock when it is.
  }
}

/** Starts preloading a track without playing it. */
export function preloadTrack(url) {
  getTrack(url);
}

/** Elements already routed through the radio filter chain below — createMediaElementSource()
 *  can only be called once per element, ever, so this is what makes attachRadioFilter()
 *  idempotent across repeated preload/play calls on the same clip. */
const radioFiltered = new WeakSet();

/** A gentle tanh soft-clip curve for WaveShaperNode — mild enough to still read as speech
 *  rather than a fuzz pedal, just enough grit to sell "compressed transmitter", not "guitar
 *  pedal". */
function radioCurve() {
  const n = 256;
  const curve = new Float32Array(n);
  const amount = 2.2;
  const norm = Math.tanh(amount);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(amount * x) / norm;
  }
  return curve;
}

/**
 * Routes a voice element through a narrow-band, mildly distorted filter chain instead of
 * straight to the speakers — every spoken line in this game is a transmission over the ship's
 * own comms, not a studio recording, and the audio should say so: a highpass/lowpass pair
 * narrows the band the way a small speaker and a limited channel would (a real analogue radio
 * carries roughly 300Hz-3kHz), then a WaveShaper adds the mild compression-clipping character
 * that band gets pushed through when it's this narrow.
 *
 * createMediaElementSource() detaches the element from its own default output the moment it's
 * called — same gotcha attachAnalyser() documents above for the soundtrack — so the chain has
 * to end back at `master` explicitly, or the clip would go silent instead of gaining an effect.
 * Idempotent via the WeakSet above: safe to call on every preload/play, only the first call on
 * a given element actually builds anything.
 * @param {HTMLAudioElement} el
 */
function attachRadioFilter(el) {
  if (!ctx || !master || radioFiltered.has(el)) return;
  radioFiltered.add(el);
  try {
    const source = ctx.createMediaElementSource(el);
    const highpass = ctx.createBiquadFilter();
    highpass.type = "highpass";
    highpass.frequency.value = 320;
    const lowpass = ctx.createBiquadFilter();
    lowpass.type = "lowpass";
    lowpass.frequency.value = 2900;
    const shaper = ctx.createWaveShaper();
    shaper.curve = radioCurve();
    shaper.oversample = "2x";
    // The band-narrowing and clipping both eat into perceived loudness; made up here rather
    // than by asking every caller of playVoice() to pass a louder volume just to compensate.
    const makeup = ctx.createGain();
    makeup.gain.value = 1.5;
    source.connect(highpass);
    highpass.connect(lowpass);
    lowpass.connect(shaper);
    shaper.connect(makeup);
    makeup.connect(master);
  } catch {
    // Some browsers refuse a second MediaElementSource on the same element, or refuse under
    // certain security/autoplay conditions. The clip still plays through its own default
    // output if this fails, just without the radio character.
  }
}

/** Four real recorded squelch clips, one picked at random per line — the push-to-talk click
 *  every voice line opens with. Real files rather than the synthesised noise burst this
 *  replaced, run through the exact same attachRadioFilter() chain every voice clip gets, so a
 *  squelch and the line it opens for read as coming off the same channel. */
const SQUELCH_URLS = ["audio/vo/sq1.mp3", "audio/vo/sq2.mp3", "audio/vo/sq3.mp3", "audio/vo/sq4.mp3"];
/** @type {Map<string, HTMLAudioElement>} */
const squelchClips = new Map();

/** Warms up every squelch clip so the very first line of a run doesn't have to load one cold. */
export function preloadSquelch() {
  for (const url of SQUELCH_URLS) {
    if (squelchClips.has(url)) continue;
    const el = new Audio(url);
    el.preload = "auto";
    el.volume = VOICE_VOLUME * levels.voiceVolume;
    squelchClips.set(url, el);
    attachRadioFilter(el);
  }
}

/**
 * Plays one random squelch clip and calls `onDone` once it actually finishes — chained the
 * same way every other back-to-back voice sequence in this game is (see triggerCommunication()
 * in main.js), off the clip's own real length rather than a guessed fixed delay, so a longer
 * or shorter recording never leaves a line starting too early or a dead gap before it.
 * @param {() => void} onDone
 */
function playSquelch(onDone) {
  if (levels.voiceVolume <= 0) {
    onDone();
    return;
  }
  const url = SQUELCH_URLS[Math.floor(Math.random() * SQUELCH_URLS.length)];
  let el = squelchClips.get(url);
  if (!el) {
    el = new Audio(url);
    squelchClips.set(url, el);
  }
  attachRadioFilter(el);
  el.volume = VOICE_VOLUME * levels.voiceVolume;
  el.onended = () => {
    if (activeVoiceEl === el) activeVoiceEl = null;
    onDone();
  };
  el.currentTime = 0;
  activeVoiceEl = el;
  el.play().catch(onDone);
}

/** How long a track switch takes to cross-fade, in milliseconds. */
const TRACK_FADE_MS = 400;

/**
 * Ramps an element's volume from wherever it is to `target` over `TRACK_FADE_MS`, pausing it
 * at the end if `target` is 0. Driven by its own `requestAnimationFrame` loop rather than the
 * game's fixed-step one, since a track can be fading while `mode` isn't `"playing"` at all —
 * crossing into or out of the menu is exactly the case this exists for.
 * @param {HTMLAudioElement} el @param {number} target
 */
function fadeElementVolume(el, target) {
  const start = el.volume;
  const startTime = performance.now();
  // A fade already in flight on this element is superseded, not stacked — the new target and
  // start point (wherever the volume actually is right now) replace it outright.
  const generation = ++/** @type {any} */ (el).__fadeGen || (/** @type {any} */ (el).__fadeGen = 1);
  const step = () => {
    if (/** @type {any} */ (el).__fadeGen !== generation) return;
    const t = Math.min(1, (performance.now() - startTime) / TRACK_FADE_MS);
    el.volume = start + (target - start) * t;
    if (t < 1) {
      requestAnimationFrame(step);
    } else if (target <= 0) {
      try {
        el.pause();
      } catch {
        // Ignored.
      }
    }
  };
  requestAnimationFrame(step);
}

/**
 * Switches to a track, cross-fading out whatever was playing rather than cutting it off.
 * @param {string} url
 * @returns {boolean} whether this track is usable
 */
export function playTrackUrl(url) {
  const entry = getTrack(url);
  if (!entry || entry.failed) return false;

  if (currentUrl === url) {
    // Already the current track: just make sure it is running, since a gesture or a resume
    // may have been needed.
    if (levels.musicVolume > 0 && entry.el.paused) {
      entry.el.volume = trackTargetVolume();
      entry.el.play().catch(() => {});
    }
    return true;
  }

  const previous = currentUrl ? tracks.get(currentUrl) : null;
  if (previous?.el && !previous.el.paused) fadeElementVolume(previous.el, 0);

  currentUrl = url;
  if (levels.musicVolume > 0) {
    entry.el.volume = entry.el.paused ? 0 : entry.el.volume;
    entry.el.play().catch(() => {});
    fadeElementVolume(entry.el, trackTargetVolume());
  }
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
function hasTrack() {
  const entry = currentUrl ? tracks.get(currentUrl) : null;
  return Boolean(entry) && !entry?.failed;
}

/* ------------------------------------------------------------------ *
 * Kick detection
 *
 * An energy-based onset detector: the classic "instant energy vs. a decaying local average"
 * technique (after Frederic Patin's beat-detection algorithm). It runs on the currently
 * playing track's bass-band analyser, once per call, and needs nothing precomputed about the
 * track — it works on anything with an audible kick, which is why it can serve five very
 * different tempos and files without per-track tuning.
 * ------------------------------------------------------------------ */

/** How many recent energy samples make up the local average. ~0.7s at a 60Hz poll rate. */
const KICK_HISTORY_SIZE = 43;
/** Minimum real time between two detected kicks, so one transient cannot double-trigger. */
const KICK_REFRACTORY_MS = 140;
/** Below this instant energy, silence or near-silence never reads as a kick. */
const KICK_FLOOR = 0.0006;

/**
 * Polls the currently playing track's bass energy and reports whether a kick just landed.
 *
 * Call this once per fixed step; the detector's own state (history, refractory timer) lives
 * on the track's entry, so switching tracks starts a fresh, independently calibrated
 * detector rather than inheriting whatever the previous track's energy levels looked like.
 * @returns {{available: boolean, kick: boolean, strength: number}}
 */
export function pollKick() {
  const entry = currentUrl ? tracks.get(currentUrl) : null;
  if (!entry || !entry.analyser || !entry.el || entry.el.paused) {
    return { available: false, kick: false, strength: 0 };
  }

  const analyser = entry.analyser;
  if (!entry.timeBuffer) entry.timeBuffer = new Uint8Array(analyser.fftSize);
  // TS's DOM lib is fussy about the exact ArrayBuffer subtype generic here; the runtime call
  // is exactly what the API expects.
  analyser.getByteTimeDomainData(/** @type {any} */ (entry.timeBuffer));

  let sumSquares = 0;
  for (let i = 0; i < entry.timeBuffer.length; i++) {
    const sample = (entry.timeBuffer[i] - 128) / 128;
    sumSquares += sample * sample;
  }
  const instant = sumSquares / entry.timeBuffer.length;

  if (!entry.history) {
    entry.history = new Float32Array(KICK_HISTORY_SIZE);
    entry.historyIndex = 0;
    entry.historyFilled = 0;
    entry.lastKickTime = -Infinity;
  }
  const history = entry.history;
  const filled = entry.historyFilled ?? 0;

  let sum = 0;
  for (let i = 0; i < filled; i++) sum += history[i];
  const average = filled > 0 ? sum / filled : 0;

  let varianceSum = 0;
  for (let i = 0; i < filled; i++) varianceSum += (history[i] - average) ** 2;
  const variance = filled > 0 ? varianceSum / filled : 0;

  // Louder, more dynamic recent audio raises the bar, so a wall of sustained noise cannot
  // read as a continuous string of kicks. Coefficients from Patin's published formula.
  const sensitivity = clamp(-0.0025714 * variance * 100000 + 1.5142857, 1.05, 2.5);
  const threshold = average * sensitivity;

  const nowMs = (entry.el.currentTime || 0) * 1000;
  const sinceLastKick = nowMs - (entry.lastKickTime ?? -Infinity);
  const ready = filled >= KICK_HISTORY_SIZE;
  const kick =
    ready && instant > threshold && instant > KICK_FLOOR && sinceLastKick > KICK_REFRACTORY_MS;

  if (kick) entry.lastKickTime = nowMs;

  history[entry.historyIndex ?? 0] = instant;
  entry.historyIndex = ((entry.historyIndex ?? 0) + 1) % KICK_HISTORY_SIZE;
  entry.historyFilled = Math.min(KICK_HISTORY_SIZE, filled + 1);

  return { available: true, kick, strength: threshold > 0 ? instant / threshold : 0 };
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
  if (!ctx || !musicBus || levels.musicVolume <= 0) return;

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

/* ------------------------------------------------------------------ *
 * The announcer
 * ------------------------------------------------------------------ */

/**
 * Short pre-recorded voice lines ("ROUND 1, FIGHT!", "BOSS FIGHT!"), played once on entering
 * a room. A real file, unlike everything above — a recorded voice is not something worth
 * synthesising. Cached per URL rather than recreated every call, same reasoning as the
 * soundtrack elements: a fresh `Audio` object for something this frequent (every room) would
 * be wasteful and would drop the gesture-unlock state a first-touch-created element already
 * carries. Independent of the music mixer, gated on the sound effects toggle instead, since
 * it reads as a cue, not a track.
 * @type {Map<string, HTMLAudioElement>}
 */
const voiceClips = new Map();

/** Whichever element — a squelch click or the line it opens for — is actually mid-playback
 *  right now, so stopVoice() has something concrete to cut. Cleared the instant either one
 *  finishes on its own; see playSquelch() and playResolvedVoice()'s own attemptPlay(). */
/** @type {HTMLAudioElement|null} */
let activeVoiceEl = null;

/** Every voice clip's default level, before any per-call override. Was 0.85, then 0.68 —
 *  dropped another 15% on top of that. */
const VOICE_VOLUME = 0.68 * 0.85;
/** The boss's own spoken lines (battle chatter and its death cry) — 15% quieter than every
 *  other voice clip, including the announcer's own "BOSS FIGHT" intro line. */
export const BOSS_VOICE_VOLUME = VOICE_VOLUME * 0.85;

/** Every `audio/vo/es/...` URL that's already failed to load once — so a line that has no
 *  Spanish recording yet only ever tries the missing file once, not on every single play.
 *  Grows as the run goes; nothing ever needs to clear it, since a file that's missing this
 *  session stays missing for the rest of it. */
const missingEsClips = new Set();

/** @param {string} url an `audio/vo/...` clip @returns {string} its Spanish counterpart's URL */
function esVariant(url) {
  return url.replace("audio/vo/", "audio/vo/es/");
}

/**
 * Which URL a voice line should actually be played from right now: its own Spanish recording
 * when the app is in Spanish and one exists, its original (English) file otherwise. Spanish
 * voice-over is being recorded incrementally — see esVariant() and missingEsClips above — so
 * this always has to be able to fall back cleanly rather than assume every line has one yet.
 * @param {string} url
 */
function resolveVoiceUrl(url) {
  if (getLanguage() !== "es") return url;
  const esUrl = esVariant(url);
  return missingEsClips.has(esUrl) ? url : esUrl;
}

/**
 * Warms up one voice clip ahead of when it'll actually be needed — creates the element and
 * starts it loading, same as preloadTrack() already does for music. A line that only ever
 * gets its very first `new Audio()` at the exact moment it needs to play has no time to
 * actually have the file ready; this gives it a head start instead.
 *
 * Also warms up the clip's own Spanish recording, if one exists — regardless of the language
 * the app happens to be in right now, since a language switch mid-session (see the settings
 * screen) must not leave the newly-current language's lines uncached. A missing recording
 * simply 404s once, quietly, and gets remembered in missingEsClips so playVoice() never tries
 * it again.
 * @param {string} url
 */
export function preloadVoice(url) {
  if (!voiceClips.has(url)) {
    const el = new Audio(url);
    el.preload = "auto";
    el.volume = VOICE_VOLUME * levels.voiceVolume;
    voiceClips.set(url, el);
  }
  const esUrl = esVariant(url);
  if (!voiceClips.has(esUrl) && !missingEsClips.has(esUrl)) {
    const esEl = new Audio(esUrl);
    esEl.preload = "auto";
    esEl.volume = VOICE_VOLUME * levels.voiceVolume;
    esEl.addEventListener(
      "error",
      () => {
        missingEsClips.add(esUrl);
        voiceClips.delete(esUrl);
      },
      { once: true },
    );
    voiceClips.set(esUrl, esEl);
  }
  // Not filtered here any more — whether a given clip gets the radio chain at all depends on
  // the `radio` flag playVoice() is actually called with (a narrator line or a boss's own
  // growl never should, see its own doc below), which isn't known yet at preload time.
}

/**
 * @param {string} url the clip's own (English) URL — always this, never the Spanish one
 *   directly; resolveVoiceUrl() decides which file actually plays.
 * @param {() => void} [onEnded] called once the line actually finishes playing.
 * @param {number} [volume] overrides the default level for this one clip, 0..1.
 * @param {boolean} [radio] whether this line goes through the radio filter chain and gets its
 *   own squelch click first — true for everything with a face on it (see
 *   triggerCharacterAnnounce()/triggerCommunication() in main.js: the girlfriend, the bounty
 *   hunter, the player's own replies, every ally). False for the two kinds of voice line that
 *   were never meant to read as a transmission: the narrator's own room-intro banner lines
 *   (nobody is pictured saying them — they're commentary, not a comms channel), and a boss's
 *   own growls/death cry (a monster noise, not speech over a channel).
 */
export function playVoice(url, onEnded, volume = VOICE_VOLUME, radio = true) {
  if (levels.voiceVolume <= 0) {
    onEnded?.();
    return;
  }
  playResolvedVoice(resolveVoiceUrl(url), url, onEnded, volume, radio);
}

/**
 * Actually plays `targetUrl` — the Spanish file, or the English one directly when there's no
 * Spanish to try. If `targetUrl` is the Spanish variant and it fails to play (no recording for
 * this line yet, and missingEsClips somehow hadn't caught it — a fresh clip whose `error` event
 * hasn't had time to fire, see preloadVoice()), this retries once, immediately, with the
 * original English `fallbackUrl` — so a still-untranslated line never goes silent, it just
 * plays in English same as it always did.
 * @param {string} targetUrl @param {string} fallbackUrl
 * @param {(() => void)|undefined} onEnded @param {number} volume @param {boolean} radio
 */
function playResolvedVoice(targetUrl, fallbackUrl, onEnded, volume, radio) {
  let el = voiceClips.get(targetUrl);
  if (!el) {
    el = new Audio(targetUrl);
    voiceClips.set(targetUrl, el);
  }
  el.volume = volume * levels.voiceVolume;
  el.onended = () => {
    if (activeVoiceEl === el) activeVoiceEl = null;
    onEnded?.();
  };
  el.currentTime = 0;

  const attemptPlay = () => {
    activeVoiceEl = el;
    el.play().catch(() => {
      if (targetUrl !== fallbackUrl) {
        missingEsClips.add(targetUrl);
        playResolvedVoice(fallbackUrl, fallbackUrl, onEnded, volume, radio);
        return;
      }
      // Not available yet (no gesture, or the file failed to load) — the caller still needs
      // to know not to wait forever for a line that was never actually going to play.
      onEnded?.();
    });
  };

  if (!radio) {
    attemptPlay();
    return;
  }
  attachRadioFilter(el);
  // The squelch plays first and the line only actually starts once it has genuinely finished
  // (see playSquelch()) — a real radio doesn't start talking the instant the channel opens.
  playSquelch(attemptPlay);
}

/**
 * Cuts whatever's actually making noise on the voice channel right now — a squelch click or
 * the line it was about to open for — without calling its `onEnded`/`onDone` callback. Used
 * when a room jump makes every queued comms line stale at once (see the ROOM_TRANSITION
 * handler in main.js): those lines were about to talk about a room the player is already
 * leaving, so this needs to actually stop the channel, not just let the current line finish
 * and quietly skip everything queued behind it.
 */
export function stopVoice() {
  if (!activeVoiceEl) return;
  activeVoiceEl.onended = null;
  activeVoiceEl.pause();
  activeVoiceEl.currentTime = 0;
  activeVoiceEl = null;
}

export function resetMusic() {
  musicStep = 0;
  musicTimer = 0;
}
