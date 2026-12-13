import db from "#db"
export default {
  command: ['hidetag', 'tag'],
  category: 'grupo',
  isAdmin: true,
  run: async ({ msg, sock, args }) => {
    const text = (Array.isArray(args) ? args : []).join(' ').trim();
    if (!msg.isGroup) return msg.reply('《✤》 Este comando solo funciona en grupos.');

    const groupMetadata = await sock.groupMetadata(msg.chat).catch(() => null);
    const groupParticipants = groupMetadata?.participants || [];
    const mentions = [...new Set(groupParticipants
      .map(p => p?.jid || p?.id || p?.lid || p?.phoneNumber)
      .filter(id => typeof id === 'string' && id.length)
      .map(id => sock.decodeJid(id))
      .filter(id => typeof id === 'string' && id.length))];

    const q = msg.quoted || msg;
    const mediaContent = q?.content || q?.msg || q?.message || q;
    let mime = q?.mimetype || mediaContent?.mimetype || q?.mediaType || '';
    if (!mime) {
      if (mediaContent?.imageMessage || q?.message?.imageMessage) mime = 'image';
      else if (mediaContent?.videoMessage || q?.message?.videoMessage) mime = 'video';
      else if (mediaContent?.stickerMessage || q?.message?.stickerMessage) mime = 'sticker';
      else if (mediaContent?.audioMessage || q?.message?.audioMessage) mime = 'audio';
    }

    const isMedia = /^(image|video|sticker|audio)(\/|$)/i.test(mime) ||
      /image|video|sticker|audio/i.test(mime);
    const quotedText = q?.text || q?.caption || q?.body ||
      q?.content?.caption || q?.message?.conversation ||
      q?.message?.extendedTextMessage?.text || '';
    const finalText = text || quotedText;

    try {
      if (isMedia) {
        let media;
        try {
          media = await q.download?.();
        } catch (downloadError) {
          console.error('[#tag] Error descargando medio citado:', downloadError);
        }
        if (!Buffer.isBuffer(media) && media instanceof Uint8Array) media = Buffer.from(media);
        if (!Buffer.isBuffer(media) || !media.length) {
          return msg.reply('《✤》 No pude descargar la foto o archivo citado. Vuelve a enviarlo y responde con #tag.');
        }

        const options = { mentions };
        if (/image/i.test(mime)) {
          return sock.sendMessage(msg.chat, { image: media, ...(finalText ? { caption: finalText } : {}), ...options }, { quoted: null });
        }
        if (/video/i.test(mime)) {
          return sock.sendMessage(msg.chat, { video: media, mimetype: 'video/mp4', ...(finalText ? { caption: finalText } : {}), ...options }, { quoted: null });
        }
        if (/audio/i.test(mime)) {
          return sock.sendMessage(msg.chat, { audio: media, mimetype: mime.includes('/') ? mime : 'audio/mpeg', ptt: false, ...options }, { quoted: null });
        }
        if (/sticker/i.test(mime)) {
          return sock.sendMessage(msg.chat, { sticker: media, ...options }, { quoted: null });
        }
      }

      if (!finalText) return msg.reply('《✤》 Escribe un texto o responde a un mensaje con #tag.');
      return sock.sendMessage(msg.chat, { text: finalText, mentions }, { quoted: null });
    } catch (error) {
      console.error('[#tag] Error:', error);
      return msg.reply('《✤》 No se pudo enviar el mensaje con etiquetas. Inténtalo nuevamente.');
    }
  }
}