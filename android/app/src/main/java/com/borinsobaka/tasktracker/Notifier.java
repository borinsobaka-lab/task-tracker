package com.borinsobaka.tasktracker;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * Системные уведомления приложения: события задач (назначили, комментарий,
 * упоминание…) и напоминания о встречах. Тап открывает задачу в приложении.
 * Помнит, что уже показано, чтобы веб-часть и фоновая проверка не дублировали.
 */
final class Notifier {

    static final String CH_EVENTS = "events";
    static final String CH_REMINDERS = "reminders";
    static final String CH_FOCUS = "focus";

    private static final String PREFS = "notifier";
    private static final String KEY_SHOWN = "shown";
    private static final int MAX_SHOWN = 300;

    private Notifier() {}

    static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void ensureChannels(Context ctx) {
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel ev = new NotificationChannel(CH_EVENTS, "События задач", NotificationManager.IMPORTANCE_HIGH);
        ev.setDescription("Назначения, смена этапа, комментарии и упоминания");
        nm.createNotificationChannel(ev);
        NotificationChannel rem = new NotificationChannel(CH_REMINDERS, "Напоминания о встречах", NotificationManager.IMPORTANCE_HIGH);
        rem.setDescription("За 10 минут до начала встречи или задачи со временем");
        nm.createNotificationChannel(rem);
        NotificationChannel focus = new NotificationChannel(CH_FOCUS, "Фокус-таймер", NotificationManager.IMPORTANCE_HIGH);
        focus.setDescription("Сигнал в конце помидора и перерыва");
        nm.createNotificationChannel(focus);
    }

    /** Уже показывали это уведомление? */
    static synchronized boolean wasShown(Context ctx, String key) {
        return shownList(ctx).contains(key);
    }

    private static List<String> shownList(Context ctx) {
        String raw = prefs(ctx).getString(KEY_SHOWN, "");
        List<String> out = new ArrayList<>();
        if (raw != null && !raw.isEmpty()) out.addAll(Arrays.asList(raw.split("\n")));
        return out;
    }

    private static synchronized boolean markShown(Context ctx, String key) {
        List<String> list = shownList(ctx);
        if (list.contains(key)) return false;
        list.add(key);
        while (list.size() > MAX_SHOWN) list.remove(0);
        prefs(ctx).edit().putString(KEY_SHOWN, String.join("\n", list)).apply();
        return true;
    }

    /** Показать уведомление (повторно с тем же key — не показывает). */
    static void show(Context ctx, String channel, String key, String title, String body, String cardId) {
        if (key == null || key.isEmpty() || !markShown(ctx, key)) return;
        ensureChannels(ctx);
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm == null) return;
        if (Build.VERSION.SDK_INT >= 24 && !nm.areNotificationsEnabled()) return;

        String url = MainActivity.APP_URL;
        if (cardId != null && !cardId.isEmpty()) url += "#card=" + Uri.encode(cardId);
        Intent open = new Intent(ctx, MainActivity.class)
                .setAction(Intent.ACTION_VIEW)
                .setData(Uri.parse(url))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(ctx, key.hashCode(), open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification n = new Notification.Builder(ctx, channel)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(title == null || title.isEmpty() ? "Задачи" : title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setContentIntent(pi)
                .setAutoCancel(true)
                .setCategory(CH_FOCUS.equals(channel) ? Notification.CATEGORY_ALARM
                        : CH_REMINDERS.equals(channel) ? Notification.CATEGORY_REMINDER : Notification.CATEGORY_SOCIAL)
                .build();
        try {
            nm.notify(key.hashCode(), n);
        } catch (SecurityException ignored) {
            // нет разрешения на уведомления (Android 13+) — тихо пропускаем
        }
    }
}
