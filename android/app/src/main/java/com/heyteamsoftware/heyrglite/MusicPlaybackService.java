package com.heyteamsoftware.heyrglite;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.res.AssetFileDescriptor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaPlayer;
import android.os.Binder;
import android.os.Build;
import android.os.IBinder;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;
import androidx.core.app.NotificationCompat;
import androidx.media.app.NotificationCompat.MediaStyle;
import androidx.media.session.MediaButtonReceiver;
import java.io.IOException;
import java.util.List;

/**
 * The jukebox's actual player: a foreground service so a track keeps going (and stays
 * controllable from the lock screen / system notification) once the app is backgrounded or
 * the screen locks — something a plain WebView `&lt;audio&gt;` element cannot do, since Android
 * suspends those the moment the app leaves the foreground.
 *
 * Playback itself is a single {@link MediaPlayer} reading straight out of the app's own
 * bundled assets (`assets/public/audio/*.mp3` — the same files the in-run soundtrack plays
 * from a WebView, just reached natively here instead). One track loaded at a time; "next" and
 * "previous" tear it down and load the new one rather than trying to gapless-swap, which is
 * plenty for a menu jukebox that was never meant to be seamless between songs anyway.
 */
public class MusicPlaybackService extends Service {

    private static final String CHANNEL_ID = "jukebox_playback";
    private static final int NOTIFICATION_ID = 4001;

    /** Reported to the plugin (and from there, to JS) on every state change. */
    public interface Listener {
        void onStateChanged(int index, boolean playing);
    }

    public class LocalBinder extends Binder {
        MusicPlaybackService getService() {
            return MusicPlaybackService.this;
        }
    }

    private final IBinder binder = new LocalBinder();
    private MediaPlayer player;
    private MediaSessionCompat session;
    private List<Track> queue;
    private int currentIndex = -1;
    private boolean playing = false;
    private Listener listener;

    /** One jukebox entry: just enough to load it and to label the notification. */
    public static class Track {
        public final String url;
        public final String name;

        public Track(String url, String name) {
            this.url = url;
            this.name = name;
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
        session = new MediaSessionCompat(this, "HeyRglite Jukebox");
        session.setCallback(
            new MediaSessionCompat.Callback() {
                @Override
                public void onPlay() {
                    resume();
                }

                @Override
                public void onPause() {
                    pause();
                }

                @Override
                public void onSkipToNext() {
                    next();
                }

                @Override
                public void onSkipToPrevious() {
                    previous();
                }

                @Override
                public void onStop() {
                    stopPlayback();
                }
            }
        );
        session.setActive(true);
    }

    @Override
    public IBinder onBind(Intent intent) {
        return binder;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        // Lets the system's media-button glue (headset buttons, some Bluetooth controls)
        // reach the session's callback the same way the notification's own buttons do.
        MediaButtonReceiver.handleIntent(session, intent);
        return START_NOT_STICKY;
    }

    public void setListener(Listener listener) {
        this.listener = listener;
    }

    public void setQueue(List<Track> tracks) {
        this.queue = tracks;
    }

    /** @param index index into the queue set by setQueue() */
    public void playAt(int index) {
        if (queue == null || index < 0 || index >= queue.size()) return;
        currentIndex = index;
        Track track = queue.get(index);

        releasePlayer();
        player = new MediaPlayer();
        try {
            AssetFileDescriptor afd = getAssets().openFd("public/" + track.url);
            player.setDataSource(afd.getFileDescriptor(), afd.getStartOffset(), afd.getLength());
            afd.close();
            player.setOnCompletionListener(mp -> next());
            player.prepare();
            player.start();
            playing = true;
            updateSession(track.name);
            startForeground(NOTIFICATION_ID, buildNotification(track.name));
            notifyState();
        } catch (IOException e) {
            playing = false;
            notifyState();
        }
    }

    public void resume() {
        if (player == null) return;
        player.start();
        playing = true;
        Track track = queue.get(currentIndex);
        updateSession(track.name);
        startForeground(NOTIFICATION_ID, buildNotification(track.name));
        notifyState();
    }

