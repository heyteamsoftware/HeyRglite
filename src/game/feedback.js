/**
 * Wires game events to everything the player sees, hears and feels.
 *
 * This is the only place that knows both about the simulation and about presentation. The
 * game never calls a particle system directly, and the headless simulator never loads this
 * file, which is what keeps the two testable apart.
 */

import { Haptics } from "@capacitor/haptics";
import { on, EVENTS } from "../core/events.js";
import { sfx, playVoice, BOSS_VOICE_VOLUME } from "../core/audio.js";
import {
  burst,
  fragment,
  shockwave,
  damageNumber,
  addShake,
  addHitstop,
  addHitRipple,
} from "../render/effects.js";
import { COLORS } from "../data/balance.js";

let haptics = true;
/**
 * The vibration API is refused until the page has seen a real gesture, and it complains to
 * the console every time rather than throwing. Gating on the first touch keeps that noise
 * out of the log instead of drowning genuine errors in it.
 */
let gestureSeen = false;

/** @param {boolean} value */
export function setHaptics(value) {
  haptics = value;
}

/** Called once, on the player's first touch. */
export function markUserGesture() {
  gestureSeen = true;
}

/**
 * Fires the device's vibrator through Capacitor's Haptics plugin, which calls the native
 * Android vibrator directly. The plain web Vibration API (`navigator.vibrate`) this used to
 * call is not implemented by Android's system WebView, so it silently did nothing on-device
 * even though it worked fine in a desktop browser — this is what actually reaches the phone.
 * Always guarded: the plugin is missing on unsupported platforms, and haptics may be off.
 * @param {number|number[]} pattern a single duration in ms, or an alternating
 *   vibrate/pause/vibrate/... pattern like the old Vibration API used
 */
function vibrate(pattern) {
  if (!haptics || !gestureSeen) return;
  const segments = Array.isArray(pattern) ? pattern : [pattern];
  let delay = 0;
  for (let i = 0; i < segments.length; i++) {
    // Even indices are "on" segments, odd indices are pauses between them.
    if (i % 2 === 0) {
      const duration = segments[i];
      const at = delay;
      setTimeout(() => {
        Haptics.vibrate({ duration }).catch(() => {
          // Not available on this platform. Nothing to do and nothing worth reporting.
        });
      }, at);
    }
    delay += segments[i];
  }
}

/** Last-fired timestamp per throttle key, so a burst of the same event buzzes once, not N times. */
const lastVibrateAt = new Map();

/**
 * Vibrates, but skips the call if the same key fired too recently. Built for events that can
 * legitimately happen several times in one frame — a magnet sweep collecting a handful of
 * coins at once should not stack into a continuous rattle.
 * @param {string} key
 * @param {number|number[]} pattern
 * @param {number} minGapMs
 */
function vibrateThrottled(key, pattern, minGapMs) {
  const now = performance.now();
  const last = lastVibrateAt.get(key) ?? -Infinity;
  if (now - last < minGapMs) return;
  lastVibrateAt.set(key, now);
  vibrate(pattern);
}

/**
 * Subscribes all feedback. Call once per run, after createRun() has cleared listeners.
 * @param {import('./run.js').Run} run
 */
