/**
 * Object pool with swap-remove.
 *
 * The hot loop must not allocate: hundreds of projectiles and particles per second would
 * otherwise keep the garbage collector busy and cause visible stutter on mid-range Android.
 * Objects are created once, reused forever, and removed by swapping with the last live entry
 * instead of calling `filter`, which would allocate a new array every frame.
 */

/**
 * @template T
 * @param {() => T} create builds one entry; shape must stay stable
 * @param {(item: T) => void} reset returns an entry to its neutral state
 * @param {number} [capacity] initial reserve
 */
export function createPool(create, reset, capacity = 64) {
  /** @type {T[]} */
  const items = [];
  for (let i = 0; i < capacity; i++) items.push(create());
  /** Live entries occupy items[0 .. count-1]. */
  let count = 0;

  return {
    /** Live entry count. */
    get count() {
      return count;
    },
    /** Backing array. Iterate only up to `count`. */
    get items() {
      return items;
    },
    /** Takes an entry, growing the pool if it is exhausted. @returns {T} */
    spawn() {
      if (count === items.length) items.push(create());
      const item = items[count];
      reset(item);
      count++;
      return item;
    },
    /**
     * Releases the entry at `index` by swapping the last live entry into its place.
     * The caller's loop must not advance after calling this, since a new entry now sits
     * at the same index.
     * @param {number} index
     */
    release(index) {
      if (index < 0 || index >= count) return;
      count--;
      if (index !== count) {
        const temp = items[index];
        items[index] = items[count];
        items[count] = temp;
      }
    },
    /** Releases everything without freeing memory. */
    clear() {
      count = 0;
    },
  };
}
