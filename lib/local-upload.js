// Aloja los archivos en el propio host (data/uploads). El panel los sirve en <dominio>/uploads/<archivo>.
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'

export const UPLOAD_DIR = path.resolve('data', 'uploads')

const extByMime = {
  'image/png': 'png', 'image/jpg': 'jpg', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/wav': 'wav',
  'application/pdf': 'pdf',
}

export const publicBase = () =>
  String(global.publicUrl || process.env.PANEL_BASE_URL || 'https://senkosan.skyultraplus.online').replace(/\/+$/, '')

/**
 * Guarda un buffer y devuelve su URL pública.
 * ttlMs > 0 borra el archivo pasado ese tiempo (para archivos temporales); 0 = permanente.
 */
export async function saveLocal(buffer, mime = '', { prefix = 'file', ttlMs = 0 } = {}) {
  const clean = String(mime).split(';')[0].trim().toLowerCase()
  const ext = extByMime[clean] || (clean.includes('/') ? clean.split('/')[1].replace(/[^a-z0-9]/g, '').slice(0, 5) : '') || 'bin'
  await fs.promises.mkdir(UPLOAD_DIR, { recursive: true })
  const name = `${prefix}-${crypto.randomUUID()}.${ext}`
  const file = path.join(UPLOAD_DIR, name)
  await fs.promises.writeFile(file, buffer)
  if (ttlMs > 0) setTimeout(() => fs.promises.unlink(file).catch(() => {}), ttlMs).unref?.()
  return `${publicBase()}/uploads/${name}`
}
