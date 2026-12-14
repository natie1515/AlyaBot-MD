import fs from 'node:fs';
import path from 'node:path';
import GraphemeSplitter from 'grapheme-splitter';
import db from '#db';

const PANEL_FILE = path.resolve('data/panel-data.json'); // formato anterior
const DB_FILE = path.resolve('database.json');
const GRACE_MS = 24 * 60 * 60 * 1000;
let cache = { at: 0, data: null };

/**
 * Datos del panel (usuarios, tokens, sockets). Ahora viven en database.json → panelData.
 * Dentro del proceso se usa la copia en memoria del panel; si no está, se lee el archivo (con caché corta).
 */
export function readPanelData() {
  if (typeof global.panelDataSnapshot === 'function') {
    try { const live = global.panelDataSnapshot(); if (live) return live; } catch {}
  }
  const now = Date.now();
  if (cache.data && now - cache.at < 5000) return cache.data;
  let panel = null;
  try { panel = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')).panelData || null; } catch {}
  if (!panel) { try { panel = JSON.parse(fs.readFileSync(PANEL_FILE, 'utf8')); } catch {} }
  cache = { at: now, data: panel || { users: {}, socketRecords: {} } };
  return cache.data;
}

/** WhatsApp-side user record (bot database): plan + premiumUntil in milliseconds. */
export function isPremiumBotUser(user) {
  const until = Number(user?.premiumUntil || 0);
  return user?.plan === 'premium' && until + GRACE_MS > Date.now();
}

/** Panel account (by e-mail): plan + premiumUntil as ISO string. */
export function isPremiumPanelAccount(email) {
  if (!email) return false;
  const user = readPanelData().users?.[String(email).toLowerCase()] || readPanelData().users?.[email];
  if (!user || user.plan !== 'premium') return false;
  if (!user.premiumUntil) return true;
  return new Date(user.premiumUntil).getTime() + GRACE_MS > Date.now();
}

/** A socket created as Premium stays Premium only while its owner's subscription is active. */
export function isPremiumSocket(sock) {
  if (sock?.panelTier === 'premium' && isPremiumPanelAccount(sock.panelOwnerEmail)) return true;
  return botGrantedUntil(sock) > Date.now();
}

const botJidOf = (sock) => (sock?.user?.id ? sock.user.id.split(':')[0].split('@')[0] + '@s.whatsapp.net' : null);

/** Premium concedido por un owner con #botpremium a un bot que no está en el panel (se guarda en los ajustes del propio bot). */
export function botGrantedUntil(sock) {
  const jid = botJidOf(sock);
  if (!jid) return 0;
  try { return Number(db.getSettings(jid)?.premiumUntil || 0); } catch { return 0; }
}

/**
 * Plan of the person writing to the bot: 'owner' | 'premium' | 'free'.
 * - owner: global owners of the bot (settings.js)
 * - premium: active Premium token on their WhatsApp number, or owner of an active Premium socket
 * - free: everybody else
 */
export function planOf({ sender, botJid, sock, botSettings, botUser, isGlobalOwner }) {
  if (isGlobalOwner) return 'owner';
  if (isPremiumBotUser(botUser)) return 'premium';
  const ownsSocket = sender === botJid || (botSettings?.owner && botSettings.owner === sender);
  if (ownsSocket && isPremiumSocket(sock)) return 'premium';
  return 'free';
}

export const PLAN_LABEL = { owner: 'Owner', premium: 'Premium', free: 'Gratis' };

/** Base pública del panel (dominio del hosting) para servir banners locales. */
export function publicBase() {
  const configured = readPanelData().settings?.publicBaseUrl || process.env.PANEL_BASE_URL || global.publicUrl || '';
  return String(configured).trim().replace(/\/+$/, '');
}

/** "/uploads/x.png" -> "https://dominio/uploads/x.png". Otras URLs pasan sin cambios. */
export function absoluteUpload(url) {
  const value = String(url || '').trim();
  if (!value.startsWith('/uploads/')) return value;
  const base = publicBase();
  return base ? base + value : value;
}

/** true si el usuario apagó o desvinculó este socket desde el panel (no debe reiniciarse solo). */
export function isSocketStopped(socketId) {
  try {
    let fresh = null;
    if (typeof global.panelDataSnapshot === 'function') fresh = global.panelDataSnapshot();
    if (!fresh) { try { fresh = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')).panelData; } catch {} }
    if (!fresh) fresh = JSON.parse(fs.readFileSync(PANEL_FILE, 'utf8'));
    return ['stopped', 'deleted'].includes(fresh?.socketRecords?.[socketId]?.status);
  } catch { return false; }
}

/** Convierte lo que escribe el usuario en el valor de `prefijo` que entiende el bot. */
export function parsePrefix(input) {
  const value = String(input ?? '').trim();
  if (!value || value.toLowerCase() === 'reset') return ['#', '/'];
  if (value.toLowerCase() === 'noprefix') return 1;
  const list = [];
  for (const ch of new GraphemeSplitter().splitGraphemes(value)) {
    if (/^[a-zA-Z\s]$/.test(ch) || list.includes(ch)) continue;
    list.push(ch);
  }
  return list.length ? list.slice(0, 6) : null;
}

/** Config guardada en el panel -> campos de la base de datos del bot. */
export function settingsFromConfig(cfg = {}) {
  const out = {};
  if (cfg.name) { out.namebot2 = cfg.name; out.namebot = cfg.longName || cfg.name; }
  if (cfg.currency) out.currency = cfg.currency;
  if (cfg.prefix) { const p = parsePrefix(cfg.prefix); if (p !== null) out.prefijo = p; }
  if (cfg.banner !== undefined && cfg.banner !== null) out.banner = absoluteUpload(cfg.banner);
  if (cfg.link !== undefined && cfg.link !== null) out.link = cfg.link;
  return out;
}

/** Los comandos #setbot* reflejan su cambio en la config del panel, para que la web muestre lo real y un reinicio no lo pise. */
export function syncPanelConfig(sock, patch) {
  try { if (sock?.panelSocketId) global.panelUpdateConfig?.(sock.panelSocketId, patch); } catch {}
}

const SUBS_DIR = path.resolve('Sessions/Subs');

/**
 * Busca un bot por su número entre los sockets vivos y las carpetas de Sessions/Subs
 * (incluye los creados con #code / #qr, que no están en el panel).
 * Devuelve { jid, phone, folder, live } o null.
 */
export function findSessionBot(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return null;
  const liveConn = (global.conns || []).find((c) => c.userId === digits || (c.sessionFolder && path.basename(c.sessionFolder) === digits) || String(c.user?.id || '').startsWith(digits + ':') || String(c.user?.id || '').startsWith(digits + '@'));
  if (liveConn?.user?.id) {
    const num = liveConn.user.id.split(':')[0].split('@')[0];
    return { jid: num + '@s.whatsapp.net', phone: num, folder: liveConn.sessionFolder || null, live: true };
  }
  let folders = [];
  try { folders = fs.readdirSync(SUBS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return null; }
  for (const name of folders) {
    try {
      const creds = JSON.parse(fs.readFileSync(path.join(SUBS_DIR, name, 'creds.json'), 'utf8'));
      const num = String(creds?.me?.id || '').split(':')[0].split('@')[0];
      if (name === digits || num === digits) return { jid: (num || name) + '@s.whatsapp.net', phone: num || name, folder: path.join(SUBS_DIR, name), live: false };
    } catch {}
  }
  return null;
}

/** Concede (o suma) meses de Premium a un bot identificado por su jid. Devuelve la fecha final en ms. */
export function grantBotPremiumMs(jid, ms) {
  const current = Number(db.getSettings(jid)?.premiumUntil || 0);
  const until = Math.max(Date.now(), current) + ms;
  db.updateSettings(jid, 'premiumUntil', until);
  return { until, wasActive: current > Date.now() };
}
export function grantBotPremium(jid, months) {
  return grantBotPremiumMs(jid, months * 30 * 86400000);
}
