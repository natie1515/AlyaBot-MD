import db from "#db"
import makeWASocket, { Browsers, makeCacheableSignalKeyStore, DisconnectReason, jidDecode, useMultiFileAuthState } from 'baileys';
import NodeCache from 'node-cache';
import handler from '#handler';
import events from '#events';
import qrcode from "qrcode";
import pino from 'pino';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import chalk from 'chalk';
import { smsg, patchGroupMetadata } from '#serialize';
import { isPremiumSocket, settingsFromConfig, grantBotPremiumMs, readPanelData } from '#premium';

const filename = fileURLToPath(import.meta.url);
const dirname = path.dirname(filename);

if (!global.conns) global.conns = [];
const msgRetryCounterCache = new NodeCache({ stdTTL: 0, checkperiod: 0 });
const userDevicesCache = new NodeCache({ stdTTL: 0, checkperiod: 0 });
const groupCache = new NodeCache({ stdTTL: 3600, checkperiod: 300 });
let reintentos = {};
let commandFlags = {};
global.SUBBOTSESSIONS = new Map()

// One live socket per session id, so a reconnect never leaves a second socket writing to the same creds.
const activeSockets = new Map();
const restartTimers = new Map();
const reconnects = {};

function endSocket(sock) {
  if (!sock) return;
  sock.ended = true;
  try { sock.ev.removeAllListeners(); } catch {}
  try { sock.end(undefined); } catch {}
  try { sock.ws?.close?.(); } catch {}
}

function dropConn(sock) {
  if (!Array.isArray(global.conns)) return;
  for (let i = global.conns.length - 1; i >= 0; i--) if (global.conns[i] === sock) global.conns.splice(i, 1);
}

/** Stops a sub-bot for good (used by the panel before deleting its session folder). */
export function stopSubBot(id, keepAttempts = false) {
  clearTimeout(restartTimers.get(id));
  restartTimers.delete(id);
  const sock = activeSockets.get(id);
  activeSockets.delete(id);
  if (!keepAttempts) delete reconnects[id];
  if (sock) { dropConn(sock); endSocket(sock); }
}
global.stopSubBot = stopSubBot;

/** Remove only the failed SubBot session so the owner can pair it again from zero. */
export async function cleanupFailedSubBot(id, sessionFolder, panelOptions = null, errorMessage = 'No se pudo conectar el SubBot.') {
  stopSubBot(id);
  try {
    const target = path.resolve(sessionFolder || path.join('./Sessions/Subs', id));
    const root = path.resolve('./Sessions/Subs');
    if (target.startsWith(root + path.sep)) fs.rmSync(target, { recursive: true, force: true });
  } catch (error) {
    console.error('[SUB-BOT cleanup]', error?.message || error);
  }
  global.panelSocketStatus?.(panelOptions?.socketId || id, 'deleted');
  try { await panelOptions?.onPairing?.({ error: errorMessage, cleanup: true }); } catch {}
}
global.cleanupFailedSubBot = cleanupFailedSubBot;

// A late write into a session folder that was just removed must not kill the whole bot process.
if (!global.__subbotRejectionGuard) {
  global.__subbotRejectionGuard = true;
  process.on('unhandledRejection', (reason) => {
    if (reason?.code === 'ENOENT' && /Sessions[\\/]/.test(String(reason.path || ''))) {
      console.log(chalk.gray('[ ✿  ]  Escritura tardía en una sesión eliminada (ignorada).'));
      return;
    }
    throw reason;
  });
}

const cleanJid = (jid = '') => jid.replace(/:\d+/, '').split('@')[0];

