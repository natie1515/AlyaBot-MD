import db from "#db"
import fs from 'fs'
import fetch from 'node-fetch'
import exif from '../../lib/exif.js'
import { downloadContentFromMessage } from 'baileys'

const { writeExif } = exif

// Descarga robusta para mensajes propios y medios citados (mismo flujo que #asticker).
async function downloadStickerMedia(node, mime) {
  if (!node) return null
  try {
    const buffer = await node.download?.()
    if (buffer?.length) return buffer
  } catch (error) {
    console.error('[STICKER download node]', error?.message || error)
  }

  try {
    const media = node.msg || node.content || node
    const type = /video/i.test(mime) ? 'video' : /webp/i.test(mime) ? 'sticker' : 'image'
    const stream = await downloadContentFromMessage(media, type)
    const chunks = []
    for await (const chunk of stream) chunks.push(chunk)
    const buffer = Buffer.concat(chunks)
    if (buffer.length) return buffer
  } catch (error) {
    console.error('[STICKER download stream]', error?.message || error)
  }
  return null
}

export default {
  command: ['sticker', 's'],
  category: 'stickers',
  run: async ({ msg, sock, args, command, text, usedPrefix: prefix }) => {
    try {
      const quoted = msg.quoted ? msg.quoted : msg
      const mediaNode = quoted.msg || quoted
      const mime = mediaNode.mimetype || ''
      let user = await db.getUser(msg.sender)
      const name = user.name
      let texto1 = user.metadatos || `S'ᴛᴇʟʟᴀʀ 🧠 WᴀBᴏᴛ`
      let texto2 = user.metadatos2 || `@${name}`

      let marca = args.join(' ').trim().split(/[\u2022|]/).map(part => part.trim())
      let pack = marca[0] || texto1
      let author = marca.length > 1 ? marca[1] : texto2

      if (/image/.test(mime) || /webp/.test(mime)) {
        const buffer = await downloadStickerMedia(quoted, mime)
        if (!buffer?.length) return msg.reply('❖ No pude descargar la imagen.')
        const media = { mimetype: mime, data: buffer }
        const metadata = { packname: pack, author: author, categories: [''] }
        const stickerPath = await writeExif(media, metadata)
        await sock.sendMessage(msg.chat, { sticker: { url: stickerPath }}, { quoted: msg })
        fs.unlinkSync(stickerPath)
      } else if (/video/.test(mime)) {
        const seconds = Number(mediaNode.seconds || 0)
        if (seconds > 25) return msg.reply('❖ El video no puede durar más de 25 segundos.')
        const buffer = await quoted.download()
        if (!buffer?.length) return msg.reply('❖ No pude descargar el video. Inténtalo otra vez.')
        const tmpFile = `./lib/system/tmp/video-${Date.now()}.mp4`
        fs.mkdirSync('./lib/system/tmp', { recursive: true })
        fs.writeFileSync(tmpFile, buffer)
        try {
          await sock.sendVideoAsSticker(msg.chat, tmpFile, msg, { packname: pack, author: author })
        } finally {
          if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile)
        }
      } else if (args[0] && isUrl(args[0])) {
        const url = args[0]
        const res = await fetch(url)
        if (!res.ok) return msg.reply('❖ No pude descargar ese archivo desde la URL.')
        const buffer = Buffer.from(await res.arrayBuffer())
        const media = { mimetype: 'image/webp', data: buffer }
        const metadata = { packname: pack, author: author, categories: [''] }
        const stickerPath = await writeExif(media, metadata)
        await sock.sendMessage(msg.chat, { sticker: { url: stickerPath }}, { quoted: msg })
        fs.unlinkSync(stickerPath)
      } else {
        return sock.reply(msg.chat, `❀ Por favor, envía una imagen, video o URL para hacer un sticker.`, msg)
      }
    } catch (e) {
      console.error('[STICKER]', e)
      return msg.reply(msgglobal)
    }
  }
}

const isUrl = (text) => {
  return /^https?:\/\/.+/i.test(text)
}
