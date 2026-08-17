/**
 * The ally squad: a rare screen-clearing assist, called in by the blue orb an asteroid
 * occasionally drops. Three ships streak in from the right, stop, and bomb every regular
 * enemy on screen, then carry on off the left side rather than doubling back the way they
 * came — one continuous pass through the room, not a there-and-back errand.
 */

import { emit, EVENTS } from "../core/events.js";
import { enemies, damageEnemy } from "./enemies.js";
import { arena } from "./arena.js";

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

/** @returns {{active:boolean, phase:string, timer:number, ships:{x:number,y:number,stopX:number}[]}} */
export function createAllySquad() {
  return { active: false, phase: "", timer: 0, ships: [] };
}

/**
 * Starts the sequence. A second call while one is already running is ignored — the squad
 * does one job at a time.
 * @param {import('./run.js').Run} run
 */
export function triggerAllySquad(run) {
  const squad = run.allySquad;
  if (squad.active) return;

  const homeY = arena.top + arena.height * 0.5;
  const stopX = arena.right - 90;
  squad.active = true;
  squad.phase = "entering";
  squad.timer = 0;
  squad.ships = [-1, 0, 1].map((slot) => ({
    x: arena.right + 140,
    y: homeY + slot * SHIP_SPACING,
    stopX,
  }));
}

/**
 * @param {import('./run.js').Run} run
 * @param {number} dt
 */
export function updateAllySquad(run, dt) {
  const squad = run.allySquad;
  if (!squad.active) return;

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
