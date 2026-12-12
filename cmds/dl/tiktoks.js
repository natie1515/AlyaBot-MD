import { legacy } from '../../lib/legacy-plugin.js'
import { mitzuki, mediaUrls, pickText, isImageUrl, errorText } from '../../lib/mitzuki.js'

const handler = async (m, { conn, text, usedPrefix }) => {
  if (!text || !/tiktok\.com/i.test(text)) return conn.reply(m.chat, '❀ Por favor, ingresa el enlace de TikTok.', m)
  try {
    await m.react('🕒')
    const json = await mitzuki('tiktok', { url: text })
    const urls = mediaUrls(json, { wants: /nowm|no_?watermark|hd|play|video|download/i })
    if (!urls.length) return conn.reply(m.chat, 'ꕥ Enlace inválido o sin contenido descargable.', m)
    const title = pickText(json, ['title', 'description', 'desc'])
    const author = pickText(json, ['nickname', 'author', 'username', 'unique_id'])
    const caption = `❀ *Título ›* ${title || 'No disponible'}\n> ☕︎ Autor › *${author || 'No disponible'}*\n> ❍ Enlace › ${text}`
    const images = urls.filter(isImageUrl)
    const hasVideo = urls.some(u => !isImageUrl(u) && !/\.(mp3|m4a)(\?|$)/i.test(u))
    if (images.length >= 2 && !hasVideo) {
      const medias = images.slice(0, 10).map((url, i) => ({ type: 'image', data: { url }, caption: i === 0 ? caption : undefined }))
      await conn.sendSylphy(m.chat, medias, { quoted: m })
    } else {
      const video = urls.find(u => !isImageUrl(u) && !/\.(mp3|m4a)(\?|$)/i.test(u)) || urls[0]
      await conn.sendMessage(m.chat, { video: { url: video }, caption }, { quoted: m })
    }
    await m.react('✔️')
  } catch (e) {
    await m.react('✖️')
    await conn.reply(m.chat, errorText(e, usedPrefix), m)
  }
}

handler.command = ['tiktok', 'tt']
export default legacy(handler)
