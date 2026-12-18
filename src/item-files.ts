// Local fork: files attached to an item's comments (`orca bot item comment --file`). The CLI lists
// them on the event as `data.images: [{ name, path, bytes }]`; Orca keeps the files under its
// `agent-session-attachments` folder. The board's frame can't read files: the worker reads them,
// only from that folder, and hands images over in base64 pieces (shown as `data:` URIs, which the
// plugin frame allows); other files are opened with the system, or shown in their folder.
import { closeSync, openSync, readSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import { CliError } from './board'
import { extensionOf, IMAGE_MAX_BYTES, imageType } from './file-kinds'

export { IMAGE_MAX_BYTES, imageType }

/** Raw bytes per piece handed to the frame (about 256 KiB of base64). A multiple of 3, so the
 *  pieces' base64 joins into the whole file's. */
export const FILE_PIECE = 192 * 1024

/** Kinds the system may open directly: documents and pictures, never programs or scripts. Anything
 *  else is shown in its folder instead. */
const SAFE_TO_OPEN = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'svg',
  'pdf',
  'txt',
  'md',
  'log',
  'csv',
  'tsv',
  'json',
  'yaml',
  'yml',
  'xml',
  'html',
  'htm',
  'docx',
  'xlsx',
  'pptx',
  'zip',
  'mp4',
  'mov',
  'mp3',
  'wav'
])

export function safeToOpen(name: string): boolean {
  return SAFE_TO_OPEN.has(extensionOf(name))
}

export type FilesEnv = { platform?: NodeJS.Platform; env?: Record<string, string | undefined>; home?: string }

/** Where Orca keeps message and comment attachments on this computer. */
export function attachmentsRoot(deps: FilesEnv = {}): string {
  const platform = deps.platform ?? process.platform
  const env = deps.env ?? process.env
  const home = deps.home ?? homedir()
  if (platform === 'win32') {
    const appData = env.APPDATA?.trim() || win32.join(home, 'AppData', 'Roaming')
    return win32.join(appData, 'orca', 'agent-session-attachments')
  }
  if (platform === 'darwin') {
    return posix.join(home, 'Library', 'Application Support', 'orca', 'agent-session-attachments')
  }
  const config = env.XDG_CONFIG_HOME?.trim() || posix.join(home, '.config')
  return posix.join(config, 'orca', 'agent-session-attachments')
}

/** Whether `file` (already resolved) is inside `root` (already resolved), not the root itself. */
export function isInside(file: string, root: string, platform: NodeJS.Platform = process.platform): boolean {
  const path = platform === 'win32' ? win32 : posix
  const fold = (value: string): string => (platform === 'win32' || platform === 'darwin' ? value.toLowerCase() : value)
  const relative = path.relative(fold(root), fold(file))
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

/**
 * The real path of an attachment, after checking it is a file inside Orca's attachments folder
 * (links followed first, so none leads out of it). Throws `forbidden` or `not_found` otherwise.
 */
export function checkedAttachment(path: unknown, root = attachmentsRoot()): { path: string; size: number } {
  if (typeof path !== 'string' || path.length === 0 || path.length > 1024 || path.includes('\0')) {
    throw new CliError('not an attachment path', 'invalid_argument')
  }
  let real: string
  let realRoot: string
  try {
    realRoot = realpathSync.native(root)
    real = realpathSync.native(path)
  } catch {
    throw new CliError('the attachment is not there any more', 'not_found')
  }
  if (!isInside(real, realRoot)) {
    throw new CliError('only files in Orca\'s attachments folder can be read', 'forbidden')
  }
  const stat = statSync(real)
  if (!stat.isFile()) {
    throw new CliError('not a file', 'forbidden')
  }
  return { path: real, size: stat.size }
}

/** One base64 piece of an attachment image, from `offset`. Refuses non-images and big files. */
export function readImagePiece(
  path: unknown,
  offset: unknown,
  root = attachmentsRoot()
): { type: string; size: number; offset: number; data: string; done: boolean } {
  const file = checkedAttachment(path, root)
  const type = imageType(file.path)
  if (!type) {
    throw new CliError('only images are shown on the board', 'forbidden')
  }
  if (file.size > IMAGE_MAX_BYTES) {
    throw new CliError(`the image is larger than ${IMAGE_MAX_BYTES / 1024 / 1024} MB`, 'too_large')
  }
  const at = typeof offset === 'number' && Number.isSafeInteger(offset) && offset >= 0 ? offset : 0
  const length = Math.max(0, Math.min(FILE_PIECE, file.size - at))
  const buffer = Buffer.alloc(length)
  const fd = openSync(file.path, 'r')
  try {
    let read = 0
    while (read < length) {
      const n = readSync(fd, buffer, read, length - read, at + read)
      if (n === 0) {
        break
      }
      read += n
    }
  } finally {
    closeSync(fd)
  }
  return { type, size: file.size, offset: at, data: buffer.toString('base64'), done: at + length >= file.size }
}
