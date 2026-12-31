package com.fourteen.mailos;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.CookieManager;
import android.os.SystemClock;

import com.google.firebase.messaging.FirebaseMessaging;

import org.json.JSONObject;

import java.io.OutputStream;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Keeps the signed-in WebView account's FCM registration current on the MailOS server. */
final class FcmRegistration {
    private static final String PREFS = "mailos_fcm";
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();
    private static final FcmRegistrationThrottle THROTTLE = new FcmRegistrationThrottle();

    private FcmRegistration() {}

    static void sync(Context context) {
        Context app = context.getApplicationContext();
        SharedPreferences serverPrefs = app.getSharedPreferences(MailCheckJob.PREFS, Context.MODE_PRIVATE);
        String origin = serverPrefs.getString(MailCheckJob.SERVER_KEY, null);
        if (origin == null || origin.isEmpty()) return;
        try {
            FirebaseMessaging.getInstance().getToken().addOnSuccessListener(token -> {
                if (token == null || token.isEmpty()) return;
                String cookie = CookieManager.getInstance().getCookie(origin);
                if (cookie == null || cookie.isEmpty()) return;
                EXECUTOR.execute(() -> postRegistration(app, origin, cookie, token));
            });
        } catch (RuntimeException ignored) {
            // Firebase config is optional during local development; a configured build retries here.
        }
    }

    private static void postRegistration(Context context, String origin, String cookie, String token) {
        HttpURLConnection connection = null;
        String fingerprint = null;
        boolean accepted = false;
        boolean attempted = false;
        try {
            java.security.MessageDigest digest = java.security.MessageDigest.getInstance("SHA-256");
            fingerprint = android.util.Base64.encodeToString(digest.digest((origin + "\0" + cookie + "\0" + token).getBytes(java.nio.charset.StandardCharsets.UTF_8)), android.util.Base64.NO_WRAP);
            if (!THROTTLE.shouldAttempt(fingerprint, SystemClock.elapsedRealtime())) return;
            attempted = true;
            connection = (HttpURLConnection) new URL(origin + "/api/mobile/push/fcm").openConnection();
            connection.setRequestMethod("PUT");
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(15000);
            connection.setDoOutput(true);
            connection.setRequestProperty("Cookie", cookie);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("Accept", "application/json");
            JSONObject body = new JSONObject();
            body.put("token", token);
            body.put("previews", true);
            byte[] bytes = body.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
            connection.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream output = connection.getOutputStream()) {
                output.write(bytes);
            }
            int status = connection.getResponseCode();
            boolean active = false;
            if (status == HttpURLConnection.HTTP_OK) {
                try (InputStream input = connection.getInputStream(); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
                    byte[] buffer = new byte[2048];
                    int count;
                    while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
                    JSONObject result = new JSONObject(output.toString("UTF-8"));
                    accepted = result.optBoolean("ok", false);
                    active = accepted && result.optBoolean("deliverable", false);
                }
            }
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                    .putBoolean("fcm_push_active", active).apply();
        } catch (Exception ignored) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                    .putBoolean("fcm_push_active", false).apply();
            // A later page load or token refresh retries registration.
        } finally {
            if (attempted) THROTTLE.record(fingerprint, SystemClock.elapsedRealtime(), accepted);
            if (connection != null) connection.disconnect();
        }
    }
}
