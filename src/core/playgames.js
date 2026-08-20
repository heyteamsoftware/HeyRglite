/**
 * Play Games Services: sign-in and one leaderboard, through the native `PlayGamesPlugin`
 * (see android/app/.../PlayGamesPlugin.java). No npm wrapper exists for it — it is reached
 * the same guarded way `platform.js` reaches the native `App` plugin, so every call here is a
 * no-op outside the Android shell (dev in a browser, or a device with no Play Games account)
 * rather than an error. A leaderboard is a bonus on top of the game, never something the run
 * itself waits on.
 */

function plugin() {
  try {
    return /** @type {any} */ (globalThis).Capacitor?.Plugins?.PlayGames ?? null;
  } catch {
    return null;
  }
}

/**
 * Silent sign-in, attempted once at launch. Resolves quietly either way — there is no
 * explicit "log in" button anywhere in the app.
 */
export async function signInSilently() {
  try {
    const result = await plugin()?.signIn?.();
    return Boolean(result?.ok);
  } catch {
    return false;
  }
}

/**
 * The signed-in player's display name, for the "Login: X" indicator next to the menu's
 * version tag. Resolves null if not signed in — the caller just leaves the indicator out.
 * @returns {Promise<string|null>}
 */
export async function getPlayerName() {
  try {
    const result = await plugin()?.getPlayerName?.();
    return result?.ok ? (result.name ?? null) : null;
  } catch {
    return null;
  }
}

/**
 * Submits a run's final score to the leaderboard. Fire-and-forget: never awaited by the
 * caller, never surfaced to the player if it fails.
 * @param {number} score
 */
export function submitScore(score) {
  try {
    plugin()?.submitScore?.({ score: Math.max(0, Math.round(score)) });
  } catch {
    // Ignored — see module doc.
  }
}

/** Opens Google's own leaderboard overlay. @returns {Promise<boolean>} whether it opened. */
export async function showLeaderboard() {
  try {
    const result = await plugin()?.showLeaderboard?.();
    return Boolean(result?.ok);
  } catch {
    return false;
  }
}
