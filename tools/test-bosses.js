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
import { arena } from "../src/game/arena.js";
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
    rng: {
      next: () => 0.5,
      int: () => 0,
      chance: () => true,
      range: (min, max) => (min + max) / 2,
    },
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

  // Drive the boss down through its whole health bar, so every phase is entered and run. A
  // boss can no longer die from damage — it switches itself off once the final phase's health
  // is gone — so that is what this drives it to, since reaching it is the fight's actual win
  // condition and the one thing that must never be unreachable.
  let restSteps = 0;
  let exposedReported = false;
  // A boss can only be beaten while it is on screen. If it ever goes fully invisible — off
  // arena, submerged, no living unlocked segment drawn — for longer than any of its own
  // legitimate mechanics should hide it, that is not a telegraph, it is broken: the serpent's
  // resurface point once landed just past its own "gone too far, dive again" margin, so it
  // dove straight back under forever, invisible, the moment it ever left the arena. Scoped to
  // bosses that expose an `units` list with a `sub` (submerged) flag — the only shape that
  // can currently vanish this way.
  let invisibleFor = 0;
  let invisibleReported = false;
  while (restSteps < 60 * 2 && steps < 60 * 60 * 4) {
    if (boss.deactivated) restSteps++;
    // Move the player around, so position-dependent attacks all get exercised.
    run.time += STEP;
    run.player.x = 240 + Math.sin(run.time * 1.7) * 150;
    run.player.y = 640 + Math.cos(run.time * 1.1) * 120;

    updateBoss(boss, run, STEP);
    steps++;

    peakBullets = Math.max(peakBullets, enemyShots.count);
    hazardsSeen = Math.max(hazardsSeen, boss.hazards.length);

    // A boss that declares a weak point must always have exactly one standing while it is
    // still fighting. This is not a style rule: combat.js only refuses to let shots through
    // to the body *while some part is alive*, so the moment a boss is left with none, its
    // whole body silently becomes a legal target and whatever mechanic the weak point was
    // enforcing evaporates. That is precisely how the serpent broke the first time.
    if (!boss.deactivated && BOSSES[id].orbsRequired && boss.parts.length > 0) {
      const standing = boss.parts.filter((part) => part.alive).length;
      if (standing === 0 && !exposedReported) {
        exposedReported = true;
        failures.push(
          `${id}: ran with no living weak point, exposing its whole body to damage`,
        );
      }
    }

    // Every hazard must warn before it can hurt. This is the fairness contract.
    for (const hazard of boss.hazards) {
      if (hazard.active && hazard.warn > 0) {
        failures.push(`${id}: hazard active while still warning`);
      }
      if (hazard.damage > 0 && hazard.warn <= 0 && !hazard.active) {
        failures.push(`${id}: hazard can damage before it activated`);
      }
    }

    if (!boss.deactivated && Array.isArray(boss.units) && boss.units.length > 0) {
      const headOut =
        boss.state === "burrowed" ||
        boss.x < arena.left ||
        boss.x > arena.right ||
        boss.y < arena.top ||
        boss.y > arena.bottom;
      const visible = boss.units.some((u) => u.alive && !u.sub);
      if (headOut && !visible) {
        invisibleFor += STEP;
        if (invisibleFor > 2 && !invisibleReported) {
          invisibleReported = true;
          failures.push(
            `${id}: went fully invisible (off-arena head, no visible body) for over 2s ` +
              `straight — a real fight would look stuck`,
          );
        }
      } else {
        invisibleFor = 0;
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
    if (steps % 3 === 0) {
      const chip = boss.maxHealth / 400;
      const target = boss.parts.find((part) => part.alive);
      if (target) damageBoss(boss, chip, boss.x + target.ox, boss.y + target.oy, run.rng);
      else damageBoss(boss, chip, boss.x, boss.y + 40, run.rng);
    }
  }

  // A boss is no longer killable by damage at all — it is finished by collecting the orbs it
  // sheds, which is the player's job and not this test's. What this test still owns is that
  // damage drives it all the way through its phases and that every orb it owes gets shed:
  // an orb that never drops is an unwinnable fight, which is the one failure mode the new
  // mechanic can produce.
  if (boss.phase < boss.phaseCount) {
    failures.push(`${id}: only reached phase ${boss.phase} of ${boss.phaseCount}`);
  }
  if (!boss.deactivated) {
    failures.push(`${id}: never reached its deactivated state, so it can never be beaten`);
  }
  const required = BOSSES[id].orbsRequired ?? boss.phaseCount;
  if (boss.orbsDropped < required) {
    failures.push(
      `${id}: shed ${boss.orbsDropped} of the ${required} orbs it needs to be beatable`,
    );
  }
  // A boss whose own body is its layered defence carries no generic plates to break.
  if (BOSSES[id].shieldStyle !== "none" && boss.shields.some((s) => s.alive)) {
    failures.push(`${id}: finished the fight with a shield still up`);
  }
  if (run.hurtEvents + peakBullets + hazardsSeen === 0) {
    failures.push(`${id}: never threatened the player in any way`);
  }

  // A boss that retires a piece of its own body every phase must never lose several at once.
  //
  // If a weak point lets overflow damage spill into the bar behind it, one heavy volley
  // vaults several phase thresholds in a single frame and most of the body goes with it —
  // which is what left the serpent as a lone floating ball. Scoped to bosses that actually
  // shed parts: for the others a fast phase cascade costs nothing, since every orb they owe
  // is still paid out. Only reachable with a strong build, which is exactly the case the
  // fixed-rate chip loop above can never produce.
  if (BOSSES[id].partsManaged) {
    const solo = createBoss(id, floor);
    if (solo) {
      const soloRun = makeRun();
      updateBoss(solo, soloRun, STEP);
      const before = solo.phase;
      const target = solo.parts.find((part) => part.alive);
      // An absurd hit: far more than the whole boss is worth.
      const at = target
        ? { x: solo.x + target.ox, y: solo.y + target.oy }
        : { x: solo.x, y: solo.y };
      damageBoss(solo, solo.maxHealth * 10, at.x, at.y, soloRun.rng);
      updateBoss(solo, soloRun, STEP);
      if (solo.phase > before + 1) {
        failures.push(
          `${id}: one hit drove it from phase ${before} to ${solo.phase} — overkill is` +
            ` spilling past its weak point`,
        );
      }
    }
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
