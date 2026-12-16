package com.borinsobaka.tasktracker;

import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.util.Base64;
import android.net.Uri;
import android.text.SpannableString;
import android.text.style.StrikethroughSpan;
import android.view.View;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;

/**
 * Наполняет список виджета задачами от воркера входа (GET /timeline) — по ключу
 * вошедшего участника и только с досок, которые он видит (адрес и ключ — SyncSource).
 * Показываются задачи только того участника, который выбран в приложении
 * («Кто вы?»): id приходит из WebView-оболочки и лежит в WidgetPrefs.
 * Сверху закреплены просроченные невыполненные задачи (красным), затем задачи
 * сегодня и далее с заголовками дней и счётчиком. У идущей сейчас задачи —
 * красная горизонтальная линия, показывающая, сколько её времени прошло.
 *
 * Цвета плашек: задача или встреча, покрашенная в разделе «Календарь», — её цветом
 * целиком (как на сайте); задача без цвета — синяя, встреча — «Мандарин»; встреча из
 * Google/Яндекс Календаря без ответа на приглашение — серая в обводке; событие без
 * цвета — светло-серое. Справа — иконка доски (или буква на цвете доски).
 */
public class TimelineRemoteViewsFactory implements RemoteViewsService.RemoteViewsFactory {

    static final String APP_URL = "https://borinsobaka-lab.github.io/task-tracker/";
    static final int RED = 0xFFDC2626;
    static final int ACCENT = 0xFF357A17;
    static final int MEETING_COLOR = 0xFFF4511E; // встречи — «Мандарин», как в разделе «Календарь»
    static final int TASK_COLOR = 0xFF4285F4;    // задача без выбранного цвета — синий «Кобальт»
    static final int NO_COLOR_BG = 0xFFE8EAED;   // событие без цвета — светло-серая плашка на белом
    static final int NO_COLOR_DONE = 0xFFF6F7F8;
    static final int CARD_H_DP = 50; // высота карточки — для позиционирования красной линии

    // Кэш загруженного таймлайна, чтобы поминутный тик не дёргал сеть каждую минуту
    private static List<Item> sCache = null;
    private static long sCacheAt = 0;
    // Доски из таймлайна (цвет, иконка) и готовые картинки иконок
    private static HashMap<String, Board> sBoards = new HashMap<>();
    private static final HashMap<String, Bitmap> sBoardIcons = new HashMap<>();
    // Встречи из внешних календарей — свой кэш: сбой их загрузки не стирает задачи
    private static List<Item> sExt = new ArrayList<>();

    /** Сбросить кэш — следующая загрузка сходит в сеть (нажатие «Обновить»). */
    static void invalidate() {
        sCacheAt = 0;
    }

    private final Context ctx;
    private final List<Row> rows = new ArrayList<>();
    private long now = System.currentTimeMillis();

    TimelineRemoteViewsFactory(Context c) {
        this.ctx = c;
    }

    private static class Board {
        int color;
        String letter = "";
        String icon; // data-URL
    }

    private static class Item {
        String id, title, date, start, kind, priorityColor, boardId;
        Integer fill; // цвет задачи из «Календаря» (заливка плашки); null — без цвета
        int durationMin = 60;
        boolean done;
        boolean external;     // встреча из Google/Яндекс Календаря (уже «моя»)
        boolean unconfirmed;  // приглашение без ответа
        String link;
        int color = ACCENT; // цвет полосы ответственности (исполнитель / встреча)
        long startMs, endMs;
        // Исполнители: id (в старых снимках их нет) и имена — по ним отбираем «мои» задачи
        final List<String> memberIds = new ArrayList<>();
        final List<String> memberNames = new ArrayList<>();
    }

    private static class Row {
        boolean header;
        boolean overdueHeader;
        boolean nowLine;   // полоса «сейчас» во всю ширину (между задачами, когда ни одна не идёт)
        String headerText;
        int count;
        Item item;
        boolean overdue;
    }

