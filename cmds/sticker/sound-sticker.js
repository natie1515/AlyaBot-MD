import fs from 'fs';
import os from 'os';
import path from 'path';
import { sendSoundSticker } from 'wa-sound-sticker';

export default {
  command: ['stikersonido', 'soundsticker', 'stickerconsonido', 'sonidosticker'],
  category: 'stickers',
  description: 'Crea un sticker animado con sonido desde un video.',
  run: async ({ msg, sock, args }) => {
    try {
      const quoted = msg.quoted ? msg.quoted : msg;
      const mime = (quoted.msg || quoted).mimetype || '';

      if (!/video/.test(mime)) {
        return msg.reply('❀ Por favor, responde a un video con audio para hacer un sticker con sonido.');
      }

      if ((quoted.msg || quoted).seconds > 20) {
        return msg.reply('❖ El video no puede durar más de 20 segundos.');
      }

      const buffer = await quoted.download();
      if (!buffer?.length) return msg.reply('❖ No pude descargar el video.');
      if (buffer.length > 30 * 1024 * 1024) return msg.reply('❖ El video supera el límite de 30 MB.');

      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nekora-sound-sticker-'));
      const input = path.join(dir, 'video.mp4');

      try {
        fs.writeFileSync(input, buffer);
        await sendSoundSticker(sock, msg.chat, {
          filePath: input,
          useVideoAudio: true,
          fit: 'cover',
          packName: 'Nekora',
          publisher: 'Nekora Bot',
          emojis: ['🔊']
        });
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch (e) {
      console.error('[stikersonido]', e);
      return msg.reply('❖ No pude crear el sticker con sonido. Verifica que el video tenga audio y que FFmpeg esté instalado.\n' + String(e?.message || e).slice(0, 200));
    }
  }
};
