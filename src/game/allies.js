/**
 * Allied assists, in two sizes.
 *
 * The small one is the rare screen-clearing favour called in by the blue orb an asteroid
 * occasionally drops: three ships streak in from the right, stop, bomb every regular enemy on
 * screen, then carry on off the left side rather than doubling back — one continuous pass
 * through the room, not a there-and-back errand.
 *
 * The big one is the strike wing that finishes a boss. Bosses cannot be shot to death at all
 * any more: each phase sheds an orb, and collecting the full set calls in ten ships that sweep
 * bottom-to-top through the arena carpet-bombing it. That makes a boss fight a fight for the
 * orbs rather than a damage race, which is the whole point of the redesign.
 */

import { emit, EVENTS } from "../core/events.js";
import { enemies, damageEnemy } from "./enemies.js";
import { arena } from "./arena.js";
import { dropPickup } from "./pickups.js";

const ENTER_SPEED = 620;
const LEAVE_SPEED = 620;
/** How long the ships hold their stop before the bombing run fires. */
const HOLD_TIME = 1.3;
/** How long the bomb flash itself lingers before the ships peel off. */
const BOMB_PAUSE = 0.4;
/** Vertical gap between the three ships. */
const SHIP_SPACING = 46;
/** Overkill by design: the point is that nothing regular survives the pass. */
const BOMB_DAMAGE = 99999;

/** How many ships fly the boss-killing strike, and how fast they cross the arena. */
const STRIKE_SHIPS = 10;
const STRIKE_SPEED = 520;
/** Where in the sweep the bombs actually land — partway up, so the run is visibly underway. */
const STRIKE_BOMB_AT = 0.45;

/**
 * @returns {{active:boolean, phase:string, timer:number, mode:string,
 *   ships:{x:number,y:number,stopX:number,delay:number}[]}}
 */
export function createAllySquad() {
  return { active: false, phase: "", timer: 0, mode: "sweep", ships: [] };
}

/**
 * Starts the small three-ship pass. A second call while one is already running is ignored —
 * the squad does one job at a time.
 * @param {import('./run.js').Run} run
 */
export function triggerAllySquad(run) {
  const squad = run.allySquad;
  if (squad.active) return;

  const homeY = arena.top + arena.height * 0.5;
  const stopX = arena.right - 90;
  squad.active = true;
  squad.mode = "sweep";
  squad.phase = "entering";
  squad.timer = 0;
  squad.ships = [-1, 0, 1].map((slot) => ({
    x: arena.right + 140,
    y: homeY + slot * SHIP_SPACING,
    stopX,
    delay: 0,
  }));
}

/**
 * Calls in the ten-ship strike that kills the room's boss. Unlike the sweep above this one
 * never stops: it enters from below, crosses the whole arena bottom-to-top, drops its payload
 * partway through and exits off the top.
 * @param {import('./run.js').Run} run
 */
export function triggerBossStrike(run) {
  const squad = run.allySquad;
  // The strike outranks a sweep that happens to be mid-flight: this is the run's payoff
  // moment and must never be swallowed because an asteroid orb went off a second earlier.
  squad.active = true;
  squad.mode = "strike";
  squad.phase = "sweeping";
  squad.timer = 0;
  squad.ships = [];
  for (let i = 0; i < STRIKE_SHIPS; i++) {
    // Spread across the arena's width in two staggered ranks, so ten ships read as a wing
    // rather than a single line.
    const t = (i + 0.5) / STRIKE_SHIPS;
    squad.ships.push({
      x: arena.left + arena.width * t,
      y: arena.bottom + 90 + (i % 2) * 70,
      stopX: 0,
      delay: 0,
    });
  }
  emit(EVENTS.BOSS_STRIKE, {});
}

/**
 * @param {import('./run.js').Run} run
 * @param {number} dt
 */
