import express from 'express';
import { OAuth2Client } from 'google-auth-library';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import db from '#db';
import { startSubBot, stopSubBot } from '#subs';
import { absoluteUpload, parsePrefix, settingsFromConfig } from '#premium';
import QRCode from 'qrcode';
import bcrypt from 'bcryptjs';
import nodemailer from 'nodemailer';

// Load root .env without requiring an extra package. Hosting variables take precedence.
const envFile = path.resolve('.env');
try {
  if (fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, 'utf8').split(/\\r?\\n/)) {
      const entry = line.match(/^\\s*(?:export\\s+)?([A-Za-z_][A-Za-z0-9_]*)\\s*=\\s*(.*?)\\s*$/);
      if (!entry || entry[1] in process.env) continue;
      let value = entry[2];
      if ((value.startsWith('\"') && value.endsWith('\"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
      process.env[entry[1]] = value;
    }
  }
} catch (error) { console.error('[ENV] No se pudo leer .env:', error.message); }

const app = express();
const PORT = Number(process.env.PORT || process.env.SERVER_PORT || 25747);
const HOST = '0.0.0.0';
const ADMIN_EMAIL = (process.env.PANEL_ADMIN_EMAIL || 'danivelasco745@gmail.com').toLowerCase();
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const SESSION_SECRET = process.env.SESSION_SECRET;
const SMTP_HOST = process.env.SMTP_HOST || 'smtp.gmail.com';
const SMTP_PORT = Number(process.env.SMTP_PORT || 465);
const SMTP_USER = process.env.SMTP_USER || '';
const SMTP_PASS = process.env.SMTP_PASS || '';
const SMTP_FROM = process.env.SMTP_FROM || SMTP_USER;
const authAttempts = new Map();
const ENV_BASE_URL = (process.env.PANEL_BASE_URL || '').replace(/\/$/, '');
const publicBaseUrl = req => {
  const configured = String(data.settings?.publicBaseUrl || ENV_BASE_URL || '').trim().replace(/\/$/, '');
  if (configured) return configured;
  const proto = String(req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  return host ? proto + '://' + host : '';
};
const createOAuth = redirectUrl => GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET
  ? new OAuth2Client(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, redirectUrl + '/auth/google/callback')
  : null;
const DATA_DIR = path.resolve('data');
const DB_FILE = path.resolve('database.json');
const LEGACY_DB_FILE = path.join(DATA_DIR, 'panel-data.json');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
app.use('/uploads', express.static(UPLOAD_DIR, { fallthrough: false, maxAge: '7d' }));
const panelSessions = new Map();
const upload = multer({ storage: multer.diskStorage({ destination: (_req, _file, cb) => cb(null, UPLOAD_DIR), filename: (_req, file, cb) => cb(null, crypto.randomUUID() + path.extname(file.originalname).toLowerCase()) }), limits: { fileSize: 5 * 1024 * 1024 }, fileFilter: (_req, file, cb) => cb(null, /^image\/(png|jpeg|webp|gif)$/.test(file.mimetype)) });
fs.mkdirSync(DATA_DIR, { recursive: true });
const defaultPanelData = () => ({ users: {}, tokens: {}, payments: [], socketRecords: {}, emailTokens: {}, settings: { paypalMode: process.env.PAYPAL_MODE || 'sandbox', paypalClientId: process.env.PAYPAL_CLIENT_ID || '', paypalClientSecret: process.env.PAYPAL_CLIENT_SECRET || '', currency: process.env.PAYPAL_CURRENCY || 'USD', prices: { month: '2.55', twoMonths: '4.80', year: '27.38' } } });
const readDB = () => {
  const root = fs.existsSync(DB_FILE) ? JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) : db.db;
  if (root.panelData && typeof root.panelData === 'object') return root.panelData;
  if (fs.existsSync(LEGACY_DB_FILE)) {
    const legacy = JSON.parse(fs.readFileSync(LEGACY_DB_FILE, 'utf8'));
    root.panelData = legacy;
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(root, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, DB_FILE);
    return legacy;
  }
  return defaultPanelData();
};
let data;
try { data = readDB(); }
catch (error) {
  console.error('[PANEL DB] No se pudo leer database.json; se inicia con datos vacíos sin sobrescribir el archivo:', error.message);
  data = defaultPanelData();
}
data.settings ||= {};
data.emailTokens ||= {};
data.users ||= {};
Object.assign(data.settings, {
  paypalMode: data.settings.paypalMode || process.env.PAYPAL_MODE || 'sandbox',
  paypalClientId: data.settings.paypalClientId || process.env.PAYPAL_CLIENT_ID || '',
  paypalClientSecret: data.settings.paypalClientSecret || process.env.PAYPAL_CLIENT_SECRET || '',
  currency: data.settings.currency || process.env.PAYPAL_CURRENCY || 'USD',
  prices: { month: '2.55', twoMonths: '4.80', year: '27.38', ...(data.settings.prices || {}) },
  publicBaseUrl: data.settings.publicBaseUrl || ''
});
// El bot lee las cuentas, planes y sockets del panel a través de esta copia en memoria (database.json → panelData).
global.panelDataSnapshot = () => data;
global.panelSocketStatus = (socketId, status) => {
  if (!socketId) return;
  const record = data.socketRecords?.[socketId];
  if (record && record.status !== 'deleted') { record.status = status; save(); }
  const state = panelSessions.get(socketId);
  if (state) state.status = status;
};
const save = () => {
  const root = fs.existsSync(DB_FILE) ? JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) : db.db;
  root.panelData = data;
  db.db.panelData = data;
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(root, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, DB_FILE);
};
const b64 = v => Buffer.from(JSON.stringify(v)).toString('base64url');
const sign = v => crypto.createHmac('sha256', SESSION_SECRET || 'missing-session-secret').update(v).digest('base64url');
const cookie = (res, value) => res.setHeader('Set-Cookie', 'alya_session=' + value + '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800');
const getSession = req => {
  const raw = (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith('alya_session='))?.slice(13);
  if (!raw) return null;
  const [payload, signature] = raw.split('.');
  if (!payload || !signature || !SESSION_SECRET) return null;
  const expected = sign(payload);
  const a = Buffer.from(signature), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { const session = JSON.parse(Buffer.from(payload, 'base64url').toString()); return session.exp > Date.now() ? session : null; } catch { return null; }
};
const requireAuth = (req, res, next) => { req.user = getSession(req); if (!req.user) return res.status(401).json({ error: 'Inicia sesión con tu cuenta Nekora o Google.' }); next(); };
const requireAdmin = (req, res, next) => { if (req.user?.email?.toLowerCase() !== ADMIN_EMAIL) return res.status(403).json({ error: 'Acceso exclusivo de administración.' }); next(); };

