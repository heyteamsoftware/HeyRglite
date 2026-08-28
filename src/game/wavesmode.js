/**
 * Modo Oleadas: one fixed arena, no floors, no doors — the player holds the line against a
 * long run of waves, with elite waves, the bounty hunter, mini-bosses and a mothership swarm
 * event dropped in on a fixed cadence as the wave count climbs, until wave
 * WAVES_MODE_FINAL_WAVE brings in the mega mothership — the mode's actual ending. Beating it
 * wins the run outright, the same terminal state a plain Arcade run reaches after floor 5's
 * boss (see winVictory() in run.js). Unlocked once, after winning a plain Arcade run (see
 * save.wavesModeUnlocked, set in main.js's onDeath()).
 *
 * Reuses the ordinary combat room's whole wave scheduler (see room.js's createRoom()/
 * updateRoom(), both aware of `type === "waves"`) rather than inventing a second one: a
 * "waves" room never calls clearRoom() (its waveCount is Infinity, so updateRoom() never falls
 * through to the auto-clear branch), so the room this file builds simply never ends on its
 * own. Everything below is the event cadence layered on top of that — pushed through the exact
 * same delayed-arrival queues (`mothershipSpawns`/`eliteSpawns`) and the exact same `room.boss`
 * slot a real elite/boss room already uses, so the pausing-while-a-boss-is-up behaviour and the
 * alarm-then-arrival choreography come for free.
 */

import { createRoom, ELITE_ENEMY_IDS, BOSS_INTRO_DURATION, MOTHERSHIP_TITAN_WARP_DELAY } from "./room.js";
import { FLOORS } from "../data/floors.js";
import { createBoss } from "./bosses.js";
import { spawnEnemy, enemies } from "./enemies.js";
import { arena } from "./arena.js";
import { offerChoice, winVictory } from "./run.js";

/** A "waves" room's own fixed room-index — never 0, never a real comet/snake room index (both
 *  -1 when unset), so none of the room-index-keyed special cases elsewhere (the opening-room
 *  gentle wave, the once-per-floor snake) can ever accidentally match it. */
export const WAVES_MODE_ROOM_INDEX = 999;

/** How many waves each synthetic "floor" tier lasts before the next, tougher enemy pool
 *  unlocks — by wave `FLOORS.length * WAVES_MODE_TIER_SPAN` every floor's pool is available and
 *  the continuous endurance multiplier below takes over entirely. */
const WAVES_MODE_TIER_SPAN = 10;

/** Same "layer a mothership + a named elite onto the ongoing waves" shape a real elite room's
 *  own delayed queues use, just a little snappier — Modo Oleadas is meant to read as a
 *  continuous fight, not a fresh alarm-then-pause beat every ten waves. */
const MOTHERSHIP_ARRIVAL_DELAY = 6;
const ELITE_ARRIVAL_DELAY = 8;

/** The bounty hunter's own health, scaled continuously by wave count instead of the 3-slot
 *  floor-tier lookup the real encounter uses — there is no fixed floor to key off here. */
const BOUNTY_BASE_HEALTH_MULT = 1.4;
const BOUNTY_HEALTH_MULT_PER_WAVE = 0.12;

/** Every 25th wave summons one of the five floor bosses at reduced stats — there is no
 *  "mini-boss" roster of its own, so this cycles the same five, toughest-fought-last order a
 *  plain Arcade run would meet them in. */
const MINIBOSS_ORDER = ["sentinel", "swarm", "mirror", "clockmaker", "devourer"];
const MINIBOSS_HEALTH_MULT = 0.42;
const MINIBOSS_DAMAGE_MULT = 0.85;

/** How often Modo Oleadas offers an ability pick, and how wide that pick is — every
 *  WAVES_MODE_CHOICE_INTERVAL waves, WAVES_MODE_CHOICE_COUNT options rather than the ordinary
 *  3-wide roll a combat/elite room grants in Arcade. A narrower, more frequent offer instead of
 *  Arcade's wider, rarer one — a wave here is a much smaller beat than a whole room. */
const WAVES_MODE_CHOICE_INTERVAL = 3;
const WAVES_MODE_CHOICE_COUNT = 2;

/** Modo Oleadas' own real ending: unlike every other set piece here, this one only ever fires
 *  once. Reaching it freezes the wave scheduler for good (see the finale branch below) and
 *  brings in the mega mothership — Modo Oleadas' actual win condition, not one more cycle of
 *  an otherwise endless mode. */
const WAVES_MODE_FINAL_WAVE = 100;

