package com.heyteamsoftware.heyrglite;

import android.app.Activity;
import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.games.PlayGames;
import com.google.android.gms.games.PlayGamesSdk;

/**
 * A thin bridge to Play Games Services: sign-in and one leaderboard submission. Nothing here
 * ever blocks or fails the run — every failure path resolves with {ok: false} rather than
 * rejecting, since a leaderboard is a bonus on top of the game, never a requirement to play
 * it. The reason for a failure is still logged with Log.e (tag "PlayGamesPlugin"), purely for
 * diagnosing setup issues from `adb logcat` — the JS side never sees it and never needs to.
 */
@CapacitorPlugin(name = "PlayGames")
public class PlayGamesPlugin extends Plugin {

    private static final String TAG = "PlayGamesPlugin";

    @Override
    public void load() {
        // Safe to call more than once; the SDK itself no-ops after the first real init.
        PlayGamesSdk.initialize(getContext());
    }

    /**
     * Sign-in, attempted once at launch. `isAuthenticated()` only ever checks the current
     * state — it never itself prompts anyone for anything — so a device with no prior session
     * falls through to the real `signIn()` call, which is what actually shows Google's account
     * picker / consent the first time. There is still no explicit "log in" button anywhere
     * else in the app; this is the one place either form of sign-in is ever attempted.
     */
    @PluginMethod
    public void signIn(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            Log.e(TAG, "signIn: no activity");
            resolveFailure(call);
            return;
        }
        PlayGames.getGamesSignInClient(activity)
            .isAuthenticated()
            .addOnCompleteListener(checkTask -> {
                boolean alreadyIn = checkTask.isSuccessful() && checkTask.getResult().isAuthenticated();
                if (alreadyIn) {
                    Log.i(TAG, "signIn: already authenticated");
                    JSObject result = new JSObject();
                    result.put("ok", true);
                    call.resolve(result);
                    return;
                }
                Log.i(TAG, "signIn: not yet authenticated, attempting interactive sign-in");
                PlayGames.getGamesSignInClient(activity)
                    .signIn()
                    .addOnCompleteListener(signInTask -> {
                        boolean signedIn = signInTask.isSuccessful()
                            && signInTask.getResult().isAuthenticated();
                        if (!signInTask.isSuccessful()) {
                            Log.e(TAG, "interactive signIn failed", signInTask.getException());
                        } else {
                            Log.i(TAG, "interactive signIn authenticated=" + signedIn);
                        }
                        JSObject result = new JSObject();
                        result.put("ok", signedIn);
                        call.resolve(result);
                    });
            });
    }

    /**
     * Submits a score to the one leaderboard the game has. Silently a no-op if the player
     * isn't signed in — the caller doesn't need to check first.
     * @param score integer, higher-is-better (matches the leaderboard's own configured order)
     */
    @PluginMethod
    public void submitScore(PluginCall call) {
        // Capacitor's PluginCall has no working getLong() for a value that crossed the JS
        // bridge as a plain number — it came back null even with the score present in the
        // call's own methodData, per logcat. getInt() reads the same JSON number correctly;
        // widened to long only for the API call itself, which wants one.
        Integer score = call.getInt("score");
        Activity activity = getActivity();
        if (score == null || activity == null) {
            Log.e(TAG, "submitScore: missing score or activity");
            resolveFailure(call);
            return;
        }
        // submitScoreImmediate (rather than the fire-and-forget submitScore) so this can
        // actually report success/failure back to the caller instead of assuming it worked.
        String leaderboardId = getContext().getString(R.string.leaderboard_id);
        PlayGames.getLeaderboardsClient(activity)
            .submitScoreImmediate(leaderboardId, (long) score)
            .addOnCompleteListener(task -> {
                if (!task.isSuccessful()) Log.e(TAG, "submitScore failed", task.getException());
                JSObject result = new JSObject();
                result.put("ok", task.isSuccessful());
                call.resolve(result);
            });
    }

    /**
     * The signed-in player's display name, for the small "Login: X" indicator on the menu.
     * Resolves {ok: false} (no `name` field) if not signed in — the menu just shows nothing
     * in that case rather than a placeholder.
     */
    @PluginMethod
    public void getPlayerName(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            Log.e(TAG, "getPlayerName: no activity");
            resolveFailure(call);
            return;
        }
        PlayGames.getPlayersClient(activity)
            .getCurrentPlayer()
            .addOnCompleteListener(task -> {
                JSObject result = new JSObject();
                if (task.isSuccessful() && task.getResult() != null) {
                    result.put("ok", true);
                    result.put("name", task.getResult().getDisplayName());
                } else {
                    Log.e(TAG, "getPlayerName failed", task.getException());
                    result.put("ok", false);
                }
                call.resolve(result);
            });
    }

    /** Opens Google's own leaderboard UI overlay. A no-op (resolves {ok:false}) if not signed in. */
    @PluginMethod
    public void showLeaderboard(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            Log.e(TAG, "showLeaderboard: no activity");
            resolveFailure(call);
            return;
        }
        String leaderboardId = getContext().getString(R.string.leaderboard_id);
        PlayGames.getLeaderboardsClient(activity)
            .getLeaderboardIntent(leaderboardId)
            .addOnSuccessListener(intent -> {
                activity.startActivityForResult(intent, 9002);
                JSObject result = new JSObject();
                result.put("ok", true);
                call.resolve(result);
            })
            .addOnFailureListener(e -> {
                Log.e(TAG, "showLeaderboard failed", e);
                resolveFailure(call);
            });
    }

    private void resolveFailure(PluginCall call) {
        JSObject result = new JSObject();
        result.put("ok", false);
        call.resolve(result);
    }
}
