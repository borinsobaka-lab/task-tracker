package com.borinsobaka.tasktracker;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Будильник напоминания (ставит NotifyJobService): «Встреча: Планёрка» — «Начнётся через 10 минут, в 14:30». */
public class ReminderReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        String body = intent.getStringExtra("body"); // будильники, поставленные прежней версией
        if (body == null) {
            body = when(intent.getBooleanExtra("meeting", false), intent.getStringExtra("start"),
                    intent.getLongExtra("at", 0), System.currentTimeMillis());
            String where = intent.getStringExtra("where");
            if (where != null && !where.isEmpty()) body += "\n" + where;
        }
        Notifier.show(ctx, Notifier.CH_REMINDERS,
                intent.getStringExtra("key"),
                intent.getStringExtra("title"),
                body,
                intent.getStringExtra("cardId"));
    }

    /** Сколько осталось до начала — считаем в момент показа: будильник мог сработать с опозданием. */
    static String when(boolean meeting, String start, long at, long now) {
        String time = start == null || start.isEmpty() ? "" : ", в " + start;
        // Что это — встреча или задача — уже сказано в заголовке
        String starts = meeting ? "Начнётся" : "Начало";
        if (at <= 0) return (meeting ? "Скоро начнётся" : "Скоро начало") + time;
        long min = Math.round((at - now) / 60000.0);
        if (min <= 0) return (meeting ? "Начинается прямо сейчас" : "Начало прямо сейчас") + time;
        return starts + " через " + min + " " + minutes(min) + time;
    }

    /** «1 минуту», «3 минуты», «10 минут» */
    private static String minutes(long n) {
        long d = n % 10, h = n % 100;
        if (d == 1 && h != 11) return "минуту";
        if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return "минуты";
        return "минут";
    }
}