export async function startSubBot(
  msg,
  client,
  caption = '',
  isCode = false,
  phone = '',
  chatId = '',
  isCommand = false,
  panelOptions = null,
  grant = null, // { token, who, phone }: vinculación Premium por token (#codeprem)
) {
  const id = panelOptions?.socketId || phone || (msg?.sender || '').split('@')[0];
  if (!panelOptions) {
    try {
      const panelDB = readPanelData();
      const saved = panelDB.socketRecords?.[id];
      if (saved && saved.status !== 'deleted') panelOptions = { socketId: saved.id, ownerEmail: saved.email, ownerJid: saved.ownerJid, tier: saved.instance, config: saved.instance === 'premium' ? (saved.config || {}) : {} };
    } catch {}
  }
  const sessionFolder = `./Sessions/Subs/${id}`;
  const senderId = msg?.sender;
  if (grant && senderId) commandFlags[senderId] = true;

  stopSubBot(id, true);
  const { state, saveCreds } = await useMultiFileAuthState(sessionFolder);

  const msgStore = new Map();
  const msgLimit = 500;
  console.info = () => {};
  const clientes = makeWASocket({
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    browser: Browsers.windows('Chrome'),
    auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, pino({ level: 'silent' })) },
    shouldIgnoreJid: (jid) => jid.endsWith('@broadcast'),
    markOnlineOnConnect: true,
    generateHighQualityLinkPreview: true,
    syncFullHistory: false,
    keepAliveIntervalMs: 30_000,
    msgRetryCounterCache,
    userDevicesCache,
    getMessage: async (key) => msgStore.get(key.remoteJid + ':' + key.id),
  });
  patchGroupMetadata(clientes);

  clientes.isInit = false;
  clientes.commandTriggered = isCommand;
  clientes.triggerSender = senderId;
  clientes.triggerChatId = chatId;
  clientes.triggerClient = client;
  clientes.triggerIsCode = isCode;
  clientes.sessionFolder = sessionFolder;
  clientes.panelSocketId = panelOptions?.socketId || null;
  clientes.panelOwnerEmail = panelOptions?.ownerEmail || null;
  clientes.panelTier = panelOptions?.tier || 'free';
  clientes.panelOwnerJid = panelOptions?.ownerJid || null;
  clientes.panelConfig = panelOptions?.config || {};
  
  activeSockets.set(id, clientes);
  const safeSaveCreds = async () => {
    if (clientes.ended) return;
    try { await saveCreds(); }
    catch (e) {
      if (clientes.ended) return;
      if (e?.code === 'ENOENT') {
        try { fs.mkdirSync(sessionFolder, { recursive: true }); await saveCreds(); } catch {}
      } else console.error('[ ✿  ] No se pudieron guardar las credenciales:', e?.message || e);
    }
  };
  clientes.ev.on('creds.update', safeSaveCreds);

  clientes.decodeJid = (jid) => {
    if (!jid) return jid;
    if (/:\d+@/gi.test(jid)) {
      const decode = jidDecode(jid) || {};
      return (decode.user && decode.server && decode.user + '@' + decode.server) || jid;
    }
    return jid;
  };
  let bootTime = Date.now();
  let botReady = false;
  clientes.ev.on('messages.upsert', async ({ messages, type }) => {
    if (!botReady) return;
    if (type !== 'notify') return;
    for (const raw of messages) {
      if (raw?.message && raw?.key?.id) {
        const sid = raw.key.remoteJid + ':' + raw.key.id;
        msgStore.set(sid, raw.message);
        if (msgStore.size > msgLimit) msgStore.delete(msgStore.keys().next().value);
      }
      try {
        if (!raw?.message || raw.key?.remoteJid === 'status@broadcast') continue;
        if ((raw.messageTimestamp * 1000) < bootTime - 15_000) continue;
        if (raw.message.ephemeralMessage) raw.message = raw.message.ephemeralMessage.message;
        const m = await smsg(clientes, raw);
        if (typeof handler === 'function') handler(clientes, m, messages).catch((err) => console.error('[ ✿  ]  Main Sub »', err?.message || err));
      } catch (e) { console.log(e); }
    }
  });
  try { await events(clientes, null); } catch (err) { console.log(chalk.gray(`[ EVENT ERROR  ]  → ${err}`)); }

  clientes.ev.on('connection.update', async ({ connection, lastDisconnect, isNewLogin, qr }) => {
    if (isNewLogin) clientes.isInit = false;

    if (connection === 'open') {
      bootTime = Date.now();
      botReady = true;

      clientes.uptime = Date.now();
      clientes.isInit = true;
      clientes.panelConnectedAt = new Date().toISOString();
      clientes.userId = cleanJid(clientes.user?.id?.split('@')[0]);
      const botDir = clientes.userId + '@s.whatsapp.net';
      // Vinculación con #codeprem: el token se gasta ahora que el bot conectó de verdad y activa el Premium por su duración.
      if (grant && !grant.done) {
        try {
          const spent = global.panelTokens?.consume(grant.token, grant.who, grant.phone);
          if (spent?.ok) { grant.done = true; grant.label = spent.label; grant.until = grantBotPremiumMs(botDir, spent.ms).until; }
          else { grant.failed = spent?.error || 'No se pudo validar el token.'; console.error('[codeprem]', grant.failed); }
        } catch (error) { grant.failed = error?.message || String(error); console.error('[codeprem]', grant.failed); }
      }
      if (clientes.panelSocketId) {
        try {
          const socketSettings = await db.getSettings(botDir);
          if (clientes.panelOwnerJid) await db.updateSettings(botDir, 'owner', clientes.panelOwnerJid);
          // Solo un socket Premium con suscripción activa aplica la personalización guardada en el panel.
          if (isPremiumSocket(clientes)) {
            const cfg = clientes.panelConfig || {};
            const settings = settingsFromConfig(cfg);
            // Un prefijo elegido con #setbotprefix sobrevive a los reinicios; solo lo pisa una edición hecha desde la web.
            if (socketSettings.prefijoPersonalizado && cfg.prefixSource !== 'web') delete settings.prefijo;
            for (const [key, value] of Object.entries(settings)) await db.updateSettings(botDir, key, value);
          }
          clientes.panelSettingsId = botDir;
        } catch (error) { console.error('[panel socket config]', error?.message || error); }
      }
      
      for (let i = global.conns.length - 1; i >= 0; i--) {
        const c = global.conns[i];
        if (c !== clientes && (c.userId === clientes.userId || (clientes.panelSocketId && c.panelSocketId === clientes.panelSocketId))) global.conns.splice(i, 1);
      }
      if (!global.conns.includes(clientes)) global.conns.push(clientes);

      delete reintentos[clientes.userId || id];
      reconnects[id] = 0;
      global.panelSocketStatus?.(clientes.panelSocketId, 'online');
      await joinChannels(clientes);
      console.log(chalk.gray(`[ ✿  ]  SUB-BOT conectado: ${clientes.userId}`));

      const sentFlagFile = path.join(clientes.sessionFolder, 'msg_sent.flag');
      const hasSentMessage = fs.existsSync(sentFlagFile);

      if (clientes.commandTriggered && !hasSentMessage && clientes.triggerClient && clientes.triggerChatId) {

       const doneText = grant?.done
         ? `✦ *¡Socket Premium conectado!*\n\n› Duración: *${grant.label}*\n› Vence: *${new Date(grant.until).toLocaleString('es')}*\n\nYa puedes personalizar tu bot con *#setbotname*, *#setbanner*, *#setbotprefix* y más.`
         : grant?.failed
           ? `✎ Tu socket se conectó, pero el token no se pudo aplicar: ${grant.failed}\nQuedó como socket *Gratuito*.`
           : `✎ Has conectado un nuevo socket de tipo *Gratuito*.`;
       await client.sendMessage(msg.chat, { text: doneText }, { quoted: msg })

        fs.writeFileSync(sentFlagFile, '1'); 
        clientes.commandTriggered = false;
        
        if (commandFlags[clientes.triggerSender]) {
          delete commandFlags[clientes.triggerSender];
        }
      }
    }

    if (connection === 'close') {
      const reason = lastDisconnect?.error?.output?.statusCode || lastDisconnect?.reason || 0;
      clientes.isInit = false;
      botReady = false;
      dropConn(clientes);
      // Reflejar la desconexión inmediatamente en el panel; si no, panelSessions
      // puede conservar 'online' y el contador seguirá incluyendo este SubBot.
      global.panelSocketStatus?.(clientes.panelSocketId, 'disconnected');
      if (clientes.ended) return;

      const restart = (delay) => {
        clearTimeout(restartTimers.get(id));
        restartTimers.set(id, setTimeout(() => {
          restartTimers.delete(id);
          startSubBot(msg, client, caption, isCode, phone, chatId, isCommand, panelOptions, grant)
            .catch((e) => console.error(`[ ✿  ]  SUB-BOT ${id} no pudo reiniciarse:`, e?.message || e));
        }, delay));
      };

      // Do not erase pairing credentials automatically: a rejected/expired pairing must remain
      // available for diagnosis and must be explicitly unlinked by the account owner.
      if ([DisconnectReason.loggedOut, 403].includes(reason)) {
        const detail = lastDisconnect?.error?.message || lastDisconnect?.error?.output?.payload?.message || 'WhatsApp rechazó o cerró la vinculación.';
        console.error(chalk.red(`[ SUB-BOT ${id} ] WhatsApp cerró la vinculación (código ${reason}): ${detail}`));
        clientes.ended = true;
        await cleanupFailedSubBot(id, sessionFolder, panelOptions, `WhatsApp cerró la vinculación (código ${reason}): ${detail}`);
        return;
      }

      // Normal step right after scanning the QR / entering the code: reconnect at once with the same session.
      if (reason === DisconnectReason.restartRequired) { restart(500); return; }

      // Another device is using these credentials: reconnecting would only start a tug of war.
      if (reason === DisconnectReason.connectionReplaced) {
        console.log(chalk.gray(`[ ✿  ]  SUB-BOT ${id} reemplazado por otra sesión. No se reconecta.`));
        await cleanupFailedSubBot(id, sessionFolder, panelOptions, 'La sesión fue reemplazada por otro dispositivo. Intenta vincularla de nuevo.');
        return;
      }

      const attempt = (reconnects[id] = (reconnects[id] || 0) + 1);
      if (attempt > 8) {
        console.log(chalk.gray(`[ ✿  ]  SUB-BOT ${id} sin conexión tras ${attempt - 1} intentos. Usa #reload para reintentar.`));
        await cleanupFailedSubBot(id, sessionFolder, panelOptions, 'No se pudo conectar después de 8 intentos. La sesión temporal fue eliminada; vuelve a intentarlo.');
        return;
      }
      const delay = Math.min(30000, 2000 * 2 ** (attempt - 1));
      console.log(chalk.gray(`[ ✿  ]  SUB-BOT ${id} conexión cerrada (código ${reason || 'desconocido'}) → reintento ${attempt}/8 en ${Math.round(delay / 1000)}s`));
      restart(delay);
      return;
    }

    // La web utiliza exactamente el mismo momento de emparejamiento que #code:
    // esperar el evento QR de Baileys y entonces solicitar el código de 8 dígitos.
    if (qr && panelOptions?.onPairing && isCode && phone && !state.creds.registered && !clientes.panelPairingRequested) {
      clientes.panelPairingRequested = true;
      try {
        // Match the #code command: request the pairing code immediately on Baileys' QR event.
        if (clientes.ended || state.creds.registered) return;
        const pairingPhone = String(phone).replace(/\D/g, '');
        if (!pairingPhone || pairingPhone.length < 8 || pairingPhone.length > 15) {
          throw new Error('Número internacional inválido para solicitar el código de WhatsApp.');
        }
        const pairing = await clientes.requestPairingCode(pairingPhone);
        const code = pairing?.match(/.{1,4}/g)?.join('-') || pairing;
        if (!clientes.ended) await panelOptions.onPairing({ method: 'code', code });
      } catch (error) {
        clientes.panelPairingRequested = false;
        await cleanupFailedSubBot(id, sessionFolder, panelOptions, error?.message || String(error));
      }
    }

    if (qr && panelOptions?.onPairing && !isCode) {
      try {
        await panelOptions.onPairing({ method: 'qr', qr });
      } catch (error) { await panelOptions.onPairing({ error: error?.message || String(error) }); }
    }

    if (qr && isCode && phone && client && chatId && commandFlags[senderId]) {
      try {
        let codeGen = await clientes.requestPairingCode(phone);
        codeGen = codeGen.match(/.{1,4}/g)?.join("-") || codeGen;
        const msg2 = await msg.reply(caption);
        const msgCode = await msg.reply(codeGen);
        delete commandFlags[senderId];
        setTimeout(async () => {
          try {
            await client.sendMessage(chatId, { delete: msg2.key });
            await client.sendMessage(chatId, { delete: msgCode.key });
          } catch {}
        }, 60000);
      } catch (err) {
        console.error("[Código Error]", err);
      }
    }
    
    if (qr && !isCode && client && chatId && commandFlags[senderId]) {
      try {
        const msgQR = await client.sendMessage(msg.chat, { image: await qrcode.toBuffer(qr, { scale: 8 }), caption }, { quoted: msg });
        delete commandFlags[senderId];
        setTimeout(async () => {
          try {
            await client.sendMessage(chatId, { delete: msgQR.key });
          } catch {}
        }, 60000);
      } catch (err) {
        console.error("[QR Error]", err);
      }
    }
  });



  return clientes;
}