app.set('trust proxy', 1);
app.use(express.json({ limit: '32kb' }));
app.use(express.static(path.resolve('panel/public')));
const cleanUsername = value => String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 24);
const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim()) && String(value || '').trim().length <= 254;
const findUserByLogin = value => { const login = String(value || '').trim().toLowerCase(); return Object.values(data.users).find(u => u.email?.toLowerCase() === login || u.username?.toLowerCase() === login); };
const authSession = (res, email) => { const payload = b64({ email, exp: Date.now() + 7 * 86400000 }); cookie(res, payload + '.' + sign(payload)); };
const sendAccountMail = async ({ to, subject, title, intro, button, url, footer }) => {
  if (!SMTP_USER || !SMTP_PASS) throw new Error('El correo no está configurado. Añade SMTP_USER y SMTP_PASS en las variables del hosting.');
  const transporter = nodemailer.createTransport({ host: SMTP_HOST, port: SMTP_PORT, secure: SMTP_PORT === 465, auth: { user: SMTP_USER, pass: SMTP_PASS } });
  const html = '<!doctype html><html><body style="margin:0;background:#08070d;padding:32px 12px;font-family:Arial,sans-serif;color:#fff"><div style="max-width:560px;margin:auto;background:#111018;border:1px solid #30283e;border-radius:26px;overflow:hidden"><div style="padding:30px;background:linear-gradient(120deg,#31165b,#12101b);text-align:center"><div style="display:inline-block;background:linear-gradient(135deg,#a65aff,#6335d5);border-radius:16px;padding:12px 18px;font-size:22px;font-weight:bold">✦ NEKORA</div><h1 style="font-size:28px;margin:20px 0 0">' + title + '</h1></div><div style="padding:30px"><p style="font-size:16px;line-height:1.7;color:#d4d0dc">' + intro + '</p><p style="text-align:center;margin:30px 0"><a href="' + url + '" style="display:inline-block;background:linear-gradient(100deg,#a65aff,#7137e8);padding:16px 28px;border-radius:14px;color:#fff;text-decoration:none;font-weight:bold">' + button + '</a></p><p style="font-size:12px;line-height:1.7;color:#96909f">Si el botón no funciona, copia este enlace:<br><a style="color:#bd91ff;word-break:break-all" href="' + url + '">' + url + '</a></p><hr style="border:0;border-top:1px solid #30283e;margin:26px 0"><p style="font-size:12px;color:#8f8998">' + (footer || 'Equipo Nekora') + '</p></div></div></body></html>';
  await transporter.sendMail({ from: SMTP_FROM || SMTP_USER, to, subject, text: title + '\\n\\n' + intro + '\\n' + url, html });
};
const escHtml = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Correo de agradecimiento con el token Premium recién generado por una compra.
const sendPurchaseMail = async ({ to, name, token, months, panelUrl }) => {
  if (!SMTP_USER || !SMTP_PASS) throw new Error('SMTP no configurado');
  const transporter = nodemailer.createTransport({ host: SMTP_HOST, port: SMTP_PORT, secure: SMTP_PORT === 465, auth: { user: SMTP_USER, pass: SMTP_PASS } });
  const who = escHtml(name || 'amig@');
  const link = escHtml(panelUrl || '');
  const html = '<!doctype html><html><body style="margin:0;background:#08070d;padding:32px 12px;font-family:Arial,sans-serif;color:#fff"><div style="max-width:560px;margin:auto;background:#111018;border:1px solid #30283e;border-radius:26px;overflow:hidden">'
    + '<div style="padding:30px;background:linear-gradient(120deg,#31165b,#12101b);text-align:center"><div style="display:inline-block;background:linear-gradient(135deg,#a65aff,#6335d5);border-radius:16px;padding:12px 18px;font-size:22px;font-weight:bold">✦ NEKORA</div><h1 style="font-size:28px;margin:20px 0 6px">¡Gracias por tu compra! 💜</h1><p style="margin:0;color:#cdb8ff;font-size:15px">Tu token Premium ya está listo</p></div>'
    + '<div style="padding:30px"><p style="font-size:16px;line-height:1.7;color:#d4d0dc">Hola <b style="color:#fff">' + who + '</b>, recibimos tu pago correctamente. Este es tu token de <b style="color:#fff">' + months + ' mes(es) de Premium</b> con un cupo para vincular un bot Premium.</p>'
    + '<div style="margin:26px 0;padding:22px;text-align:center;background:#1a1426;border:1px dashed #8b5cf6;border-radius:18px"><div style="font-size:11px;letter-spacing:3px;color:#a98bff;margin-bottom:10px">TU TOKEN PREMIUM</div><div style="font-family:Consolas,monospace;font-size:20px;font-weight:bold;letter-spacing:1px;color:#fff;word-break:break-all">' + escHtml(token) + '</div></div>'
    + '<p style="font-size:15px;line-height:1.8;color:#d4d0dc"><b style="color:#fff">Cómo usarlo</b><br>1. Entra al panel y ve a <b>Sockets</b>.<br>2. En el paso 4, <b>Verifica tu token</b>, pega el token.<br>3. Vincula tu número y personaliza tu bot.</p>'
    + (link ? '<p style="text-align:center;margin:28px 0"><a href="' + link + '" style="display:inline-block;background:linear-gradient(100deg,#a65aff,#7137e8);padding:16px 28px;border-radius:14px;color:#fff;text-decoration:none;font-weight:bold">Abrir mi panel</a></p>' : '')
    + '<p style="font-size:12px;line-height:1.7;color:#96909f">El token es de un solo uso y personal. No lo compartas con nadie. También lo encuentras en la campanita 🔔 de tu panel. Si compras otro plan, recibirás un token nuevo.</p><hr style="border:0;border-top:1px solid #30283e;margin:26px 0"><p style="font-size:12px;color:#8f8998">Gracias por confiar en nosotros · Equipo Nekora</p></div></div></body></html>';
  await transporter.sendMail({ from: SMTP_FROM || SMTP_USER, to, subject: '💜 Tu token Premium de Nekora', text: 'Gracias por tu compra. Tu token Premium (' + months + ' mes/es): ' + token + '\nUsalo en el paso 4 del asistente de Sockets.' + (panelUrl ? '\n' + panelUrl : ''), html });
};
const throttleAuth = (req, res, next) => { const key = String(req.ip || req.socket.remoteAddress || 'unknown'); const now = Date.now(); const old = authAttempts.get(key) || { count: 0, reset: now + 900000 }; if (now > old.reset) { old.count = 0; old.reset = now + 900000; } old.count++; authAttempts.set(key, old); if (old.count > 30) return res.status(429).json({ error: 'Demasiados intentos. Espera 15 minutos.' }); next(); };
app.post('/auth/register', throttleAuth, async (req, res) => {
  try {
    if (!SESSION_SECRET) return res.status(503).json({ error: 'El administrador debe configurar SESSION_SECRET.' });
    if (!SMTP_USER || !SMTP_PASS) return res.status(503).json({ error: 'El administrador todavía no configuró el correo SMTP.' });
    const username = cleanUsername(req.body?.username), email = String(req.body?.email || '').trim().toLowerCase(), password = String(req.body?.password || '');
    if (username.length < 5) return res.status(400).json({ error: 'El usuario debe tener al menos 5 letras o números.' });
    if (!validEmail(email)) return res.status(400).json({ error: 'Introduce un correo electrónico válido.' });
    if (password.length < 8 || password.length > 128) return res.status(400).json({ error: 'La contraseña debe tener entre 8 y 128 caracteres.' });
    if (data.users[email]) return res.status(409).json({ error: 'Ese correo ya tiene una cuenta. Inicia sesión o recupera tu contraseña.' });
    if (Object.values(data.users).some(u => u.username?.toLowerCase() === username)) return res.status(409).json({ error: 'Ese nombre de usuario ya está ocupado.' });
    const token = crypto.randomBytes(32).toString('hex'), tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    data.users[email] = { email, username, name: username, passwordHash: await bcrypt.hash(password, 12), emailVerified: false, createdAt: new Date().toISOString(), plan: 'free', tokens: 0 };
    data.emailTokens[tokenHash] = { email, purpose: 'verify', expiresAt: Date.now() + 1800000 }; save();
    const url = publicBaseUrl(req) + '/auth/verify?token=' + token;
    try { await sendAccountMail({ to: email, subject: 'Confirma tu cuenta Nekora ✦', title: '¡Bienvenido a Nekora!', intro: 'Hola ' + username + ', confirma tu correo para activar tu cuenta. Este enlace caduca en 30 minutos.', button: 'Verificar mi cuenta', url, footer: 'Si no creaste esta cuenta, ignora este mensaje.' }); }
    catch (mailError) { delete data.users[email]; delete data.emailTokens[tokenHash]; save(); throw mailError; }
    res.status(201).json({ ok: true, message: 'Te enviamos un correo de confirmación. Revisa también spam.' });
  } catch (e) { console.error('[register]', e.message); res.status(503).json({ error: e.message || 'No se pudo crear la cuenta.' }); }
});
app.get('/auth/verify', (req, res) => { const token = String(req.query.token || ''), hash = crypto.createHash('sha256').update(token).digest('hex'), item = data.emailTokens[hash]; if (!item || item.purpose !== 'verify' || item.expiresAt < Date.now()) return res.status(400).send('El enlace de confirmación no es válido o ha caducado.'); const user = data.users[item.email]; if (!user) return res.status(400).send('No encontramos la cuenta.'); user.emailVerified = true; user.verifiedAt = new Date().toISOString(); delete data.emailTokens[hash]; save(); authSession(res, item.email); res.redirect('/home?verified=1'); });
app.post('/auth/login', throttleAuth, async (req, res) => { const user = findUserByLogin(req.body?.login); if (!user?.passwordHash) return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' }); if (!user.emailVerified) return res.status(403).json({ error: 'Primero confirma tu correo electrónico.' }); const ok = await bcrypt.compare(String(req.body?.password || ''), user.passwordHash); if (!ok) return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' }); user.lastLogin = new Date().toISOString(); save(); authSession(res, user.email); res.json({ ok: true }); });
app.post('/auth/forgot', throttleAuth, async (req, res) => { const user = findUserByLogin(req.body?.login); const generic = 'Si existe una cuenta con esos datos, enviaremos un enlace de recuperación.'; if (!user) return res.json({ ok: true, message: generic }); if (!SMTP_USER || !SMTP_PASS) return res.status(503).json({ error: 'El administrador todavía no configuró el correo SMTP.' }); const token = crypto.randomBytes(32).toString('hex'), hash = crypto.createHash('sha256').update(token).digest('hex'); data.emailTokens[hash] = { email: user.email, purpose: 'reset', expiresAt: Date.now() + 1800000 }; save(); try { const url = publicBaseUrl(req) + '/?reset=' + token; await sendAccountMail({ to: user.email, subject: 'Recupera tu contraseña Nekora', title: 'Restablece tu contraseña', intro: 'Recibimos una solicitud para cambiar la contraseña. El enlace es válido durante 30 minutos.', button: 'Crear nueva contraseña', url, footer: 'Si no solicitaste este cambio, ignora el mensaje.' }); } catch (e) { delete data.emailTokens[hash]; save(); console.error('[forgot]', e.message); return res.status(503).json({ error: 'No pudimos enviar el correo. Comprueba SMTP.' }); } res.json({ ok: true, message: generic }); });
app.post('/auth/reset', throttleAuth, async (req, res) => { const token = String(req.body?.token || ''), password = String(req.body?.password || ''); if (password.length < 8 || password.length > 128) return res.status(400).json({ error: 'La contraseña debe tener entre 8 y 128 caracteres.' }); const hash = crypto.createHash('sha256').update(token).digest('hex'), item = data.emailTokens[hash]; if (!item || item.purpose !== 'reset' || item.expiresAt < Date.now()) return res.status(400).json({ error: 'El enlace no es válido o ha caducado.' }); const user = data.users[item.email]; if (!user) return res.status(400).json({ error: 'Cuenta no encontrada.' }); user.passwordHash = await bcrypt.hash(password, 12); user.passwordChangedAt = new Date().toISOString(); delete data.emailTokens[hash]; save(); res.json({ ok: true, message: 'Contraseña actualizada. Ya puedes iniciar sesión.' }); });
app.get('/health', (_req, res) => res.json({ ok: true, service: 'Nekora Panel', port: PORT }));
const appCodes = new Map();
setInterval(() => { const now = Date.now(); for (const [k, v] of appCodes) if (v.exp < now) appCodes.delete(k); }, 60000).unref();
app.get('/auth/app-exchange', throttleAuth, (req, res) => {
  const code = String(req.query.code || ''), verifier = String(req.query.v || '');
  const item = appCodes.get(code);
  appCodes.delete(code);
  if (!item || item.exp < Date.now() || !/^[A-Za-z0-9_-]{43}$/.test(verifier)) return res.status(400).send('El enlace de la app no es válido o caducó. Vuelve a intentarlo.');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const a = Buffer.from(challenge), b = Buffer.from(item.challenge);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(400).send('Verificación de la app fallida.');
  authSession(res, item.email);
  res.redirect('/home');
});
app.get('/auth/google', (req, res) => {
  const baseUrl = publicBaseUrl(req);
  const oauth = createOAuth(baseUrl);
  if (!oauth || !SESSION_SECRET || !baseUrl.startsWith('https://')) return res.status(503).send('Configura Google OAuth, SESSION_SECRET y un dominio HTTPS público en Administración o en el hosting.');
  const state = crypto.randomBytes(24).toString('hex');
  const signedState = state + '.' + sign(state);
  const cookies = ['alya_oauth=' + signedState + '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600'];
  const challenge = String(req.query.c || '');
  if (req.query.app === '1' && /^[A-Za-z0-9_-]{43}$/.test(challenge)) cookies.push('nekora_app=' + challenge + '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600');
  res.setHeader('Set-Cookie', cookies);
  res.redirect(oauth.generateAuthUrl({ access_type: 'online', prompt: 'select_account', scope: ['openid', 'email', 'profile'], state }));
});
app.get('/auth/google/callback', async (req, res) => {
  try {

    const oauth = createOAuth(publicBaseUrl(req));
    const saved = (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith('alya_oauth='))?.slice(11) || '';
    const [state, signature] = saved.split('.');
    if (!state || state !== req.query.state || signature !== sign(state)) return res.status(400).send('Estado OAuth inválido.');
    if (!oauth) return res.status(503).send('Google OAuth no está configurado.');
    const { tokens } = await oauth.getToken(String(req.query.code || ''));
    const ticket = await oauth.verifyIdToken({ idToken: tokens.id_token, audience: GOOGLE_CLIENT_ID });
    const p = ticket.getPayload();
    if (!p?.email_verified || !p.email) return res.status(403).send('Google requiere un correo verificado.');
    const email = p.email.toLowerCase();
    data.users[email] ||= { email, name: p.name || email, picture: p.picture || '', createdAt: new Date().toISOString(), plan: 'free', tokens: 0 };
    data.users[email].name = p.name || data.users[email].name;
    data.users[email].emailVerified = true;
    data.users[email].picture = p.picture || data.users[email].picture;
    data.users[email].lastLogin = new Date().toISOString();
    save();
    const appChallenge = (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith('nekora_app='))?.slice(11) || '';
    if (/^[A-Za-z0-9_-]{43}$/.test(appChallenge)) {
      const code = crypto.randomBytes(32).toString('base64url');
      appCodes.set(code, { email, challenge: appChallenge, exp: Date.now() + 120000 });
      res.setHeader('Set-Cookie', ['alya_oauth=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0', 'nekora_app=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0']);
      const link = 'nekora://auth?code=' + code;
      return res.type('html').send('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Volver a Nekora</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#07070a;color:#fff;font-family:system-ui,sans-serif;text-align:center"><div style="padding:24px"><h2>Sesión verificada</h2><p style="color:#9a96a8">Volviendo a la app Nekora…</p><a href="' + link + '" style="display:inline-block;margin-top:14px;padding:15px 26px;border-radius:18px;background:#8b5cf6;color:#fff;text-decoration:none;font-weight:700">Abrir Nekora</a></div><script>setTimeout(function(){location.href=' + JSON.stringify(link) + '},250)</script></body>');
    }
    const payload = b64({ email, exp: Date.now() + 7 * 86400000 });
    cookie(res, payload + '.' + sign(payload));
    res.setHeader('Set-Cookie', ['alya_session=' + payload + '.' + sign(payload) + '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800', 'alya_oauth=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0']);
    res.redirect('/home');
  } catch (e) { console.error('[panel oauth]', e.message); res.status(400).send('No se pudo completar el inicio de sesión con Google.'); }
});
app.post('/auth/logout', (_req, res) => { res.setHeader('Set-Cookie', 'alya_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0'); res.json({ ok: true }); });
// Subbots: se cuentan desde la carpeta de sesión (Sessions/Subs). El bot principal no entra en el conteo.
const SUBS_ROOT = path.resolve('Sessions/Subs');
function subbotStats() {
  let total = 0;
  try {
    for (const entry of fs.readdirSync(SUBS_ROOT, { withFileTypes: true })) {
      if (entry.isDirectory() && fs.existsSync(path.join(SUBS_ROOT, entry.name, 'creds.json'))) total++;
    }
  } catch {}
  const online = new Set();
  for (const client of global.conns || []) {
    if (!client?.isInit || client.ended) continue;
    if (client.sessionFolder && !path.resolve(client.sessionFolder).startsWith(SUBS_ROOT + path.sep)) continue;
    online.add(client.userId || client.user?.id || client.panelSocketId);
  }
  return { total: Math.max(total, online.size), online: online.size };
}
const storeInfo = user => ({ currency: data.settings.currency || 'USD', prices: data.settings.prices || {}, discountPercent: Math.min(90, Math.max(0, Number(user?.discount?.percent || 0))), discountCode: user?.discount?.code || null });
app.get('/api/me', requireAuth, (req, res) => {
  data = readDB();
  const user = data.users[req.user.email];
  const owned = slotRecords(req.user.email);
  const bots = (global.conns || []).filter(c => c.panelOwnerEmail === req.user.email && c.isInit).length;
  const premiumBots = owned.filter(s => s.instance === 'premium').length;
  const premiumSlots = Math.max(0, Number(user?.premiumBotSlots || 0));
  res.json({ user: { ...user, passwordHash: undefined, premiumBotSlots: premiumSlots, isAdmin: req.user.email === ADMIN_EMAIL }, store: storeInfo(user), stats: { network: subbotStats(), bots, totalBots: owned.length, premiumBots, premiumSlots, availablePremiumSlots: Math.max(0, premiumSlots - premiumBots), commands: global.comandos?.size || 0, users: Object.keys(data.users).length } });
});

