package com.fourteen.mailos;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.RemoteInput;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Runs the buttons on a mail notification without opening the app: Reply (with the text typed in
 * the notification), Mark as read and Delete (to Trash). It uses the app's own signed-in session.
 */
public final class NotificationActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        String origin = intent.getStringExtra(MailNotifier.EXTRA_ORIGIN);
        String messageId = intent.getStringExtra(MailNotifier.EXTRA_MESSAGE_ID);
        if (action == null || origin == null || messageId == null) return;
        String sender = MailNotifier.blankTo(intent.getStringExtra(MailNotifier.EXTRA_SENDER), "New email");
        String subject = MailNotifier.blankTo(intent.getStringExtra(MailNotifier.EXTRA_SUBJECT), "(no subject)");
        String snippet = intent.getStringExtra(MailNotifier.EXTRA_SNIPPET);
        Context app = context.getApplicationContext();
        NotificationManager manager = app.getSystemService(NotificationManager.class);

        CharSequence typed = null;
        if (MailNotifier.ACTION_REPLY.equals(action)) {
            Bundle results = RemoteInput.getResultsFromIntent(intent);
            typed = results == null ? null : results.getCharSequence(MailNotifier.KEY_REPLY_TEXT);
            if (typed == null || typed.toString().trim().isEmpty()) return;
            // Show the reply under the email straight away, with "Sending…", so the shade never spins.
            if (manager != null) {
                manager.notify(MailNotifier.notificationId(messageId),
                        MailNotifier.build(app, origin, messageId, sender, subject, snippet, "Sending reply…", typed).build());
            }
        } else {
            // Read and Delete feel instant: the notification goes away now, the server follows.
            MailNotifier.dismiss(app, messageId, origin);
        }

        PendingResult pending = goAsync();
        AtomicBoolean finished = new AtomicBoolean(false);
        Runnable finish = () -> {
            if (finished.compareAndSet(false, true)) pending.finish();
        };
        // Android allows a receiver about ten seconds; the request carries on if the network is slow.
        new Handler(Looper.getMainLooper()).postDelayed(finish, 9_000);
        final CharSequence reply = typed;
        new Thread(() -> {
            try {
                boolean ok;
                if (reply != null) {
                    ok = post(origin, "/api/messages/" + android.net.Uri.encode(messageId) + "/quick-reply",
                            new JSONObject().put("text", reply.toString()));
                    if (manager != null) {
                        if (ok) {
                            Notification done = MailNotifier.build(app, origin, messageId, sender, subject, snippet, "Reply sent", reply)
                                    .setTimeoutAfter(2_500)
                                    .build();
                            manager.notify(MailNotifier.notificationId(messageId), done);
                        } else {
                            manager.notify(MailNotifier.notificationId(messageId),
                                    MailNotifier.build(app, origin, messageId, sender, subject, snippet,
                                            "Reply not sent. Tap to open MailOS and try again.", null).build());
                        }
                    }
                } else if (MailNotifier.ACTION_READ.equals(action)) {
                    ok = post(origin, "/api/messages/" + android.net.Uri.encode(messageId) + "/read", new JSONObject());
                } else {
                    String bulk = MailNotifier.ACTION_ARCHIVE.equals(action) ? "archive" : "trash";
                    ok = post(origin, "/api/messages/bulk", new JSONObject()
                            .put("messageIds", new JSONArray().put(messageId)).put("action", bulk));
                }
                if (!ok && reply == null) {
                    // Put the email back so the person knows nothing happened.
                    MailNotifier.show(app, origin, messageId, sender, subject, snippet);
                }
            } catch (Exception ignored) {
                if (reply == null) MailNotifier.show(app, origin, messageId, sender, subject, snippet);
            } finally {
                finish.run();
            }
        }, "mailos-notification-action").start();
    }

    private static boolean post(String origin, String path, JSONObject body) throws Exception {
        String cookies = CookieManager.getInstance().getCookie(origin);
        if (cookies == null || cookies.isEmpty()) return false;
        HttpURLConnection connection = (HttpURLConnection) new URL(origin + path).openConnection();
        connection.setRequestMethod("POST");
        connection.setConnectTimeout(10_000);
        connection.setReadTimeout(25_000);
        connection.setDoOutput(true);
        connection.setRequestProperty("Cookie", cookies);
        // The server accepts session changes only from its own origin.
        connection.setRequestProperty("Origin", origin);
        connection.setRequestProperty("Content-Type", "application/json");
        connection.setRequestProperty("Accept", "application/json");
        connection.setRequestProperty("X-Time-Zone", java.util.TimeZone.getDefault().getID());
        byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
        try (OutputStream out = connection.getOutputStream()) {
            out.write(bytes);
        }
        int code = connection.getResponseCode();
        connection.disconnect();
        return code >= 200 && code < 300;
    }
}
