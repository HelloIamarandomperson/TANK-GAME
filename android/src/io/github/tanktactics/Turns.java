package io.github.tanktactics;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;

/**
 * Turn alerts while the app is closed. Every 15 minutes or so, each recent room's saved game is read from Ably
 * (the copy a joining player gets), and a notification is shown if it has become this phone's player's turn.
 */
final class Turns {
    private static final int JOB = 1;
    private static final long EVERY = 15 * 60 * 1000;     // the shortest Android allows
    private static final String CHANNEL = "turns";

    private Turns() { }

    static SharedPreferences saved(Context context) { return context.getSharedPreferences("app", Context.MODE_PRIVATE); }

    static boolean on(Context context) { return saved(context).getBoolean("alerts", false); }

    static void set(Context context, boolean on) {
        saved(context).edit().putBoolean("alerts", on).apply();
        JobScheduler jobs = context.getSystemService(JobScheduler.class);
        if (!on) { jobs.cancel(JOB); return; }
        jobs.schedule(new JobInfo.Builder(JOB, new ComponentName(context, TurnJob.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPeriodic(EVERY)
            .setPersisted(true)                            // carries on after the phone restarts
            .build());
    }

    static void clear(Context context, String room) {
        context.getSystemService(NotificationManager.class).cancel(room.hashCode());
    }

    /** Checks every recent room this phone has a seat in. Uses the network, so not for the main thread. */
    static void checkAll(Context context) {
        for (String room : saved(context).getString("rooms", "").split(",")) {
            if (!room.equals(MainActivity.viewing)) check(context, room, true);
        }
    }

    /** With alert false the turn is only marked as seen, for a game the player has just been looking at. */
    static void check(Context context, String room, boolean alert) {
        SharedPreferences saved = saved(context);
        String me = saved.getString("pid_" + room, null), key = saved.getString("key", null),
               client = saved.getString("client", null);
        if (me == null || key == null || client == null) return;
        try {
            JSONObject game = fetch(room, key, client);
            if (game == null || "over".equals(game.optString("phase"))) return;

            JSONArray players = game.getJSONArray("players");
            boolean placing = "placing".equals(game.optString("phase"));
            String turn, owner, name = "";
            if (placing) {
                int at = game.getInt("placing");
                owner = game.getJSONArray("placeOrder").getString(at);
                turn = "p" + at;
            } else {
                int at = game.getInt("turn");
                JSONObject p = players.getJSONObject(at);
                owner = p.optString("owner", p.getString("id"));
                name = p.getString("name");
                turn = game.optInt("round") + "/" + at;
            }
            turn = game.optLong("startedAt") + ":" + turn;

            if (!me.equals(owner)) { clear(context, room); return; }
            if (turn.equals(saved.getString("seen_" + room, null))) return;
            saved.edit().putString("seen_" + room, turn).apply();
            if (alert) show(context, room, placing ? "Place your tanks in room " + room + "."
                                                   : name + " is up in room " + room + ".");
        } catch (IOException | JSONException e) {
            // Offline, or a game this version cannot read: try again next time.
        }
    }

    /**
     * The room's newest saved game, or null if it has none (not started yet). It is asked for under the same
     * client id as the game's page, so the checks do not add to Ably's count of monthly users.
     */
    private static JSONObject fetch(String room, String key, String client) throws IOException, JSONException {
        String url = "https://main.realtime.ably.net/sse?v=1.2&channels="
            + URLEncoder.encode("[?rewind=1]tank:" + room, "UTF-8") + "&clientId=" + URLEncoder.encode(client, "UTF-8");
        HttpURLConnection http = (HttpURLConnection) new URL(url).openConnection();
        http.setRequestProperty("Authorization",
            "Basic " + Base64.encodeToString(key.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP));
        http.setConnectTimeout(10000);
        http.setReadTimeout(5000);                         // the stream stays open, so silence means nothing saved
        try (BufferedReader lines = new BufferedReader(
                new InputStreamReader(http.getInputStream(), StandardCharsets.UTF_8))) {
            String line, event = "";
            while ((line = lines.readLine()) != null) {
                if (line.startsWith("event:")) event = line.substring(6).trim();
                if (!line.startsWith("data:")) continue;
                if (event.equals("error")) return null;
                JSONObject message = new JSONObject(line.substring(5).trim());
                if (!"state".equals(message.optString("name"))) return null;   // still in the lobby
                Object data = message.get("data");
                return data instanceof JSONObject ? (JSONObject) data : new JSONObject(data.toString());
            }
            return null;
        } catch (java.net.SocketTimeoutException e) {
            return null;
        } finally {
            http.disconnect();
        }
    }

    private static void show(Context context, String room, String text) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(
            new NotificationChannel(CHANNEL, "Your turn", NotificationManager.IMPORTANCE_DEFAULT));
        Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse(MainActivity.GAME + "?room=" + room),
            context, MainActivity.class);
        manager.notify(room.hashCode(), new Notification.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_popup_reminder)
            .setContentTitle("Your turn - Tank Tactics")
            .setContentText(text)
            .setContentIntent(PendingIntent.getActivity(context, room.hashCode(), open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE))
            .setAutoCancel(true)
            .build());
    }
}
