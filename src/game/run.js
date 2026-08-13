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
import { clearEnemies, updateEnemies, updateDashers, resetDashers } from "./enemies.js";
import { updateMissiles } from "./missiles.js";
import { createRoom, updateRoom, isPlayerAtExit } from "./room.js";
import { generateFloorPlan, getFloor, FLOOR_COUNT } from "./floor.js";
import { arenaCenter } from "./arena.js";
import { recalcStats, acquireAbility, rollChoices } from "./abilities.js";
import { createSummons, updateSummons, syncSummons, replantTurrets } from "./summons.js";
import {
  updatePickups,
  pedestalUnder,
  clearPickups,
  dropPickup,
  nearestPickup,
} from "./pickups.js";
import { CLASSES_BY_ID } from "../data/meta.js";
import { updateRhythm, resetRhythm, setBpm } from "../core/rhythm.js";

/** Seconds the screen holds between rooms, so a transition reads as a transition. */
const TRANSITION_TIME = 0.45;

/**
 * @param {number} [seed]
 * @param {Record<string, number>} [metaLevels] permanent Lab upgrade levels
 * @param {string} [classId]
 * @param {string} [forceRoomType] development only: makes every non-boss room this type,
 *   so a shop or an altar can be reached immediately instead of played towards for minutes
 * @param {number} [startFloor] which floor the run opens on, for testing a specific floor's
 *   content directly instead of playing up to it
 * @param {boolean} [startAtBoss] skip straight to startFloor's boss room
 */
export function createRun(
  seed,
  metaLevels = {},
  classId = "core",
  forceRoomType = "",
  startFloor = 1,
  startAtBoss = false,
) {
  // Every run is reproducible from its seed, which is what lets the QA simulator report a
  // failing seed instead of an unreproducible crash.
  const rng = new Rng(seed);

  clearListeners();
  clearEnemies();
  clearProjectiles();
  clearPickups();
  // Start every run on a downbeat, so the first wave arrives on beat one of bar one.
  resetRhythm();

  const run = {
    seed: rng.seed,
    rng,
    player: createPlayer(),
    metaLevels,
    classId,
    /** Maximum health permanently sacrificed at altars this run. */
    altarDebt: 0,
    /** Acquired abilities in acquisition order. The order matters to recalcStats(). */
    /** @type {{id:string, stacks:number}[]} */
    acquired: [],
    summons: createSummons(),
    weapon: {
      cooldown: 0,
      /** Queued repeat volleys from Burst and Echo. */
      echoes:
        /** @type {{delay:number, aimX:number, aimY:number, damage:number, distance:number}[]} */ ([]),
    },
    floorIndex: Math.min(Math.max(startFloor, 1), FLOOR_COUNT),
    roomIndex: 0,
    /** @type {string[]} */
    plan: [],
    /** Development-only room type override. Empty in a real build. */
    forceRoomType: "",
    /** @type {import('./room.js').Room|null} */
    room: null,
    time: 0,
    kills: 0,
    gold: 0,
    damageDealt: 0,
    biggestHit: 0,
    shotsLanded: 0,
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
    /**
     * Supplies the soundtrack's playback position, so the beat clock can stay in phase with
     * the music. Left null by the headless simulator, which then counts beats on its own and
     * stays perfectly deterministic.
     * @type {(() => number|undefined)|null}
     */
    audioPosition: null,
  };

  run.hurt = (amount, x, y) => hurtPlayer(run, amount, x, y);

  // The class's opening abilities are granted before the first recalc, so they are part of
  // the starting sheet rather than a bonus layered on top of it.
  const playerClass = CLASSES_BY_ID.get(classId);
  for (const id of playerClass?.startingAbilities ?? []) {
    run.acquired.push({ id, stacks: 1 });
  }

  recalcStats(run.player, run.acquired, metaLevels, classId, 0);

  // The Lab's Legacy upgrade can open the run with one extra random ability.
  if (run.player.stats.startingGiftChance > 0 && rng.chance(run.player.stats.startingGiftChance)) {
    const gift = rollChoices(run, 1);
    if (gift.length > 0) acquireAbility(run, gift[0].id);
  }

  run.gold = run.player.stats.startingGold;
  run.player.health = run.player.stats.maxHealth;
  run.player.shield = run.player.stats.shieldMax;
  run.player.revivesLeft = run.player.stats.revives;
  run.rerollsLeft = run.player.stats.rerolls;
  syncSummons(run.summons, run.player.stats);

  // The reward loop belongs to the run, not to the interface. The UI only presents what the
  // run has already decided, which is what lets the headless simulator exercise the same path.
  //
  // A cleared combat room does not pop the choice screen on the spot — that read as the
  // fight ending and the game abruptly interrupting itself. Instead it drops one red orb;
  // walking into it (the autopilot does this on its own, same as any other pickup) is what
  // actually triggers the choice, so the reward has a moment of its own instead of arriving
  // as an instant reflex to the last kill.
  on(EVENTS.CLEAR_ROOM, () => dropAbilityOrb(run));
  on(EVENTS.ABILITY_ORB, () => {
    if (run.room) run.room.abilityOrbPending = false;
    offerChoice(run);
  });

  // Enemies pay out on death. Gold is what makes shops and altars real decisions rather
  // than free rewards.
  on(EVENTS.KILL, (payload) => {
    // Not every kill pays out any more — about a quarter drop nothing at all, so gold reads
    // as loot from a kill rather than a guaranteed tax on every single one.
    if (rng.chance(0.75)) {
      const value = 1 + Math.floor(run.floorIndex * 0.6);
      dropPickup("gold", payload.x, payload.y, value, rng.next);
    }
    // Scavenger turns some of that payout into healing instead.
    if (run.player.stats.scavenge > 0 && rng.chance(run.player.stats.scavenge)) {
      dropPickup("heal", payload.x, payload.y, 6, rng.next);
    }
  });

  run.forceRoomType = forceRoomType;
  run.plan = applyForcedType(run, generateFloorPlan(rng, run.floorIndex));
  // Jumping straight to the boss for testing: every other room in the plan is simply
  // skipped, landing directly on the last slot, which is always the boss.
  if (startAtBoss) run.roomIndex = run.plan.length - 1;
  enterRoom(run);
  return run;
}

