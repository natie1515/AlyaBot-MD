import { legacy } from '../../lib/legacy-plugin.js'
import { mitzuki, mediaUrls, sendMedia, errorText } from '../../lib/mitzuki.js'

const handler = async (m, { args, conn, usedPrefix }) => {
  const link = args[0]
  if (!link) return conn.reply(m.chat, '❀ Por favor, ingresa un enlace de *Instagram* o *Facebook*.', m)
  try {
    await m.react('🕒')
    const endpoint = /instagram\.com/i.test(link) ? 'instagram' : /(facebook\.com|fb\.watch|fb\.com)/i.test(link) ? 'facebook' : null
    if (!endpoint) return conn.reply(m.chat, 'ꕥ Solo se aceptan enlaces de Instagram o Facebook.', m)
    const json = await mitzuki(endpoint, { url: link })
    const urls = mediaUrls(json, { wants: /video|hd|download|url/i }).slice(0, endpoint === 'instagram' ? 10 : 1)
    if (!urls.length) return conn.reply(m.chat, 'ꕥ No se pudo obtener el contenido.', m)
    for (const url of urls) await sendMedia(conn, m.chat, url, '❀ Aquí tienes ฅ^•ﻌ•^ฅ.', m)
    await m.react('✔️')
  } catch (e) {
    await m.react('✖️')
    await conn.reply(m.chat, errorText(e, usedPrefix), m)
  }
}

handler.command = ['instagram', 'ig', 'facebook', 'fb', 'reel']
export default legacy(handler)
