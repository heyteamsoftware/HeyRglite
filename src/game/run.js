/**
 * A run: everything that lives and dies with one expedition.
 *
 * The run owns the floor sequence, the current room, the player and their build. It is the
 * only place that decides when the game advances, so transitions have one implementation.
 */

import { Rng } from "../core/rng.js";
import { clearListeners, emit, on, EVENTS } from "../core/events.js";
import { createPlayer, updatePlayer } from "./player.js";
import { updateAutoFire, updateCombat, hurtPlayer, explode } from "./combat.js";
import { updateBoss, BOSSES } from "./bosses.js";
import { clearProjectiles } from "./projectiles.js";
import {
  clearEnemies,
  updateEnemies,
  updateDashers,
  resetDashers,
  spawnEnemy,
  temporalAuraSlow,
  enemies,
} from "./enemies.js";
import { updateMissiles } from "./missiles.js";
import { updateAsteroids, resetAsteroids } from "./asteroids.js";
import { updateCruiser, CRUISER_DEPART_DURATION, triggerCruiserSupport } from "./cruiser.js";
import { createAllySquad, triggerAllySquad, triggerBossStrike, updateAllySquad } from "./allies.js";
import { createRoom, updateRoom, isPlayerAtExit } from "./room.js";
import { generateFloorPlan, getFloor, FLOOR_COUNT } from "./floor.js";
import { arena, arenaCenter } from "./arena.js";
import {
  recalcStats,
  acquireAbility,
  rollChoices,
  FORBIDDEN_CHOICE,
  FORBIDDEN_DAMAGE_MULT,
} from "./abilities.js";
import {
  createSummons,
  updateSummons,
  syncSummons,
  replantTurrets,
  deployCompanions,
} from "./summons.js";
import { createArsenal, updateArsenal, clearArsenal } from "./arsenal.js";
import {
  updatePickups,
  pedestalUnder,
  clearPickups,
  dropPickup,
  nearestPickup,
  collectGroundLoot,
} from "./pickups.js";
import { CLASSES_BY_ID } from "../data/meta.js";
import { MUSIC, PLAYER_BASE } from "../data/balance.js";
import { updateRhythm, resetRhythm, setBpm } from "../core/rhythm.js";

/**
 * Seconds the screen holds between rooms — a lightspeed dash forward and a screen wipe, long
 * enough to actually read as a jump rather than a blink.
 */
/**
 * The jump between rooms.
 *
 * Rooms are not separate screens any more: taking the exit accelerates the ship forward, the
 * system you were in falls away behind you, and the next one arrives — one continuous move
 * with no load, no cut and no black hole to fall into. The room itself is swapped at the
 * exact midpoint, at peak speed, where the streak field is dense enough to cover it.
 *
 * The player keeps the stick throughout and can sweep up the salvage the jump throws past
 * them, so the beat between fights is a small piece of play rather than a pause.
 */
// All four base durations below are 1.5x their original values — the jump reads well enough
// now that it is worth letting the player actually sit with it a beat longer, rather than
// hurrying through something that turned out to look this good.
export const TRANSITION_TIME = 1.65;
/**
 * Leaving a floor is a jump between systems rather than between neighbours, so it gets much
 * longer — long enough for the new world to actually arrive on screen and be looked at.
 */
export const FLOOR_TRANSITION_TIME = 4.5;
/**
 * The two legs of an orb-triggered jump: how long it takes to spool up to cruise, and how
 * long it takes to settle back down once the player has chosen. Both noticeably longer than
 * `TRANSITION_TIME` on their own — and the player's actual choosing time sits between them —
 * because this jump has somewhere to be seen: the ability-choice screen rides through it
 * rather than pausing it, so there is no rush to get it over with.
 */
export const ORB_ACCEL_TIME = 1.95;
export const ORB_DECEL_TIME = 1.95;
/**
 * Hard cap on the "gather" leg — the ship gliding itself to the arena's centre before the
 * jump proper begins. Normally over well under a second; this only exists so a player
 * standing right at the centre already, or an odd corner of the arena, can never leave the
 * jump waiting on a distance check that happens to sit just past its own tolerance forever.
 */
const ORB_GATHER_MAX_TIME = 2;
/** How long the collected boss orbs hold their victory-lap orbit before the strike wing is
 * actually called in. Long enough to register as a deliberate beat, not a hitch. */
export const BOSS_ORBIT_HOLD_TIME = 1.1;

/**
 * @param {number} [seed]
 * @param {Record<string, number>} [metaLevels] permanent Lab upgrade levels
 * @param {string} [classId]
 * @param {string} [forceRoomType] development only: makes every non-boss room this type,
 *   so a shop or an altar can be reached immediately instead of played towards for minutes
 * @param {number} [startFloor] which floor the run opens on, for testing a specific floor's
 *   content directly instead of playing up to it
 * @param {boolean} [startAtBoss] skip straight to startFloor's boss room
 * @param {string} [forceRoomVariant] development only: forces every combat room's sub-roll —
 *   'special' | 'rescue' | 'mothershipSwarm' — see createRoom() in room.js
 * @param {string} [forceEnemyId] development only: pins a 'special' room's themed enemy to
 *   this exact id instead of rolling one from the floor's own pool — see createRoom() in
 *   room.js. Only meaningful alongside forceRoomVariant === 'special'.
 */
