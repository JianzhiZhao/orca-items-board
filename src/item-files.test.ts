// Local fork: comment attachments, read only from Orca's attachments folder.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { normaliseEvent } from './board'
import { attachmentsRoot, checkedAttachment, FILE_PIECE, IMAGE_MAX_BYTES, imageType, isInside, readImagePiece, safeToOpen } from './item-files'

test('Orca\'s attachments folder, per system', () => {
  assert.equal(attachmentsRoot({ platform: 'win32', env: { APPDATA: 'C:\\Users\\a\\AppData\\Roaming' }, home: 'C:\\Users\\a' }), 'C:\\Users\\a\\AppData\\Roaming\\orca\\agent-session-attachments')
  assert.equal(attachmentsRoot({ platform: 'win32', env: {}, home: 'C:\\Users\\a' }), 'C:\\Users\\a\\AppData\\Roaming\\orca\\agent-session-attachments')
  assert.equal(attachmentsRoot({ platform: 'darwin', env: {}, home: '/Users/a' }), '/Users/a/Library/Application Support/orca/agent-session-attachments')
  assert.equal(attachmentsRoot({ platform: 'linux', env: {}, home: '/home/a' }), '/home/a/.config/orca/agent-session-attachments')
})

test('inside means under the folder, never the folder itself or beside it', () => {
  assert.equal(isInside('C:\\R\\att\\x\\a.png', 'C:\\r\\ATT', 'win32'), true)
  assert.equal(isInside('C:\\R\\att', 'C:\\R\\att', 'win32'), false)
  assert.equal(isInside('C:\\R\\att-evil\\a.png', 'C:\\R\\att', 'win32'), false)
  assert.equal(isInside('C:\\R\\other\\a.png', 'C:\\R\\att', 'win32'), false)
  assert.equal(isInside('/r/att/../etc/passwd', '/r/att', 'linux'), false)
})

test('only files in the folder are read; images in pieces that join; big files and non-images refused', () => {
  const base = mkdtempSync(join(tmpdir(), 'items-board-files-'))
  try {
    const root = join(base, 'agent-session-attachments')
    mkdirSync(join(root, 'u1'), { recursive: true })
    const bytes = Buffer.alloc(FILE_PIECE * 2 + 100, 7)
    bytes.write('\x89PNG', 0, 'latin1')
    writeFileSync(join(root, 'u1', 'shot.png'), bytes)
    writeFileSync(join(root, 'u1', 'run.exe'), 'MZ')
    writeFileSync(join(base, 'secret.png'), 'x')
    const code = (fn: () => unknown): string | undefined => {
      try {
        fn()
        return undefined
      } catch (error) {
        return (error as { code?: string }).code
      }
    }
    assert.equal(code(() => checkedAttachment(join(base, 'secret.png'), root)), 'forbidden')
    assert.equal(code(() => checkedAttachment(join(root, 'u1', '..', '..', 'secret.png'), root)), 'forbidden')
    assert.equal(code(() => checkedAttachment(join(root, 'u1'), root)), 'forbidden')
    assert.equal(code(() => checkedAttachment(join(root, 'u1', 'gone.png'), root)), 'not_found')
    assert.equal(code(() => checkedAttachment(42, root)), 'invalid_argument')
    assert.equal(code(() => readImagePiece(join(root, 'u1', 'run.exe'), 0, root)), 'forbidden')
    // Pieces from offset 0 until done; their base64 joins into the file's.
    const parts: string[] = []
    let offset = 0
    for (;;) {
      const piece = readImagePiece(join(root, 'u1', 'shot.png'), offset, root)
      assert.equal(piece.type, 'image/png')
      parts.push(piece.data)
      offset += Buffer.from(piece.data, 'base64').length
      if (piece.done) {
        break
      }
    }
    assert.equal(parts.length, 3)
    assert.equal(parts.join(''), bytes.toString('base64'))
    writeFileSync(join(root, 'u1', 'huge.png'), Buffer.alloc(IMAGE_MAX_BYTES + 1))
    assert.equal(code(() => readImagePiece(join(root, 'u1', 'huge.png'), 0, root)), 'too_large')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('kinds: pictures are images, programs are never opened directly', () => {
  assert.equal(imageType('a.PNG'), 'image/png')
  assert.equal(imageType('a.jpeg'), 'image/jpeg')
  assert.equal(imageType('a.svg'), null)
  assert.equal(safeToOpen('report.pdf'), true)
  assert.equal(safeToOpen('a.png'), true)
  assert.equal(safeToOpen('setup.exe'), false)
  assert.equal(safeToOpen('run.ps1'), false)
  assert.equal(safeToOpen('noext'), false)
})

test('a comment\'s files, as the CLI lists them under data.images', () => {
  const event = normaliseEvent({
    id: 'e581',
    kind: 'commented',
    actor: { kind: 'bot', botId: 'b1', chatId: null },
    data: {
      text: 'done',
      images: [
        { path: 'C:\\Users\\a\\AppData\\Roaming\\orca\\agent-session-attachments\\d59f\\options-dark-plus.png', name: 'options-dark-plus.png', bytes: 128413 },
        { path: 'C:\\x\\notes.pdf' },
        { name: 'no path' }
      ]
    },
    at: 1
  })
  assert.deepEqual(event?.attachments, [
    { name: 'options-dark-plus.png', path: 'C:\\Users\\a\\AppData\\Roaming\\orca\\agent-session-attachments\\d59f\\options-dark-plus.png', bytes: 128413 },
    { name: 'notes.pdf', path: 'C:\\x\\notes.pdf', bytes: null }
  ])
})
