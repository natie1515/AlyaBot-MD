/*
 * asticker — Sticker con AUDIO (imagen / gif / video / sticker + sonido al tocarlo)
 * Mismo formato y opciones que el comando `sticker` (formas -c -t -s…, efectos -blur -sepia…, pack|autor).
 *
 *  • VIDEO (máx 25 s)  → sticker animado con el audio del propio video (1 paso).
 *  • FOTO / sticker    → abre una sesión de 60 s: luego mandas un audio / nota de voz
 *                        (suelto, o respondiéndolo con el comando) y se combina.
 *  • Audio respondido  → responde un audio con el comando estando en la sesión.
 *
 * El sticker sale SIEMPRE cuadrado (512x512) y LLENA todo el cuadro: el video/imagen se recorta al centro
 * (como un sticker normal, no como pantalla de teléfono vertical). Con la opción -i se conserva todo el
 * contenido, con bordes transparentes. Se envía como respuesta al mensaje original, con el icono de altavoz.
 *
 * Basado en el plugin "Audio Sticker" de Nimzz, adaptado al formato de este bot.
 */
import fs from 'fs';
import { spawn } from 'child_process';
import { randomBytes } from 'crypto';
import { prepareWAMessageMedia, proto, downloadContentFromMessage } from 'baileys';
import exif from '../../lib/exif.js';
import db from '#db';
const { writeExif } = exif;

const MAX_DURATION = 25;       // segundos de audio / video
const SESSION_SECONDS = 60;    // tiempo para mandar el audio después de la foto
const MAX_WEBP_BYTES = 880 * 1024;
const TMP_DIR = './lib/system/tmp';

if (!globalThis.__audioStickerSessions) globalThis.__audioStickerSessions = new Map();
const sessions = globalThis.__audioStickerSessions;

// ───────────────────────── Parche de protobuf (StickerMessage + audioMessage) ─────────────────────────
function patchProtoInstance(p) {
  const M = p?.Message;
  if (!M || M.__audioStickerPatchedV3) return;

  if (M.StickerMessage) {
    const prevStickerEncode = M.StickerMessage.encode;
    M.StickerMessage.encode = function (message, writer) {
      const audio = message?.audioMessage;
      if (audio && Object.prototype.hasOwnProperty.call(message, 'audioMessage')) delete message.audioMessage;
      const w = prevStickerEncode.call(this, message, writer);
      if (audio && M.AudioMessage) {
        message.audioMessage = audio;
        M.AudioMessage.encode(audio, w.uint32(210).fork()).ldelim();
      }
      return w;
    };
    if (typeof M.StickerMessage.fromObject === 'function') {
      const prevFromObj = M.StickerMessage.fromObject;
      M.StickerMessage.fromObject = function (object) {
        const m = prevFromObj.call(this, object);
        if (object?.audioMessage) m.audioMessage = M.AudioMessage?.fromObject ? M.AudioMessage.fromObject(object.audioMessage) : object.audioMessage;
        return m;
      };
    }
  }

  const prevMsgEncode = M.encode;
  M.encode = function (message, writer) {
    const asm = message?.audioStickerMessage;
    if (asm) {
      if (Object.prototype.hasOwnProperty.call(message, 'stickerMessage')) delete message.stickerMessage;
      if (Object.prototype.hasOwnProperty.call(message, 'audioStickerMessage')) delete message.audioStickerMessage;
    }
    const w = prevMsgEncode.call(this, message, writer);
    if (asm && M.FutureProofMessage) {
      message.audioStickerMessage = asm;
      M.FutureProofMessage.encode(asm, w.uint32(1074).fork()).ldelim();
    }
    return w;
  };

  if (typeof M.fromObject === 'function') {
    const prevMsgFromObj = M.fromObject;
    M.fromObject = function (object) {
      const m = prevMsgFromObj.call(this, object);
      if (object?.audioStickerMessage) {
        const inner = object.audioStickerMessage.message || object.audioStickerMessage;
        if (inner?.stickerMessage && object.audioStickerMessage.message?.stickerMessage?.audioMessage) {
          inner.stickerMessage.audioMessage = object.audioStickerMessage.message.stickerMessage.audioMessage;
        }
        m.audioStickerMessage = { message: inner };
        delete m.stickerMessage;
        if (inner) Object.setPrototypeOf(m, inner);
      }
      return m;
    };
  }
  M.__audioStickerPatchedV3 = true;
}

