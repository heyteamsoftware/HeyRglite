/**
 * Headless QA simulator.
 *
 * Runs complete games in Node with no canvas and no DOM, driving the real engine with a bot
 * that moves and picks abilities. Every run is seeded, so a failure is reported with the
 * seed that produced it and can be replayed exactly.
 *
 *   node tools/simulate.js --runs=500
 *   node tools/simulate.js --runs=20 --seed=12345 --verbose
 *
 * It fails the process on any of: NaN or Infinity anywhere in the simulation state, an
 * uncaught exception, a room that cannot be cleared, or a stat outside its legal band.
 */

import { setArena } from "../src/game/arena.js";
import { createRun, updateRun, chooseAbility, pedestalAvailable } from "../src/game/run.js";
import { enemies } from "../src/game/enemies.js";
import { playerShots, enemyShots } from "../src/game/projectiles.js";
import { pickups } from "../src/game/pickups.js";
import { asteroids } from "../src/game/asteroids.js";
import { input } from "../src/core/input.js";
import { STEP } from "../src/core/loop.js";
import { ABILITY_COUNT } from "../src/data/abilities.js";

/** A tall phone's logical viewport, the shape the game is designed around. */
const WIDTH = 480;
const HEIGHT = 900;

/** Hard stop per run, in simulated seconds, so a stuck room is reported instead of hanging. */
const MAX_RUN_SECONDS = 60 * 45;
/** A room that has not been cleared in this long is considered unclearable. */
const MAX_ROOM_SECONDS = 180;

const args = parseArgs(process.argv.slice(2));
const runCount = args.runs ?? 100;
const baseSeed = args.seed ?? 1;
const verbose = Boolean(args.verbose);

/** @type {string[]} */
const failures = [];
const floorHistogram = new Map();
const durations = [];
let totalChoices = 0;
const abilitiesSeen = new Set();

console.log(`Simulating ${runCount} runs (${ABILITY_COUNT} abilities in the pool)...\n`);

for (let i = 0; i < runCount; i++) {
  const seed = baseSeed + i;
  try {
    const result = simulate(seed);
    floorHistogram.set(result.floor, (floorHistogram.get(result.floor) ?? 0) + 1);
    durations.push(result.time);
    totalChoices += result.choices;
    for (const id of result.abilities) abilitiesSeen.add(id);
    if (verbose) {
      console.log(
        `  seed ${seed}: floor ${result.floor}-${result.room}, ${format(result.time)}, ` +
          `${result.kills} kills, ${result.abilities.length} abilities` +
          (result.won ? ", WON" : ""),
      );
    }
  } catch (error) {
    failures.push(`seed ${seed}: ${error instanceof Error ? error.message : error}`);
  }
}

report();

/**
 * Plays one full run to death or victory.
 * @param {number} seed
 */
