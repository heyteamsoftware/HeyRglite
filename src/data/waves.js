/**
 * Rhythm patterns for waves.
 *
 * A wave is not a stream of enemies that happens to overlap the music: it is a phrase. Each
 * pattern decides *when*, in beats, and *from which door* every enemy of the wave arrives.
 * The room turns those beat offsets into telegraph timings, so the doors flash in rhythm and
 * the enemies land on the grid.
 *
 * DATA ONLY: no imports from src/game/. A pattern is a pure function of the wave size, the
 * number of doors and the run's seeded generator, which keeps waves reproducible.
 *
 * Adding a pattern is one object in this file.
 *
 * @typedef {object} WavePattern
 * @property {string} id
 * @property {string} name
 * @property {number} minDoors  patterns that play doors against each other need at least two
 * @property {(count:number, doors:number, rng:any) => {beats:number, door:number}[]} schedule
 */

/** @type {WavePattern[]} */
export const WAVE_PATTERNS = [
  {
    id: "pulse",
    name: "Pulso",
    minDoors: 1,
    // A pair every two beats, cycling through the doors — the plain, readable backbone, but
    // never a single enemy alone: with the door count as high as it is now, one at a time let
    // any strong enough weapon simply win every room.
    schedule: (count, doors) =>
      Array.from({ length: count }, (_, i) => ({
        beats: Math.floor(i / 2) * 2,
        door: i % doors,
      })),
  },

  {
    id: "triplet",
    name: "Tresillo",
    minDoors: 1,
    // Threes: a burst of three enemies out of one door, then three beats of silence before
    // the next door answers. The gap is what makes it feel deliberate.
    schedule: (count, doors, rng) => {
      const out = [];
      const door = rng.int(0, doors - 1);
      for (let i = 0; i < count; i++) {
        const group = Math.floor(i / 3);
        const within = i % 3;
        out.push({
          beats: group * 3 + within * 0.5,
          door: (door + group) % doors,
        });
      }
      return out;
    },
  },

  {
    id: "call",
    name: "Llamada y respuesta",
    minDoors: 2,
    // One door asks on the downbeat, another answers two beats later. Forces the player to
    // keep turning rather than settling into a corner.
    schedule: (count, doors, rng) => {
      const a = rng.int(0, doors - 1);
      const b = (a + 1 + rng.int(0, Math.max(0, doors - 2))) % doors;
      return Array.from({ length: count }, (_, i) => {
        const pair = Math.floor(i / 2);
        const isAnswer = i % 2 === 1;
        return { beats: pair * 4 + (isAnswer ? 2 : 0), door: isAnswer ? b : a };
      });
    },
  },

  {
    id: "roll",
    name: "Redoble",
    minDoors: 1,
    // Accelerating: four beats of space, then two, then one, then halves. The pressure ramps
    // audibly, and the player can hear the wave closing in before they can see it.
    schedule: (count, doors) => {
      const out = [];
      let beats = 0;
      for (let i = 0; i < count; i++) {
        out.push({ beats, door: i % doors });
        const gap = i < 2 ? 4 : i < 4 ? 2 : i < 7 ? 1 : 0.5;
        beats += gap;
      }
      return out;
    },
  },

  {
    id: "barrage",
    name: "Rafaga",
    minDoors: 2,
    // A pair, every single beat, cycling through every door — "pim pam pim pam" with no rest
    // between hits. The relentless, no-breathing-room pattern for when the room is meant to
    // hurt, and meant to hurt with more than one body at a time.
    schedule: (count, doors) =>
      Array.from({ length: count }, (_, i) => ({
        beats: Math.floor(i / 2),
        door: i % doors,
      })),
  },

  {
    id: "downbeat",
    name: "Compas",
    minDoors: 2,
    // Every door at once, on the first beat of each bar. Nothing between. The most brutal
    // pattern and the easiest to read, which is a fair trade.
    schedule: (count, doors) => {
      const out = [];
      for (let i = 0; i < count; i++) {
        const bar = Math.floor(i / doors);
        out.push({ beats: bar * 4, door: i % doors });
      }
      return out;
    },
  },

  {
    id: "syncopated",
    name: "Sincopa",
    minDoors: 1,
    // Off the beat, on the "and". Deliberately unsettling: everything else in the game lands
    // squarely on the beat, so this one reads as wrong-footed even before it is dangerous.
    // Pairs rather than singles, same reasoning as pulse and barrage.
    schedule: (count, doors) =>
      Array.from({ length: count }, (_, i) => ({
        beats: 0.5 + Math.floor(i / 2) * 1.5,
        door: (i * 2) % doors,
      })),
  },
];

/**
 * Picks a pattern that the room's door count can actually support.
 * @param {number} doors
 * @param {any} rng
 * @returns {WavePattern}
 */
export function pickWavePattern(doors, rng) {
  const usable = WAVE_PATTERNS.filter((pattern) => pattern.minDoors <= doors);
  return rng.pick(usable.length > 0 ? usable : WAVE_PATTERNS);
}
