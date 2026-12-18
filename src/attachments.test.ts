// Local fork: files from the box's "+", uploaded in base64 pieces and sent with --file.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { assert, test } from 'orca/testing'
import { ATTACH_FILE_MAX, AttachmentStore, safeFileName } from './attachments'

test('file names are made safe: no folders, no reserved characters', () => {
  assert.equal(safeFileName('../../etc/passwd'), 'passwd')
  assert.equal(safeFileName('C:\\Users\\x\\a:b*c?.png'), 'a_b_c_.png')
  assert.equal(safeFileName('...'), 'file')
  assert.equal(safeFileName('報告.pdf'), '報告.pdf')
})

test('an upload arrives in pieces, is checked whole, sent, and dropped', () => {
  const folder = mkdtempSync(join(tmpdir(), 'items-board-attach-'))
  try {
    const store = new AttachmentStore(() => folder)
    const id = store.begin('../note.txt', 11)
    store.chunk(id, Buffer.from('hello ').toString('base64'))
    // Not whole yet: refused.
    assert.throws(() => store.end(id), /did not arrive whole/)
    assert.throws(() => store.files([id]), /attach it again/)
    store.chunk(id, Buffer.from('world').toString('base64'))
    store.end(id)
    const [file] = store.files([id])
    assert.equal(file!.name, 'note.txt')
    assert.equal(basename(dirname(file!.path)), id)
    assert.equal(readFileSync(file!.path, 'utf8'), 'hello world')
    // More than it said, or not base64: refused.
    const other = store.begin('x', 1)
    assert.throws(() => store.chunk(other, Buffer.from('too long').toString('base64')), /bigger than it said/)
    assert.throws(() => store.chunk(other, 'not base64!'), /bad attachment piece/)
    assert.throws(() => store.begin('big', ATTACH_FILE_MAX + 1), /at most/)
    assert.throws(() => store.files(['../../x']), /attach it again/)
    store.drop(id)
    store.drop(other)
    assert.equal(existsSync(file!.path), false)
    assert.deepEqual(readdirSync(folder), [])
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
