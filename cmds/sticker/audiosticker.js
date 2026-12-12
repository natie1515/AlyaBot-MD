import { prepareWAMessageMedia, proto } from 'baileys';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import db from '#db';

const execFileAsync = promisify(execFile);
const MAX_SECONDS = 25;
const SESSION_SECONDS = 60;
const MAX_WEBP_BYTES = 880 * 1024;
const sessions = globalThis.__nekoraAudioStickerSessions ??= new Map();

function patchProto(p) {
  const M = p?.Message;
  if (!M || M.__nekoraAudioStickerPatched) return;
  const S = M.StickerMessage;
  if (S?.encode && M.AudioMessage?.encode) {
    const original = S.encode;
    S.encode = function (message, writer) {
      const audio = message?.audioMessage;
      if (audio) delete message.audioMessage;
      const out = original.call(this, message, writer);
      if (audio) {
        message.audioMessage = audio;
        M.AudioMessage.encode(audio, out.uint32(210).fork()).ldelim();
      }
      return out;
    };
    if (S.fromObject) {
      const originalFrom = S.fromObject;
      S.fromObject = function (obj) {
        const result = originalFrom.call(this, obj);
        if (obj?.audioMessage) result.audioMessage = M.AudioMessage.fromObject(obj.audioMessage);
        return result;
      };
    }
  }
  const originalEncode = M.encode;
  M.encode = function (message, writer) {
    const audioSticker = message?.audioStickerMessage;
    if (audioSticker) {
      delete message.stickerMessage;
      delete message.audioStickerMessage;
    }
    const out = originalEncode.call(this, message, writer);
    if (audioSticker) {
      message.audioStickerMessage = audioSticker;
      M.FutureProofMessage.encode(audioSticker, out.uint32(1074).fork()).ldelim();
    }
    return out;
  };
  if (M.fromObject) {
    const originalFrom = M.fromObject;
    M.fromObject = function (obj) {
      const result = originalFrom.call(this, obj);
      if (obj?.audioStickerMessage) {
        const inner = obj.audioStickerMessage.message || obj.audioStickerMessage;
        result.audioStickerMessage = { message: inner };
        delete result.stickerMessage;
        if (inner) Object.setPrototypeOf(result, inner);
      }
      return result;
    };
  }
  M.__nekoraAudioStickerPatched = true;
}
function patchBaileys() { patchProto(proto); }

function mediaInfo(node) {
  if (!node) return { kind: null, mime: '', seconds: 0 };
  // Nekora's serializer exposes the media fields on msg.msg || msg,
  // exactly as cmds/sticker/sticker.js reads them.
  const media = node.msg || node;
  const mime = String(media.mimetype || node.mimetype || '').toLowerCase();
  const seconds = Number(media.seconds || node.seconds || 0);
  if (/video/.test(mime)) return { kind: 'video', mime, seconds };
  if (/webp/.test(mime)) return { kind: 'webp', mime, seconds };
  if (/image/.test(mime)) return { kind: 'image', mime, seconds };
  if (/audio|ogg|opus|mpeg|mp3|wav|m4a|aac/.test(mime)) return { kind: 'audio', mime, seconds };
  return { kind: null, mime, seconds: 0 };
}

async function downloadBuffer(node) {
  if (!node) return null;
  // Same download method used by Nekora's native sticker command.
  const buffer = await node.download();
  return Buffer.isBuffer(buffer) && buffer.length ? buffer : null;
}

