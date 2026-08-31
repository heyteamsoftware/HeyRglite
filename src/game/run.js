/**
 * A run: everything that lives and dies with one expedition.
 *
 * The run owns the floor sequence, the current room, the player and their build. It is the
 * only place that decides when the game advances, so transitions have one implementation.
 */

import { Rng } from "../core/rng.js";
import { input } from "../core/input.js";
import { lerp } from "../core/math.js";
import { createCometState, scheduleComet, updateComet } from "./comet.js";
import {
  shouldInterceptForBountyHunter,
  beginBountyWarp,
  armBountyEncounter,
  spawnBountyHunterShip,
  bountyHunterStillPresent,
  resolveBountyEncounter,
  getBountyHunter,
  pickBountyTriggerRoomIndex,
  BOUNTY_RESTING_FY,
} from "./bountyhunter.js";
import { clearListeners, emit, on, EVENTS } from "../core/events.js";
import { createPlayer, updatePlayer } from "./player.js";
import {
  updateAutoFire,
  updateCombat,
  hurtPlayer,
  updateVortices,
  resetVortices,
  dischargeSouls,
  SOUL_ORBIT_MAX,
} from "./combat.js";
import { updateBoss, BOSSES } from "./bosses.js";
import { clearProjectiles } from "./projectiles.js";
import {
  clearEnemies,
  updateEnemies,
  updateDashers,
  resetDashers,
  setReinforcementsPending,
  spawnEnemy,
  temporalAuraSlow,
  enemies,
  applyKnockback,
  damageEnemy,
} from "./enemies.js";
import { updateMissiles, resetMissiles } from "./missiles.js";
import { updateAsteroids, resetAsteroids, asteroids } from "./asteroids.js";
import { resetAsteroidField } from "./asteroidfield.js";
import { updateCruiser, CRUISER_DEPART_DURATION, triggerCruiserSupport } from "./cruiser.js";
import { createAllySquad, triggerAllySquad, updateAllySquad } from "./allies.js";
import { createGirlfriend, updateGirlfriend, followGirlfriendThroughWarp } from "./girlfriend.js";
import { createMedicShip, triggerMedicShip, updateMedicShip } from "./medicship.js";
import { createRoom, updateRoom, isPlayerAtExit, ELITE_ENEMY_IDS } from "./room.js";
import { createWavesArena, updateWavesMode, WAVES_MODE_ROOM_INDEX } from "./wavesmode.js";
import { generateFloorPlan, getFloor, FLOOR_COUNT } from "./floor.js";
import { arena, arenaCenter, confine } from "./arena.js";
import {
  recalcStats,
  acquireAbility,
  rollChoices,
  abilityLevelName,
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
import { clearEffects } from "../render/effects.js";
import { BOSS_DEFEAT_SEQUENCE_DELAY } from "./feedback.js";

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
 * How far above the arena's own top edge the ship climbs on its way out — clear of the whole
 * HUD strip (ROOM.marginTop, 96 units) plus a real buffer, so it actually leaves the visible
 * frame instead of settling underneath the HUD's own beat bar and counters.
 */
const WARP_EXIT_MARGIN = 150;
/** How far below the arena's bottom edge the ship starts from on its way back in — this one
 * has nothing else down there to clip through, so it can be generous. */
const WARP_ENTRY_MARGIN = 90;

/** Smoothstep: eases both ends of a 0..1 range, so the fly-out/fly-in never starts or stops
 * on a hard edge. @param {number} t */
function easeInOut(t) {
  return t * t * (3 - 2 * t);
}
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
/** The elite room's own archetype spawn — a tougher fight than the room's usual wave, so its
 *  own kill is guaranteed a heal drop the way an ordinary enemy's isn't. */
const NOTABLE_HEAL_IDS = new Set(ELITE_ENEMY_IDS);
/** How much a notable kill (elite archetype, the snake, any mothership) heals for — well above
 *  the scavenger stat's own drop, since these are set-piece kills, not routine loot. */
const NOTABLE_KILL_HEAL = 10;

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

/**
 * A single comparable number for "how good is this run", scoped to the run's own mode — see
 * save.stats.bestScoreArcade/Infinity/Waves in storage.js for why these stay three separate
 * numbers instead of one. Exported rather than kept local to onDeath() in main.js: the HUD
 * reads this same formula every frame to show the score live, not just once at the end.
 *
 * Arcade and Infinity share a formula: depth reached is what actually separates a good run
 * from a great one, kills and leftover gold break ties within the same floor, and a full clear
 * adds a flat bonus no amount of grinding on a lesser run could ever match. Modo Oleadas has no
 * floors to weight by — it never ends on its own — so its own formula weights the wave reached
 * instead, at a scale that keeps it from ever accidentally landing in the same range as the
 * other two (it never has to: the three never share a screen).
 * @param {Run} run
 * @param {boolean} [won] only ever true at the very end of a run — the live HUD reading always
 *   passes false, since the win bonus is not "earned" until the run actually ends that way.
 */
export function runScore(run, won = false) {
  if (run.wavesMode) return (run.room?.waveIndex ?? 0) * 100 + run.kills;
  // Floors actually cleared, not the floor currently standing on — floorIndex starts at 1 for
  // the very first room of a run, so using it directly gifted 1000 points before the player had
  // done anything at all. -1 makes floor 1 worth nothing until it is actually left behind.
  return (run.floorIndex - 1) * 1000 + run.kills * 2 + run.gold + (won ? 5000 : 0);
}

/**
 * @param {{damage:number, fireRate:number, speed:number, shield:number}|null} [hangarEnergy]
 *   see applyHangarEnergy() in abilities.js — null falls back to the neutral 3/3/3/0 split.
 * @param {string} [hangarWeapon] one of HANGAR_WEAPONS' own ids in data/meta.js.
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
  wavesMode = false,
  abilityFamiliarity = {},
  hangarEnergy = null,
  hangarWeapon = "laser",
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
    /** Snapshot of save.abilityFamiliarity taken at run start — read-only for the rest of the
     *  run, same as metaLevels above. See weightFor() in abilities.js for how it's used. */
    abilityFamiliarity,
    /** Snapshots of save.hangarEnergy/save.hangarWeapon taken at run start — read-only for the
     *  rest of the run, same as metaLevels. See applyHangarEnergy() in abilities.js and
     *  HANGAR_WEAPONS in data/meta.js. */
    hangarEnergy,
    hangarWeapon,
    /** Maximum health permanently sacrificed at altars this run. */
    altarDebt: 0,
    /** Acquired abilities in acquisition order. The order matters to recalcStats(). */
    /** @type {{id:string, stacks:number}[]} */
    acquired: [],
    summons: createSummons(),
    arsenal: createArsenal(),
    /** Vortice Anclado's own open gravity wells — empty for every other build. See
     *  updateVortices()/spawnVortex() in combat.js.
     *  @type {{x:number,y:number,timeLeft:number,radius:number,dps:number}[]} */
    vortices: [],
    allySquad: createAllySquad(),
    /** The girlfriend: an indestructible ally ship, off until her own rare pickup (a pink orb
     * an asteroid can drop) is actually collected — see girlfriend.js and pickups.js. */
    girlfriend: createGirlfriend(),
    /** The room index she is due to say goodbye and leave in — set to roomIndex + 1 the
     * instant she's picked up (see activateGirlfriend()), so she escorts the room she joined
     * in and exactly one room after it. -1 until she's ever been picked up. */
    girlfriendDepartRoomIndex: -1,
    /** Modo Oleadas' own version of the above — the wave index she's due to leave on, since
     *  run.roomIndex never moves there for girlfriendDepartRoomIndex to compare against. -1
     *  until she's ever been picked up in that mode. See GIRLFRIEND_WAVES_MODE_STAY. */
    girlfriendDepartWave: -1,
    /** True once the girlfriend pickup has ever been collected in this run — stays true even
     * after she leaves, unlike `girlfriend.active`. What actually gates the pink hull unlock
     * (see onDeath() in main.js), since a run can win after she's already said goodbye. */
    girlfriendMet: false,
    /** The rare green orb an asteroid can drop calls this in — see medicship.js. */
    medicShip: createMedicShip(),
    weapon: {
      cooldown: 0,
      /** Queued repeat volleys from Burst and Echo. */
      echoes:
        /** @type {{delay:number, aimX:number, aimY:number, damage:number, distance:number, unlimited:boolean}[]} */ ([]),
    },
    floorIndex: Math.min(Math.max(startFloor, 1), FLOOR_COUNT),
    roomIndex: 0,
    /** Modo Oleadas: one fixed arena, no floor/room progression at all — see enterRoom()'s own
     *  branch and wavesmode.js. Set once, at creation, and never changed for the rest of the
     *  run. */
    wavesMode,
    /** Modo Oleadas' own per-run state (wave-milestone tracking, boss rotation) — lazily
     *  created by wavesmode.js the first time it runs; null outside Modo Oleadas.
     *  @type {{lastHandledWave:number, bossCycleIndex:number, swarmMinisPending:boolean, finalePending:boolean}|null} */
    wavesModeState: null,
    /** @type {string[]} */
    plan: [],
    /** Parallel to `plan`: whether the room at that index pays an ability reward on clear —
     * see FLOOR_PLANS in data/floors.js. Only meaningful for combat/elite rooms. */
    /** @type {boolean[]} */
    rewardPlan: [],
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
     * and the boss has not actually been struck down yet, then `"defeating"` for the boss's
     * own four-explosion sendoff (see BOSS_DEFEAT_SEQUENCE_DELAY in feedback.js) once it has.
     * See `BOSS_ORBIT_HOLD_TIME` and the `BOSS_ORB`/`BOSS_STRIKE_COMPLETE` handlers below for
     * what drives it.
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
    /** Set when a room's reward was rolled but withheld (the rescue cruiser died) — shown
     * once, disabled, on the reward screen so the loss reads as concrete. Empty/"" otherwise. */
    /** @type {import('../data/abilities.js').Ability[]} */
    deniedChoices: [],
    deniedReason: "",
    /**
     * Where the next room's arrival lands the ship, as a fraction of the new arena's own
     * width/height — always just below centre, set by captureNextSpawn() at the start of
     * every jump. Kept as a run field (rather than just hardcoding it in enterRoom()) so a
     * future variant spot only has to change captureNextSpawn(), not every call site.
     */
    nextSpawnFx: 0.5,
    nextSpawnFy: 0.65,
    /** Max health permanently lost to the Maldicion Generosa ability — see recalcStats(). */
    curseDebt: 0,
    /** Which combat room this floor hosts the comet event in, chosen once when the floor is
     * generated — see generateFloorPlan() in floor.js. -1 if the floor has no combat room at
     * all to put one in. */
    cometRoomIndex: -1,
    /** The comet event's own state machine — see comet.js. */
    comet: createCometState(),
    /** Which floor the bounty hunter has already intercepted, so it never fires twice on the
     * same floor. -1 until the first encounter. */
    bountyHunterFiredOnFloor: -1,
    /** True once the player has met the bounty hunter at all this run — checked (and set) by
     * main.js's own BOUNTY_HUNTER_ENCOUNTER handler, which needs to know whether this is the
     * very first meeting (its own "who are you" line) or a rematch (the "you again" one), and
     * can't tell from bountyHunterFiredOnFloor alone since that is already overwritten with
     * the current floor by the time the handler runs. */
    bountyMetBefore: false,
    /** Which room-exit this floor's encounter actually fires on — see
     * pickBountyTriggerRoomIndex(). -1 on a floor with no encounter at all. */
    bountyTriggerRoomIndex: -1,
    /** How many chainers have actually spawned so far this floor — a real total, not just a
     * live-at-once count, so the floor's own appearance budget (see CHAINER_FLOOR_LIMIT in
     * room.js) can't be spent by killing one and having another queue right behind it. Reset
     * every floor change. */
    chainerFloorSpawns: 0,
    /** Which room(s) this floor's own guaranteed snake(s) were assigned to — see
     * generateFloorPlan()'s own snakeRoomIndices. One entry on floors 1-3, two on 4-5. */
    snakeRoomIndices: /** @type {number[]} */ ([]),
    /** What to resume once a bounty hunter encounter resolves — either the plain walkout
     * transition (null) or the room's own orb-jump reward, banked here with its already-rolled
     * options rather than re-rolled after the fight. See bountyhunter.js. */
    bountyResume: /** @type {{mode:'orb', options: import('../data/abilities.js').Ability[]}|null} */ (null),
    /** Countdown before the hunter ship itself drops in, once the encounter has begun — the
     * player's own ship and the new track land first. 0 once it has spawned. */
    bountyIntroTimer: 0,
    /** True while the interception's own climb-out-then-descend jump is still in flight — see
     * updateBountyWarp(). False once landed, from which point updateBountyEncounter() runs
     * the actual fight instead. */
    bountyWarping: false,
    /** The chain tug-of-war: whether it's currently pulling, how long it's been running, and
     * where its green portal actually sits this time (a corner, picked fresh each time the
     * chain engages) — see updateBountyChain() in run.js, which is the only place these are
     * ever touched. */
    bountyDragActive: false,
    bountyChainTimer: 0,
    bountyPortalX: 0,
    bountyPortalY: 0,
    /** Set the instant the tug is lost — checked once, right after, to launch the punishment
     * room jump rather than resolving inline mid-physics-update. */
    bountyDragTriggered: false,
    /** True for exactly the one room the player gets dragged into — boosts its own wave scale
     * and gets the hunter itself spawned back in alongside it. Cleared the instant that room
     * is actually created. */
    bountyDragPending: false,
    /** Damage multiplier from Multiverso's forbidden pick — resets the instant the room changes. */
    forbiddenDamageMult: 1,
    /** Seconds since the last Eclipse blackout. */
    eclipseTimer: 0,
    /** 0 outside a blackout; counts up through it, used to shape the fade in/out. */
    eclipseActive: 0,
    /** Souls orbiting the player under El Coleccionista de Almas, 0..SOUL_ORBIT_MAX. Each one
     *  blocks a hit outright (see hurtPlayer() in combat.js); filling the ring discharges every
     *  soul at once and resets this to 0 (see dischargeSouls()). */
    soulCount: 0,
    /** Re-rolled every 15s by El Bufon: independent multipliers on damage/fire-rate/speed. */
    jesterFactors: { damage: 1, fireRate: 1, speed: 1, timer: 0 },
    rerollsLeft: 0,
    transition: 0,
    /** How long the jump in progress runs in total, so its progress can be read as 0..1. */
    transitionTotal: 0,
    /** A jump to a whole new floor rather than the next room — longer, and announced louder. */
    warpFloorJump: false,
    /** Whether the room behind the streaks has already been swapped this jump. */
    warpSwapped: false,
    /** The ship's own position at the moment a jump's outbound leg started, so that leg can
     * animate smoothly from wherever it actually was rather than snapping to a fixed start. */
    warpStartX: 0,
    warpStartY: 0,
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
    /** True only for a boss's own guaranteed pick — see the BOSS_STRIKE_COMPLETE handler and
     * chooseAbility(): the floor jump waits for this choice instead of firing immediately. */
    choiceThenTransition: false,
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

  recalcStats(run.player, run.acquired, metaLevels, classId, 0, 0, hangarEnergy, hangarWeapon);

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
  // Whether a combat/elite clear pays out is looked up straight from `run.rewardPlan`, hand
  // set per floor in FLOOR_PLANS (data/floors.js) — a run lands around 15 abilities across a
  // full clear this way, deliberately sparse rather than the 25-30 an "almost every room pays"
  // rule was producing.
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

    // Invulnerable from the last kill until the jump to the next room actually lands — a
    // stray bullet or a mine still armed with nothing left to aim it at is not a fight the
    // player has any way to answer to any more, so it should never be able to kill them.
    // enterRoom() clears this the instant the next room actually starts.
    run.player.invulnerableFor = Infinity;

    const rewardEligible = room.type === "combat" || room.type === "elite";
    if (!rewardEligible) return;

    // The rescue cruiser used to leave its reward orb behind as it flew off; there is no orb
    // to leave any more, but it still has to actually leave, so that trigger moves here. Any
    // summoned squadron ships depart the same way, alongside it.
    const cruiser = room.cruiser;
    if (cruiser && cruiser.alive) {
      cruiser.departing = true;
      cruiser.departTimer = CRUISER_DEPART_DURATION;
    }
    for (const squadmate of room.cruiserSquad) {
      if (squadmate.alive) {
        squadmate.departing = true;
        squadmate.departTimer = CRUISER_DEPART_DURATION;
      }
    }

    // Whatever coins and heals are still scattered from the fight are swept up right now —
    // there is nothing left in the room worth walking back for once the ship starts gliding
    // to the centre.
    collectGroundLoot();

    // Letting the rescue cruiser die costs the room's whole reward — clearing everything else
    // does not make up for it. The three options are still rolled and shown, disabled — "you
    // lost this" lands harder than a reward that silently never appeared.
    if (cruiser?.destroyed) {
      run.deniedChoices = rollChoices(run);
      run.deniedReason = "rewardDeniedCruiser";
      return;
    }

    if (!run.rewardPlan[run.roomIndex]) {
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

    // The bounty hunter gets first refusal here too — this room's own reward orb jump is the
    // other of the two ways room 3 can be left. The choice itself is banked, not granted, and
    // only actually offered once the encounter resolves and this jump resumes (see
    // updateBountyEncounter()).
    if (shouldInterceptForBountyHunter(run)) {
      run.bountyResume = { mode: "orb", options };
      // Same reasoning as beginTransition()'s own bounty branch: nothing from the old room's
      // fight should still be around once the encounter actually starts.
      clearEnemies();
      clearProjectiles();
      resetAsteroids();
      resetAsteroidField();
      clearPickups();
      run.summons.companions.length = 0;
      beginBountyWarp(run);
      run.transitionTotal = TRANSITION_TIME;
      run.transition = run.transitionTotal;
      run.warpSwapped = false;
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
  on(EVENTS.MEDIC_CALL, () => triggerMedicShip(run));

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

    // Parasito: a short-lived turret left behind at the kill site.
    if (s.parasiteChance > 0 && run.rng.next() < s.parasiteChance) {
      run.summons.parasites.push({ x, y, life: 6, cooldown: 0 });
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

    // The very last boss doesn't offer a pick at all — there is no next floor left for it to
    // matter for, and the run is about to end on the victory screen instead.
    if (run.floorIndex >= FLOOR_COUNT) {
      beginTransition(run);
      return;
    }

    // A boss kill earns its own guaranteed pick — 5 options, no rarity floor (any of them can
    // come up, the width of the offer is the reward, not a rarity guarantee like the altar's).
    // Multiverso's forbidden pick is deliberately left out here — its buff resets the instant
    // the next floor's first room loads, so offering it as *the* boss reward would be handing
    // the player a pick that expires before they ever get to use it.
    // The floor jump itself waits for it: choiceThenTransition tells chooseAbility() to launch
    // beginTransition() the instant this is picked, rather than firing it right here and
    // racing the choice screen that's about to freeze play.
    const options = rollChoices(run, 5, "", false);
    if (options.length === 0) {
      beginTransition(run);
      return;
    }
    run.pendingChoices = options;
    run.choiceThenTransition = true;
    run.awaitingChoice = true;
  });

  // Enemies pay out on death. Gold is what makes shops and altars real decisions rather
  // than free rewards.
  on(EVENTS.KILL, (payload) => {
    // Not every kill pays out any more — about a quarter drop nothing at all, so gold reads
    // as loot from a kill rather than a guaranteed tax on every single one. El Coleccionista de
    // Almas replaces that payout outright: kills feed the orbit instead of the wallet for the
    // rest of the run, at the same drop rate gold used.
    if (rng.chance(0.75)) {
      if (run.player.stats.soulCollector) {
        dropPickup("soul", payload.x, payload.y, 0, rng.next);
      } else {
        const value = 1 + Math.floor(run.floorIndex * 0.6);
        dropPickup("gold", payload.x, payload.y, value, rng.next);
      }
    }
    // Scavenger turns some of that payout into healing instead.
    if (run.player.stats.scavenge > 0 && rng.chance(run.player.stats.scavenge)) {
      dropPickup("heal", payload.x, payload.y, 6, rng.next);
    }
    // A notable kill — an elite room's own archetype, the floor's guaranteed snake, any
    // mothership — always leaves healing behind, independent of scavenge. These are set-piece
    // fights the player is meant to come away from better off, not routine wave kills.
    if (
      NOTABLE_HEAL_IDS.has(payload.id) ||
      payload.behavior === "snake" ||
      payload.behavior === "mothership"
    ) {
      dropPickup("heal", payload.x, payload.y, NOTABLE_KILL_HEAL, rng.next);
    }
    // The tutorial's own script: every kill during its "kill" phase counts toward the ten
    // it asks for, and frees up the next single spawn.
    if (run.tutorial && run.tutorialState?.phase === "kill") {
      run.tutorialState.kills++;
      run.tutorialState.enemyAlive = false;
    }
  });

  // El Coleccionista de Almas: collecting a soul adds it to the orbit; filling the orbit
  // discharges every soul at once and starts the count over.
  on(EVENTS.PICKUP, ({ kind }) => {
    if (kind !== "soul") return;
    run.soulCount++;
    if (run.soulCount >= SOUL_ORBIT_MAX) {
      run.soulCount = 0;
      dischargeSouls(run);
    }
  });

  run.forceRoomType = forceRoomType;
  run.forceRoomVariant = forceRoomVariant;
  run.forceEnemyId = forceEnemyId;
  const openingPlan = generateFloorPlan(rng, run.floorIndex);
  run.plan = applyForcedType(run, openingPlan.types);
  run.rewardPlan = openingPlan.rewards;
  run.cometRoomIndex = openingPlan.cometRoomIndex;
  run.snakeRoomIndices = openingPlan.snakeRoomIndices;
  run.bountyTriggerRoomIndex = pickBountyTriggerRoomIndex(rng, run.floorIndex);
  run.chainerFloorSpawns = 0;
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
/**
 * Ends the run in outright victory — the same terminal state a plain Arcade run reaches after
 * its floor 5 boss, just triggered directly rather than through advance()'s own room-plan
 * bookkeeping, since Modo Oleadas' one fixed arena has no floor plan for that to walk off the
 * end of. Used by wavesmode.js once its own final wave's mega mothership goes down.
 * @param {Run} run
 */
export function winVictory(run) {
  if (run.over) return;
  run.over = true;
  run.won = true;
  emit(EVENTS.DEATH, { run, won: true });
}

/**
 * @param {Run} run @param {string} [minRarity]
 * @param {number} [count] overrides the player's own choiceCount stat — used by Modo Oleadas'
 *   own, more frequent milestone offers (see wavesmode.js), which trade a smaller pick for a
 *   faster cadence rather than the ordinary 3-wide roll every combat/elite room grants.
 */
export function offerChoice(run, minRarity = "", count = undefined) {
  if (run.over) return;
  const options = rollChoices(run, count, minRarity, true);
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
      recalcStats(
        run.player,
        run.acquired,
        run.metaLevels,
        run.classId,
        run.altarDebt,
        run.curseDebt,
        run.hangarEnergy,
        run.hangarWeapon,
      );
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
  // Modo Oleadas: one arena, built exactly once, that never calls clearRoom() — see
  // wavesmode.js. This function otherwise only ever runs again on a real floor/room
  // transition, which Modo Oleadas has none of, so the `!run.room` guard is really just
  // defensive; the player-placement/audio setup below it still runs every call, harmlessly.
  if (run.wavesMode) {
    const firstEntry = !run.room;
    if (firstEntry) {
      run.roomIndex = WAVES_MODE_ROOM_INDEX;
      run.room = createWavesArena(run.rng);
    }
    run.bossOrbs = 0;
    run.player.roomTime = 0;
    run.player.invulnerableFor = 0;
    run.forbiddenDamageMult = 1;
    run.player.x = arena.left + arena.width * run.nextSpawnFx;
    run.player.y = arena.top + arena.height * run.nextSpawnFy;
    run.player.prevX = run.player.x;
    run.player.prevY = run.player.y;
    run.player.velocityX = 0;
    run.player.velocityY = 0;
    setBpm(run.room.track.bpm);
    replantTurrets(run.summons);
    deployCompanions(run.summons, run.player.stats);
    clearArsenal(run.arsenal);
    emit(EVENTS.ENTER_ROOM, { run, room: run.room });
    // A pick before the first enemy even arrives, rather than waiting for wave 5 — an endless
    // arena's very first stretch is otherwise the one moment in the whole run with no reward
    // cadence anywhere near it yet.
    if (firstEntry) offerChoice(run);
    return;
  }

  const floor = getFloor(run.floorIndex);
  // Losing the chain drags the player straight into a fight with the hunter — a shop, altar
  // or any other non-combat room that happened to be waiting here wouldn't have anywhere for
  // that fight to actually happen, so the punishment always overrides whatever this slot was
  // originally planned as.
  const type = run.bountyDragPending ? "combat" : (run.plan[run.roomIndex] ?? "combat");
  const spawnSnake = run.snakeRoomIndices.includes(run.roomIndex);
  run.room = createRoom(
    floor, run.roomIndex, type, run.rng, run.forceRoomVariant, waveScaleFor(run), run.forceEnemyId,
    spawnSnake, run.hardMode,
  );

  // Lost the chain tug-of-war one room ago: this is the room it dragged the player into —
  // reinforced, and the hunter itself comes along, fighting alongside whatever this room
  // would have thrown at the player anyway. bountyChainUsed is forced true on it so a second
  // chain can't fire in here too — one loss is the punishment, not a recursive spiral of them.
  if (run.bountyDragPending) {
    run.bountyDragPending = false;
    run.room.waveScale *= BOUNTY_DRAG_DIFFICULTY_MULT;
    const hunter = spawnBountyHunterShip(run);
    if (hunter) hunter.bountyChainUsed = true;
  }

  // Orbs belong to the boss room that shed them, not to the run: they never carry over.
  run.bossOrbs = 0;
  // Andanada Inicial's own opening window starts counting fresh for every new room.
  run.player.roomTime = 0;
  // The post-clear invulnerability (see the CLEAR_ROOM handler above) ends the instant the
  // next room actually starts — a fresh room's own dangers are the player's to answer to.
  run.player.invulnerableFor = 0;
  // Multiverso's forbidden pick is deliberately a 1-room high: whatever room it was taken in.
  run.forbiddenDamageMult = 1;

  // The comet: armed the instant the floor's one chosen room is actually entered, not before
  // — arming it at floor-generation time would have it fire while the player is still
  // watching the loading/transition rather than mid-fight, which is the whole point.
  if (run.roomIndex === run.cometRoomIndex) scheduleComet(run.comet);

  // The ship always glides to the arena's centre before a jump launches (see
  // captureNextSpawn()), so it always arrives here too — simpler and safer than trying to
  // preserve wherever the player physically was, which could land arbitrarily close to the
  // new room's own exit (see isPlayerAtExit() in room.js) and fire a second jump before the
  // room was ever actually seen.
  run.player.x = arena.left + arena.width * run.nextSpawnFx;
  run.player.y = arena.top + arena.height * run.nextSpawnFy;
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
    cruiserSquad: [],
    // A real room always has this (see createRoom() in room.js) — needed because every kill
    // in the tutorial satisfies the finisher condition (waveIndex 0 >= waveCount 0) and so
    // triggers a real destructive clear wave, which reads room.mines unconditionally.
    mines: [],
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
  let depth = 1 + (room.floor.index - 1) * 0.3;
  // The first two floors run a real discount on top of their own already-lower depth scaling
  // — gold is tightest early on, and a shop that is unaffordable on sight isn't a choice.
  if (room.floor.index <= 2) depth *= 0.7;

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
    item.label = abilityLevelName(ability, run.acquired);
    item.rarity = ability.rarity;
    item.cost = Math.round((SHOP_PRICES[ability.rarity] ?? 30) * depth * discount);
  }

  // The very first shop a run ever sees (floor 1's, the only one that floor has) is many
  // players' introduction to gold actually mattering — one priced entirely out of reach on
  // sight, before they've had a chance to earn any, reads as broken rather than a real choice.
  // Every item is capped to whatever gold the player actually has, not just the cheapest one,
  // so any of the three is a real option here — not just whichever happened to roll cheap.
  // Every later shop is left alone: by then gold has had rooms to accumulate.
  if (room.floor.index === 1) {
    for (const item of slots) item.cost = Math.min(item.cost, run.gold);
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

  // Enemies steer clear of live mines rather than wandering onto them — mines never actually
  // hurt them (only the player can trigger one), so this is caution, not self-preservation
  // logic that would otherwise need its own detonation path. A continuous nudge fed into the
  // same knockback layer a landed shot uses, rather than a hard wall, so it reads as avoidance
  // instead of a scripted detour — it only ever pushes, and only while actually close.
  for (let i = 0; i < enemies.count; i++) {
    const e = enemies.items[i];
    if (e.entering || e.fleeing) continue;
    for (const mine of room.mines) {
      const dx = e.x - mine.x;
      const dy = e.y - mine.y;
      const avoidRange = mine.radius + MINE_AVOID_RADIUS;
      const distSq = dx * dx + dy * dy;
      if (distSq >= avoidRange * avoidRange || distSq < 1) continue;
      const dist = Math.sqrt(distSq);
      const push = (1 - dist / avoidRange) * MINE_AVOID_STRENGTH * dt;
      applyKnockback(i, dx / dist, dy / dist, push);
    }
  }
}

/** How far out from a mine an enemy starts actively steering clear of it. */
const MINE_AVOID_RADIUS = 50;
/** How hard that steering pushes, per second, right at the mine's own edge. */
const MINE_AVOID_STRENGTH = 420;

/**
 * Advances the room's own clear-wave, if a real payoff moment just set one off — see
 * startClearWave() in combat.js. Grows outward regardless; only a *destructive* wave (the
 * room's actual last kill, never an ally cruiser going down) vaporises any mine or loose
 * asteroid it sweeps over on the way.
 * @param {Run} run @param {number} dt
 */
function updateClearWave(run, dt) {
  const room = run.room;
  const wave = room?.clearWave;
  if (!wave) return;

  wave.radius += wave.speed * dt;
  const radiusSq = wave.radius * wave.radius;

  // Pushes the floor grid outward as the wave's own leading edge passes over it — throttled
  // to every ~40 units of growth rather than every frame, since addGridImpulse's own ring
  // already lingers well past a single frame (see effects.js).
  if (wave.radius - wave.pulsedAt >= 40) {
    wave.pulsedAt = wave.radius;
    emit(EVENTS.CLEAR_WAVE_PULSE, { x: wave.x, y: wave.y, radius: wave.radius });
  }

  if (!wave.destructive) {
    if (wave.radius >= wave.maxRadius) room.clearWave = null;
    return;
  }

  // Anything still alive is caught in the blast too, not just static hazards — the room's own
  // last kill never finds any (there is nothing left standing by definition), but the player's
  // own death blast (see feedback.js's DEATH handler) reuses this exact wave and very much can.
  for (let i = 0; i < enemies.count; ) {
    const e = enemies.items[i];
    const dx = e.x - wave.x;
    const dy = e.y - wave.y;
    if (dx * dx + dy * dy <= radiusSq && damageEnemy(i, e.health + e.shield + 1, false, wave.x, wave.y)) {
      continue;
    }
    i++;
  }

  for (let i = room.mines.length - 1; i >= 0; i--) {
    const mine = room.mines[i];
    const dx = mine.x - wave.x;
    const dy = mine.y - wave.y;
    if (dx * dx + dy * dy <= radiusSq) {
      room.mines.splice(i, 1);
      emit(EVENTS.CLEAR_WAVE_HAZARD, { x: mine.x, y: mine.y, kind: "mine" });
    }
  }

  // Vaporised outright rather than run through hitAsteroid() — a room-clearing shockwave
  // annihilates what's left in its path, it does not merely crack it into smaller pieces.
  for (let i = 0; i < asteroids.count; ) {
    const a = asteroids.items[i];
    const dx = a.x - wave.x;
    const dy = a.y - wave.y;
    if (dx * dx + dy * dy <= radiusSq) {
      emit(EVENTS.CLEAR_WAVE_HAZARD, { x: a.x, y: a.y, kind: "asteroid" });
      asteroids.release(i);
      continue;
    }
    i++;
  }

  if (wave.radius >= wave.maxRadius) room.clearWave = null;
}

/** How often Eclipse triggers, and how long the blackout itself lasts. */
const ECLIPSE_INTERVAL = 15;
const ECLIPSE_DURATION = 1;
/** How often El Bufon reshuffles its three multipliers. */
const JESTER_INTERVAL = 15;

/**
 * Advances every "chaotic" ability that runs on its own clock rather than a per-shot or
 * per-kill check — Maldicion Generosa, El Precio de la Ira, El Bufon and Eclipse. Grouped here,
 * away from the main simulation step, since none of the four have anything to do with each
 * other beyond all being flag-gated oddities.
 * @param {Run} run @param {number} dt
 */
function updateChaoticAbilities(run, dt) {
  const s = run.player.stats;

  // Maldicion generosa: a small, permanent bite out of max health every second, banked in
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

  // El bufon: reshuffles damage/fire-rate/speed multipliers between each other every 15s,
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
 * Advances a bounty hunter encounter by one step — almost the same simulation `updateRun()`'s
 * own tail runs (the hunter fights exactly like anything else in the enemies pool, through the
 * same combat pipeline), just without any real room to speak of: `run.room` is left pointing
 * at whichever room the player was leaving when the interception fired, already cleared, so
 * every room-shaped call below simply no-ops against it rather than needing to be skipped.
 * Resolves — and hands off to whichever transition was waiting to resume — the instant the
 * hunter is no longer in the enemies pool, killed or fled alike.
 * @param {Run} run @param {number} dt
 */
/**
 * Physical separation: nothing solid is allowed to overlap. Runs once per frame after every
 * body has already moved for the step, gently pushing overlapping pairs apart along their own
 * centre line rather than snapping — a bigger body gives way less than a smaller one it's
 * touching, weighted by their own radii, so a mothership barely budges for a swarmling bumping
 * into it. Entering, fleeing and mid-dash enemies sit out of it entirely: none of those are
 * meant to be nudged off the line they're already committed to.
 * @param {Run} run
 */
function resolveBodyCollisions(run) {
  const items = enemies.items;
  const n = enemies.count;
  for (let i = 0; i < n; i++) {
    const a = items[i];
    if (a.entering || a.fleeing || a.dashPhase === "dashing") continue;
    for (let j = i + 1; j < n; j++) {
      const b = items[j];
      if (b.entering || b.fleeing || b.dashPhase === "dashing") continue;
      separateMutual(a, a.size, b, b.size);
    }
  }

  /** @type {{x:number,y:number}[]} */
  const bodies = [];
  const radii = [];
  for (let i = 0; i < asteroids.count; i++) {
    bodies.push(asteroids.items[i]);
    radii.push(asteroids.items[i].radius);
  }
  const room = run.room;
  if (room?.cruiser?.alive && !room.cruiser.departing) {
    bodies.push(room.cruiser);
    radii.push(room.cruiser.halfWidth);
  }
  if (room) {
    for (const c of room.cruiserSquad) {
      if (c.alive && !c.departing) {
        bodies.push(c);
        radii.push(c.halfWidth);
      }
    }
  }
  if (bodies.length === 0) return;

  for (let i = 0; i < n; i++) {
    const a = items[i];
    if (a.entering || a.fleeing || a.dashPhase === "dashing") continue;
    for (let k = 0; k < bodies.length; k++) {
      separateOneSided(a, a.size, bodies[k], radii[k]);
    }
  }
}

/** @param {{x:number,y:number}} a @param {number} ra @param {{x:number,y:number}} b @param {number} rb */
function separateMutual(a, ra, b, rb) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const distSq = dx * dx + dy * dy;
  const minDist = ra + rb;
  if (distSq >= minDist * minDist || distSq < 1e-6) return;
  const dist = Math.sqrt(distSq);
  const overlap = minDist - dist;
  const nx = dx / dist;
  const ny = dy / dist;
  const totalR = ra + rb;
  a.x -= nx * overlap * (rb / totalR);
  a.y -= ny * overlap * (rb / totalR);
  b.x += nx * overlap * (ra / totalR);
  b.y += ny * overlap * (ra / totalR);
}

/** Pushes only `a` clear of `body` — used against asteroids and cruisers, which keep their
 *  own independent movement rather than getting shoved around by whatever bumps into them.
 * @param {{x:number,y:number}} a @param {number} ra @param {{x:number,y:number}} body @param {number} rb */
function separateOneSided(a, ra, body, rb) {
  const dx = body.x - a.x;
  const dy = body.y - a.y;
  const distSq = dx * dx + dy * dy;
  const minDist = ra + rb;
  if (distSq >= minDist * minDist || distSq < 1e-6) return;
  const dist = Math.sqrt(distSq);
  const overlap = minDist - dist;
  a.x -= (dx / dist) * overlap;
  a.y -= (dy / dist) * overlap;
}

/**
 * Flies the bounty hunter's own interception exactly like an ordinary room walkout —
 * beginTransition()'s own climb-out-then-descend arc, just landing at the encounter's fixed
 * resting spot near the bottom of the grid instead of a new room. This is what makes the jump
 * read as continuous rather than a teleport: the old room's own scenery genuinely gets left
 * behind (see scene.js's own inBountyWarp render gate) while the ship is seen actually flying
 * the whole way, the same as it does between any other two rooms.
 * @param {Run} run @param {number} dt
 */
function updateBountyWarp(run, dt) {
  run.transition -= dt;
  run.time += dt;
  updateAllySquad(run, dt);

  run.player.prevX = run.player.x;
  run.player.prevY = run.player.y;

  const progress = warpProgress(run);
  const center = arenaCenter();
  const restY = arena.top + arena.height * BOUNTY_RESTING_FY;

  // The actual encounter arms at the same "peak speed" midpoint an ordinary room swap uses —
  // by the time the streaks thin out on the way down, the hunter's own arrival is already
  // ticking behind the scenes.
  if (!run.warpSwapped && progress >= 0.5) {
    run.warpSwapped = true;
    armBountyEncounter(run);
    run.player.x = center.x;
    run.player.y = arena.bottom + WARP_ENTRY_MARGIN;
  }

  if (!run.warpSwapped) {
    const t = easeInOut(Math.min(1, progress / 0.5));
    run.player.x = run.warpStartX;
    run.player.y = lerp(run.warpStartY, arena.top - WARP_EXIT_MARGIN, t);
  } else {
    const t = easeInOut(Math.min(1, (progress - 0.5) / 0.5));
    run.player.y = lerp(arena.bottom + WARP_ENTRY_MARGIN, restY, t);
  }
  run.player.velocityX = 0;
  run.player.velocityY = 0;

  if (run.transition <= 0) {
    run.transition = 0;
    run.warpSwapped = false;
    run.player.x = center.x;
    run.player.y = restY;
    run.player.prevX = run.player.x;
    run.player.prevY = run.player.y;
    run.bountyWarping = false;
  }
  // After any snap above, not before — see updateWarp()'s own version of this note.
  followGirlfriendThroughWarp(run);
}

/** Continuous pull force fed into the player's own knockback impulse every frame while
 *  chained — the player's own joystick has to be held flat-out away from the hunter just to
 *  break even against it. Indexed by encounter tier (floor 1/3/5, same tiers
 *  spawnBountyHunterShip() already scales health/damage by) — every rematch pulls harder, not
 *  just hits harder, so the chain itself keeps pace with how much tougher the rest of the
 *  fight has gotten. */
const CHAIN_FORCE_BY_TIER = [340, 440, 560];
/** The player's own maximum counter-pull, at a full stick held exactly away from the hunter —
 *  held flat across tiers, so a harder pull is genuinely harder to resist rather than merely
 *  requiring the same fixed margin of effort every time. */
const CHAIN_PLAYER_FORCE = 400;
/** How much harder the pull hits while the player isn't actually countering it at all —
 *  standing still or drifting toward the hunter reads as being reeled in for real, not the
 *  same tug as someone leaning against it. */
const CHAIN_IDLE_MULT = 1.7;
/** How fast the hunter itself creeps toward the portal while the chain is up — this is what
 *  actually shortens the chain; even a perfect resist only cancels the pull toward the
 *  hunter, it can't stop the hunter's own advance. Scales with tier for the same reason the
 *  pull force does. */
const CHAIN_HUNTER_APPROACH_SPEED_BY_TIER = [85, 105, 130];
/** How close the player actually has to get to the portal to count as dragged through it —
 *  a touch, not a meter. */
const CHAIN_CAPTURE_DISTANCE = 46;
/** Hard ceiling in case something keeps the hunter from ever actually reaching the portal —
 *  past this the chain snaps on its own, same as if it had been fully resisted. */
const CHAIN_MAX_DURATION = 20;
/** How far into the corner the portal actually sits, off the two nearest walls. */
const CHAIN_PORTAL_MARGIN = 90;
/** How much harder the room the player gets dragged into runs, on top of its own normal
 *  difficulty. */
const BOUNTY_DRAG_DIFFICULTY_MULT = 1.6;

/**
 * The chain tug-of-war: only actually does anything while the live hunter's own `state` is
 * "chaining" (see the bountyHunter behaviour in enemies.js, which sets that and then holds
 * its own movement to nothing, facing the player — the hunter's *actual* travel while chaining
 * happens entirely here). A green portal opens in whichever arena corner is currently furthest
 * from the player, and the hunter itself starts creeping toward it, towing the player behind
 * on the chain the whole way — the portal never pulls anything on its own, it is only ever the
 * hunter doing the dragging, and only ever toward wherever it is walking. Real force, every
 * frame: the chain hauls the player toward the *hunter's own, currently advancing* position at
 * a fixed strength, and the player's joystick, read directly, pulls back exactly as hard as
 * it's actually held away from the hunter. A perfect, sustained resist only cancels that pull —
 * it does nothing to slow the hunter's own march to the portal, so holding it off for the
 * whole crossing costs real, continuous effort, not one good shove. Nothing here is decided
 * until the player's own ship actually touches the portal — that, and only that, is what
 * counts as dragged in.
 * @param {Run} run @param {number} dt
 */
function updateBountyChain(run, dt) {
  const hunter = getBountyHunter();
  if (!hunter || hunter.state !== "chaining") {
    run.bountyDragActive = false;
    return;
  }

  const player = run.player;
  if (!run.bountyDragActive) {
    run.bountyChainTimer = 0;
    // The corner furthest from the player right now, so the drag always has real distance to
    // cover rather than sometimes opening right on top of them.
    const cornerX = player.x < (arena.left + arena.right) / 2 ? arena.right : arena.left;
    const cornerY = player.y < (arena.top + arena.bottom) / 2 ? arena.bottom : arena.top;
    const signX = cornerX === arena.right ? -1 : 1;
    const signY = cornerY === arena.bottom ? -1 : 1;
    run.bountyPortalX = cornerX + signX * CHAIN_PORTAL_MARGIN;
    run.bountyPortalY = cornerY + signY * CHAIN_PORTAL_MARGIN;
  }
  run.bountyDragActive = true;

  // Same tiering as spawnBountyHunterShip(): floor 1 is the first meeting, floor 3 and 5 are
  // rematches, each one meaner than the last.
  const tier = run.floorIndex === 1 ? 0 : run.floorIndex === 3 ? 1 : 2;
  const chainForce = CHAIN_FORCE_BY_TIER[tier];
  const approachSpeed = CHAIN_HUNTER_APPROACH_SPEED_BY_TIER[tier];

  // The hunter's own advance — the actual source of the drag. Nothing the player does slows
  // this down; it only ever fights the pull the advance creates.
  const pdx = run.bountyPortalX - hunter.x;
  const pdy = run.bountyPortalY - hunter.y;
  const portalGap = Math.hypot(pdx, pdy) || 1;
  const step = Math.min(portalGap, approachSpeed * dt);
  hunter.x += (pdx / portalGap) * step;
  hunter.y += (pdy / portalGap) * step;
  hunter.facing = Math.atan2(pdy, pdx);

  const dx = hunter.x - player.x;
  const dy = hunter.y - player.y;
  const dist = Math.hypot(dx, dy) || 1;
  const towardHunterX = dx / dist;
  const towardHunterY = dy / dist;

  // Only the component of the stick actually pointed away from the hunter counts as pulling
  // back — bolting sideways or toward it does nothing against the chain, same as a real rope.
  let counterForce = 0;
  if (input.active && input.magnitude > 0) {
    const alignment = -(input.x * towardHunterX + input.y * towardHunterY);
    if (alignment > 0) counterForce = alignment * input.magnitude * CHAIN_PLAYER_FORCE;
  }

  let net = Math.max(0, chainForce - counterForce);
  // Standing still — or drifting along with the pull instead of actually fighting it — has to
  // read as genuinely being hauled in, not just matching the same force someone actively
  // resisting feels. Only real counter-effort earns the weaker pull.
  if (counterForce <= 0) net *= CHAIN_IDLE_MULT;
  player.knockX += towardHunterX * net * dt;
  player.knockY += towardHunterY * net * dt;

  run.bountyChainTimer += dt;
  const portalDist = Math.hypot(run.bountyPortalX - player.x, run.bountyPortalY - player.y);
  if (portalDist <= CHAIN_CAPTURE_DISTANCE) {
    hunter.state = "";
    run.bountyDragActive = false;
    run.bountyDragTriggered = true;
  } else if (portalGap <= 4 || run.bountyChainTimer >= CHAIN_MAX_DURATION) {
    // The hunter reached the portal itself without ever actually dragging the player through
    // it — held off for the whole crossing, so the chain gives up empty-handed.
    hunter.state = "";
    run.bountyDragActive = false;
  }
}

/**
 * The chain's own loss condition: instead of the ordinary encounter resolution, the room the
 * jump was already headed for gets created harder, with the hunter itself following the
 * player in — see enterRoom()'s own bountyDragPending check for the other half of this.
 * @param {Run} run
 */
function triggerBountyDragPenalty(run) {
  run.bountyDragTriggered = false;
  run.bountyDragPending = true;

  run.warpMode = "";
  const resume = run.bountyResume;
  run.bountyResume = null;
  if (resume?.mode === "orb") {
    run.pendingChoices = resume.options;
    run.choiceFromOrb = true;
    beginOrbTransition(run);
  } else {
    beginTransition(run);
  }
}

function updateBountyEncounter(run, dt) {
  updateRhythm(dt, run.audioPosition?.());
  run.time += dt;
  run.player.auraSlow = temporalAuraSlow(run.player.x, run.player.y);
  updatePlayer(run.player, dt, null);
  updateDashers(run.player, run.floorIndex, run.rng, dt);
  // Nothing is queued during a bounty encounter — there is no live room behind it at all.
  setReinforcementsPending(false);
  updateEnemies(run.player, dt, run.girlfriend.active ? run.girlfriend : null);
  updateGirlfriend(run, dt);
  updateMedicShip(run, dt);
  updateBountyChain(run, dt);
  resolveBodyCollisions(run);
  updateMissiles(run, dt);
  updateAllySquad(run, dt);
  updateAutoFire(run, dt);
  updateSummons(run, dt);
  updateArsenal(run, dt);
  run.kills += updateCombat(run, dt);
  updatePickups(run, dt);

  emit(EVENTS.TICK, { run, dt });

  if (run.player.health <= 0) {
    run.over = true;
    emit(EVENTS.DEATH, { run });
    return;
  }

  if (run.bountyDragTriggered) {
    triggerBountyDragPenalty(run);
    return;
  }

  // The hunter itself only drops in once the intro beat has played out — until then there is
  // nothing yet to check for, so the resolve path below must not fire early.
  if (run.bountyIntroTimer > 0) {
    run.bountyIntroTimer -= dt;
    if (run.bountyIntroTimer <= 0) spawnBountyHunterShip(run);
    return;
  }

  if (bountyHunterStillPresent()) return;

  // Resolved — hand off to whichever jump was actually waiting to happen. warpMode is reset
  // first so the functions below don't see themselves as still "mid bounty encounter".
  run.warpMode = "";
  resolveBountyEncounter(run);
  const resume = run.bountyResume;
  run.bountyResume = null;
  if (resume?.mode === "orb") {
    run.pendingChoices = resume.options;
    run.choiceFromOrb = true;
    beginOrbTransition(run);
  } else {
    beginTransition(run);
  }
}

/**
 * Advances the run by one fixed step.
 * @param {Run} run
 * @param {number} dt
 */
export function updateRun(run, dt) {
  if (run.over) {
    // Everything else stays frozen exactly where it died — the player has already lost
    // control — but the death sequence's own final blast (see feedback.js's DEATH handler)
    // still needs to actually sweep through and clear the room the same way the room's own
    // last kill does, so its own updateClearWave() keeps running through the "over" state
    // instead of freezing mid-radius.
    if (run.room?.clearWave) updateClearWave(run, dt);
    return;
  }

  // An orb jump takes priority over the choice freeze below, not just over ordinary
  // simulation: its whole point is that the choice screen rides through it rather than
  // stopping it, so `awaitingChoice` becoming true partway through must not halt anything
  // here. `updateOrbWarp()` owns the choice-pending period itself (the "cruise" leg).
  if (run.warpMode === "orb") {
    updateOrbWarp(run, dt);
    return;
  }

  // Same idea, its own third mode: the jump is genuinely on hold, mid-flight, while the
  // bounty hunter fight plays out over the streak field instead of a real room.
  if (run.warpMode === "bounty") {
    if (run.bountyWarping) updateBountyWarp(run, dt);
    else updateBountyEncounter(run, dt);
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
  else if (run.room) updateRoom(run.room, run, run.rng, dt);
  if (run.wavesMode) updateWavesMode(run, dt);

  // Minefield rooms carry no wave state at all — the only hazard is walking into a mine, so
  // that check lives here rather than in updateRoom (which never runs for a "cleared" room).
  if (run.room?.minefield) updateMinefield(run, dt);
  if (run.room?.clearWave) updateClearWave(run, dt);

  // Enemies read the player's position after it has moved this step, so they never chase
  // a stale target. Dashers are scheduled first, so a newly-picked dasher's overlay is
  // already in place by the time updateEnemies() decides whether to run its normal
  // behaviour or its dash burst this step.
  updateDashers(run.player, run.floorIndex, run.rng, dt);
  // The room is the only thing that knows whether anything else is still coming — see the
  // snake's own "last one alive" check, which must not fire merely because it happened to
  // arrive before its own wave did.
  setReinforcementsPending(
    Boolean(run.room && (run.room.pending.length > 0 || run.room.waveIndex < run.room.waveCount)),
  );
  updateEnemies(run.player, dt, run.girlfriend.active ? run.girlfriend : null);
  updateGirlfriend(run, dt);
  updateMedicShip(run, dt);
  updateMissiles(run, dt);
  updateVortices(run, dt);
  updateAsteroids(run.rng, dt, run.room?.boss ?? null, run.room ?? null);
  updateCruiser(run, dt);
  resolveBodyCollisions(run);
  updateAllySquad(run, dt);
  if (run.bossVictoryPhase === "orbit") {
    run.bossVictoryTimer -= dt;
    if (run.bossVictoryTimer <= 0) {
      run.bossVictoryPhase = "defeating";
      run.bossVictoryTimer = BOSS_DEFEAT_SEQUENCE_DELAY / 1000;
      defeatBoss(run);
    }
  } else if (run.bossVictoryPhase === "defeating") {
    run.bossVictoryTimer -= dt;
    if (run.bossVictoryTimer <= 0) {
      run.bossVictoryPhase = "";
      emit(EVENTS.BOSS_STRIKE_COMPLETE, {});
    }
  }
  updateChaoticAbilities(run, dt);
  if (run.comet.phase) updateComet(run, dt);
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
  //
  // A boss room is excluded outright, not just left uncaught by circumstance: its exit opens
  // the instant boss.dead flips true (see updateRoom()'s own boss branch in room.js), which is
  // only the start of the defeat sequence (see feedback.js's BOSS_DEATH handler) — the boss's
  // own guaranteed reward pick and floor jump don't actually fire until BOSS_STRIKE_COMPLETE,
  // well after that. Without this, a player who reaches the door during that window walks
  // straight into an ordinary door-jump with no pick, and then a second, real one fires on top
  // of it once BOSS_STRIKE_COMPLETE catches up — landing two floors deep with the one in
  // between never fought.
  if (
    run.room &&
    run.room.type !== "boss" &&
    !run.room.abilityOrbPending &&
    isPlayerAtExit(run.room, run.player)
  ) {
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

  // A small ally sweep (the asteroid-orb favour) can still be mid-exit when the jump starts
  // — without this it simply stopped being updated the instant the jump began and sat
  // frozen on screen for the jump's whole length, since nothing else was moving it. It has
  // to finish leaving on its own like it always does, jump or no jump.
  updateAllySquad(run, dt);

  // Position is fully scripted below rather than through updatePlayer(), so its own
  // prev-position bookkeeping never runs — done by hand here instead, every frame, so the
  // renderer's own frame-interpolation always has a real "one step ago" to blend from.
  run.player.prevX = run.player.x;
  run.player.prevY = run.player.y;

  const progress = warpProgress(run);
  const center = arenaCenter();
  const restY = arena.top + arena.height * run.nextSpawnFy;

  // The system change happens at peak speed, behind the densest part of the streak field.
  // Doing it here rather than at the end is the whole trick: by the time the streaks thin
  // out, the new world is already there and was never seen to appear.
  if (!run.warpSwapped && progress >= 0.5) {
    run.warpSwapped = true;
    advance(run);
    // Whatever x/y enterRoom() just set is where the inbound leg is headed — drop the ship
    // below the new room's bottom edge to actually fly up from, straight along the centre
    // column so the entry always reads the same way, room to room.
    run.player.x = center.x;
    run.player.y = arena.bottom + WARP_ENTRY_MARGIN;
  }

  // Position is fully scripted for both legs — not blended with player input — so the ship
  // always actually arrives at its resting spot instead of a lingering touch from tapping a
  // choice card (or the door itself) being read as a steering input mid-jump.
  if (!run.warpSwapped) {
    // Outbound: climbs straight up off the top of the old room over the jump's first half —
    // along whatever x it already had, not drifting sideways toward centre first. Angling
    // toward centre while also climbing read as flying backward or sideways rather than a
    // clean launch, especially from a door off to one side.
    const t = easeInOut(Math.min(1, progress / 0.5));
    run.player.x = run.warpStartX;
    run.player.y = lerp(run.warpStartY, arena.top - WARP_EXIT_MARGIN, t);
  } else {
    // Inbound: rises from below the new room's bottom edge to its actual resting spot.
    const t = easeInOut(Math.min(1, (progress - 0.5) / 0.5));
    run.player.y = lerp(arena.bottom + WARP_ENTRY_MARGIN, restY, t);
  }
  run.player.velocityX = 0;
  run.player.velocityY = 0;

  updatePickups(run, dt);

  if (run.transition <= 0) {
    run.transition = 0;
    run.warpSwapped = false;
    run.warpFloorJump = false;
    // Forced rather than trusted to the lerp above having landed exactly on t=1 — the run
    // must never actually end this on anything but its real resting spot.
    run.player.x = center.x;
    run.player.y = restY;
    run.player.prevX = run.player.x;
    run.player.prevY = run.player.y;
    clearPickups();
  }
  // After the snap above, not before — otherwise her own last synced spot this jump was one
  // frame stale next to wherever the player actually ended up, and the very first frame of
  // real AI control read as a small snap into place instead of a clean, matching landing.
  followGirlfriendThroughWarp(run);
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
    updateGirlfriend(run, dt);
    if (distance < 6 || run.warpGatherTimer > ORB_GATHER_MAX_TIME) {
      run.warpPhase = "accel";
      run.transitionTotal = ORB_ACCEL_TIME;
      run.transition = ORB_ACCEL_TIME;
      // Gather just finished steering the ship to centre — that's the real launch point for
      // the fly-up-and-off below.
      run.warpStartX = run.player.x;
      run.warpStartY = run.player.y;
    }
    updatePickups(run, dt);
    return;
  }

  updateAllySquad(run, dt);

  // Position is fully scripted from here on — not blended with player input — so a lingering
  // touch from tapping the choice card can't drag the ship off wherever it's supposed to
  // arrive. Bookkept by hand every frame, the same reasoning as updateWarp()'s own version.
  run.player.prevX = run.player.x;
  run.player.prevY = run.player.y;
  const center = arenaCenter();
  const restY = arena.top + arena.height * run.nextSpawnFy;

  if (run.warpPhase === "accel") {
    run.transition -= dt;
    const t = easeInOut(warpProgress(run));
    // Straight up from wherever gather actually left it — see updateWarp()'s own version of
    // this for why it doesn't also drift toward centre while climbing.
    run.player.x = run.warpStartX;
    run.player.y = lerp(run.warpStartY, arena.top - WARP_EXIT_MARGIN, t);
    followGirlfriendThroughWarp(run);
    if (run.transition <= 0) {
      run.transition = 0;
      run.warpPhase = "cruise";
      // The choice screen only actually appears once cruise is reached — see main.js's
      // presentChoice(), which reads this flag exactly the way it already does for a
      // pedestal choice, and only differs in that it does *not* freeze anything while this
      // particular flag is what triggered it.
      run.awaitingChoice = true;
    }
  } else if (run.warpPhase === "cruise") {
    // Held clear off the top of the whole visible frame for the cruise leg — there is nothing
    // to animate toward until the player actually picks and endOrbCruise() sets up the inbound
    // leg, and it needs to actually be gone, not lingering underneath the HUD's own beat bar.
    run.player.x = center.x;
    run.player.y = arena.top - WARP_EXIT_MARGIN;
    followGirlfriendThroughWarp(run);
  } else if (run.warpPhase === "decel") {
    run.transition -= dt;
    const t = easeInOut(warpProgress(run));
    run.player.y = lerp(arena.bottom + WARP_ENTRY_MARGIN, restY, t);
    if (run.transition <= 0) {
      run.transition = 0;
      run.warpMode = "";
      run.warpPhase = "";
      run.warpSwapped = false;
      run.warpFloorJump = false;
      // Forced rather than trusted to the lerp above having landed exactly on t=1 — same
      // reasoning as updateWarp()'s own end-of-jump snap.
      run.player.x = center.x;
      run.player.y = restY;
      run.player.prevX = run.player.x;
      run.player.prevY = run.player.y;
      // Same reasoning as updateWarp()'s own end-of-jump clear: any salvage still uncaught
      // when decel finishes is lost, not inherited by the room it lands in.
      clearPickups();
    }
    // After any snap above, not before — see updateWarp()'s own version of this note.
    followGirlfriendThroughWarp(run);
  }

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
/**
 * Steers the ship to the arena's centre before a jump launches, both for the walkout case
 * (beginTransition) and for the orb jump's own gather leg — a jump that visibly starts from
 * the same spot every time reads as a real departure point, not just wherever the fight
 * stopped, and it guarantees the next room's enterRoom() always lands somewhere safely clear
 * of that room's own exit. A brief real attempt at tracking wherever the player actually was
 * (as a fraction of the arena) shipped and was reverted: it could land the ship inside the new
 * room's exit trigger radius and fire a second jump before the room was ever seen.
 * @param {Run} run
 */
function captureNextSpawn(run) {
  run.nextSpawnFx = 0.5;
  run.nextSpawnFy = 0.65;
}

/**
 * Test-only shortcut: drops the player straight into the bounty hunter encounter from
 * wherever a fresh run starts, instead of having to actually play up to room 4. Mirrors
 * exactly what beginTransition() itself does the moment shouldInterceptForBountyHunter()
 * trips, just triggered on demand rather than by reaching room 3's own exit.
 * @param {Run} run
 */
export function debugForceBountyEncounter(run) {
  run.roomIndex = 2;
  clearEnemies();
  clearProjectiles();
  resetAsteroids();
  resetAsteroidField();
  clearPickups();
  run.summons.companions.length = 0;
  beginBountyWarp(run);
  run.transitionTotal = TRANSITION_TIME;
  run.transition = run.transitionTotal;
  run.warpSwapped = false;
}

/**
 * Actually strikes the boss down, once the post-orbit beat is over — see the "orbit" branch
 * of updateRun(). Used to be the moment the ten-ship strike wing got called in; that whole
 * wing is gone now, replaced by the boss's own four-explosion sendoff (see the BOSS_DEATH
 * handler in feedback.js), so this just kills it outright and lets that handler do the rest.
 * The heal pickup this always left behind survives that sendoff untouched — see
 * BOSS_DEFEAT_SEQUENCE_DELAY's own doc comment for why.
 * @param {Run} run
 */
function defeatBoss(run) {
  const boss = run.room?.boss;
  if (!boss || boss.dead) return;
  boss.health = 0;
  boss.dead = true;
  dropPickup("heal", boss.x, boss.y, run.player.stats.maxHealth, run.rng.next);
  emit(EVENTS.BOSS_DEATH, { x: boss.x, y: boss.y, color: boss.color, radius: boss.radius, room: run.room });
}

function beginTransition(run) {
  // The bounty hunter gets first refusal on this exact jump — see bountyhunter.js. When it
  // fires, the real transition below never starts; it picks back up once the encounter
  // resolves (see updateBountyEncounter()'s own call back into this same function).
  if (shouldInterceptForBountyHunter(run)) {
    // Whatever's left of the old room's own fight stays behind — including any enemy still
    // standing, which used to carry straight over into the encounter with the player.
    clearEnemies();
    clearProjectiles();
    resetMissiles();
    resetVortices(run);
    clearEffects();
    resetAsteroids();
    resetAsteroidField();
    clearPickups();
    run.summons.companions.length = 0;
    beginBountyWarp(run);
    run.transitionTotal = TRANSITION_TIME;
    run.transition = run.transitionTotal;
    run.warpSwapped = false;
    // Same reasoning as the ordinary jump's own emit below: whatever comms are still queued
    // up belong to the room being left behind, not the encounter about to start.
    emit(EVENTS.ROOM_TRANSITION, { floorJump: false });
    return;
  }

  captureNextSpawn(run);
  // The outbound leg's fly-up-and-off animates from wherever the ship actually was the
  // instant this launched, not a fixed point.
  run.warpStartX = run.player.x;
  run.warpStartY = run.player.y;
  // Whether this jump leaves the floor entirely has to be decided here, before `advance()`
  // moves the counters, because it sets how long the jump runs for.
  run.warpFloorJump = run.roomIndex + 1 >= run.plan.length;
  run.transitionTotal = run.warpFloorJump ? FLOOR_TRANSITION_TIME : TRANSITION_TIME;
  run.transition = run.transitionTotal;
  run.warpSwapped = false;
  clearProjectiles();
  resetMissiles();
  resetVortices(run);
  clearEffects();
  // The old room's scenery has to actually go, not just sit frozen on screen until the room
  // itself swaps at the midpoint — an asteroid, a coin still sitting there uncollected, or an
  // escort that isn't moving because updateSummons() does not run mid-jump, all read as
  // following the ship rather than being left behind if they are still visible when it
  // leaves. Any gold still on the ground here is genuinely lost, not banked — this is the
  // door-triggered jump, and whatever was not picked up before reaching the door was the
  // player's to grab and wasn't. The escorts due at the *next* room are deployed fresh once
  // it actually arrives (see enterRoom()), so clearing them here costs nothing they were
  // owed. Missiles/particles are cleared for the same reason — a rocket still crossing the
  // screen or an impact still fizzling out both belong to the room the ship is leaving.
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
  // Captured here, before the gather leg's own deliberate glide-to-centre (see
  // updateOrbWarp()) ever touches player.x/y — this is genuinely where the fight ended, not
  // where the departure animation later steers the ship for its own reasons.
  captureNextSpawn(run);
  run.warpMode = "orb";
  run.warpPhase = "gather";
  run.warpGatherTimer = 0;
  run.transitionTotal = 0;
  run.transition = 0;
  run.warpFloorJump = false;
  run.warpSwapped = false;
  clearProjectiles();
  resetMissiles();
  resetVortices(run);
  clearEffects();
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
  advance(run);
  run.warpSwapped = true;

  // enterRoom() (inside advance()) already placed the ship at its real resting spot for
  // updateOrbWarp()'s decel leg to read back out (via nextSpawnFy) — drop it below the new
  // room's bottom edge, on the centre column, to actually start that leg from.
  const center = arenaCenter();
  run.player.x = center.x;
  run.player.y = arena.bottom + WARP_ENTRY_MARGIN;
  run.player.prevX = run.player.x;
  run.player.prevY = run.player.y;

  run.warpPhase = "decel";
  run.transitionTotal = ORB_DECEL_TIME;
  run.transition = ORB_DECEL_TIME;
}

/** Moves to the next room, or the next floor, or ends the game in victory. */
function advance(run) {
  // Captured before the reset below clears it — enterRoom() at the bottom of this function
  // would otherwise roll room 1-1 its own combat track the instant this returns.
  const leavingTutorial = run.tutorial;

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
    recalcStats(run.player, run.acquired, run.metaLevels, run.classId, 0, 0, run.hangarEnergy, run.hangarWeapon);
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
    const nextPlan = generateFloorPlan(run.rng, run.floorIndex);
    run.plan = applyForcedType(run, nextPlan.types);
    run.rewardPlan = nextPlan.rewards;
    run.cometRoomIndex = nextPlan.cometRoomIndex;
    run.snakeRoomIndices = nextPlan.snakeRoomIndices;
    run.bountyTriggerRoomIndex = pickBountyTriggerRoomIndex(run.rng, run.floorIndex);
    run.chainerFloorSpawns = 0;
    run.comet = createCometState();
    // A whole floor just ended, not just a room — the presentation layer marks that with a
    // beat of silence before the next floor's track picks up.
    emit(EVENTS.FLOOR_CLEAR, { floorIndex: run.floorIndex });
  }

  enterRoom(run);

  // Room 1-1 keeps whatever the tutorial was already playing (the calm main-menu track)
  // instead of picking its own combat one — the player already spent the whole tutorial
  // hearing it, and the real fight starting is not the moment to swap it out from under them.
  // enterRoom() just above already set the beat clock to the fresh combat track it originally
  // rolled, so that has to be corrected right along with the track itself, or the beat-synced
  // wave/enemy timing would run to a tempo the audible music no longer matches.
  if (leavingTutorial) {
    run.room.track = MUSIC.mainMenuTrack;
    setBpm(MUSIC.mainMenuTrack.bpm);
  }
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
  } else if (run.choiceThenTransition) {
    run.choiceThenTransition = false;
    beginTransition(run);
  }
}

/**
 * Modo Infinity's own stand-in for the player's tap: picks uniformly at random from whatever
 * options are currently on offer and applies it exactly as chooseAbility() would, so nothing
 * about the run's shape changes — no screen ever has to open for it. Uses the run's own seeded
 * rng, same as rollChoices() building the options in the first place, so a replay from the
 * same seed always picks the same ability every time.
 * @param {Run} run
 */
export function autoChooseAbility(run) {
  if (!run.awaitingChoice || run.pendingChoices.length === 0) return;
  const pick = run.rng.pick(run.pendingChoices);
  chooseAbility(run, pick.id);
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
