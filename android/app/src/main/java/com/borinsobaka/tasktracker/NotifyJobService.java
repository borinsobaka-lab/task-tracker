package com.borinsobaka.tasktracker;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Calendar;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;

/**
 * Фоновая проверка (раз в ~15 минут, пока есть сеть): читает board.json и
 * показывает новые уведомления текущего участника, а встречи и задачи со
 * временем на ближайшие сутки ставит в будильник — напоминание за 10 минут.
 * Работает и когда приложение закрыто. Мгновенные push без Firebase на Android
 * недоступны, поэтому события приходят с задержкой до 15 минут.
 */
public class NotifyJobService extends JobService {

    private static final int JOB_PERIODIC = 4101;
    private static final int JOB_NOW = 4102;
    private static final String KEY_SEEN = "seen_until";
    private static final String KEY_ALARMS = "alarms";
    private static final long REMIND_BEFORE_MS = 10 * 60 * 1000L;

    /** Включить периодическую проверку и сразу проверить один раз. */
    static void schedule(Context ctx) {
        JobScheduler js = ctx.getSystemService(JobScheduler.class);
        if (js == null) return;
        ComponentName cn = new ComponentName(ctx, NotifyJobService.class);
        if (js.getPendingJob(JOB_PERIODIC) == null) {
            js.schedule(new JobInfo.Builder(JOB_PERIODIC, cn)
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPeriodic(15 * 60 * 1000L)
                    .setPersisted(true)
                    .build());
        }
        js.schedule(new JobInfo.Builder(JOB_NOW, cn)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setOverrideDeadline(60 * 1000L)
                .build());
    }

    static void cancel(Context ctx) {
        JobScheduler js = ctx.getSystemService(JobScheduler.class);
        if (js != null) {
            js.cancel(JOB_PERIODIC);
            js.cancel(JOB_NOW);
        }
        cancelAlarms(ctx, new HashSet<>());
    }

    /** Веб-приложение показало уведомления до этого момента — их в фоне не повторяем. */
    static void markSeenUntil(Context ctx, String iso) {
        if (iso == null || iso.isEmpty()) return;
        SharedPreferences p = Notifier.prefs(ctx);
        String cur = p.getString(KEY_SEEN, "");
        if (cur == null || cur.isEmpty() || iso.compareTo(cur) > 0) p.edit().putString(KEY_SEEN, iso).apply();
    }