    @Override public void onCreate() {}
    @Override public void onDestroy() { rows.clear(); }
    @Override public int getCount() { return rows.size(); }
    @Override public long getItemId(int position) { return position; }
    @Override public boolean hasStableIds() { return false; }
    @Override public int getViewTypeCount() { return 5; }
    @Override public RemoteViews getLoadingView() { return null; }

    @Override
    public void onDataSetChanged() {
        rows.clear();
        now = System.currentTimeMillis();
        List<Item> items = load();
        String today = dayKey(now);

        // Показываем задачи только выбранного в приложении участника
        String myId = WidgetPrefs.identityId(ctx);
        String myName = WidgetPrefs.identityName(ctx);
        boolean canFilter = myId != null && (myName != null || hasMemberIds(items));
        // Имя для шапки — только когда фильтр реально работает (иначе там пусто)
        WidgetPrefs.setWhoLabel(ctx, canFilter && myName != null ? myName : "");

        List<Item> overdue = new ArrayList<>();
        List<Item> future = new ArrayList<>();
        boolean hasCurrent = false;
        for (Item it : items) {
            if (canFilter && !it.external && !isMine(it, myId, myName)) continue;
            boolean isMeeting = "meeting".equals(it.kind);
            if (isCurrent(it)) hasCurrent = true;
            if (isMeeting) {
                if (it.endMs >= now) future.add(it);
            } else if (isOverdue(it) && cmp(it.date, today) < 0) {
                overdue.add(it);            // просрочено с прошлых дней — закрепляем сверху
            } else if (cmp(it.date, today) >= 0) {
                future.add(it);             // сегодня и дальше (в т.ч. сегодняшние просроченные)
            }
            // прошлый день и уже выполнено — не показываем
        }
        Comparator<Item> byDate = new Comparator<Item>() {
            @Override public int compare(Item a, Item b) {
                int c = cmp(a.date, b.date);
                return c != 0 ? c : safe(a.start).compareTo(safe(b.start));
            }
        };
        Collections.sort(overdue, byDate);
        Collections.sort(future, byDate);

        int todayCount = 0;
        boolean hasUpcoming = false; // есть сегодняшняя задача, время которой ещё не наступило
        for (Item it : future) {
            if (today.equals(it.date)) {
                todayCount++;
                if (afterNow(it, today)) hasUpcoming = true;
            }
        }
        WidgetPrefs.of(ctx).edit()
                .putInt("today_count", todayCount)
                .putBoolean("has_current", hasCurrent)
                .putBoolean("has_upcoming", hasUpcoming)
                .apply();
        // Просим провайдер обновить число в шапке и (пере)запланировать поминутный тик
        ctx.sendBroadcast(new Intent(ctx, TimelineWidgetProvider.class)
                .setAction(TimelineWidgetProvider.ACTION_BAR)
                .setPackage(ctx.getPackageName()));

        if (!overdue.isEmpty()) {
            Row h = new Row();
            h.header = true;
            h.overdueHeader = true;
            h.headerText = "Просрочено";
            h.count = overdue.size();
            rows.add(h);
            for (Item it : overdue) {
                Row r = new Row();
                r.item = it;
                r.overdue = true;
                rows.add(r);
            }
        }

        HashMap<String, Integer> dayCount = new HashMap<>();
        for (Item it : future) {
            Integer n = dayCount.get(it.date);
            dayCount.put(it.date, n == null ? 1 : n + 1);
        }

        String lastDay = null;
        // Если ни одна задача не идёт прямо сейчас — покажем, между какими задачами
        // мы находимся: полоса «сейчас» во всю ширину перед первой ещё не начавшейся.
        boolean nowLineDone = hasCurrent;
        for (Item it : future) {
            if (!nowLineDone && afterNow(it, today)) {
                Row nl = new Row();
                nl.nowLine = true;
                rows.add(nl);
                nowLineDone = true;
            }
            if (!it.date.equals(lastDay)) {
                lastDay = it.date;
                if (!today.equals(it.date)) {
                    Row h = new Row();
                    h.header = true;
                    h.headerText = dayLabel(it.date, today);
                    Integer n = dayCount.get(it.date);
                    h.count = n == null ? 0 : n;
                    rows.add(h);
                }
            }
            Row r = new Row();
            r.item = it;
            r.overdue = isOverdue(it); // сегодняшняя задача, у которой уже прошло время
            rows.add(r);
        }
        // Сейчас позже всех показанных задач — полосу ставим в самый низ списка
        if (!nowLineDone && !future.isEmpty()) {
            Row nl = new Row();
            nl.nowLine = true;
            rows.add(nl);
        }
    }