export function createRun(
  seed,
  metaLevels = {},
  classId = "core",
  forceRoomType = "",
  startFloor = 1,
  startAtBoss = false,
  forceRoomVariant = "",
  forceEnemyId = "",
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
    arsenal: createArsenal(),
    allySquad: createAllySquad(),
    weapon: {
      cooldown: 0,
      /** Queued repeat volleys from Burst and Echo. */
      echoes:
        /** @type {{delay:number, aimX:number, aimY:number, damage:number, distance:number, unlimited:boolean}[]} */ ([]),
    },
    floorIndex: Math.min(Math.max(startFloor, 1), FLOOR_COUNT),
    roomIndex: 0,
    /** @type {string[]} */
    plan: [],
    /** Development-only room type override. Empty in a real build. */
    forceRoomType: "",
    /** Development-only combat sub-roll override — see createRoom() in room.js. */
    forceRoomVariant: "",
    /** Development-only: pins forceRoomVariant 'special' to this exact enemy id. */
    forceEnemyId: "",
    /** @type {import('./room.js').Room|null} */
    room: null,
    /** True while playing the one-off tutorial room — see `enterTutorial()`. */
    tutorial: false,
    /**
     * The tutorial's own step-by-step progress: move, then kill one at a time up to a
     * halfway pickup, then the rest. Null outside the tutorial.
     * @type {{phase:'move'|'kill'|'collect'|'done', startX:number, startY:number,
     *   kills:number, enemyAlive:boolean, pickupGiven:boolean}|null}
     */
    tutorialState: null,
    /** `acquired` as it was right before the tutorial started, restored once it ends — the
     * practice pickup at its halfway point teaches the choice screen but never actually
     * carries into the real run. */
    /** @type {{id:string, stacks:number}[]} */
    tutorialBaseAcquired: [],
    time: 0,
    kills: 0,
    gold: 0,
    /** Boss orbs collected in the current boss room. Reset on entering one. */
    bossOrbs: 0,
    /**
     * `""` outside the boss-victory beat, `"orbit"` while the collected orbs circle the ship
     * and the strike wing has not been called in yet. See `BOSS_ORBIT_HOLD_TIME` and the
     * `BOSS_ORB`/`BOSS_STRIKE_COMPLETE` handlers below for what drives it.
     */
    bossVictoryPhase: "",
    bossVictoryTimer: 0,
    damageDealt: 0,
    biggestHit: 0,
    shotsLanded: 0,
    /** Health actually lost this run — after dodge/armour/shield, so it reflects what the
     * player really felt, not the raw incoming numbers. Shown on the death screen. */
    damageTaken: 0,
    /** Lowest health ratio seen since the current floor started — the signal a struggling
     * run's wave size eases off of. Reset every floor, so an early scare doesn't keep
     * softening rooms for the rest of the run once the player has recovered. */
    minHealthThisFloor: 1,
    /** Every combat/élite clear that was eligible for an ability reward, whether or not it
     * actually paid out — see the CLEAR_ROOM handler's 1-in-2 gate below. */
    rewardClears: 0,
    /** Max health permanently lost to the Maldición Generosa ability — see recalcStats(). */
    curseDebt: 0,
    /** Damage multiplier from Multiverso's forbidden pick — resets the instant the room changes. */
    forbiddenDamageMult: 1,
    /** Seconds since the last Eclipse blackout. */
    eclipseTimer: 0,
    /** 0 outside a blackout; counts up through it, used to shape the fade in/out. */
    eclipseActive: 0,
    /** Souls banked by El Coleccionista de Almas, 0..10 — the 10th detonates the room. */
    soulCount: 0,
    /** Re-rolled every 15s by El Bufón: independent multipliers on damage/fire-rate/speed. */
    jesterFactors: { damage: 1, fireRate: 1, speed: 1, timer: 0 },
    rerollsLeft: 0,
    transition: 0,
    /** How long the jump in progress runs in total, so its progress can be read as 0..1. */
    transitionTotal: 0,
    /** A jump to a whole new floor rather than the next room — longer, and announced louder. */
    warpFloorJump: false,
    /** Whether the room behind the streaks has already been swapped this jump. */
    warpSwapped: false,
    /**
     * `""` outside a jump, `"orb"` while the room-clear reward's jump is running. Only the
     * orb jump ever sets this — a door or floor jump is a single fire-and-forget arc and
     * never needs to be told apart from "no jump" once it is under way.
     */
    warpMode: "",
    /**
     * Which leg of an orb jump is running: `""` outside one, `"gather"` while the ship steers
     * itself to the arena's centre, `"accel"` while it spools up from there, `"cruise"` while
     * it holds at peak waiting on the player's choice, `"decel"` while it settles into the new
     * room. See `warpIntensity()` in scene.js for how each leg reads — `"gather"` deliberately
     * reads as 0 (ordinary flight), since nothing warp-like has started yet.
     */
    warpPhase: "",
    /** Seconds spent in the "gather" leg so far — see `ORB_GATHER_MAX_TIME`'s own comment. */
    warpGatherTimer: 0,
    /** True while a choice is pending. Freezes the simulation, EXCEPT during an orb jump's
     * cruise leg — see `updateRun()`, which checks `warpMode` before this. */
    awaitingChoice: false,
    /**
     * Whether the pending choice came from the room-clear reward orb, rather than a shop or
     * treasure pedestal. The orb is the room's one and only decision, so picking it settles
     * the jump that has been holding at cruise since the orb was collected — no door to walk
     * to afterward. A pedestal choice leaves this false, since a shop or treasure room can
     * still have other pedestals worth a look before the player is actually done with it.
     */
    choiceFromOrb: false,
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
  // Only every other qualifying combat-type clear (regular, élite or themed/rescue) pays out
  // an ability choice — a full clear was landing around 30 abilities by the final boss, strong
  // enough that the last floors stopped being a real fight. Halving it was tried once before
  // and reverted for slowing the run down "without making it harder" — but that read was on
  // the wrong axis: the goal here isn't difficulty pacing, it's capping how strong a finished
  // build gets. `rewardClears` counts every eligible clear regardless of whether it paid out,
  // so the skip pattern stays exactly 1-in-2 no matter how a run's floors are laid out.
  //
  // There is no walkable orb for this any more. Reaching for it used to be the whole
  // interaction, but a combat/elite clear has exactly one decision in it — unlike a shop or
  // treasure room, which can hold several — so making the player fly over to fetch it added
  // a beat of busywork ahead of a jump that was about to happen anyway. It is granted the
  // instant the last enemy dies, and the ship glides itself to the arena's centre to start
  // the jump from, rather than from wherever the fight happened to end.
  on(EVENTS.CLEAR_ROOM, () => {
    const room = run.room;
    if (!room) return;
    const rewardEligible = room.type === "combat" || room.type === "elite";
    if (!rewardEligible) return;

    // The rescue cruiser used to leave its reward orb behind as it flew off; there is no orb
    // to leave any more, but it still has to actually leave, so that trigger moves here.
    const cruiser = room.cruiser;
    if (cruiser && cruiser.alive) {
      cruiser.departing = true;
      cruiser.departTimer = CRUISER_DEPART_DURATION;
    }

    // Whatever coins and heals are still scattered from the fight are swept up right now —
    // there is nothing left in the room worth walking back for once the ship starts gliding
    // to the centre.
    collectGroundLoot();

    run.rewardClears++;
    if (run.rewardClears % 2 !== 0) {
      // The off-clear: no choice, no jump — the ordinary exit door (still opened by
      // clearRoom()) is the fallback, exactly as if this were a pedestal room.
      return;
    }

    // Rolled inline rather than through offerChoice(): whether an orb jump launches at all
    // depends on whether there is actually anything left to offer, so that has to be known
    // before the jump — not discovered after gliding into one that turns out to have nothing
    // at the other end of it.
    const options = rollChoices(run, undefined, "", true);
    if (options.length === 0) {
      // Everything is already owned. No choice, no jump — the ordinary exit door (still
      // opened by clearRoom()) is the fallback, exactly as if this were a pedestal room.
      return;
    }
    run.pendingChoices = options;
    run.choiceFromOrb = true;
    beginOrbTransition(run);
  });
  on(EVENTS.ABILITY_ORB, () => {
    // Only ever reached by the tutorial now, through its own dropAbilityOrb() call below — a
    // real combat/elite room's reward is granted directly by the CLEAR_ROOM handler above,
    // with no pickup involved any more. This stays a plain freezing choice rather than the
    // orb-jump cinematic: the tutorial is still mid-fight when this fires, not between
    // rooms, and launching a room jump here would hijack its own state machine.
    if (run.room) run.room.abilityOrbPending = false;
    offerChoice(run);
  });
  on(EVENTS.ALLY_CALL, () => triggerAllySquad(run));
  on(EVENTS.CRUISER_CALL, () => triggerCruiserSupport(run));

  // The three chaotic abilities that trigger off a kill, all in one listener rather than
  // three: each checks its own flag first, so owning none of them costs nothing here.
  on(EVENTS.KILL, ({ x, y }) => {
    const s = run.player.stats;

    // Intercambio de almas: the player and a random living enemy trade places outright.
    if (s.soulSwapChance > 0 && enemies.count > 0 && run.rng.next() < s.soulSwapChance) {
      const target = enemies.items[run.rng.int(0, enemies.count - 1)];
      const px = run.player.x;
      const py = run.player.y;
      run.player.x = target.x;
      run.player.y = target.y;
      target.x = px;
      target.y = py;
    }

    // Parásito: a short-lived turret left behind at the kill site.
    if (s.parasiteChance > 0 && run.rng.next() < s.parasiteChance) {
      run.summons.parasites.push({ x, y, life: 2, cooldown: 0 });
    }

    // El coleccionista de almas: every 10th kill it collects detonates the room.
    if (s.soulCollector) {
      run.soulCount++;
      if (run.soulCount >= 10) {
        run.soulCount = 0;
        explode(run, run.player.x, run.player.y, 9999, 99999);
      }
    }
  });

  // Boss orbs are the whole win condition of a boss room now: shooting only drives the boss
  // through its phases, and each phase sheds one of these. Collecting the full set does not
  // call the strike wing in immediately — the full set gets a beat to actually be seen first
  // (see `bossVictoryPhase`), orbiting the ship the collected orbs have been reduced to a
  // bare number, and only once that beat is over does the wing that actually finishes the
  // boss arrive.
  on(EVENTS.BOSS_ORB, () => {
    const boss = run.room?.boss;
    if (!boss || boss.dead) return;
    run.bossOrbs++;
    const required = BOSSES[boss.id]?.orbsRequired ?? boss.phaseCount;
    if (run.bossOrbs >= required) {
      run.bossVictoryPhase = "orbit";
      run.bossVictoryTimer = BOSS_ORBIT_HOLD_TIME;
    }
  });
  // Once the strike wing has actually flown clear of the arena, the boss room is done in
  // every sense — the jump to the next floor launches itself right here, the same way a
  // combat/elite clear's does, rather than waiting for the player to walk to a door that no
  // longer has anything drawn where it stands.
  on(EVENTS.BOSS_STRIKE_COMPLETE, () => {
    // Same sweep the combat/elite path runs before its own auto-launch: whatever gold or
    // healing is still on the ground from the fight is credited now, not silently deleted by
    // beginTransition()'s own pickup clear a moment later. That "left behind" rule is for a
    // door the player chose not to walk back for (a shop, a treasure room) — a boss room's
    // launch is automatic the same way a combat/elite clear's is, so it gets the same credit,
    // not the same loss.
    collectGroundLoot();
    beginTransition(run);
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
    // The tutorial's own script: every kill during its "kill" phase counts toward the ten
    // it asks for, and frees up the next single spawn.
    if (run.tutorial && run.tutorialState?.phase === "kill") {
      run.tutorialState.kills++;
      run.tutorialState.enemyAlive = false;
    }
  });

  run.forceRoomType = forceRoomType;
  run.forceRoomVariant = forceRoomVariant;
  run.forceEnemyId = forceEnemyId;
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
 * Drops the violet orb that stands in for a room's reward — the tutorial's own teaching
 * moment ("Recoge la mejora"), and the only place this still happens. A real combat/elite
 * room grants its reward directly from the `CLEAR_ROOM` handler above, with no pickup at
 * all; the tutorial keeps the physical orb on purpose, since reaching for it is the thing it
 * is demonstrating.
 * @param {Run} run
 */
function dropAbilityOrb(run) {
  if (!run.room) return;
  run.room.abilityOrbPending = true;
  const center = arenaCenter();
  dropPickup("ability", center.x, center.y, 0, run.rng.next);
}

/**
 * Rolls the reward for a shop or treasure pedestal and freezes the run until it is taken.
 *
 * Not used by the room-clear reward orb any more — see the `ABILITY_ORB` handler below,
 * which rolls its own choice inline because it has to know whether one exists *before*
 * deciding whether to launch the orb jump at all.
 * @param {Run} run
 * @param {string} [minRarity]
 */
function offerChoice(run, minRarity = "") {
  if (run.over) return;
  const options = rollChoices(run, undefined, minRarity, true);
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
    case "heal": {
      // The merged treasure/rest room: taking the ability pedestal locks the healing one and
      // vice versa, the same one-pick-among-several pattern the shop already uses below.
      const takenOther = run.room?.pedestals.some(
        (p) => (p.kind === "heal" || p.kind === "ability") && p.taken,
      );
      if (takenOther) return false;
      if (run.gold < item.cost) return false;
      return run.player.health < run.player.stats.maxHealth;
    }
    case "ability": {
      const takenOther = run.room?.pedestals.some(
        (p) => (p.kind === "heal" || p.kind === "ability") && p.taken,
      );
      if (takenOther) return false;
      return run.gold >= item.cost;
    }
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
      run.gold -= item.cost;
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
      run.gold -= item.cost;
      offerChoice(run);
      break;
    case "altar": {
      run.altarDebt += item.healthCost;
      recalcStats(run.player, run.acquired, run.metaLevels, run.classId, run.altarDebt, run.curseDebt);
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
  run.pendingChoices = rollChoices(run, undefined, "", true);
  return true;
}

/** @typedef {ReturnType<typeof createRun>} Run */

/**
 * A quiet difficulty nudge for the room about to be built, from how close the current floor
 * has already brought the player to death — never touches enemy health or damage (already
 * tuned by the floor's own scale), only how many show up. Kept to a narrow band on purpose:
 * this is meant to catch a run that a rough opening would otherwise doom, never to punish a
 * good one — a healthy run always sees exactly the room the floor always had, uphill or not.
 * @param {Run} run @returns {number}
 */
function waveScaleFor(run) {
  const worst = run.minHealthThisFloor;
  if (worst < 0.25) return 0.88;
  if (worst < 0.5) return 0.94;
  return 1;
}

/** Builds the room at the run's current position and places the player in it. */
function enterRoom(run) {
  const floor = getFloor(run.floorIndex);
  const type = run.plan[run.roomIndex] ?? "combat";
  run.room = createRoom(
    floor, run.roomIndex, type, run.rng, run.forceRoomVariant, waveScaleFor(run), run.forceEnemyId,
  );
  // Orbs belong to the boss room that shed them, not to the run: they never carry over.
  run.bossOrbs = 0;
  // Multiverso's forbidden pick is deliberately a 1-room high: whatever room it was taken in.
  run.forbiddenDamageMult = 1;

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
  // Wingmen and heavy ordnance are per-room, not per-run: a fresh escort drops in and every
  // rocket, mine and beam left over from the last fight is cleared out with the room.
  deployCompanions(run.summons, run.player.stats);
  clearArsenal(run.arsenal);
  emit(EVENTS.ENTER_ROOM, { run, room: run.room });
}

/**
 * Builds the tutorial's own room entirely by hand, deliberately not going through
 * `createRoom()` — that function's normal wave scheduler and mothership roll are exactly what
 * used to leak a whole crowd of enemies into what was supposed to be a one-at-a-time fight.
 * This has just enough shape for the renderer and HUD (which both read a normal Room) and
 * nothing that could ever schedule a spawn on its own; `updateTutorial()` is the only thing
 * that ever adds an enemy to it.
 * @param {import('../data/floors.js').FloorData} floor
 * @returns {import('./room.js').Room}
 */
function createTutorialRoom(floor) {
  return /** @type {any} */ ({
    floor,
    roomIndex: 0,
    type: "combat",
    doors: [],
    exit: {
      id: "exit",
      side: "top",
      x: arena.left + arena.width * 0.5,
      y: arena.top + 70,
      color: "#5dffa0",
      open: false,
      isExit: true,
    },
    boss: null,
    pedestals: [],
    state: "fighting",
    waveCount: 0,
    waveIndex: 0,
    waveSize: 0,
    pending: [],
    startDelay: 0,
    alarmTime: 0,
    alarmDuration: 0,
    patternName: "",
    special: false,
    specialEnemyId: "",
    mothershipSpawns: [],
    // The tutorial keeps the main menu's own track playing rather than switching to a combat
    // one — it's still the calm, unpressured lead-in the menu already set the tone with.
    track: MUSIC.mainMenuTrack,
    abilityOrbPending: false,
    rescue: false,
    cruiser: null,
  });
}

/**
 * Swaps the just-entered real floor 1, room 1 for the tutorial's own hand-built room instead
 * — called right after `createRun()`, so everything else about the run (stats, seed, summons)
 * is already set up normally. Clearing this room later hands the player the real room 1 it
 * temporarily replaced (see `advance()`).
 * @param {Run} run
 */
export function enterTutorial(run) {
  run.tutorial = true;
  clearEnemies();
  run.room = createTutorialRoom(getFloor(run.floorIndex));
  const center = arenaCenter();
  run.player.x = center.x;
  run.player.y = center.y * 1.15;
  run.player.prevX = run.player.x;
  run.player.prevY = run.player.y;
  setBpm(run.room.track.bpm);

  run.tutorialBaseAcquired = run.acquired.map((entry) => ({ ...entry }));
  run.tutorialState = {
    phase: "move",
    startX: run.player.x,
    startY: run.player.y,
    kills: 0,
    enemyAlive: false,
    pickupGiven: false,
  };

  emit(EVENTS.ENTER_ROOM, { run, room: run.room });
}

/** How far the player has to actually move before the tutorial calls "move" learned. */
const TUTORIAL_MOVE_DISTANCE = 40;
/** Enemies killed before the run is handed off to the real floor 1. */
const TUTORIAL_TOTAL_KILLS = 10;
/** The one practice pickup arrives here, halfway through. */
const TUTORIAL_HALFWAY_KILLS = 5;

/**
 * Advances the tutorial's own script instead of the normal wave scheduler: move, then kill
 * one enemy at a time (never more than one alive, so it never reads as difficult), a pickup
 * at the halfway point, then the rest, then the exit opens.
 * @param {Run} run
 * @param {number} dt
 */
function updateTutorial(run, dt) {
  const s = run.tutorialState;
  const room = run.room;
  if (!s || !room) return;

  if (s.phase === "move") {
    const dx = run.player.x - s.startX;
    const dy = run.player.y - s.startY;
    if (Math.hypot(dx, dy) > TUTORIAL_MOVE_DISTANCE) s.phase = "kill";
    return;
  }

  if (s.phase === "kill") {
    if (s.enemyAlive) return;
    if (s.kills >= TUTORIAL_TOTAL_KILLS) {
      s.phase = "done";
      room.state = "cleared";
      room.exit.open = true;
      for (const door of room.doors) door.open = true;
      return;
    }
    // A flag rather than `kills === TUTORIAL_HALFWAY_KILLS`: once collected, this phase
    // returns to "kill" with `kills` still sitting at 5, and an equality check would fire
    // again on the very next frame — dropping another orb before the 6th enemy ever spawned,
    // over and over, which is exactly what used to read as upgrades never stopping.
    if (!s.pickupGiven && s.kills >= TUTORIAL_HALFWAY_KILLS) {
      s.phase = "collect";
      s.pickupGiven = true;
      dropAbilityOrb(run);
      return;
    }
    const center = arenaCenter();
    spawnEnemy("chaser", center.x, center.y - 220, 1);
    s.enemyAlive = true;
    return;
  }

  if (s.phase === "collect" && !room.abilityOrbPending) {
    s.phase = "kill";
  }
}

/** Gold price of an ability, by rarity, before discounts. */
const SHOP_PRICES = { common: 52, rare: 96, epic: 164, legendary: 280 };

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
      item.label = "CURACION";
      item.rarity = "common";
      item.cost = Math.round(60 * depth * discount);
      continue;
    }

    item.abilityId = ability.id;
    item.label = ability.name;
    item.rarity = ability.rarity;
    item.cost = Math.round((SHOP_PRICES[ability.rarity] ?? 30) * depth * discount);
  }
}