const normalizePhone = value => {
  let s = String(value || '').replace(/\D/g, '');
  if (!s) return '';
  if (s.startsWith('0')) s = s.replace(/^0+/, '');
  if (s.length === 10 && s.startsWith('3')) s = '57' + s;
  if (s.startsWith('52') && !s.startsWith('521') && s.length >= 12) s = '521' + s.slice(2);
  if (s.startsWith('54') && !s.startsWith('549') && s.length >= 11) s = '549' + s.slice(2);
  return s;
};
const PREMIUM_GRACE_MS = 24 * 60 * 60 * 1000;
const premiumActive = user => user?.plan === 'premium' && (!user.premiumUntil || new Date(user.premiumUntil).getTime() + PREMIUM_GRACE_MS > Date.now());
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
// Los comandos #setbot* avisan aquí para que la web muestre siempre la configuración real del bot.
global.panelUpdateConfig = (socketId, patch) => {
  const record = data.socketRecords?.[socketId];
  if (!record || record.instance !== 'premium' || record.status === 'deleted') return;
  const { ownerJid, ...config } = patch || {};
  if (ownerJid) record.ownerJid = ownerJid;
  record.config = { ...(record.config || {}), ...config };
  touch(record); save();
};
const PENDING_STATES = new Set(['starting', 'waiting_qr', 'waiting_code']);
const FAILED_STATES = new Set(['error', 'logged_out', 'replaced']);
const PENDING_TTL_MS = 10 * 60 * 1000;
const sessionDir = id => path.resolve('Sessions/Subs', String(id));
const hasCreds = id => fs.existsSync(path.join(sessionDir(id), 'creds.json'));
// Un registro solo ocupa cupo si de verdad está vinculado (o si es una vinculación reciente en curso).
// Así un intento fallido ya no gasta un cupo Premium ni bloquea el mismo número.
const holdsSlot = s => {
  if (!s || s.status === 'deleted' || FAILED_STATES.has(s.status)) return false;
  if (PENDING_STATES.has(s.status)) return Date.now() - Date.parse(s.updatedAt || s.createdAt || 0) < PENDING_TTL_MS;
  return hasCreds(s.id);
};
const ownedRecords = email => Object.values(data.socketRecords || {}).filter(s => s.email === email && s.status !== 'deleted');
const slotRecords = email => ownedRecords(email).filter(holdsSlot);
const touch = record => { record.updatedAt = new Date().toISOString(); };
const removeSessionFiles = id => { try { fs.rmSync(sessionDir(id), { recursive: true, force: true }); } catch (error) { console.error('[socket session]', error.message); } };
// Libera registros fallidos o vencidos de esta cuenta para que no estorben al vincular de nuevo.
const pruneStale = email => {
  let changed = false;
  for (const record of ownedRecords(email)) {
    if (holdsSlot(record)) continue;
    stopSubBot(record.id); removeSessionFiles(record.id); panelSessions.delete(record.id);
    record.status = 'deleted'; record.deletedAt = new Date().toISOString(); changed = true;
  }
  if (changed) save();
};
// Owner del bot: convierte un socket gratuito en Premium por N meses (30 días cada uno). El Premium es de la cuenta del panel dueña del bot.
global.panelGrantSocketPremium = ({ phone, socketId, months }) => {
  data = readDB();
  const digits = String(phone || '').replace(/\D/g, '');
  const record = Object.values(data.socketRecords || {}).find(s => s.status !== 'deleted' && holdsSlot(s) && (s.id === socketId || (digits && (s.phone === digits || String(s.whatsappJid || '').startsWith(digits + '@')))));
  if (!record) return { ok: false, notFound: true, error: 'No encontré ese bot entre los sockets vinculados del panel.' };
  const user = data.users[record.email];
  if (!user) return { ok: false, error: 'La cuenta del panel dueña de ese bot ya no existe.' };
  const wasFree = record.instance !== 'premium';
  let slotsAdded = 0;
  if (wasFree) {
    record.instance = 'premium'; record.config ||= {};
    const premiumCount = slotRecords(record.email).filter(s => s.instance === 'premium').length;
    const slots = Math.max(0, Number(user.premiumBotSlots || 0));
    if (premiumCount > slots) { user.premiumBotSlots = premiumCount; slotsAdded = premiumCount - slots; }
  }
  const base = Math.max(Date.now(), Date.parse(user.premiumUntil || '') || 0);
  user.plan = 'premium';
  user.premiumUntil = new Date(base + months * 30 * 86400000).toISOString();
  touch(record); save();
  const live = liveClient(record.id);
  if (live) { live.panelTier = 'premium'; live.panelConfig = record.config || {}; }
  return { ok: true, phone: record.phone, email: record.email, wasFree, slotsAdded, premiumUntil: user.premiumUntil };
};
const findOwned = (req, res) => {
  data = readDB();
  const record = data.socketRecords?.[req.params.id];
  if (!record || record.email !== req.user.email || record.status === 'deleted') { res.status(404).json({ error: 'Socket no encontrado.' }); return null; }
  return record;
};
const panelOptionsOf = record => ({ socketId: record.id, ownerEmail: record.email, ownerJid: record.ownerJid, tier: record.instance, config: record.instance === 'premium' ? (record.config || {}) : {} });
const BANNER_FILE = /^\/uploads\/[A-Za-z0-9._-]+$/;
const removeLocalBanner = url => { if (BANNER_FILE.test(String(url || ''))) fs.rmSync(path.join(UPLOAD_DIR, path.basename(url)), { force: true }); };
app.post('/api/sockets/start', requireAuth, async (req, res) => {
  let socketId = null;
  try {
    const { instance = 'free', phone, method = 'qr', ownerPhone, name, currency, prefix } = req.body || {};
    const user = data.users[req.user.email];
    const lastSubAttempt = Number(user?.panelSubLastAttemptAt || 0);
    const cooldownLeft = 120000 - (Date.now() - lastSubAttempt);
    if (cooldownLeft > 0) {
      const minutes = Math.floor(cooldownLeft / 60000);
      const seconds = Math.ceil((cooldownLeft % 60000) / 1000);
      return res.status(429).json({ error: `Debes esperar ${minutes ? minutes + ' minuto(s) y ' : ''}${seconds} segundo(s) antes de volver a vincular un Sub-Bot.`, retryAfterMs: cooldownLeft });
    }
    const isPremium = premiumActive(user);
    if (!['free', 'premium'].includes(instance)) return res.status(400).json({ error: 'Instancia inválida.' });
    if (instance === 'premium' && !isPremium) return res.status(403).json({ error: 'Necesitas un plan Premium activo.' });
    if (method !== 'qr' && method !== 'code') return res.status(400).json({ error: 'Método de vinculación inválido.' });
    const phoneNumber = normalizePhone(phone);
    const ownerJid = normalizePhone(ownerPhone);
    if (phoneNumber.length < 8 || phoneNumber.length > 15) return res.status(400).json({ error: 'Introduce un número internacional válido.' });
    if (ownerJid && (ownerJid.length < 8 || ownerJid.length > 15)) return res.status(400).json({ error: 'Número de Owner inválido.' });
    pruneStale(req.user.email);
    const owned = slotRecords(req.user.email);
    const freeCount = owned.filter(s => s.instance === 'free').length;
    const premiumCount = owned.filter(s => s.instance === 'premium').length;
    const premiumSlots = Math.max(0, Number(user?.premiumBotSlots || 0));
    if (instance === 'free' && freeCount >= 3) return res.status(403).json({ error: 'Has alcanzado el límite de 3 sockets gratuitos.' });
    if (instance === 'premium' && premiumCount >= premiumSlots) return res.status(403).json({ error: 'No tienes cupos Premium disponibles. Canjea otro token Premium para añadir un bot.' });
    if (owned.some(s => s.phone === phoneNumber)) return res.status(409).json({ error: 'Ese número ya está registrado en tu cuenta.' });
    // Same 2-minute retry interval used by the #code / #qr command.
    data.users[req.user.email].panelSubLastAttemptAt = Date.now();
    save();
    socketId = crypto.randomUUID();
    const record = { id: socketId, email: req.user.email, phone: phoneNumber, ownerJid: ownerJid ? ownerJid + '@s.whatsapp.net' : null, instance, method, status: 'starting', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), config: instance === 'premium' ? { name: String(name || '').replace(/\s+/g, '').slice(0, 24), currency: String(currency || '¥enes').trim().slice(0, 16), prefix: String(prefix || '#').trim().slice(0, 12) } : {} };
    data.socketRecords ||= {};
    data.socketRecords[socketId] = record;
    save();
    const state = { status: 'starting', qrDataUrl: null, pairingCode: null, error: null };
    panelSessions.set(socketId, state);
    const onPairing = async event => {
      if (event.error) { state.status = 'error'; state.error = event.error; }
      else if (event.method === 'qr') { state.status = 'waiting_qr'; state.qrDataUrl = await QRCode.toDataURL(event.qr, { width: 320, margin: 2 }); }
      else { state.status = 'waiting_code'; state.pairingCode = event.code; }
    };
    const client = await startSubBot(null, null, '', method === 'code', phoneNumber, '', false, { socketId, ownerEmail: req.user.email, ownerJid: record.ownerJid, tier: instance, config: record.config, onPairing });
    state.client = client;
    res.json({ socketId, status: state.status, message: 'Solicitud de vinculación iniciada.' });
  } catch (error) {
    console.error('[panel socket start]', error?.stack || error);
    if (socketId) {
      try { global.stopSubBot?.(socketId); } catch {}
      try { fs.rmSync(path.resolve('Sessions/Subs', socketId), { recursive: true, force: true }); } catch (cleanupError) { console.error('[panel socket cleanup]', cleanupError?.message || cleanupError); }
      if (data.socketRecords?.[socketId]) { data.socketRecords[socketId].status = 'deleted'; data.socketRecords[socketId].deletedAt = new Date().toISOString(); }
      panelSessions.delete(socketId);
      save();
    }
    res.status(500).json({ error: 'No se pudo iniciar la vinculación. Se eliminaron los datos temporales; puedes intentarlo de nuevo.' });
  }
});
app.get('/api/sockets/:id/status', requireAuth, (req, res) => {
  const record = data.socketRecords?.[req.params.id];
  if (!record || record.email !== req.user.email) return res.status(404).json({ error: 'Socket no encontrado.' });
  const state = panelSessions.get(req.params.id) || {};
  const client = (global.conns || []).find(c => c.panelSocketId === req.params.id);
  if (client?.isInit) { record.status = 'online'; state.status = 'online'; record.whatsappJid = client.userId + '@s.whatsapp.net'; }
  else if (record.status === 'online') { record.status = 'disconnected'; state.status = 'disconnected'; state.qrDataUrl = null; state.pairingCode = null; }
  save();
  res.json({ id: record.id, status: state.status || record.status, qrDataUrl: state.qrDataUrl || null, pairingCode: state.pairingCode || null, error: state.error || null, phone: record.phone, instance: record.instance });
});
const liveClient = id => (global.conns || []).find(c => c.panelSocketId === id);
const describeSocket = (s, user) => {
  const client = liveClient(s.id);
  const state = panelSessions.get(s.id);
  let status = client?.isInit ? 'online' : (s.status === 'stopped' ? 'stopped' : (state?.status && state.status !== 'online' ? state.status : (s.status === 'online' ? 'disconnected' : s.status)));
  const premium = s.instance === 'premium';
  const canCustomize = premium && premiumActive(user);
  return {
    id: s.id, phone: s.phone, instance: s.instance, status, createdAt: s.createdAt,
    whatsappJid: s.whatsappJid || null, ownerJid: s.ownerJid || null,
    holdsSlot: holdsSlot(s), canCustomize,
    premiumExpired: premium && !canCustomize,
    config: premium ? { ...(s.config || {}), bannerUrl: absoluteUpload(s.config?.banner) } : undefined
  };
};
app.get('/api/sockets', requireAuth, (req, res) => {
  data = readDB();
  const user = data.users[req.user.email];
  const sockets = ownedRecords(req.user.email).map(s => describeSocket(s, user));
  const counted = sockets.filter(s => s.holdsSlot);
  const premiumBots = counted.filter(s => s.instance === 'premium').length;
  const premiumSlots = Math.max(0, Number(user?.premiumBotSlots || 0));
  res.json({ sockets, stats: { connectedBots: sockets.filter(s => s.status === 'online').length, premiumBots, premiumSlots, availablePremiumSlots: Math.max(0, premiumSlots - premiumBots), freeBots: counted.filter(s => s.instance === 'free').length } });
});

