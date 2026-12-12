import fs from 'node:fs';
import path from 'node:path';
import db from '#db';

const file = path.resolve('data/panel-data.json');
function load() {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return { users: {}, tokens: {}, payments: [], settings: {} }; }
}
function save(data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
export default {
  command: ['premium', 'redeempremium'],
  category: 'premium',
  description: 'Canjea un token Premium de un solo uso.',
  run: async ({ msg, args }) => {
    const code = String(args[0] || '').trim().toUpperCase();
    if (!code) return msg.reply('Usa: #premium NEKO-TOKEN');
    const data = load();
    const token = data.tokens?.[code];
    if (!token || token.usedBy) return msg.reply('✖ Token inválido o ya utilizado.');
    const currentUser = db.getUser(msg.sender);
    const previous = Number(currentUser?.premiumUntil || 0);
    const until = Math.max(Date.now(), previous) + Number(token.durationDays || 30) * 86400000;
    token.usedBy = msg.sender;
    token.usedAt = new Date().toISOString();
    await db.updateUser(msg.sender, 'plan', 'premium');
    await db.updateUser(msg.sender, 'premiumUntil', until);
    save(data);
    return msg.reply('✦ *PREMIUM ACTIVADO*\nTu plan vence: *' + new Date(until).toLocaleString('es') + '*');
  }
};
