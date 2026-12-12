# AlyaBot Web Panel

The web panel starts in the same Node process as the WhatsApp bot and listens on `0.0.0.0:$PORT` (defaults to 3000). Set your hosting provider's assigned `PORT`; do not hardcode a hosting port.

## Required environment

Copy `.env.example` into your hosting environment (do not commit real credentials):
- `PANEL_BASE_URL`: public HTTPS origin, without a trailing slash.
- `PANEL_ADMIN_EMAIL`: initially `danivelasco745@gmail.com`.
- `SESSION_SECRET`: long random secret.
- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: Google OAuth Web client.

In Google Cloud Console, add `PANEL_BASE_URL/auth/google/callback` as an authorized redirect URI. The admin role is granted only when the verified Google email exactly matches `PANEL_ADMIN_EMAIL`.

## Start

Use Node.js 25+ and run:

```sh
npm install
BOT_PAIRING_METHOD=qr npm start
```

The panel is served at the hosting URL. On a non-interactive host the bot defaults to QR mode; set `BOT_PAIRING_METHOD=code` and `BOT_PHONE_NUMBER` if you explicitly need pairing-code mode.

## Features currently added

- Google OAuth login and admin-email authorization.
- Mobile-first dark/purple panel with overview, socket status, Premium and Admin sections.
- Admin PayPal credential/mode/currency/price configuration storage.
- Admin token generation from the panel and `#tokenpremium [cantidad] [días]` in WhatsApp.
- `#redeempremium ALYA-TOKEN` to redeem one-time tokens in WhatsApp.
- Customization commands are gated behind an active Premium plan.

## Important integration notes

- The panel's socket list reflects live in-memory bot connections. Web-based QR/pairing creation still needs a dedicated pairing bridge; the UI intentionally does not pretend a socket was created.
- PayPal settings are stored securely on the server filesystem with restrictive file permissions. A verified PayPal Orders/Capture checkout is not yet enabled; do not advertise checkout as live until that integration is implemented and tested.
- Google accounts and WhatsApp JIDs are separate identities. Premium activation for WhatsApp commands is currently done by redeeming the token in WhatsApp with `#redeempremium`.
- Persistent storage must be mounted for `data/panel-data.json`, `database.json`, and `Sessions/`.
- Put the service behind HTTPS. OAuth cookies are marked Secure.
- Baileys 7.x has breaking changes from 6.x. Test existing serialized messages, session restore, QR and pairing code, media, groups and SubBots before moving production sessions.
