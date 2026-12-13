# Nekora Panel and WhatsApp Bot

The web panel and WhatsApp bot run in the same Node.js process. The panel binds to `0.0.0.0` and uses the `PORT` environment variable supplied by the hosting provider (default 3000). Do not try to override a managed host's assigned port from the web UI.

## Hosting and public domain

1. Deploy this repository with Node.js 25+ and run `npm install && npm start`.
2. The hosting provider supplies the runtime port and public domain.
3. Sign in as the administrator and open **Perfil → Administración → Dominio y servidor**.
4. Leave the public URL empty to use the incoming HTTPS host detected behind the hosting proxy, or save the exact public URL such as `https://your-host.example` (include a public port only if the host requires it).
5. The panel shows the actual listening port. To change it, change the `PORT` environment variable in the hosting dashboard and restart the service.
6. In Google Cloud OAuth, register the exact redirect URI shown by the admin panel: `https://YOUR-PUBLIC-DOMAIN/auth/google/callback`.

The Google OAuth client ID/secret and `SESSION_SECRET` are server environment secrets. The public domain can be configured from the admin panel; Google OAuth still requires the matching redirect URI to be registered in Google Cloud.

## Environment variables

See [../.env.example](../.env.example). Never commit actual OAuth, PayPal or session secrets.

## Local media storage

Uploaded bot photos, banners and GIF files are stored under `data/uploads/` and served from this same Nekora server at `/uploads/<filename>`. Persist the `data/` directory on the hosting provider; otherwise uploaded media, panel accounts, tokens and payments may be lost when the instance is replaced.

## Features

- Google login; administrator access is restricted to the configured admin email.
- Five-step socket wizard: Free/Premium, phone number, QR or Premium 8-digit pairing, connection and bot configuration.
- Free sockets are limited to three per account; 8-digit pairing and full customization require Premium.
- Premium bot Owner can customize only their own socket and does not receive global Owner permissions.
- Admin configures PayPal sandbox/live credentials, currency, prices and one-time Premium tokens.
- `#tokenpremium [cantidad] [días]` is restricted to the global bot Owner; users redeem tokens with `#redeempremium NEKO-TOKEN`.
- Android APK is a secure launcher for the hosted Nekora web panel at `https://senkosan.skyultraplus.online`. It opens the official panel automatically without asking users to enter a domain. Google sign-in is opened in Chrome Custom Tabs so Google's OAuth policy is respected.

## Android APK

`android/` contains the Nekora app: a native shell (icon, splash, domain setup screen) around the hosted web panel, which runs full screen in a WebView.

- The app opens `https://senkosan.skyultraplus.online` automatically on every launch; users do not need to enter a server address. Profile → **Cambiar servidor** (visible only inside the app) remains available for manual overrides.
- **Google sign-in** is blocked by Google inside WebViews, so the app opens it in Chrome Custom Tabs and comes back through the `nekora://auth` deep link. The server hands the app a one-time code (valid 2 minutes) that is bound to a verifier generated on the device (`/auth/google?app=1&c=<challenge>` → `/auth/app-exchange`), so a code cannot be reused on another device.
- Email/password login, PayPal and file uploads work inside the app.
- GitHub Actions (`Build Nekora Android APK`) builds the debug APK and publishes it as the `Nekora-Android-APK` artifact. Run it from the Actions tab (workflow_dispatch) or push a change under `android/`.

## Production checklist

- Set HTTPS and a strong `SESSION_SECRET`.
- Configure Google OAuth credentials and register the exact callback URI displayed in Admin.
- Configure PayPal Sandbox and test a full purchase before switching to Live.
- Use persistent storage for `data/`, `Sessions/` and `database.json`.
- Test QR/code pairing, reconnection after restart, local media uploads, payment capture and Owner permission boundaries on a test WhatsApp account before production.


## Email accounts

Users can register with a username (5–24 letters/numbers), email and password, then confirm the email link. Login supports username or email. Password recovery uses one-time links that expire after 30 minutes. Configure SMTP in the hosting environment; for Gmail use an App Password, never your normal Gmail password:

- `SMTP_HOST=smtp.gmail.com`
- `SMTP_PORT=465`
- `SMTP_USER=your Gmail address`
- `SMTP_PASS=your 16-character Google App Password`
- `SMTP_FROM=Nekora <your Gmail address>` (optional)

Also set `SESSION_SECRET` and the public HTTPS domain. Keep these secrets out of GitHub and configure them as private hosting environment variables. Gmail sending quotas depend on account type and Google policy; they are not a guaranteed fixed 50-message allowance.
