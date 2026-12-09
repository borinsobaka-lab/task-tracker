package com.borinsobaka.tasktracker;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Будильник напоминания (ставит NotifyJobService): показать «встреча через 10 минут». */
public class ReminderReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        Notifier.show(ctx, Notifier.CH_REMINDERS,
                intent.getStringExtra("key"),
                intent.getStringExtra("title"),
                intent.getStringExtra("body"),
                intent.getStringExtra("cardId"));
    }
}