/** Mine detonation damage. Punishing enough to matter, not a one-shot. */
const MINE_DAMAGE = 18;
/** Distance at which a mine goes off, in addition to its own radius. */
const MINE_TRIGGER_MARGIN = 14;

/**
 * Detonates any mine the player walks into: one hit each, then it is gone for the rest of
 * the room, so backtracking through an already-cleared lane never punishes twice.
 * @param {Run} run
 * @param {number} dt
 */
function updateMinefield(run, dt) {
  const room = run.room;
  if (!room) return;
  const player = run.player;
  for (let i = room.mines.length - 1; i >= 0; i--) {
    const mine = room.mines[i];
    const dx = player.x - mine.x;
    const dy = player.y - mine.y;
    const trigger = mine.radius + MINE_TRIGGER_MARGIN;
    if (dx * dx + dy * dy > trigger * trigger) continue;
    room.mines.splice(i, 1);
    hurtPlayer(run, MINE_DAMAGE, mine.x, mine.y);
    emit(EVENTS.MINE_DETONATE, { x: mine.x, y: mine.y });
  }
}

/** How often Eclipse triggers, and how long the blackout itself lasts. */
const ECLIPSE_INTERVAL = 15;
const ECLIPSE_DURATION = 1;
/** How often El Bufón reshuffles its three multipliers. */
const JESTER_INTERVAL = 15;