export function attachFeedback(run) {
  on(EVENTS.SHOOT, () => {
    sfx.shoot();
  });

  on(EVENTS.HIT, ({ enemy, amount, crit }) => {
    damageNumber(enemy.x, enemy.y - enemy.size - 6, amount, crit);
    burst(enemy.x, enemy.y, crit ? 6 : 3, crit ? "#fff2a8" : "#ffffff", {
      speed: 90,
      size: 1.8,
      life: 0.25,
    });
    if (crit) {
      sfx.crit();
      // Hitstop on crits only: applied to everything it would just feel like lag.
      addHitstop(0.05);
      addShake(2.5);
      vibrate(12);
    } else {
      sfx.hit();
    }
  });

  on(EVENTS.KILL, ({ x, y, color, size, id, finisher }) => {
    if (finisher) {
      // The kill that clears the room is its punctuation mark, not just one more death in
      // the middle of a wave: a bigger burst, a bright flash ring, a real reverb tail on the
      // explosion, and a haptic thump to match.
      fragment(x, y, color ?? COLORS.hostile, (size ?? 8) * 1.8);
      burst(x, y, 26, "#fff3c4", { speed: 220, size: 3.4, life: 0.55 });
      shockwave(x, y, 70, color ?? COLORS.hostile);
      sfx.finisherBoom();
      // The gong is what actually reads as "room done" once the music cuts a beat later —
      // the explosion is fast, this is the sound that lingers into the silence.
      sfx.gong();
      addShake(5);
      vibrate([25, 40, 70]);
      return;
    }
    fragment(x, y, color ?? COLORS.hostile, size ?? 8);
    sfx.killFor(id);
    addShake(1.2);
  });

  on(EVENTS.DAMAGED, ({ amount, dodged, x, y, revived }) => {
    if (dodged) {
      sfx.dodge();
      burst(x, y, 10, "#9de8ff", { speed: 160, size: 2, life: 0.3 });
      return;
    }
    sfx.hurt();
    addShake(6);
    // A long pulse, because taking damage is the one thing the player must never miss.
    vibrate(revived ? [40, 60, 120] : 45);
    burst(x, y, 12, COLORS.hostile, { speed: 170, size: 2.6, life: 0.4 });
    if (revived) {
      shockwave(x, y, 90, "#5dffa0");
      addShake(12);
    }
  });

  on(EVENTS.HEAL, ({ amount }) => {
    if (amount <= 0) return;
    sfx.heal();
    burst(run.player.x, run.player.y, 8, "#5dffa0", { speed: 70, size: 2, life: 0.5 });
  });

  on(EVENTS.PICKUP, ({ kind, x, y }) => {
    if (kind === "gold") {
      sfx.coin();
      burst(x, y, 4, "#ffd35c", { speed: 60, size: 1.6, life: 0.25 });
      // A very short, soft tick. Gold is by far the most frequent pickup in the game — a
      // magnet sweep can collect several in one step — so this is throttled to a light dust
      // of feedback rather than a buzz that stacks with every coin.
      vibrateThrottled("coin", 6, 90);
    } else if (kind === "ability") {
      // Bigger and redder than a coin pickup: this is the moment that earns the choice
      // screen appearing next, not a routine collection.
      sfx.pickup();
      burst(x, y, 16, "#ff4d6d", { speed: 130, size: 3, life: 0.5 });
    }
  });

  on(EVENTS.PICKUP_DESTROYED, ({ x, y, kind }) => {
    // A puff of the pickup's own colour, dissolving rather than sparkling — this reads as a
    // loss, the opposite of the bright collection burst.
    const color = kind === "gold" ? "#8a7638" : kind === "heal" ? "#2f6b4f" : "#7a3040";
    burst(x, y, 6, color, { speed: 50, size: 2, life: 0.35 });
    sfx.poof();
  });

  on(EVENTS.CLEAR_ROOM, () => {
    sfx.door();
  });

  on(EVENTS.ROOM_TRANSITION, () => {
    sfx.warp();
    vibrate([20, 40, 30, 40, 80]);
  });

  on(EVENTS.MOTHERSHIP_DEATH, ({ x, y, color, size }) => {
    // Three staggered blasts instead of one — big enough that a mothership going down never
    // reads as just another kill, and it takes anything caught in the radius with it.
    const r = size ?? 22;
    shockwave(x, y, r * 1.6, color ?? COLORS.hostile);
    fragment(x, y, color ?? COLORS.hostile, r * 1.8);
    sfx.explosion();
    setTimeout(() => shockwave(x, y, r * 2.4, "#fff3c4"), 110);
    setTimeout(() => shockwave(x, y, r * 3.2, color ?? COLORS.hostile), 230);
    addShake(10);
    vibrate([30, 50, 30, 50, 60]);
  });

  on(EVENTS.ALLY_SQUAD_ARRIVE, () => {
    // The squad's own line, the instant they've actually stopped — not the moment the
    // player picked up the orb, which would talk over their own entrance.
    playVoice("audio/vo/allies_arrive.mp3");
  });

  on(EVENTS.ALLY_SQUAD_BOMB, ({ x, y }) => {
    // A wide, bright wash across the whole room rather than one localised explosion — this
    // is a screen-clearing event, and the effect should read that way at a glance.
    shockwave(x, y, 140, "#fff3c4");
    burst(x, y, 60, "#fff3c4", { speed: 380, size: 4, life: 0.7 });
    sfx.explosion();
    setTimeout(() => shockwave(x, y, 220, COLORS.ally), 100);
    setTimeout(() => sfx.explosion(), 90);
    addShake(14);
    vibrate([30, 40, 30, 40, 30, 40, 80]);
  });

  on(EVENTS.CRUISER_DEATH, ({ x, y }) => {
    // A big detonation, same order of magnitude as a mothership's, distinct from the quiet
    // shrink-and-streak it plays when it leaves under its own power at the end of the fight.
    shockwave(x, y, 60, COLORS.ally);
    fragment(x, y, COLORS.ally, 50);
    burst(x, y, 36, "#fff3c4", { speed: 260, size: 3.6, life: 0.6 });
    sfx.explosion();
    setTimeout(() => shockwave(x, y, 90, "#fff3c4"), 110);
    setTimeout(() => shockwave(x, y, 120, COLORS.ally), 230);
    addShake(9);
    vibrate([30, 50, 30, 50, 60]);
  });

  on(EVENTS.BOSS_DEATH, ({ x, y, color, radius }) => {
    // The single biggest payoff in the game: a boss actually going down. Three staggered
    // shockwave rings and a wide fragment/burst scaled off the boss's own radius, so a bigger
    // boss reads as a bigger explosion rather than every boss detonating identically.
    const r = radius ?? 40;
    fragment(x, y, color ?? COLORS.hostile, r * 2.4);
    burst(x, y, 48, "#fff3c4", { speed: 320, size: 4.2, life: 0.75 });
    shockwave(x, y, r * 2.2, color ?? COLORS.hostile);
    setTimeout(() => shockwave(x, y, r * 3.2, "#fff3c4"), 120);
    setTimeout(() => shockwave(x, y, r * 4.2, color ?? COLORS.hostile), 260);
    sfx.bossDeath();
    playVoice("audio/vo/boss_death.mp3", undefined, BOSS_VOICE_VOLUME);
    addShake(18);
    addHitstop(0.1);
    vibrate([40, 60, 40, 60, 200]);
  });

  on(EVENTS.DEATH, ({ won }) => {
    if (won) {
      sfx.victory();
      vibrate([60, 80, 60, 80, 200]);
    } else {
      sfx.defeat();
      addShake(14);
      vibrate([120, 80, 200]);
    }
  });

  // Presentation callbacks the simulation calls directly, for effects that need to be placed
  // exactly where the logic decided rather than inferred from an event.
  run.effects = {
    /** @param {number} x @param {number} y @param {number} radius */
    blast(x, y, radius) {
      shockwave(x, y, radius, "#ffb03d");
      burst(x, y, 16, "#ffb03d", { speed: radius * 3, size: 3, life: 0.45 });
      sfx.explosion();
      addShake(radius / 12);
      vibrate(25);
    },
    /** @param {number} ax @param {number} ay @param {number} bx @param {number} by */
    chain(ax, ay, bx, by) {
      // Sparks along the arc, which is cheaper and reads better than a drawn lightning bolt.
      const steps = 5;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        burst(ax + (bx - ax) * t, ay + (by - ay) * t, 2, "#bfe9ff", {
          speed: 40,
          size: 1.6,
          life: 0.2,
        });
      }
    },
    /** @param {number} x @param {number} y */
    spark(x, y) {
      burst(x, y, 3, "#ffe9a8", { speed: 110, size: 1.6, life: 0.2 });
    },
    /** One puff left behind a homing missile, called at a steady rate as it flies. */
    missileTrail(x, y) {
      burst(x, y, 1, "#ff5a5a", { speed: 6, size: 2, life: 0.32 });
    },
  };
}

/**
 * Announces a boss phase change. Called from the render side, which is the only place that
 * tracks the previous phase for comparison.
 */
export function bossPhaseFeedback() {
  sfx.bossPhase();
  addShake(9);
  vibrate([30, 40, 90]);
}

/** The reward moment when an ability is taken. */
export function upgradeFeedback() {
  sfx.upgrade();
  vibrate([20, 30, 60]);
}