function simulate(seed) {
  setArena(WIDTH, HEIGHT);
  const run = createRun(seed, {});

  let elapsed = 0;
  let roomTimer = 0;
  let lastRoomKey = roomKey(run);
  let choices = 0;

  while (!run.over) {
    // The bot: drifts toward open space and away from the nearest threat. It is not trying
    // to play well, only to exercise movement, collision and the exit trigger.
    driveBot(run);

    updateRun(run, STEP);
    elapsed += STEP;
    roomTimer += STEP;

    assertFinite(run, seed);
    assertStatsSane(run, seed);

    // The choice blocks the simulation exactly as it does in the game, and comes from the
    // same code path the interface reads.
    if (run.awaitingChoice) {
      const options = run.pendingChoices;
      if (options.length > 0) {
        chooseAbility(run, options[run.rng.int(0, options.length - 1)].id);
        choices++;
      } else {
        run.awaitingChoice = false;
      }
    }

    // Last-resort trace: in the final seconds before a stall is declared, log every live
    // shot and how close it is to the survivor.
    if (verbose && roomTimer > MAX_ROOM_SECONDS - 2 && enemies.count === 1) {
      const target = enemies.items[0];
      console.log(
        `  t=${roomTimer.toFixed(2)} player@${run.player.x.toFixed(0)},${run.player.y.toFixed(0)}` +
          ` v=${run.player.velocityX.toFixed(0)},${run.player.velocityY.toFixed(0)}` +
          ` still=${run.player.isStill} input=${input.active}/${input.magnitude.toFixed(2)}` +
          ` dist=${Math.hypot(target.x - run.player.x, target.y - run.player.y).toFixed(0)}` +
          ` range=${run.player.stats.range.toFixed(0)} star=${run.player.starActive.toFixed(2)}`,
      );
      for (let i = 0; i < playerShots.count; i++) {
        const shot = playerShots.items[i];
        console.log(
          `    t=${roomTimer.toFixed(2)} shot@${shot.x.toFixed(0)},${shot.y.toFixed(0)}` +
            ` v=${Math.hypot(shot.vx, shot.vy).toFixed(0)} r=${shot.radius}` +
            ` dmg=${shot.damage.toFixed(0)} life=${shot.life.toFixed(2)}` +
            ` gap=${(Math.hypot(target.x - shot.x, target.y - shot.y) - target.size - shot.radius).toFixed(1)}`,
        );
      }
    }

    const key = roomKey(run);
    if (key !== lastRoomKey) {
      lastRoomKey = key;
      roomTimer = 0;
    } else if (roomTimer > MAX_ROOM_SECONDS) {
      const boss = run.room?.boss;
      // A stalled boss room is almost never "not enough damage" any more — the fight is won
      // by collecting orbs, so what matters is how many have dropped, how many were picked
      // up, whether any are still lying on the floor, and whether the strike wing was called.
      let bossInfo = "";
      if (boss) {
        const loose = [];
        for (let i = 0; i < pickups.count; i++) {
          const p = pickups.items[i];
          if (p.kind !== "bossOrb") continue;
          loose.push(`${p.value > 0 ? "gold" : "green"}@${Math.round(p.x)},${Math.round(p.y)}`);
        }
        bossInfo =
          `, boss ${boss.id} at ${Math.round((boss.health / boss.maxHealth) * 100)}% ` +
          `phase ${boss.phase}/${boss.phaseCount}, ${boss.parts.filter((p) => p.alive).length} parts alive` +
          `, deactivated ${boss.deactivated}, orbs dropped ${boss.orbsDropped}, collected ${run.bossOrbs}` +
          `, loose orbs [${loose.join(" ")}]` +
          `, squad ${run.allySquad.active ? `${run.allySquad.mode}/${run.allySquad.phase}` : "idle"}`;
      }
      const stuck = [];
      for (let i = 0; i < enemies.count; i++) {
        const e = enemies.items[i];
        // Whether the player could target it at all, which separates "cannot hit it" from
        // "cannot kill it".
        const dist = Math.hypot(e.x - run.player.x, e.y - run.player.y);
        const targetable = dist <= run.player.stats.range;
        stuck.push(
          `${e.id}@${Math.round(e.x)},${Math.round(e.y)} hp ${e.health.toFixed(0)}/${e.maxHealth.toFixed(0)}` +
            ` dist ${Math.round(dist)} ${targetable ? "targetable" : "OUT OF RANGE"}` +
            ` slow ${e.slow.toFixed(2)} shield ${e.shield.toFixed(0)}`,
        );
      }
      // What is physically in the way. A full-health enemy after three minutes of firing
      // means something is eating the shots, and an asteroid parked in the firing line is
      // the usual suspect.
      const rocks = [];
      for (let a = 0; a < asteroids.count; a++) {
        const rock = asteroids.items[a];
        rocks.push(`@${Math.round(rock.x)},${Math.round(rock.y)} r${Math.round(rock.radius)}`);
      }
      // A room stalled with nothing left alive is never a damage problem — it is the room's
      // own bookkeeping: a wave still queued behind a door, or a reward orb the exit is
      // waiting on. Both have caused real stalls, so both are dumped here by name.
      const room = run.room;
      const kinds = [];
      for (let i = 0; i < pickups.count; i++) kinds.push(pickups.items[i].kind);
      const roomInfo = room
        ? `, track ${room.track?.bpm}bpm, wave ${room.waveIndex}/${room.waveCount}` +
          `, pending ${room.pending.length}` +
          ` delays[${room.pending.slice(0, 6).map((p) => p.delay.toFixed(1)).join(",")}]` +
          `, orbPending ${room.abilityOrbPending}, pickups [${kinds.join(",")}]`
        : "";
      throw new Error(
        `room ${key} could not be cleared in ${MAX_ROOM_SECONDS}s ` +
          `asteroids [${rocks.join(" ")}]${roomInfo} ` +
          `(${enemies.count} enemies alive, state "${run.room?.state}"${bossInfo})` +
          (stuck.length > 0 ? ` [${stuck.join("; ")}]` : "") +
          ` player@${Math.round(run.player.x)},${Math.round(run.player.y)}` +
          ` dmg ${run.player.stats.damage.toFixed(1)} rate ${run.player.stats.fireRate.toFixed(1)}` +
          ` range ${Math.round(run.player.stats.range)} speed ${Math.round(run.player.stats.projectileSpeed)}` +
          ` weapon "${run.player.stats.weapon}" shots ${playerShots.count}` +
          ` cooldown ${run.weapon.cooldown.toFixed(2)} echoes ${run.weapon.echoes.length}` +
          ` pierce ${run.player.stats.pierce} homing ${run.player.stats.homing.toFixed(2)}` +
          ` boomerang ${run.player.stats.boomerang} bounce ${run.player.stats.bounce}` +
          ` | run damage ${Math.round(run.damageDealt)} over ${run.shotsLanded} landed hits`,
      );
    }

    if (elapsed > MAX_RUN_SECONDS) throw new Error("run exceeded the time limit");
  }

  return {
    floor: run.floorIndex,
    room: run.roomIndex + 1,
    time: run.time,
    kills: run.kills,
    won: run.won,
    choices,
    abilities: run.acquired.map((entry) => entry.id),
  };
}