/**
 * Advances every "chaotic" ability that runs on its own clock rather than a per-shot or
 * per-kill check — Maldición Generosa, El Precio de la Ira, El Bufón and Eclipse. Grouped here,
 * away from the main simulation step, since none of the four have anything to do with each
 * other beyond all being flag-gated oddities.
 * @param {Run} run @param {number} dt
 */
function updateChaoticAbilities(run, dt) {
  const s = run.player.stats;

  // Maldición generosa: a small, permanent bite out of max health every second, banked in
  // curseDebt so a later ability pick (which rebuilds stats from scratch) doesn't refund it —
  // see recalcStats(). The live stat is also shaved immediately, so the drain reads in real
  // time instead of only showing up at the next pick.
  if (s.generousCurse) {
    run.curseDebt += dt;
    run.player.stats.maxHealth = Math.max(20, run.player.stats.maxHealth - dt);
    run.player.health = Math.min(run.player.health, run.player.stats.maxHealth);
  }

  // El precio de la ira: size and damage both grow with this run's total kill count. Written
  // directly to the live stat every frame rather than through recalcStats, the same trick the
  // curse above uses — it just gets overwritten back to this value next frame regardless of
  // what else touches stats.size in between.
  if (s.angerGrowth) {
    run.player.stats.size = PLAYER_BASE.size * (1 + Math.min(1.6, run.kills * 0.0035));
  }

  // El bufón: reshuffles damage/fire-rate/speed multipliers between each other every 15s,
  // three random shares of the same fixed total of 3 — so the average build strength never
  // changes, only which stat is currently carrying it.
  if (s.jesterShuffle) {
    run.jesterFactors.timer += dt;
    if (run.jesterFactors.timer >= JESTER_INTERVAL) {
      run.jesterFactors.timer = 0;
      const a = run.rng.next();
      const b = run.rng.next() * (1 - a);
      const c = 1 - a - b;
      run.jesterFactors.damage = a * 3;
      run.jesterFactors.fireRate = b * 3;
      run.jesterFactors.speed = c * 3;
    }
  }
  // Read every frame regardless of the timer, so player.js always has a value to multiply by.
  run.player.jesterSpeedMult = s.jesterShuffle ? run.jesterFactors.speed : 1;

  // Eclipse: a total blackout every 15s, ~1s long. eclipseActive is 0 while off and the
  // elapsed time within the blackout while on — see drawEclipseOverlay() in scene.js for the
  // fade this drives, and combat.js for the guaranteed-crit window it opens.
  if (s.eclipseBlackout) {
    if (run.eclipseActive > 0) {
      run.eclipseActive += dt;
      if (run.eclipseActive >= ECLIPSE_DURATION) {
        run.eclipseActive = 0;
        run.eclipseTimer = 0;
      }
    } else {
      run.eclipseTimer += dt;
      if (run.eclipseTimer >= ECLIPSE_INTERVAL) run.eclipseActive = dt;
    }
  }
}

