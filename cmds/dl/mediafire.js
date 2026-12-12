import { legacy } from '../../lib/legacy-plugin.js'
import { lookup } from 'mime-types'
import { mitzuki, firstMedia, pickText, errorText } from '../../lib/mitzuki.js'

const handler = async (m, { conn, text, usedPrefix }) => {
  if (!text) return conn.reply(m.chat, '❀ Te faltó el enlace de Mediafire.', m)
  if (!/^https?:\/\/(www\.)?mediafire\.com\//i.test(text)) return conn.reply(m.chat, 'ꕥ Enlace inválido.', m)
  try {
    await m.react('🕒')
    const json = await mitzuki('mediafire', { url: text })
    const dl = firstMedia(json, { wants: /download|link|dl/i })
    if (!dl) throw new Error('No se pudo obtener el archivo.')
    const filename = pickText(json, ['filename', 'file_name', 'name', 'title']) || decodeURIComponent(dl.split('/').pop().split('?')[0]) || 'archivo'
    const size = pickText(json, ['size', 'filesize', 'file_size']) || 'desconocido'
    const mimetype = pickText(json, ['mime', 'mimetype']) || lookup(filename) || 'application/octet-stream'
    const caption = `乂 MEDIAFIRE - DESCARGA 乂\n\n✩ Nombre » ${filename}\n✩ Peso » ${size}\n✩ MimeType » ${mimetype}\n✩ Enlace » ${text}`
    await conn.sendMessage(m.chat, { document: { url: dl }, fileName: filename, mimetype, caption }, { quoted: m })
    await m.react('✔️')
  } catch (e) {
    await m.react('✖️')
    await conn.reply(m.chat, errorText(e, usedPrefix), m)
  }
}

handler.command = ['mf', 'mediafire']
export default legacy(handler)