let patched = false;
async function ensurePatched() {
  if (patched) return;
  patchProtoInstance(proto);
  for (const pkg of ['@whiskeysockets/baileys', '@rexxhayanasi/elaina-baileys']) {
    try {
      const mod = await import(pkg);
      if (mod?.proto) patchProtoInstance(mod.proto);
      if (mod?.default?.proto) patchProtoInstance(mod.default.proto);
    } catch { /* no instalado: normal */ }
  }
  patched = true;
}

// ───────────────────────── Utilidades ─────────────────────────
const sessionKey = (msg) => `${msg.chat}:${msg.sender}`;
const tmpFile = (name, ext) => { fs.mkdirSync(TMP_DIR, { recursive: true }); return `${TMP_DIR}/${name}-${Date.now()}-${randomBytes(3).toString('hex')}.${ext}`; };
const rm = (p) => { try { if (p && fs.existsSync(p)) fs.unlinkSync(p); } catch { /* nada */ } };

async function safeDownload(node, info) {
  try { const b = await node.download(); if (b?.length) return b; } catch (e) { console.error('[asticker download]', e.message); }
  try {
    const content = node.msg || node.content || node;
    const type = info.kind === 'webp' ? 'sticker' : info.kind;
    const stream = await downloadContentFromMessage(content, type);
    const chunks = [];
    for await (const c of stream) chunks.push(c);
    const b = Buffer.concat(chunks);
    if (b.length) return b;
  } catch (e) { console.error('[asticker download 2]', e.message); }
  console.error('[asticker] descarga vacía', { kind: info.kind, mime: info.mime });
  return null;
}

function clearSession(key) {
  const s = sessions.get(key);
  if (s?.timer) clearTimeout(s.timer);
  sessions.delete(key);
}

/** Tipo de media de un mensaje (propio o citado), igual que lo lee el comando sticker. */
function infoOf(node) {
  if (!node) return { kind: null, mime: '', seconds: 0 };
  const m = node.msg || node;
  const mime = String(m.mimetype || node.mimetype || '').toLowerCase();
  const seconds = Number(m.seconds || node.seconds || 0);
  if (/video/.test(mime)) return { kind: 'video', mime, seconds };
  if (/webp/.test(mime)) return { kind: 'webp', mime, seconds, isAnimated: !!m.isAnimated };
  if (/image/.test(mime)) return { kind: 'image', mime, seconds: 0 };
  if (/audio|ogg|opus|mpeg|mp3|wav|m4a|aac/.test(mime)) return { kind: 'audio', mime, seconds };
  return { kind: null, mime, seconds: 0 };
}

const run = (cmd, args) => new Promise((resolve, reject) => {
  const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  p.stderr.on('data', (d) => { err += d.toString(); });
  p.on('error', reject);
  p.on('close', (code) => (code === 0 ? resolve(err) : reject(new Error(err.split('\n').slice(-6).join('\n') || `ffmpeg salió con código ${code}`))));
});

/** FPS reales del archivo (para no remuestrear de más ni inventar cuadros). 0 si no se pudo leer. */
function probeFps(file) {
  return new Promise((resolve) => {
    const p = spawn('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=avg_frame_rate', '-of', 'csv=p=0', file], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.on('error', () => resolve(0));
    p.on('close', () => { const [a, b] = out.trim().split('/').map(Number); const f = b ? a / b : a; resolve(Number.isFinite(f) && f > 0 && f < 240 ? f : 0); });
  });
}