/**
 * Advances the run by one fixed step.
 * @param {Run} run
 * @param {number} dt
 */
export function updateRun(run, dt) {
  if (run.over) return;

  // An orb jump takes priority over the choice freeze below, not just over ordinary
  // simulation: its whole point is that the choice screen rides through it rather than
  // stopping it, so `awaitingChoice` becoming true partway through must not halt anything
  // here. `updateOrbWarp()` owns the choice-pending period itself (the "cruise" leg).
  if (run.warpMode === "orb") {
    updateOrbWarp(run, dt);
    return;
  }

  // A run waiting on a shop/treasure pedestal choice, or mid a door/floor transition, does
  // not simulate.
  if (run.awaitingChoice) return;

  if (run.transition > 0) {
    updateWarp(run, dt);
    return;
  }

  // The musical clock advances with the simulation, before anything reads it. The audio
  // position is supplied by the presentation layer and is absent in the QA simulator, which
  // is exactly why the clock can drive gameplay without breaking determinism.
  updateRhythm(dt, run.audioPosition?.());

  const healthRatio = run.player.health / run.player.stats.maxHealth;
  if (healthRatio < run.minHealthThisFloor) run.minHealthThisFloor = healthRatio;

  run.time += dt;
  run.player.auraSlow = temporalAuraSlow(run.player.x, run.player.y);
  updatePlayer(run.player, dt, autoTarget(run));

  // The boss holds still through its own "3, 2, 1, BOSS FIGHT" intro — it does not act until
  // that line has actually finished. Acts before the room checks whether it is dead the rest
  // of the time, so a killing blow resolves in the same step it lands.
  if (run.room?.boss) {
    if (run.room.bossIntroTime > 0) run.room.bossIntroTime = Math.max(0, run.room.bossIntroTime - dt);
    else updateBoss(run.room.boss, run, dt);
  }
  if (run.tutorial) updateTutorial(run, dt);
  else if (run.room) updateRoom(run.room, run.rng, dt);

  // Minefield rooms carry no wave state at all — the only hazard is walking into a mine, so
  // that check lives here rather than in updateRoom (which never runs for a "cleared" room).
  if (run.room?.minefield) updateMinefield(run, dt);

  // Enemies read the player's position after it has moved this step, so they never chase
  // a stale target. Dashers are scheduled first, so a newly-picked dasher's overlay is
  // already in place by the time updateEnemies() decides whether to run its normal
  // behaviour or its dash burst this step.
  updateDashers(run.player, run.floorIndex, run.rng, dt);
  updateEnemies(run.player, dt);
  updateMissiles(run, dt);
  updateAsteroids(run.rng, dt, run.room?.boss ?? null);
  updateCruiser(run, dt);
  updateAllySquad(run, dt);
  if (run.bossVictoryPhase === "orbit") {
    run.bossVictoryTimer -= dt;
    if (run.bossVictoryTimer <= 0) {
      run.bossVictoryPhase = "";
      triggerBossStrike(run);
    }
  }
  updateChaoticAbilities(run, dt);
  updateAutoFire(run, dt);
  updateSummons(run, dt);
  updateArsenal(run, dt);
  run.kills += updateCombat(run, dt);
  updatePickups(run, dt);
  usePedestal(run);

  emit(EVENTS.TICK, { run, dt });

  if (run.player.health <= 0) {
    run.over = true;
    emit(EVENTS.DEATH, { run });
    return;
  }

  // Standing in the open exit begins the transition to the next room. A combat/elite clear
  // with anything left to offer never reaches this any more — its own `CLEAR_ROOM` handler
  // launches the orb jump directly, well before the player could ever reach this door. What
  // is left for this to catch: a shop/treasure/altar room's door, the rare combat/elite room
  // where every ability is already owned (see that handler's own early return), and the
  // tutorial's `abilityOrbPending` gate, which still holds this door shut until its own
  // physical orb is collected.
  if (run.room && !run.room.abilityOrbPending && isPlayerAtExit(run.room, run.player)) {
    beginTransition(run);
  }
}