/** Development override. The boss room is left alone so a floor still ends properly. */
function applyForcedType(run, plan) {
  if (!run.forceRoomType) return plan;
  return plan.map((type) => (type === "boss" ? type : run.forceRoomType));
}

/**
 * Drops the red orb that stands in for the room's reward.
 *
 * Spawned at the arena's centre rather than at wherever the last enemy happened to die, so
 * its position is always predictable and never buried in a corner. It behaves exactly like
 * any other pickup — the magnet pulls it in, the autopilot walks to it — which is what keeps
 * this from needing any special-case movement code.
 * @param {Run} run
 */
function dropAbilityOrb(run) {
  if (!run.room) return;
  run.room.abilityOrbPending = true;
  const center = arenaCenter();
  dropPickup("ability", center.x, center.y, 0, run.rng.next);
}

/**
 * Rolls the reward for clearing a room and freezes the run until it is taken.
 * @param {Run} run
 */
function offerChoice(run, minRarity = "") {
  if (run.over) return;
  const options = rollChoices(run, undefined, minRarity);
  // An empty roll means everything that could still appear is already owned. Skipping is
  // correct; freezing the run on an empty screen would strand the player.
  if (options.length === 0) return;
  run.pendingChoices = options;
  run.awaitingChoice = true;
}

/**
 * Where the character walks by itself once a room is done.
 *
 * The fight is over, so making the player drag themselves to the door is busywork. It sweeps
 * up whatever loot is still lying around first — otherwise walking out automatically would
 * quietly cost the player the gold they just earned — and only then heads for the exit.
 *
 * Returns null while a room is still being fought, which leaves the finger in sole control.
 * @param {Run} run
 * @returns {{x:number, y:number}|null}
 */
