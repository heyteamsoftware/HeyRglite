/**
 * The jukebox's real player, through the native `MusicPlayerPlugin` (see
 * android/app/.../MusicPlaybackService.java) — a foreground service with an actual
 * MediaSession, so a track keeps playing and stays controllable from the system notification
 * and lock screen once the app is backgrounded. Reached the same guarded way `playgames.js`
 * reaches its own native plugin: every call here is a no-op outside the Android shell, since
 * there is nothing for a browser tab to hand this off to.
 *
 * Deliberately separate from core/audio.js, which still drives every other sound in the game
 * (in-run music, SFX) through ordinary WebView `<audio>` elements — this file exists only for
 * the standalone jukebox screen.
 */

function plugin() {
  try {
    return /** @type {any} */ (globalThis).Capacitor?.Plugins?.MusicPlayer ?? null;
  } catch {
    return null;
  }
}

/**
 * Loads the queue and starts playing one track from it. May prompt for the Android 13+
 * notification permission the first time — the caller does not need to handle that itself.
 * @param {{url:string, name:string}[]} tracks @param {number} index
 */
export async function playTrack(tracks, index) {
  try {
    await plugin()?.play?.({ tracks, index });
  } catch {
    // Ignored — see module doc.
  }
}

export async function pauseTrack() {
  try {
    await plugin()?.pause?.();
  } catch {
    // Ignored.
  }
}

export async function resumeTrack() {
  try {
    await plugin()?.resume?.();
  } catch {
    // Ignored.
  }
}

export async function nextTrack() {
  try {
    await plugin()?.next?.();
  } catch {
    // Ignored.
  }
}

export async function previousTrack() {
  try {
    await plugin()?.previous?.();
  } catch {
    // Ignored.
  }
}

/** Stops playback entirely and drops the notification — not called just from leaving the
 * jukebox screen, since the whole point of the system notification is that it keeps going. */
export async function stopTrack() {
  try {
    await plugin()?.stop?.();
  } catch {
    // Ignored.
  }
}

/**
 * Saves a track to the device's public Downloads/HeyRglite folder via the native plugin, and
 * shows a Toast with the path. Falls back to null (no download, no toast — nothing to show
 * for it) outside the Android shell.
 * @param {string} url @param {string} fileName
 * @returns {Promise<string|null>} the display path on success
 */
export async function downloadTrack(url, fileName) {
  try {
    const result = await plugin()?.downloadTrack?.({ url, fileName });
    return result?.ok ? (result.path ?? null) : null;
  } catch {
    return null;
  }
}

/** @returns {Promise<{index:number, playing:boolean}>} */
export async function getPlayerState() {
  try {
    const result = await plugin()?.getState?.();
    return { index: result?.index ?? -1, playing: Boolean(result?.playing) };
  } catch {
    return { index: -1, playing: false };
  }
}

/**
 * Subscribes to state changes — including ones the player itself didn't cause, like the
 * track being skipped from the system notification or the lock screen while this screen is
 * still open.
 * @param {(state: {index:number, playing:boolean}) => void} callback
 * @returns {() => void} unsubscribe
 */
export function onPlayerStateChange(callback) {
  const handle = plugin()?.addListener?.("stateChange", (data) => {
    callback({ index: data?.index ?? -1, playing: Boolean(data?.playing) });
  });
  return () => handle?.remove?.();
}