/**
 * A synthetic floor-shaped object for wave `waveIndex`, standing in for `getFloor()` — every
 * per-kill/per-floor formula elsewhere (gold-per-kill, ability rarity odds, the per-floor
 * chainer budget, `waveSize()`'s own elite-gating) reads `floor.index`/`healthScale`/
 * `damageScale`/`enemies`, so this has to shape-match a real `FloorData` rather than being its
 * own thing.
 *
 * The enemy pool and the base health/damage scale both come from whichever of the five real
 * floors' data the current wave has "reached" (one tier every `WAVES_MODE_TIER_SPAN` waves,
 * capping at floor 5's own pool by wave 40) — beyond that point there is no sixth floor to
 * borrow from, so a continuous, ever-so-slowing multiplier keeps difficulty climbing instead.
 * @param {number} waveIndex
 */
function wavesModeFloor(waveIndex) {
  const tier = Math.min(FLOORS.length, 1 + Math.floor(waveIndex / WAVES_MODE_TIER_SPAN));
  const base = FLOORS[tier - 1];
  const beyond = Math.max(0, waveIndex - FLOORS.length * WAVES_MODE_TIER_SPAN);
  const enduranceMult = 1 + Math.sqrt(beyond) * 0.15;
  return {
    index: tier,
    name: "OLEADAS",
    tint: base.tint,
    floorColor: base.floorColor,
    enemies: base.enemies,
    boss: base.boss,
    doors: base.doors,
    waves: base.waves,
    healthScale: base.healthScale * enduranceMult,
    damageScale: base.damageScale * enduranceMult,
  };
}

/** Builds Modo Oleadas' one and only arena. Called once, from run.js's enterRoom(). */
export function createWavesArena(rng) {
  return createRoom(wavesModeFloor(0), WAVES_MODE_ROOM_INDEX, "waves", rng, "", 1, "", false, false);
}

/**
 * @param {import('./run.js').Run} run
 * @returns {{lastHandledWave:number, bossCycleIndex:number, swarmMinisPending:boolean, finalePending:boolean}}
 */
function ensureWavesModeState(run) {
  let state = run.wavesModeState;
  if (!state) {
    state = {
      /** The last waveIndex the cadence checks below already ran for — guards against
       *  re-firing every frame while waveIndex itself sits still between waves. */
      lastHandledWave: 0,
      /** Which of the five bosses triggerMiniBoss() hands out next. */
      bossCycleIndex: 0,
      /** True from the moment a swarm event's three minis are queued until the titan itself
       *  has been queued to follow them in. */
      swarmMinisPending: false,
      /** True from the moment the final wave's mega mothership is queued until it actually
       *  goes down and the run ends in victory. */
      finalePending: false,
    };
    run.wavesModeState = state;
  }
  return state;
}

function countAliveById(id) {
  let n = 0;
  for (let i = 0; i < enemies.count; i++) if (enemies.items[i].id === id) n++;
  return n;
}

function triggerEliteWave(run, room) {
  room.mothershipSpawns.push({
    enemyId: "mothership",
    x: arena.left + arena.width * 0.5,
    y: arena.top + 38,
    timer: MOTHERSHIP_ARRIVAL_DELAY,
  });
  // Same floor >= 3 gate a real elite room uses — an early wave-count player hasn't earned a
  // named threat on top of the mothership yet either.
  if (room.floor.index >= 3) {
    room.eliteSpawns.push({
      enemyId: run.rng.pick(ELITE_ENEMY_IDS),
      x: run.rng.chance(0.5) ? arena.left + 40 : arena.right - 40,
      y: arena.top + arena.height * 0.4,
      timer: ELITE_ARRIVAL_DELAY,
    });
  }
}

function triggerBounty(run, room) {
  const mult = BOUNTY_BASE_HEALTH_MULT + room.waveIndex * BOUNTY_HEALTH_MULT_PER_WAVE;
  const x = run.rng.chance(0.5) ? arena.left + 60 : arena.right - 60;
  spawnEnemy("bountyHunter", x, arena.top + 60, room.floor.healthScale * mult);
}

function triggerMiniBoss(run, room, state) {
  const bossId = MINIBOSS_ORDER[state.bossCycleIndex % MINIBOSS_ORDER.length];
  state.bossCycleIndex++;
  const bossFloor = {
    ...room.floor,
    healthScale: room.floor.healthScale * MINIBOSS_HEALTH_MULT,
    damageScale: room.floor.damageScale * MINIBOSS_DAMAGE_MULT,
  };
  // Setting `room.boss` is the whole trick: updateRoom()'s own boss branch (see room.js) takes
  // over from here, pausing the wave scheduler exactly the way a real boss room's does, until
  // it dies — at which point it flags `wavesModeBossDefeated` instead of clearing the room.
  room.boss = createBoss(bossId, bossFloor);
  room.bossIntroTime = BOSS_INTRO_DURATION;
}