/** Duración del archivo en segundos (0 si no se pudo leer). */
function probeDuration(file) {
  return new Promise((resolve) => {
    const p = spawn('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.on('error', () => resolve(0));
    p.on('close', () => { const d = parseFloat(out); resolve(Number.isFinite(d) && d > 0 ? d : 0); });
  });
}

const isAnimatedWebp = (buf) => Buffer.isBuffer(buf) && buf.length > 32 && (buf.indexOf(Buffer.from('ANIM')) !== -1 || buf.indexOf(Buffer.from('ANMF')) !== -1);

// ───────────────────────── Visual → WebP (con formas y efectos) ─────────────────────────
async function encodeWebp(inputPath, effects, animated, profiles) {
  const out = tmpFile('asticker', 'webp');
  const srcFps = animated ? await probeFps(inputPath) : 0;
  const dur = animated ? Math.min(MAX_DURATION, (await probeDuration(inputPath)) || MAX_DURATION) : 0;

  // un intento de codificación; slice = { ss, t } para probar solo un tramo
  const attempt = async ([fps, q, size = 512], slice = null) => {
    // FPS CONSTANTE siempre (sin pasar de los originales): los videos de pantalla/TikTok traen fps variable y
    // eso, pasado tal cual al webp, hace que el sticker se vea trabado ("lag")
    const useFps = animated ? Math.min(fps, srcFps || fps) : 0;
    const vf = (useFps ? `fps=${useFps},` : '') + buildFFmpegFilters(effects, size);
    const args = ['-y', ...(slice ? ['-ss', String(slice.ss)] : []), '-i', inputPath, ...(animated ? ['-t', String(slice ? slice.t : MAX_DURATION)] : []),
      '-vf', vf, '-an', '-fps_mode', 'passthrough', '-c:v', 'libwebp_anim', '-preset', 'picture', '-compression_level', '6', '-q:v', String(q), '-loop', '0', out];
    await run('ffmpeg', args);
    return fs.readFileSync(out);
  };

  try {
    let idx = 0;
    // Videos largos: se estima el tamaño con un tramo de 3 s del medio (búsqueda binaria) y se codifica completo UNA vez
    if (animated && dur > 4) {
      const t = 3, ss = Math.max(0, dur / 2 - t / 2), budget = MAX_WEBP_BYTES * 0.92;
      let lo = 0, hi = profiles.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const est = (await attempt(profiles[mid], { ss, t })).length * (dur / t);
        if (est <= budget) hi = mid; else lo = mid + 1;
      }
      idx = lo;
    }
    let best = null;
    for (; idx < profiles.length; idx++) {
      const data = await attempt(profiles[idx]);
      if (!best || data.length < best.length) best = data; // por si ninguno cabe, el más liviano
      if (data.length <= MAX_WEBP_BYTES) return data;
    }
    return best;
  } finally { rm(out); }
}

async function webpToGif(inputPath) {
  const gif = tmpFile('asticker-conv', 'gif');
  await run('ffmpeg', ['-y', '-i', inputPath, '-vf', 'fps=20,scale=512:512:force_original_aspect_ratio=increase,crop=512:512', '-loop', '0', gif]);
  return gif;
}

// [fps, calidad, tamaño]: se intenta primero la MEJOR calidad y, si el archivo no cabe en el límite de WhatsApp,
// se baja primero el TAMAÑO y la calidad, y los fps lo último (nunca menos de 10) para que el movimiento siga fluido.
// Los fps son de milisegundos exactos (20=50ms, 12.5=80ms, 10=100ms): sin tirones por redondeo.
const STATIC_PROFILES = [[0, 92], [0, 80], [0, 65], [0, 50]];
const VIDEO_PROFILES = [[20, 78, 512], [20, 64, 448], [20, 52, 384], [12.5, 52, 384], [12.5, 40, 320], [10, 36, 320], [10, 26, 288]];

/** Devuelve { webp, animated } listo para ponerle el exif. */
async function visualToWebp(buffer, info, effects) {
  const files = [];
  try {
    if (info.kind === 'webp') {
      const animated = isAnimatedWebp(buffer);
      if (animated && !effects.length) return { webp: buffer, animated: true };
      const inp = tmpFile('asticker-in', 'webp'); files.push(inp); fs.writeFileSync(inp, buffer);
      if (animated) {
        try { const gif = await webpToGif(inp); files.push(gif); return { webp: await encodeWebp(gif, effects, true, VIDEO_PROFILES), animated: true }; }
        catch { return { webp: buffer, animated: true }; } // si falla el efecto, se queda el original
      }
      return { webp: await encodeWebp(inp, effects, false, STATIC_PROFILES), animated: false };
    }
    if (info.kind === 'video' || /gif/.test(info.mime)) {
      const inp = tmpFile('asticker-vid', 'mp4'); files.push(inp); fs.writeFileSync(inp, buffer);
      return { webp: await encodeWebp(inp, effects, true, VIDEO_PROFILES), animated: true };
    }
    const ext = /png/.test(info.mime) ? 'png' : /jpe?g/.test(info.mime) ? 'jpg' : 'img';
    const inp = tmpFile('asticker-img', ext); files.push(inp); fs.writeFileSync(inp, buffer);
    return { webp: await encodeWebp(inp, effects, false, STATIC_PROFILES), animated: false };
  } finally { files.forEach(rm); }
}

