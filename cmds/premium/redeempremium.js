import db from '#db';

export default {
  command: ['premium', 'redeempremium'],
  category: 'premium',
  description: 'Canjea un token Premium de un solo uso.',
  run: async ({ msg, args }) => {
    const code = String(args[0] || '').trim().toUpperCase();
    if (!code) return msg.reply('Usa: #premium NEKO-TOKEN');
    const tokens = global.panelTokens;
    if (!tokens) return msg.reply('✖ El panel todavía no está listo. Inténtalo de nuevo en unos segundos.');
    const check = tokens.reserve(code, msg.sender);
    if (!check.ok) return msg.reply('✖ ' + check.error);
    const spent = tokens.consume(code, msg.sender, msg.sender);
    if (!spent.ok) return msg.reply('✖ ' + spent.error);
    const currentUser = await db.getUser(msg.sender);
    const previous = Number(currentUser?.premiumUntil || 0);
    const until = Math.max(Date.now(), previous) + spent.ms;
    await db.updateUser(msg.sender, 'plan', 'premium');
    await db.updateUser(msg.sender, 'premiumUntil', until);
    return msg.reply('✦ *PREMIUM ACTIVADO*\nDuración: *' + spent.label + '*\nTu plan vence: *' + new Date(until).toLocaleString('es') + '*');
  },
};