export function updateAllySquad(run, dt) {
  const squad = run.allySquad;
  if (!squad.active) return;

  if (squad.mode === "strike") {
    updateBossStrike(run, squad, dt);
    return;
  }

  if (squad.phase === "entering") {
    let allArrived = true;
    for (const ship of squad.ships) {
      if (ship.x > ship.stopX) {
        ship.x = Math.max(ship.stopX, ship.x - ENTER_SPEED * dt);
        allArrived = false;
      }
    }
    if (allArrived) {
      squad.phase = "holding";
      squad.timer = HOLD_TIME;
      emit(EVENTS.ALLY_SQUAD_ARRIVE, {});
    }
  } else if (squad.phase === "holding") {
    squad.timer -= dt;
    if (squad.timer <= 0) {
      squad.phase = "bombing";
      squad.timer = BOMB_PAUSE;
      // Every regular enemy on screen goes down in the same pass — the boss, if any, is a
      // separate system entirely and is never touched by this.
      for (let i = enemies.count - 1; i >= 0; i--) {
        const e = enemies.items[i];
        damageEnemy(i, BOMB_DAMAGE, false, e.x, e.y, true);
      }
      emit(EVENTS.ALLY_SQUAD_BOMB, {
        x: arena.left + arena.width * 0.5,
        y: arena.top + arena.height * 0.5,
      });
    }
  } else if (squad.phase === "bombing") {
    squad.timer -= dt;
    if (squad.timer <= 0) squad.phase = "leaving";
  } else if (squad.phase === "leaving") {
    let allGone = true;
    for (const ship of squad.ships) {
      ship.x -= LEAVE_SPEED * dt;
      if (ship.x > arena.left - 160) allGone = false;
    }
    if (allGone) {
      squad.active = false;
      squad.phase = "";
      squad.ships = [];
    }
  }
}

/**
 * The boss-killing run: one continuous bottom-to-top sweep, detonating partway up.
 * @param {import('./run.js').Run} run
 * @param {any} squad @param {number} dt
 */
function updateBossStrike(run, squad, dt) {
  for (const ship of squad.ships) ship.y -= STRIKE_SPEED * dt;

  // Progress measured off the leading ship, so the payload lands on the wing's own position
  // rather than on a timer that could drift out of step with it.
  const lead = squad.ships[0];
  const travelled = lead ? (arena.bottom + 90 - lead.y) / (arena.height + 180) : 1;

  if (squad.phase === "sweeping" && travelled >= STRIKE_BOMB_AT) {
    squad.phase = "bombed";
    // Everything ordinary in the room goes down with it — a strike this size levelling the
    // boss while its escorts stroll away untouched would read as a bug.
    for (let i = enemies.count - 1; i >= 0; i--) {
      const e = enemies.items[i];
      damageEnemy(i, BOMB_DAMAGE, false, e.x, e.y, true);
    }
    const boss = run.room?.boss;
    if (boss && !boss.dead) {
      boss.health = 0;
      boss.dead = true;
      emit(EVENTS.BOSS_DEATH, { x: boss.x, y: boss.y, color: boss.color, radius: boss.radius });
      // A felled boss leaves a full heal behind. Passed as the player's whole max health
      // rather than a fraction, so it always tops them right back up whatever shape they
      // finished the fight in — collect() only ever applies the shortfall.
      dropPickup(
        "heal",
        boss.x,
        boss.y,
        run.player.stats.maxHealth,
        run.rng ? run.rng.next : Math.random,
      );
    }
    emit(EVENTS.ALLY_SQUAD_BOMB, {
      x: arena.left + arena.width * 0.5,
      y: arena.top + arena.height * 0.55,
    });
  }

  if (lead && lead.y < arena.top - 140) {
    squad.active = false;
    squad.phase = "";
    squad.mode = "sweep";
    squad.ships = [];
    // The boss died mid-pass, well before this — the room is only actually clear of the
    // whole spectacle once the wing itself has flown off, which is the moment the jump to
    // the next floor should actually take over.
    emit(EVENTS.BOSS_STRIKE_COMPLETE, {});
  }
}