/**
 * How far through the current jump the run is, 0 at the exit and 1 on arrival.
 * @param {Run} run
 */
export function warpProgress(run) {
  if (run.transition <= 0 || run.transitionTotal <= 0) return 0;
  return Math.min(1, Math.max(0, 1 - run.transition / run.transitionTotal));
}

/**
 * Advances a jump by one step.
 *
 * Deliberately a *reduced* simulation rather than a frozen one. The old transition stopped
 * the world entirely for its whole length, which is what made a room change read as a screen
 * swap: nothing the player did mattered for that beat. Here they keep the stick, keep their
 * momentum, and keep collecting — the jump is part of the run, not an interruption in it.
 * @param {Run} run @param {number} dt
 */
function updateWarp(run, dt) {
  run.transition -= dt;
  run.time += dt;

  // Steering only: no auto-target to walk toward, since there is nothing to walk to and the
  // autopilot would fight the player for the stick.
  updatePlayer(run.player, dt, null);
  // A small ally sweep (the asteroid-orb favour) can still be mid-exit when the jump starts
  // — without this it simply stopped being updated the instant the jump began and sat
  // frozen on screen for the jump's whole length, since nothing else was moving it. It has
  // to finish leaving on its own like it always does, jump or no jump.
  updateAllySquad(run, dt);

  // The system change happens at peak speed, behind the densest part of the streak field.
  // Doing it here rather than at the end is the whole trick: by the time the streaks thin
  // out, the new world is already there and was never seen to appear.
  if (!run.warpSwapped && warpProgress(run) >= 0.5) {
    run.warpSwapped = true;
    // The ship does not get teleported back to the middle of the new room mid-flight — it
    // carries its own lateral position across, which is what keeps the move continuous.
    const keepX = run.player.x;
    const keepVX = run.player.velocityX;
    advance(run);
    run.player.x = keepX;
    run.player.prevX = keepX;
    run.player.velocityX = keepVX;
  }

  updatePickups(run, dt);

  if (run.transition <= 0) {
    run.transition = 0;
    run.warpSwapped = false;
    run.warpFloorJump = false;
    clearPickups();
  }
}

