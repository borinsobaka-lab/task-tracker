package com.borinsobaka.tasktracker;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Откуда фоновая проверка читает данные (board.json): адрес API (GitHub или
 * прокси входа по почте), репозиторий, ветка и ключ. Пишет веб-приложение
 * через мост setSyncSource, читают NotifyJobService и напоминания.
 */
final class SyncSource {

    private static final String PREFS = "sync_source";
    private static final String KEY = "json";

    final String apiBase;
    final String owner;
    final String repo;
    final String branch;
    final String token;
    /** Таймлайн виджета у воркера (GET /timeline) — задачи только с досок вошедшего */
    final String timelineUrl;

    private SyncSource(JSONObject o) {
        apiBase = o.optString("apiBase", "https://api.github.com");
        owner = o.optString("owner");
        repo = o.optString("repo");
        branch = o.optString("branch");
        token = o.optString("token");
        String t = o.optString("timelineUrl", "");
        // Старое приложение не присылало адрес: при входе по почте он рядом с прокси (…/gh)
        if (t.isEmpty() && apiBase.matches(".*/gh/?$")) t = apiBase.replaceAll("/gh/?$", "") + "/timeline";
        timelineUrl = t;
    }

    static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** Сохранить источник. Пустая строка — выход из аккаунта. Возвращает true, если изменился. */
    static boolean save(Context ctx, String json) {
        String v = json == null ? "" : json.trim();
        if (v.equals(prefs(ctx).getString(KEY, ""))) return false;
        prefs(ctx).edit().putString(KEY, v).apply();
        return true;
    }

    static SyncSource load(Context ctx) {
        String raw = prefs(ctx).getString(KEY, "");
        if (raw == null || raw.isEmpty()) return null;
        try {
            SyncSource s = new SyncSource(new JSONObject(raw));
            return s.owner.isEmpty() || s.repo.isEmpty() || s.token.isEmpty() ? null : s;
        } catch (Exception e) {
            return null;
        }
    }

    /** Свежий board.json (сеть, в фоновом потоке) */
    JSONObject fetchBoard() throws Exception {
        String url = apiBase.replaceAll("/+$", "") + "/repos/" + owner + "/" + repo
                + "/contents/board.json?ref=" + java.net.URLEncoder.encode(branch, "UTF-8");
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setRequestProperty("Authorization", "Bearer " + token);
        c.setRequestProperty("Accept", "application/vnd.github.raw+json");
        c.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
        c.setUseCaches(false);
        try {
            int code = c.getResponseCode();
            if (code != 200) throw new Exception("HTTP " + code);
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                return new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8));
            }
        } finally {
            c.disconnect();
        }
    }
}
