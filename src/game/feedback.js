/**
 * Wires game events to everything the player sees, hears and feels.
 *
 * This is the only place that knows both about the simulation and about presentation. The
 * game never calls a particle system directly, and the headless simulator never loads this
 * file, which is what keeps the two testable apart.
 */

import { on, EVENTS } from "../core/events.js";
import { sfx } from "../core/audio.js";
import {
  burst,
  fragment,
  shockwave,
  damageNumber,
  addShake,
  addHitstop,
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
 * Fires the device's vibrator. Always guarded: the API is missing on desktop, throws in some
 * embedded webviews, and is silently ignored when the user has it disabled at the OS level.
 * @param {number|number[]} pattern
 */
function vibrate(pattern) {
  if (!haptics || !gestureSeen) return;
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // Not available. Nothing to do and nothing worth reporting.
  }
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

  on(EVENTS.KILL, ({ x, y, color, size }) => {
    fragment(x, y, color ?? COLORS.hostile, size ?? 8);
    sfx.kill();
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
      sfx.pickup();
      burst(x, y, 4, "#ffd35c", { speed: 60, size: 1.6, life: 0.25 });
    }
  });

  on(EVENTS.CLEAR_ROOM, () => {
    sfx.door();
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
