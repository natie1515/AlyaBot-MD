import db from "#db";
import { commands } from '../../lib/system/comandos.js';
import { linksPreview } from '#serialize';
import { isPremiumSocket } from '#premium';

export default {
  command: ['allmenu', 'help', 'menu'],
  category: 'info',
  run: async ({ msg, sock, args, usedPrefix: prefix }) => {
    try {
      const botId = sock?.user?.id.split(':')[0] + '@s.whatsapp.net' || '';
      const botSettings = await db.getSettings(botId);
      const botname = botSettings.namebot || '';
      const botname2 = botSettings.namebot2 || '';
      const banner = botSettings.banner || '';
      const owner = botSettings.owner || '';
      const links = botSettings.link || '';
      const link = global.publicUrl || 'https://senkosan.skyultraplus.online';

      const oficialId = global?.sock
        ? global.sock.user.id.split(':')[0] + '@s.whatsapp.net'
        : '';
      const isOficialBot = botId === oficialId;
      const botType = isOficialBot
        ? 'Owner'
        : isPremiumSocket(sock)
          ? 'Sub Bot Premium'
          : 'Sub Bot Gratis';

      const own = await db.getUser(owner);
      const categoryArg = args[0]?.toLowerCase();
      const categories = {};

      for (const command of commands) {
        const category = command.category || 'otros';
        if (!categories[category]) categories[category] = [];
        categories[category].push(command);
      }

      const categoryDescriptions = {
        anime: 'Comandos de reacciones de anime.',
        download: 'Comandos de descargas para descargar archivos de varias fuentes.',
        economia: 'Comandos de economía para ganar dinero y divertirte con tus amigos.',
        gacha: 'Comandos de Gacha para reclamar e intercambiar personajes.',
        grupo: 'Comandos para administradores de grupos.',
        ia: 'Comandos de Inteligencia Artificial.',
        info: 'Comandos de información general del bot.',
        nsfw: 'Comandos NSFW (contenido para adultos).',
        profile: 'Comandos de perfil para ver y configurar tu perfil.',
        search: 'Comandos de búsqueda en diferentes plataformas.',
        sockets: 'Comandos para registrar y administrar tu propio bot.',
        stickers: 'Comandos de stickers para crear y gestionar stickers.',
        utils: 'Comandos de utilidades para el día a día del bot.'
      };

      const availableCategories = Object.keys(categories).map(c => c.toLowerCase());

      if (categoryArg && !availableCategories.includes(categoryArg)) {
        return msg.reply(
          `《✤》 La categoría *${categoryArg}* no fue encontrada.\\n\\n> Categorías disponibles:\\n${availableCategories.map(c => `› ${prefix}${c}`).join('\\n')}`
        );
      }

      const uptime = (seconds) => {
        const days = Math.floor(seconds / 86400);
        const hours = Math.floor((seconds % 86400) / 3600);
        const minutes = Math.floor((seconds % 3600) / 60);
        return [
          days ? `${days} día${days === 1 ? '' : 's'}` : '',
          hours ? `${hours} hora${hours === 1 ? '' : 's'}` : '',
          minutes ? `${minutes} minuto${minutes === 1 ? '' : 's'}` : ''
        ].filter(Boolean).join(' ') || 'menos de un minuto';
      };

      const website = links || link;
      let menu = `> Hola ${botname2 || botname || 'Pack Stickers'}, soy Alya₍ᐢ..ᐢ₎
¡Buenos días! Aquí tienes el menú de mis comandos.

࿆ㅤ໋︵ּㅤׄ⏜ּㅤ֯✿ִㅤ⃞ׄ𑁍⃞ㅤִ❀֯ㅤּ⏜ׄㅤּ︵  ࿆
: ̗̀〄 ʙᴏᴛ › ${botname2 || botname || 'Alya'}
: ̗̀☁︎ ᴡᴇʙ › ${website}
: ̗̀ꕥ ᴛɪᴘᴏ › ${botType}
: ̗̀☄︎ ᴀᴄᴛɪᴠᴏ › ${uptime(process.uptime())}
: ̗̀❀ ᴄᴍᴅs › ${commands.length}

𐚁 ֹ ִ LISTA DE COMANDOS ! ୧ ֹ ִ

> ૮(˶ᵔᕕᔔ˶)ა Usa ${prefix}menu cats para ver una categoría específica

> ૮(˶ᵔᕕᔔ˶)ა Conéctate como subbot en nuestra web oficial:
✐ ${link}

${String.fromCharCode(8206).repeat(4000)}`;

      for (const [category, cmds] of Object.entries(categories)) {
        if (categoryArg && category.toLowerCase() !== categoryArg) continue;

        const catName = category.toUpperCase();
        const description = categoryDescriptions[category.toLowerCase()]
          || `Comandos de ${catName.toLowerCase()}.`;

        menu += `
╭╼ׅࣶ፝֟╾╌ֵ╾͜─ํ͜┈ְ ࣭࣪⢏࣭ࣧ⢢࣭ׄ᎐፝֟͟͝᎐࣭ׄ⡔࣭ࣧ⡹࣭࣭ׄ࣪ ְ┈ํ͜─͜╼ꨪᰰ╾࣮╌╼ࣶׅ፝֟╾╮
✐ CATEGORÍA ${catName}

`;

        cmds.forEach((cmd) => {
          const aliases = (cmd.alias || [])
            .map((a) => {
              const aliasClean = a.split(/[\\/#!+.\\-]+/).pop().toLowerCase();
              return `${prefix}${aliasClean}`;
            })
            .join(' • ');

          menu += `₍ᐢ..ᐢ₎ ᜒ ${aliases} ${cmd.uso ? `+ ${cmd.uso}` : ''}

> 〄 ${cmd.desc}

`;
        });

        menu += `╰╼ׅࣶ፝֟╾╌ֵ╾͜─ํ͜┈ְ ࣭࣪⢏࣭ࣧ⢢࣭ׄ᎐፝֟͟͝᎐࣭ׄ⡔࣭ࣧ⡹࣭ׄ ְ┈ํ͜─͜╼ꨪᰰ╾࣮╌╼ࣶׅ፝֟╾╯

`;
      }

      const isVideo =
        banner.includes('.mp4') ||
        banner.includes('.gif') ||
        banner.includes('.webm');

      const contextBase = {
        mentionedJid: null,
        isForwarded: false,
        /*forwardedNewsletterMessageInfo: {
          newsletterJid: "",
          serverMessageId: 0,
          newsletterName: "Canal Oficial",
        },*/
      };

      if (isVideo) {
        return sock.sendMessage(
          msg.chat,
          {
            video: { url: banner },
            caption: menu.trim(),
            contextInfo: contextBase,
          },
          { quoted: msg }
        );
      }

      const preview = link && banner
        ? await linksPreview(sock, banner).then((imageMessage) => ({
            'canonical-url': link,
            'matched-text': link,
            title: botname,
            description: `${botname2}, Built With 🤍`,
            jpegThumbnail: imageMessage?.jpegThumbnail
              ? Buffer.from(imageMessage.jpegThumbnail)
              : undefined,
            highQualityThumbnail: imageMessage || undefined,
          }))
        : undefined;

      return sock.sendMessage(
        msg.chat,
        { text: menu, linkPreview: preview, contextInfo: contextBase },
        { quoted: msg }
      );
    } catch (e) {
      await msg.reply(msgglobal);
    }
  },
};