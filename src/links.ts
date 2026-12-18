// Local fork: the deep link that makes Orca show one bot item in its right-hand panel.

/** Bot ids are UUID-like: letters, digits and dashes only (the same rule as the worker's `bot.open`). */
const BOT_ID = /^[A-Za-z0-9-]{1,128}$/

/**
 * `orca://bot/<botId>?botItem=<n>`: Orca opens the bot on the right and shows item `n` there, where
 * the owner answers with Orca's own UI. `null` when the id or number isn't safe to put in a URL.
 */
export function botItemUrl(botId: unknown, number: unknown): string | null {
  if (typeof botId !== 'string' || !BOT_ID.test(botId)) {
    return null
  }
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number <= 0) {
    return null
  }
  return `orca://bot/${botId}?botItem=${number}`
}