/**
 * Advances an orb jump by one step. See `beginOrbTransition()` for why this cannot be the
 * same simple countdown `updateWarp()` runs — the middle leg has no fixed length.
 * @param {Run} run @param {number} dt
 */
function updateOrbWarp(run, dt) {
  run.time += dt;

  // The ship steers itself to the arena's centre before the jump proper starts, rather than
  // launching from wherever the last enemy happened to die — a jump that visibly starts from
  // the same spot every time reads as a real departure point, not just wherever the fight
  // stopped. No warp effects run yet; this still looks like ordinary flight.
  if (run.warpPhase === "gather") {
    run.warpGatherTimer += dt;
    const center = arenaCenter();
    const distance = Math.hypot(center.x - run.player.x, center.y - run.player.y);
    updatePlayer(run.player, dt, distance > 2 ? center : null);
    // Same reasoning as updateWarp()'s own call to this: a small ally sweep still finishing
    // its exit must not freeze the instant an orb jump's gather leg starts.
    updateAllySquad(run, dt);
    if (distance < 6 || run.warpGatherTimer > ORB_GATHER_MAX_TIME) {
      run.warpPhase = "accel";
      run.transitionTotal = ORB_ACCEL_TIME;
      run.transition = ORB_ACCEL_TIME;
    }
    updatePickups(run, dt);
    return;
  }

  updatePlayer(run.player, dt, null);
  updateAllySquad(run, dt);

  if (run.warpPhase === "accel") {
    run.transition -= dt;
    if (run.transition <= 0) {
      run.transition = 0;
      run.warpPhase = "cruise";
      // The choice screen only actually appears once cruise is reached — see main.js's
      // presentChoice(), which reads this flag exactly the way it already does for a
      // pedestal choice, and only differs in that it does *not* freeze anything while this
      // particular flag is what triggered it.
      run.awaitingChoice = true;
    }
  } else if (run.warpPhase === "decel") {
    run.transition -= dt;
    if (run.transition <= 0) {
      run.transition = 0;
      run.warpMode = "";
      run.warpPhase = "";
      run.warpSwapped = false;
      run.warpFloorJump = false;
      // Same reasoning as updateWarp()'s own end-of-jump clear: any salvage still uncaught
      // when decel finishes is lost, not inherited by the room it lands in.
      clearPickups();
    }
  }
  // "cruise" has nothing to advance: it holds at peak indefinitely, ended only by
  // endOrbCruise() from the outside once chooseAbility() runs.

  updatePickups(run, dt);
}

/**
 * Launches the jump to the next room from a player physically standing in the open exit — a
 * shop, treasure or altar room (where several pedestals can still be worth a look before
 * leaving is final), or the rare combat/elite room with nothing left to offer.
 *
 * This is the single fire-and-forget arc: no pause waits inside it. The orb-triggered jump
 * below is a different shape entirely, for a different reason — see its own comment.
 * @param {Run} run
 */
