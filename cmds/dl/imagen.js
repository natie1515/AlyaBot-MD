import { legacy } from '../../lib/legacy-plugin.js'
import { mitzuki, mediaUrls, isImageUrl, errorText } from '../../lib/mitzuki.js'

// Búsqueda de imágenes usando el endpoint de Pinterest de Mitzuki.
const handler = async (m, { conn, text, usedPrefix }) => {
  if (!text) return conn.reply(m.chat, '❀ Por favor, ingrese un texto para buscar una Imagen.', m)
  try {
    await m.react('🕒')
    const json = await mitzuki('pinterest', { url: text, q: text, query: text })
    const urls = mediaUrls(json, { wants: /image|url/i }).filter(isImageUrl).slice(0, 10)
    if (urls.length < 2) return conn.reply(m.chat, '✧ No se encontraron suficientes imágenes para un álbum.', m)
    const medias = urls.map(url => ({ type: 'image', data: { url } }))
    await conn.sendSylphy(m.chat, medias, { caption: `❀ Resultados de búsqueda para: ${text}`, quoted: m })
    await m.react('✔️')
  } catch (e) {
    await m.react('✖️')
    await conn.reply(m.chat, errorText(e, usedPrefix), m)
  }
}

handler.command = ['imagen', 'image', 'img']
export default legacy(handler)
