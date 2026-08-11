/**
 * Replays one seed and traces what the player is actually shooting at.
 *
 *   node tools/debug-seed.js 10
 */

import { setArena } from "../src/game/arena.js";
import { createRun, updateRun, chooseAbility } from "../src/game/run.js";
import { enemies } from "../src/game/enemies.js";
import { playerShots } from "../src/game/projectiles.js";
import { input } from "../src/core/input.js";
import { STEP } from "../src/core/loop.js";

setArena(480, 900);

const seed = Number(process.argv[2] ?? 10);
const run = createRun(seed, {});
let elapsed = 0;
let lastKey = "";
let roomTimer = 0;
let shotsFired = 0;
let prevShotCount = 0;
let closestApproach = Infinity;

/** The simulator's bot, so the debug run reaches the same rooms. */
function drive(run, time) {
  const player = run.player;
  if (run.room?.exit.open) return aim(player, run.room.exit.x, run.room.exit.y);

  /** @type {any} */
  let nearest = null;
  let bestSq = Infinity;
  for (let i = 0; i < enemies.count; i++) {
    const e = enemies.items[i];
    const distSq = (e.x - player.x) ** 2 + (e.y - player.y) ** 2;
    if (distSq < bestSq) {
      bestSq = distSq;
      nearest = e;
    }
  }
  const boss = run.room?.boss;
  if (boss && !boss.dead) {
    const distSq = (boss.x - player.x) ** 2 + (boss.y - player.y) ** 2;
    if (distSq < bestSq) {
      bestSq = distSq;
      nearest = boss;
    }
  }

  const facingBoss = Boolean(boss && !boss.dead);
  if (nearest && bestSq < 130 * 130 && !facingBoss) {
    aim(player, player.x - (nearest.x - player.x), player.y - (nearest.y - player.y));
  } else if (nearest && bestSq > (player.stats.range * 0.7) ** 2) {
    aim(player, nearest.x, nearest.y);
  } else {
    aim(player, player.x + Math.sin(time * 0.7) * 100, player.y + Math.cos(time) * 100);
  }
}

function aim(player, x, y) {
  const dx = x - player.x;
  const dy = y - player.y;
  const length = Math.hypot(dx, dy) || 1;
  input.active = true;
  input.x = dx / length;
  input.y = dy / length;
  input.magnitude = 1;
}

while (!run.over && elapsed < 60 * 25) {
  const player = run.player;
  drive(run, elapsed);

  updateRun(run, STEP);

  // In a stuck room, record how close each shot ever gets to the surviving enemy. If shots
  // are being fired and still never approach it, the problem is aiming, not collision.
  if (roomTimer > 30 && enemies.count > 0 && enemies.count <= 2) {
    const target = enemies.items[0];
    for (let i = 0; i < playerShots.count; i++) {
      const shot = playerShots.items[i];
      const gap = Math.hypot(target.x - shot.x, target.y - shot.y) - target.size - shot.radius;
      if (gap < closestApproach) closestApproach = gap;
    }
  }
  // Must match the simulator's choice exactly, or the build diverges and the failing run
  // is never reproduced.
  if (run.awaitingChoice) {
    const options = run.pendingChoices;
    if (options.length > 0) chooseAbility(run, options[run.rng.int(0, options.length - 1)].id);
    else run.awaitingChoice = false;
  }

  if (playerShots.count > prevShotCount) shotsFired += playerShots.count - prevShotCount;
  prevShotCount = playerShots.count;

  elapsed += STEP;
  const key = `${run.floorIndex}-${run.roomIndex}`;
  if (key !== lastKey) {
    lastKey = key;
    roomTimer = 0;
    shotsFired = 0;
  }
  roomTimer += STEP;

  if (roomTimer > 40 && Math.abs(roomTimer % 10) < STEP) {
    const list = [];
    for (let i = 0; i < enemies.count; i++) {
      const e = enemies.items[i];
      list.push(`${e.id}@${Math.round(e.x)},${Math.round(e.y)} ${e.health.toFixed(0)}hp`);
    }
    console.log(
      `room ${key} t=${roomTimer.toFixed(0)}s  player@${Math.round(run.player.x)},${Math.round(run.player.y)}` +
        `  cooldown ${run.weapon.cooldown.toFixed(2)}  shotsFired ${shotsFired}` +
        `  inFlight ${playerShots.count}  closestApproach ${closestApproach.toFixed(1)}` +
        `  enemies [${list.join("; ")}]`,
    );
    if (roomTimer > 120) break;
  }
}

console.log(
  `\nended: floor ${run.floorIndex}-${run.roomIndex}, over=${run.over}, ` +
    `weapon "${run.player.stats.weapon}", rate ${run.player.stats.fireRate.toFixed(2)}, ` +
    `dmg ${run.player.stats.damage.toFixed(1)}, projectiles ${run.player.stats.projectiles}`,
);
