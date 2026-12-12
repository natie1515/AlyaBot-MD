import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const react = async (msg, emoji) => {
  try {
    if (typeof msg.react === 'function') await msg.react(emoji);
  } catch {}
};

export default {
  command: ['stikersonido', 'soundsticker', 'stickerconsonido', 'sonidosticker'],
  category: 'stickers',
  description: 'Crea un sticker animado con el sonido de un video.',
  run: async ({ msg, sock }) => {
    const source = msg.quoted?.message
      ? { content: msg.quoted.content, type: msg.quoted.type }
      : { content: msg.content, type: msg.type };

    const type = String(source.type || '').replace(/Message$/i, '').toLowerCase();
    if (type !== 'video') {
      return msg.reply('Responde a un video con audio y escribe *stikersonido*. También puedes enviar el video junto al comando.');
    }

    const media = source.content;
    if (!media?.mimetype || !String(media.mimetype).startsWith('video/')) {
      return msg.reply('No pude reconocer el video. Envíalo como video normal, no como enlace.');
    }

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nekora-sound-sticker-'));
    const input = path.join(dir, 'source-video');
    try {
      await react(msg, '⏳');
      const buffer = await sock.downloadMediaMessage({ content: media, type: source.type });
      if (!buffer?.length) throw new Error('No se pudo descargar el video.');
      if (buffer.length > 30 * 1024 * 1024) throw new Error('El video supera el límite de 30 MB.');
      await fs.writeFile(input, buffer, { mode: 0o600 });

      // Importación diferida: el comando se registra aunque el paquete aún no esté instalado.
      const { sendSoundSticker } = await import('wa-sound-sticker');
      await sendSoundSticker(sock, msg.chat, {
        filePath: input,
        useVideoAudio: true,
        fit: 'cover',
        packName: 'Nekora',
        publisher: 'Nekora Bot',
        emojis: ['🔊']
      });
      await react(msg, '✅');
    } catch (error) {
      await react(msg, '❌');
      const detail = String(error?.message || error);
      const hint = detail.includes('wa-sound-sticker')
        ? ' Falta instalar dependencias: ejecuta npm install.'
        : ' Comprueba que FFmpeg y FFprobe estén instalados y que el video tenga audio.';
      await msg.reply('No pude crear el sticker con sonido.' + hint + '\n' + detail.slice(0, 220));
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
};
