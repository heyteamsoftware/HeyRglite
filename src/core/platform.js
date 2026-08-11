/**
 * Android platform behaviour: the back button, the wake lock and immersive mode.
 *
 * Every call here is guarded. On desktop these APIs simply do not exist, and the game has to
 * run identically in a browser during development.
 */

/** @returns {boolean} whether we are running inside the Capacitor Android shell. */
export function isNative() {
  try {
    const capacitor = /** @type {any} */ (globalThis).Capacitor;
    return Boolean(capacitor?.isNativePlatform?.());
  } catch {
    return false;
  }
}

/**
 * Wires the hardware back button.
 *
 * Inside a run, back pauses — it must never drop the player out of an expedition. On the
 * main menu, a second press within a short window exits, which is the Android convention and
 * avoids an accidental tap closing the app.
 * @param {{ isInRun: () => boolean, onPause: () => void, onBack: () => boolean }} handlers
 *   `onBack` returns true when it consumed the press (for example, closing a submenu).
 */
export function bindBackButton(handlers) {
  let lastPress = 0;

  const handle = () => {
    if (handlers.isInRun()) {
      handlers.onPause();
      return;
    }
    if (handlers.onBack()) return;

    const now = Date.now();
    if (now - lastPress < 2000) {
      try {
        /** @type {any} */ (globalThis).Capacitor?.Plugins?.App?.exitApp?.();
      } catch {
        // Not available: staying in the app is the safe outcome.
      }
      return;
    }
    lastPress = now;
  };

  try {
    const app = /** @type {any} */ (globalThis).Capacitor?.Plugins?.App;
    app?.addListener?.("backButton", handle);
  } catch {
    // No native shell. Nothing to bind.
  }

  // The browser equivalent, so the flow can be tested during development.
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") handle();
  });
}

/** @type {any} */
let wakeLock = null;

/** Keeps the screen awake during a run. A roguelite run has long stretches of low input. */
export async function acquireWakeLock() {
  try {
    if (wakeLock) return;
    wakeLock = await /** @type {any} */ (navigator).wakeLock?.request?.("screen");
    // The system drops the lock whenever the page is hidden; forget it so it can be retaken.
    wakeLock?.addEventListener?.("release", () => {
      wakeLock = null;
    });
  } catch {
    // Unsupported or refused. The screen may dim, which is not worth failing over.
  }
}

/** Releases the lock when the run is not in progress. */
export async function releaseWakeLock() {
  try {
    await wakeLock?.release?.();
  } catch {
    // Ignored.
  }
  wakeLock = null;
}
