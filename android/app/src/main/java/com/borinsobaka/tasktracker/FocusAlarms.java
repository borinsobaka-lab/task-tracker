package com.borinsobaka.tasktracker;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Сигналы фокус-таймера: «помидор готов» и «перерыв окончен». Веб-приложение
 * передаёт, когда закончатся идущие отрезки; здесь на эти моменты ставятся точные
 * будильники — уведомление приходит, даже если приложение свёрнуто или телефон
 * заблокирован (сама страница в фоне не работает и просигналить не может).
 */
public class FocusAlarms extends BroadcastReceiver {

    /** Больше двух сигналов разом не бывает (конец помидора и конец перерыва за ним) */
    private static final int SLOTS = 4;

    @Override
    public void onReceive(Context ctx, Intent intent) {
        Notifier.show(ctx, Notifier.CH_FOCUS,
                intent.getStringExtra("key"),
                intent.getStringExtra("title"),
                intent.getStringExtra("body"),
                "");
    }

    private static Intent slotIntent(Context ctx, int slot) {
        return new Intent(ctx, FocusAlarms.class).setData(Uri.parse("tt-focus://" + slot));
    }

    /** json — массив [{key,title,body,at}] (заменяет прежние будильники); пусто — снять все. */
    static void schedule(Context ctx, String json) {
        AlarmManager am = ctx.getSystemService(AlarmManager.class);
        if (am == null) return;
        for (int slot = 0; slot < SLOTS; slot++) {
            PendingIntent old = PendingIntent.getBroadcast(ctx, slot, slotIntent(ctx, slot),
                    PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
            if (old != null) am.cancel(old);
        }
        if (json == null || json.isEmpty()) return;
        try {
            JSONArray list = new JSONArray(json);
            long now = System.currentTimeMillis();
            for (int i = 0, slot = 0; i < list.length() && slot < SLOTS; i++) {
                JSONObject e = list.optJSONObject(i);
                if (e == null) continue;
                long at = e.optLong("at", 0);
                String key = e.optString("key", "");
                // Только ближайшее будущее: отрезок длиннее 4 часов таймер не ставит
                if (key.isEmpty() || at <= now || at > now + 4 * 3600 * 1000L) continue;
                Intent in = slotIntent(ctx, slot)
                        .putExtra("key", "f:" + key)
                        .putExtra("title", e.optString("title", "Фокус"))
                        .putExtra("body", e.optString("body", ""));
                PendingIntent pi = PendingIntent.getBroadcast(ctx, slot, in,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                try {
                    if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) {
                        am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
                    } else {
                        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
                    }
                } catch (SecurityException ex) {
                    // точные будильники запрещены — ставим обычный (может опоздать на минуты)
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
                }
                slot++;
            }
        } catch (Exception ignored) {
            // неразборчивый список — будильники просто сняты
        }
    }
}
