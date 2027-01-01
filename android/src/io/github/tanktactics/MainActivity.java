package io.github.tanktactics;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONException;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * A join screen in front of the live web game. The game itself is the website, so the app always matches
 * the web version. Names, the key and past games are saved by the page, in the app's own web storage.
 */
public class MainActivity extends Activity {
    private static final String HOST = "helloiamarandomperson.github.io";
    static final String GAME = "https://" + HOST + "/TANK-GAME/";
    private static final int RECENT = 5;

    private static final Pattern IN_LINK = Pattern.compile("[?&]room=([A-Za-z0-9]+)");
    private static final Pattern LINK = Pattern.compile("https://" + Pattern.quote(HOST) + "/TANK-GAME[^\\s<>]*");
    private static final Pattern IN_MESSAGE = Pattern.compile("\\broom ([A-Z0-9]{5})\\b");
    private static final Pattern CODE = Pattern.compile("[A-Za-z0-9]{3,12}");

    // What the open page knows about this player: [room, seat id, Ably client id, Ably key], once in a room.
    private static final String WHO = "(function(){var s=document.getElementById('stepRoom');"
        + "if(!document.body.classList.contains('playing')&&(!s||s.hidden))return null;"
        + "return [new URLSearchParams(location.search).get('room'),sessionStorage.getItem('tank_id'),"
        + "localStorage.getItem('tank_client'),window.ABLY_KEY||localStorage.getItem('tank_ably_key')]})()";

    static volatile String viewing;     // the room on screen, which needs no alert

