/**
 * The rare screen-clearing favour called in by the blue orb an asteroid occasionally drops:
 * three ships sweep in from below, bomb every regular enemy on screen partway through the
 * pass, and carry on out the top.
 *
 * A boss going down used to be finished by this same squad scaled up to ten ships instead — a
 * carpet-bombing strike wing. That's gone now: a boss's own death is the four-explosion
 * sendoff in feedback.js's BOSS_DEATH handler instead (see defeatBoss() in run.js), so this
 * file is just the small sweep now.
 */

import { emit, EVENTS } from "../core/events.js";
import { enemies, damageEnemy } from "./enemies.js";
import { arena } from "./arena.js";

/** Overkill by design: the point is that nothing regular survives the pass. */
const BOMB_DAMAGE = 99999;

/** How many ships fly the sweep, and how fast they cross the arena. */
const SWEEP_SHIPS = 3;
const SWEEP_SPEED = 420;
/** Where in the sweep the bombs actually land — partway up, so the run is visibly underway. */
const SWEEP_BOMB_AT = 0.45;

/**
 * @returns {{active:boolean, phase:string, timer:number, mode:string,
 *   ships:{x:number,y:number,stopX:number,delay:number}[]}}
 */
export function createAllySquad() {
  return { active: false, phase: "", timer: 0, mode: "sweep", ships: [] };
}

/**
 * Starts the three-ship pass — bottom to top. A second call while one is already running is
 * ignored — the squad does one job at a time.
 * @param {import('./run.js').Run} run
 */
export function triggerAllySquad(run) {
  const squad = run.allySquad;
  if (squad.active) return;

  squad.active = true;
  squad.mode = "sweep";
  squad.phase = "sweeping";
  squad.timer = 0;
  squad.ships = [];
  for (let i = 0; i < SWEEP_SHIPS; i++) {
    const t = (i + 0.5) / SWEEP_SHIPS;
    squad.ships.push({
      x: arena.left + arena.width * t,
      y: arena.bottom + 90,
      stopX: 0,
      delay: 0,
    });
  }
  // The squad's own line and the jet-roar-passing-by cue both land on the call itself now that
  // there's no longer a moment where the ships actually stop to mark "they've arrived".
  emit(EVENTS.ALLY_SQUAD_ARRIVE, {});
}

/**
 * @param {import('./run.js').Run} run
 * @param {number} dt
 */
export function updateAllySquad(run, dt) {
  const squad = run.allySquad;
  if (!squad.active) return;
  updateAllySweep(squad, dt);
}

/**
 * The squad's own continuous pass: straight up from below, bombs partway through, exits off
 * the top.
 * @param {any} squad @param {number} dt
 */
function updateAllySweep(squad, dt) {
  for (const ship of squad.ships) ship.y -= SWEEP_SPEED * dt;

  const lead = squad.ships[0];
  const travelled = lead ? (arena.bottom + 90 - lead.y) / (arena.height + 180) : 1;

  if (squad.phase === "sweeping" && travelled >= SWEEP_BOMB_AT) {
    squad.phase = "bombed";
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

  if (lead && lead.y < arena.top - 140) {
    squad.active = false;
    squad.phase = "";
    squad.ships = [];
  }
}
