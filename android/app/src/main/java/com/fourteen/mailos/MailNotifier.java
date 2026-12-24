package com.fourteen.mailos;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.RemoteInput;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.StyleSpan;

/**
 * New-mail notifications in the style of a phone mail app: the sender with their initial, the
 * subject in bold and a preview, grouped together, with Reply (typed right in the notification),
 * Mark as read and Delete. The actions run in the background through NotificationActionReceiver.
 */
final class MailNotifier {
    static final String GROUP = "mailos_new_mail_group";
    static final int SUMMARY_ID = 6200;

    static final String ACTION_REPLY = "com.fourteen.mailos.action.REPLY";
    static final String ACTION_READ = "com.fourteen.mailos.action.READ";
    static final String ACTION_TRASH = "com.fourteen.mailos.action.TRASH";
    static final String ACTION_ARCHIVE = "com.fourteen.mailos.action.ARCHIVE";
    static final String KEY_REPLY_TEXT = "mailos_reply_text";
    static final String EXTRA_ORIGIN = "origin";
    static final String EXTRA_MESSAGE_ID = "message_id";
    static final String EXTRA_SENDER = "sender";
    static final String EXTRA_SUBJECT = "subject";
    static final String EXTRA_SNIPPET = "snippet";

    private static final int[] AVATAR_COLORS = {
            Color.rgb(26, 115, 232), Color.rgb(217, 48, 37), Color.rgb(24, 128, 56), Color.rgb(227, 116, 0),
            Color.rgb(161, 66, 244), Color.rgb(0, 137, 123), Color.rgb(194, 24, 91), Color.rgb(84, 110, 122)
    };

    private MailNotifier() {}

    static int notificationId(String messageId) {
        return messageId.hashCode();
    }

