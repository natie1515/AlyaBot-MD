export default {
  command: ['memberlabel', 'tagadmin', 'insignia'],
  category: 'grupo',
  use: '.tagadmin',

  async run({ msg, sock, args }) {
    const chat = msg.key.remoteJid
    const label = args.join(' ') || 'admin'

    await sock.updateMemberLabel(chat, label)

    await msg.reply(`✅ Etiqueta actualizada: ${label}`)
  }
}