    @Override
    public boolean onStartJob(final JobParameters params) {
        new Thread(() -> {
            try {
                check(getApplicationContext());
            } catch (Exception ignored) {
                // нет сети или данных — попробуем в следующий раз
            }
            jobFinished(params, false);
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true;
    }

    static void check(Context ctx) throws Exception {
        SyncSource src = SyncSource.load(ctx);
        String me = WidgetPrefs.identityId(ctx);
        if (src == null || me == null) return;
        JSONObject data = src.fetchBoard();
        showNotifications(ctx, data, me);
        scheduleReminders(ctx, data, me);
    }

    // ---------- События задач ----------

    private static void showNotifications(Context ctx, JSONObject data, String me) {
        JSONObject list = data.optJSONObject("notifications");
        SharedPreferences p = Notifier.prefs(ctx);
        String seen = p.getString(KEY_SEEN, "");
        String latest = seen;
        if (list == null) return;
        boolean first = seen == null || seen.isEmpty(); // первый запуск — старое не показываем
        Iterator<String> it = list.keys();
        while (it.hasNext()) {
            JSONObject n = list.optJSONObject(it.next());
            if (n == null) continue;
            String created = n.optString("createdAt");
            if (latest == null || created.compareTo(latest) > 0) latest = created;
            if (first || created.compareTo(seen) <= 0) continue;
            if (!contains(n.optJSONArray("recipientIds"), me) || contains(n.optJSONArray("readBy"), me)) continue;
            if (me.equals(n.optString("actorId"))) continue;
            String[] msg = message(n, data);
            Notifier.show(ctx, Notifier.CH_EVENTS, "n:" + n.optString("id"), msg[0], msg[1], n.optString("cardId"));
        }
        if (latest != null && !latest.isEmpty()) markSeenUntil(ctx, latest);
    }

    private static String[] message(JSONObject n, JSONObject data) {
        JSONObject cards = data.optJSONObject("cards");
        JSONObject card = cards == null ? null : cards.optJSONObject(n.optString("cardId"));
        boolean meeting = card != null && "meeting".equals(card.optString("kind"));
        String actor = null;
        JSONArray members = data.optJSONArray("members");
        if (members != null) {
            for (int i = 0; i < members.length(); i++) {
                JSONObject m = members.optJSONObject(i);
                if (m != null && m.optString("id").equals(n.optString("actorId"))) actor = m.optString("name");
            }
        }
        String what;
        switch (n.optString("kind")) {
            case "assigned": what = meeting ? "пригласил(а) вас на встречу" : "назначил(а) вас ответственным"; break;
            case "stage": what = "сменил(а) этап"; break;
            case "done": what = "изменил(а) отметку «выполнено»"; break;
            case "comment": what = "написал(а) комментарий"; break;
            case "mention": what = "упомянул(а) вас в комментарии"; break;
            case "reply": what = "ответил(а) на ваш комментарий"; break;
            case "description": what = "изменил(а) описание"; break;
            case "title": what = "переименовал(а) задачу"; break;
            case "date": what = meeting ? "перенёс(ла) встречу" : "изменил(а) срок"; break;
            default: what = "изменил(а) задачу";
        }
        String line = actor != null && !actor.isEmpty() ? actor + " " + what : what;
        String text = n.optString("text", "");
        String title = card != null ? card.optString("title", "").trim() : "";
        if (title.isEmpty()) title = n.optString("cardTitle", "Задача");
        return new String[] { title, text.isEmpty() ? line : line + ": " + text };
    }

    // ---------- Напоминания ----------

    private static void scheduleReminders(Context ctx, JSONObject data, String me) {
        JSONObject cards = data.optJSONObject("cards");
        Set<String> keep = new HashSet<>();
        AlarmManager am = ctx.getSystemService(AlarmManager.class);
        if (cards == null || am == null) return;
        long now = System.currentTimeMillis();
        Iterator<String> it = cards.keys();
        while (it.hasNext()) {
            JSONObject c = cards.optJSONObject(it.next());
            if (c == null || c.optBoolean("deleted") || c.optBoolean("done") || "block".equals(c.optString("kind"))) continue;
            if (!contains(c.optJSONArray("assigneeIds"), me)) continue;
            long at = startMs(c.optString("date"), c.optString("start"));
            if (at <= now || at > now + 26 * 3600 * 1000L) continue;
            boolean meeting = "meeting".equals(c.optString("kind"));
            String id = c.optString("id");
            String key = "r:" + id + "@" + at;
            keep.add(key);
            String title = c.optString("title", "").trim();
            if (title.isEmpty()) title = meeting ? "Встреча" : "Задача";
            String body = (meeting ? "Встреча" : "Задача") + " начнётся в " + c.optString("start");
            Intent i = new Intent(ctx, ReminderReceiver.class)
                    .setData(Uri.parse("tt-reminder://" + Uri.encode(key)))
                    .putExtra("key", key)
                    .putExtra("title", title)
                    .putExtra("body", body)
                    .putExtra("cardId", id);
            PendingIntent pi = PendingIntent.getBroadcast(ctx, key.hashCode(), i,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, Math.max(now + 1000, at - REMIND_BEFORE_MS), pi);
        }
        cancelAlarms(ctx, keep);
        Notifier.prefs(ctx).edit().putString(KEY_ALARMS, String.join("\n", keep)).apply();
    }

    /** Снять будильники, которых больше нет в keep (встречу перенесли или удалили). */
    private static void cancelAlarms(Context ctx, Set<String> keep) {
        AlarmManager am = ctx.getSystemService(AlarmManager.class);
        String raw = Notifier.prefs(ctx).getString(KEY_ALARMS, "");
        if (am == null || raw == null || raw.isEmpty()) return;
        for (String key : raw.split("\n")) {
            if (key.isEmpty() || keep.contains(key)) continue;
            Intent i = new Intent(ctx, ReminderReceiver.class).setData(Uri.parse("tt-reminder://" + Uri.encode(key)));
            PendingIntent pi = PendingIntent.getBroadcast(ctx, key.hashCode(), i,
                    PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
            if (pi != null) am.cancel(pi);
        }
        if (keep.isEmpty()) Notifier.prefs(ctx).edit().remove(KEY_ALARMS).apply();
    }

    /** Начало по дате «2025-01-31» и времени «09:30» в часовом поясе устройства; -1 — нет. */
    private static long startMs(String date, String time) {
        if (date == null || time == null || !date.matches("\\d{4}-\\d{2}-\\d{2}") || !time.matches("\\d{1,2}:\\d{2}")) return -1;
        String[] d = date.split("-");
        String[] t = time.split(":");
        Calendar cal = Calendar.getInstance();
        cal.set(Integer.parseInt(d[0]), Integer.parseInt(d[1]) - 1, Integer.parseInt(d[2]),
                Integer.parseInt(t[0]), Integer.parseInt(t[1]), 0);
        cal.set(Calendar.MILLISECOND, 0);
        return cal.getTimeInMillis();
    }

    private static boolean contains(JSONArray arr, String v) {
        if (arr == null) return false;
        for (int i = 0; i < arr.length(); i++) if (v.equals(arr.optString(i))) return true;
        return false;
    }
}