    private WebView web;          // null while the join screen is showing
    private SharedPreferences saved;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        saved = getSharedPreferences("app", MODE_PRIVATE);
        showHome();
        if (Turns.on(this)) Turns.set(this, true);    // in case the phone dropped the schedule
        open(getIntent());
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) watch();
    }

    @Override
    protected void onPause() {
        super.onPause();
        leave();
    }

    /** While a game is on screen, keeps note of who this phone is playing as there. */
    private void watch() {
        if (web == null) return;
        web.removeCallbacks(again);
        web.evaluateJavascript(WHO, this::note);
        web.postDelayed(again, 3000);
    }

    private final Runnable again = this::watch;

    private void note(String json) {
        try {
            JSONArray who = new JSONArray(json);
            if (web == null || who.isNull(0) || who.isNull(1) || who.isNull(2) || who.isNull(3)) return;
            String room = who.getString(0).toUpperCase(Locale.ROOT);
            saved.edit().putString("pid_" + room, who.getString(1))
                .putString("client", who.getString(2)).putString("key", who.getString(3)).apply();
            if (!room.equals(viewing)) Turns.clear(this, room);
            viewing = room;
        } catch (JSONException e) {
            // Not in a room yet.
        }
    }

    /** The game is going off screen: a turn that is already showing there needs no alert later. */
    private void leave() {
        if (web != null) web.removeCallbacks(again);
        String room = viewing;
        viewing = null;
        if (room == null || !Turns.on(this)) return;
        Context app = getApplicationContext();
        new Thread(() -> Turns.check(app, room, false)).start();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        open(intent);
    }

    /** Joins the room in a tapped link or shared message, if there is one. */
    private void open(Intent intent) {
        if (Intent.ACTION_VIEW.equals(intent.getAction()) && intent.getData() != null) join(intent.getData().toString());
        else if (Intent.ACTION_SEND.equals(intent.getAction())) join(intent.getStringExtra(Intent.EXTRA_TEXT));
    }

    /** Takes a room code, a game link or a turn message. */
    private void join(String text) {
        text = text == null ? "" : text.trim();
        // A game link (invite, key or replay) is opened just as the browser would open it.
        Matcher link = LINK.matcher(text);
        if (link.find()) { showGame(link.group()); return; }
        Matcher message = IN_MESSAGE.matcher(text);
        String room = message.find() ? message.group(1) : text;
        if (!CODE.matcher(room).matches()) { toast("Enter a room code or paste a Tank Tactics link."); return; }
        showGame(GAME + "?room=" + room.toUpperCase(Locale.ROOT));
    }

    private void showHome() {
        closeGame();
        LinearLayout list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(24);
        list.setPadding(pad, pad, pad, pad);

        TextView title = new TextView(this);
        title.setText("Tank Tactics (beta)");
        title.setTextSize(28);
        title.setGravity(Gravity.CENTER);
        title.setPadding(0, pad, 0, pad);
        list.addView(title);

        final EditText code = new EditText(this);
        code.setHint("Room code or invite link");
        code.setSingleLine();
        code.setImeOptions(EditorInfo.IME_ACTION_GO);
        code.setOnEditorActionListener((v, action, event) -> { join(code.getText().toString()); return true; });
        list.addView(code);

        button(list, "Join", v -> join(code.getText().toString()));
        button(list, "New game", v -> showGame(GAME));

        List<String> rooms = recent();
        if (!rooms.isEmpty()) {
            TextView heading = new TextView(this);
            heading.setText("Recent rooms");
            heading.setPadding(0, pad, 0, 0);
            list.addView(heading);
            for (String room : rooms) button(list, room, v -> join(room));
        }
        button(list, "Past games and replays", v -> showGame(GAME + "?replay"));
        button(list, Turns.on(this) ? "Turn alerts: on" : "Turn alerts: off", v -> toggleAlerts());
        TextView about = new TextView(this);
        about.setText("Alerts cover your recent rooms and can be 15 minutes late, or more if the phone is saving battery.");
        list.addView(about);

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.addView(list);
        setContentView(scroll);
    }

    private void toggleAlerts() {
        if (Turns.on(this)) { Turns.set(this, false); showHome(); return; }
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 1);
            return;
        }
        if (!getSystemService(NotificationManager.class).areNotificationsEnabled()) {
            toast("Notifications are blocked. Allow them in the phone's settings for Tank Tactics.");
            return;
        }
        Turns.set(this, true);
        showHome();
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        if (results.length == 0) return;
        if (results[0] != PackageManager.PERMISSION_GRANTED) {
            toast("Notifications are blocked. Allow them in the phone's settings for Tank Tactics.");
            return;
        }
        Turns.set(this, true);
        if (web == null) showHome();
    }

    private void button(LinearLayout parent, String label, View.OnClickListener click) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setOnClickListener(click);
        parent.addView(b);
    }

    private void showGame(String url) {
        closeGame();
        web = new WebView(this);
        web.setBackgroundColor(Color.WHITE);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);       // where the game saves name, key, webhook and past games
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new GameClient(this));
        setContentView(web);
        web.loadUrl(url);
        watch();
    }

    // Named and static on purpose: build-tools 34 crashes on an inline class compiled by JDK 21.
    private static final class GameClient extends WebViewClient {
        private final MainActivity app;

        GameClient(MainActivity app) { this.app = app; }

            // Only the game stays in the app; any other link opens in the browser.
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri to = request.getUrl();
                if ("https".equals(to.getScheme()) && HOST.equals(to.getHost())) return false;
                try { app.startActivity(new Intent(Intent.ACTION_VIEW, to)); }
                catch (ActivityNotFoundException e) { app.toast("Nothing on this phone can open that link."); }
                return true;
            }

            // Also runs when the page writes a new room's code into its address.
            @Override
            public void doUpdateVisitedHistory(WebView view, String at, boolean reload) {
                Matcher m = IN_LINK.matcher(at);
                if (m.find()) app.remember(m.group(1));
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (view == app.web && request.isForMainFrame()) {
                    app.toast("Could not load the game. Check your connection.");
                    view.post(() -> { if (view == app.web) app.showHome(); });
                }
            }
    }

    private void closeGame() {
        if (web == null) return;
        leave();
        WebView old = web;
        web = null;
        old.destroy();
    }

    private List<String> recent() {
        String all = saved.getString("rooms", "");
        return all.isEmpty() ? new ArrayList<>() : new ArrayList<>(Arrays.asList(all.split(",")));
    }

    private void remember(String room) {
        List<String> rooms = recent();
        rooms.remove(room);
        rooms.add(0, room);
        saved.edit().putString("rooms", String.join(",", rooms.subList(0, Math.min(rooms.size(), RECENT)))).apply();
    }

    @Override
    public void onBackPressed() {
        if (web == null) super.onBackPressed();
        else if (web.canGoBack()) web.goBack();
        else showHome();
    }

    private void toast(String text) { Toast.makeText(this, text, Toast.LENGTH_LONG).show(); }

    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }
}
