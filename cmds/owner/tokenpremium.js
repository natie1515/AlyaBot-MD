// Genera tokens Premium de un solo uso con la duración que quieras (horas, días, semanas, meses o años).
const UNITS = [
  [/^(h|hr|hrs|hora|horas)$/, 3600000],
  [/^(d|dia|dias|día|días)$/, 86400000],
  [/^(s|sem|semana|semanas)$/, 7 * 86400000],
  [/^(m|mes|meses)$/, 30 * 86400000],
  [/^(a|y|año|años|ano|anos|year|years)$/, 365 * 86400000],
];

/** "12h", "3d", "2 semanas", "1 mes", "1a" → milisegundos (o null si no se entiende). */
export function parseDuration(parts) {
  const m = String(parts.join(' ')).trim().toLowerCase().match(/^(\d+(?:[.,]\d+)?)\s*([a-zñáéíóú]+)/i);
  if (!m) return null;
  const amount = Number(m[1].replace(',', '.'));
  const unit = UNITS.find(([re]) => re.test(m[2]));
  if (!unit || !(amount > 0)) return null;
  return { ms: Math.round(amount * unit[1]), used: m[0] };
}

export default {
  command: ['tokenpremium', 'creartoken', 'maketoken'],
  category: 'owner',
  isOwner: true,
  description: 'Genera tokens Premium de un solo uso por horas, días, semanas, meses o años.',
  run: async ({ msg, args, usedPrefix: prefix = '#', command = 'tokenpremium' }) => {
    const usage = `✦ *Crear tokens Premium*\n\n› *${prefix}${command} <duración> [cantidad]*\n\nUnidades: *h* (horas), *d* (días), *sem* (semanas), *mes* (meses), *a* (años)\n\nEjemplos:\n› *${prefix}${command} 12h* → 1 token de 12 horas\n› *${prefix}${command} 3d 5* → 5 tokens de 3 días\n› *${prefix}${command} 1mes 10* → 10 tokens de 1 mes\n› *${prefix}${command} 1a* → 1 token de 1 año\n\nMínimo 1 hora, máximo 5 años y 20 tokens por vez.`
    const clean = args.map((a) => String(a).trim()).filter(Boolean);
    if (!clean.length) return msg.reply(usage);
    const tokens = global.panelTokens;
    if (!tokens) return msg.reply('✖ El panel todavía no está listo. Inténtalo de nuevo en unos segundos.');

    let ms, rest;
    if (clean.length >= 2 && /^\d+$/.test(clean[0]) && /^\d+$/.test(clean[1])) {
      // Formato anterior: #tokenpremium <cantidad> <días>
      rest = [clean[0]]; ms = Number(clean[1]) * 86400000;
    } else {
      const d = parseDuration(clean);
      if (!d) return msg.reply('✖ No entendí la duración.\n\n' + usage);
      ms = d.ms;
      rest = clean.join(' ').slice(clean.join(' ').toLowerCase().indexOf(d.used) + d.used.length).trim().split(/\s+/).filter(Boolean);
    }
    if (ms < 3600000) return msg.reply('✖ La duración mínima es 1 hora.');
    if (ms > tokens.maxMs) return msg.reply('✖ La duración máxima es 5 años.');
    const count = rest.length ? Number(rest[0]) : 1;
    if (!Number.isInteger(count) || count < 1 || count > 20) return msg.reply('✖ La cantidad debe ser un número entre 1 y 20.\n\n' + usage);

    const r = tokens.create({ ms, count, createdBy: msg.sender });
    return msg.reply(
      `✦ *TOKENS PREMIUM GENERADOS*\n\n${r.codes.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n\n› Duración: *${r.label}*\n› Cada token se usa una sola vez.\n\nPara vincular un bot Premium: *${prefix}codeprem <token> <número>* en el privado del bot principal.\nPara activarte Premium a ti: *${prefix}premium <token>*.`,
    );
  },
};