// Apagar: detiene la conexión pero conserva la sesión, así se puede encender otra vez sin volver a vincular.
app.post('/api/sockets/:id/stop', requireAuth, (req, res) => {
  const record = findOwned(req, res); if (!record) return;
  stopSubBot(record.id);
  record.status = 'stopped'; record.stoppedAt = new Date().toISOString(); touch(record); save();
  const state = panelSessions.get(record.id);
  if (state) { state.status = 'stopped'; state.qrDataUrl = null; state.pairingCode = null; }
  res.json({ ok: true, status: 'stopped' });
});
app.post('/api/sockets/:id/start', requireAuth, async (req, res) => {
  const record = findOwned(req, res); if (!record) return;
  try {
    if (liveClient(record.id)?.isInit) return res.json({ ok: true, status: 'online' });
    if (!hasCreds(record.id)) return res.status(409).json({ error: 'La sesión de este bot ya no está vinculada. Quítalo y vincúlalo de nuevo.' });
    record.status = 'starting'; delete record.stoppedAt; touch(record); save();
    panelSessions.set(record.id, { status: 'starting', qrDataUrl: null, pairingCode: null, error: null });
    await startSubBot(null, null, '', false, record.id, '', false, panelOptionsOf(record));
    res.json({ ok: true, status: 'starting' });
  } catch (error) {
    console.error('[panel socket start]', error?.stack || error);
    record.status = 'error'; save();
    res.status(500).json({ error: 'No se pudo encender el bot. Revisa los logs del servidor.' });
  }
});

