import { legacy } from '../../lib/legacy-plugin.js'
import yts from 'yt-search'
import { mitzuki, firstMedia, errorText } from '../../lib/mitzuki.js'

const AUDIO = ['play', 'yta', 'ytmp3', 'ytaudio', 'playaudio', 'mp3']
const VIDEO = ['play2', 'ytv', 'ytmp4', 'ytvideo', 'playvideo', 'mp4']
const MAX_SECONDS = 30 * 60

async function findVideo(text) {
  const id = text.match(/(?:youtu\.be\/|v=|shorts\/|embed\/)([A-Za-z0-9_-]{11})/)?.[1]
  if (id) return (await yts({ videoId: id }).catch(() => null)) || { videoId: id, url: `https://www.youtube.com/watch?v=${id}`, title: 'YouTube' }
  return (await yts(text)).videos?.[0]
}

// El endpoint /download/youtube recibe type=audio|video (+ quality para video); /youtube2 queda como respaldo de MP3.
async function getMedia(url, wantsVideo) {
  if (wantsVideo) {
    const json = await mitzuki('youtube', { url, type: 'video', quality: 360 })
    return firstMedia(json, { wants: /mp4|video|download/i })
  }
  try {
    const json = await mitzuki('youtube', { url, type: 'audio' })
    const hit = firstMedia(json, { wants: /mp3|audio|download/i })
    if (hit) return hit
  } catch {}
  return firstMedia(await mitzuki('youtube2', { url }), { wants: /mp3|audio|download/i })
}

const handler = async (m, { conn, text, command, usedPrefix }) => {
  if (!text) return conn.reply(m.chat, `❀ Ingresa el nombre o enlace del video.\n> Ejemplo: *${usedPrefix}${command} Mon Laferte Tu falta de querer*`, m)
  try {
    await m.react('🕒')
    const video = await findVideo(text)
    if (!video) return conn.reply(m.chat, 'ꕥ No se encontraron resultados.', m)
    const seconds = Number(video.seconds) || 0
    if (seconds > MAX_SECONDS) return conn.reply(m.chat, '⚠ El contenido supera el límite de 30 minutos.', m)
    const wantsVideo = VIDEO.includes(command) && !AUDIO.includes(command)
    const info = `「✦」Descargando *<${video.title}>*\n\n> ❑ Canal » *${video.author?.name || 'Desconocido'}*\n> ♡ Vistas » *${(video.views ?? 0).toLocaleString('es')}*\n> ✧︎ Duración » *${video.timestamp || '?'}*\n> ☁︎ Publicado » *${video.ago || '?'}*\n> ➪ Link » ${video.url}`
    if (video.thumbnail) await conn.sendMessage(m.chat, { image: { url: video.thumbnail }, caption: info }, { quoted: m }).catch(() => conn.reply(m.chat, info, m))
    else await conn.reply(m.chat, info, m)
    const media = await getMedia(video.url, wantsVideo)
    if (!media) throw new Error('No pude preparar este contenido. Inténtalo de nuevo en unos momentos.')
    if (wantsVideo) await conn.sendMessage(m.chat, { video: { url: media }, fileName: `${video.title}.mp4`, mimetype: 'video/mp4', caption: `❀ ${video.title}` }, { quoted: m })
    else await conn.sendMessage(m.chat, { audio: { url: media }, fileName: `${video.title}.mp3`, mimetype: 'audio/mpeg' }, { quoted: m })
    await m.react('✔️')
  } catch (e) {
    await m.react('✖️')
    await conn.reply(m.chat, errorText(e, usedPrefix), m)
  }
}

handler.command = [...AUDIO, ...VIDEO]
export default legacy(handler)
