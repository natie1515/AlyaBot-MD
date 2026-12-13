export default {
  command: ['insignia', 'tagadmin'],
  category: 'grupo',
  use: '.insignia',

  async run({ msg, sock, args }) {
    const label = args.join(' ') || 'admin'

    await sock.relayMessage(msg.chat, {
      protocolMessage: {
        type: 30,
        memberLabel: {
          label,
          labelTimestamp: Math.floor(Date.now() / 1000),
          showAdminBadge: true
        }
      }
    }, {})

    await msg.reply('✅ Solicitud de etiqueta enviada.')
  }
}