// Cierra la sesión en WhatsApp (quita el dispositivo vinculado). Si el bot está apagado lo enciende un momento para poder hacerlo.
async function logoutFromWhatsApp(record) {
  let client = liveClient(record.id);
  if (!client?.isInit && hasCreds(record.id)) {
    try {
      client = await startSubBot(null, null, '', false, record.id, '', false, panelOptionsOf(record));
      const limit = Date.now() + 20000;
      while (client && !client.isInit && !client.ended && Date.now() < limit) await sleep(500);
    } catch (error) { console.error('[socket unlink connect]', error?.message || error); }
  }
  if (!client?.isInit) return false;
  try { await Promise.race([client.logout(), sleep(8000).then(() => { throw new Error('tiempo agotado'); })]); return true; }
  catch (error) { console.error('[socket unlink logout]', error?.message || error); return false; }
}
const unlinkSocket = async (req, res) => {
  const record = findOwned(req, res); if (!record) return;
  const wasLinked = hasCreds(record.id) && !FAILED_STATES.has(record.status);
  record.status = 'deleted'; record.deletedAt = new Date().toISOString(); touch(record); save(); // antes del logout: así el cierre no lo marca como "logged_out"
  const loggedOut = wasLinked ? await logoutFromWhatsApp(record) : false;
  stopSubBot(record.id);
  const client = liveClient(record.id);
  if (client) { try { client.end?.(new Error('Socket desvinculado desde el panel')); } catch {} global.conns = (global.conns || []).filter(c => c.panelSocketId !== record.id); }
  setTimeout(() => removeSessionFiles(record.id), 1500);
  removeLocalBanner(record.config?.banner);
  panelSessions.delete(record.id);
  res.json({ ok: true, loggedOut, message: loggedOut || !wasLinked ? 'Bot desvinculado.' : 'Se eliminó el bot, pero no se pudo contactar a WhatsApp. Quita el dispositivo en WhatsApp → Dispositivos vinculados.' });
};
app.post('/api/sockets/:id/unlink', requireAuth, unlinkSocket);
app.delete('/api/sockets/:id', requireAuth, unlinkSocket);
// Personalización: solo bots Premium con suscripción activa. Los sockets gratuitos no pueden cambiar nada de esto.
const requireCustomizable = (req, res, record) => {
  if (record.instance !== 'premium') { res.status(403).json({ error: 'Los sockets gratuitos no se pueden personalizar. Crea un bot Premium para editar su banner, moneda y prefijo.' }); return false; }
  if (!premiumActive(data.users[req.user.email])) { res.status(403).json({ error: 'Tu suscripción Premium venció. Renueva para volver a personalizar este bot.' }); return false; }
  return true;
};
app.put('/api/sockets/:id/config', requireAuth, (req, res) => {
  const record = findOwned(req, res); if (!record) return;
  if (!requireCustomizable(req, res, record)) return;
  const { name, longName, currency, prefix, banner, ownerPhone, link } = req.body || {};
  const config = { ...(record.config || {}) };
  if (name !== undefined) {
    const short = String(name).replace(/\s+/g, '').slice(0, 24);
    if (!short) return res.status(400).json({ error: 'Escribe un nombre para el bot (sin espacios).' });
    config.name = short;
  }
  if (longName !== undefined) config.longName = String(longName).trim().slice(0, 40);
  if (currency !== undefined) {
    const value = String(currency).trim().slice(0, 16);
    if (!value) return res.status(400).json({ error: 'Escribe el nombre de la moneda.' });
    config.currency = value;
  }
  if (prefix !== undefined) {
    const value = String(prefix).trim().slice(0, 12);
    if (parsePrefix(value) === null) return res.status(400).json({ error: 'Prefijo inválido: usa símbolos o emojis (máximo 6), o escribe "noprefix" / "reset".' });
    config.prefix = value; config.prefixSource = 'web';
  }
  if (link !== undefined) {
    const value = String(link).trim();
    if (value && (!/^https?:\/\/[^\s<>]+$/i.test(value) || value.length > 300)) return res.status(400).json({ error: 'El enlace debe empezar por http:// o https://.' });
    config.link = value;
  }
  if (banner !== undefined) {
    const value = String(banner).trim();
    if (value && BANNER_FILE.test(value)) { if (!fs.existsSync(path.join(UPLOAD_DIR, path.basename(value)))) return res.status(400).json({ error: 'La imagen del banner ya no existe en el servidor. Súbela de nuevo.' }); }
    else if (value && (!/^https?:\/\/[^\s<>]+$/i.test(value) || value.length > 500)) return res.status(400).json({ error: 'Banner inválido: sube una imagen o pega un enlace http(s).' });
    if (config.banner !== value) removeLocalBanner(config.banner);
    config.banner = value;
  }
  if (ownerPhone !== undefined && String(ownerPhone).trim() !== '') {
    const owner = normalizePhone(ownerPhone);
    if (owner.length < 8 || owner.length > 15) return res.status(400).json({ error: 'Número de Owner inválido.' });
    record.ownerJid = owner + '@s.whatsapp.net';
  }
  record.config = config; touch(record);
  const client = liveClient(record.id);
  let applied = false;
  if (client?.isInit && client.user?.id) {
    const jid = client.user.id.split(':')[0] + '@s.whatsapp.net';
    if (record.ownerJid) db.updateSettings(jid, 'owner', record.ownerJid);
    for (const [key, value] of Object.entries(settingsFromConfig(config))) db.updateSettings(jid, key, value);
    client.panelConfig = config; client.panelOwnerJid = record.ownerJid; applied = true;
  }
  save();
  res.json({ ok: true, applied, config: { ...config, bannerUrl: absoluteUpload(config.banner) }, message: applied ? 'Cambios guardados y aplicados al bot.' : 'Cambios guardados. Se aplicarán cuando el bot se encienda.' });
});
app.post('/api/sockets/:id/banner', requireAuth, upload.single('image'), (req, res) => {
  const discard = () => { if (req.file) fs.rmSync(req.file.path, { force: true }); };
  data = readDB();
  const record = data.socketRecords?.[req.params.id];
  if (!record || record.email !== req.user.email || record.status === 'deleted') { discard(); return res.status(404).json({ error: 'Socket no encontrado.' }); }
  if (!requireCustomizable(req, res, record)) { discard(); return; }
  if (!req.file) return res.status(400).json({ error: 'Sube una imagen PNG, JPG, WEBP o GIF de máximo 5 MB.' });
  const localUrl = '/uploads/' + req.file.filename;
  res.json({ ok: true, url: localUrl, absoluteUrl: absoluteUpload(localUrl) || publicBaseUrl(req) + localUrl });
});