function triggerFinale(run, room, state) {
  state.finalePending = true;
  // No more waves after this — the mega mothership, whatever's already on screen and the
  // player are the entire rest of the fight. Same trick a boss room uses (waveCount capped at
  // the current wave so `waveIndex < waveCount` never trips again), just without a room.boss
  // to pause updateRoom() for it, since the mega is an ordinary (if enormous) enemy, not a
  // real Boss object with phases and orbs.
  room.waveCount = room.waveIndex;
  room.mothershipSpawns.push({
    enemyId: "mothershipMega",
    x: arena.left + arena.width * 0.5,
    y: arena.top + 60,
    timer: MOTHERSHIP_TITAN_WARP_DELAY,
  });
}

function triggerSwarmEvent(room, state) {
  state.swarmMinisPending = true;
  const fractions = [0.25, 0.5, 0.75];
  for (const fx of fractions) {
    room.mothershipSpawns.push({
      enemyId: "mothershipMini",
      x: arena.left + arena.width * fx,
      y: arena.top + 28,
      timer: MOTHERSHIP_ARRIVAL_DELAY,
    });
  }
}

/**
 * The per-frame Modo Oleadas hook, called from updateRun() right after updateRoom(). Syncs the
 * synthetic floor to the current wave and fires whichever milestone event the wave count just
 * crossed — see the module doc for why these ride on room.js's existing machinery rather than
 * their own.
 * @param {import('./run.js').Run} run
 * @param {number} dt
 */
export function updateWavesMode(run, dt) {
  const room = run.room;
  if (!room || room.type !== "waves") return;
  const state = ensureWavesModeState(run);

  if (room.wavesModeBossDefeated) {
    room.wavesModeBossDefeated = false;
    offerChoice(run, "rare");
  }

  if (
    state.swarmMinisPending &&
    countAliveById("mothershipMini") === 0 &&
    room.mothershipSpawns.every((s) => s.enemyId !== "mothershipMini")
  ) {
    state.swarmMinisPending = false;
    room.mothershipSpawns.push({
      enemyId: "mothershipTitan",
      x: arena.left + arena.width * 0.5,
      y: arena.top + 60,
      timer: MOTHERSHIP_TITAN_WARP_DELAY,
    });
  }

  // Modo Oleadas' actual ending: once the mega mothership the finale queued up is dead and
  // nothing is still waiting to bring it in, the run is won outright — see winVictory() in
  // run.js. Checked ahead of the `lastHandledWave` guard below because room.waveCount was
  // capped to the finale's own wave the instant it triggered, so waveIndex never advances
  // again and that guard would otherwise never let this run a second time.
  if (
    state.finalePending &&
    countAliveById("mothershipMega") === 0 &&
    room.mothershipSpawns.every((s) => s.enemyId !== "mothershipMega")
  ) {
    state.finalePending = false;
    winVictory(run);
    return;
  }

  const wave = room.waveIndex;
  if (wave === state.lastHandledWave) return;
  state.lastHandledWave = wave;

  // The synthetic floor (and, with it, run.floorIndex — read by the gold-per-kill formula and
  // the death screen alike) only actually needs recomputing once per wave, not every frame.
  const freshFloor = wavesModeFloor(wave);
  room.floor = freshFloor;
  run.floorIndex = freshFloor.index;

  if (wave === 0) return;

  // The real ending outranks everything else this wave could otherwise also trigger — no
  // ability offer, no elite wave stacked on top of it, just the mega mothership.
  if (wave === WAVES_MODE_FINAL_WAVE) {
    triggerFinale(run, room, state);
    return;
  }

  // Reliable every WAVES_MODE_CHOICE_INTERVAL waves regardless of whatever else this wave also
  // triggers — the run's own sense of "I'm still getting stronger" must never get crowded out
  // by a bigger event. A narrower pick (2 rather than the ordinary 3) is what actually makes
  // the faster cadence work: the real 3-wide roll every combat/elite room grants in Arcade
  // comes with a whole room's worth of a breather to weigh it, which a wave here doesn't have.
  if (wave % WAVES_MODE_CHOICE_INTERVAL === 0) offerChoice(run, "", WAVES_MODE_CHOICE_COUNT);

  // The bigger set-pieces stay mutually exclusive with each other, priority order below —
  // otherwise wave 40 (a multiple of both 10 and 40) would try to throw an elite wave and the
  // swarm event at the same moment.
  if (wave % 40 === 0) {
    triggerSwarmEvent(room, state);
  } else if (wave % 25 === 0 && !room.boss) {
    triggerMiniBoss(run, room, state);
  } else if (wave % 15 === 0) {
    triggerBounty(run, room);
  } else if (wave % 10 === 0) {
    triggerEliteWave(run, room);
  }
}
