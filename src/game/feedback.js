/**
 * Wires game events to everything the player sees, hears and feels.
 *
 * This is the only place that knows both about the simulation and about presentation. The
 * game never calls a particle system directly, and the headless simulator never loads this
 * file, which is what keeps the two testable apart.
 */

import { Haptics } from "@capacitor/haptics";
import { on, EVENTS } from "../core/events.js";
import {
  sfx,
  playVoice,
  BOSS_VOICE_VOLUME,
  WEAPON_MUTATION_FAMILY,
  duckMusicForFinish,
} from "../core/audio.js";
import {
  burst,
  fragment,
  shatterEdges,
  collapseDebris,
  shatterPlates,
  shockwave,
  smoke,
  lingeringSmoke,
  muzzleFlash,
  impactSparks,
  damageNumber,
  addShake,
  addHitstop,
  addHitRipple,
  addGridImpulse,
  addFlash,
  addAberration,
} from "../render/effects.js";
import { shapeSides } from "../render/draw.js";
import { COLORS, WEAPON_COLORS } from "../data/balance.js";
import { arena } from "./arena.js";
import { setSfxPan } from "../core/audio.js";

/**
 * Where an on-screen x lands in the stereo field, -1 left to 1 right. The arena is a fixed
 * region of the screen — nothing here ever scrolls a camera — so an entity's own x is already
 * exactly where it visually sits, and this is just that position rescaled to a pan value.
 * @param {number} x
 */
