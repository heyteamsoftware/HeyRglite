package com.heyteamsoftware.heyrglite;

import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.content.res.AssetFileDescriptor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.IBinder;
import android.provider.MediaStore;
import android.Manifest;
import android.widget.Toast;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Bridges the jukebox screen to {@link MusicPlaybackService} — real playback, with system
 * notification and lock-screen controls, instead of the WebView `&lt;audio&gt;` element every
 * other sound in the game uses. Deliberately scoped to the jukebox alone; in-run music keeps
 * using the existing web-audio path in core/audio.js untouched.
 */
@CapacitorPlugin(
    name = "MusicPlayer",
    permissions = {
        @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications"),
        // Only actually needed pre-Android 10 (see downloadTrack) — the manifest caps this
        // permission at maxSdkVersion 28, so newer Android just reports it already granted.
        @Permission(strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }, alias = "storage"),
    }
)
public class MusicPlayerPlugin extends Plugin {

    private MusicPlaybackService service;
    private boolean bound = false;

    private final ServiceConnection connection = new ServiceConnection() {
        @Override
        public void onServiceConnected(ComponentName name, IBinder binder) {
            service = ((MusicPlaybackService.LocalBinder) binder).getService();
            bound = true;
            service.setListener(
                (index, playing) -> {
                    JSObject data = new JSObject();
                    data.put("index", index);
                    data.put("playing", playing);
                    notifyListeners("stateChange", data);
                }
            );
        }

        @Override
        public void onServiceDisconnected(ComponentName name) {
            bound = false;
            service = null;
        }
    };

    @Override
    public void load() {
        Intent intent = new Intent(getContext(), MusicPlaybackService.class);
        getContext().bindService(intent, connection, Context.BIND_AUTO_CREATE);
    }

    /**
     * Loads the track list and starts playing the given index. Requests the Android 13+
     * notification permission first if it hasn't been granted yet — without it the service
     * would still play, just with no visible notification or lock-screen controls, which
     * defeats the entire point of this over the old `&lt;audio&gt;` element.
     */
    @PluginMethod
    public void play(PluginCall call) {
        if (needsNotificationPermission()) {
            saveCall(call);
            requestPermissionForAlias("notifications", call, "playAfterPermission");
            return;
        }
        doPlay(call);
    }

    @com.getcapacitor.annotation.PermissionCallback
    private void playAfterPermission(PluginCall call) {
        // Proceeds either way — a denied permission still plays audio, it just won't show a
        // notification. Never blocks the music itself on a permission the player can decline.
        doPlay(call);
    }

    private void doPlay(PluginCall call) {
        if (!bound || service == null) {
            call.reject("service not bound");
            return;
        }
        JSArray tracksArg = call.getArray("tracks");
        Integer index = call.getInt("index");
        if (tracksArg == null || index == null) {
            call.reject("missing tracks or index");
            return;
        }
        List<MusicPlaybackService.Track> tracks = new ArrayList<>();
        try {
            for (int i = 0; i < tracksArg.length(); i++) {
                JSONObject entry = tracksArg.getJSONObject(i);
                tracks.add(new MusicPlaybackService.Track(entry.getString("url"), entry.getString("name")));
            }
        } catch (JSONException e) {
            call.reject("malformed tracks array");
            return;
        }
        service.setQueue(tracks);
        service.playAt(index);
        call.resolve();
    }

    @PluginMethod
    public void pause(PluginCall call) {
        if (bound && service != null) service.pause();
        call.resolve();
    }

    @PluginMethod
    public void resume(PluginCall call) {
        if (bound && service != null) service.resume();
        call.resolve();
    }

    @PluginMethod
    public void next(PluginCall call) {
        if (bound && service != null) service.next();
        call.resolve();
    }

    @PluginMethod
    public void previous(PluginCall call) {
        if (bound && service != null) service.previous();
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        if (bound && service != null) service.stopPlayback();
        call.resolve();
    }

    @PluginMethod
    public void getState(PluginCall call) {
        JSObject result = new JSObject();
        if (bound && service != null) {
            result.put("index", service.getCurrentIndex());
            result.put("playing", service.isPlaying());
        } else {
            result.put("index", -1);
            result.put("playing", false);
        }
        call.resolve(result);
    }

    /**
     * Saves a track from the app's own bundled assets into the device's public Downloads
     * folder, under a HeyRglite subfolder — reachable afterwards from any file manager or the
     * Downloads app, not just from inside this game. Replaces the earlier Blob-and-`&lt;a
     * download&gt;` trick, which relied on the WebView happening to hand it off to Android's
     * download handling and left no way to tell the player where — or whether — it landed.
     */
    @PluginMethod
    public void downloadTrack(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && needsStoragePermission()) {
            saveCall(call);
            requestPermissionForAlias("storage", call, "downloadAfterPermission");
            return;
        }
        doDownload(call);
    }

    @com.getcapacitor.annotation.PermissionCallback
    private void downloadAfterPermission(PluginCall call) {
        if (needsStoragePermission()) {
            call.reject("storage permission denied");
            return;
        }
        doDownload(call);
    }

    private void doDownload(PluginCall call) {
        String url = call.getString("url");
        String fileName = call.getString("fileName");
        if (url == null || fileName == null) {
            call.reject("missing url or fileName");
            return;
        }
        try (AssetFileDescriptor afd = getContext().getAssets().openFd("public/" + url);
             InputStream input = afd.createInputStream()) {
            String displayPath = "Download/HeyRglite/" + fileName;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                writeViaMediaStore(input, fileName);
            } else {
                writeLegacy(input, fileName);
            }
            String toastText = "Descargado en " + displayPath;
            getActivity().runOnUiThread(() ->
                Toast.makeText(getContext(), toastText, Toast.LENGTH_LONG).show()
            );
            JSObject result = new JSObject();
            result.put("ok", true);
            result.put("path", displayPath);
            call.resolve(result);
        } catch (IOException e) {
            call.reject("download failed", e);
        }
    }

    /** Android 10+: no storage permission needed at all, the MediaStore entry is app-scoped. */
    private void writeViaMediaStore(InputStream input, String fileName) throws IOException {
        ContentResolver resolver = getContext().getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName);
        values.put(MediaStore.MediaColumns.MIME_TYPE, "audio/mpeg");
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/HeyRglite");
        Uri collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
        Uri item = resolver.insert(collection, values);
        if (item == null) throw new IOException("MediaStore insert failed");
        try (OutputStream out = resolver.openOutputStream(item)) {
            if (out == null) throw new IOException("could not open output stream");
            copy(input, out);
        }
    }

    /** Pre-Android 10: a direct file write into the legacy public Downloads directory. */
    private void writeLegacy(InputStream input, String fileName) throws IOException {
        File dir = new File(
            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "HeyRglite"
        );
        if (!dir.exists() && !dir.mkdirs()) throw new IOException("could not create Downloads/HeyRglite");
        File target = new File(dir, fileName);
        try (FileOutputStream out = new FileOutputStream(target)) {
            copy(input, out);
        }
    }

    private void copy(InputStream input, OutputStream output) throws IOException {
        byte[] buffer = new byte[8192];
        int read;
        while ((read = input.read(buffer)) != -1) output.write(buffer, 0, read);
    }

    private boolean needsStoragePermission() {
        return getPermissionState("storage") != PermissionState.GRANTED;
    }

    private boolean needsNotificationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return false;
        return getPermissionState("notifications") != PermissionState.GRANTED;
    }

    @Override
    protected void handleOnDestroy() {
        if (bound) {
            getContext().unbindService(connection);
            bound = false;
        }
        super.handleOnDestroy();
    }
}
