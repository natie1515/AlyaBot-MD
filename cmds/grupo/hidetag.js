import { downloadContentFromMessage } from 'baileys'

async function safeDownload(node, info) {
  if (!node) return null
  try {
    const buffer = await node.download?.()
    if (buffer?.length) return Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer)
  } catch (error) {
    console.error('[#tag download]', error?.message || error)
  }

  try {
    const content = node.msg || node.content || node
    const type = info.kind === 'webp' ? 'sticker' : info.kind
    const stream = await downloadContentFromMessage(content, type)
    const chunks = []
    for await (const chunk of stream) chunks.push(chunk)
    const buffer = Buffer.concat(chunks)
    if (buffer.length) return buffer
  } catch (error) {
    console.error('[#tag download stream]', error?.message || error)
  }
  return null
}

function infoOf(node) {
  if (!node) return { kind: null, mime: '', seconds: 0 }
  const media = node.msg || node.content || node
  const mime = String(media.mimetype || node.mimetype || '').toLowerCase()
  const message = media.message || node.message || media
  if (/video/.test(mime) || message.videoMessage) return { kind: 'video', mime, seconds: Number(media.seconds || node.seconds || 0) }
  if (/webp/.test(mime) || message.stickerMessage) return { kind: 'webp', mime: mime || 'image/webp', seconds: 0 }
  if (/image/.test(mime) || message.imageMessage) return { kind: 'image', mime: mime || 'image/jpeg', seconds: 0 }
  if (/audio|ogg|opus|mpeg|mp3|wav|m4a|aac/.test(mime) || message.audioMessage) return { kind: 'audio', mime, seconds: Number(media.seconds || node.seconds || 0) }
  return { kind: null, mime, seconds: 0 }
}

export default {
  command: ['hidetag', 'tag'],
  category: 'grupo',
  isAdmin: true,
  run: async ({ msg, sock, args }) => {
    if (!msg.isGroup) return msg.reply('《✤》 Este comando solo funciona en grupos.')

    try {
      const text = (Array.isArray(args) ? args : []).join(' ').trim()
      const metadata = await sock.groupMetadata(msg.chat)
      const participants = metadata?.participants || []
      const mentions = [...new Set(participants
        .map(p => p?.phoneNumber || p?.id || p?.jid || p?.lid)
        .filter(id => typeof id === 'string' && id.length)
        .map(id => sock.decodeJid?.(id) || id)
        .filter(id => typeof id === 'string' && id.length))]

      const quoted = msg.quoted || msg
      const info = infoOf(quoted)
      const quotedText = quoted?.text || quoted?.caption || quoted?.body ||
        quoted?.msg?.caption || quoted?.content?.caption || ''
      const caption = text || quotedText
      const options = { mentions }

      if (info.kind) {
        const media = await safeDownload(quoted, info)
        if (!media?.length) {
          return msg.reply('《✤》 No se pudo descargar el archivo citado. Intenta responder directamente a la foto y usar #tag.')
        }

        if (info.kind === 'image') {
          return sock.sendMessage(msg.chat, { image: media, ...(caption ? { caption } : {}), ...options }, { quoted: msg })
        }
        if (info.kind === 'video') {
          return sock.sendMessage(msg.chat, { video: media, mimetype: info.mime || 'video/mp4', ...(caption ? { caption } : {}), ...options }, { quoted: msg })
        }
        if (info.kind === 'audio') {
          return sock.sendMessage(msg.chat, { audio: media, mimetype: info.mime || 'audio/mpeg', ptt: false, ...options }, { quoted: msg })
        }
        if (info.kind === 'webp') {
          return sock.sendMessage(msg.chat, { sticker: media, ...options }, { quoted: msg })
        }
      }

      if (!caption) {
        return sock.sendMessage(msg.chat, { text: '‎', mentions }, { quoted: msg })
      }
      return sock.sendMessage(msg.chat, { text: caption, mentions }, { quoted: msg })
    } catch (error) {
      console.error('[#tag]', error)
      return msg.reply('《✤》 No se pudo enviar el mensaje con etiquetas. Inténtalo nuevamente.')
    }
  }
}