    /** Задача назначена на выбранного участника? Сверяем по id, а в старых снимках — по имени. */
    private static boolean isMine(Item it, String myId, String myName) {
        for (String id : it.memberIds) {
            if (myId.equals(id)) return true;
        }
        // Снимок без id участников (старый формат / старый воркфлоу) — сверяем по имени
        if (myName != null && it.memberIds.isEmpty()) {
            for (String name : it.memberNames) {
                if (myName.equalsIgnoreCase(name)) return true;
            }
        }
        return false;
    }

    /** Есть ли в снимке id участников — без них по id отобрать нечего. */
    private static boolean hasMemberIds(List<Item> items) {
        for (Item it : items) {
            if (!it.memberIds.isEmpty()) return true;
        }
        return false;
    }

    /** Задача идёт позже «сейчас»: будущий день, либо сегодняшняя ещё не начавшаяся. */
    private boolean afterNow(Item it, String today) {
        int c = cmp(it.date, today);
        if (c > 0) return true;   // будущий день
        if (c < 0) return false;  // прошлый день
        boolean timed = it.start != null && !it.start.isEmpty();
        return timed && it.startMs > now; // сегодня, но время ещё не наступило
    }

    private boolean isCurrent(Item it) {
        return it.start != null && !it.start.isEmpty() && it.startMs > 0
                && now >= it.startMs && now < it.endMs;
    }

    /**
     * Просрочено: невыполненная задача (не встреча), у которой:
     *  - есть время и оно уже прошло (endMs < now), либо
     *  - времени нет, а её дата уже прошла (date < сегодня).
     */
    private boolean isOverdue(Item it) {
        if ("meeting".equals(it.kind) || it.done) return false;
        boolean timed = it.start != null && !it.start.isEmpty();
        if (timed) return it.endMs < now;
        return cmp(it.date, dayKey(now)) < 0;
    }