/**
 * Steers the bot. It fakes the joystick rather than bypassing it, so the real input path is
 * exercised too.
 * @param {ReturnType<typeof createRun>} run
 */
function driveBot(run) {
  const player = run.player;

  // Once the room is clear the bot lets go of the screen, exactly as a player would, and the
  // character's own auto-walk takes it through the loot and out of the door. That means this
  // simulation exercises the real autopilot rather than steering around it.
  if (run.room?.state === "cleared") {
    // The autopilot deliberately stands down while a pedestal is untaken, because stepping
    // on one is a decision. So the bot makes that decision: it goes and takes it, which is
    // also what puts the treasure, shop and altar paths under test.
    const pending = run.room.pedestals.find((item) => pedestalAvailable(run, item));
    if (pending) {
      aimAt(player, pending.x, pending.y);
      return;
    }
    input.active = false;
    input.magnitude = 0;
    return;
  }

  // A boss can only be killed by collecting the orbs it sheds each phase, so going and
  // picking them up outranks everything else in the room. Without this the bot would fight a
  // boss it is structurally incapable of killing and every boss room would report a stall.
  const orb = nearestBossOrb(player);
  if (orb) {
    aimAt(player, orb.x, orb.y);
    return;
  }

  /** @type {any} */
  let nearest = null;
  let bestSq = Infinity;
  for (let i = 0; i < enemies.count; i++) {
    const e = enemies.items[i];
    const dx = e.x - player.x;
    const dy = e.y - player.y;
    const distSq = dx * dx + dy * dy;
    if (distSq < bestSq) {
      bestSq = distSq;
      nearest = e;
    }
  }

  // The boss counts as a target too. Without this the bot loiters at the bottom of a boss
  // room while its shots expire in mid-air, and reports a perfectly winnable fight as
  // unclearable.
  const boss = run.room?.boss;
  if (boss && !boss.dead) {
    const living = boss.parts.filter((part) => part.alive);
    const bx = living.length > 0 ? boss.x + living[0].ox : boss.x;
    const by = living.length > 0 ? boss.y + living[0].oy : boss.y;
    const distSq = (bx - player.x) ** 2 + (by - player.y) ** 2;
    if (distSq < bestSq) {
      bestSq = distSq;
      nearest = { x: bx, y: by };
    }
  }

  const range = player.stats.range;

  // Never back away from a boss: it is the only thing in the room worth being near.
  const facingBoss = Boolean(run.room?.boss && !run.room.boss.dead);

  if (nearest && bestSq < 130 * 130 && !facingBoss && enemies.count !== 1) {
    // Too close: back away, which is what a real player does. Skipped with exactly one enemy
    // left (see the `enemies.count === 1` branch below) — otherwise a stationary target (a
    // turret, say) sitting right at this threshold and a player idle-drifting near it can trade
    // "too close, back off" against its own drift back in forever, which is exactly the "bot
    // orbited a corner turret for three minutes" stall that branch's own comment already
    // describes; this just makes sure that fix actually wins the tie against this one instead
    // of losing to it every time the last enemy happens to be within backing-off range.
    aimAt(player, player.x - (nearest.x - player.x), player.y - (nearest.y - player.y));
  } else if (nearest && bestSq > (range * 0.7) ** 2) {
    // Too far to shoot: close in. Without this the bot stalemates against anything that
    // flees, such as the healer, and reports a false "unclearable room".
    aimAt(player, nearest.x, nearest.y);
  } else if (enemies.count === 1) {
    // One enemy left: walk it down instead of drifting. Idle drift is uncorrelated with
    // where the survivor actually is, so at long-but-legal range the bot wanders in and out
    // of the "close in" threshold forever while its converging fan straddles a small target.
    // That produced two different false stalls — a healer kiting at a fixed speed no build
    // can catch by accident, and a corner turret the bot orbited for three minutes. With
    // nothing else in the room there is nothing to dodge and no reason to keep distance, so
    // closing all the way is strictly better and is what a real player does.
    aimAt(player, nearest.x, nearest.y);
  } else {
    // Something in the room is out of reach while something else is not: advance on the far
    // one rather than drifting. A spawner (a mothership parked at the top of the arena, well
    // beyond weapon range) feeds an endless stream of minions into the bot's face, so the
    // "nearest enemy is comfortably in range" test stays satisfied forever and the bot never
    // closes on the only thing whose death would actually end the room. Auto-fire keeps
    // shooting the nearest target the whole way in, so this costs nothing and is exactly what
    // a real player does: push up the screen while still killing whatever is in front.
    const far = farthestOutOfRange(player, range);
    if (far) {
      aimAt(player, far.x, far.y);
    } else {
      // Idle drift keeps the player moving so movement-conditional abilities are exercised.
      aimAt(player, player.x + Math.sin(run.time * 0.7) * 100, player.y + Math.cos(run.time) * 100);
    }
  }
}