    public void pause() {
        if (player == null || !playing) return;
        player.pause();
        playing = false;
        Track track = queue.get(currentIndex);
        updateSession(track.name);
        // Downgrades out of the foreground state but leaves the notification up (paused,
        // still tappable) — a paused player disappearing entirely from the shade would read
        // as having stopped rather than just paused.
        stopForeground(Service.STOP_FOREGROUND_DETACH);
        NotificationManagerCompatShim.notify(this, NOTIFICATION_ID, buildNotification(track.name));
        notifyState();
    }

    public void next() {
        if (queue == null || queue.isEmpty()) return;
        playAt((currentIndex + 1) % queue.size());
    }

    public void previous() {
        if (queue == null || queue.isEmpty()) return;
        playAt((currentIndex - 1 + queue.size()) % queue.size());
    }

    public void stopPlayback() {
        releasePlayer();
        playing = false;
        currentIndex = -1;
        notifyState();
        stopForeground(Service.STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    public int getCurrentIndex() {
        return currentIndex;
    }

    public boolean isPlaying() {
        return playing;
    }

    private void releasePlayer() {
        if (player == null) return;
        try {
            player.stop();
        } catch (IllegalStateException e) {
            // Already stopped/never started — fine to ignore.
        }
        player.release();
        player = null;
    }

    private void notifyState() {
        if (listener != null) listener.onStateChanged(currentIndex, playing);
    }

    private void updateSession(String title) {
        Bitmap art = BitmapFactory.decodeResource(getResources(), R.mipmap.ic_launcher);
        session.setMetadata(
            new MediaMetadataCompat.Builder()
                .putString(MediaMetadataCompat.METADATA_KEY_TITLE, title)
                .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, "HeyRglite")
                .putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, art)
                .build()
        );
        session.setPlaybackState(
            new PlaybackStateCompat.Builder()
                .setActions(
                    PlaybackStateCompat.ACTION_PLAY
                        | PlaybackStateCompat.ACTION_PAUSE
                        | PlaybackStateCompat.ACTION_PLAY_PAUSE
                        | PlaybackStateCompat.ACTION_SKIP_TO_NEXT
                        | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS
                )
                .setState(
                    playing ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED,
                    player != null ? player.getCurrentPosition() : 0,
                    1f
                )
                .build()
        );
    }

    private Notification buildNotification(String title) {
        PendingIntent playPause = MediaButtonReceiver.buildMediaButtonPendingIntent(
            this,
            playing ? PlaybackStateCompat.ACTION_PAUSE : PlaybackStateCompat.ACTION_PLAY
        );
        PendingIntent nextIntent = MediaButtonReceiver.buildMediaButtonPendingIntent(
            this, PlaybackStateCompat.ACTION_SKIP_TO_NEXT
        );
        PendingIntent prevIntent = MediaButtonReceiver.buildMediaButtonPendingIntent(
            this, PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS
        );

        Intent openApp = new Intent(this, MainActivity.class);
        PendingIntent contentIntent = PendingIntent.getActivity(
            this, 0, openApp,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setLargeIcon(BitmapFactory.decodeResource(getResources(), R.mipmap.ic_launcher))
            .setContentTitle(title)
            .setContentText("HeyRglite")
            .setContentIntent(contentIntent)
            .setDeleteIntent(
                MediaButtonReceiver.buildMediaButtonPendingIntent(this, PlaybackStateCompat.ACTION_STOP)
            )
            .addAction(
                android.R.drawable.ic_media_previous, "previous", prevIntent
            )
            .addAction(
                playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                "play/pause",
                playPause
            )
            .addAction(
                android.R.drawable.ic_media_next, "next", nextIntent
            )
            .setStyle(
                new MediaStyle()
                    .setMediaSession(session.getSessionToken())
                    .setShowActionsInCompactView(0, 1, 2)
            )
            .setOngoing(playing)
            .setOnlyAlertOnce(true)
            .build();
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID, "Reproductor", NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("Controles de reproducción de la banda sonora");
        manager.createNotificationChannel(channel);
    }

    @Override
    public void onDestroy() {
        releasePlayer();
        session.release();
        super.onDestroy();
    }

    /** Tiny indirection so a paused-state notification update doesn't need its own import mess. */
    private static class NotificationManagerCompatShim {
        static void notify(Context context, int id, Notification notification) {
            NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            manager.notify(id, notification);
        }
    }
}
