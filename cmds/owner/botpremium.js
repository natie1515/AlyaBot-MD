import { findSessionBot, grantBotPremium } from '#premium'

const fmt = (ms) => new Date(ms).toLocaleDateString('es', { day: '2-digit', month: 'long', year: 'numeric' })

export default {
  command: ['botpremium', 'premiumbot'],
  category: 'owner',
  isOwner: true,
  description: 'Convierte un bot gratis en Premium por los meses que indiques.',
  run: async ({ msg, sock, args, usedPrefix: prefix, command }) => {
    const usage = `✦ Uso:\n› *${prefix}${command} <numero del bot> <meses>*\n› Dentro del propio bot: *${prefix}${command} <meses>*\n\nEjemplo: *${prefix}${command} 573001234567 3*`
    const clean = args.map((a) => String(a).trim()).filter(Boolean)
    if (!clean.length) return msg.reply(usage)

    const months = Number(clean[clean.length - 1])
    if (!Number.isInteger(months) || months < 1 || months > 120)
      return msg.reply('✖ Los meses deben ser un número entero entre 1 y 120.\n\n' + usage)

    const phone = clean.length > 1 ? clean[0].replace(/\D/g, '') : ''
    if (clean.length > 1 && phone.length < 8) return msg.reply('✖ Número de bot inválido.\n\n' + usage)

    // 1) Bots creados desde el panel: el Premium vive en la cuenta del panel.
    if (typeof global.panelGrantSocketPremium === 'function') {
      const r = global.panelGrantSocketPremium({ phone, socketId: !phone ? sock.panelSocketId : undefined, months })
      if (r.ok) {
        return msg.reply(
          `✦ *BOT PREMIUM ACTIVADO*\n\n` +
          `› Bot: *+${r.phone}*\n` +
          `› ${r.wasFree ? 'Convertido de Gratis a Premium' : 'Ya era Premium: se sumaron los meses'}\n` +
          `› Meses añadidos: *${months}*\n` +
          `› Premium hasta: *${fmt(Date.parse(r.premiumUntil))}*\n\n` +
          `_Este bot es del panel: el Premium pertenece a la cuenta ${r.email}, y sus demás bots Premium comparten esta fecha._`
        )
      }
      if (!r.notFound) return msg.reply('✖ ' + r.error)
    }

    // 2) Bots creados con #code / #qr: se buscan en las sesiones (Sessions/Subs).
    const target = phone
      ? findSessionBot(phone)
      : sock.user?.id
        ? { jid: sock.user.id.split(':')[0].split('@')[0] + '@s.whatsapp.net', phone: sock.user.id.split(':')[0].split('@')[0] }
        : null
    if (!target) return msg.reply('✖ No encontré ese bot ni en el panel ni en las sesiones (Sessions/Subs). Revisa el número.')

    const { until, wasActive } = grantBotPremium(target.jid, months)
    return msg.reply(
      `✦ *BOT PREMIUM ACTIVADO*\n\n` +
      `› Bot: *+${target.phone}*\n` +
      `› ${wasActive ? 'Ya era Premium: se sumaron los meses' : 'Convertido de Gratis a Premium'}\n` +
      `› Meses añadidos: *${months}*\n` +
      `› Premium hasta: *${fmt(until)}*`
    )
  },
}
