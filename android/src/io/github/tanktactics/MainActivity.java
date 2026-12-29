package io.github.tanktactics;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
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
    private static final String GAME = "https://" + HOST + "/TANK-GAME/";
    private static final int RECENT = 5;

    private static final Pattern IN_LINK = Pattern.compile("[?&]room=([A-Za-z0-9]+)");
    private static final Pattern LINK = Pattern.compile("https://" + Pattern.quote(HOST) + "/TANK-GAME[^\\s<>]*");
    private static final Pattern IN_MESSAGE = Pattern.compile("\\broom ([A-Z0-9]{5})\\b");
    private static final Pattern CODE = Pattern.compile("[A-Za-z0-9]{3,12}");

    private WebView web;          // null while the join screen is showing
    private SharedPreferences saved;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        saved = getSharedPreferences("app", MODE_PRIVATE);
        showHome();
        open(getIntent());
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

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.addView(list);
        setContentView(scroll);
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
