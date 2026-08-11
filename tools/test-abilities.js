/**
 * Ability invariant test.
 *
 * Applies every ability alone up to its maxStacks, then every ability paired with a random
 * partner, and verifies that `recalcStats()` never produces an invalid stat sheet. This is
 * the test that catches an ability whose multiplier drives a stat to zero, negative or
 * infinity only when combined with another.
 *
 *   node tools/test-abilities.js
 */

import { setArena } from "../src/game/arena.js";
import { createPlayer } from "../src/game/player.js";
import { recalcStats } from "../src/game/abilities.js";
import { ABILITIES } from "../src/data/abilities.js";
import { Rng } from "../src/core/rng.js";

setArena(480, 900);

/** @type {string[]} */
const failures = [];
let checks = 0;

/**
 * Builds a stat sheet from a list of ability entries and validates it.
 * @param {{id:string, stacks:number}[]} acquired
 * @param {string} label
 */
function validate(acquired, label) {
  checks++;
  const player = createPlayer();
  try {
    recalcStats(player, acquired, {});
  } catch (error) {
    failures.push(`${label}: threw ${error}`);
    return;
  }

  const s = player.stats;
  for (const [key, value] of Object.entries(s)) {
    if (typeof value !== "number") continue;
    if (!Number.isFinite(value)) {
      failures.push(`${label}: stats.${key} = ${value}`);
      return;
    }
  }

  // The bands the engine promises the rest of the game it will maintain.
  if (s.maxHealth <= 0) failures.push(`${label}: maxHealth = ${s.maxHealth}`);
  if (s.damage <= 0) failures.push(`${label}: damage = ${s.damage}`);
  if (s.fireRate <= 0) failures.push(`${label}: fireRate = ${s.fireRate}`);
  if (s.fireRate > 20.0001) failures.push(`${label}: fireRate = ${s.fireRate}`);
  if (s.speed <= 0) failures.push(`${label}: speed = ${s.speed}`);
  if (s.range <= 0) failures.push(`${label}: range = ${s.range}`);
  if (s.projectiles < 1) failures.push(`${label}: projectiles = ${s.projectiles}`);
  if (s.projectileSpeed <= 0) failures.push(`${label}: projectileSpeed = ${s.projectileSpeed}`);
  if (s.size <= 0) failures.push(`${label}: size = ${s.size}`);
  if (player.health <= 0) failures.push(`${label}: health = ${player.health}`);
  if (player.health > s.maxHealth + 0.001) {
    failures.push(`${label}: health ${player.health} > maxHealth ${s.maxHealth}`);
  }
}

console.log(`Testing ${ABILITIES.length} abilities...\n`);

// 1. Each ability alone, at every stack count up to its maximum.
for (const ability of ABILITIES) {
  for (let stacks = 1; stacks <= ability.maxStacks; stacks++) {
    validate([{ id: ability.id, stacks }], `${ability.id} x${stacks}`);
  }
}

// 2. Each ability at full stacks paired with a random partner at full stacks.
const rng = new Rng(20240611);
for (const ability of ABILITIES) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const partner = rng.pick(ABILITIES);
    if (partner.id === ability.id) continue;
    validate(
      [
        { id: ability.id, stacks: ability.maxStacks },
        { id: partner.id, stacks: partner.maxStacks },
      ],
      `${ability.id} + ${partner.id}`,
    );
  }
}

// 3. A deliberately absurd build: everything stackable, all at once. Nothing in the game can
//    produce this, which is exactly why it is worth checking the clamps hold.
validate(
  ABILITIES.map((a) => ({ id: a.id, stacks: a.maxStacks })),
  "all 100 at max stacks",
);

// 4. Metadata sanity, so a copy-pasted ability cannot slip through.
const seen = new Set();
for (const ability of ABILITIES) {
  if (seen.has(ability.id)) failures.push(`duplicate id: ${ability.id}`);
  seen.add(ability.id);
  if (ability.maxStacks < 1) failures.push(`${ability.id}: maxStacks < 1`);
  if (!ability.name || !ability.desc) failures.push(`${ability.id}: missing name or desc`);
  for (const id of [...ability.requires, ...ability.excludes]) {
    if (!seen.has(id) && !ABILITIES.some((a) => a.id === id)) {
      failures.push(`${ability.id}: references unknown ability "${id}"`);
    }
  }
  if (ability.rarity === "legendary" && ability.maxStacks !== 1) {
    failures.push(`${ability.id}: legendary abilities must be single-level`);
  }
}

console.log(`${checks} stat sheets validated.`);

if (failures.length > 0) {
  console.log(`\n${failures.length} FAILURES:`);
  for (const failure of failures.slice(0, 30)) console.log(`  ${failure}`);
  process.exit(1);
}

console.log("No failures.");
