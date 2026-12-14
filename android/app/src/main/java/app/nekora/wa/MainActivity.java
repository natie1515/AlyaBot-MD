package app.nekora.wa;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.browser.customtabs.CustomTabsIntent;

import java.security.MessageDigest;
import java.security.SecureRandom;

/**
 * Nekora app: a native shell around the hosted Nekora web panel.
 * - Opens the official Nekora panel automatically on launch.
 * - The panel runs full screen inside a WebView.
 * - Google sign-in (blocked by Google inside WebViews) runs in a Chrome Custom Tab and
 *   returns through the nekora://auth deep link with a one-time code bound to a PKCE-style verifier.
 */
public class MainActivity extends Activity {
    private static final int FILE_CHOOSER = 4711;
    private static final int BG = Color.rgb(7, 6, 11);
    private static final int VIOLET = Color.rgb(139, 92, 246);
    private static final int TEXT = Color.rgb(245, 242, 251);
    private static final int MUTED = Color.rgb(155, 151, 170);

    private SharedPreferences prefs;
    private FrameLayout root;
    private WebView web;
    private ProgressBar bar;
    private View splash;
    private View errorView;
    private ValueCallback<Uri[]> fileCallback;
    private String server = "";

    // ---------- lifecycle ----------

    @Override
    public void onCreate(Bundle b) {
        super.onCreate(b);
        prefs = getSharedPreferences("nekora", MODE_PRIVATE);
        server = "https://senkosan.skyultraplus.online";
        prefs.edit().putString("server", server).apply();

        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            int l, t, r, bt;
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
                l = i.left; t = i.top; r = i.right; bt = i.bottom;
            } else {
                l = insets.getSystemWindowInsetLeft(); t = insets.getSystemWindowInsetTop();
                r = insets.getSystemWindowInsetRight(); bt = insets.getSystemWindowInsetBottom();
            }
            v.setPadding(l, t, r, bt);
            return insets;
        });
        setContentView(root);

        showWeb(server);
        handleIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.getParent() == root && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onPause() {
        // Persistir cookies de autenticación y estado web antes de dejar la app.
        if (web != null) web.onPause();
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
        // Fuerza a WebView a sincronizar las cookies persistentes al volver.
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onDestroy() {
        if (web != null) { web.stopLoading(); web.destroy(); web = null; }
        CookieManager.getInstance().flush();
        super.onDestroy();
    }

    // ---------- Google sign-in (Custom Tab + deep link) ----------

    private void startGoogleLogin() {
        if (server.isEmpty()) return;
        try {
            byte[] raw = new byte[32];
            new SecureRandom().nextBytes(raw);
            int flags = Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP;
            String verifier = Base64.encodeToString(raw, flags);
            String challenge = Base64.encodeToString(MessageDigest.getInstance("SHA-256").digest(verifier.getBytes("UTF-8")), flags);
            prefs.edit().putString("verifier", verifier).apply();
            CustomTabsIntent tab = new CustomTabsIntent.Builder().setShowTitle(true).setToolbarColor(BG).build();
            tab.launchUrl(this, Uri.parse(server + "/auth/google?app=1&c=" + challenge));
        } catch (Exception e) {
            Toast.makeText(this, "No se pudo abrir el inicio de sesión con Google.", Toast.LENGTH_LONG).show();
        }
    }

    private void handleIntent(Intent intent) {
        Uri data = intent == null ? null : intent.getData();
        if (data == null || !"nekora".equals(data.getScheme()) || !"auth".equals(data.getHost())) return;
        String code = data.getQueryParameter("code");
        String verifier = prefs.getString("verifier", "");
        prefs.edit().remove("verifier").apply();
        setIntent(new Intent(Intent.ACTION_MAIN));
        if (code == null || verifier.isEmpty() || server.isEmpty()) return;
        if (web == null || web.getParent() != root) showWeb(server);
        web.loadUrl(server + "/auth/app-exchange?code=" + Uri.encode(code) + "&v=" + Uri.encode(verifier));
    }

    // ---------- JS bridge (only harmless helpers) ----------

    private class Bridge {
        @JavascriptInterface public void changeServer() { runOnUiThread(MainActivity.this::showSetup); }
        @JavascriptInterface public void googleLogin() { runOnUiThread(MainActivity.this::startGoogleLogin); }
    }

    // ---------- UI helpers ----------

    private GradientDrawable shape(int color, int stroke, float radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(radiusDp));
        if (stroke != 0) d.setStroke(dp(1), stroke);
        return d;
    }

    private int dp(float v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private TextView text(String value, int sp, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(value);
        t.setTextSize(sp);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return t;
    }

    private LinearLayout.LayoutParams lp(int w, int h, int topDp) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(w, h);
        p.topMargin = dp(topDp);
        return p;
    }

    private Button pill(String label, boolean primary) {
        Button btn = new Button(this);
        btn.setText(label);
        btn.setAllCaps(false);
        btn.setTextSize(16);
        btn.setTextColor(TEXT);
        btn.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        btn.setStateListAnimator(null);
        if (primary) {
            GradientDrawable g = new GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, new int[]{Color.rgb(155, 108, 255), Color.rgb(109, 61, 240)});
            g.setCornerRadius(dp(30));
            btn.setBackground(g);
        } else {
            btn.setBackground(shape(Color.argb(14, 255, 255, 255), Color.argb(40, 255, 255, 255), 30));
        }
        return btn;
    }

    private void clearRoot() {
        root.removeAllViews();
        splash = null;
        errorView = null;
        bar = null;
    }

    // ---------- setup screen ----------

    private void showSetup() {
        if (web != null) { web.stopLoading(); web.destroy(); web = null; }
        clearRoot();

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackground(new GradientDrawable(GradientDrawable.Orientation.TL_BR,
                new int[]{Color.rgb(46, 22, 78), Color.rgb(12, 10, 20), BG}));

        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setGravity(Gravity.CENTER_HORIZONTAL);
        col.setPadding(dp(24), dp(48), dp(24), dp(32));
        scroll.addView(col, new ViewGroup.LayoutParams(-1, -2));

        ImageView logo = new ImageView(this);
        logo.setImageResource(R.mipmap.ic_launcher_round);
        col.addView(logo, new LinearLayout.LayoutParams(dp(96), dp(96)));

        TextView title = text("Nekora", 38, TEXT, true);
        title.setGravity(Gravity.CENTER);
        col.addView(title, lp(-1, -2, 16));

        TextView sub = text("TU UNIVERSO WHATSAPP, A TU MANERA", 10, Color.rgb(196, 165, 255), true);
        sub.setLetterSpacing(0.2f);
        sub.setGravity(Gravity.CENTER);
        col.addView(sub, lp(-1, -2, 6));

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(22), dp(24), dp(22), dp(24));
        card.setBackground(shape(Color.argb(190, 22, 19, 32), Color.argb(34, 255, 255, 255), 28));
        col.addView(card, lp(-1, -2, 36));

        card.addView(text("Conecta tu espacio", 22, TEXT, true));
        TextView desc = text("Introduce el dominio HTTPS de tu servidor Nekora. Desde aquí gestionarás tus bots, tokens y tu cuenta Premium.", 14, MUTED, false);
        desc.setLineSpacing(dp(3), 1f);
        card.addView(desc, lp(-1, -2, 10));

        EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setTextColor(TEXT);
        input.setHintTextColor(Color.rgb(111, 107, 126));
        input.setHint("https://tu-dominio.com");
        input.setText(server);
        input.setPadding(dp(16), dp(15), dp(16), dp(15));
        input.setInputType(android.text.InputType.TYPE_TEXT_VARIATION_URI);
        input.setBackground(shape(Color.rgb(8, 8, 12), Color.argb(50, 255, 255, 255), 18));
        card.addView(input, lp(-1, -2, 22));

        Button go = pill("Entrar a Nekora  →", true);
        card.addView(go, lp(-1, dp(56), 16));

        TextView foot = text("Nekora © 2026", 12, MUTED, false);
        foot.setGravity(Gravity.CENTER);
        col.addView(foot, lp(-1, -2, 30));

        go.setOnClickListener(v -> {
            String url = input.getText().toString().trim().replaceAll("/+$", "");
            if (!url.matches("^https://[^\\s/]+(:[0-9]{1,5})?$")) {
                Toast.makeText(this, "Introduce solo el dominio HTTPS, por ejemplo https://mi-panel.com", Toast.LENGTH_LONG).show();
                return;
            }
            prefs.edit().putString("server", url).apply();
            server = url;
            showWeb(url);
        });
        root.addView(scroll, new FrameLayout.LayoutParams(-1, -1));
    }

    // ---------- web screen ----------

    private void showWeb(String url) {
        if (web != null) { web.stopLoading(); web.destroy(); web = null; }
        clearRoot();
        web = new WebView(this);
        web.setBackgroundColor(BG);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportZoom(false);
        s.setTextZoom(100); // que el tamaño de fuente del sistema no deforme el panel
        s.setBuiltInZoomControls(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setMediaPlaybackRequiresUserGesture(true);
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(web, false);
        web.addJavascriptInterface(new Bridge(), "NekoraApp");

        bar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        bar.setMax(100);
        bar.setProgressTintList(android.content.res.ColorStateList.valueOf(VIOLET));
        bar.setProgressBackgroundTintList(android.content.res.ColorStateList.valueOf(Color.TRANSPARENT));
        FrameLayout.LayoutParams bp = new FrameLayout.LayoutParams(-1, dp(3));
        root.addView(bar, bp);

        FrameLayout sp = new FrameLayout(this);
        sp.setBackgroundColor(BG);
        ImageView logo = new ImageView(this);
        logo.setImageResource(R.mipmap.ic_launcher_round);
        sp.addView(logo, new FrameLayout.LayoutParams(dp(112), dp(112), Gravity.CENTER));
        splash = sp;
        root.addView(sp, new FrameLayout.LayoutParams(-1, -1));

        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView view, int p) {
                if (bar != null) { bar.setProgress(p); bar.setVisibility(p >= 100 ? View.GONE : View.VISIBLE); }
            }
            @Override public boolean onShowFileChooser(WebView w, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                try { startActivityForResult(params.createIntent(), FILE_CHOOSER); return true; }
                catch (ActivityNotFoundException e) { fileCallback = null; return false; }
            }
        });

        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                String scheme = u.getScheme() == null ? "" : u.getScheme();
                String host = u.getHost() == null ? "" : u.getHost();
                Uri base = Uri.parse(server);
                boolean sameHost = host.equalsIgnoreCase(base.getHost());
                if (sameHost && u.getPath() != null && u.getPath().startsWith("/auth/google")) {
                    startGoogleLogin();
                    return true;
                }
                if (host.equals("accounts.google.com")) { startGoogleLogin(); return true; }
                if (scheme.equals("https")) return false;
                if (scheme.equals("http")) return true; // never load plain http
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { }
                return true;
            }
            @Override public void onPageStarted(WebView v, String u, Bitmap f) { hideError(); }
            @Override public void onPageFinished(WebView v, String u) {
                // Guardar inmediatamente la cookie alya_session tras login / intercambio Google.
                CookieManager.getInstance().flush();
                if (splash != null) { splash.animate().alpha(0f).setDuration(220).withEndAction(() -> { if (splash != null) splash.setVisibility(View.GONE); }).start(); }
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) showError();
            }
        });

        web.loadUrl(url);
    }

    private void hideError() { if (errorView != null) errorView.setVisibility(View.GONE); }

    private void showError() {
        if (splash != null) splash.setVisibility(View.GONE);
        if (errorView == null) {
            LinearLayout box = new LinearLayout(this);
            box.setOrientation(LinearLayout.VERTICAL);
            box.setGravity(Gravity.CENTER);
            box.setBackgroundColor(BG);
            box.setPadding(dp(28), dp(28), dp(28), dp(28));
            TextView t = text("No se pudo conectar", 24, TEXT, true);
            t.setGravity(Gravity.CENTER);
            box.addView(t);
            TextView d = text("Comprueba tu conexión o que el servidor Nekora esté encendido.", 15, MUTED, false);
            d.setGravity(Gravity.CENTER);
            box.addView(d, lp(-1, -2, 10));
            Button retry = pill("Reintentar", true);
            retry.setOnClickListener(v -> { hideError(); if (web != null) web.loadUrl(server); });
            box.addView(retry, lp(-1, dp(54), 24));
            Button change = pill("Cambiar servidor", false);
            change.setOnClickListener(v -> showSetup());
            box.addView(change, lp(-1, dp(54), 10));
            errorView = box;
            root.addView(box, new FrameLayout.LayoutParams(-1, -1));
        }
        errorView.setVisibility(View.VISIBLE);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_CHOOSER && fileCallback != null) {
            fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
            fileCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }
}
