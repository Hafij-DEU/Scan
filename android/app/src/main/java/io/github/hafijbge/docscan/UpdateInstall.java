package io.github.hafijbge.docscan;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import java.util.function.LongConsumer;

/**
 * Installs one new version of this app: the APK goes straight into a session of Android's installer, and only a
 * file with the SHA-256 that GitHub gave for it is handed over. Android then shows its own install screen.
 * As a receiver it gets the answers of that session.
 */
public final class UpdateInstall extends BroadcastReceiver {
    static final int IDLE = 0, PERMISSION = 1, DOWNLOADING = 2, CONFIRM = 3, FAILED = 4;

    interface Listener {
        /** percent is -1 while the size is unknown; error is set when the state is FAILED. */
        void onUpdate(int state, int percent, String error);
    }

    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final long PERMISSION_WAIT = TimeUnit.MINUTES.toMillis(30);

    // Used on the main thread only.
    private static int state = IDLE;
    private static int percent = -1;
    private static String error;
    private static Activity front;
    private static Listener listener;
    /** Android's install screen, when it could not be opened because this app was not in front. */
    private static Intent confirm;
    /** The download that counts; an older one that is still running stops by itself. */
    private static volatile int job;
    private static volatile int session = -1;

    static boolean busy() {
        return state == DOWNLOADING || state == CONFIRM;
    }