/* legacy socket listing replaced by account-scoped panel records */
app.get('/api/sockets-legacy', requireAuth, (req, res) => {
  const sockets = (global.conns || []).map(c => ({ id: c.userId || c.user?.id || 'unknown', status: c.isInit ? 'online' : 'connecting', premium: Boolean(data.users[req.user.email]?.plan === 'premium') }));
  res.json({ sockets });
});
app.get('/api/admin/overview', requireAuth, requireAdmin, (_req, res) => { data = readDB(); return res.json({ users: Object.values(data.users).map(u => { const premiumBots = slotRecords(u.email).filter(s => s.instance === 'premium').length; const premiumSlots = Math.max(0, Number(u.premiumBotSlots || 0)); return { email: u.email, name: u.name, plan: u.plan, tokens: u.tokens || 0, premiumSlots, premiumBots, availablePremiumSlots: Math.max(0, premiumSlots - premiumBots), lastLogin: u.lastLogin }; }), tokens: Object.values(data.tokens).map(t => ({ code: t.code, status: t.usedBy ? 'used' : 'available', usedBy: t.usedBy || null, durationDays: t.durationDays || 30, createdAt: t.createdAt })), payments: data.payments, paypal: { mode: data.settings.paypalMode, clientId: data.settings.paypalClientId, clientSecretConfigured: Boolean(data.settings.paypalClientSecret), currency: data.settings.currency, prices: data.settings.prices } }); });
app.put('/api/admin/paypal', requireAuth, requireAdmin, (req, res) => {
  const { mode, clientId, clientSecret, currency, prices } = req.body || {};
  if (!['sandbox', 'live'].includes(mode)) return res.status(400).json({ error: 'Modo PayPal inválido.' });
  if (clientId !== undefined) data.settings.paypalClientId = String(clientId).trim();
  if (clientSecret) data.settings.paypalClientSecret = String(clientSecret).trim();
  data.settings.paypalMode = mode;
  if (currency) data.settings.currency = String(currency).toUpperCase().slice(0, 3);
  if (prices && typeof prices === 'object') for (const k of ['month', 'twoMonths', 'year']) if (prices[k] !== undefined && Number(prices[k]) > 0) data.settings.prices[k] = String(Number(prices[k]).toFixed(2));
  save(); res.json({ ok: true, clientSecretConfigured: Boolean(data.settings.paypalClientSecret) });
});
app.post('/api/admin/tokens', requireAuth, requireAdmin, (req, res) => {
  const count = Math.min(50, Math.max(1, Number(req.body?.count) || 1));
  const unit = UNIT_MS[String(req.body?.unit || 'month')] ? String(req.body?.unit || 'month') : 'month';
  const amount = Math.max(1, Number(req.body?.amount ?? req.body?.durationMonths) || 1);
  const durationMs = Math.min(MAX_TOKEN_MS, Math.round(amount * UNIT_MS[unit]));
  const generated = [];
  for (let i = 0; i < count; i++) generated.push(makeToken(durationMs, req.user.email));
  save(); res.json({ tokens: generated, label: durationLabel(durationMs) });
});
const tokenAttempts = new Map();
// Límite propio para verificar/canjear códigos (por cuenta e IP), separado del de inicio de sesión.
const throttleTokens = (req, res, next) => {
  const key = (req.user?.email || '') + '|' + (req.ip || ''); const now = Date.now();
  let entry = tokenAttempts.get(key);
  if (!entry || now > entry.reset) entry = { count: 0, reset: now + 300000 };
  entry.count++; tokenAttempts.set(key, entry);
  if (entry.count > 40) return res.status(429).json({ error: 'Demasiados intentos con códigos. Espera unos minutos.' });
  next();
};
const uid = () => crypto.randomBytes(6).toString('hex');
const clip = (value, max) => String(value ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
function pushNotification(user, { title, body, token = null }) {
  user.notifications ||= [];
  user.notifications.unshift({ id: uid(), title: clip(title, 120), body: clip(body, 1000), token, createdAt: new Date().toISOString() });
  user.notifications = user.notifications.slice(0, 50);
}
// ===== Duración de tokens (horas, días, semanas, meses, años) =====
const UNIT_MS = { hour: 3600000, day: 86400000, week: 7 * 86400000, month: 30 * 86400000, year: 365 * 86400000 };
const MAX_TOKEN_MS = 5 * 365 * 86400000;
const tokenMs = t => (Number(t?.durationMs) > 0 ? Number(t.durationMs) : Number(t?.durationDays || 30) * 86400000);
const durationLabel = ms => {
  const h = ms / 3600000, d = ms / 86400000;
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  if (h < 24) return plural(Math.max(1, Math.round(h)), 'hora', 'horas');
  if (ms % UNIT_MS.year === 0) return plural(ms / UNIT_MS.year, 'año', 'años');
  if (ms % UNIT_MS.month === 0) return plural(ms / UNIT_MS.month, 'mes', 'meses');
  if (d < 60) return plural(Math.round(d), 'día', 'días');
  if (d < 730) return plural(Math.round(d / 30), 'mes', 'meses');
  return (d / 365).toFixed(1).replace(/\.0$/, '') + ' años';
};
const makeToken = (ms, createdBy) => {
  const code = 'NEKO-' + crypto.randomBytes(12).toString('hex').toUpperCase();
  data.tokens[code] = { code, durationMs: ms, durationDays: Math.max(1, Math.round(ms / 86400000)), createdAt: new Date().toISOString(), createdBy, usedBy: null };
  return code;
};
// Reservas de token mientras alguien vincula con #codeprem: el token se gasta solo cuando el bot conecta.
const tokenReservations = new Map();
const RESERVE_MS = 15 * 60000;
// API compartida con los comandos de WhatsApp (#tokenpremium, #premium, #codeprem): usa siempre los datos frescos del panel.
global.panelTokens = {
  maxMs: MAX_TOKEN_MS,
  label: durationLabel,
  create({ ms, count = 1, createdBy = 'owner' }) {
    data = readDB();
    ms = Math.min(MAX_TOKEN_MS, Math.max(UNIT_MS.hour, Math.round(Number(ms) || 0)));
    const codes = [];
    for (let i = 0; i < Math.min(50, Math.max(1, count)); i++) codes.push(makeToken(ms, createdBy));
    save();
    return { codes, ms, label: durationLabel(ms) };
  },
  reserve(rawCode, phone) {
    data = readDB();
    const code = String(rawCode || '').trim().toUpperCase();
    const token = data.tokens?.[code];
    if (!token) return { ok: false, error: 'Token inválido.' };
    if (token.usedBy) return { ok: false, error: 'Ese token ya fue utilizado.' };
    const held = tokenReservations.get(code);
    if (held && held.until > Date.now() && held.phone !== phone) return { ok: false, error: 'Ese token se está usando para vincular otro número. Inténtalo en unos minutos.' };
    tokenReservations.set(code, { phone, until: Date.now() + RESERVE_MS });
    const ms = tokenMs(token);
    return { ok: true, ms, label: durationLabel(ms) };
  },
  release(rawCode, phone) {
    const code = String(rawCode || '').trim().toUpperCase();
    if (tokenReservations.get(code)?.phone === phone) tokenReservations.delete(code);
  },
  // Gasta el token (una sola vez). Si lo reservó otro número, no se puede gastar.
  consume(rawCode, who, phone = who) {
    data = readDB();
    const code = String(rawCode || '').trim().toUpperCase();
    const token = data.tokens?.[code];
    if (!token) return { ok: false, error: 'Token inválido.' };
    if (token.usedBy) return { ok: false, error: 'Ese token ya fue utilizado.' };
    const held = tokenReservations.get(code);
    if (held && held.until > Date.now() && held.phone !== phone) return { ok: false, error: 'Ese token está reservado para otro número.' };
    token.usedBy = 'wa:' + who; token.usedAt = new Date().toISOString();
    tokenReservations.delete(code);
    save();
    const ms = tokenMs(token);
    return { ok: true, ms, label: durationLabel(ms) };
  },
};
// Canjea un token Premium: suma duración y un cupo de bot Premium a la cuenta.
function redeemToken(email, rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  const token = data.tokens[code];
  const user = data.users[email];
  if (!user || !token || token.usedBy) return { error: 'Token inválido o ya utilizado.' };
  token.usedBy = email; token.usedAt = new Date().toISOString();
  const previous = Date.parse(user.premiumUntil || '') || 0;
  user.plan = 'premium';
  user.premiumUntil = new Date(Math.max(Date.now(), previous) + tokenMs(token)).toISOString();
  user.premiumBotSlots = Math.max(0, Number(user.premiumBotSlots || 0)) + Math.max(1, Number(token.botSlots || 1));
  const premiumBots = slotRecords(email).filter(s => s.instance === 'premium').length;
  save();
  return { ok: true, plan: user.plan, premiumUntil: user.premiumUntil, premiumBotSlots: user.premiumBotSlots, premiumBots, availablePremiumSlots: Math.max(0, user.premiumBotSlots - premiumBots) };
}
app.post('/api/tokens/redeem', requireAuth, throttleTokens, (req, res) => {
  data = readDB();
  const result = redeemToken(req.user.email, req.body?.token);
  if (result.error) return res.status(400).json({ error: result.error });
  res.json(result);
});
// Verificación en vivo del paso "Verifica tu token" (no consume el token).
app.get('/api/tokens/check', requireAuth, throttleTokens, (req, res) => {
  data = readDB();
  const code = String(req.query.code || '').trim().toUpperCase();
  const token = code.length >= 8 ? data.tokens[code] : null;
  if (!token) return res.json({ valid: false, reason: 'Ese token no existe.' });
  if (token.usedBy) return res.json({ valid: false, reason: 'Ese token ya fue utilizado.' });
  res.json({ valid: true, months: Math.max(1, Math.round(tokenMs(token) / UNIT_MS.month)), label: durationLabel(tokenMs(token)) });
});

// ---- Avisos (los publica el admin) y campanita ----
const ANN_KINDS = new Set(['aviso', 'novedad', 'importante', 'mantenimiento']);
app.get('/api/notifications', requireAuth, (req, res) => {
  data = readDB();
  const user = data.users[req.user.email] || {};
  const dismissed = new Set(user.dismissedAnnouncements || []);
  const announcements = (data.announcements || []).slice().sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 30)
    .map(a => ({ id: a.id, kind: a.kind, title: a.title, body: a.body, createdAt: a.createdAt, dismissed: dismissed.has(a.id) }));
  const notifications = (user.notifications || []).map(n => ({ id: n.id, title: n.title, body: n.body, token: n.token || null, createdAt: n.createdAt }));
  res.json({ announcements, notifications, unread: announcements.filter(a => !a.dismissed).length + notifications.length });
});
app.post('/api/notifications/clear', requireAuth, (req, res) => {
  data = readDB();
  const user = data.users[req.user.email]; if (!user) return res.status(404).json({ error: 'Cuenta no encontrada.' });
  user.dismissedAnnouncements = (data.announcements || []).map(a => a.id);
  user.notifications = [];
  save(); res.json({ ok: true });
});
app.delete('/api/notifications/:id', requireAuth, (req, res) => {
  data = readDB();
  const user = data.users[req.user.email]; if (!user) return res.status(404).json({ error: 'Cuenta no encontrada.' });
  const before = (user.notifications || []).length;
  user.notifications = (user.notifications || []).filter(n => n.id !== req.params.id);
  if (user.notifications.length === before && (data.announcements || []).some(a => a.id === req.params.id)) user.dismissedAnnouncements = [...new Set([...(user.dismissedAnnouncements || []), req.params.id])];
  save(); res.json({ ok: true });
});
const readAnnouncement = body => {
  const title = clip(body?.title, 120), text = clip(body?.body, 4000), kind = String(body?.kind || 'aviso').toLowerCase();
  if (!title) return { error: 'Escribe el título del aviso.' };
  if (!text) return { error: 'Escribe el texto del aviso.' };
  return { title, body: text, kind: ANN_KINDS.has(kind) ? kind : 'aviso' };
};
app.get('/api/admin/content', requireAuth, requireAdmin, (_req, res) => {
  data = readDB();
  res.json({
    announcements: (data.announcements || []).slice().sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    gifts: Object.values(data.gifts || {}).map(g => ({ code: g.code, type: g.type, months: g.months || null, percent: g.percent || null, maxUses: g.maxUses, uses: (g.usedBy || []).length, createdAt: g.createdAt }))
  });
});
app.post('/api/admin/announcements', requireAuth, requireAdmin, (req, res) => {
  data = readDB();
  const parsed = readAnnouncement(req.body); if (parsed.error) return res.status(400).json({ error: parsed.error });
  data.announcements ||= [];
  const item = { id: uid(), ...parsed, createdAt: new Date().toISOString(), createdBy: req.user.email };
  data.announcements.unshift(item);
  data.announcements = data.announcements.slice(0, 100);
  save(); res.json({ ok: true, announcement: item });
});
app.put('/api/admin/announcements/:id', requireAuth, requireAdmin, (req, res) => {
  data = readDB();
  const item = (data.announcements || []).find(a => a.id === req.params.id); if (!item) return res.status(404).json({ error: 'Aviso no encontrado.' });
  const parsed = readAnnouncement(req.body); if (parsed.error) return res.status(400).json({ error: parsed.error });
  Object.assign(item, parsed, { editedAt: new Date().toISOString() });
  save(); res.json({ ok: true, announcement: item });
});
app.delete('/api/admin/announcements/:id', requireAuth, requireAdmin, (req, res) => {
  data = readDB();
  const before = (data.announcements || []).length;
  data.announcements = (data.announcements || []).filter(a => a.id !== req.params.id);
  if (data.announcements.length === before) return res.status(404).json({ error: 'Aviso no encontrado.' });
  save(); res.json({ ok: true });
});

