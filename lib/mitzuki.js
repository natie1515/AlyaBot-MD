// Cliente de la API de descargas de Mitzuki: GET {url}/download/<endpoint>?...&apikey=KEY
// La key se configura en settings.js (global.APIs.mitzuki.key) o con la variable MITZUKI_API_KEY.
import fetch from 'node-fetch'

const cfg = () => global.APIs?.mitzuki || {}

export const mitzukiReady = () => Boolean(cfg().key)

export async function mitzuki(endpoint, params = {}, { timeout = 60000 } = {}) {
  const { url = 'https://api.mitzuki.xyz', key } = cfg()
  if (!key) throw new Error('Falta la apikey de Mitzuki (settings.js → global.APIs.mitzuki.key).')
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v))
  q.set('apikey', key)
  const res = await fetch(`${String(url).replace(/\/+$/, '')}/download/${endpoint}?${q}`, { timeout })
  let json
  try { json = await res.json() } catch { throw new Error(`Mitzuki respondió ${res.status} sin JSON.`) }
  const failed = !res.ok || json?.status === false || json?.success === false || json?.ok === false
  if (failed) throw new Error(json?.message || json?.error || json?.msg || `Mitzuki respondió ${res.status}`)
  return json
}

// Recorre el JSON y devuelve [{ key, path, value }] de todos los valores string/number.
function walk(node, path = [], out = []) {
  if (node === null || node === undefined) return out
  if (Array.isArray(node)) node.forEach((v, i) => walk(v, [...path, String(i)], out))
  else if (typeof node === 'object') for (const [k, v] of Object.entries(node)) walk(v, [...path, k], out)
  else out.push({ key: path[path.length - 1] || '', path: path.join('.'), value: node })
  return out
}

const isHttp = v => typeof v === 'string' && /^https?:\/\//i.test(v)
const NOT_MEDIA = /thumb|cover|avatar|icon|poster|preview|profile|banner|logo/i
const WANT = /download|dl|nowm|hd|play|video|audio|mp4|mp3|file|media|link|url|src/i

/** URLs de medios (descarga) ordenadas por relevancia. wants: regex extra de claves preferidas. */
export function mediaUrls(json, { wants, avoid = NOT_MEDIA } = {}) {
  const seen = new Set()
  const list = walk(json?.result ?? json?.data ?? json).filter(e => isHttp(e.value))
  const score = e => (wants?.test(e.path) ? 4 : 0) + (WANT.test(e.path) ? 2 : 0) - (avoid.test(e.path) ? 10 : 0)
  return list
    .map((e, i) => ({ ...e, s: score(e), i }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .filter(e => e.s > -5 && !seen.has(e.value) && seen.add(e.value))
    .map(e => e.value)
}

export const firstMedia = (json, opts) => mediaUrls(json, opts)[0] || null

/** Primer texto cuyo nombre de clave coincida con alguno de names (title, name, author...). */
export function pickText(json, names = ['title']) {
  const entries = walk(json?.result ?? json?.data ?? json).filter(e => typeof e.value === 'string' && !isHttp(e.value) && e.value.trim())
  for (const n of names) {
    const hit = entries.find(e => e.key.toLowerCase() === n.toLowerCase())
    if (hit) return hit.value
  }
  return ''
}

export const isImageUrl = u => /\.(jpe?g|png|webp|gif)(\?|#|$)/i.test(u)
export const isAudioUrl = u => /\.(mp3|m4a|ogg|opus|wav|aac)(\?|#|$)/i.test(u)

/** Envía una URL de medio como imagen, audio o video según su extensión (por defecto video). */
export async function sendMedia(conn, jid, url, caption = '', quoted) {
  const content = isImageUrl(url) && !/\.gif(\?|#|$)/i.test(url) ? { image: { url }, caption }
    : isAudioUrl(url) ? { audio: { url }, mimetype: 'audio/mpeg' }
    : { video: { url }, caption, mimetype: 'video/mp4' }
  return conn.sendMessage(jid, content, { quoted })
}

export const errorText = (e, usedPrefix = '.') => `⚠︎ Se ha producido un problema.\n> Usa *${usedPrefix}report* para informarlo.\n\n${e?.message || e}`