function autoTarget(run) {
  const room = run.room;
  if (!room || room.state !== "cleared") return null;

  // A room with a usable pedestal is a room with a decision left in it. Walking out on its
  // own would skip a treasure entirely, and stepping on the altar by itself would spend the
  // player's maximum health without them ever agreeing to it. So the autopilot stands down
  // and hands control back until the player has dealt with it, or walks past it themselves.
  //
  // Only *usable* ones count. A shop you cannot afford or a rest stop you do not need is
  // scenery, and waiting on it would strand the player in the room forever.
  if (room.pedestals.some((item) => pedestalAvailable(run, item))) return null;

  const loot = nearestPickup(run.player);
  if (loot) return loot;

  // A little below the door, so the character walks into the exit trigger rather than
  // pressing itself against the wall beside it.
  return { x: room.exit.x, y: room.exit.y + 16 };
}

/**
 * Whether a pedestal can actually be used right now.
 *
 * One definition, used by the interaction, by the autopilot and by the renderer. Keeping
 * three separate opinions about this is what let a shop the player could not afford stall
 * the autopilot indefinitely.
 * @param {Run} run
 * @param {import('./pickups.js').Pedestal} item
 */
export function pedestalAvailable(run, item) {
  if (item.taken) return false;
  switch (item.kind) {
    case "heal":
      return run.player.health < run.player.stats.maxHealth;
    case "shop": {
      // Buying one shop slot spends the visit: the other two lock immediately, so the shop
      // is a single pick among three rather than "buy everything you can afford."
      const bought = run.room?.pedestals.some((p) => p.kind === "shop" && p.taken);
      if (bought) return false;
      // A healing slot is worthless at full health, and a shop the player cannot afford
      // must not hold up the autopilot.
      if (!item.abilityId && run.player.health >= run.player.stats.maxHealth) return false;
      return run.gold >= item.cost;
    }
    case "altar":
      // Refused when the sacrifice would leave the player too fragile to survive it.
      return run.player.stats.maxHealth - item.healthCost >= 20;
    default:
      return true;
  }
}

/**
 * Resolves the pedestal the player is standing on, if any. Contact is the only interface:
 * there is no button to press, which is what keeps the game one-fingered.
 * @param {Run} run
 */
function usePedestal(run) {
  const room = run.room;
  if (!room || room.pedestals.length === 0) return;

  const item = pedestalUnder(room.pedestals, run.player);
  if (!item || !pedestalAvailable(run, item)) return;

  switch (item.kind) {
    case "heal": {
      const healed = Math.min(
        run.player.stats.maxHealth * 0.4,
        run.player.stats.maxHealth - run.player.health,
      );
      run.player.health += healed;
      break;
    }
    case "gold":
      run.gold += item.cost;
      break;
    case "ability":
      offerChoice(run);
      break;
    case "altar": {
      run.altarDebt += item.healthCost;
      recalcStats(run.player, run.acquired, run.metaLevels, run.classId, run.altarDebt);
      run.player.health = Math.min(run.player.health, run.player.stats.maxHealth);
      offerChoice(run, "rare");
      break;
    }
    case "shop": {
      run.gold -= item.cost;
      if (item.abilityId) {
        // Bought goods are handed over directly. The player already chose at the shelf, so
        // asking them to choose again would be asking twice for one decision.
        grantAbility(run, item.abilityId);
      } else {
        run.player.health = Math.min(
          run.player.stats.maxHealth,
          run.player.health + run.player.stats.maxHealth * 0.4,
        );
      }
      break;
    }
    default:
      return;
  }

  item.taken = true;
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

  // The player walks in just below the room's centre, not all the way down at the bottom
  // wall as before.
  const center = arenaCenter();
  run.player.x = center.x;
  run.player.y = center.y * 1.15;
  run.player.prevX = run.player.x;
  run.player.prevY = run.player.y;
  run.player.velocityX = 0;
  run.player.velocityY = 0;

  // Tempo is part of the simulation, not decoration: enemy movement and firing are timed
  // against it. The room already picked its track when it was created, so the clock follows
  // that choice — this is what lets the QA simulator exercise a 10 BPM shop, a 70 BPM elite
  // room and a 200 BPM boss instead of testing the whole game at one tempo.
  setBpm(run.room.track.bpm);

  stockShop(run, run.room);
  replantTurrets(run.summons);
  emit(EVENTS.ENTER_ROOM, { run, room: run.room });
}

/** Gold price of an ability, by rarity, before discounts. */
const SHOP_PRICES = { common: 26, rare: 48, epic: 82, legendary: 140 };