    @Override
    public RemoteViews getViewAt(int position) {
        if (position < 0 || position >= rows.size()) return null;
        Row row = rows.get(position);

        if (row.nowLine) {
            return new RemoteViews(ctx.getPackageName(), R.layout.widget_item_nowline);
        }

        if (row.header) {
            RemoteViews rv = new RemoteViews(ctx.getPackageName(), R.layout.widget_item_header);
            rv.setTextViewText(R.id.header_text, row.headerText);
            rv.setTextViewText(R.id.header_count, row.count > 0 ? String.valueOf(row.count) : "");
            rv.setViewVisibility(R.id.header_count, row.count > 0 ? View.VISIBLE : View.GONE);
            // Дата дня — чёрная (как основная дата вверху); просрочено — красным
            rv.setTextColor(R.id.header_text, row.overdueHeader ? RED : 0xFF111827);
            rv.setTextColor(R.id.header_count, row.overdueHeader ? RED : 0xFF6B7280);
            return rv;
        }

        Item it = row.item;
        boolean isMeeting = "meeting".equals(it.kind);
        Board board = it.boardId != null ? sBoards.get(it.boardId) : null;
        Bitmap boardIcon = boardIcon(it.boardId, board);

        // Выполненная задача — узкая бледная плашка: точка приоритета, зачёркнутое
        // название и иконка доски. Без времени.
        if (it.done) {
            RemoteViews dv = new RemoteViews(ctx.getPackageName(), R.layout.widget_item_task_done);
            int bg = it.fill != null ? mix(it.fill, 0.22f) : isMeeting ? mix(MEETING_COLOR, 0.14f) : NO_COLOR_DONE;
            dv.setImageViewResource(R.id.item_bg, R.drawable.card_fill);
            dv.setInt(R.id.item_bg, "setColorFilter", bg);
            if (!isMeeting && it.priorityColor != null) {
                dv.setViewVisibility(R.id.item_dot, View.VISIBLE);
                dv.setInt(R.id.item_dot, "setColorFilter", parseColor(it.priorityColor));
                dv.setInt(R.id.item_dot, "setImageAlpha", 150);
            } else {
                dv.setViewVisibility(R.id.item_dot, View.GONE);
            }
            setBoardIcon(dv, boardIcon, 160);
            SpannableString s = new SpannableString(it.title);
            s.setSpan(new StrikethroughSpan(), 0, s.length(), 0);
            dv.setTextViewText(R.id.item_title, s);
            dv.setOnClickFillInIntent(R.id.item_root, openIntent(it));
            return dv;
        }

        // Без времени (на весь день) — компактная однострочная плашка с иконками поменьше
        boolean allDay = it.start == null || it.start.isEmpty();
        RemoteViews rv = new RemoteViews(ctx.getPackageName(),
                allDay ? R.layout.widget_item_task_allday : R.layout.widget_item_task);

        // Плашка: покрашенная в «Календаре» — её цветом целиком (задача без цвета — синяя);
        // встреча — «Мандарин», неподтверждённая — серая в обводке; событие без цвета — серое
        boolean filled = it.fill != null && !(isMeeting && it.unconfirmed);
        boolean blue = !filled && isMeeting && !it.unconfirmed;
        int fillColor = filled ? it.fill : MEETING_COLOR;
        boolean lightText = (filled || blue) && !isLight(fillColor);
        if (isMeeting && it.unconfirmed) {
            rv.setImageViewResource(R.id.item_bg, R.drawable.card_unconfirmed);
            rv.setInt(R.id.item_bg, "setColorFilter", 0); // без заливки поверх — видна обводка
        } else {
            rv.setImageViewResource(R.id.item_bg, R.drawable.card_fill);
            rv.setInt(R.id.item_bg, "setColorFilter", filled || blue ? fillColor : NO_COLOR_BG);
        }

        // Иконка встречи — перед названием; точка приоритета — под названием, слева от времени
        if (isMeeting) {
            rv.setViewVisibility(R.id.item_meeting, View.VISIBLE);
            rv.setInt(R.id.item_meeting, "setColorFilter",
                    filled || blue ? (lightText ? 0xFFFFFFFF : 0xFF1F2937) : MEETING_COLOR);
            rv.setViewVisibility(R.id.item_dot, View.GONE);
        } else {
            rv.setViewVisibility(R.id.item_meeting, View.GONE);
            if (it.priorityColor != null) {
                rv.setViewVisibility(R.id.item_dot, View.VISIBLE);
                rv.setInt(R.id.item_dot, "setColorFilter", parseColor(it.priorityColor));
                rv.setInt(R.id.item_dot, "setImageAlpha", 255);
            } else {
                rv.setViewVisibility(R.id.item_dot, View.GONE);
            }
        }
        setBoardIcon(rv, boardIcon, 255);

        // Под временем: «просрочено» у просроченных задач, «нет ответа» у приглашений
        if (row.overdue) {
            rv.setViewVisibility(R.id.item_overdue_tag, View.VISIBLE);
            rv.setTextViewText(R.id.item_overdue_tag, "просрочено");
            rv.setTextColor(R.id.item_overdue_tag, RED);
            rv.setInt(R.id.item_overdue_tag, "setBackgroundResource", R.drawable.overdue_tag_bg);
        } else if (isMeeting && it.unconfirmed) {
            rv.setViewVisibility(R.id.item_overdue_tag, View.VISIBLE);
            rv.setTextViewText(R.id.item_overdue_tag, "нет ответа");
            rv.setTextColor(R.id.item_overdue_tag, MEETING_COLOR);
            rv.setInt(R.id.item_overdue_tag, "setBackgroundResource", 0);
        } else {
            rv.setViewVisibility(R.id.item_overdue_tag, View.GONE);
        }

        // Название (одна строка); просроченные — красным, на синей плашке — белым
        rv.setTextViewText(R.id.item_title, it.title);
        if (filled || blue) {
            rv.setTextColor(R.id.item_title, lightText ? 0xFFFFFFFF : 0xFF1F2937);
            rv.setTextColor(R.id.item_time, lightText ? 0xD9FFFFFF : 0xB31F2937);
        } else if (row.overdue) {
            rv.setTextColor(R.id.item_title, RED);
            rv.setTextColor(R.id.item_time, 0xFF9CA3AF);
        } else {
            rv.setTextColor(R.id.item_title, 0xFF111827);
            rv.setTextColor(R.id.item_time, 0xFF6B7280);
        }

        if (it.start != null && !it.start.isEmpty()) {
            rv.setViewVisibility(R.id.item_time, View.VISIBLE);
            rv.setTextViewText(R.id.item_time, it.start + "–" + addMinutes(it.start, it.durationMin));
        } else {
            rv.setViewVisibility(R.id.item_time, View.GONE);
        }

        // Красная линия текущего времени внутри идущей сейчас задачи
        if (isCurrent(it)) {
            float p = (float) (now - it.startMs) / (float) (it.endMs - it.startMs);
            if (p < 0f) p = 0f;
            if (p > 1f) p = 1f;
            int cardPx = dp(CARD_H_DP);
            int top = (int) (p * (cardPx - dp(3)));
            rv.setViewVisibility(R.id.item_now_holder, View.VISIBLE);
            rv.setViewPadding(R.id.item_now_holder, 0, top, 0, 0);
        } else {
            rv.setViewVisibility(R.id.item_now_holder, View.GONE);
        }

        rv.setOnClickFillInIntent(R.id.item_root, openIntent(it));
        return rv;
    }

