import { assert, test } from 'orca/testing'
import { botItemUrl } from './links'

test('builds the bot item deep link', () => {
  assert.equal(
    botItemUrl('1f0dce82-5543-4068-8dc8-c69d4574e41d', 5),
    'orca://bot/1f0dce82-5543-4068-8dc8-c69d4574e41d?botItem=5'
  )
})

test('refuses unsafe bot ids and item numbers', () => {
  for (const id of ['', 'a/b', 'a?b', 'a b', 'a&botItem=1', '..', 'x'.repeat(129), 5, null]) {
    assert.equal(botItemUrl(id, 5), null, String(id))
  }
  for (const n of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 60, '5', null]) {
    assert.equal(botItemUrl('bot-1', n), null, String(n))
  }
})
