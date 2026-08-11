/**
 * Fixed-timestep game loop with an accumulator.
 *
 * Logic always advances in exact 1/60 steps, which keeps the simulation deterministic and
 * reproducible from a seed. Rendering interpolates with the leftover alpha so motion stays
 * smooth on 90 Hz and 120 Hz screens.
 */

/** Seconds per logic step. */
export const STEP = 1 / 60;
/** Never simulate more than this per frame: prevents the spiral of death after a stall. */
const MAX_STEPS_PER_FRAME = 5;
/** Frame deltas above this are treated as a stall (tab hidden, app backgrounded). */
const MAX_FRAME_DELTA = 0.25;

/**
 * @param {(dt:number)=>void} update
 * @param {(alpha:number)=>void} render
 */
export function createLoop(update, render) {
  let accumulator = 0;
  let lastTime = 0;
  let frameId = 0;
  let running = false;

  /** @param {number} now milliseconds from rAF */
  function frame(now) {
    if (!running) return;
    frameId = requestAnimationFrame(frame);

    // Clamp so returning from the background never triggers a burst of catch-up steps.
    const delta = Math.min((now - lastTime) / 1000, MAX_FRAME_DELTA);
    lastTime = now;
    accumulator += delta;

    let steps = 0;
    while (accumulator >= STEP && steps < MAX_STEPS_PER_FRAME) {
      update(STEP);
      accumulator -= STEP;
      steps++;
    }

    // If we hit the step cap we are running behind; drop the debt instead of accruing it.
    if (steps === MAX_STEPS_PER_FRAME) accumulator = 0;

    render(accumulator / STEP);
  }

  return {
    start() {
      if (running) return;
      running = true;
      lastTime = performance.now();
      accumulator = 0;
      frameId = requestAnimationFrame(frame);
    },
    stop() {
      running = false;
      cancelAnimationFrame(frameId);
    },
    /** Discards accumulated time. Call after a pause so the game does not fast-forward. */
    reset() {
      lastTime = performance.now();
      accumulator = 0;
    },
    get running() {
      return running;
    },
  };
}
