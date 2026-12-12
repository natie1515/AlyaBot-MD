import { prepareWAMessageMedia, proto, downloadMediaMessage, downloadContentFromMessage } from 'baileys';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const execFileAsync = promisify(execFile);
const MAX_SECONDS = 25;
const SESSION_SECONDS = 60;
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

function unwrap(raw = {}) {
  let cur = raw;
  for (let i = 0; i < 6; i++) {
    const next = cur.ephemeralMessage?.message || cur.viewOnceMessageV2?.message ||
      cur.viewOnceMessageV2Extension?.message || cur.viewOnceMessage?.message ||
      cur.documentWithCaptionMessage?.message || cur.editedMessage?.message;
    if (!next) break;
    cur = next;
  }
  return cur;
}

function mediaInfo(node) {
  if (!node) return { kind: null, mime: '', seconds: 0, media: null, type: null };
  const container = unwrap(node.message || node.fakeObj?.message || {});
  const type = node.mtype || node.type || Object.keys(container).find(k =>
    /imageMessage|videoMessage|stickerMessage|audioMessage|documentMessage/i.test(k)) || '';
  const direct = node.msg && typeof node.msg === 'object' &&
    (node.msg.mediaKey || node.msg.url || node.msg.directPath || node.msg.mimetype) ? node.msg : null;
  const media = direct || container[type] || container.videoMessage || container.imageMessage ||
    container.stickerMessage || container.audioMessage || container.documentMessage ||
    (node.mediaKey || node.url || node.directPath ? node : null);
  const mime = String(node.mimetype || media?.mimetype || '').toLowerCase();
  const seconds = Number(media?.seconds || node.seconds || node.msg?.seconds || 0);
  if (/video/i.test(mime) || /videoMessage/i.test(type)) return { kind: 'video', mime: mime || 'video/mp4', seconds, media, type: 'video' };
  if (/webp/i.test(mime) || /stickerMessage/i.test(type)) return { kind: 'webp', mime: 'image/webp', seconds, media, type: 'sticker' };
  if (/image/i.test(mime) || /imageMessage/i.test(type)) return { kind: 'image', mime: mime || 'image/jpeg', seconds, media, type: 'image' };
  if (/audio|ogg|opus|mpeg|mp3|wav|m4a|aac/i.test(mime) || /audioMessage/i.test(type)) {
    return { kind: 'audio', mime: mime || 'audio/mpeg', seconds, media, type: 'audio' };
  }
  return { kind: null, mime: '', seconds: 0, media: null, type: null };
}

async function downloadBuffer(node, info, sock) {
  if (!node) return null;
  // Nekora serializer provides download() on msg and msg.quoted.
  // Prefer it, just like the normal sticker command.
  if (typeof node.download === 'function') {
    try {
      const buffer = await node.download();
      if (Buffer.isBuffer(buffer) && buffer.length) return buffer;
    } catch (error) {
      console.warn('[AUDIO STICKER] download() failed:', error?.message || error);
    }
  }
  // Fallback to Baileys' downloader using the original message object.
  const messageObject = node.fakeObj?.message ? node.fakeObj : node;
  if (messageObject?.message) {
    try {
      const buffer = await downloadMediaMessage(messageObject, 'buffer', {}, {
        logger: { info() {}, error() {}, warn() {} },
        reuploadRequest: sock?.updateMediaMessage
      });
      if (Buffer.isBuffer(buffer) && buffer.length) return buffer;
    } catch (error) {
      console.warn('[AUDIO STICKER] downloadMediaMessage() failed:', error?.message || error);
    }
  }
  // Last fallback for a raw media object.
  if (info?.media && info?.type) {
    try {
      const stream = await downloadContentFromMessage(info.media, info.type);
      const chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      const buffer = Buffer.concat(chunks);
      if (buffer.length) return buffer;
    } catch (error) {
      console.warn('[AUDIO STICKER] downloadContentFromMessage() failed:', error?.message || error);
    }
  }
  return null;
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
  } catch {}
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WEBP') return buffer;
  const chunks = [];
  let offset = 12;
  let hasVp8x = false;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const end = Math.min(buffer.length, offset + 8 + size + (size % 2));
    const chunk = Buffer.from(buffer.subarray(offset, end));
    if (id === 'VP8X') hasVp8x = true;
    if (id !== 'EXIF') chunks.push(chunk);
    offset = end;
  }
  if (!hasVp8x) {
    const vp8x = Buffer.alloc(18);
    vp8x.write('VP8X'); vp8x.writeUInt32LE(10, 4); vp8x[8] = 0x08;
    vp8x.writeUIntLE(511, 12, 3); vp8x.writeUIntLE(511, 15, 3);
    chunks.unshift(vp8x);
  } else {
    const vp = chunks.find(c => c.toString('ascii', 0, 4) === 'VP8X');
    if (vp?.length >= 18) vp[8] |= 0x08;
  }
  const h = Buffer.alloc(8); h.write('EXIF'); h.writeUInt32LE(exif.length, 4);
  const body = Buffer.concat([...chunks, h, exif, ...(exif.length % 2 ? [Buffer.from([0])] : [])]);
  const riff = Buffer.alloc(12); riff.write('RIFF'); riff.writeUInt32LE(body.length + 4, 4); riff.write('WEBP', 8);
  return Buffer.concat([riff, body]);
}