/**
 * The enemy sitting furthest outside weapon range, or null when everything is reachable.
 * Furthest rather than nearest on purpose: the thing parked at the very back of the room is
 * almost always the spawner holding the fight open.
 * @param {{x:number, y:number}} player @param {number} range
 * @returns {{x:number, y:number}|null}
 */
function farthestOutOfRange(player, range) {
  /** @type {{x:number, y:number}|null} */
  let best = null;
  let bestSq = range * range;
  for (let i = 0; i < enemies.count; i++) {
    const e = enemies.items[i];
    const distSq = (e.x - player.x) ** 2 + (e.y - player.y) ** 2;
    if (distSq > bestSq) {
      bestSq = distSq;
      best = e;
    }
  }
  return best;
}

/**
 * The closest boss orb on the floor, or null if there are none.
 * @param {{x:number, y:number}} player
 * @returns {{x:number, y:number}|null}
 */
function nearestBossOrb(player) {
  /** @type {any} */
  let best = null;
  let bestSq = Infinity;
  for (let i = 0; i < pickups.count; i++) {
    const p = pickups.items[i];
    if (p.kind !== "bossOrb") continue;
    const distSq = (p.x - player.x) ** 2 + (p.y - player.y) ** 2;
    if (distSq < bestSq) {
      bestSq = distSq;
      best = p;
    }
  }
  return best;
}