    /** One notification per email, plus the group summary Android collapses them under. */
    static void show(Context context, String origin, String messageId, String sender, String subject, String snippet) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || !manager.areNotificationsEnabled() || origin == null || messageId == null) return;
        String who = blankTo(sender, "New email");
        String topic = blankTo(subject, "(no subject)");
        String preview = snippet == null ? "" : snippet.trim();

        manager.notify(notificationId(messageId), build(context, origin, messageId, who, topic, preview, null, null).build());
        showSummary(context, manager, origin);
    }

    /** A calendar reminder: its own notification, outside the new-mail group and without mail actions. */
    static void showReminder(Context context, String origin, String reminderId, String title, String text, String url) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || !manager.areNotificationsEnabled() || reminderId == null) return;
        // Only pages of the server this app is connected to may open from a notification.
        String target = url != null && (origin == null || url.startsWith(origin + "/")) ? url : origin == null ? null : origin + "/calendar";
        if (target == null) return;
        manager.notify(notificationId(reminderId), base(context)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text))
                .setCategory(Notification.CATEGORY_REMINDER)
                .setContentIntent(openIntent(context, target, notificationId(reminderId)))
                .setPublicVersion(base(context).setContentTitle("MailOS").setContentText("Calendar reminder").build())
                .build());
    }

    /**
     * Builds the notification for one email. {@code status} replaces the preview (for example
     * "Sending reply…"); {@code sentReply} shows what was sent under the email, like Gmail.
     */
    static Notification.Builder build(Context context, String origin, String messageId, String sender, String subject,
            String snippet, String status, CharSequence sentReply) {
        SpannableStringBuilder big = new SpannableStringBuilder(subject);
        big.setSpan(new StyleSpan(Typeface.BOLD), 0, subject.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        String detail = status != null ? status : snippet;
        if (detail != null && !detail.isEmpty()) big.append("\n").append(detail);

        Notification.Builder builder = base(context)
                .setContentTitle(sender)
                .setContentText(status != null ? status : subject)
                .setStyle(new Notification.BigTextStyle().bigText(big))
                .setLargeIcon(avatar(sender))
                .setContentIntent(openIntent(context, origin + "/inbox/" + android.net.Uri.encode(messageId), notificationId(messageId)))
                .setGroup(GROUP)
                .setOnlyAlertOnce(true)
                .setPublicVersion(base(context).setContentTitle("MailOS").setContentText("New email").build());
        if (sentReply != null) builder.setRemoteInputHistory(new CharSequence[] { sentReply });

        Intent replyIntent = actionIntent(context, ACTION_REPLY, origin, messageId, sender, subject, snippet);
        // A reply carries typed text, so its PendingIntent must stay mutable (Android requires it).
        PendingIntent reply = PendingIntent.getBroadcast(context, requestCode(messageId, 1), replyIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0));
        RemoteInput input = new RemoteInput.Builder(KEY_REPLY_TEXT).setLabel("Reply to " + sender).build();
        Notification.Action.Builder replyAction = new Notification.Action.Builder(
                Icon.createWithResource(context, R.drawable.ic_stat_mail), "Reply", reply)
                .addRemoteInput(input)
                .setAllowGeneratedReplies(true);
        Notification.Action.Builder readAction = new Notification.Action.Builder(
                Icon.createWithResource(context, R.drawable.ic_stat_mail), "Mark as read",
                broadcast(context, ACTION_READ, origin, messageId, sender, subject, snippet, 2));
        Notification.Action.Builder trashAction = new Notification.Action.Builder(
                Icon.createWithResource(context, R.drawable.ic_stat_mail), "Delete",
                broadcast(context, ACTION_TRASH, origin, messageId, sender, subject, snippet, 3));
        if (Build.VERSION.SDK_INT >= 28) {
            replyAction.setSemanticAction(Notification.Action.SEMANTIC_ACTION_REPLY);
            readAction.setSemanticAction(Notification.Action.SEMANTIC_ACTION_MARK_AS_READ);
            trashAction.setSemanticAction(Notification.Action.SEMANTIC_ACTION_DELETE);
        }
        if (Build.VERSION.SDK_INT >= 29) {
            readAction.setContextual(false);
        }
        builder.addAction(replyAction.build()).addAction(readAction.build()).addAction(trashAction.build());
        return builder;
    }

    static void showSummary(Context context, NotificationManager manager, String origin) {
        int count = countMailNotifications(manager);
        if (count == 0) {
            manager.cancel(SUMMARY_ID);
            return;
        }
        Notification summary = base(context)
                .setContentTitle("MailOS")
                .setContentText(count == 1 ? "1 new email" : count + " new emails")
                .setContentIntent(openIntent(context, origin + "/inbox", SUMMARY_ID))
                .setGroup(GROUP)
                .setGroupSummary(true)
                .setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN)
                .build();
        manager.notify(SUMMARY_ID, summary);
    }

    /** Removes one email's notification, and the summary once none is left. */
    static void dismiss(Context context, String messageId, String origin) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        manager.cancel(notificationId(messageId));
        showSummary(context, manager, origin);
    }

    private static int countMailNotifications(NotificationManager manager) {
        int count = 0;
        try {
            for (StatusBarNotification active : manager.getActiveNotifications()) {
                Notification notification = active.getNotification();
                if (GROUP.equals(notification.getGroup()) && (notification.flags & Notification.FLAG_GROUP_SUMMARY) == 0) count++;
            }
        } catch (RuntimeException ignored) {
            return 1;
        }
        return count;
    }

    static Notification.Builder base(Context context) {
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(context, MainActivity.MAIL_NOTIFICATION_CHANNEL_ID)
                : new Notification.Builder(context);
        return builder
                .setSmallIcon(R.drawable.ic_stat_mail)
                .setColor(Color.rgb(17, 17, 17))
                .setCategory(Notification.CATEGORY_EMAIL)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setAutoCancel(true)
                .setShowWhen(true)
                .setWhen(System.currentTimeMillis());
    }

    static PendingIntent openIntent(Context context, String url, int requestCode) {
        Intent intent = new Intent(context, MainActivity.class)
                .setAction(Intent.ACTION_VIEW)
                .putExtra(MainActivity.EXTRA_OPEN_URL, url)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, requestCode, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent broadcast(Context context, String action, String origin, String messageId,
            String sender, String subject, String snippet, int slot) {
        return PendingIntent.getBroadcast(context, requestCode(messageId, slot),
                actionIntent(context, action, origin, messageId, sender, subject, snippet),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static Intent actionIntent(Context context, String action, String origin, String messageId,
            String sender, String subject, String snippet) {
        return new Intent(context, NotificationActionReceiver.class)
                .setAction(action)
                .putExtra(EXTRA_ORIGIN, origin)
                .putExtra(EXTRA_MESSAGE_ID, messageId)
                .putExtra(EXTRA_SENDER, sender)
                .putExtra(EXTRA_SUBJECT, subject)
                .putExtra(EXTRA_SNIPPET, snippet);
    }

    private static int requestCode(String messageId, int slot) {
        return messageId.hashCode() * 31 + slot;
    }

    /** A round avatar with the sender's first letter, coloured by name, like a mail app. */
    private static Icon avatar(String sender) {
        int size = 128;
        Bitmap bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        Paint circle = new Paint(Paint.ANTI_ALIAS_FLAG);
        circle.setColor(AVATAR_COLORS[Math.abs(sender.toLowerCase().hashCode() % AVATAR_COLORS.length)]);
        canvas.drawCircle(size / 2f, size / 2f, size / 2f, circle);
        String letter = initial(sender);
        Paint text = new Paint(Paint.ANTI_ALIAS_FLAG);
        text.setColor(Color.WHITE);
        text.setTextSize(size * 0.46f);
        text.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));
        text.setTextAlign(Paint.Align.CENTER);
        Paint.FontMetrics metrics = text.getFontMetrics();
        canvas.drawText(letter, size / 2f, size / 2f - (metrics.ascent + metrics.descent) / 2f, text);
        return Icon.createWithBitmap(bitmap);
    }

    private static String initial(String sender) {
        String value = sender.replaceAll("^[\"'<\\s]+", "");
        if (value.isEmpty()) return "?";
        int codePoint = value.codePointAt(0);
        return new String(Character.toChars(Character.toUpperCase(codePoint)));
    }

    static String blankTo(String value, String fallback) {
        return value == null || value.trim().isEmpty() || "null".equals(value) ? fallback : value.trim();
    }
}
