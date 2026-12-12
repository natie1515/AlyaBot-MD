import db from "#db"
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'

// Guarda el archivo en el propio host (data/uploads) y lo sirve el panel en /uploads.
const UPLOAD_DIR = path.resolve('data', 'uploads')
const extByMime = { 'image/png': 'png', 'image/jpg': 'jpg', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'video/mp4': 'mp4' }

async function saveLocal(fileBuffer, mime) {
  const ext = extByMime[mime.split(';')[0].trim().toLowerCase()] || 'bin'
  await fs.promises.mkdir(UPLOAD_DIR, { recursive: true })
  const name = `banner-${crypto.randomUUID()}.${ext}`
  await fs.promises.writeFile(path.join(UPLOAD_DIR, name), fileBuffer)
  const base = String(global.publicUrl || process.env.PANEL_BASE_URL || 'https://senkosan.skyultraplus.online').replace(/\/+$/, '')
  return `${base}/uploads/${name}`
}

export default {
  command: ['setbanner', 'setmenubanner'],
  category: 'socket',
  run: async ({ msg, sock, args }) => {
    const idBot = sock.user.id.split(':')[0] + '@s.whatsapp.net'
    const config = await db.getSettings(idBot)
    const owner = config.owner ? config.owner : '' || ''
    const isOwner2 = [idBot, ...global.owner.map((number) => number + '@s.whatsapp.net')].includes(msg.sender)
    if (!isOwner2 && msg.sender !== owner) return msg.reply(mess.socket)
    const value = args.join(' ').trim()

    if (!value && !msg.quoted && !msg.message.imageMessage && !msg.message.videoMessage)
      return msg.reply('❖ Debes enviar o citar una imagen o video para cambiar el banner del bot.')

    if (value.startsWith('http')) {
      config.banner = value
      await db.updateSettings(idBot, 'banner', config.banner)
      return msg.reply(`❖ Se ha actualizado el banner de *${config.namebot2}*!`)
    }

    const q = msg.quoted ? msg.quoted : msg.message.imageMessage ? msg : msg
    const mime = (q.msg || q).mimetype || q.mediaType || ''
    if (!/image\/(png|jpe?g|gif)|video\/mp4/.test(mime))
      return msg.reply('✿ Responde a una imagen o video válido.')

    const media = await q.download()
    if (!media) return msg.reply('❀ No se pudo descargar el archivo.')

    const link = await saveLocal(media, mime)
    config.banner = link

    await db.updateSettings(idBot, 'banner', config.banner)
    return msg.reply(`❖ Se ha actualizado el banner de *${config.namebot2}*!`)
  },
}
