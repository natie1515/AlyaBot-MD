package app.nekora.wa;

import android.app.Activity;
import android.os.Bundle;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.ValueCallback;
import android.content.SharedPreferences;
import android.text.InputType;
import android.view.Menu;
import android.view.MenuItem;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Button;
import android.graphics.Color;
import android.view.Gravity;
import android.view.ViewGroup;
import android.widget.Toast;
import android.content.Intent;
import android.net.Uri;

public class MainActivity extends Activity {
    private WebView web;
    private SharedPreferences prefs;
    private static final int MENU_CHANGE_SERVER = 1;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("nekora", MODE_PRIVATE);
        openSavedOrSetup();
    }

    private void openSavedOrSetup() {
        String url = prefs.getString("server", "");
        if (url.isEmpty()) { showSetup(); return; }
        showWeb(url);
    }

    private void showSetup() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(32, 48, 32, 32);
        root.setGravity(Gravity.CENTER_VERTICAL);
        root.setBackgroundColor(Color.rgb(8, 7, 12));
        TextView title = new TextView(this);
        title.setText("Nekora");
        title.setTextColor(Color.WHITE);
        title.setTextSize(34);
        title.setGravity(Gravity.CENTER);
        TextView info = new TextView(this);
        info.setText("Conecta la aplicación con el dominio HTTPS de tu hosting.");
        info.setTextColor(Color.LTGRAY);
        info.setTextSize(16);
        info.setPadding(0, 20, 0, 20);
        EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setHint("https://tu-servidor.com");
        input.setTextColor(Color.WHITE);
        input.setHintTextColor(Color.GRAY);
        input.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
        input.setText(prefs.getString("server", ""));
        Button save = new Button(this);
        save.setText("Conectar con Nekora");
        save.setOnClickListener(v -> {
            String url = input.getText().toString().trim().replaceAll("/+$", "");
            if (!url.matches("^https://[^\\s/]+(:[0-9]{1,5})?(/.*)?$")) {
                Toast.makeText(this, "Introduce una URL HTTPS válida.", Toast.LENGTH_LONG).show();
                return;
            }
            prefs.edit().putString("server", url).apply();
            showWeb(url);
        });
        root.addView(title, new LinearLayout.LayoutParams(-1, -2));
        root.addView(info, new LinearLayout.LayoutParams(-1, -2));
        root.addView(input, new LinearLayout.LayoutParams(-1, -2));
        root.addView(save, new LinearLayout.LayoutParams(-1, -2));
        setContentView(root);
    }

    private void showWeb(String url) {
        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, String target) {
                if (target.startsWith("https://") || target.startsWith("http://localhost")) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(target))); } catch (Exception ignored) {}
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient());
        setContentView(web);
        web.loadUrl(url);
    }

    @Override public boolean onCreateOptionsMenu(Menu menu) {
        menu.add(0, MENU_CHANGE_SERVER, 0, "Cambiar servidor");
        return true;
    }
    @Override public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == MENU_CHANGE_SERVER) { showSetup(); return true; }
        return super.onOptionsItemSelected(item);
    }
    @Override public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack(); else super.onBackPressed();
    }
}
