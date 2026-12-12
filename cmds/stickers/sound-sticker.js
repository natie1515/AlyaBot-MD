import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { sendSoundSticker } from 'wa-sound-sticker';

const handler = {
  command: ['soundsticker', 'stikersonido', 'stickerconsonido', 'sonidosticker'],
  category: 'stickers',
  description: 'Crea un sticker animado con el sonido de un video.',
  run: async ({ msg, sock }) => {
    const source = msg.quoted?.message
      ? { content: msg.quoted.content, type: msg.quoted.type }
      : { content: msg.content, type: msg.type };

    const type = String(source.type || '').replace(/Message$/i, '').toLowerCase();
    if (type !== 'video') {
      return msg.reply('Responde a un video con audio o envía un video con el comando *stikersonido*.\nEl video debe ser corto y tener pista de audio.');
    }

    const media = source.content;
    if (!media?.mimetype || !String(media.mimetype).startsWith('video/')) {
      return msg.reply('No pude reconocer el video. Intenta enviarlo como video normal, no como enlace.');
    }

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nekora-sound-sticker-'));
    const input = path.join(dir, 'source-video');
    try {
      await msg.react?.('⏳').catch(() => {});
      const buffer = await sock.downloadMediaMessage({ content: media, type: source.type });
      if (!buffer?.length) throw new Error('No se pudo descargar el video.');
      if (buffer.length > 30 * 1024 * 1024) throw new Error('El video supera el límite de 30 MB.');
      await fs.writeFile(input, buffer, { mode: 0o600 });
      await sendSoundSticker(sock, msg.chat, {
        filePath: input,
        useVideoAudio: true,
        fit: 'cover',
        packName: 'Nekora',
        publisher: 'Nekora Bot',
        emojis: ['🔊']
      });
      await msg.react?.('✅').catch(() => {});
    } catch (error) {
      await msg.react?.('❌').catch(() => {});
      await msg.reply('No pude crear el sticker con sonido. Comprueba que el video tenga audio y que FFmpeg esté instalado.\n' + String(error?.message || error).slice(0, 250));
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
};

export default handler;
