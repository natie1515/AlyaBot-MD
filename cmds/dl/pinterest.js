import { legacy } from '../../lib/legacy-plugin.js'
import { mitzuki, mediaUrls, sendMedia, isImageUrl, errorText } from '../../lib/mitzuki.js'

const handler = async (m, { conn, text, usedPrefix }) => {
  if (!text) return conn.reply(m.chat, '❀ Por favor, ingresa lo que deseas buscar por Pinterest.', m)
  try {
    await m.react('🕒')
    const isLink = /^https?:\/\//i.test(text)
    const json = await mitzuki('pinterest', isLink ? { url: text } : { url: text, q: text, query: text })
    const urls = mediaUrls(json, { wants: /image|video|download|url/i })
    if (!urls.length) return conn.reply(m.chat, `ꕥ No se encontraron resultados para "${text}".`, m)
    if (isLink || urls.length < 2) {
      await sendMedia(conn, m.chat, urls[0], '', m)
    } else {
      const medias = urls.slice(0, 10).map(url => ({ type: isImageUrl(url) ? 'image' : 'video', data: { url } }))
      await conn.sendSylphy(m.chat, medias, { caption: `❀ Pinterest - Search ❀\n\n✧ Búsqueda » "${text}"\n✐ Resultados » ${medias.length}`, quoted: m })
    }
    await m.react('✔️')
  } catch (e) {
    await m.react('✖️')
    await conn.reply(m.chat, errorText(e, usedPrefix), m)
  }
}

handler.command = ['pinterest', 'pin']
export default legacy(handler)
