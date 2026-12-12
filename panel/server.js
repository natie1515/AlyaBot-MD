import express from 'express';
import { OAuth2Client } from 'google-auth-library';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const app = express();
const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const ADMIN_EMAIL = (process.env.PANEL_ADMIN_EMAIL || 'danivelasco745@gmail.com').toLowerCase();
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const SESSION_SECRET = process.env.SESSION_SECRET;
const BASE_URL = (process.env.PANEL_BASE_URL || '').replace(/\/$/, '');
const oauth = GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET ? new OAuth2Client(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, BASE_URL ? BASE_URL + '/auth/google/callback' : undefined) : null;
const DATA_DIR = path.resolve('data');
const DB_FILE = path.join(DATA_DIR, 'panel-data.json');
fs.mkdirSync(DATA_DIR, { recursive: true });
const readDB = () => {
  try { return JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
  catch { return { users: {}, tokens: {}, payments: [], settings: { paypalMode: process.env.PAYPAL_MODE || 'sandbox', paypalClientId: process.env.PAYPAL_CLIENT_ID || '', paypalClientSecret: process.env.PAYPAL_CLIENT_SECRET || '', currency: process.env.PAYPAL_CURRENCY || 'USD', prices: { month: '2.55', twoMonths: '4.80', year: '27.38' } } }; }
};
let data = readDB();
const save = () => { const tmp = DB_FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 }); fs.renameSync(tmp, DB_FILE); };
const b64 = v => Buffer.from(JSON.stringify(v)).toString('base64url');
const sign = v => crypto.createHmac('sha256', SESSION_SECRET || 'missing-session-secret').update(v).digest('base64url');
const cookie = (res, value) => res.setHeader('Set-Cookie', 'stellar_session=' + value + '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800');
const getSession = req => {
  const raw = (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith('stellar_session='))?.slice(16);
  if (!raw) return null;
  const [payload, signature] = raw.split('.');
  if (!payload || !signature || !SESSION_SECRET) return null;
  const expected = sign(payload);
  const a = Buffer.from(signature), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { const session = JSON.parse(Buffer.from(payload, 'base64url').toString()); return session.exp > Date.now() ? session : null; } catch { return null; }
};
const requireAuth = (req, res, next) => { req.user = getSession(req); if (!req.user) return res.status(401).json({ error: 'Inicia sesión con Google.' }); next(); };
const requireAdmin = (req, res, next) => { if (req.user?.email?.toLowerCase() !== ADMIN_EMAIL) return res.status(403).json({ error: 'Acceso exclusivo de administración.' }); next(); };

app.use(express.json({ limit: '32kb' }));
app.use(express.static(path.resolve('panel/public')));
app.get('/health', (_req, res) => res.json({ ok: true, service: 'AlyaBot Panel', port: PORT }));
app.get('/auth/google', (_req, res) => {
  if (!oauth || !SESSION_SECRET || !BASE_URL) return res.status(503).send('Configura GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SESSION_SECRET y PANEL_BASE_URL.');
  const state = crypto.randomBytes(24).toString('hex');
  const signedState = state + '.' + sign(state);
  res.setHeader('Set-Cookie', 'stellar_oauth=' + signedState + '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600');
  res.redirect(oauth.generateAuthUrl({ access_type: 'online', prompt: 'select_account', scope: ['openid', 'email', 'profile'], state }));
});
app.get('/auth/google/callback', async (req, res) => {
  try {
    const saved = (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith('stellar_oauth='))?.slice(14) || '';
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
    data.users[email].picture = p.picture || data.users[email].picture;
    data.users[email].lastLogin = new Date().toISOString();
    save();
    const payload = b64({ email, exp: Date.now() + 7 * 86400000 });
    cookie(res, payload + '.' + sign(payload));
    res.setHeader('Set-Cookie', ['stellar_session=' + payload + '.' + sign(payload) + '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800', 'stellar_oauth=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0']);
    res.redirect('/home');
  } catch (e) { console.error('[panel oauth]', e.message); res.status(400).send('No se pudo completar el inicio de sesión con Google.'); }
});
app.post('/auth/logout', (_req, res) => { res.setHeader('Set-Cookie', 'stellar_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0'); res.json({ ok: true }); });
app.get('/api/me', requireAuth, (req, res) => {
  const user = data.users[req.user.email];
  res.json({ user: { ...user, isAdmin: req.user.email === ADMIN_EMAIL }, stats: { bots: global.conns?.length || 0, commands: global.comandos?.size || 0, users: Object.keys(data.users).length } });
});
app.get('/api/sockets', requireAuth, (req, res) => {
  const sockets = (global.conns || []).map(c => ({ id: c.userId || c.user?.id || 'unknown', status: c.isInit ? 'online' : 'connecting', premium: Boolean(data.users[req.user.email]?.plan === 'premium') }));
  res.json({ sockets });
});
app.get('/api/admin/overview', requireAuth, requireAdmin, (_req, res) => res.json({ users: Object.values(data.users).map(u => ({ email: u.email, name: u.name, plan: u.plan, tokens: u.tokens || 0, lastLogin: u.lastLogin })), tokens: Object.values(data.tokens).map(t => ({ code: t.code, status: t.usedBy ? 'used' : 'available', usedBy: t.usedBy || null, createdAt: t.createdAt })), payments: data.payments, paypal: { mode: data.settings.paypalMode, clientId: data.settings.paypalClientId, clientSecretConfigured: Boolean(data.settings.paypalClientSecret), currency: data.settings.currency, prices: data.settings.prices } }));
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
  const durationDays = Math.min(3650, Math.max(1, Number(req.body?.durationDays) || 30));
  const generated = [];
  for (let i = 0; i < count; i++) {
    const code = 'ALYA-' + crypto.randomBytes(12).toString('hex').toUpperCase();
    data.tokens[code] = { code, durationDays, createdAt: new Date().toISOString(), createdBy: req.user.email, usedBy: null };
    generated.push(code);
  }
  save(); res.json({ tokens: generated });
});
app.post('/api/tokens/redeem', requireAuth, (req, res) => {
  const code = String(req.body?.token || '').trim().toUpperCase();
  const token = data.tokens[code];
  if (!token || token.usedBy) return res.status(400).json({ error: 'Token inválido o ya utilizado.' });
  token.usedBy = req.user.email; token.usedAt = new Date().toISOString();
  const user = data.users[req.user.email]; user.plan = 'premium'; user.premiumUntil = new Date(Date.now() + token.durationDays * 86400000).toISOString();
  save(); res.json({ ok: true, plan: user.plan, premiumUntil: user.premiumUntil });
});
app.get('/api/admin/config-status', requireAuth, requireAdmin, (_req, res) => res.json({ googleConfigured: Boolean(oauth), sessionSecretConfigured: Boolean(SESSION_SECRET), paypalConfigured: Boolean(data.settings.paypalClientId && data.settings.paypalClientSecret), baseUrlConfigured: Boolean(BASE_URL) }));
app.get('*', (_req, res) => res.sendFile(path.resolve('panel/public/index.html')));
app.listen(PORT, HOST, () => console.log('[PANEL] AlyaBot disponible en http://' + HOST + ':' + PORT));
