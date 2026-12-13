import db from "#db"
import fs from 'fs';
import path from 'path';

export default {
  command: ['logout'],
  category: 'socket',
    run: async ({ msg, sock, args, command, text, usedPrefix: prefix }) => {
    // Los sockets creados desde el panel usan una carpeta con id propio (no el número), por eso se usa la ruta real de la sesión.
    const sessionPath = sock.sessionFolder && fs.existsSync(sock.sessionFolder) ? sock.sessionFolder : null

    if (!sessionPath) {
      return msg.reply('✎ Este comando solo puede ser usado desde una instancia de Sub-Bot.')
    }

    try {
      await msg.reply('✐ Cerrando sesión del Socket...')
      await sock.logout()

      setTimeout(() => {
        if (fs.existsSync(sessionPath)) {
          fs.rmSync(sessionPath, { recursive: true, force: true })
        }
      }, 2000)

      setTimeout(() => {
      }, 3000)
    } catch (err) {
      await msg.reply(msgglobal)
    }
  },
};
