import { legacy } from '../../lib/legacy-plugin.js'
import { mitzuki, mediaUrls, sendMedia, errorText } from '../../lib/mitzuki.js'

const handler = async (m, { conn, text, usedPrefix }) => {
  if (!text) return conn.reply(m.chat, '❀ Te faltó el link de una imagen/video de twitter.', m)
  try {
    await m.react('🕒')
    const json = await mitzuki('twitter', { url: text })
    const urls = mediaUrls(json, { wants: /video|hd|download|url/i }).slice(0, 4)
    if (!urls.length) return conn.reply(m.chat, 'ꕥ No se pudo obtener el contenido de Twitter', m)
    const caption = `❀ Twitter - Download ❀\n\n> 🜸 URL » ${text}`
    for (const url of urls) await sendMedia(conn, m.chat, url, caption, m)
    await m.react('✔️')
  } catch (e) {
    await m.react('✖️')
    await conn.reply(m.chat, errorText(e, usedPrefix), m)
  }
}

handler.command = ['x', 'twitter', 'xdl']
export default legacy(handler)