async function joinChannels(client) {
  for (const value of Object.values(global.my)) {
    if (typeof value === 'string' && value.endsWith('@newsletter')) {
      await client.newsletterFollow(value).catch(err => console.log(chalk.gray(`\n[ ✿ ] Error al seguir el canal ${value}`)));
    }
  }
}

export default {
  command: ['code', 'qr'],
  category: 'socket',
  run: async ({ msg, sock: client, args, command }) => {
    let user = await db.getUser(msg.sender);
    let time = user.Subs + 120000 || '';
    
    if (new Date() - user.Subs < 120000) {
      return client.reply(
        msg.chat,
        `❖ Debes esperar *${msToTime(time - new Date())}* para volver a intentar vincular un socket.`,
        msg,
      );
    }

    const subsPath = path.join(dirname, '../../Sessions/Subs');
    const subsCount = fs.existsSync(subsPath)
      ? fs.readdirSync(subsPath).filter((dir) => {
          const credsPath = path.join(subsPath, dir, 'creds.json');
          return fs.existsSync(credsPath);
        }).length
      : 0;

    const maxSubs = 20;
    if (subsCount >= maxSubs) {
      return client.reply(
        msg.chat,
        '✎ No se han encontrado espacios disponibles para registrar un `Sub-Bot`.',
        msg,
      );
    }


    commandFlags[msg.sender] = true;

    const rtx = '`✤` Vincula tu *cuenta* usando el *codigo.*\n\n> ✥ Sigue las *instrucciones*\n\n*›* Click en los *3 puntos*\n*›* Toque *dispositivos vinculados*\n*›* Vincular *nuevo dispositivo*\n*›* Selecciona *Vincular con el número de teléfono*\n\nꕤ *`Importante`*\n> ₊·( 🜸 ) ➭ Este *Código* solo funciona en el *número que lo solicito*';
    const rtx2 = "`✤` Vincula tu *cuenta* usando *codigo qr.*\n\n> ✥ Sigue las *instrucciones*\n\n*›* Click en los *3 puntos*\n*›* Toque *dispositivos vinculados*\n*›* Vincular *nuevo dispositivo*\n*›* Escanea el código *QR.*\n\n> ₊·( 🜸 ) ➭ Recuerda que no es recomendable usar tu cuenta principal para registrar un socket.";

    const isCode = /^(code)$/.test(command);
    const isCommands = /^(code|qr)$/.test(command);
    const isCommand = isCommands ? true : false;
    const caption = isCode ? rtx : rtx2;
    const phone = args[0] ? args[0].replace(/\D/g, '') : msg.sender.split('@')[0];

    await startSubBot(msg, client, caption, isCode, phone, msg.chat, isCommand);
    user.Subs = new Date() * 1;

    await db.updateUser(msg.sender, 'Subs', user.Subs);
  }
};

function msToTime(duration) {
  var milliseconds = parseInt((duration % 1000) / 100),
    seconds = Math.floor((duration / 1000) % 60),
    minutes = Math.floor((duration / (1000 * 60)) % 60),
    hours = Math.floor((duration / (1000 * 60 * 60)) % 24);
  hours = hours < 10 ? '0' + hours : hours;
  minutes = minutes > 0 ? minutes : '';
  seconds = seconds < 10 && minutes > 0 ? '0' + seconds : seconds;
  if (minutes) {
    return `${minutes} minuto${minutes > 1 ? 's' : ''}, ${seconds} segundo${seconds > 1 ? 's' : ''}`;
  } else {
    return `${seconds} segundo${seconds > 1 ? 's' : ''}`;
  }
}