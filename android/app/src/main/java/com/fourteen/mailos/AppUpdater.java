package com.fourteen.mailos;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.Gravity;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Updates of the app itself. MailOS's own features arrive without any update, because the app shows
 * the live server. New versions of the app are announced in apps.json on the MailOS website:
 * a newer version offers "Update"; a version below "minimumVersionCode" must update before it opens
 * the mailbox. The new APK is downloaded inside the app and handed to Android's installer. It is
 * signed with the same key, so Android keeps the app's data and the person stays signed in.
 */
final class AppUpdater {
    static final String MANIFEST_URL = "https://14technologies.github.io/mailos/apps.json";
    private static final String PREFS = "mailos_updates";
    private static final String LAST_CHECK_KEY = "last_check";
    private static final String SNOOZED_VERSION_KEY = "snoozed_version";
    private static final long CHECK_EVERY_MS = 6 * 60 * 60 * 1000L;
    private static final String APK_NAME = "MailOS-update.apk";

    private static boolean busy;
    private static AlertDialog shownDialog;

    private AppUpdater() {}

    static File apkFile(Context context) {
        File folder = new File(context.getCacheDir(), "updates");
        //noinspection ResultOfMethodCallIgnored
        folder.mkdirs();
        return new File(folder, APK_NAME);
    }

