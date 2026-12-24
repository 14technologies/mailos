package com.fourteen.mailos;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

/** Receives data-only high-priority mail pushes and turns them into Android notifications. */
public final class MailPushService extends FirebaseMessagingService {

    @Override
    public void onNewToken(String token) {
        FcmRegistration.sync(this);
    }

    @Override
    public void onMessageReceived(RemoteMessage message) {
        if (MailCheckJob.appVisible) return;
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                != android.content.pm.PackageManager.PERMISSION_GRANTED) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null || !manager.areNotificationsEnabled()) return;
        ensureChannel(manager);

        java.util.Map<String, String> data = message.getData();
        if ("calendar_reminder".equals(data.get("kind"))) {
            MailNotifier.showReminder(this, getSharedPreferences(MailCheckJob.PREFS, MODE_PRIVATE).getString(MailCheckJob.SERVER_KEY, null),
                    data.get("reminderId"), first(data.get("title"), "MailOS"), first(data.get("body"), "Calendar reminder"), data.get("url"));
            return;
        }
        String messageId = data.get("messageId");
        if (messageId == null || messageId.isEmpty()) return;
        String origin = getSharedPreferences(MailCheckJob.PREFS, MODE_PRIVATE).getString(MailCheckJob.SERVER_KEY, null);
        if (origin == null) {
            String url = data.get("url");
            if (url == null) return;
            android.net.Uri link = android.net.Uri.parse(url);
            origin = link.getScheme() + "://" + link.getAuthority();
        }
        // Newer servers send sender, subject and preview; older ones only a title and body.
        String sender = first(data.get("sender"), first(data.get("title"), "New email"));
        String subject = first(data.get("subject"), first(data.get("body"), "New message"));
        MailNotifier.show(this, origin, messageId, sender, subject, data.get("snippet"));
    }

    private void ensureChannel(NotificationManager manager) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        if (manager.getNotificationChannel(MainActivity.MAIL_NOTIFICATION_CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(MainActivity.MAIL_NOTIFICATION_CHANNEL_ID,
                "New mail", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("Notifications for newly received email");
        manager.createNotificationChannel(channel);
    }

    private static String first(String value, String fallback) {
        return value == null || value.isEmpty() || "null".equals(value) ? fallback : value;
    }
}