/**
 * Fills a shop with named goods.
 *
 * A shop has to show what it is selling. Charging for an unnamed choice is not a shop, it is
 * a slot machine, and the player has no way to decide whether the price is worth paying.
 *
 * Three goods, each in its rarity's colour with the price to match, so the player can weigh
 * cost against value at a glance. Healing appears only as a fallback, when the pool of
 * abilities the player can still take has run dry.
 * @param {Run} run
 * @param {import('./room.js').Room} room
 */
function stockShop(run, room) {
  if (room.type !== "shop") return;

  const slots = room.pedestals;
  const goods = rollChoices(run, slots.length);
  const discount = 1 - run.player.stats.shopDiscount;
  const depth = 1 + (room.floor.index - 1) * 0.3;

  for (let i = 0; i < slots.length; i++) {
    const item = slots[i];
    const ability = goods[i];

    if (!ability) {
      // Nothing left worth selling, so the slot sells healing instead of standing empty.
      item.abilityId = null;
      item.label = "CURACIÓN";
      item.rarity = "common";
      item.cost = Math.round(30 * depth * discount);
      continue;
    }

    item.abilityId = ability.id;
    item.label = ability.name;
    item.rarity = ability.rarity;
    item.cost = Math.round((SHOP_PRICES[ability.rarity] ?? 30) * depth * discount);
  }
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

  // The musical clock advances with the simulation, before anything reads it. The audio
  // position is supplied by the presentation layer and is absent in the QA simulator, which
  // is exactly why the clock can drive gameplay without breaking determinism.
  updateRhythm(dt, run.audioPosition?.());

  run.time += dt;
  updatePlayer(run.player, dt, autoTarget(run));

  // The boss acts before the room checks whether it is dead, so a killing blow resolves in
  // the same step it lands.
  if (run.room?.boss) updateBoss(run.room.boss, run, dt);
  if (run.room) updateRoom(run.room, run.rng, dt);

  // Enemies read the player's position after it has moved this step, so they never chase
  // a stale target. Dashers are scheduled first, so a newly-picked dasher's overlay is
  // already in place by the time updateEnemies() decides whether to run its normal
  // behaviour or its dash burst this step.
  updateDashers(run.player, run.floorIndex, run.rng, dt);
  updateEnemies(run.player, dt);
  updateMissiles(run, dt);
  updateAutoFire(run, dt);
  updateSummons(run, dt);
  run.kills += updateCombat(run, dt);
  updatePickups(run, dt);
  usePedestal(run);

  emit(EVENTS.TICK, { run, dt });

  if (run.player.health <= 0) {
    run.over = true;
    emit(EVENTS.DEATH, { run });
    return;
  }

  // Standing in the open exit begins the transition to the next room — unless a reward orb
  // is still sitting uncollected, in which case leaving would skip it. The autopilot already
  // walks to the orb before the door on its own; this only matters for a player who rushed
  // to the exit by hand and outran it.
  if (run.room && !run.room.abilityOrbPending && isPlayerAtExit(run.room, run.player)) {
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
    run.plan = applyForcedType(run, generateFloorPlan(run.rng, run.floorIndex));
    // A whole floor just ended, not just a room — the presentation layer marks that with a
    // beat of silence before the next floor's track picks up.
    emit(EVENTS.FLOOR_CLEAR, { floorIndex: run.floorIndex });
  }

  enterRoom(run);
}

/**
 * Applies a chosen ability and resyncs everything derived from the stat sheet.
 * @param {Run} run
 * @param {string} abilityId
 */
export function chooseAbility(run, abilityId) {
  grantAbility(run, abilityId);
  run.pendingChoices = [];
  run.awaitingChoice = false;
}

/**
 * Grants an ability and resyncs everything derived from the stat sheet. Shared by the reward
 * screen and the shop, so a bought ability behaves identically to a chosen one.
 * @param {Run} run
 * @param {string} abilityId
 */
function grantAbility(run, abilityId) {
  acquireAbility(run, abilityId);
  // Summons and revives are derived from the stat sheet, so they resync whenever it changes.
  syncSummons(run.summons, run.player.stats);
  run.player.revivesLeft = Math.max(run.player.revivesLeft, run.player.stats.revives);
}