function exifPayload(pack, author) {
  const json = Buffer.from(JSON.stringify({
    'sticker-pack-id': 'com.nekora.audiosticker',
    'sticker-pack-name': String(pack),
    'sticker-pack-publisher': String(author),
    emojis: ['🔊']
  }));
  const header = Buffer.from([0x49,0x49,0x2a,0,8,0,0,0,1,0,0x41,0x57,7,0,0,0,0,0,0x16,0,0]);
  const data = Buffer.concat([header, json]);
  data.writeUIntLE(json.length, 14, 4);
  return data;
}
async function addExif(buffer, pack, author) {
  const exif = exifPayload(pack, author);
  try {
    const mod = await import('node-webpmux');
    const Image = mod.default?.Image || mod.Image || mod.default;
    if (Image) {
      const image = new Image();
      await image.load(buffer);
      image.exif = exif;
      return await image.save(null);
    }
  } catch (error) {
    console.warn('[NEKORA AUDIO STICKER] EXIF metadata fallback:', error?.message || error);
  }
  return buffer;
}

async function probeDuration(file) {
  try {
    const { stdout } = await execFileAsync('ffprobe', ['-v','error','-show_entries','format=duration','-of','csv=p=0',file]);
    const n = Number.parseFloat(stdout);
    return Number.isFinite(n) ? n : 0;
  } catch { return 0; }
}
async function convertVisual(buffer, kind) {
  if (kind === 'webp') return buffer;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nekora-as-'));
  const input = path.join(dir, kind === 'video' ? 'input.mp4' : 'input.jpg');
  const output = path.join(dir, 'sticker.webp');
  try {
    await fs.writeFile(input, buffer);
    const args = kind === 'video'
      ? ['-y','-i',input,'-t',String(MAX_SECONDS),'-vf','fps=15,scale=512:512:force_original_aspect_ratio=increase,crop=512:512,setsar=1,format=yuva420p','-c:v','libwebp_anim','-lossless','0','-q:v','55','-loop','0','-an',output]
      : ['-y','-i',input,'-vf','scale=512:512:force_original_aspect_ratio=increase,crop=512:512,setsar=1,format=yuva420p','-c:v','libwebp','-q:v','85','-an',output];
    await execFileAsync('ffmpeg', args, { maxBuffer: 8 * 1024 * 1024 });
    const result = await fs.readFile(output);
    if (result.length > MAX_WEBP_BYTES && kind === 'video') {
      await execFileAsync('ffmpeg', ['-y','-i',input,'-t',String(MAX_SECONDS),'-vf','fps=10,scale=384:384:force_original_aspect_ratio=increase,crop=384:384,setsar=1,format=yuva420p','-c:v','libwebp_anim','-q:v','38','-loop','0','-an',output], { maxBuffer: 8 * 1024 * 1024 });
      return await fs.readFile(output);
    }
    return result;
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
async function makeOpus(buffer, ext, sock, fallback = 0) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nekora-audio-'));
  const input = path.join(dir, `audio.${ext}`);
  const output = path.join(dir, 'audio.ogg');
  try {
    await fs.writeFile(input, buffer);
    const { stderr } = await execFileAsync('ffmpeg', ['-y','-i',input,'-vn','-map','0:a:0','-t',String(MAX_SECONDS),'-af','aresample=48000:async=1:first_pts=0','-c:a','libopus','-b:a','48k','-ac','1','-ar','48000','-application','audio','-f','ogg',output], { maxBuffer: 8 * 1024 * 1024 });
    const ogg = await fs.readFile(output);
    if (ogg.length < 200) throw new Error('El audio está vacío o el video no contiene pista de sonido.');
    const times = [...String(stderr).matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
    const last = times.at(-1);
    const seconds = last ? Number(last[1])*3600 + Number(last[2])*60 + Number(last[3]) : fallback || 5;
    const prepared = await prepareWAMessageMedia({ audio: ogg, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { upload: sock.waUploadToServer });
    const audio = prepared.audioMessage;
    audio.seconds = Math.max(1, Math.min(MAX_SECONDS, Math.round(seconds)));
    audio.ptt = true;
    audio.mimetype = 'audio/ogg; codecs=opus';
    audio.waveform ||= Buffer.from(Array.from({ length: 64 }, (_, i) => 20 + (ogg[i % ogg.length] % 70)));
    return audio;
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
async function sendAudioSticker(sock, chat, webp, animated, audio) {
  patchBaileys();
  const prepared = await prepareWAMessageMedia({ sticker: webp, isAnimated: animated }, { upload: sock.waUploadToServer });
  prepared.stickerMessage.isAnimated = Boolean(animated);
  prepared.stickerMessage.audioMessage = audio;
  const payload = {
    __proto__: prepared,
    audioStickerMessage: { message: prepared },
    messageContextInfo: { messageSecret: randomBytes(32) }
  };
  await sock.relayMessage(chat, payload, {});
}
const sessionKey = msg => `${msg.chat}:${msg.sender}`;
function clearSession(key) {
  const s = sessions.get(key);
  if (s?.timer) clearTimeout(s.timer);
  sessions.delete(key);
}
async function getPack(text, msg) {
  const user = await db.getUser(msg.sender);
  const parts = String(text || '').replace(/-\w+/g, '').trim().split(/[|•]/).map(s => s.trim());
  return {
    pack: parts[0] || user?.metadatos || global.packname || 'Nekora',
    author: parts[1] || user?.metadatos2 || (user?.name ? `@${user.name}` : global.author || 'Nekora Bot')
  };
}
const audioExt = mime => /ogg|opus/i.test(mime) ? 'ogg' : /m4a|aac|mp4/i.test(mime) ? 'm4a' : /wav/i.test(mime) ? 'wav' : 'mp3';

async function processSession(msg, sock, session, audioNode, audioInfo) {
  const key = sessionKey(msg);
  session.processing = true;
  try {
    const buffer = await downloadBuffer(audioNode);
    if (!buffer) throw new Error('No pude descargar el audio. Envíalo nuevamente.');
    const audio = await makeOpus(buffer, audioExt(audioInfo.mime), sock, audioInfo.seconds);
    await sendAudioSticker(sock, msg.chat, session.webp, session.animated, audio);
    clearSession(key);
    await msg.reply('✅ Audio Sticker creado.');
  } catch (error) {
    session.processing = false;
    console.error('[NEKORA AUDIO STICKER]', error);
    await msg.reply(`❌ No pude combinar el audio: ${error.message || error}`);
  }
}

async function run({ msg, sock, text = '', usedPrefix = '.', command = 'asticker' }) {
  const key = sessionKey(msg);
  const active = sessions.get(key);
  if (/^(cancelar|batal|cancel|stop)$/i.test(String(text).trim())) {
    if (!active) return msg.reply('No tienes una sesión activa.');
    clearSession(key);
    return msg.reply('✅ Sesión cancelada.');
  }
  const own = mediaInfo(msg);
  const quotedNode = msg.quoted;
  const quoted = mediaInfo(quotedNode);
  const ownVisual = ['video','image','webp'].includes(own.kind);
  const quotedVisual = ['video','image','webp'].includes(quoted.kind);
  const ownAudio = own.kind === 'audio';
  const quotedAudio = quoted.kind === 'audio';

  if (active && !active.processing && (ownAudio || quotedAudio) && !ownVisual) {
    return processSession(msg, sock, active, ownAudio ? msg : quotedNode, ownAudio ? own : quoted);
  }
  if (!ownVisual && !quotedVisual) {
    if (ownAudio || quotedAudio) return msg.reply(`Primero responde a una foto o sticker con ${usedPrefix}${command}; después tendrás ${SESSION_SECONDS} segundos para enviar el audio.`);
    return msg.reply(`🔊 *AUDIO STICKER - NEKORA*\n\n• Vídeo: responde a un vídeo de hasta ${MAX_SECONDS}s con ${usedPrefix}${command}; usa su sonido.\n• Foto/sticker: responde con ${usedPrefix}${command} y luego envía un audio.\n• Pack personalizado: ${usedPrefix}${command} Pack|Autor\n• Sesión: ${SESSION_SECONDS}s. Cancelar: ${usedPrefix}${command} cancelar`);
  }

  try {
    const visualNode = ownVisual ? msg : quotedNode;
    const visualInfo = ownVisual ? own : quoted;
    if (visualInfo.kind === 'video' && visualInfo.seconds > MAX_SECONDS) {
      return msg.reply(`❖ El video no puede durar más de ${MAX_SECONDS} segundos.`);
    }
    const buffer = await downloadBuffer(visualNode);
    if (!buffer) throw new Error('No pude descargar la foto o el video. Inténtalo otra vez.');
    const { pack, author } = await getPack(text, msg);
    const webp = await addExif(await convertVisual(buffer, visualInfo.kind), pack, author);
    const animated = visualInfo.kind === 'video' || (visualInfo.kind === 'webp' && (buffer.includes(Buffer.from('ANIM')) || buffer.includes(Buffer.from('ANMF'))));

    if (visualInfo.kind !== 'video' && (ownAudio || quotedAudio)) {
      const audioNode = ownAudio ? msg : quotedNode;
      const audioInfo = ownAudio ? own : quoted;
      const audioBuffer = await downloadBuffer(audioNode);
      if (!audioBuffer) throw new Error('No pude descargar el audio seleccionado.');
      const audio = await makeOpus(audioBuffer, audioExt(audioInfo.mime), sock, audioInfo.seconds);
      await sendAudioSticker(sock, msg.chat, webp, animated, audio);
      return msg.reply('✅ Audio Sticker creado.');
    }
    if (visualInfo.kind === 'video') {
      const audio = await makeOpus(buffer, 'mp4', sock, visualInfo.seconds);
      await sendAudioSticker(sock, msg.chat, webp, true, audio);
      return msg.reply('✅ Audio Sticker animado creado.');
    }

    const timer = setTimeout(() => {
      if (sessions.has(key)) {
        sessions.delete(key);
        sock.sendMessage(msg.chat, { text: '⌛ La sesión de Audio Sticker expiró. Envía la foto otra vez para comenzar.' }, { quoted: msg }).catch(() => {});
      }
    }, SESSION_SECONDS * 1000);
    sessions.set(key, { webp, animated, expiresAt: Date.now() + SESSION_SECONDS * 1000, processing: false, timer });
    return msg.reply(`✨ *Sesión Audio Sticker activa*\n\nPack: ${pack}\nAutor: ${author}\nTipo: ${animated ? 'Animado' : 'Estático'}\nAudio máximo: ${MAX_SECONDS}s\n\nEnvía un audio/nota de voz en este chat durante ${SESSION_SECONDS}s.\nCancela con ${usedPrefix}${command} cancelar.`);
  } catch (error) {
    console.error('[NEKORA AUDIO STICKER]', error);
    return msg.reply(`❌ Error creando el Audio Sticker: ${error.message || error}. Comprueba que FFmpeg y ffprobe estén instalados.`);
  }
}
async function before({ msg, sock }) {
  if (!msg || msg.key?.fromMe) return false;
  const key = sessionKey(msg);
  const session = sessions.get(key);
  if (!session || session.processing || Date.now() > session.expiresAt) {
    if (session && Date.now() > session.expiresAt) clearSession(key);
    return false;
  }
  const own = mediaInfo(msg);
  const quoted = mediaInfo(msg.quoted);
  const body = String(msg.text || msg.body || '').trim();
  if (/^[./!#]?(asticker|audiosticker|stikeraudio|stickeraudio|saudio)\b/i.test(body)) return false;
  if (own.kind !== 'audio' && !(quoted.kind === 'audio' && !body)) return false;
  return processSession(msg, sock, session, own.kind === 'audio' ? msg : msg.quoted, own.kind === 'audio' ? own : quoted);
}

export default {
  command: ['asticker', 'audiosticker', 'stikeraudio', 'stickeraudio', 'saudio'],
  category: 'stickers',
  description: 'Crea stickers estáticos o animados con sonido (foto + audio o vídeo).',
  run,
  before
};