async function convertVisual(buffer, kind) {
  if (kind === 'webp') return buffer;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nekora-as-'));
  const input = path.join(dir, kind === 'video' ? 'input.mp4' : 'input.jpg');
  const output = path.join(dir, 'sticker.webp');
  try {
    await fs.writeFile(input, buffer);
    const args = kind === 'video'
      ? ['-y','-i',input,'-t',String(MAX_SECONDS),'-vf','fps=10,scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000,setsar=1','-c:v','libwebp','-lossless','0','-q:v','45','-loop','0','-an',output]
      : ['-y','-i',input,'-vf','scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000,setsar=1','-c:v','libwebp','-q:v','80','-an',output];
    await execFileAsync('ffmpeg', args);
    return await fs.readFile(output);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

async function makeOpus(buffer, ext, sock, fallback = 0) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nekora-audio-'));
  const input = path.join(dir, `audio.${ext}`);
  const output = path.join(dir, 'audio.ogg');
  try {
    await fs.writeFile(input, buffer);
    const { stderr } = await execFileAsync('ffmpeg', ['-y','-i',input,'-vn','-map','0:a:0','-t',String(MAX_SECONDS),'-af','aresample=48000:async=1:first_pts=0','-c:a','libopus','-b:a','48k','-ac','1','-ar','48000','-application','audio','-f','ogg',output]);
    const ogg = await fs.readFile(output);
    if (ogg.length < 200) throw new Error('El audio está vacío o no contiene sonido.');
    const times = [...String(stderr).matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
    const last = times.at(-1);
    const seconds = last ? Number(last[1])*3600 + Number(last[2])*60 + Number(last[3]) : fallback || 5;
    const prepared = await prepareWAMessageMedia(
      { audio: ogg, mimetype: 'audio/ogg; codecs=opus', ptt: true },
      { upload: sock.waUploadToServer }
    );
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

function sessionKey(msg) { return `${msg.chat}:${msg.sender}`; }
function clearSession(key) {
  const session = sessions.get(key);
  if (session?.timer) clearTimeout(session.timer);
  sessions.delete(key);
}
function getPack(text, msg) {
  const parts = String(text || '').split('|').map(s => s.trim());
  return {
    pack: parts[0] || global.packname || global.stickpack || global.namaBot || 'Nekora',
    author: parts[1] || global.author || global.stickauth || msg.pushName || 'Nekora Bot'
  };
}
function isAnimatedWebp(buffer) {
  return buffer.includes(Buffer.from('ANIM')) || (buffer.toString('ascii',12,16) === 'VP8X' && (buffer[20] & 2) !== 0);
}

async function processSession(msg, sock, send, session, audioNode, audioInfo) {
  const key = sessionKey(msg);
  session.processing = true;
  try {
    const buffer = await downloadBuffer(audioNode, audioInfo, sock);
    if (!buffer?.length) throw new Error('No pude descargar el audio.');
    const ext = audioInfo.kind === 'video' ? 'mp4' : /ogg|opus/i.test(audioInfo.mime) ? 'ogg' : /m4a|aac|mp4/i.test(audioInfo.mime) ? 'm4a' : 'mp3';
    const audio = await makeOpus(buffer, ext, sock, audioInfo.seconds);
    await sendAudioSticker(sock, msg.chat, session.webp, session.animated, audio);
    clearSession(key);
    await send('✅ Audio Sticker creado.');
  } catch (error) {
    session.processing = false;
    console.error('[NEKORA AUDIO STICKER]', error);
    await send(`❌ No pude combinar el audio: ${error.message || error}`);
  }
}

async function run({ msg, sock, text = '', usedPrefix = '.', command = 'audiosticker' }) {
  const send = value => msg.reply(value);
  const key = sessionKey(msg);
  const active = sessions.get(key);
  if (/^(batal|cancel|stop)$/i.test(String(text).trim())) {
    if (!active) return send('No tienes una sesión activa.');
    clearSession(key);
    return send('✅ Sesión cancelada.');
  }

  const own = mediaInfo(msg);
  const quoted = mediaInfo(msg.quoted);
  const ownVisual = ['video','image','webp'].includes(own.kind);
  const quotedVisual = ['video','image','webp'].includes(quoted.kind);
  const ownAudio = own.kind === 'audio';
  const quotedAudio = quoted.kind === 'audio';

  if (active && !active.processing && (ownAudio || quotedAudio) && !ownVisual) {
    return processSession(msg, sock, send, active, ownAudio ? msg : msg.quoted, ownAudio ? own : quoted);
  }
  if (!ownVisual && !quotedVisual) {
    if (ownAudio || quotedAudio) return send(`Primero envía una foto o sticker con ${usedPrefix}${command}; después tendrás ${SESSION_SECONDS} segundos para enviar el audio.`);
    return send(
      `🔊 *AUDIO STICKER - NEKORA*\n\n` +
      `• Foto + audio: responde a una foto con ${usedPrefix}${command}, luego envía el audio.\n` +
      `• Vídeo: responde a un vídeo de hasta ${MAX_SECONDS}s con ${usedPrefix}${command}; usará su propio sonido.\n` +
      `• Pack personalizado: ${usedPrefix}${command} Pack|Autor\n` +
      `• Sesión de foto: ${SESSION_SECONDS} segundos. Cancelar: ${usedPrefix}${command} batal`
    );
  }

  try {
    const visualNode = ownVisual ? msg : msg.quoted;
    const visualInfo = ownVisual ? own : quoted;
    if (visualInfo.kind === 'video' && visualInfo.seconds > MAX_SECONDS) {
      return send(`El vídeo no puede superar ${MAX_SECONDS} segundos.`);
    }
    const buffer = await downloadBuffer(visualNode, visualInfo, sock);
    if (!buffer?.length) throw new Error('No pude descargar la foto o vídeo.');
    const { pack, author } = getPack(text, msg);
    const raw = await convertVisual(buffer, visualInfo.kind);
    const webp = await addExif(raw, pack, author);
    const animated = visualInfo.kind === 'video' || isAnimatedWebp(webp);

    if (visualInfo.kind !== 'video' && (ownAudio || quotedAudio)) {
      const audioNode = ownAudio ? msg : msg.quoted;
      const audioInfo = ownAudio ? own : quoted;
      const audioBuffer = await downloadBuffer(audioNode, audioInfo, sock);
      if (!audioBuffer?.length) throw new Error('No pude descargar el audio seleccionado.');
      const audioExt = /ogg|opus/i.test(audioInfo.mime) ? 'ogg' : /m4a|aac|mp4/i.test(audioInfo.mime) ? 'm4a' : 'mp3';
      const audio = await makeOpus(audioBuffer, audioExt, sock, audioInfo.seconds);
      await sendAudioSticker(sock, msg.chat, webp, animated, audio);
      return send('✅ Audio Sticker creado.');
    }

    if (visualInfo.kind === 'video') {
      const audio = await makeOpus(buffer, 'mp4', sock, visualInfo.seconds);
      await sendAudioSticker(sock, msg.chat, webp, true, audio);
      return send('✅ Audio Sticker animado creado.');
    }

    const timer = setTimeout(() => {
      if (sessions.has(key)) {
        sessions.delete(key);
        sock.sendMessage(msg.chat, { text: '⌛ La sesión de Audio Sticker expiró. Envía la foto otra vez para comenzar.' }, { quoted: msg }).catch(() => {});
      }
    }, SESSION_SECONDS * 1000);
    sessions.set(key, { webp, animated, pack, author, expiresAt: Date.now() + SESSION_SECONDS * 1000, processing: false, timer });
    return send(`✨ *Sesión Audio Sticker activa*\n\nPack: ${pack}\nAutor: ${author}\nTipo: ${animated ? 'Animado' : 'Estático'}\nDuración del audio: máximo ${MAX_SECONDS}s\n\nEnvía un audio/nota de voz en este chat durante los próximos ${SESSION_SECONDS}s.\nCancela con ${usedPrefix}${command} batal.`);
  } catch (error) {
    console.error('[NEKORA AUDIO STICKER]', error);
    return send(`❌ Error creando el Audio Sticker: ${error.message || error}. Comprueba que FFmpeg esté instalado.`);
  }
}

async function before({ msg, sock }) {
  if (!msg || msg.fromMe) return false;
  const key = sessionKey(msg);
  const session = sessions.get(key);
  if (!session || session.processing || Date.now() > session.expiresAt) {
    if (session && Date.now() > session.expiresAt) clearSession(key);
    return false;
  }
  const body = String(msg.text || msg.body || '').trim();
  if (/^[./!#]?(audiosticker|stikeraudio|stickeraudio|figurinhasom|saudio)\b/i.test(body)) return false;
  const own = mediaInfo(msg);
  const quoted = mediaInfo(msg.quoted);
  if (own.kind !== 'audio' && !(quoted.kind === 'audio' && !body)) return false;
  const node = own.kind === 'audio' ? msg : msg.quoted;
  const info = own.kind === 'audio' ? own : quoted;
  await processSession(msg, sock, value => msg.reply(value), session, node, info);
  return true;
}

export default {
  command: ['audiosticker', 'stikeraudio', 'stickeraudio', 'figurinhasom', 'saudio'],
  category: 'stickers',
  description: 'Crea stickers estáticos o animados con sonido.',
  run,
  before
};
