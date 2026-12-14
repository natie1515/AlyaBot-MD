import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import db from '#db';
import { startSubBot } from './subbot.js';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const MAX_SUBS = 20;

const rtx = '`✤` Vincula tu *cuenta Premium* usando el *código.*\n\n> ✥ Sigue las *instrucciones*\n\n*›* Click en los *3 puntos*\n*›* Toque *dispositivos vinculados*\n*›* Vincular *nuevo dispositivo*\n*›* Selecciona *Vincular con el número de teléfono*\n\nꕤ *`Importante`*\n> ₊·( 🜸 ) ➭ Este *Código* solo funciona en el *número que lo solicito*\n> ₊·( 🜸 ) ➭ Tu token se gasta cuando el bot quede conectado.';

export default {
  command: ['codeprem', 'codepremium'],
  category: 'socket',
  description: 'Vincula un socket Premium con un token y un código de 8 dígitos (solo en el privado del bot principal).',
  run: async ({ msg, sock: client, args, usedPrefix: prefix = '#', command = 'codeprem' }) => {
    const usage = `✦ *Vincular socket Premium*\n\n› *${prefix}${command} <token> <número>*\n\nEjemplo:\n› *${prefix}${command} NEKO-XXXXXXXXXXXXXXXXXXXXXXXX 573001234567*\n\nEl número va con código de país, sin + ni espacios. Si no lo pones, se usa el tuyo.`;

    if (msg.isGroup) return client.reply(msg.chat, '✖ Este comando solo se puede usar en el *privado del bot principal*, no en grupos.', msg);
    if (client.sessionFolder || client.panelSocketId || (global.conns || []).includes(client))
      return client.reply(msg.chat, '✖ Este comando solo se puede usar en el *privado del bot principal*.', msg);

    const token = String(args[0] || '').trim().toUpperCase();
    if (!token) return client.reply(msg.chat, usage, msg);
    const phone = String(args[1] || msg.sender.split('@')[0]).replace(/\D/g, '');
    if (phone.length < 8 || phone.length > 15) return client.reply(msg.chat, '✖ Número inválido. Escríbelo con código de país, sin + ni espacios.\n\n' + usage, msg);

    const tokens = global.panelTokens;
    if (!tokens) return client.reply(msg.chat, '✖ El panel todavía no está listo. Inténtalo de nuevo en unos segundos.', msg);

    const user = await db.getUser(msg.sender);
    const wait = (Number(user.Subs) || 0) + 120000 - Date.now();
    if (wait > 0) return client.reply(msg.chat, `❖ Debes esperar *${Math.ceil(wait / 1000)} s* para volver a intentar vincular un socket.`, msg);

    const subsPath = path.join(dirname, '../../Sessions/Subs');
    const used = fs.existsSync(subsPath)
      ? fs.readdirSync(subsPath).filter((d) => fs.existsSync(path.join(subsPath, d, 'creds.json'))).length
      : 0;
    if (used >= MAX_SUBS) return client.reply(msg.chat, '✎ No se han encontrado espacios disponibles para registrar un `Sub-Bot`.', msg);

    // Solo se reserva: el token se gasta cuando el bot conecte de verdad.
    const reserved = tokens.reserve(token, phone);
    if (!reserved.ok) return client.reply(msg.chat, '✖ ' + reserved.error, msg);

    await client.reply(msg.chat, `✦ Token válido: *${reserved.label}* de Premium.\nGenerando tu código de 8 dígitos para *+${phone}*...`, msg);
    try {
      await startSubBot(msg, client, rtx, true, phone, msg.chat, true, null, { token, who: msg.sender, phone });
      await db.updateUser(msg.sender, 'Subs', Date.now());
    } catch (error) {
      tokens.release(token, phone);
      console.error('[codeprem]', error?.message || error);
      return client.reply(msg.chat, '✖ No se pudo iniciar la vinculación. Tu token no se gastó, inténtalo de nuevo.', msg);
    }
  },
};
