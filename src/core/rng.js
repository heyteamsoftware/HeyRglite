/**
 * Seeded random number generator (mulberry32).
 *
 * Every random decision in the game goes through one of these, so a run can be reproduced
 * exactly from its seed. That is what makes the headless simulator able to report a failing
 * seed instead of an unreproducible crash.
 */

/**
 * @param {number} seed
 * @returns {() => number} generator yielding [0, 1)
 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A small random-number helper bound to one seed. */
export class Rng {
  /** @param {number} [seed] */
  constructor(seed = (Math.random() * 0xffffffff) >>> 0) {
    this.seed = seed >>> 0;
    this.next = mulberry32(this.seed);
  }

  /** Float in [min, max). @param {number} min @param {number} max */
  range(min, max) {
    return min + this.next() * (max - min);
  }

  /** Integer in [min, max]. @param {number} min @param {number} max */
  int(min, max) {
    return Math.floor(this.range(min, max + 1));
  }

  /** @param {number} probability 0..1 */
  chance(probability) {
    return this.next() < probability;
  }

  /** @template T @param {T[]} items @returns {T} */
  pick(items) {
    if (items.length === 0) throw new Error("Cannot pick from an empty list.");
    return items[Math.floor(this.next() * items.length)];
  }

  /** Fisher-Yates, in place. @template T @param {T[]} items @returns {T[]} */
  shuffle(items) {
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }
}
