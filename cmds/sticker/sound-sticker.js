import fs from 'fs';
import os from 'os';
import path from 'path';
import { sendSoundSticker } from 'wa-sound-sticker';

const MAX_VIDEO_SECONDS = 25;

export default {
  command: ['stikersonido', 'soundsticker', 'stickerconsonido', 'sonidosticker'],
  category: 'stickers',
  description: 'Crea un sticker animado con sonido desde un video de hasta 25 segundos.',
  run: async ({ msg, sock, args }) => {
    try {
      const quoted = msg.quoted ? msg.quoted : msg;
      const media = quoted.msg || quoted;
      const mime = media.mimetype || '';

      if (!/video/.test(mime)) {
        return msg.reply('❀ Por favor, responde a un video con audio para hacer un sticker con sonido.');
      }

      const seconds = Number(media.seconds || 0);
      if (seconds > MAX_VIDEO_SECONDS) {
        return msg.reply(`❖ El video no puede durar más de ${MAX_VIDEO_SECONDS} segundos.`);
      }

      // Use the same serializer download method as the bot's standard sticker command.
      const buffer = await quoted.download();
      if (!Buffer.isBuffer(buffer) || !buffer.length) {
        return msg.reply('❖ No pude descargar el video. Comprueba que el mensaje citado todavía tenga el video disponible.');
      }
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