/** Points the fake joystick from the player toward a target. */
function aimAt(player, x, y) {
  const dx = x - player.x;
  const dy = y - player.y;
  const distance = Math.hypot(dx, dy) || 1;
  input.active = true;
  input.x = dx / distance;
  input.y = dy / distance;
  input.magnitude = 1;
}

function roomKey(run) {
  return `${run.floorIndex}-${run.roomIndex}`;
}

/** Fails on any non-finite number in the parts of the state that must stay numeric. */
function assertFinite(run, seed) {
  const player = run.player;
  check(player.x, "player.x");
  check(player.y, "player.y");
  check(player.health, "player.health");
  check(player.shield, "player.shield");

  for (const [key, value] of Object.entries(player.stats)) {
    if (typeof value === "number") check(value, `stats.${key}`);
  }

  for (let i = 0; i < enemies.count; i++) {
    check(enemies.items[i].x, "enemy.x");
    check(enemies.items[i].y, "enemy.y");
    check(enemies.items[i].health, "enemy.health");
  }
  for (const pool of [playerShots, enemyShots]) {
    for (let i = 0; i < pool.count; i++) {
      check(pool.items[i].x, "shot.x");
      check(pool.items[i].y, "shot.y");
      check(pool.items[i].damage, "shot.damage");
    }
  }

  function check(value, label) {
    if (!Number.isFinite(value)) {
      throw new Error(`${label} became ${value} (seed ${seed})`);
    }
  }
}

/** Fails on a stat outside the band the engine promises to keep it in. */
function assertStatsSane(run, seed) {
  const s = run.player.stats;
  if (s.maxHealth <= 0) throw new Error(`maxHealth fell to ${s.maxHealth}`);
  if (s.damage <= 0) throw new Error(`damage fell to ${s.damage}`);
  if (s.fireRate <= 0 || s.fireRate > 20) throw new Error(`fireRate is ${s.fireRate}`);
  if (s.speed <= 0) throw new Error(`speed fell to ${s.speed}`);
  if (run.player.health > s.maxHealth + 0.001) {
    throw new Error(`health ${run.player.health} exceeds maxHealth ${s.maxHealth}`);
  }
  if (run.player.health < 0) throw new Error(`health went negative: ${run.player.health}`);
}

function report() {
  console.log("\n--- Results ---");

  const sorted = [...floorHistogram.entries()].sort((a, b) => a[0] - b[0]);
  for (const [floor, count] of sorted) {
    const bar = "#".repeat(Math.round((count / runCount) * 40));
    console.log(`  floor ${floor}: ${String(count).padStart(4)}  ${bar}`);
  }

  if (durations.length > 0) {
    durations.sort((a, b) => a - b);
    const median = durations[Math.floor(durations.length / 2)];
    const mean = durations.reduce((a, b) => a + b, 0) / durations.length;
    console.log(`\n  duration  median ${format(median)}  mean ${format(mean)}`);
    console.log(`  choices   ${(totalChoices / Math.max(1, durations.length)).toFixed(1)} per run`);
    console.log(`  coverage  ${abilitiesSeen.size}/${ABILITY_COUNT} abilities drawn`);
  }

  if (failures.length > 0) {
    console.log(`\n${failures.length} FAILURES:`);
    for (const failure of failures.slice(0, 20)) console.log(`  ${failure}`);
    if (failures.length > 20) console.log(`  ...and ${failures.length - 20} more`);
    process.exit(1);
  }

  console.log("\nNo failures.");
}

function format(seconds) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function parseArgs(argv) {
  /** @type {Record<string, any>} */
  const out = {};
  for (const arg of argv) {
    const match = /^--([^=]+)(?:=(.*))?$/.exec(arg);
    if (!match) continue;
    const [, key, value] = match;
    out[key] = value === undefined ? true : Number.isNaN(Number(value)) ? value : Number(value);
  }
  return out;
}
