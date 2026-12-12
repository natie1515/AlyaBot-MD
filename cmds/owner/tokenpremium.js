import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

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
  command: ['tokenpremium'],
  category: 'owner',
  isOwner: true,
  description: 'Genera tokens Premium de un solo uso.',
  run: async ({ msg, args }) => {
    const count = Math.min(20, Math.max(1, Number(args[0]) || 1));
    const durationDays = Math.min(3650, Math.max(1, Number(args[1]) || 30));
    const data = load();
    data.tokens ||= {};
    const codes = [];
    for (let i = 0; i < count; i++) {
      const code = 'NEKO-' + crypto.randomBytes(12).toString('hex').toUpperCase();
      data.tokens[code] = { code, durationDays, createdAt: new Date().toISOString(), createdBy: msg.sender, usedBy: null };
      codes.push(code);
    }
    save(data);
    return msg.reply('✦ *TOKENS PREMIUM GENERADOS*\n\n' + codes.map((x, i) => (i + 1) + '. ' + x).join('\n') + '\n\nDuración: *' + durationDays + ' días*\nUsa #redeempremium TOKEN para activar.');
  }
};