async function addExif(webpBuffer, pack, author) {
  const stickerPath = await writeExif({ mimetype: 'webp', data: webpBuffer }, { packname: pack, author, categories: [''] });
  try { return fs.readFileSync(stickerPath); } finally { rm(stickerPath); }
}

// ───────────────────────── Audio → nota de voz (ogg/opus) ─────────────────────────
function parseFfmpegSeconds(stderr) {
  const m = [...String(stderr || '').matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
  if (!m.length) return 0;
  const l = m[m.length - 1];
  const s = Number(l[1]) * 3600 + Number(l[2]) * 60 + Number(l[3]);
  return Number.isFinite(s) ? s : 0;
}
function makeWaveform(seed, len = 64) {
  const wf = Buffer.alloc(len);
  for (let i = 0; i < len; i++) { const b = seed?.length ? seed[(i * 19 + 7) % seed.length] : i * 11; wf[i] = 18 + (b % 76); }
  return wf;
}

async function buildAudioMessage(sock, buffer, ext, fallbackSeconds = 0) {
  const inp = tmpFile('asticker-aud', ext), out = tmpFile('asticker-ptt', 'ogg');
  let ogg, real = 0;
  try {
    fs.writeFileSync(inp, buffer);
    const stderr = await run('ffmpeg', ['-y', '-i', inp, '-vn', '-map', '0:a:0', '-t', String(MAX_DURATION), '-af', 'aresample=48000:async=1:first_pts=0', '-c:a', 'libopus', '-b:a', '48k', '-vbr', 'on', '-compression_level', '10', '-ac', '1', '-ar', '48000', '-application', 'audio', '-avoid_negative_ts', 'make_zero', '-f', 'ogg', out]);
    ogg = fs.readFileSync(out);
    real = parseFfmpegSeconds(stderr);
  } finally { rm(inp); rm(out); }
  if (!ogg || ogg.length < 200) throw new Error('El audio está vacío o es demasiado corto.');

  const { audioMessage } = await prepareWAMessageMedia({ audio: ogg, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { upload: sock.waUploadToServer });
  const chosen = real > 0 ? real : fallbackSeconds > 0 ? fallbackSeconds : 5;
  audioMessage.seconds = Math.max(1, Math.min(MAX_DURATION, Math.round(chosen)));
  audioMessage.ptt = true;
  audioMessage.mimetype = 'audio/ogg; codecs=opus';
  if (!audioMessage.waveform || !audioMessage.waveform.length) audioMessage.waveform = makeWaveform(ogg);
  return audioMessage;
}

const audioExt = (mime) => (/ogg|opus/.test(mime) ? 'ogg' : /mp4|m4a|aac/.test(mime) ? 'm4a' : /wav/.test(mime) ? 'wav' : 'mp3');

// ───────────────────────── Envío del sticker con audio ─────────────────────────
/** Datos para que el sticker salga como RESPUESTA al mensaje original (con su vista previa arriba). */
function replyContext(node, msg) {
  const o = node?.fakeObj || node;
  const key = o?.key || node?.key;
  const message = o?.message || node?.message;
  if (!key?.id || !message) return null;
  const participant = key.participant || o?.sender || node?.sender || msg?.sender;
  return { stanzaId: key.id, participant, remoteJid: key.remoteJid || msg?.chat, quotedMessage: message };
}

async function sendAudioSticker(sock, chat, stickerBuffer, isAnimated, audioMsg, ctx = null) {
  await ensurePatched();
  const prepared = await prepareWAMessageMedia({ sticker: stickerBuffer, isAnimated }, { upload: sock.waUploadToServer });
  prepared.stickerMessage.isAnimated = !!isAnimated;
  prepared.stickerMessage.audioMessage = audioMsg;
  if (ctx) prepared.stickerMessage.contextInfo = ctx;
  const payload = {
    __proto__: prepared,
    audioStickerMessage: { message: prepared },
    messageContextInfo: { messageSecret: randomBytes(32) },
  };
  await sock.relayMessage(chat, payload, {});
}

const react = (sock, msg, emoji) => sock.sendMessage(msg.chat, { react: { text: emoji, key: msg.key } }).catch(() => {});

// ───────────────────────── Sesión (foto → esperar audio) ─────────────────────────
function startSession({ msg, sock, stickerBuffer, isAnimated, pack, author, usedPrefix, command, ctx }) {
  const key = sessionKey(msg);
  clearSession(key);
  const timer = setTimeout(() => {
    if (!sessions.has(key)) return;
    sessions.delete(key);
    sock.sendMessage(msg.chat, { text: `⏰ *Sesión de sticker con audio terminada*\n> Pasaron ${SESSION_SECONDS} segundos. Vuelve a mandar la imagen con *${usedPrefix + command}* si quieres intentarlo otra vez.` }, { quoted: msg }).catch(() => {});
  }, SESSION_SECONDS * 1000);
  sessions.set(key, { stickerBuffer, isAnimated, pack, author, usedPrefix, command, ctx, expiresAt: Date.now() + SESSION_SECONDS * 1000, processing: false, timer });
  return sock.reply(msg.chat,
    `✦ *Sesión de sticker con audio activa* ✦\n\n` +
    `> ◦ *Pack:* ${pack}\n> ◦ *Autor:* ${author || '—'}\n> ◦ *Tipo:* ${isAnimated ? 'Animado' : 'Estático'}\n> ◦ *Audio máx:* ${MAX_DURATION}s · *Tiempo:* ${SESSION_SECONDS}s\n\n` +
    `*Ahora:*\n1. Manda un *audio / nota de voz* aquí\n2. O *responde* un audio con *${usedPrefix + command}*\n3. *${usedPrefix + command} cancelar* para cancelar`, msg);
}

async function finishSession(msg, sock, session, audioNode, audioInfo) {
  const key = sessionKey(msg);
  session.processing = true;
  await react(sock, msg, '⏳');
  try {
    const buf = await safeDownload(audioNode, audioInfo);
    if (!buf?.length) throw new Error('No pude descargar el audio.');
    const audioMsg = await buildAudioMessage(sock, buf, audioExt(audioInfo.mime), audioInfo.seconds);
    await sendAudioSticker(sock, msg.chat, session.stickerBuffer, session.isAnimated, audioMsg, session.ctx);
    clearSession(key);
    await react(sock, msg, '✅');
  } catch (e) {
    session.processing = false;
    console.error('[asticker sesión]', e);
    await react(sock, msg, '❌');
    await sock.reply(msg.chat, `❌ No pude unir el audio al sticker: ${e.message}`, msg);
  }
}

// ───────────────────────── Comando ─────────────────────────
export default {
  command: ['asticker', 'stickeraudio', 'saudio'],
  category: 'stickers',
  description: 'Crear un sticker con audio (imagen, gif, video o sticker + sonido).',
  run: async ({ msg, sock, args, usedPrefix, command }) => {
    try {
      if (args[0] === '-list') {
        return sock.reply(msg.chat, `ꕥ *Formas y efectos* (igual que el comando sticker)\n\n✦ *Formas:* -c círculo · -t triángulo · -s estrella · -r esquinas redondeadas · -h hexágono · -d diamante · -f marco · -b borde · -w onda · -m espejo · -o octágono · -y pentágono · -e elipse · -z cruz · -v corazón · -x recortar (por defecto) · -i completo, sin recortar\n\n✧ *Efectos:* -blur · -sepia · -sharpen · -brighten · -darken · -invert · -grayscale · -rotate90 · -rotate180 · -flip · -flop · -normalice · -negate · -tint\n\n> Ejemplo: *${usedPrefix + command} -c -sepia Pack | Autor*`, msg);
      }

      const key = sessionKey(msg);
      const active = sessions.get(key);
      if (/^(cancelar|cancel|batal|stop)$/i.test(args[0] || '')) {
        if (!active) return msg.reply('ꕥ No tienes ninguna sesión de sticker con audio activa.');
        clearSession(key);
        return msg.reply('✅ Sesión cancelada.');
      }

      const quoted = msg.quoted;
      const own = infoOf(msg), q = infoOf(quoted);
      const ownVisual = ['image', 'video', 'webp'].includes(own.kind);
      const quotedVisual = ['image', 'video', 'webp'].includes(q.kind);
      const ownAudio = own.kind === 'audio', quotedAudio = q.kind === 'audio';

      // Paso 2: audio respondido con el comando, con sesión activa
      if (active && !active.processing && (ownAudio || quotedAudio) && !ownVisual) {
        return finishSession(msg, sock, active, ownAudio ? msg : quoted, ownAudio ? own : q);
      }

      if (!ownVisual && !quotedVisual) {
        if (active) {
          const left = Math.max(1, Math.ceil((active.expiresAt - Date.now()) / 1000));
          return sock.reply(msg.chat, `⏳ *Tu sesión sigue activa (${left}s)*\n> Manda un audio / nota de voz, o responde uno con *${usedPrefix + command}*.`, msg);
        }
        if (ownAudio || quotedAudio) return sock.reply(msg.chat, `ꕥ Primero elige la imagen o video: respóndelo con *${usedPrefix + command}* y luego manda el audio (tienes ${SESSION_SECONDS}s).`, msg);
        return sock.reply(msg.chat,
          `✦ *Sticker con audio* ✦\n\n` +
          `*Con video* (máx ${MAX_DURATION}s): respóndelo con *${usedPrefix + command}* → usa su propio sonido.\n` +
          `*Con imagen / sticker:* respóndelo con *${usedPrefix + command}* y luego manda un audio o nota de voz (${SESSION_SECONDS}s).\n\n` +
          `> Opciones: *${usedPrefix + command} -c -sepia Pack | Autor*\n> Formas y efectos: *${usedPrefix + command} -list*`, msg);
      }

      // Pack / autor y efectos: igual que el comando sticker
      const user = db.getUser(msg.sender);
      const meta1 = user.metadatos ? String(user.metadatos).trim() : '';
      const meta2 = user.metadatos2 ? String(user.metadatos2).trim() : '';
      const texto1 = meta1 || `senko 🧠 Wᴀʙᴏᴛ`;
      const texto2 = meta1 ? (meta2 || '') : `@${user.name}`;
      const filteredText = args.join(' ').replace(/-\w+/g, '').trim();
      const marca = filteredText.split(/[\u2022|]/).map((s) => s.trim());
      const pack = marca[0] || texto1;
      const author = marca.length > 1 ? marca[1] : (filteredText ? (meta1 ? texto2 : '') : texto2);
      const effects = [];
      for (const a of args) {
        if (SHAPES[a]) effects.push({ type: 'shape', value: SHAPES[a] });
        else if (EFFECTS[a]) effects.push({ type: 'effect', value: EFFECTS[a] });
      }

      const visualNode = ownVisual ? msg : quoted;
      const vInfo = ownVisual ? own : q;
      if (vInfo.kind === 'video' && vInfo.seconds > MAX_DURATION) return msg.reply(`《✧》 El video no puede durar más de ${MAX_DURATION} segundos.`);

      await react(sock, msg, '⏳');
      const data = await safeDownload(visualNode, vInfo);
      if (!data?.length) throw new Error('No pude descargar la imagen o el video.');
      const ctx = replyContext(visualNode, msg);
      const { webp, animated } = await visualToWebp(data, vInfo, effects);
      const stickerBuffer = await addExif(webp, pack, author);

      // Imagen/sticker + audio respondido en el mismo mensaje
      if (ownVisual && quotedAudio) {
        const abuf = await safeDownload(quoted, q);
        if (!abuf?.length) throw new Error('No pude descargar el audio respondido.');
        const audioMsg = await buildAudioMessage(sock, abuf, audioExt(q.mime), q.seconds);
        await sendAudioSticker(sock, msg.chat, stickerBuffer, animated, audioMsg, ctx);
        clearSession(key);
        return react(sock, msg, '✅');
      }

      // Video: usa su propio audio (1 paso). Si no tiene audio, pide uno.
      if (vInfo.kind === 'video') {
        try {
          const audioMsg = await buildAudioMessage(sock, data, 'mp4', vInfo.seconds);
          await sendAudioSticker(sock, msg.chat, stickerBuffer, true, audioMsg, ctx);
          clearSession(key);
          return react(sock, msg, '✅');
        } catch { /* sin pista de audio → sesión */ }
      }

      await react(sock, msg, '✅');
      return startSession({ msg, sock, stickerBuffer, isAnimated: animated, pack, author, usedPrefix, command, ctx });
    } catch (e) {
      console.error('[asticker]', e);
      await react(sock, msg, '❌');
      return msg.reply(`> An unexpected error occurred while executing command *${usedPrefix + command}*. Please try again or contact support if the issue persists.\n> [Error: *${e.message}*]`);
    }
  },
};

// ───────────────────────── before: audio suelto durante la sesión ─────────────────────────
export async function before({ msg, sock }) {
  try {
    if (!msg || msg.key?.fromMe || !sessions.size) return;
    const session = sessions.get(sessionKey(msg));
    if (!session || session.processing) return;
    if (Date.now() > session.expiresAt) return clearSession(sessionKey(msg));

    const own = infoOf(msg);
    const quoted = msg.quoted;
    const q = infoOf(quoted);
    const text = String(msg.text || '').trim();
    const directAudio = own.kind === 'audio';
    const replyToAudio = !text && q.kind === 'audio'; // responder a un audio SIN escribir nada
    if (!directAudio && !replyToAudio) return;
    await finishSession(msg, sock, session, directAudio ? msg : quoted, directAudio ? own : q);
  } catch (e) { console.error('[asticker before]', e); }
}

// ───────────────────────── Formas y efectos (idénticos a sticker.js) ─────────────────────────
const SHAPES = { '-c': 'circle', '-t': 'triangle', '-s': 'star', '-r': 'roundrect', '-h': 'hexagon', '-d': 'diamond', '-f': 'frame', '-b': 'border', '-w': 'wave', '-m': 'mirror', '-o': 'octagon', '-y': 'pentagon', '-e': 'ellipse', '-z': 'cross', '-v': 'heart', '-x': 'cover', '-i': 'contain' };
const EFFECTS = { '-blur': 'blur', '-sepia': 'sepia', '-sharpen': 'sharpen', '-brighten': 'brighten', '-darken': 'darken', '-invert': 'invert', '-grayscale': 'grayscale', '-rotate90': 'rotate90', '-rotate180': 'rotate180', '-flip': 'flip', '-flop': 'flop', '-normalice': 'normalise', '-negate': 'negate', '-tint': 'tint' };

const buildFFmpegFilters = (effects, size = 512) => {
  const W = size;
  const H = size;
  const filters = [];
  const shape = effects.find(e => e.type === 'shape')?.value;
  const effectList = effects.filter(e => e.type === 'effect').map(e => e.value);
  if (shape === 'contain') {
    // -i: todo el contenido visible, con bordes transparentes (así salen los videos verticales como "teléfono")
    filters.push(`scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos`);
    filters.push(`pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`);
  } else {
    // por defecto: llena el cuadrado y recorta lo que sobra al centro (video vertical → sticker cuadrado)
    filters.push(`scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos`);
    filters.push(`crop=${W}:${H}`);
  }
  filters.push('setsar=1'); // evita que videos con pixel no cuadrado salgan estirados
  filters.push('format=rgba');
  for (const effect of effectList) {
    switch (effect) {
      case 'blur': filters.push('gblur=sigma=5'); break;
      case 'sepia': filters.push('colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131'); break;
      case 'sharpen': filters.push('unsharp=5:5:1.0:5:5:0.0'); break;
      case 'brighten': filters.push('eq=brightness=0.05'); break;
      case 'darken': filters.push('eq=brightness=-0.05'); break;
      case 'invert': case 'negate': filters.push('negate'); break;
      case 'grayscale': filters.push('hue=s=0'); break;
      case 'rotate90': filters.push('transpose=1'); break;
      case 'rotate180': filters.push('rotate=PI'); break;
      case 'flip': filters.push('hflip'); break;
      case 'flop': filters.push('vflip'); break;
      case 'normalice': filters.push('normalize'); break;
      case 'tint': filters.push('colorchannelmixer=1:0:0:0:0:0.5:0:0:0:0:0.5'); break;
    }
  }
  if (shape === 'mirror') filters.push('hflip');
  if (shape && !['cover', 'contain', 'mirror', 'border', 'frame'].includes(shape)) {
    const cx = W / 2;
    const cy = H / 2;
    const r = Math.min(W, H) / 2;
    let alphaExpr = '';
    switch (shape) {
      case 'circle': alphaExpr = `if(lte((X-${cx})*(X-${cx})+(Y-${cy})*(Y-${cy}),${r * r}),255,0)`; break;
      case 'triangle': alphaExpr = `if(gte(Y,${H * 0.1})*lte(Y,${H * 0.9})*lte(abs(X-${cx}),((${H * 0.9}-Y)*0.6)),255,0)`; break;
      case 'star': alphaExpr = `if(lte(hypot(X-${cx},Y-${cy}),${W * 0.25}+${W * 0.1}*cos(5*atan2(Y-${cy},X-${cx}))),255,0)`; break;
      case 'roundrect': { const rad = 50; alphaExpr = `if(lte(if(gte(X,${rad})*lte(X,${W - rad})*gte(Y,0)*lte(Y,${H}),0,if(gte(Y,${rad})*lte(Y,${H - rad})*gte(X,0)*lte(X,${W}),0,if(lte(X,${rad})*lte(Y,${rad}),(X-${rad})*(X-${rad})+(Y-${rad})*(Y-${rad}),if(gte(X,${W - rad})*lte(Y,${rad}),(X-${W - rad})*(X-${W - rad})+(Y-${rad})*(Y-${rad}),if(lte(X,${rad})*gte(Y,${H - rad}),(X-${rad})*(X-${rad})+(Y-${H - rad})*(Y-${H - rad}),(X-${W - rad})*(X-${W - rad})+(Y-${H - rad})*(Y-${H - rad})))))),${rad * rad}),255,0)`;
        break;
      }
      case 'hexagon': alphaExpr = `if(lte(hypot(X-${cx},Y-${cy}),${W * 0.4}*cos(PI/6)/cos(mod(atan2(Y-${cy},X-${cx}),PI/3)-PI/6)),255,0)`; break;
      case 'diamond': alphaExpr = `if(lte(abs(X-${cx})+abs(Y-${cy}),${r}),255,0)`; break;
      case 'wave': alphaExpr = `if(lte(abs(Y-(${cy}+${H * 0.05}*sin(X*0.05))),${H * 0.4}),255,0)`; break;
      case 'octagon': alphaExpr = `if(lte(hypot(X-${cx},Y-${cy}),${W * 0.4}*cos(PI/8)/cos(mod(atan2(Y-${cy},X-${cx}),PI/4)-PI/8)),255,0)`; break;
      case 'pentagon': alphaExpr = `if(lte(hypot(X-${cx},Y-${cy}),${W * 0.4}*cos(PI/5)/cos(mod(atan2(Y-${cy},X-${cx}),2*PI/5)-PI/5)),255,0)`; break;
      case 'ellipse': alphaExpr = `if(lte(((X-${cx})*(X-${cx}))/(${(W * 0.45) * (W * 0.45)})+((Y-${cy})*(Y-${cy}))/(${(H * 0.4) * (H * 0.4)}),1),255,0)`; break;
      case 'cross': alphaExpr = `if(gt(lte(abs(X-${cx}),${W * 0.15})*lte(abs(Y-${cy}),${H * 0.45})+lte(abs(Y-${cy}),${H * 0.15})*lte(abs(X-${cx}),${W * 0.45}),0),255,0)`; break;
      case 'heart': alphaExpr = `if(lte(pow((X-${cx})/(${W * 0.3})*(X-${cx})/(${W * 0.3})+(Y-${cy})/(${H * 0.3})*(Y-${cy})/(${H * 0.3})-1,3)-((X-${cx})/(${W * 0.3})*(X-${cx})/(${W * 0.3}))*pow((Y-${cy})/(${H * 0.3}),3),0),255,0)`; break;
    }
    if (alphaExpr) filters.push(`geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='${alphaExpr}'`);
  }
  if (shape === 'border') filters.push(`drawbox=x=0:y=0:w=${W}:h=${H}:color=white@0.9:t=10`);
  if (shape === 'frame') filters.push(`drawbox=x=15:y=15:w=${W - 30}:h=${H - 30}:color=white@0.7:t=8`);
  filters.push('format=yuva420p');
  return filters.join(',');
};
