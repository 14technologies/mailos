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
    private static final String GROUP = "mailos_new_mail_group";
    private static final int SUMMARY_ID = 6200;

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

        String title = first(message.getData().get("title"), "MailOS");
        String body = first(message.getData().get("body"), "New message");
        String url = message.getData().get("url");
        String messageId = first(message.getData().get("messageId"), String.valueOf(System.currentTimeMillis()));
        Intent intent = new Intent(this, MainActivity.class)
                .setAction(Intent.ACTION_VIEW)
                .putExtra(MainActivity.EXTRA_OPEN_URL, url)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent open = PendingIntent.getActivity(this, messageId.hashCode(), intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification notification = new Notification.Builder(this, MainActivity.MAIL_NOTIFICATION_CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_mail)
                .setColor(Color.rgb(20, 184, 166))
                .setCategory(Notification.CATEGORY_EMAIL)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setContentIntent(open)
                .setGroup(GROUP)
                .setAutoCancel(true)
                .setShowWhen(true)
                .build();
        manager.notify(messageId.hashCode(), notification);
        Notification summary = new Notification.Builder(this, MainActivity.MAIL_NOTIFICATION_CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_mail)
                .setColor(Color.rgb(20, 184, 166))
                .setCategory(Notification.CATEGORY_EMAIL)
                .setContentTitle("MailOS")
                .setContentText("New email")
                .setContentIntent(open)
                .setGroup(GROUP)
                .setGroupSummary(true)
                .setAutoCancel(true)
                .build();
        manager.notify(SUMMARY_ID, summary);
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