function beginTransition(run) {
  // Whether this jump leaves the floor entirely has to be decided here, before `advance()`
  // moves the counters, because it sets how long the jump runs for.
  run.warpFloorJump = run.roomIndex + 1 >= run.plan.length;
  run.transitionTotal = run.warpFloorJump ? FLOOR_TRANSITION_TIME : TRANSITION_TIME;
  run.transition = run.transitionTotal;
  run.warpSwapped = false;
  clearProjectiles();
  // The old room's scenery has to actually go, not just sit frozen on screen until the room
  // itself swaps at the midpoint — an asteroid, a coin still sitting there uncollected, or an
  // escort that isn't moving because updateSummons() does not run mid-jump, all read as
  // following the ship rather than being left behind if they are still visible when it
  // leaves. Any gold still on the ground here is genuinely lost, not banked — this is the
  // door-triggered jump, and whatever was not picked up before reaching the door was the
  // player's to grab and wasn't. The escorts due at the *next* room are deployed fresh once
  // it actually arrives (see enterRoom()), so clearing them here costs nothing they were
  // owed.
  resetAsteroids();
  clearPickups();
  run.summons.companions.length = 0;
  emit(EVENTS.ROOM_TRANSITION, { floorJump: run.warpFloorJump });
}

/**
 * Launches the jump a combat/elite room's reward starts the instant the room clears.
 *
 * Unlike `beginTransition()`, this one cannot be a single arc: the player's choice sits in
 * the middle of it, and how long *that* takes is entirely up to them. So it steers to the
 * arena's centre, spools up to cruise, holds there, and only starts settling once
 * `endOrbCruise()` is told the choice is made — see `updateOrbWarp()` for the four legs this
 * drives, and `warpIntensity()` in scene.js for how each one actually looks.
 *
 * Always a room-to-room jump, never a floor jump: a combat/elite room, which is the only
 * kind that ever calls this, is never the last slot in a floor's plan (the boss room always
 * is), so there is nothing to decide there the way `beginTransition()` has to.
 * @param {Run} run
 */
function beginOrbTransition(run) {
  run.warpMode = "orb";
  run.warpPhase = "gather";
  run.warpGatherTimer = 0;
  run.transitionTotal = 0;
  run.transition = 0;
  run.warpFloorJump = false;
  run.warpSwapped = false;
  clearProjectiles();
  // Same reasoning as beginTransition()'s own call to this: the room being left has to
  // actually clear out the instant the ship starts gliding away, not linger through the
  // whole jump waiting for the later room-swap — EXCEPT pickups: collectGroundLoot() already
  // marked any leftover gold/heal/allyCall `swept` right before this was called, and they
  // need to stay alive and flying toward the player for the rest of the jump so updatePickups()
  // can actually credit them. Clearing them here would erase them the instant they were
  // marked, before they ever got a chance to visibly arrive — exactly the "vanishes without
  // being collected" bug this whole swept mechanism exists to avoid.
  resetAsteroids();
  run.summons.companions.length = 0;
  emit(EVENTS.ROOM_TRANSITION, { floorJump: false });
}

/**
 * Ends an orb jump's cruise leg once the player has made their choice: swaps the room right
 * away — hidden behind the still-maximal blur of cruise, the same trick a generic jump plays
 * at its own midpoint — and starts the deceleration leg that actually lands the player in it.
 * Called from `chooseAbility()`.
 * @param {Run} run
 */
function endOrbCruise(run) {
  const keepX = run.player.x;
  const keepVX = run.player.velocityX;
  advance(run);
  run.player.x = keepX;
  run.player.prevX = keepX;
  run.player.velocityX = keepVX;
  run.warpSwapped = true;

  run.warpPhase = "decel";
  run.transitionTotal = ORB_DECEL_TIME;
  run.transition = ORB_DECEL_TIME;
}

/** Moves to the next room, or the next floor, or ends the game in victory. */
function advance(run) {
  // The tutorial's one room isn't actually a counted room in the plan — clearing it discards
  // itself and drops the player into the real floor 1, room 1, exactly as if they had just
  // pressed play. Rewinding to -1 lets the increment just below do that landing for free.
  if (run.tutorial) {
    run.tutorial = false;
    run.tutorialState = null;
    run.roomIndex = -1;
    // The practice pickup at the tutorial's halfway point taught the choice screen, but it
    // was never meant to carry into the real run — stripped back to whatever the class
    // started with, and the stat sheet recalculated to match.
    run.acquired = run.tutorialBaseAcquired;
    recalcStats(run.player, run.acquired, run.metaLevels, run.classId, 0);
    run.player.health = run.player.stats.maxHealth;
    run.player.shield = run.player.stats.shieldMax;
    syncSummons(run.summons, run.player.stats);
  }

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
    run.minHealthThisFloor = 1;
    run.plan = applyForcedType(run, generateFloorPlan(run.rng, run.floorIndex));
    // A whole floor just ended, not just a room — the presentation layer marks that with a
    // beat of silence before the next floor's track picks up.
    emit(EVENTS.FLOOR_CLEAR, { floorIndex: run.floorIndex });
  }

  enterRoom(run);
}

/**
 * Applies a chosen ability and resyncs everything derived from the stat sheet.
 *
 * When the choice came from the room's reward orb, the jump has been holding at cruise since
 * the orb was picked up (see `beginOrbTransition()`) — the room has nothing left to offer, so
 * this is the moment that ends the hold and starts the landing. A pedestal-bought ability
 * (shop, treasure, altar) leaves `choiceFromOrb` false and still waits at the door, since
 * those rooms can have more than one thing worth doing before leaving is final.
 * @param {Run} run
 * @param {string} abilityId
 */
export function chooseAbility(run, abilityId) {
  // Multiverso's forbidden pick is never a real ability: it applies its own buff directly and
  // is not added to run.acquired, so recalcStats() never sees it and there is nothing to undo
  // beyond resetting the multiplier — which enterRoom() already does the instant this room ends.
  if (abilityId === FORBIDDEN_CHOICE.id) {
    run.forbiddenDamageMult = FORBIDDEN_DAMAGE_MULT;
  } else {
    grantAbility(run, abilityId);
  }
  run.pendingChoices = [];
  run.awaitingChoice = false;

  if (run.choiceFromOrb) {
    run.choiceFromOrb = false;
    endOrbCruise(run);
  }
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
