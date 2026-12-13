import fs from 'node:fs';
import path from 'node:path';
import GraphemeSplitter from 'grapheme-splitter';

const PANEL_FILE = path.resolve('data/panel-data.json');
const GRACE_MS = 24 * 60 * 60 * 1000;
let cache = { at: 0, data: null };

/** Panel database (users, tokens, socket records), cached for a few seconds. */
export function readPanelData() {
  const now = Date.now();
  if (cache.data && now - cache.at < 5000) return cache.data;
  try { cache = { at: now, data: JSON.parse(fs.readFileSync(PANEL_FILE, 'utf8')) }; }
  catch { cache = { at: now, data: { users: {}, socketRecords: {} } }; }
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
  return sock?.panelTier === 'premium' && isPremiumPanelAccount(sock.panelOwnerEmail);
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
    const fresh = JSON.parse(fs.readFileSync(PANEL_FILE, 'utf8'));
    return ['stopped', 'deleted'].includes(fresh.socketRecords?.[socketId]?.status);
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
