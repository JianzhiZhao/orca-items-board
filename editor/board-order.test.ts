// editor/board.ts runs top-level code (the demo or the live board) that calls functions declared
// further down. Those functions may read module-level `const`/`let`s; one declared below the
// top-level code is still uninitialized then and throws "Cannot access … before initialization"
// (0.3.0-local.2: `refreshSoon`, assigned in startLive()). Every module-level const/let must come
// before the code that starts the board.
import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'

test('editor/board.ts declares every module-level const/let before the board starts', () => {
  const lines = readFileSync(new URL('./board.ts', import.meta.url), 'utf8').split(/\r?\n/)
  const start = lines.findIndex((line) => line.startsWith('if (options.source'))
  assert.ok(start > 0, 'the top-level start of the board was not found')
  const late = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line, index }) => index > start && /^(const|let|var)\s/.test(line))
    .map(({ line, index }) => `${index + 1}: ${line}`)
  assert.deepEqual(late, [])
})
