package app.nekora.wa;

import android.app.Activity;
import android.os.Bundle;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.*;
import android.net.Uri;
import androidx.browser.customtabs.CustomTabsIntent;

public class MainActivity extends Activity {
  private SharedPreferences prefs;
  private int white=Color.WHITE, muted=Color.rgb(190,180,207), purple=Color.rgb(166,112,255);
  private GradientDrawable shape(int color,int stroke,int radius){GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(radius);if(stroke!=0)d.setStroke(1,stroke);return d;}
  private TextView text(String value,int size,int color,boolean bold){TextView t=new TextView(this);t.setText(value);t.setTextSize(size);t.setTextColor(color);if(bold)t.setTypeface(Typeface.DEFAULT,Typeface.BOLD);return t;}
  private LinearLayout column(){LinearLayout l=new LinearLayout(this);l.setOrientation(LinearLayout.VERTICAL);return l;}
  private LinearLayout.LayoutParams lp(int w,int h){return new LinearLayout.LayoutParams(w,h);}
  @Override public void onCreate(Bundle b){super.onCreate(b);getWindow().setStatusBarColor(Color.rgb(12,9,20));getWindow().setNavigationBarColor(Color.rgb(12,9,20));prefs=getSharedPreferences("nekora",MODE_PRIVATE);showSetup();}
  private void showSetup(){
    ScrollView scroll=new ScrollView(this);scroll.setFillViewport(true);scroll.setBackground(new GradientDrawable(GradientDrawable.Orientation.TL_BR,new int[]{Color.rgb(43,22,68),Color.rgb(12,10,19),Color.rgb(8,8,13)}));
    LinearLayout root=column();root.setPadding(26,42,26,34);root.setGravity(Gravity.CENTER_HORIZONTAL);scroll.addView(root);
    TextView logo=text("✦",42,white,true);logo.setGravity(Gravity.CENTER);logo.setBackground(shape(Color.rgb(115,66,190),0,28));root.addView(logo,lp(86,86));
    TextView title=text("Nekora",36,white,true);title.setGravity(Gravity.CENTER);LinearLayout.LayoutParams tp=lp(-1,-2);tp.topMargin=18;root.addView(title,tp);
    TextView sub=text("TU UNIVERSO WHATSAPP, A TU MANERA",10,purple,true);sub.setGravity(Gravity.CENTER);LinearLayout.LayoutParams sp=lp(-1,-2);sp.topMargin=7;root.addView(sub,sp);
    LinearLayout card=column();card.setPadding(22,24,22,24);card.setBackground(shape(Color.argb(225,27,22,37),Color.rgb(83,65,108),28));LinearLayout.LayoutParams cp=lp(-1,-2);cp.topMargin=38;root.addView(card,cp);
    card.addView(text("Conecta tu espacio",23,white,true));TextView desc=text("Introduce el dominio HTTPS de tu servidor Nekora. Desde aquí podrás abrir tu panel, vincular tus bots y gestionar tu Premium.",14,muted,false);desc.setLineSpacing(5,1);LinearLayout.LayoutParams dp=lp(-1,-2);dp.topMargin=10;card.addView(desc,dp);
    EditText input=new EditText(this);input.setSingleLine(true);input.setTextColor(white);input.setHintTextColor(Color.rgb(130,120,145));input.setHint("https://tu-dominio.com");input.setText(prefs.getString("server",""));input.setPadding(16,15,16,15);input.setInputType( android.text.InputType.TYPE_TEXT_VARIATION_URI);input.setBackground(shape(Color.rgb(13,11,19),Color.rgb(76,62,94),16));LinearLayout.LayoutParams ip=lp(-1,-2);ip.topMargin=24;card.addView(input,ip);
    Button save=new Button(this);save.setText("Entrar a Nekora  →");save.setTextColor(white);save.setAllCaps(false);save.setTextSize(15);save.setTypeface(Typeface.DEFAULT,Typeface.BOLD);save.setBackground(shape(Color.rgb(133,83,220),0,18));LinearLayout.LayoutParams bp=lp(-1,58);bp.topMargin=15;card.addView(save,bp);
    TextView hint=text("CONEXIÓN SEGURA  ·  PANEL WEB + APP",10,muted,true);hint.setGravity(Gravity.CENTER);LinearLayout.LayoutParams hp=lp(-1,-2);hp.topMargin=24;root.addView(hint,hp);
    TextView foot=text("Nekora © 2026",12,muted,false);foot.setGravity(Gravity.CENTER);LinearLayout.LayoutParams fp=lp(-1,-2);fp.topMargin=36;root.addView(foot,fp);
    save.setOnClickListener(v->{String url=input.getText().toString().trim().replaceAll("/+$","");if(!url.matches("^https://[^\\s/]+(:[0-9]{1,5})?(/.*)?$")){Toast.makeText(this,"Introduce una URL HTTPS válida.",Toast.LENGTH_LONG).show();return;}prefs.edit().putString("server",url).apply();openPanel(url);});
    setContentView(scroll);
  }
  private void openPanel(String url){try{CustomTabsIntent tabs=new CustomTabsIntent.Builder().setToolbarColor(Color.rgb(15,11,23)).setShowTitle(true).build();tabs.launchUrl(this,Uri.parse(url));}catch(Exception e){Toast.makeText(this,"No se pudo abrir el panel. Comprueba el dominio.",Toast.LENGTH_LONG).show();showSetup();}}
  @Override public void onBackPressed(){showSetup();}
}
