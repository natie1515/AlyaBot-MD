import fs from 'node:fs';
import path from 'node:path';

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