// ---- Códigos de regalo: dan un token Premium (llega a la campanita) o un descuento para la tienda ----
app.post('/api/admin/gifts', requireAuth, requireAdmin, (req, res) => {
  data = readDB();
  data.gifts ||= {};
  const type = String(req.body?.type || '');
  if (!['token', 'discount'].includes(type)) return res.status(400).json({ error: 'Elige si el código da un token Premium o un descuento.' });
  const gift = { type, maxUses: Math.min(1000, Math.max(1, Math.floor(Number(req.body?.maxUses) || 1))), usedBy: [], createdAt: new Date().toISOString(), createdBy: req.user.email };
  if (type === 'token') {
    gift.months = Math.min(24, Math.max(1, Math.floor(Number(req.body?.months) || 1)));
  } else {
    gift.percent = Math.min(90, Math.floor(Number(req.body?.percent) || 0));
    if (gift.percent < 1) return res.status(400).json({ error: 'El descuento debe estar entre 1% y 90%.' });
  }
  const custom = String(req.body?.code || '').trim().toUpperCase();
  if (custom && !/^[A-Z0-9_-]{4,32}$/.test(custom)) return res.status(400).json({ error: 'El código solo puede tener letras, números, guion y guion bajo (4 a 32).' });
  const code = custom || 'GIFT-' + crypto.randomBytes(5).toString('hex').toUpperCase();
  if (data.gifts[code] || data.tokens[code]) return res.status(409).json({ error: 'Ese código ya existe.' });
  data.gifts[code] = { code, ...gift };
  save(); res.json({ ok: true, code });
});
app.delete('/api/admin/gifts/:code', requireAuth, requireAdmin, (req, res) => {
  data = readDB();
  const code = String(req.params.code || '').toUpperCase();
  if (!data.gifts?.[code]) return res.status(404).json({ error: 'Código no encontrado.' });
  delete data.gifts[code]; save(); res.json({ ok: true });
});
app.post('/api/gifts/redeem', requireAuth, throttleTokens, (req, res) => {
  data = readDB();
  const email = req.user.email, user = data.users[email];
  const code = String(req.body?.code || '').trim().toUpperCase();
  if (!user || !code) return res.status(400).json({ error: 'Escribe un código.' });
  const onlyDiscount = req.body?.only === 'discount'; // la Tienda solo aplica descuentos
  const gift = data.gifts?.[code];
  if (!gift) {
    if (onlyDiscount && data.tokens[code]) return res.status(400).json({ error: 'Eso es un token Premium, no un código de descuento. Úsalo en el paso 4 al vincular tu bot o con #codeprem.' });
    // Atajo: si es un token Premium normal, se canjea directamente.
    if (data.tokens[code]) {
      const result = redeemToken(email, code);
      return result.error ? res.status(400).json({ error: result.error }) : res.json({ ...result, type: 'premium', message: '✓ Premium activo hasta ' + new Date(result.premiumUntil).toLocaleDateString('es') + '.' });
    }
    return res.status(400).json({ error: 'Código inválido.' });
  }
  if (onlyDiscount && gift.type !== 'discount') return res.status(400).json({ error: 'Ese código no es de descuento. Canjéalo en Perfil → ¿Tienes un código de regalo?' });
  if ((gift.usedBy || []).includes(email)) return res.status(400).json({ error: 'Ya canjeaste este código.' });
  if ((gift.usedBy || []).length >= gift.maxUses) return res.status(400).json({ error: 'Este código ya alcanzó su límite de usos.' });
  gift.usedBy = [...(gift.usedBy || []), email];
  if (gift.type === 'token') {
    const tokenCode = 'NEKO-' + crypto.randomBytes(12).toString('hex').toUpperCase();
    data.tokens[tokenCode] = { code: tokenCode, durationDays: gift.months * 30, createdAt: new Date().toISOString(), createdBy: 'gift:' + code, usedBy: null };
    pushNotification(user, { title: '🎁 Tu token Premium', body: 'Canjeaste el código ' + code + '. Aquí está tu token Premium de ' + gift.months + ' mes(es). Úsalo en el paso “Verifica tu token” al vincular un bot Premium.', token: tokenCode });
    save();
    return res.json({ ok: true, type: 'token', months: gift.months, message: '🎁 Tu token Premium llegó a la campanita 🔔.' });
  }
  if (!user.discount || Number(user.discount.percent) < gift.percent) user.discount = { percent: gift.percent, code, grantedAt: new Date().toISOString() };
  pushNotification(user, { title: '🎁 Descuento activado', body: 'Tienes ' + user.discount.percent + '% de descuento en tu próxima compra de la Tienda. Se aplica solo al pagar.' });
  save();
  res.json({ ok: true, type: 'discount', percent: user.discount.percent, message: '🎁 Descuento del ' + user.discount.percent + '% activado para tu próxima compra.' });
});