function panFor(x) {
  const half = arena.width / 2;
  if (half <= 0) return 0;
  return (x - (arena.left + half)) / half;
}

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
  on(EVENTS.SHOOT, ({ run: r, aimX, aimY }) => {
    sfx.shootFor(r.player.stats.weapon);
    // A flash at the barrel rather than bullets appearing out of nowhere. Tiny on purpose:
    // this fires several times a second for the whole run.
    const p = r.player;
    const muzzle = p.stats.size * 1.35;
    const tint = WEAPON_COLORS[p.stats.weapon] ?? COLORS.ally;
    muzzleFlash(p.x + aimX * muzzle, p.y + aimY * muzzle, Math.atan2(aimY, aimX), tint);
  });

  on(EVENTS.HIT, ({ enemy, amount, crit, fromX, fromY }) => {
    damageNumber(enemy.x, enemy.y - enemy.size - 6, amount, crit);
    // Sprayed back along the line the shot actually travelled — the projectile's own last
    // position, not the player's, so a homed, bounced or pierced-through hit still reads as
    // coming from the direction it really arrived from rather than a straight line to the
    // ship that may no longer be true.
    const incoming = Math.atan2(enemy.y - fromY, enemy.x - fromX);
    impactSparks(enemy.x, enemy.y, incoming, crit ? "#fff2a8" : "#ffffff", crit ? 8 : 4);
    setSfxPan(panFor(enemy.x));
    if (crit) {
      sfx.crit();
      // Hitstop on crits only: applied to everything it would just feel like lag.
      addHitstop(0.05);
      addShake(2.5, Math.cos(incoming), Math.sin(incoming));
      vibrate(12);
    } else {
      sfx.hit();
    }
  });

  // Consecutive kills climb a semitone each, capped at an octave, and the streak resets the
  // instant a gap longer than the window passes — so it tracks a real burst of kills rather
  // than a slow trickle across a whole room.
  let killStreak = 0;
  let lastKillAt = -Infinity;
  const KILL_STREAK_WINDOW = 1.4;
  const KILL_STREAK_MAX = 12;

  on(EVENTS.KILL, ({ x, y, color, size, id, finisher, vx, vy, shape, facing, behavior }) => {
    const tint = color ?? COLORS.hostile;
    const radius = size ?? 8;
    setSfxPan(panFor(x));
    // Debris keeps a fraction of the momentum the body died with, and the silhouette comes
    // apart into its own edges rather than into generic confetti.
    const inheritX = (vx ?? 0) * 0.35;
    const inheritY = (vy ?? 0) * 0.35;

    const now = performance.now() / 1000;
    killStreak = now - lastKillAt <= KILL_STREAK_WINDOW ? killStreak + 1 : 0;
    lastKillAt = now;
    const pitch = Math.pow(2, Math.min(killStreak, KILL_STREAK_MAX) / 12);

    if (finisher) {
      killStreak = 0;
      // The kill that clears the room is its punctuation mark, not just one more death in
      // the middle of a wave: a bigger burst, a bright flash ring, a real reverb tail on the
      // explosion, and a haptic thump to match.
      fragment(x, y, tint, radius * 1.8, inheritX, inheritY);
      shatterEdges(x, y, tint, radius * 1.8, shapeSides(shape ?? "square"), facing ?? 0, inheritX, inheritY);
      burst(x, y, 26, "#fff3c4", { speed: 220, size: 3.4, life: 0.55 });
      shockwave(x, y, 70, tint);
      addGridImpulse(x, y, 52, 300, 0.9);
      lingeringSmoke(x, y, 5, radius * 0.9);
      sfx.finisherBoom();
      // The gong is what actually reads as "room done" once the music cuts a beat later —
      // the explosion is fast, this is the sound that lingers into the silence.
      sfx.gong();
      addShake(5);
      addAberration(0.35);
      vibrate([25, 40, 70]);
      return;
    }
    // Every archetype dies its own way. The four debris functions in effects.js each describe
    // a different kind of destruction — a body flying apart, a silhouette coming undone along
    // its own edges, a welded structure crumpling where it stood, armour plating giving way —
    // so which one a death reaches for says what the thing that just died actually was. The
    // branches below are ordered most-specific first; anything unmatched falls through to the
    // ordinary shatter at the bottom, which is still the right death for most of the roster.
    const sides = shapeSides(shape ?? "square");

    // Capital ships: a hull this size does not burst, it breaks. Plating gives way first, then
    // the frame behind it crumples, with smoke left hanging over the wreck. Two shatterPlates
    // offset against each other read as a hull failing in more than one place at once.
    if (behavior === "mothership") {
      shatterPlates(x, y, tint, radius, inheritX, inheritY);
      shatterPlates(x - radius * 0.4, y + radius * 0.3, tint, radius * 0.8, inheritX, inheritY);
      collapseDebris(x, y, tint, radius * 1.2, Math.max(sides, 8), facing ?? 0);
      lingeringSmoke(x, y, 6, radius * 0.8);
      shockwave(x, y, radius * 2.2, tint);
      addGridImpulse(x, y, 46, 260, 0.85);
      sfx.killFor(id, pitch);
      sfx.bigExplosion();
      addShake(4);
      return;
    }

    // The serpent comes apart segment by segment along its own body axis rather than all at
    // once from a single point — four shatters walked backwards down its facing, so the
    // dismemberment reads along the length of the thing that was just there.
    if (behavior === "snake") {
      const back = (facing ?? 0) + Math.PI;
      for (let seg = 0; seg < 4; seg++) {
        const step = radius * 1.5 * seg;
        const sx = x + Math.cos(back) * step;
        const sy = y + Math.sin(back) * step;
        shatterEdges(sx, sy, tint, radius * (1 - seg * 0.15), 6, back, inheritX, inheritY);
      }
      fragment(x, y, tint, radius * 1.3, inheritX, inheritY);
      addGridImpulse(x, y, 34, 200, 0.75);
      sfx.killFor(id, pitch);
      addShake(2.2);
      return;
    }

    // Welded in place their whole life — a turret, a sentry, a guardian holding its post, a
    // summoner rooted to its own spawn point. None of them was ever going to fly apart the way
    // a chaser does: they crumple where they stood.
    if (behavior === "turret" || behavior === "sentry" || behavior === "guard" || behavior === "summon") {
      collapseDebris(x, y, tint, radius, sides, facing ?? 0);
      addGridImpulse(x, y, 30, 120, 0.5);
      sfx.killFor(id, pitch);
      addShake(1.5);
      return;
    }

    // Armoured: a shielder's plating, and the elite core that spends the whole fight behind its
    // escorts. Both should read as armour giving way, not as a body coming undone.
    if (behavior === "shield" || behavior === "escortedCore") {
      shatterPlates(x, y, tint, radius, inheritX, inheritY);
      addGridImpulse(x, y, 22, 150, 0.6);
      sfx.killFor(id, pitch);
      addShake(1.4);
      return;
    }

    // The chain snaps: a magnet-shaped hauler dies with its own tether whipping loose, so the
    // debris leaves along one axis at speed rather than spreading evenly.
    if (behavior === "chainer") {
      shatterPlates(x, y, tint, radius, inheritX, inheritY);
      shatterEdges(x, y, tint, radius * 1.2, 4, facing ?? 0, inheritX * 2.5, inheritY * 2.5);
      addGridImpulse(x, y, 26, 170, 0.65);
      sfx.killFor(id, pitch);
      addShake(1.6);
      return;
    }

    // The small fry — swarmlings, invaders, hivelings, wasps, fragment shards. A full shatter
    // on something this size is both invisible and expensive, and dozens die at once: they get
    // a single quick puff instead, which reads as swatted rather than destroyed and keeps the
    // particle budget for the deaths that matter.
    if (radius <= 6 || behavior === "swarmRing" || behavior === "invade") {
      fragment(x, y, tint, radius, inheritX, inheritY);
      addGridImpulse(x, y, 12, 90, 0.4);
      sfx.killFor(id, pitch);
      addShake(0.6);
      return;
    }

    fragment(x, y, tint, radius, inheritX, inheritY);
    shatterEdges(x, y, tint, radius, sides, facing ?? 0, inheritX, inheritY);
    addGridImpulse(x, y, 22, 150, 0.6);
    sfx.killFor(id, pitch);
    addShake(1.2);
  });

  on(EVENTS.DAMAGED, ({ amount, dodged, x, y, revived, shielded, tookHullDamage }) => {
    if (dodged) {
      sfx.dodge();
      burst(x, y, 10, "#9de8ff", { speed: 160, size: 2, life: 0.3 });
      return;
    }
    // A shield ping and a hull thud are different enough news that they need different
    // sounds — one says "that cost you nothing but shield", the other says "that cost you
    // health". A hit that does both (the shield had one point left) plays both.
    if (shielded) sfx.shieldHit();
    if (tookHullDamage) sfx.hurt();
    // Shoved away from whatever hit the player rather than rattled at random.
    const away = Math.atan2(run.player.y - y, run.player.x - x);
    addShake(6, Math.cos(away), Math.sin(away));
    addAberration(0.4);
    // A long pulse, because taking damage is the one thing the player must never miss.
    vibrate(revived ? [40, 60, 120] : 45);
    burst(x, y, 12, COLORS.hostile, { speed: 170, size: 2.6, life: 0.4 });
    if (revived) {
      shockwave(x, y, 90, "#5dffa0");
      addGridImpulse(x, y, 60, 330);
      addFlash(0.5);
      addShake(12);
    }
  });

  on(EVENTS.HEAL, ({ amount }) => {
    if (amount <= 0) return;
    setSfxPan(panFor(run.player.x));
    sfx.heal();
    burst(run.player.x, run.player.y, 8, "#5dffa0", { speed: 70, size: 2, life: 0.5 });
  });

  on(EVENTS.PICKUP, ({ kind, x, y }) => {
    setSfxPan(panFor(x));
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
    setSfxPan(panFor(x));
    sfx.poof();
  });

  on(EVENTS.CLEAR_ROOM, () => {
    // Centred: the door is the whole room's own event, not a sound coming from one point in it.
    setSfxPan(0);
    sfx.door();
  });

  on(EVENTS.ROOM_TRANSITION, () => {
    setSfxPan(0);
    sfx.warp();
    vibrate([20, 40, 30, 40, 80]);
  });

  on(EVENTS.MOTHERSHIP_DEATH, ({ x, y, color, size }) => {
    // Three staggered blasts instead of one — big enough that a mothership going down never
    // reads as just another kill, and it takes anything caught in the radius with it.
    const r = size ?? 22;
    shockwave(x, y, r * 1.6, color ?? COLORS.hostile);
    fragment(x, y, color ?? COLORS.hostile, r * 1.8);
    lingeringSmoke(x, y, 10, r * 0.8);
    addGridImpulse(x, y, 74, 380, 1);
    sfx.bigExplosion();
    setTimeout(() => shockwave(x, y, r * 2.4, "#fff3c4"), 110);
    setTimeout(() => shockwave(x, y, r * 3.2, color ?? COLORS.hostile), 230);
    addShake(10);
    addFlash(0.35);
    addAberration(0.55);
    vibrate([30, 50, 30, 50, 60]);
  });

  on(EVENTS.BOSS_DOWNED, ({ x, y }) => {
    // The boss going quiet is the fight's real turning point, so its death cry belongs here
    // rather than on the explosion that follows once the allies arrive.
    playVoice("audio/vo/boss_death.mp3", undefined, BOSS_VOICE_VOLUME);
    sfx.bossPhase();
    shockwave(x, y, 120, "#ffd23d");
    burst(x, y, 30, "#ffd23d", { speed: 200, size: 3, life: 0.8 });
    addGridImpulse(x, y, 70, 420, 1.1);
    addShake(9);
    vibrate([40, 60, 120]);
  });

  on(EVENTS.SHIELD_BLOCK, ({ x, y, bossX, bossY }) => {
    // Sparks thrown back out along the plate's own normal, so a blocked shot visibly
    // ricochets off armour rather than quietly vanishing into the boss.
    const outward = Math.atan2(y - bossY, x - bossX);
    impactSparks(x, y, outward + Math.PI, "#c8ebff", 3);
    vibrateThrottled("shield", 5, 110);
  });

  on(EVENTS.BOSS_ORB, () => {
    // Distinct from an ordinary pickup: this is one third (or one fifth) of the whole fight.
    sfx.upgrade();
    burst(run.player.x, run.player.y, 20, "#5dffa0", { speed: 200, size: 3, life: 0.6 });
    vibrate([20, 40, 40]);
  });

  on(EVENTS.BOSS_STRIKE, () => {
    // The wing is inbound. The voice line lands here, on the call itself, rather than on the
    // detonation — so it plays over the run-in instead of on top of the explosion.
    playVoice("audio/vo/cavalry_coming.mp3");
    sfx.jetPass();
    addShake(6);
  });

  on(EVENTS.ALLY_SQUAD_ARRIVE, () => {
    // The squad's own voice line has moved to main.js's own ALLY_SQUAD_ARRIVE handler, ducked
    // and queued through the same narrator-first communication card every other ally uses —
    // this unducked playVoice() call used to talk straight over whatever else was playing.
    sfx.jetPass();
  });

  on(EVENTS.COMET_INCOMING, () => {
    // The warning line's own visual pulse carries the telegraph; this is the "brace" beat the
    // instant it's actually about to cross, plus the sustained roar of it actually burning
    // through the air for the crossing itself.
    sfx.bigExplosion();
    sfx.jetPass();
    addShake(8);
  });

  on(EVENTS.MINE_DETONATE, ({ x, y }) => {
    sfx.explosion();
    burst(x, y, 14, "#ff9d4d", { speed: 220, size: 3, life: 0.5 });
    shockwave(x, y, 60, "#ff9d4d");
    addShake(5);
  });

  on(EVENTS.ALLY_SQUAD_BOMB, ({ x, y }) => {
    // A wide, bright wash across the whole room rather than one localised explosion — this
    // is a screen-clearing event, and the effect should read that way at a glance.
    shockwave(x, y, 140, "#fff3c4");
    burst(x, y, 60, "#fff3c4", { speed: 380, size: 4, life: 0.7 });
    burst(x, y, 40, COLORS.ally, { speed: 520, size: 3, life: 0.55, kind: "streak" });
    addGridImpulse(x, y, 96, 660, 1.2);
    lingeringSmoke(x, y, 14, 9);
    sfx.explosion();
    setTimeout(() => shockwave(x, y, 220, COLORS.ally), 100);
    setTimeout(() => sfx.explosion(), 90);
    addShake(14);
    addFlash(0.7);
    addAberration(0.7);
    vibrate([30, 40, 30, 40, 30, 40, 80]);
  });

  on(EVENTS.CRUISER_DEATH, ({ x, y }) => {
    // A big detonation, same order of magnitude as a mothership's, distinct from the quiet
    // shrink-and-streak it plays when it leaves under its own power at the end of the fight.
    shockwave(x, y, 60, COLORS.ally);
    fragment(x, y, COLORS.ally, 50);
    burst(x, y, 36, "#fff3c4", { speed: 260, size: 3.6, life: 0.6 });
    lingeringSmoke(x, y, 12, 8);
    addGridImpulse(x, y, 80, 450, 1);
    sfx.bigExplosion();
    setTimeout(() => shockwave(x, y, 90, "#fff3c4"), 110);
    setTimeout(() => shockwave(x, y, 120, COLORS.ally), 230);
    addShake(9);
    addFlash(0.4);
    addAberration(0.5);
    vibrate([30, 50, 30, 50, 60]);
  });

  on(EVENTS.BOSS_DEATH, ({ x, y, color, radius }) => {
    // The single biggest payoff in the game: a boss actually going down. Three staggered
    // shockwave rings and a wide fragment/burst scaled off the boss's own radius, so a bigger
    // boss reads as a bigger explosion rather than every boss detonating identically.
    const r = radius ?? 40;
    fragment(x, y, color ?? COLORS.hostile, r * 2.4);
    burst(x, y, 48, "#fff3c4", { speed: 320, size: 4.2, life: 0.75 });
    burst(x, y, 30, "#ffffff", { speed: 480, size: 3, life: 0.5, kind: "streak" });
    shockwave(x, y, r * 2.2, color ?? COLORS.hostile);
    lingeringSmoke(x, y, 18, r * 1.1);
    // Three staggered pushes rather than one, so the floor keeps heaving after the flash.
    addGridImpulse(x, y, 120, 560, 1.3);
    setTimeout(() => addGridImpulse(x, y, 78, 650, 1.2), 160);
    setTimeout(() => addGridImpulse(x, y, 48, 720, 1.1), 340);
    setTimeout(() => shockwave(x, y, r * 3.2, "#fff3c4"), 120);
    setTimeout(() => shockwave(x, y, r * 4.2, color ?? COLORS.hostile), 260);
    sfx.bossDeath();
    addShake(18);
    addHitstop(0.1);
    // The one moment in a run that earns a full white-out.
    addFlash(1);
    addAberration(1);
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

  /* --- The arsenal. Each of these has to be legible at a glance in a busy room, so they
     are pushed apart by colour: rockets and beams are cold blue-white (the player's own),
     mines are amber, star power is gold, the deflector is mint. --- */

  on(EVENTS.ROCKET_FIRE, ({ x, y, angle }) => {
    muzzleFlash(x, y, angle, "#8fe4ff");
    burst(x, y, 5, "#c8f2ff", { speed: 90, size: 2, life: 0.25 });
    sfx.shoot();
    vibrateThrottled("rocket", 8, 90);
  });

  on(EVENTS.MINE_ARM, ({ x, y }) => {
    // A short, dry click and one ring: the mine announcing it is now dangerous.
    shockwave(x, y, 18, "#ffb03d");
    sfx.pickup();
  });

  on(EVENTS.BEAM_FIRE, ({ x, y, angle }) => {
    // The beam's own sound is a rising tone rather than the usual pop, so a lance opening up
    // is audibly a different event from the gun firing.
    muzzleFlash(x, y, angle, "#e8fbff");
    burst(x, y, 10, "#ffffff", { speed: 150, size: 2.5, life: 0.3 });
    shockwave(x, y, 34, "#9de8ff");
    addFlash(0.12);
    sfx.crit();
    vibrate(30);
  });

  on(EVENTS.BOMBARD_CALL, ({ x, y }) => {
    // The cavalry arriving is one of the loudest moments in the game by design: it only
    // happens when the player is nearly dead, and it should feel like a rescue.
    shockwave(x, y, 130, "#ffd27e");
    addFlash(0.3);
    addShake(10);
    addAberration(0.5);
    sfx.gong();
    vibrate([40, 60, 40, 60, 120]);
  });

  on(EVENTS.BOMBARD_HIT, ({ x, y, radius }) => {
    shockwave(x, y, radius, "#ffb03d");
    burst(x, y, 22, "#ffd27e", { speed: radius * 3.4, size: 3.4, life: 0.5 });
    lingeringSmoke(x, y, 5, 7);
    sfx.explosion();
    addShake(7);
    addGridImpulse(x, y, 34, radius * 1.6);
  });

  on(EVENTS.STAR_START, ({ x, y }) => {
    // Gold everywhere, plus a hitstop: the game briefly stops to let the player register
    // that they just became untouchable.
    shockwave(x, y, 110, "#ffd65c");
    burst(x, y, 30, "#ffe882", { speed: 260, size: 3.4, life: 0.7 });
    addFlash(0.34);
    addShake(8);
    addHitstop(0.07);
    addGridImpulse(x, y, 40, 200);
    sfx.upgrade();
    sfx.gong();
    vibrate([50, 40, 50, 40, 160]);
  });

  on(EVENTS.STAR_END, ({ x, y }) => {
    burst(x, y, 12, "#ffd65c", { speed: 130, size: 2, life: 0.4 });
  });

  on(EVENTS.REFLECT_HIT, ({ x, y }) => {
    // Sharp and metallic, and cheap: a good deflector build produces a lot of these.
    burst(x, y, 4, "#9dffe8", { speed: 170, size: 1.8, life: 0.22 });
    vibrateThrottled("reflect", 5, 90);
  });

  // The escort's own line only actually plays one call in three — every room saying it, room
  // after room for the whole run, wore thin fast. The sound and haptic cue still land every
  // time; it's only the voice that's rationed.
  let companionArrivals = 0;
  on(EVENTS.COMPANION_ARRIVE, () => {
    sfx.door();
    companionArrivals++;
    if (companionArrivals % 3 === 1) playVoice("audio/vo/coming_help.mp3");
    vibrate(25);
  });

  on(EVENTS.OVERLOAD_RELEASE, ({ x, y }) => {
    shockwave(x, y, 96, "#c77dff");
    burst(x, y, 24, "#d9a8ff", { speed: 300, size: 3, life: 0.55 });
    addFlash(0.2);
    addShake(9);
    addAberration(0.4);
    addGridImpulse(x, y, 36, 190);
    sfx.explosion();
    vibrate([30, 40, 90]);
  });

  // A low sub-bass heartbeat under everything else once health drops below 30% — the one
  // piece of feedback that has to keep going for as long as the danger does, so it rides the
  // frame-by-frame TICK rather than firing off some other event. Silent again the moment
  // health recovers past the threshold; nothing lingers.
  let heartbeatTimer = 0;
  const HEARTBEAT_PERIOD = 0.85;
  const HEARTBEAT_THRESHOLD = 0.3;
  on(EVENTS.TICK, ({ run: r, dt }) => {
    const ratio = r.player.health / r.player.stats.maxHealth;
    if (ratio >= HEARTBEAT_THRESHOLD || r.over) {
      heartbeatTimer = 0;
      return;
    }
    heartbeatTimer -= dt;
    if (heartbeatTimer > 0) return;
    // Faster the closer to death, within a sane range — a heartbeat that never speeds up
    // past a certain point stops reading as danger and starts reading as background noise.
    heartbeatTimer = HEARTBEAT_PERIOD * (0.55 + ratio / HEARTBEAT_THRESHOLD * 0.45);
    sfx.heartbeat();
  });

  // The music ducks behind a lowpass for the boss's last sliver of health — the same 10%
  // threshold Halcyona's own departure check uses in girlfriend.js, so both read as marking the
  // same moment: this fight is basically already won. Latched rather than re-checked every
  // frame the ratio is low, so the ramp in duckMusicForFinish() only ever fires once per boss,
  // and reopens the instant there is no boss to be closing for (room cleared, or a fresh boss
  // room with full health starting a new fight).
  let musicDuckedForBoss = false;
  on(EVENTS.TICK, ({ run: r }) => {
    const boss = r.room?.boss;
    const closing = Boolean(boss) && !boss.dead && boss.health / boss.maxHealth <= 0.1;
    if (closing === musicDuckedForBoss) return;
    musicDuckedForBoss = closing;
    duckMusicForFinish(closing);
  });

  // The bounty hunter's own voice lines are played from main.js now, ducked under the music
  // the same way the room announcer's own lines are — a quiet clip playing under this
  // encounter's loud track was otherwise inaudible. Only the non-voice feedback stays here.
  on(EVENTS.BOUNTY_HUNTER_ENCOUNTER, () => {
    addShake(10);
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
    /**
     * The player rocket's own exhaust. Cold blue against the enemy missile's red, so a
     * screen full of both still tells you instantly which trails are yours.
     */
    rocketTrail(x, y) {
      burst(x, y, 1, "#7fd8ff", { speed: 8, size: 2.2, life: 0.28 });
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

/**
 * The reward moment when an ability is taken.
 * @param {string|null} [mutation] the picked ability's own `mutation` field — passed only for a
 *   legendary weapon transform, which gets its own family-voiced sound (see sfx.legendary() and
 *   WEAPON_MUTATION_FAMILY in core/audio.js) instead of the ordinary upgrade chime every other
 *   pick uses. Every other pick — common through epic — still shares the one chime: the whole
 *   point is that only the run-defining choice sounds different from the rest.
 */
export function upgradeFeedback(mutation = null) {
  const family = mutation ? WEAPON_MUTATION_FAMILY[mutation] : null;
  if (family) sfx.legendary(family);
  else sfx.upgrade();
  vibrate(family ? [30, 40, 30, 40, 110] : [20, 30, 60]);
}
