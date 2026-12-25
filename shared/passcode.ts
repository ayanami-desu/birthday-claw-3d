export const PASSCODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
export const SHORT_ID_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz'
export const PASSCODE_LENGTH = 6
export const SHORT_ID_LENGTH = 6

const MARKED_PASSCODE_RE = /(?:【\s*#\s*|#\s*)([A-Za-z0-9]{6})(?:\s*#\s*】|\s*#)/
const BARE_PASSCODE_RE = /^[A-Za-z0-9]{6}$/
const SHORT_URL_PATH_RE = /\/m\/([A-Za-z0-9_-]{4,16})(?:[/?#]|$)/

export type ShareTarget =
  | { type: 'passcode'; value: string }
  | { type: 'shortId'; value: string }

/** Normalize a 6-character passcode (returns uppercase or null if invalid). */
export function normalizePasscode(raw: string): string | null {
  const trimmed = raw.trim()
  const marked = trimmed.match(MARKED_PASSCODE_RE)
  if (marked?.[1]) return marked[1].toUpperCase()
  const cleaned = trimmed.replace(/^【|】$/g, '').replace(/^#|#$/g, '').trim()
  if (BARE_PASSCODE_RE.test(cleaned)) return cleaned.toUpperCase()
  return null
}

/**
 * Strict extraction for automatic clipboard detection.
 * Only matches explicit #XXXXXX# or 【#XXXXXX#】 markers so unrelated clipboard text never false-triggers.
 */
export function extractPasscodeFromClipboard(text: string): string | null {
  if (!text) return null
  const match = text.match(MARKED_PASSCODE_RE)
  return match?.[1] ? match[1].toUpperCase() : null
}

/**
 * Flexible extraction for manual input / paste modal.
 * Accepts full blessing copy text, 【#SR8K92#】, bare 6-char code, or a /m/<shortId> URL.
 */
export function extractShareTargetFromInput(text: string): ShareTarget | null {
  const trimmed = text.trim()
  if (!trimmed) return null

  const marked = extractPasscodeFromClipboard(trimmed)
  if (marked) return { type: 'passcode', value: marked }

  const shortMatch = trimmed.match(SHORT_URL_PATH_RE)
  if (shortMatch?.[1]) {
    return { type: 'shortId', value: shortMatch[1].toLowerCase() }
  }

  const normalized = normalizePasscode(trimmed)
  if (normalized) return { type: 'passcode', value: normalized }

  return null
}

/** Extract /m/<shortId> from a browser pathname. */
export function extractShortIdFromPathname(pathname: string): string | null {
  const match = pathname.match(/^\/m\/([A-Za-z0-9_-]{4,16})\/?$/)
  return match?.[1] ? match[1].toLowerCase() : null
}

export function formatPasscodeToken(passcode: string): string {
  return `【#${passcode.toUpperCase()}#】`
}

export function buildPasscodeShareText(params: {
  recipientName: string
  machineTitle: string
  passcode: string
  includeUrl?: string
}): string {
  const recipient = params.recipientName.trim() || '你'
  const title = params.machineTitle.trim() || '生日惊喜娃娃机'
  const token = formatPasscodeToken(params.passcode)
  const base = `🎂 祝${recipient}生日快乐！复制这段口令打开「${title}」，抽你的专属礼物${token}`
  if (params.includeUrl) {
    return `${base}\n直达链接：${params.includeUrl}`
  }
  return base
}
