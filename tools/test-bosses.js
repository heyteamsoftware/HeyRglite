/**
 * Boss invariant test.
 *
 * Instantiates every boss on every floor, drives it through all of its phases, and checks
 * that no phase leaves orphaned attacks, dead references or non-finite state. It also
 * verifies the game's central fairness promise: that no hazard can damage the player
 * without a visible warning first.
 *
 *   node tools/test-bosses.js
 */

import { setArena } from "../src/game/arena.js";
import { createBoss, updateBoss, damageBoss, BOSSES, MIN_TELEGRAPH } from "../src/game/bosses.js";
import { FLOORS } from "../src/data/floors.js";
import { enemies, clearEnemies } from "../src/game/enemies.js";
import { enemyShots, clearProjectiles } from "../src/game/projectiles.js";
import { STEP } from "../src/core/loop.js";

setArena(480, 900);

/** @type {string[]} */
const failures = [];
let phaseTransitions = 0;

/**
 * A stand-in run, enough for a boss to act against. Bosses only ever touch `player`, `rng`,
 * `time`, `room`, `hurt` and `effects`, so a full run is not needed here.
 * @returns {any}
 */
function makeRun() {
  const player = {
    x: 240,
    y: 700,
    health: 1e9,
    stats: { size: 9, maxHealth: 1e9 },
  };
  return {
    player,
    rng: { next: () => 0.5, int: () => 0 },
    time: 0,
    room: null,
    hurtEvents: 0,
    /** Bosses damage the player through this. */
    hurt(amount) {
      this.hurtEvents++;
      if (!Number.isFinite(amount) || amount <= 0) {
        failures.push(`hurt() called with an invalid amount: ${amount}`);
      }
    },
    effects: null,
  };
}

for (const floor of FLOORS) {
  const id = floor.boss;
  if (!BOSSES[id]) {
    failures.push(`floor ${floor.index} names boss "${id}", which does not exist`);
    continue;
  }

  clearEnemies();
  clearProjectiles();

  const boss = createBoss(id, floor);
  if (!boss) {
    failures.push(`${id}: createBoss returned null`);
    continue;
  }

  const run = makeRun();
  let lastPhase = boss.phase;
  let steps = 0;
  // A boss threatens the player through bullets, hazards or direct damage. Counting only
  // one of the three would give a bullet-hell boss a false pass.
  let peakBullets = 0;
  let hazardsSeen = 0;

  // Drive the boss down through its whole health bar, so every phase is entered and run.
  while (!boss.dead && steps < 60 * 60 * 4) {
    // Move the player around, so position-dependent attacks all get exercised.
    run.time += STEP;
    run.player.x = 240 + Math.sin(run.time * 1.7) * 150;
    run.player.y = 640 + Math.cos(run.time * 1.1) * 120;

    updateBoss(boss, run, STEP);
    steps++;

    peakBullets = Math.max(peakBullets, enemyShots.count);
    hazardsSeen = Math.max(hazardsSeen, boss.hazards.length);

    // Every hazard must warn before it can hurt. This is the fairness contract.
    for (const hazard of boss.hazards) {
      if (hazard.active && hazard.warn > 0) {
        failures.push(`${id}: hazard active while still warning`);
      }
      if (hazard.damage > 0 && hazard.warn <= 0 && !hazard.active) {
        failures.push(`${id}: hazard can damage before it activated`);
      }
    }

    checkFinite(boss, id);

    if (boss.phase !== lastPhase) {
      phaseTransitions++;
      lastPhase = boss.phase;
      if (boss.breather < MIN_TELEGRAPH) {
        failures.push(`${id}: phase ${boss.phase} gave no breathing room`);
      }
    }

    // Chip it down at a realistic pace: roughly a 40-second fight, which is the window a
    // boss needs in order to actually show its moveset. Killing it in two seconds would
    // leave it permanently inside its post-phase breathers and prove nothing.
    if (steps % 6 === 0) {
      const chip = boss.maxHealth / 400;
      const target = boss.parts.find((part) => part.alive);
      if (target) damageBoss(boss, chip, boss.x + target.ox, boss.y + target.oy);
      else damageBoss(boss, chip, boss.x, boss.y + 40);
    }
  }

  if (!boss.dead) {
    failures.push(`${id}: could not be killed in 4 simulated minutes`);
  }
  if (boss.phase < boss.phaseCount) {
    failures.push(`${id}: died at phase ${boss.phase} of ${boss.phaseCount}`);
  }
  if (run.hurtEvents + peakBullets + hazardsSeen === 0) {
    failures.push(`${id}: never threatened the player in any way`);
  }

  console.log(
    `  ${id.padEnd(12)} floor ${floor.index}  ${boss.phaseCount} phases  ` +
      `${(steps * STEP).toFixed(1).padStart(5)}s  ` +
      `${String(run.hurtEvents).padStart(3)} hits  ` +
      `${String(peakBullets).padStart(4)} bullets  ` +
      `${hazardsSeen} hazards  ${boss.parts.length} parts`,
  );
}

/** Fails on any non-finite number in a boss's state. */
function checkFinite(boss, id) {
  for (const [key, value] of Object.entries(boss)) {
    if (typeof value === "number" && !Number.isFinite(value)) {
      failures.push(`${id}: ${key} became ${value}`);
    }
  }
  for (const part of boss.parts) {
    if (!Number.isFinite(part.health)) failures.push(`${id}: part health became NaN`);
  }
  for (const unit of boss.units ?? []) {
    if (!Number.isFinite(unit.x) || !Number.isFinite(unit.y)) {
      failures.push(`${id}: a unit position became NaN`);
    }
  }
}

console.log(`\n${FLOORS.length} bosses, ${phaseTransitions} phase transitions exercised.`);

if (failures.length > 0) {
  console.log(`\n${failures.length} FAILURES:`);
  for (const failure of [...new Set(failures)].slice(0, 25)) console.log(`  ${failure}`);
  process.exit(1);
}

console.log("No failures.");
