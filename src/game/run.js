/**
 * A run: everything that lives and dies with one expedition.
 *
 * The run owns the floor sequence, the current room and the player. It is the only place
 * that decides when the game advances, so transitions have exactly one implementation.
 */

import { Rng } from "../core/rng.js";
import { clearListeners, emit, EVENTS } from "../core/events.js";
import { createPlayer, updatePlayer } from "./player.js";
import { updateAutoFire, updateCombat } from "./combat.js";
import { clearProjectiles } from "./projectiles.js";
import { clearEnemies, updateEnemies } from "./enemies.js";
import { createRoom, updateRoom, isPlayerAtExit } from "./room.js";
import { generateFloorPlan, getFloor, FLOOR_COUNT } from "./floor.js";
import { arenaCenter } from "./arena.js";

/** Seconds the screen holds between rooms, so a transition reads as a transition. */
const TRANSITION_TIME = 0.45;

/** @param {number} [seed] */
export function createRun(seed) {
  // Every run is reproducible from its seed, which is what lets the QA simulator report a
  // failing seed instead of an unreproducible crash.
  const rng = new Rng(seed);

  clearListeners();
  clearEnemies();
  clearProjectiles();

  const run = {
    seed: rng.seed,
    rng,
    player: createPlayer(),
    weapon: { cooldown: 0 },
    floorIndex: 1,
    roomIndex: 0,
    /** @type {string[]} */
    plan: [],
    /** @type {import('./room.js').Room|null} */
    room: null,
    time: 0,
    kills: 0,
    gold: 0,
    /** Seconds left in a room transition; the run does not simulate while this runs. */
    transition: 0,
    over: false,
    won: false,
  };

  run.plan = generateFloorPlan(rng, 1);
  enterRoom(run);
  return run;
}

/** @typedef {ReturnType<typeof createRun>} Run */

/** Builds the room at the run's current position and places the player in it. */
function enterRoom(run) {
  const floor = getFloor(run.floorIndex);
  const type = run.plan[run.roomIndex] ?? "combat";
  run.room = createRoom(floor, run.roomIndex, type, run.rng);

  // The player always walks in from the bottom of the room.
  const center = arenaCenter();
  run.player.x = center.x;
  run.player.y = center.y * 1.55;
  run.player.prevX = run.player.x;
  run.player.prevY = run.player.y;
  run.player.velocityX = 0;
  run.player.velocityY = 0;

  emit(EVENTS.ENTER_ROOM, { run, room: run.room });
}

/**
 * Advances the run by one fixed step.
 * @param {Run} run
 * @param {number} dt
 */
export function updateRun(run, dt) {
  if (run.over) return;

  if (run.transition > 0) {
    run.transition -= dt;
    if (run.transition <= 0) advance(run);
    return;
  }

  run.time += dt;
  updatePlayer(run.player, dt);

  if (run.room) updateRoom(run.room, run.rng, dt);

  // Enemies read the player's position after it has moved this step, so they never chase
  // a stale target.
  updateEnemies(run.player, dt);
  updateAutoFire(run.player, dt, run.rng.next, run.weapon);
  run.kills += updateCombat(run.player, dt);

  emit(EVENTS.TICK, { run, dt });

  if (run.player.health <= 0) {
    run.over = true;
    emit(EVENTS.DEATH, { run });
    return;
  }

  // Standing in the open exit begins the transition to the next room.
  if (run.room && isPlayerAtExit(run.room, run.player)) {
    run.transition = TRANSITION_TIME;
    clearProjectiles();
  }
}

/** Moves to the next room, or the next floor, or ends the game in victory. */
function advance(run) {
  run.roomIndex++;

  if (run.roomIndex >= run.plan.length) {
    if (run.floorIndex >= FLOOR_COUNT) {
      run.over = true;
      run.won = true;
      emit(EVENTS.DEATH, { run, won: true });
      return;
    }
    run.floorIndex++;
    run.roomIndex = 0;
    run.plan = generateFloorPlan(run.rng, run.floorIndex);
  }

  enterRoom(run);
}
