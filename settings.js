import fs from 'fs';
import { watchFile, unwatchFile } from 'fs'
import { fileURLToPath } from 'url'

global.owner = ['5492916450307']

/* API usada por los demás comandos (IA, NSFW, gacha, etc.). Los descargadores usan global.APIs (abajo). */

global.api = {
  url: 'https://api.stellarwa.xyz',
  key: 'NekoWare@Stellar' 
}

global.APIs = {
  MelodyApi: {
    url: process.env.MELODIA_API_URL || 'https://api.melodiaauris.qzz.io',
    key: process.env.MELODIA_API_KEY || '1cxzmh582IjSRMteBpzkxV7Ek5QtRNjrmGoDXnE6exfShhKu'
  },
  yupra: { url: 'https://api.yupra.my.id', key: null },
  delirius: { url: 'https://api.delirius.store', key: null },
  siputzx: { url: 'https://api.siputzx.my.id', key: null }
}
global.APIs.melodia = global.APIs.MelodyApi
global.APIs.MelodiaApi = global.APIs.MelodyApi

global.downloadProgress = {
  enabled: true,
  style: 'blocks',
  width: 16,
  updateMs: 2200,
  minBytes: 512 * 1024,
  maxRawBytes: 120 * 1024 * 1024
}

global.msgglobal = '《✧》 Se encontró un error en este comando, intenta mas tarde.\n> ✿ Si el error persiste, reportalo con el comando *#report*.'
global.dev = `Nekora Bot Manager`

global.mess = {
  socket: '(∩´͈ ᴖ `͈∩ ྀི) Este comando solo puede ser ejecutado por un Socket.',
  admin: '٩ʕ◕౪◕ʔو Este comando solo puede ser ejecutado por los Administradores del Grupo.',
  botAdmin: '(𓂂꜆◕⩊◕꜀𓂂) Este comando solo puede ser ejecutado si el Socket es Administrador del Grupo.',
  nsfw: '(•ૢ⚈͒⌄⚈͒•ૢ) Los comandos de *NSFW* están desactivados en este grupo.',
  comandooff: 'ღゝ◡╹ )ノ Estos comandos estan desactivados en este grupo.'
}

global.my = {
ch: "120363420992828502@newsletter", // Oficial
ch2: "120363405689107729@newsletter" // Api
}

let file = fileURLToPath(import.meta.url)
watchFile(file, () => {
  unwatchFile(file)
  import(`${file}?update=${Date.now()}`)
})
