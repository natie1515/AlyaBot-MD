# Nekora Panel

Nekora runs the WhatsApp bot and its web control panel in one Node.js process. The panel listens on `0.0.0.0:$PORT`, so use the port assigned by your hosting provider.

## Environment

Configure these values in the host's environment panel (never commit real secrets):

- `PORT`: supplied by the hosting provider (defaults to 3000).
- `PANEL_BASE_URL`: public HTTPS origin, without a trailing slash.
- `PANEL_ADMIN_EMAIL`: `danivelasco745@gmail.com`.
- `SESSION_SECRET`: long random secret.
- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: Google OAuth Web client.
- `PAYPAL_MODE`: `sandbox` for tests or `live` for production.
- `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_CURRENCY`: PayPal REST app credentials and currency.

Google OAuth redirect URI: `PANEL_BASE_URL/auth/google/callback`. The admin role is granted only to the verified Google account matching `PANEL_ADMIN_EMAIL`.

## Start

Use Node.js 25+:

```sh
npm install
npm start
```

Open `PANEL_BASE_URL`. Keep persistent storage for `data/panel-data.json`, `data/uploads/`, `database.json`, and `Sessions/`.

## Panel features

- Google login and administrator-only panel.
- Five-step socket wizard: select Free or Premium, enter WhatsApp number, choose QR or 8-digit pairing, link, then configure the bot.
- Free sockets are limited to three per account; 8-digit pairing and full customization require Premium.
- Bot images upload to `data/uploads/` and are served from this same server/domain at `/uploads/<file>`.
- Premium bot owner can customize only their own socket. They do not receive the global bot owner's command permissions.
- Admin can configure PayPal sandbox/live credentials, currency and plan prices, and generate single-use Premium tokens.
- PayPal Orders/Capture is performed server-side; Premium is activated only after a completed capture is verified against the signed-in account, order, amount and currency.
- WhatsApp commands: `#tokenpremium [cantidad] [días]` (global owner only) and `#redeempremium NEKO-TOKEN`.

## Production checklist

1. Configure HTTPS, Google OAuth credentials and a strong `SESSION_SECRET`.
2. Configure PayPal sandbox credentials and complete a test purchase before switching to live.
3. Ensure the host provides persistent storage for the folders/files above.
4. Test QR and pairing code, reconnect after restart, groups, media, and command permission boundaries on a test WhatsApp account before migrating production sessions.
