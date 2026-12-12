package app.nekora.wa;

import android.app.Activity;
import android.os.Bundle;
import android.content.SharedPreferences;
import android.text.InputType;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Button;
import android.graphics.Color;
import android.view.Gravity;
import android.widget.Toast;
import android.net.Uri;
import androidx.browser.customtabs.CustomTabsIntent;

public class MainActivity extends Activity {
    private SharedPreferences prefs;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("nekora", MODE_PRIVATE);
        String saved = prefs.getString("server", "");
        if (saved.isEmpty()) showSetup(); else openPanel(saved);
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
        info.setText("Introduce el dominio HTTPS que te asignó tu hosting. La APK abre el mismo panel web, con inicio de sesión Google y todas sus funciones.");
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
            openPanel(url);
        });
        root.addView(title, new LinearLayout.LayoutParams(-1, -2));
        root.addView(info, new LinearLayout.LayoutParams(-1, -2));
        root.addView(input, new LinearLayout.LayoutParams(-1, -2));
        root.addView(save, new LinearLayout.LayoutParams(-1, -2));
        setContentView(root);
    }

    private void openPanel(String url) {
        try {
            CustomTabsIntent tabs = new CustomTabsIntent.Builder()
                .setToolbarColor(Color.rgb(9, 8, 13))
                .setShowTitle(true)
                .build();
            tabs.launchUrl(this, Uri.parse(url));
            finish();
        } catch (Exception e) {
            Toast.makeText(this, "No se pudo abrir el panel. Comprueba el dominio.", Toast.LENGTH_LONG).show();
            showSetup();
        }
    }

    @Override public void onBackPressed() {
        showSetup();
    }
}