    /** Нажатие: задача из «Задач» — открыть её; внешняя встреча — приложение (календарь) */
    private static Intent openIntent(Item it) {
        Intent fill = new Intent();
        fill.setData(Uri.parse(it.external ? APP_URL : APP_URL + "#card=" + Uri.encode(it.id)));
        return fill;
    }

    private static void setBoardIcon(RemoteViews rv, Bitmap icon, int alpha) {
        if (icon == null) {
            rv.setViewVisibility(R.id.item_board, View.GONE);
            return;
        }
        rv.setViewVisibility(R.id.item_board, View.VISIBLE);
        rv.setImageViewBitmap(R.id.item_board, icon);
        rv.setInt(R.id.item_board, "setImageAlpha", alpha);
    }

    /** Светлый цвет (банан, лимон…) — на нём тёмный текст; так же решает сайт */
    private static boolean isLight(int c) {
        double lum = (0.299 * Color.red(c) + 0.587 * Color.green(c) + 0.114 * Color.blue(c)) / 255.0;
        return lum > 0.62;
    }

    /** Цвет c, подмешанный к белому с долей k (0 — белый, 1 — сам цвет) */
    private static int mix(int c, float k) {
        int r = Math.round(255 + (Color.red(c) - 255) * k);
        int g = Math.round(255 + (Color.green(c) - 255) * k);
        int b = Math.round(255 + (Color.blue(c) - 255) * k);
        return Color.rgb(r, g, b);
    }

