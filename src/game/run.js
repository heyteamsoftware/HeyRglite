/**
 * A run: everything that lives and dies with one expedition.
 *
 * The run owns the floor sequence, the current room, the player and their build. It is the
 * only place that decides when the game advances, so transitions have one implementation.
 */

import { Rng } from "../core/rng.js";
import { clearListeners, emit, on, EVENTS } from "../core/events.js";
import { createPlayer, updatePlayer } from "./player.js";
import { updateAutoFire, updateCombat, hurtPlayer } from "./combat.js";
import { updateBoss } from "./bosses.js";
import { clearProjectiles } from "./projectiles.js";
import { clearEnemies, updateEnemies } from "./enemies.js";
import { createRoom, updateRoom, isPlayerAtExit } from "./room.js";
import { generateFloorPlan, getFloor, FLOOR_COUNT } from "./floor.js";
import { arenaCenter } from "./arena.js";
import { recalcStats, acquireAbility, rollChoices } from "./abilities.js";
import { createSummons, updateSummons, syncSummons, replantTurrets } from "./summons.js";

/** Seconds the screen holds between rooms, so a transition reads as a transition. */
const TRANSITION_TIME = 0.45;

/**
 * @param {number} [seed]
 * @param {Record<string, number>} [metaLevels] permanent Lab upgrade levels
 */
export function createRun(seed, metaLevels = {}) {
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
    metaLevels,
    /** Acquired abilities in acquisition order. The order matters to recalcStats(). */
    /** @type {{id:string, stacks:number}[]} */
    acquired: [],
    summons: createSummons(),
    weapon: {
      cooldown: 0,
      /** Queued repeat volleys from Burst and Echo. */
      echoes: /** @type {{delay:number, aimX:number, aimY:number, damage:number}[]} */ ([]),
    },
    floorIndex: 1,
    roomIndex: 0,
    /** @type {string[]} */
    plan: [],
    /** @type {import('./room.js').Room|null} */
    room: null,
    time: 0,
    kills: 0,
    gold: 0,
    damageDealt: 0,
    biggestHit: 0,
    rerollsLeft: 0,
    transition: 0,
    /** True while a choice is pending; the simulation is frozen meanwhile. */
    awaitingChoice: false,
    /** The options on offer. Filled by the run itself, presented by whoever is watching. */
    /** @type {import('../data/abilities.js').Ability[]} */
    pendingChoices: [],
    over: false,
    won: false,
    /** Optional presentation callbacks, injected by main.js. Absent in the simulator. */
    /** @type {any} */
    effects: null,
    /**
     * Damage entry point for sources that are not projectiles, such as boss hazards.
     * Assigned below so bosses do not have to import the combat module.
     * @type {(amount:number, x:number, y:number) => void}
     */
    hurt: () => {},
  };

  run.hurt = (amount, x, y) => hurtPlayer(run, amount, x, y);

  // Build the opening stat sheet from the class base plus permanent upgrades.
  recalcStats(run.player, run.acquired, metaLevels);
  run.player.health = run.player.stats.maxHealth;
  run.player.shield = run.player.stats.shieldMax;
  run.player.revivesLeft = run.player.stats.revives;
  run.rerollsLeft = run.player.stats.rerolls;
  syncSummons(run.summons, run.player.stats);

  // The reward loop belongs to the run, not to the interface. The UI only presents what the
  // run has already decided, which is what lets the headless simulator exercise the same path.
  on(EVENTS.CLEAR_ROOM, () => offerChoice(run));

  run.plan = generateFloorPlan(rng, 1);
  enterRoom(run);
  return run;
}

/**
 * Rolls the reward for clearing a room and freezes the run until it is taken.
 * @param {Run} run
 */
function offerChoice(run) {
  if (run.over) return;
  const options = rollChoices(run);
  // An empty roll means everything that could still appear is already owned. Skipping is
  // correct; freezing the run on an empty screen would strand the player.
  if (options.length === 0) return;
  run.pendingChoices = options;
  run.awaitingChoice = true;
}

/**
 * Rerolls the pending options, if the player has a reroll left.
 * @param {Run} run
 */
export function rerollChoices(run) {
  if (run.rerollsLeft <= 0) return false;
  run.rerollsLeft--;
  run.pendingChoices = rollChoices(run);
  return true;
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

  replantTurrets(run.summons);
  emit(EVENTS.ENTER_ROOM, { run, room: run.room });
}

/**
 * Advances the run by one fixed step.
 * @param {Run} run
 * @param {number} dt
 */
export function updateRun(run, dt) {
  // A run that is over, mid-transition or waiting on the player's choice does not simulate.
  if (run.over || run.awaitingChoice) return;

  if (run.transition > 0) {
    run.transition -= dt;
    if (run.transition <= 0) advance(run);
    return;
  }

  run.time += dt;
  updatePlayer(run.player, dt);

  // The boss acts before the room checks whether it is dead, so a killing blow resolves in
  // the same step it lands.
  if (run.room?.boss) updateBoss(run.room.boss, run, dt);
  if (run.room) updateRoom(run.room, run.rng, dt);

  // Enemies read the player's position after it has moved this step, so they never chase
  // a stale target.
  updateEnemies(run.player, dt);
  updateAutoFire(run, dt);
  updateSummons(run, dt);
  run.kills += updateCombat(run, dt);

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

/**
 * Applies a chosen ability and resyncs everything derived from the stat sheet.
 * @param {Run} run
 * @param {string} abilityId
 */
export function chooseAbility(run, abilityId) {
  acquireAbility(run, abilityId);
  // Summons and revives are derived from the stat sheet, so they resync whenever it changes.
  syncSummons(run.summons, run.player.stats);
  run.player.revivesLeft = Math.max(run.player.revivesLeft, run.player.stats.revives);
  run.pendingChoices = [];
  run.awaitingChoice = false;
}