    /** Starts the update. Without Android's permission to install apps, its screen opens first. */
    static void start(Activity a, String url, String sha256) {
        if (busy()) return;
        if (a.getPackageManager().canRequestPackageInstalls()) {
            download(a.getApplicationContext(), url, sha256);
            return;
        }
        // Android 11+ may end this app when the permission is given, so the update is written down.
        prefs(a).edit().putString("url", url).putString("sha256", sha256)
                .putLong("since", System.currentTimeMillis()).commit();
        set(PERMISSION, -1, null);
        try {
            a.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + a.getPackageName())));
        } catch (RuntimeException e) {
            prefs(a).edit().clear().apply();
            set(FAILED, -1, "Allow this app to install apps in Android's settings, then try again.");
        }
    }

    /** A screen of the app is in front: goes on with an update that waited for it. */
    static void resumed(Activity a, Listener l) {
        front = a;
        listener = l;
        SharedPreferences p = prefs(a);
        String url = p.getString("url", null), sha256 = p.getString("sha256", null);
        long since = p.getLong("since", 0);
        if (url != null && sha256 != null) {
            p.edit().clear().apply();
            if (state == PERMISSION) state = IDLE;
            if (inTime(since, System.currentTimeMillis()) && a.getPackageManager().canRequestPackageInstalls()) {
                download(a.getApplicationContext(), url, sha256);
            }
        }
        if (confirm != null) openConfirm();
        l.onUpdate(state, percent, error);
    }

    /** Tells the listener again how the update stands. */
    static void report() {
        if (listener != null) listener.onUpdate(state, percent, error);
    }

    static void paused(Activity a) {
        if (front != a) return;
        front = null;
        listener = null;
    }

    /** Stops the download, or closes a message about a failed one. */
    static void cancel(Context c) {
        job++;
        int id = session;
        session = -1;
        confirm = null;
        abandon(c.getApplicationContext(), id);
        set(IDLE, -1, null);
    }

    static boolean inTime(long since, long now) {
        return now >= since && now - since < PERMISSION_WAIT;
    }

    private static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences("update_install", Context.MODE_PRIVATE);
    }

    private static void set(int newState, int newPercent, String newError) {
        state = newState;
        percent = newPercent;
        error = newError;
        if (listener != null) listener.onUpdate(state, percent, error);
    }

    private static void download(Context c, String url, String sha256) {
        int mine = ++job;
        set(DOWNLOADING, 0, null);
        new Thread(() -> {
            int id = -1;
            try {
                PackageInstaller installer = c.getPackageManager().getPackageInstaller();
                for (PackageInstaller.SessionInfo old : installer.getMySessions()) abandon(c, old.getSessionId());
                PackageInstaller.SessionParams params =
                        new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                params.setAppPackageName(c.getPackageName());
                id = installer.createSession(params);
                try (PackageInstaller.Session s = installer.openSession(id)) {
                    fetch(url, sha256, s, mine);
                    if (mine != job) throw new IOException("cancelled");
                    session = id;
                    Intent answer = new Intent(c, UpdateInstall.class).setPackage(c.getPackageName());
                    // Android adds its answer to the intent, so it has to be mutable.
                    int flags = PendingIntent.FLAG_UPDATE_CURRENT
                            | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                    s.commit(PendingIntent.getBroadcast(c, id, answer, flags).getIntentSender());
                }
                if (mine != job) throw new IOException("cancelled");
                MAIN.post(() -> {
                    if (mine == job && state == DOWNLOADING) set(CONFIRM, -1, null);
                });
            } catch (Exception e) {
                abandon(c, id);
                String text = e instanceof java.net.UnknownHostException ? "There is no internet connection."
                        : e instanceof java.net.SocketTimeoutException ? "The connection timed out."
                        : e.getMessage() == null ? e.toString() : e.getMessage();
                MAIN.post(() -> {
                    if (mine == job) set(FAILED, -1, text);
                });
            }
        }, "update-download").start();
    }

    private static void fetch(String url, String sha256, PackageInstaller.Session s, int mine) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        try {
            h.setConnectTimeout(20_000);
            h.setReadTimeout(60_000);
            h.setRequestProperty("User-Agent", "reefora-update");
            if (h.getResponseCode() != 200) throw new IOException("The download failed: HTTP " + h.getResponseCode());
            long size = h.getContentLengthLong();
            int[] shown = {-1};
            try (InputStream in = h.getInputStream(); OutputStream out = s.openWrite("base.apk", 0, -1)) {
                copyChecked(in, out, sha256, done -> {
                    int now = size > 0 ? (int) Math.min(100, done * 100 / size) : -1;
                    if (now == shown[0]) return;
                    shown[0] = now;
                    MAIN.post(() -> {
                        if (mine == job && state == DOWNLOADING) set(DOWNLOADING, now, null);
                    });
                }, () -> mine != job);
                s.fsync(out);
            }
        } finally {
            h.disconnect();
        }
    }

    interface Stop {
        boolean now();
    }

    /** Copies the file; throws when it is not the one with this SHA-256. */
    static void copyChecked(InputStream in, OutputStream out, String sha256, LongConsumer progress, Stop stop)
            throws IOException, GeneralSecurityException {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        byte[] buf = new byte[1 << 16];
        long done = 0;
        for (int n; (n = in.read(buf)) > 0; ) {
            if (stop.now()) throw new IOException("cancelled");
            md.update(buf, 0, n);
            out.write(buf, 0, n);
            progress.accept(done += n);
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : md.digest()) hex.append(String.format(Locale.ROOT, "%02x", b));
        if (!hex.toString().equalsIgnoreCase(sha256)) {
            throw new IOException("The download does not match its checksum, so it was not installed.");
        }
    }

    private static void abandon(Context c, int id) {
        if (id < 0) return;
        try {
            c.getPackageManager().getPackageInstaller().abandonSession(id);
        } catch (RuntimeException ignored) {
            // Already finished or gone.
        }
    }

    private static void openConfirm() {
        Intent screen = confirm;
        confirm = null;
        try {
            front.startActivity(screen);
        } catch (RuntimeException e) {
            set(FAILED, -1, "Android's install screen did not open.");
        }
    }

    @Override
    public void onReceive(Context c, Intent intent) {
        int id = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1);
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (id != session) return; // cancelled, or from before the app was restarted
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
            set(CONFIRM, -1, null);
            if (front != null && confirm != null) openConfirm();
            return;
        }
        session = -1;
        if (status == PackageInstaller.STATUS_SUCCESS || status == PackageInstaller.STATUS_FAILURE_ABORTED) {
            set(IDLE, -1, null); // installed, or the user pressed Cancel
        } else if (status == PackageInstaller.STATUS_FAILURE_STORAGE) {
            set(FAILED, -1, "There is not enough storage.");
        } else if (status == PackageInstaller.STATUS_FAILURE_CONFLICT) {
            set(FAILED, -1, "The new version is signed with another key than the installed one.");
        } else {
            String message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
            set(FAILED, -1, message == null ? "Android did not install the update." : message);
        }
    }
}