    static long installedVersionCode(Context context) {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
        } catch (PackageManager.NameNotFoundException error) {
            return 0;
        }
    }

    /** Checks at most every 6 hours, unless asked by the person. */
    static void check(Activity activity, boolean fromUser) {
        SharedPreferences prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        long now = System.currentTimeMillis();
        if (!fromUser && (busy || now - prefs.getLong(LAST_CHECK_KEY, 0) < CHECK_EVERY_MS)) return;
        prefs.edit().putLong(LAST_CHECK_KEY, now).apply();
        new Thread(() -> {
            JSONObject android = null;
            try {
                android = new JSONObject(get(MANIFEST_URL + "?t=" + now)).optJSONObject("android");
            } catch (Exception ignored) {
                // Offline or the website is unreachable: try again later.
            }
            JSONObject info = android;
            new Handler(Looper.getMainLooper()).post(() -> {
                if (activity.isFinishing() || activity.isDestroyed()) return;
                if (info == null) {
                    if (fromUser) Toast.makeText(activity, "Could not check for updates. Check your connection.", Toast.LENGTH_LONG).show();
                    return;
                }
                decide(activity, info, fromUser);
            });
        }).start();
    }

    private static void decide(Activity activity, JSONObject info, boolean fromUser) {
        long installed = installedVersionCode(activity);
        long latest = info.optLong("versionCode", 0);
        long minimum = info.optLong("minimumVersionCode", 0);
        String version = info.optString("version", "");
        String url = info.optString("url", "");
        String notes = info.optString("notes", "");
        if (url.isEmpty() || !url.startsWith("https://")) return;

        boolean required = installed < minimum;
        if (!required && installed >= latest) {
            if (fromUser) Toast.makeText(activity, "MailOS is up to date", Toast.LENGTH_SHORT).show();
            return;
        }
        SharedPreferences prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (!required && !fromUser && version.equals(prefs.getString(SNOOZED_VERSION_KEY, ""))) return;
        if (shownDialog != null && shownDialog.isShowing()) return;

        String message = (required
                ? "This version of MailOS is too old to keep working. The update takes a minute and you stay signed in."
                : "A new version of the MailOS app is ready. You stay signed in.")
                + (notes.isEmpty() ? "" : "\n\n" + notes);
        AlertDialog.Builder builder = new AlertDialog.Builder(activity)
                .setTitle(required ? "Update MailOS to continue" : "MailOS " + version + " is available")
                .setMessage(message)
                .setCancelable(!required)
                .setPositiveButton("Update", (dialog, which) -> download(activity, url, version, required));
        if (required) {
            builder.setNegativeButton("Close MailOS", (dialog, which) -> activity.finish());
        } else {
            builder.setNegativeButton("Later", (dialog, which) ->
                    prefs.edit().putString(SNOOZED_VERSION_KEY, version).apply());
        }
        shownDialog = builder.show();
    }

    /** Downloads the APK with a progress bar, then opens Android's installer. */
    private static void download(Activity activity, String url, String version, boolean required) {
        if (Build.VERSION.SDK_INT >= 26 && !activity.getPackageManager().canRequestPackageInstalls()) {
            // Android asks once to allow MailOS to install its own updates.
            Toast.makeText(activity, "Allow MailOS to install updates, then press Back and tap Update again.", Toast.LENGTH_LONG).show();
            activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + activity.getPackageName())));
            pendingRetry = true;
            return;
        }
        ProgressBar bar = new ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal);
        bar.setMax(100);
        TextView label = new TextView(activity);
        label.setText("Downloading MailOS " + version + "…");
        LinearLayout layout = new LinearLayout(activity);
        layout.setOrientation(LinearLayout.VERTICAL);
        int pad = (int) (24 * activity.getResources().getDisplayMetrics().density);
        layout.setPadding(pad, pad / 2, pad, 0);
        layout.setGravity(Gravity.CENTER_VERTICAL);
        layout.addView(label);
        layout.addView(bar);
        AlertDialog progress = new AlertDialog.Builder(activity)
                .setTitle("Updating MailOS")
                .setView(layout)
                .setCancelable(false)
                .show();
        busy = true;
        Handler main = new Handler(Looper.getMainLooper());
        new Thread(() -> {
            File target = apkFile(activity);
            String error = null;
            try {
                HttpURLConnection connection = open(url);
                long total = connection.getContentLengthLong();
                try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(target)) {
                    byte[] buffer = new byte[64 * 1024];
                    long done = 0;
                    int read;
                    int lastPercent = -1;
                    while ((read = in.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                        done += read;
                        int percent = total > 0 ? (int) (done * 100 / total) : 0;
                        if (percent != lastPercent) {
                            lastPercent = percent;
                            main.post(() -> {
                                bar.setProgress(percent);
                                label.setText("Downloading MailOS " + version + "… " + percent + "%");
                            });
                        }
                    }
                }
            } catch (Exception failure) {
                error = failure.getMessage();
            }
            String failed = error;
            main.post(() -> {
                busy = false;
                progress.dismiss();
                if (failed != null) {
                    new AlertDialog.Builder(activity)
                            .setTitle("The update could not be downloaded")
                            .setMessage("Check your internet connection and try again.")
                            .setCancelable(!required)
                            .setPositiveButton("Try again", (dialog, which) -> download(activity, url, version, required))
                            .setNegativeButton(required ? "Close MailOS" : "Later", (dialog, which) -> {
                                if (required) activity.finish();
                            })
                            .show();
                    return;
                }
                install(activity);
            });
        }).start();
    }

    static boolean pendingRetry;

    private static void install(Activity activity) {
        Uri apk = UpdateFileProvider.uriFor(activity);
        Intent intent = new Intent(Intent.ACTION_VIEW)
                .setDataAndType(apk, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            activity.startActivity(intent);
        } catch (Exception error) {
            Toast.makeText(activity, "Could not open the installer. Download the update from the MailOS website.", Toast.LENGTH_LONG).show();
        }
    }

    private static HttpURLConnection open(String url) throws Exception {
        String current = url;
        for (int redirects = 0; redirects < 6; redirects++) {
            HttpURLConnection connection = (HttpURLConnection) new URL(current).openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(20000);
            connection.setReadTimeout(30000);
            int code = connection.getResponseCode();
            if (code >= 300 && code < 400) {
                String next = connection.getHeaderField("Location");
                connection.disconnect();
                if (next == null || !next.startsWith("https://")) throw new Exception("Bad redirect");
                current = next;
                continue;
            }
            if (code != 200) throw new Exception("HTTP " + code);
            return connection;
        }
        throw new Exception("Too many redirects");
    }

    private static String get(String url) throws Exception {
        HttpURLConnection connection = open(url);
        connection.setRequestProperty("Accept", "application/json");
        try (InputStream in = connection.getInputStream()) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[16 * 1024];
            int read;
            while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
            return out.toString("UTF-8");
        }
    }
}
