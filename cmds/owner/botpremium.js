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
    const socketId = !phone ? sock.panelSocketId : undefined
    if (!phone && !socketId)
      return msg.reply('✖ Este bot no está registrado en el panel. Indica el número del bot.\n\n' + usage)
    if (typeof global.panelGrantSocketPremium !== 'function')
      return msg.reply('✖ El panel no está activo en este servidor.')

    const r = global.panelGrantSocketPremium({ phone, socketId, months })
    if (!r.ok) return msg.reply('✖ ' + r.error)

    const until = new Date(r.premiumUntil).toLocaleDateString('es', { day: '2-digit', month: 'long', year: 'numeric' })
    return msg.reply(
      `✦ *BOT PREMIUM ACTIVADO*\n\n` +
      `› Bot: *+${r.phone}*\n` +
      `› ${r.wasFree ? 'Convertido de Gratis a Premium' : 'Ya era Premium: se sumaron los meses'}\n` +
      `› Meses añadidos: *${months}*\n` +
      `› Premium hasta: *${until}*\n\n` +
      `_El Premium pertenece a la cuenta del panel dueña del bot (${r.email}): sus demás bots Premium comparten esta fecha._`
    )
  },
}
