/**
 * Reports the meta-currency economy: average Oro (the "cores" save field, shown in the UI as
 * gold — see onDeath() in main.js) banked per run, using the exact same bot as
 * tools/simulate.js. A one-off analysis tool, not part of the regular test suite — run by hand
 * when tuning ship-colour prices.
 *
 * Banked Oro is now simply whatever gold was left unspent when the run ended — no separate
 * formula left to duplicate here, so this only has one number to report, not two.
 *
 *   node tools/economy.js --runs=500
 */

import { setArena } from "../src/game/arena.js";
import { createRun, updateRun, chooseAbility, pedestalAvailable } from "../src/game/run.js";
import { enemies } from "../src/game/enemies.js";
import { input } from "../src/core/input.js";
import { STEP } from "../src/core/loop.js";

const WIDTH = 480;
const HEIGHT = 900;
const MAX_RUN_SECONDS = 60 * 45;
const MAX_ROOM_SECONDS = 180;

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, "").split("=");
    return [k, v === undefined ? true : Number(v) || v];
  }),
);
const runCount = Number(args.runs ?? 300);
const baseSeed = Number(args.seed ?? 1);

const gold = [];
const winGold = [];
const lossGold = [];
let wins = 0;
let failed = 0;

for (let i = 0; i < runCount; i++) {
  const seed = baseSeed + i;
  try {
    const result = simulate(seed);
    const earned = Math.round(result.gold);
    gold.push(earned);
    if (result.won) {
      wins++;
      winGold.push(earned);
    } else {
      lossGold.push(earned);
    }
  } catch {
    failed++;
  }
}

function stats(list) {
  if (list.length === 0) return { mean: 0, median: 0, min: 0, max: 0 };
  const sorted = [...list].sort((a, b) => a - b);
  const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
  const median = sorted[Math.floor(sorted.length / 2)];
  return { mean, median, min: sorted[0], max: sorted[sorted.length - 1] };
}

const all = stats(gold);
const won = stats(winGold);
const lost = stats(lossGold);

console.log(`\n${runCount - failed} runs simulated (${failed} failed, excluded), ${wins} wins\n`);
console.log("Oro banked per run (unspent gold at run end):");
console.log(`  all    mean ${all.mean.toFixed(1)}  median ${all.median}  min ${all.min}  max ${all.max}`);
console.log(`  wins   mean ${won.mean.toFixed(1)}  median ${won.median}  min ${won.min}  max ${won.max}`);
console.log(`  losses mean ${lost.mean.toFixed(1)}  median ${lost.median}  min ${lost.min}  max ${lost.max}`);
console.log(
  `\nOver 100 runs at this mean, expect roughly ${Math.round(all.mean * 100)} total Oro banked.\n`,
);

function simulate(seed) {
  setArena(WIDTH, HEIGHT);
  const run = createRun(seed, {});

  let elapsed = 0;
  let roomTimer = 0;
  let lastRoomKey = `${run.floorIndex}-${run.roomIndex}`;

  while (!run.over) {
    driveBot(run);
    updateRun(run, STEP);
    elapsed += STEP;
    roomTimer += STEP;

    if (run.awaitingChoice) {
      const options = run.pendingChoices;
      if (options.length > 0) {
        chooseAbility(run, options[run.rng.int(0, options.length - 1)].id);
      } else {
        run.awaitingChoice = false;
      }
    }

    const key = `${run.floorIndex}-${run.roomIndex}`;
    if (key !== lastRoomKey) {
      lastRoomKey = key;
      roomTimer = 0;
    } else if (roomTimer > MAX_ROOM_SECONDS) {
      throw new Error(`room ${key} stalled`);
    }
    if (elapsed > MAX_RUN_SECONDS) throw new Error("run exceeded the time limit");
  }

  return {
    floorIndex: run.floorIndex,
    roomIndex: run.roomIndex,
    kills: run.kills,
    won: run.won,
    // Captured at the exact moment the run ends — whatever was left unspent in the player's
    // pocket, same as what's actually lost to death today (gold carries no meta value at all
    // right now; this is here purely to measure what a gold-to-meta-currency change would
    // have to work with).
    gold: run.gold,
  };
}

/** Same bot as tools/simulate.js: exercises movement and the exit trigger, not skilled play. */
function driveBot(run) {
  const player = run.player;

  if (run.room?.state === "cleared") {
    const pending = run.room.pedestals.find((item) => pedestalAvailable(run, item));
    if (pending) {
      aimAt(player, pending.x, pending.y);
      return;
    }
    input.active = false;
    input.magnitude = 0;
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

  const boss = run.room?.boss;
  if (boss && !boss.dead) {
    const living = boss.parts.filter((part) => part.alive);
    const bx = living.length > 0 ? boss.x + living[0].ox : boss.x;
    const by = living.length > 0 ? boss.y + living[0].oy : boss.y;
    const distSq = (bx - player.x) ** 2 + (by - player.y) ** 2;
    if (distSq < bestSq) {
      aimAt(player, bx, by);
      return;
    }
  }

  if (!nearest) {
    input.active = false;
    input.magnitude = 0;
    return;
  }

  // Stand off at mid-range rather than closing to melee, and drift laterally so it isn't a
  // sitting duck — close enough to be threatened by contact damage, far enough to dodge.
  const dx = nearest.x - player.x;
  const dy = nearest.y - player.y;
  const dist = Math.hypot(dx, dy) || 1;
  const tooClose = dist < 140;
  const dirX = tooClose ? -dx / dist : dx / dist;
  const dirY = tooClose ? -dy / dist : dy / dist;
  const perpX = -dirY;
  const perpY = dirX;
  const wobble = Math.sin(run.time * 2) * 0.6;

  input.active = true;
  input.x = dirX * 0.4 + perpX * wobble;
  input.y = dirY * 0.4 + perpY * wobble;
  const mag = Math.hypot(input.x, input.y) || 1;
  input.x /= mag;
  input.y /= mag;
  input.magnitude = 1;
}

/** @param {{x:number,y:number}} player @param {number} tx @param {number} ty */
function aimAt(player, tx, ty) {
  const dx = tx - player.x;
  const dy = ty - player.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 4) {
    input.active = false;
    input.magnitude = 0;
    return;
  }
  input.active = true;
  input.x = dx / dist;
  input.y = dy / dist;
  input.magnitude = 1;
}