async function paypalAccessToken() {
  const { paypalMode, paypalClientId, paypalClientSecret } = data.settings;
  if (!paypalClientId || !paypalClientSecret) throw new Error('El administrador debe configurar las credenciales de PayPal.');
  const origin = paypalMode === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
  const auth = Buffer.from(paypalClientId + ':' + paypalClientSecret).toString('base64');
  const response = await fetch(origin + '/v1/oauth2/token', { method: 'POST', headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' });
  const result = await response.json();
  if (!response.ok || !result.access_token) throw new Error('No se pudo autenticar con PayPal.');
  return { token: result.access_token, origin };
}
app.post('/api/paypal/create-order', requireAuth, async (req, res) => {
  try {
    data = readDB();
    const plan = String(req.body?.plan || '');
    const plans = { month: 30, twoMonths: 60, year: 365 };
    const listPrice = data.settings.prices?.[plan];
    if (!plans[plan] || !listPrice || Number(listPrice) <= 0) return res.status(400).json({ error: 'Plan inválido.' });
    const discountPercent = storeInfo(data.users[req.user.email]).discountPercent;
    const amount = discountPercent ? Math.max(0.01, Math.round(Number(listPrice) * (100 - discountPercent)) / 100) : Number(listPrice);
    const BASE_URL = publicBaseUrl(req);
    if (!BASE_URL.startsWith('https://')) return res.status(503).json({ error: 'Configura un dominio público HTTPS en Administración o en el hosting.' });
    const { token, origin } = await paypalAccessToken();
    const response = await fetch(origin + '/v2/checkout/orders', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ intent: 'CAPTURE', purchase_units: [{ reference_id: plan, custom_id: req.user.email, description: 'Nekora Premium - ' + plan, amount: { currency_code: data.settings.currency || 'USD', value: Number(amount).toFixed(2) } }], application_context: { brand_name: 'Nekora', user_action: 'PAY_NOW', return_url: BASE_URL + '/home?paypal_plan=' + encodeURIComponent(plan), cancel_url: BASE_URL + '/home?paypal_cancel=1' } }) });
    const order = await response.json();
    if (!response.ok || !order.id) return res.status(502).json({ error: 'PayPal no pudo crear la orden.' });
    data.payments ||= [];
    data.payments.push({ orderId: order.id, email: req.user.email, plan, amount: Number(amount).toFixed(2), currency: data.settings.currency || 'USD', status: 'created', discountPercent, createdAt: new Date().toISOString() });
    save();
    const approval = order.links?.find(link => link.rel === 'approve')?.href;
    if (!approval) return res.status(502).json({ error: 'PayPal no devolvió el enlace de aprobación.' });
    res.json({ orderId: order.id, approvalUrl: approval });
  } catch (error) { console.error('[PayPal create]', error.message); res.status(502).json({ error: error.message || 'No se pudo iniciar el pago.' }); }
});
app.post('/api/paypal/capture-order', requireAuth, async (req, res) => {
  try {
    data = readDB();
    const orderId = String(req.body?.orderId || '').trim();
    const plan = String(req.body?.plan || '');
    const payment = (data.payments || []).find(item => item.orderId === orderId && item.email === req.user.email && item.plan === plan);
    const durations = { month: 30, twoMonths: 60, year: 365 };
    if (!payment || !durations[plan]) return res.status(404).json({ error: 'Orden de PayPal no encontrada para esta cuenta.' });
    if (payment.status === 'completed') return res.json({ ok: true, token: payment.tokenCode || null, months: payment.months || null, emailed: Boolean(payment.emailedAt) });
    const { token, origin } = await paypalAccessToken();
    const response = await fetch(origin + '/v2/checkout/orders/' + encodeURIComponent(orderId) + '/capture', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: '{}' });
    const result = await response.json();
    const unit = result.purchase_units?.[0];
    const capture = unit?.payments?.captures?.[0];
    if (!response.ok || result.status !== 'COMPLETED' || unit?.custom_id !== req.user.email || capture?.status !== 'COMPLETED' || capture?.amount?.currency_code !== payment.currency || Number(capture?.amount?.value) !== Number(payment.amount)) return res.status(402).json({ error: 'PayPal no confirmó un pago válido.' });
    const user = data.users[req.user.email];
    // La compra genera un token de un solo uso (no activa el plan directamente). Se canjea en el paso 4.
    const tokenCode = 'NEKO-' + crypto.randomBytes(12).toString('hex').toUpperCase();
    const months = Math.round(durations[plan] / 30);
    data.tokens[tokenCode] = { code: tokenCode, durationDays: durations[plan], createdAt: new Date().toISOString(), createdBy: 'purchase:' + orderId, usedBy: null };
    if (payment.discountPercent) delete user.discount; // el descuento es de un solo uso
    payment.status = 'completed'; payment.captureId = capture.id; payment.paidAt = new Date().toISOString();
    payment.tokenCode = tokenCode; payment.months = months;
    pushNotification(user, { title: '🎁 Gracias por tu compra', body: 'Tu pago se confirmó. Aquí está tu token Premium de ' + months + ' mes(es). Úsalo en el paso 4 “Verifica tu token” al vincular un bot.', token: tokenCode });
    save();
    let emailed = false;
    try {
      await sendPurchaseMail({ to: user.email, name: user.username || user.name, token: tokenCode, months, panelUrl: publicBaseUrl(req) });
      emailed = true; payment.emailedAt = new Date().toISOString(); save();
    } catch (mailError) { console.error('[Correo token]', mailError.message); }
    res.json({ ok: true, token: tokenCode, months, emailed });
  } catch (error) { console.error('[PayPal capture]', error.message); res.status(502).json({ error: error.message || 'No se pudo confirmar el pago.' }); }
});

app.get('/api/admin/config-status', requireAuth, requireAdmin, (req, res) => res.json({
  googleConfigured: Boolean(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET),
  smtpConfigured: Boolean(SMTP_USER && SMTP_PASS),
  sessionSecretConfigured: Boolean(SESSION_SECRET),
  paypalConfigured: Boolean(data.settings.paypalClientId && data.settings.paypalClientSecret),
  publicBaseUrl: data.settings.publicBaseUrl || '',
  detectedBaseUrl: publicBaseUrl(req),
  listenHost: HOST,
  listenPort: PORT,
  portSource: process.env.PORT ? 'PORT asignado por el hosting' : process.env.SERVER_PORT ? 'SERVER_PORT asignado por el hosting' : 'Puerto Nekora predeterminado (25747)'
}));
app.put('/api/admin/server', requireAuth, requireAdmin, (req, res) => {
  const url = String(req.body?.publicBaseUrl || '').trim().replace(/\/$/, '');
  if (url && (!/^https:\/\//i.test(url) || url.length > 255 || /[\s<>]/.test(url))) return res.status(400).json({ error: 'Introduce el dominio público completo con HTTPS, sin rutas ni espacios.' });
  data.settings.publicBaseUrl = url;
  save();
  res.json({ ok: true, publicBaseUrl: url, detectedBaseUrl: url || '' , listenPort: PORT, note: 'El puerto de escucha lo asigna el proveedor mediante PORT; cambia ese valor en el hosting y reinicia el servicio.' });
});
app.get('*', (_req, res) => res.sendFile(path.resolve('panel/public/index.html')));
app.listen(PORT, HOST, () => console.log('[PANEL] Nekora disponible en http://' + HOST + ':' + PORT));
