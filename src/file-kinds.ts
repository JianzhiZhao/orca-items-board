// Local fork: what kind of file an attachment is, by its name (shared by the worker and the board).

/** Images larger than this are shown by name only. */
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024

const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp'
}

export const extensionOf = (name: string): string => {
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(name)
  return match ? match[1]!.toLowerCase() : ''
}

/** The image type a file name says, or null for anything else (SVG included: shown as a file). */
export function imageType(name: string): string | null {
  return IMAGE_TYPES[extensionOf(name)] ?? null
}
