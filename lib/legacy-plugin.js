// Adaptador: ejecuta plugins estilo OguriCap (handler(m, { conn, ... })) dentro del cargador de cmds/ de AlyaBot.
import axios from 'axios'

const baseApis = {
  MelodyApi: { url: process.env.MELODIA_API_URL || 'https://api.melodiaauris.qzz.io', key: process.env.MELODIA_API_KEY || '1cxzmh582IjSRMteBpzkxV7Ek5QtRNjrmGoDXnE6exfShhKu' },
  yupra: { url: 'https://api.yupra.my.id', key: null },
  delirius: { url: 'https://api.delirius.store', key: null },
  siputzx: { url: 'https://api.siputzx.my.id', key: null }
}
global.APIs = { ...baseApis, ...(global.APIs || {}) }
global.APIs.melodia ??= global.APIs.MelodyApi
global.APIs.MelodiaApi ??= global.APIs.MelodyApi

const fetchBuffer = async (src) => {
  if (Buffer.isBuffer(src)) return src
  if (/^https?:\/\//i.test(src)) return Buffer.from((await axios.get(src, { responseType: 'arraybuffer', timeout: 30_000 })).data)
  const fs = await import('fs')
  return fs.promises.readFile(src)
}

function makeConn(sock) {
  return new Proxy(sock, {
    get(target, prop, receiver) {
      if (prop === 'getFile') return async (src) => ({ data: await fetchBuffer(src) })
      if (prop === 'sendSylphy') return async (jid, medias, options = {}) => {
        const quoted = options.quoted
        const list = medias.map(m => ({ ...m, caption: m.caption ?? (m === medias[0] ? options.caption : undefined) }))
        if (list.length >= 2 && typeof target.sendAlbumMessage === 'function') {
          try { return await target.sendAlbumMessage(jid, list, { quoted }) } catch {}
        }
        for (const item of list) await target.sendMessage(jid, { [item.type]: item.data, ...(item.caption ? { caption: item.caption } : {}) }, { quoted })
      }
      const value = Reflect.get(target, prop, target)
      return typeof value === 'function' ? value.bind(target) : value
    }
  })
}

export function legacy(handler, { category = 'downloader' } = {}) {
  return {
    command: handler.command,
    category,
    run: async ({ msg, sock, args, command, usedPrefix, text }) => {
      const m = msg
      const conn = makeConn(sock)
      return handler(m, { conn, args, text, command, usedPrefix: usedPrefix || '.', isOwner: false })
    }
  }
}

export default legacy
