// Local fork: files the owner attaches with the box's "+". The board's frame can read a picked file
// but never learns its path, so it uploads the bytes in base64 pieces; the worker writes them under
// the board folder's `.replies/files/<id>/<name>` and sends that path with `--file`. Removed once
// sent, and swept when left behind.
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { CliError } from './board'

/** One file at most this big; all files of one reply together at most `ATTACH_TOTAL_MAX`. */
export const ATTACH_FILE_MAX = 10 * 1024 * 1024
export const ATTACH_TOTAL_MAX = 25 * 1024 * 1024
export const ATTACH_COUNT_MAX = 10
/** Uploads not sent within this long are removed. */
const STALE_MS = 6 * 60 * 60 * 1000
const ID = /^[0-9a-f-]{36}$/

/** A file name safe to create on any OS: no folders, no reserved characters, not empty. */
export function safeFileName(name: string): string {
  const base = basename(String(name).replace(/\\/g, '/'))
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 120)
  return base || 'file'
}

type Upload = { path: string; name: string; size: number; written: number; done: boolean; at: number }

export class AttachmentStore {
  private readonly uploads = new Map<string, Upload>()

  constructor(
    private readonly folder: () => string,
    private readonly now: () => number = Date.now
  ) {}

  begin(name: unknown, size: unknown): string {
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0 || size > ATTACH_FILE_MAX) {
      throw new CliError(`an attachment can be at most ${ATTACH_FILE_MAX / 1024 / 1024} MB`, 'too_large')
    }
    this.sweep()
    const id = randomUUID()
    const dir = join(this.folder(), id)
    mkdirSync(dir, { recursive: true })
    const safe = safeFileName(typeof name === 'string' ? name : 'file')
    const path = join(dir, safe)
    rmSync(path, { force: true })
    this.uploads.set(id, { path, name: safe, size, written: 0, done: false, at: this.now() })
    return id
  }

  chunk(id: unknown, data: unknown): void {
    const upload = this.get(id)
    if (upload.done || typeof data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) {
      throw new CliError('a bad attachment piece', 'invalid_argument')
    }
    const bytes = Buffer.from(data, 'base64')
    if (upload.written + bytes.length > upload.size) {
      throw new CliError('the attachment is bigger than it said', 'invalid_argument')
    }
    appendFileSync(upload.path, bytes)
    upload.written += bytes.length
  }

  end(id: unknown): void {
    const upload = this.get(id)
    if (upload.written !== upload.size) {
      throw new CliError('the attachment did not arrive whole', 'invalid_argument')
    }
    if (upload.size === 0 && !existsSync(upload.path)) {
      appendFileSync(upload.path, Buffer.alloc(0))
    }
    upload.done = true
  }

  /** The finished uploads for these ids, checked against the limits. */
  files(ids: unknown): { path: string; name: string }[] {
    if (ids === undefined) {
      return []
    }
    if (!Array.isArray(ids) || ids.length > ATTACH_COUNT_MAX) {
      throw new CliError(`at most ${ATTACH_COUNT_MAX} attachments`, 'invalid_argument')
    }
    const uploads = ids.map((id) => this.get(id))
    if (uploads.some((upload) => !upload.done || !existsSync(upload.path))) {
      throw new CliError('an attachment is gone; attach it again', 'attachment_gone')
    }
    if (uploads.reduce((total, upload) => total + upload.size, 0) > ATTACH_TOTAL_MAX) {
      throw new CliError(`attachments can be at most ${ATTACH_TOTAL_MAX / 1024 / 1024} MB together`, 'too_large')
    }
    return uploads.map((upload) => ({ path: upload.path, name: upload.name }))
  }

  drop(id: unknown): void {
    if (typeof id === 'string' && ID.test(id)) {
      this.uploads.delete(id)
      rmSync(join(this.folder(), id), { recursive: true, force: true })
    }
  }

  /** Removes uploads older than a few hours, also ones left by an earlier run of the worker. */
  sweep(): void {
    const cutoff = this.now() - STALE_MS
    for (const [id, upload] of this.uploads) {
      if (upload.at < cutoff) {
        this.drop(id)
      }
    }
    let names: string[] = []
    try {
      names = readdirSync(this.folder())
    } catch {
      return
    }
    for (const name of names) {
      if (ID.test(name) && !this.uploads.has(name)) {
        try {
          if (statSync(join(this.folder(), name)).mtimeMs < cutoff) {
            rmSync(join(this.folder(), name), { recursive: true, force: true })
          }
        } catch {
          // gone already
        }
      }
    }
  }

  private get(id: unknown): Upload {
    const upload = typeof id === 'string' && ID.test(id) ? this.uploads.get(id) : undefined
    if (!upload) {
      throw new CliError('an attachment is gone; attach it again', 'attachment_gone')
    }
    return upload
  }
}