    /** Иконка доски для строки: картинка доски со скруглением или буква на цвете доски */
    private Bitmap boardIcon(String boardId, Board b) {
        if (b == null) return null;
        synchronized (sBoardIcons) {
            Bitmap cached = sBoardIcons.get(boardId);
            if (cached != null) return cached;
        }
        int size = dp(24);
        Bitmap out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(out);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        RectF r = new RectF(0, 0, size, size);
        float rad = dp(6);
        Bitmap src = decodeDataUrl(b.icon);
        if (src != null) {
            // Скруглённый квадрат: маска, затем картинка поверх (SRC_IN)
            c.drawRoundRect(r, rad, rad, p);
            p.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.SRC_IN));
            p.setFilterBitmap(true);
            c.drawBitmap(src, new Rect(0, 0, src.getWidth(), src.getHeight()), r, p);
        } else {
            p.setColor(b.color);
            c.drawRoundRect(r, rad, rad, p);
            p.setColor(0xFFFFFFFF);
            p.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
            p.setTextSize(size * 0.55f);
            p.setTextAlign(Paint.Align.CENTER);
            Paint.FontMetrics fm = p.getFontMetrics();
            c.drawText(b.letter, size / 2f, size / 2f - (fm.ascent + fm.descent) / 2f, p);
        }
        synchronized (sBoardIcons) {
            sBoardIcons.put(boardId, out);
        }
        return out;
    }

    private static Bitmap decodeDataUrl(String url) {
        if (url == null) return null;
        int comma = url.indexOf(',');
        if (!url.startsWith("data:") || comma < 0) return null;
        try {
            byte[] bytes = Base64.decode(url.substring(comma + 1), Base64.DEFAULT);
            return BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        } catch (Exception e) {
            return null;
        }
    }

    private int dp(int v) {
        return Math.round(v * ctx.getResources().getDisplayMetrics().density);
    }

    // ---------- Загрузка (с кэшем) ----------

    private List<Item> load() {
        if (sCache == null || now - sCacheAt >= 100000) {
            List<Item> f = fetch();
            if (!f.isEmpty()) {
                sCache = f;
                sCacheAt = now;
            } else if (sCache == null) {
                sCache = f; // первый раз сеть недоступна — пусто, повторим на следующем тике
            }
            List<Item> ext = fetchExternal();
            if (ext != null) sExt = ext;
        }
        List<Item> all = new ArrayList<>();
        if (sCache != null) all.addAll(sCache);
        all.addAll(sExt);
        return all;
    }

    /**
     * Встречи из подключённых Google/Яндекс Календарей (вход по почте): тот же адрес,
     * что у приложения (/cal/events), и тот же ключ сессии. Встречи, отправленные из
     * «Задач», пропускаем — они уже есть в таймлайне. Отклонённые не показываем.
     * null — загрузить не удалось (оставляем прошлый список).
     */
    private List<Item> fetchExternal() {
        SyncSource src = SyncSource.load(ctx);
        if (src == null || !src.apiBase.replaceAll("/+$", "").endsWith("/gh")) return new ArrayList<>();
        String base = src.apiBase.replaceAll("/+$", "");
        base = base.substring(0, base.length() - 3);
        HttpURLConnection conn = null;
        try {
            long from = now - 86400000L;
            long to = now + 8 * 86400000L;
            URL url = new URL(base + "/cal/events?from=" + Uri.encode(iso(from)) + "&to=" + Uri.encode(iso(to)));
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(20000);
            conn.setRequestProperty("Authorization", "Bearer " + src.token);
            if (conn.getResponseCode() != 200) return null;
            StringBuilder sb = new StringBuilder();
            BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"));
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
            br.close();
            JSONArray arr = new JSONObject(sb.toString()).optJSONArray("events");
            List<Item> out = new ArrayList<>();
            if (arr == null) return out;
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                if (!o.optString("cardId", "").isEmpty()) continue;
                String status = o.optString("myStatus", "");
                if ("declined".equals(status)) continue;
                Item it = new Item();
                it.id = o.optString("id");
                it.title = o.optString("title", "").trim();
                if (it.title.isEmpty()) it.title = "Встреча";
                it.kind = "meeting";
                it.external = true;
                it.unconfirmed = "needsAction".equals(status) || "tentative".equals(status);
                it.link = o.optString("link", "");
                String start = o.optString("start", "");
                if (o.optBoolean("allDay", false)) {
                    it.date = start.length() >= 10 ? start.substring(0, 10) : start;
                    it.start = null;
                    it.startMs = 0;
                    it.endMs = endOfDay(it.date);
                } else {
                    long s0 = parseIso(start);
                    long e0 = parseIso(o.optString("end", ""));
                    if (s0 <= 0) continue;
                    if (e0 <= s0) e0 = s0 + 3600000L;
                    Calendar c = Calendar.getInstance();
                    c.setTimeInMillis(s0);
                    it.date = dayKey(s0);
                    it.start = String.format(Locale.US, "%02d:%02d", c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE));
                    it.durationMin = (int) Math.max(5, (e0 - s0) / 60000L);
                    it.startMs = s0;
                    it.endMs = e0;
                }
                it.color = MEETING_COLOR;
                out.add(it);
            }
            return out;
        } catch (Exception e) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String iso(long ms) {
        java.text.SimpleDateFormat f = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new java.util.Date(ms));
    }

    /** ISO-время от воркера: «2026-12-10T09:00:00.000Z» */
    private static long parseIso(String s) {
        if (s == null || s.length() < 19) return 0;
        try {
            java.text.SimpleDateFormat f = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US);
            f.setTimeZone(TimeZone.getTimeZone("UTC"));
            return f.parse(s.substring(0, 19)).getTime();
        } catch (Exception e) {
            return 0;
        }
    }

    private List<Item> fetch() {
        List<Item> out = new ArrayList<>();
        HttpURLConnection conn = null;
        try {
            // Без входа в приложение задач не показываем: публичного таймлайна больше нет
            SyncSource src = SyncSource.load(ctx);
            if (src == null || src.timelineUrl.isEmpty()) return out;
            URL url = new URL(src.timelineUrl);
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(15000);
            conn.setRequestProperty("Cache-Control", "no-cache");
            conn.setRequestProperty("Authorization", "Bearer " + src.token);
            conn.setUseCaches(false);
            if (conn.getResponseCode() != 200) return out;

            StringBuilder sb = new StringBuilder();
            BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"));
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
            br.close();

            JSONObject root = new JSONObject(sb.toString());
            JSONArray arr = root.optJSONArray("items");
            if (arr == null) return out;
            // Доски: цвет и иконка. Новый список — иконки перерисуем заново.
            HashMap<String, Board> boards = new HashMap<>();
            JSONObject bj = root.optJSONObject("boards");
            if (bj != null) {
                java.util.Iterator<String> keys = bj.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    JSONObject b = bj.optJSONObject(k);
                    if (b == null) continue;
                    Board bd = new Board();
                    bd.color = parseColor(b.optString("color", "#579DFF"));
                    bd.letter = b.optString("letter", "");
                    bd.icon = b.isNull("icon") ? null : b.optString("icon", null);
                    boards.put(k, bd);
                }
            }
            sBoards = boards;
            synchronized (sBoardIcons) {
                sBoardIcons.clear();
            }
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                Item it = new Item();
                it.id = o.optString("id");
                it.title = o.optString("title", "Без названия");
                it.date = o.optString("date");
                it.start = o.isNull("start") ? null : o.optString("start", null);
                it.durationMin = o.optInt("durationMin", 60);
                it.kind = o.isNull("kind") ? null : o.optString("kind", null);
                it.done = o.optBoolean("done", false);
                it.priorityColor = o.isNull("priorityColor") ? null : o.optString("priorityColor", null);
                it.boardId = o.isNull("boardId") ? null : o.optString("boardId", null);
                String fillHex = o.isNull("color") ? null : o.optString("color", null);
                if (fillHex != null && !fillHex.isEmpty()) it.fill = parseColor(fillHex);
                else if (!"meeting".equals(it.kind) && !"block".equals(it.kind)) it.fill = TASK_COLOR;
                JSONArray mem = o.optJSONArray("members");
                if (mem != null) {
                    for (int m = 0; m < mem.length(); m++) {
                        JSONObject who = mem.optJSONObject(m);
                        if (who == null) continue;
                        String mid = who.isNull("id") ? null : who.optString("id", null);
                        String mname = who.isNull("name") ? null : who.optString("name", null);
                        if (mid != null && !mid.isEmpty()) it.memberIds.add(mid);
                        if (mname != null && !mname.isEmpty()) it.memberNames.add(mname);
                    }
                }
                if ("meeting".equals(it.kind)) {
                    it.color = MEETING_COLOR;
                } else if (mem != null && mem.length() > 0) {
                    it.color = parseColor(mem.getJSONObject(0).optString("color", "#357A17"));
                } else {
                    it.color = ACCENT;
                }
                boolean timed = it.start != null && !it.start.isEmpty();
                it.startMs = timed ? computeMs(it.date, it.start, 0) : 0;
                it.endMs = timed ? computeMs(it.date, it.start, it.durationMin) : endOfDay(it.date);
                out.add(it);
            }
        } catch (Exception e) {
            // сеть недоступна — вернём пусто (используем кэш, если был)
        } finally {
            if (conn != null) conn.disconnect();
        }
        return out;
    }

    // ---------- Дата/время (локальная зона телефона) ----------

    private static int cmp(String a, String b) {
        return safe(a).compareTo(safe(b));
    }
    private static String safe(String s) { return s == null ? "" : s; }

    private static long computeMs(String dateKey, String start, int addMin) {
        try {
            String[] d = dateKey.split("-");
            int hh = 0, mm = 0;
            if (start != null && !start.isEmpty()) {
                String[] t = start.split(":");
                hh = Integer.parseInt(t[0]);
                mm = Integer.parseInt(t[1]);
            }
            Calendar c = Calendar.getInstance();
            c.set(Integer.parseInt(d[0]), Integer.parseInt(d[1]) - 1, Integer.parseInt(d[2]), hh, mm, 0);
            c.set(Calendar.MILLISECOND, 0);
            return c.getTimeInMillis() + addMin * 60000L;
        } catch (Exception e) {
            return 0;
        }
    }

    private static long endOfDay(String dateKey) {
        try {
            String[] d = dateKey.split("-");
            Calendar c = Calendar.getInstance();
            c.set(Integer.parseInt(d[0]), Integer.parseInt(d[1]) - 1, Integer.parseInt(d[2]), 23, 59, 59);
            return c.getTimeInMillis();
        } catch (Exception e) {
            return 0;
        }
    }

    private static String dayKey(long ms) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(ms);
        return String.format(Locale.US, "%04d-%02d-%02d",
                c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH));
    }

    private static final String[] WD = {"вс", "пн", "вт", "ср", "чт", "пт", "сб"};
    private static final String[] MON = {"янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"};

    private String dayLabel(String dateKey, String todayKey) {
        try {
            String[] d = dateKey.split("-");
            Calendar c = Calendar.getInstance();
            c.set(Integer.parseInt(d[0]), Integer.parseInt(d[1]) - 1, Integer.parseInt(d[2]), 0, 0, 0);
            String tomorrow = dayKey(System.currentTimeMillis() + 86400000L);
            String name;
            if (dateKey.equals(todayKey)) name = "Сегодня";
            else if (dateKey.equals(tomorrow)) name = "Завтра";
            else name = WD[c.get(Calendar.DAY_OF_WEEK) - 1];
            String date = Integer.parseInt(d[2]) + " " + MON[Integer.parseInt(d[1]) - 1];
            return name + " · " + date;
        } catch (Exception e) {
            return dateKey;
        }
    }

    private static String addMinutes(String start, int add) {
        try {
            String[] t = start.split(":");
            int m = Integer.parseInt(t[0]) * 60 + Integer.parseInt(t[1]) + add;
            m = ((m % 1440) + 1440) % 1440;
            return String.format(Locale.US, "%02d:%02d", m / 60, m % 60);
        } catch (Exception e) {
            return "";
        }
    }

    private static int parseColor(String hex) {
        try {
            return Color.parseColor(hex);
        } catch (Exception e) {
            return ACCENT;
        }
    }
}
