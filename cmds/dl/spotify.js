import { legacy } from '../../lib/legacy-plugin.js'
import yts from 'yt-search'
import { mitzuki, firstMedia, pickText, errorText } from '../../lib/mitzuki.js'

const handler = async (m, { conn, text, usedPrefix }) => {
  if (!text) return conn.reply(m.chat, '❀ Por favor, proporciona el nombre de una canción o enlace de Spotify.', m)
  try {
    await m.react('🕒')
    let title, audio, link = text
    if (/spotify\.com\//i.test(text)) {
      const json = await mitzuki('spotify', { url: text })
      audio = firstMedia(json, { wants: /download|audio|mp3|url/i })
      title = pickText(json, ['title', 'name']) || 'spotify'
    } else {
      // Búsqueda por nombre: se busca en YouTube y se descarga el audio.
      const video = (await yts(text)).videos?.[0]
      if (!video) throw new Error('No se encontró la canción.')
      const json = await mitzuki('youtube', { url: video.url, type: 'audio' })
      audio = firstMedia(json, { wants: /mp3|audio|download|url/i })
      title = video.title
      link = video.url
    }
    if (!audio) throw new Error('No se pudo descargar la canción.')
    await conn.sendMessage(m.chat, { text: `「✦」Descargando *<${title}>*\n\n🜸 Enlace » ${link}` }, { quoted: m })
    await conn.sendMessage(m.chat, { audio: { url: audio }, fileName: `${title}.mp3`, mimetype: 'audio/mpeg' }, { quoted: m })
    await m.react('✔️')
  } catch (e) {
    await m.react('✖️')
    await conn.reply(m.chat, errorText(e, usedPrefix), m)
  }
}

handler.command = ['spotify', 'splay', 'sp']
export default legacy(handler)
