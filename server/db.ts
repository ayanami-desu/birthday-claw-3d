import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { evaluateDraw, getRemainingDraws, type DrawHistoryEntry } from '../shared/drawEngine.js'
import {
  PASSCODE_ALPHABET,
  PASSCODE_LENGTH,
  SHORT_ID_ALPHABET,
  SHORT_ID_LENGTH,
  normalizePasscode,
} from '../shared/passcode.js'
import type {
  BirthdayConfig,
  Difficulty,
  DrawLimitMode,
  DrawRecord,
  DrawRule,
  GiftItem,
  MachineSummary,
  PasscodeLookupResult,
  PublicData,
  UserProfile,
} from '../shared/types.js'
import { DEFAULT_CONFIG, DEFAULT_GIFTS } from './defaults.js'

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000
const ACCESS_TOKEN_TTL_MS = 24 * 60 * 60 * 1000
const MAX_GIFTS_PER_MACHINE = 60
const MAX_LOGS_RETURNED = 200
const USERNAME_RE = /^[a-zA-Z0-9_-]{3,24}$/

export class DbValidationError extends Error {
  readonly status: number

  constructor(message: string, status = 400) {
    super(message)
    this.name = 'DbValidationError'
    this.status = status
  }
}

interface MachineRow {
  id: string
  short_id: string
  passcode: string
  admin_password_hash: string
  access_password_hash: string
  machine_title: string
  recipient_name: string
  subtitle: string
  birthday_wish: string
  pure_mode: number
  steady_grip: number
  difficulty: string
  allow_duplicate: number
  show_gift_preview_in_3d: number
  draw_limit_mode: string
  max_draws: number
  owner_id: string | null
  is_default: number
  created_at: number
  updated_at: number
}

interface MachineSummaryRow extends MachineRow {
  gift_count: number
  draw_count: number
}

interface GiftRow {
  id: string
  machine_id: string
  sort_order: number
  name: string
  emoji: string
  description: string
  image_url: string
  source_url: string
  color: string
  weight: number
  stock: number | null
  pity_within_draws: number | null
  guaranteed_at_draw: number | null
  enabled: number
}

interface DrawLogRow {
  id: string
  machine_id: string
  gift_id: string
  gift_name: string
  gift_emoji: string
  gift_description: string
  gift_image_url: string
  gift_color: string
  recipient_name: string
  birthday_wish: string
  toy_rarity: string
  time_ms: number
  player_id: string
  draw_number: number
  triggered_rule: string
  created_at: number
}

interface UserRow {
  id: string
  username: string
  display_name: string
  password_hash: string
  created_at: number
}

interface LegacyStoreFile {
  adminPassword?: string
  config?: Partial<BirthdayConfig>
  gifts?: Partial<GiftItem>[]
  logs?: Partial<DrawRecord>[]
}

export interface ClawDatabaseOptions {
  envAdminPassword?: string
  legacyStorePath?: string
  seedDemoUser?: boolean
  demoPassword?: string
}

export type ServerDrawResult =
  | { ok: true; draw: DrawRecord; publicData: PublicData }
  | { ok: false; reason: 'draw_limit_reached' | 'out_of_stock' | 'not_found'; error: string }

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex')
  const derived = crypto.scryptSync(password, salt, 64).toString('hex')
  return `scrypt$${salt}$${derived}`
}

function verifyPasswordHash(password: string, stored: string): boolean {
  if (!stored) return false
  if (stored.startsWith('scrypt$')) {
    const parts = stored.split('$')
    if (parts.length !== 3) return false
    const [, salt, hashHex] = parts
    const derived = crypto.scryptSync(password, salt, 64)
    const expected = Buffer.from(hashHex, 'hex')
    if (derived.length !== expected.length) return false
    return crypto.timingSafeEqual(derived, expected)
  }
  const a = Buffer.from(password)
  const b = Buffer.from(stored)
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

function randomFromAlphabet(alphabet: string, length: number): string {
  let out = ''
  for (let i = 0; i < length; i++) {
    out += alphabet[crypto.randomInt(0, alphabet.length)]
  }
  return out
}

function parseDifficulty(value: unknown): Difficulty {
  return value === 'normal' || value === 'hard' ? value : 'easy'
}

function parseDrawLimitMode(value: unknown): DrawLimitMode {
  return value === 'total' || value === 'per_player' ? value : 'unlimited'
}

function parseDrawRule(value: unknown): DrawRule {
  if (value === 'guaranteed_at' || value === 'pity_within') return value
  return 'weighted'
}

function parseOptionalInt(value: unknown, min: number, max: number): number | null {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return null
  }
  const num = Number(value)
  if (!Number.isFinite(num)) return null
  const floored = Math.floor(num)
  if (floored < min) return null
  return Math.min(max, floored)
}

function sanitizeConfig(base: BirthdayConfig, patch: Partial<BirthdayConfig> = {}): BirthdayConfig {
  const next = { ...base }
  if (typeof patch.machineTitle === 'string') {
    next.machineTitle = patch.machineTitle.trim().slice(0, 30) || DEFAULT_CONFIG.machineTitle
  }
  if (typeof patch.recipientName === 'string') {
    next.recipientName = patch.recipientName.trim().slice(0, 30) || DEFAULT_CONFIG.recipientName
  }
  if (typeof patch.subtitle === 'string') {
    next.subtitle = patch.subtitle.trim().slice(0, 80)
  }
  if (typeof patch.birthdayWish === 'string') {
    next.birthdayWish = patch.birthdayWish.trim().slice(0, 200)
  }
  if (typeof patch.pureMode === 'boolean') next.pureMode = patch.pureMode
  if (typeof patch.steadyGrip === 'boolean') next.steadyGrip = patch.steadyGrip
  if (patch.difficulty === 'easy' || patch.difficulty === 'normal' || patch.difficulty === 'hard') {
    next.difficulty = patch.difficulty
  }
  if (typeof patch.allowDuplicate === 'boolean') next.allowDuplicate = patch.allowDuplicate
  if (typeof patch.showGiftPreviewIn3D === 'boolean') {
    next.showGiftPreviewIn3D = patch.showGiftPreviewIn3D
  }
  if (
    patch.drawLimitMode === 'unlimited' ||
    patch.drawLimitMode === 'total' ||
    patch.drawLimitMode === 'per_player'
  ) {
    next.drawLimitMode = patch.drawLimitMode
  }
  if (patch.maxDraws !== undefined && patch.maxDraws !== null) {
    const parsed = Math.floor(Number(patch.maxDraws))
    if (Number.isFinite(parsed)) {
      next.maxDraws = Math.min(999, Math.max(1, parsed))
    }
  }
  return next
}

function sanitizeGifts(incoming: Partial<GiftItem>[], machinePrefix: string): GiftItem[] {
  const usedIds = new Set<string>()
  return incoming.slice(0, MAX_GIFTS_PER_MACHINE).map((g, idx) => {
    const rawId =
      typeof g.id === 'string' && g.id.trim()
        ? g.id.trim().slice(0, 64)
        : `${machinePrefix}-gift-${idx + 1}`
    let id = rawId
    while (usedIds.has(id)) {
      id = `${rawId}-${crypto.randomBytes(2).toString('hex')}`
    }
    usedIds.add(id)
    const colorStr = String(g.color ?? '')
    return {
      id,
      name: String(g.name ?? '').trim().slice(0, 40) || `神秘礼物 ${idx + 1}`,
      emoji: String(g.emoji ?? '🎁').trim().slice(0, 8) || '🎁',
      description: String(g.description ?? '').trim().slice(0, 160),
      imageUrl: String(g.imageUrl ?? '').trim().slice(0, 500),
      sourceUrl: String(g.sourceUrl ?? '').trim().slice(0, 500),
      color: /^#[0-9a-fA-F]{6}$/.test(colorStr) ? colorStr : '#FFAFCC',
      weight: Math.min(100, Math.max(1, Math.round(Number(g.weight) || 10))),
      stock: parseOptionalInt(g.stock, 0, 999999),
      pityWithinDraws: parseOptionalInt(g.pityWithinDraws, 1, 999),
      guaranteedAtDraw: parseOptionalInt(g.guaranteedAtDraw, 1, 999),
      enabled: g.enabled !== false,
    }
  })
}

function rowToConfig(row: MachineRow): BirthdayConfig {
  return {
    machineTitle: row.machine_title,
    recipientName: row.recipient_name,
    subtitle: row.subtitle,
    birthdayWish: row.birthday_wish,
    pureMode: row.pure_mode === 1,
    steadyGrip: row.steady_grip === 1,
    difficulty: parseDifficulty(row.difficulty),
    allowDuplicate: row.allow_duplicate === 1,
    showGiftPreviewIn3D: row.show_gift_preview_in_3d === 1,
    drawLimitMode: parseDrawLimitMode(row.draw_limit_mode),
    maxDraws: Math.max(1, Number(row.max_draws) || 3),
  }
}

function rowToSummary(row: MachineSummaryRow): MachineSummary {
  return {
    id: row.id,
    shortId: row.short_id,
    passcode: row.passcode,
    isDefault: row.is_default === 1,
    ownerId: row.owner_id ?? null,
    hasAccessPassword: Boolean(row.access_password_hash),
    machineTitle: row.machine_title,
    recipientName: row.recipient_name,
    giftCount: Number(row.gift_count ?? 0),
    drawCount: Number(row.draw_count ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function rowToGift(row: GiftRow): GiftItem {
  return {
    id: row.id,
    name: row.name,
    emoji: row.emoji,
    description: row.description,
    imageUrl: row.image_url,
    sourceUrl: row.source_url,
    color: row.color,
    weight: row.weight,
    stock: row.stock ?? null,
    pityWithinDraws: row.pity_within_draws ?? null,
    guaranteedAtDraw: row.guaranteed_at_draw ?? null,
    enabled: row.enabled === 1,
  }
}

function rowToDraw(row: DrawLogRow): DrawRecord {
  return {
    id: row.id,
    giftId: row.gift_id,
    giftName: row.gift_name,
    giftEmoji: row.gift_emoji,
    giftDescription: row.gift_description,
    giftImageUrl: row.gift_image_url,
    giftColor: row.gift_color,
    recipientName: row.recipient_name,
    birthdayWish: row.birthday_wish,
    toyRarity: row.toy_rarity,
    timeMs: row.time_ms,
    at: row.created_at,
    playerId: row.player_id || undefined,
    drawNumber: row.draw_number > 0 ? row.draw_number : undefined,
    triggeredRule: parseDrawRule(row.triggered_rule),
  }
}

function rowToUser(row: UserRow): UserProfile {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    createdAt: row.created_at,
  }
}

function accessPasswordVersion(hash: string): string {
  if (!hash) return ''
  return crypto.createHash('sha256').update(hash).digest('hex').slice(0, 12)
}

const MACHINE_SUMMARY_SELECT = `
  SELECT m.*,
    (SELECT COUNT(*) FROM gifts g WHERE g.machine_id = m.id) AS gift_count,
    (SELECT COUNT(*) FROM draw_logs d WHERE d.machine_id = m.id) AS draw_count
  FROM machines m
`

export class ClawDatabase {
  private readonly db: DatabaseSync
  private readonly envAdminPassword: string
  private readonly demoEnabled: boolean
  private accessTokenSecret = ''

  constructor(dbPath: string, options: ClawDatabaseOptions = {}) {
    this.envAdminPassword = options.envAdminPassword?.trim() || ''
    this.demoEnabled = options.seedDemoUser !== false
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true })
    }
    this.db = new DatabaseSync(dbPath)
    this.db.exec('PRAGMA foreign_keys = ON;')
    this.db.exec('PRAGMA busy_timeout = 5000;')
    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;')
    }
    this.initSchema()
    this.initAccessTokenSecret()
    this.ensureDefaultMachine(options.legacyStorePath)
    if (this.demoEnabled) {
      this.ensureDemoUser(options.demoPassword?.trim() || 'demo1234')
    }
    this.pruneExpiredSessions()
  }

  get isPasswordLockedByEnv(): boolean {
    return Boolean(this.envAdminPassword)
  }

  close(): void {
    this.db.close()
  }

  private ensureColumns(table: string, columns: Array<{ name: string; ddl: string }>): void {
    const existing = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
    const names = new Set(existing.map((col) => col.name))
    for (const col of columns) {
      if (!names.has(col.name)) {
        this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col.name} ${col.ddl};`)
      }
    }
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_sessions (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS machines (
        id TEXT PRIMARY KEY,
        short_id TEXT NOT NULL UNIQUE,
        passcode TEXT NOT NULL UNIQUE,
        admin_password_hash TEXT NOT NULL,
        access_password_hash TEXT NOT NULL DEFAULT '',
        machine_title TEXT NOT NULL,
        recipient_name TEXT NOT NULL,
        subtitle TEXT NOT NULL,
        birthday_wish TEXT NOT NULL,
        pure_mode INTEGER NOT NULL DEFAULT 0,
        steady_grip INTEGER NOT NULL DEFAULT 1,
        difficulty TEXT NOT NULL DEFAULT 'easy',
        allow_duplicate INTEGER NOT NULL DEFAULT 1,
        show_gift_preview_in_3d INTEGER NOT NULL DEFAULT 0,
        draw_limit_mode TEXT NOT NULL DEFAULT 'unlimited',
        max_draws INTEGER NOT NULL DEFAULT 3,
        owner_id TEXT,
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS gifts (
        id TEXT NOT NULL,
        machine_id TEXT NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        name TEXT NOT NULL,
        emoji TEXT NOT NULL DEFAULT '🎁',
        description TEXT NOT NULL DEFAULT '',
        image_url TEXT NOT NULL DEFAULT '',
        source_url TEXT NOT NULL DEFAULT '',
        color TEXT NOT NULL DEFAULT '#FFAFCC',
        weight INTEGER NOT NULL DEFAULT 10,
        stock INTEGER,
        pity_within_draws INTEGER,
        guaranteed_at_draw INTEGER,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (machine_id, id)
      );

      CREATE TABLE IF NOT EXISTS draw_logs (
        id TEXT PRIMARY KEY,
        machine_id TEXT NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
        gift_id TEXT NOT NULL,
        gift_name TEXT NOT NULL,
        gift_emoji TEXT NOT NULL,
        gift_description TEXT NOT NULL DEFAULT '',
        gift_image_url TEXT NOT NULL DEFAULT '',
        gift_color TEXT NOT NULL DEFAULT '#FFAFCC',
        recipient_name TEXT NOT NULL,
        birthday_wish TEXT NOT NULL DEFAULT '',
        toy_rarity TEXT NOT NULL DEFAULT 'common',
        time_ms INTEGER NOT NULL DEFAULT 0,
        player_id TEXT NOT NULL DEFAULT '',
        draw_number INTEGER NOT NULL DEFAULT 0,
        triggered_rule TEXT NOT NULL DEFAULT 'weighted',
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS admin_sessions (
        token TEXT PRIMARY KEY,
        machine_id TEXT NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
    `)

    // Idempotent column migrations for existing databases (data/claw.db)
    this.ensureColumns('machines', [
      { name: 'access_password_hash', ddl: "TEXT NOT NULL DEFAULT ''" },
      { name: 'show_gift_preview_in_3d', ddl: 'INTEGER NOT NULL DEFAULT 0' },
      { name: 'draw_limit_mode', ddl: "TEXT NOT NULL DEFAULT 'unlimited'" },
      { name: 'max_draws', ddl: 'INTEGER NOT NULL DEFAULT 3' },
      { name: 'owner_id', ddl: 'TEXT' },
    ])
    this.ensureColumns('gifts', [
      { name: 'pity_within_draws', ddl: 'INTEGER' },
      { name: 'guaranteed_at_draw', ddl: 'INTEGER' },
    ])
    this.ensureColumns('draw_logs', [
      { name: 'player_id', ddl: "TEXT NOT NULL DEFAULT ''" },
      { name: 'draw_number', ddl: 'INTEGER NOT NULL DEFAULT 0' },
      { name: 'triggered_rule', ddl: "TEXT NOT NULL DEFAULT 'weighted'" },
    ])

    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_gifts_machine_order ON gifts(machine_id, sort_order);
      CREATE INDEX IF NOT EXISTS idx_draw_logs_machine_time ON draw_logs(machine_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_draw_logs_machine_player ON draw_logs(machine_id, player_id);
      CREATE INDEX IF NOT EXISTS idx_admin_sessions_exp ON admin_sessions(expires_at);
      CREATE INDEX IF NOT EXISTS idx_user_sessions_exp ON user_sessions(expires_at);
      CREATE INDEX IF NOT EXISTS idx_machines_owner ON machines(owner_id);
    `)
  }

  private initAccessTokenSecret(): void {
    const row = this.db
      .prepare('SELECT value FROM meta WHERE key = ?')
      .get('access_token_secret') as { value: string } | undefined
    if (row?.value) {
      this.accessTokenSecret = row.value
      return
    }
    const secret = crypto.randomBytes(32).toString('hex')
    this.db
      .prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)')
      .run('access_token_secret', secret)
    const saved = this.db
      .prepare('SELECT value FROM meta WHERE key = ?')
      .get('access_token_secret') as { value: string } | undefined
    this.accessTokenSecret = saved?.value || secret
  }

  private generateUniqueShortId(): string {
    const check = this.db.prepare('SELECT 1 FROM machines WHERE short_id = ?')
    for (let attempt = 0; attempt < 40; attempt++) {
      const candidate = randomFromAlphabet(SHORT_ID_ALPHABET, SHORT_ID_LENGTH)
      if (!check.get(candidate)) return candidate
    }
    return crypto.randomBytes(6).toString('hex')
  }

  private generateUniquePasscode(): string {
    const check = this.db.prepare('SELECT 1 FROM machines WHERE passcode = ?')
    for (let attempt = 0; attempt < 40; attempt++) {
      const candidate = randomFromAlphabet(PASSCODE_ALPHABET, PASSCODE_LENGTH)
      if (!check.get(candidate)) return candidate
    }
    return randomFromAlphabet(PASSCODE_ALPHABET, PASSCODE_LENGTH)
  }

  private ensureDefaultMachine(legacyStorePath?: string): void {
    const existing = this.db
      .prepare('SELECT id FROM machines WHERE is_default = 1 LIMIT 1')
      .get() as { id: string } | undefined
    if (existing) return

    let legacy: LegacyStoreFile | null = null
    if (legacyStorePath && fs.existsSync(legacyStorePath)) {
      try {
        legacy = JSON.parse(fs.readFileSync(legacyStorePath, 'utf-8')) as LegacyStoreFile
      } catch {
        legacy = null
      }
    }

    const now = Date.now()
    const config = sanitizeConfig(DEFAULT_CONFIG, legacy?.config)
    const rawPassword = this.envAdminPassword || legacy?.adminPassword?.trim() || '123456'
    const passwordHash = hashPassword(rawPassword)
    const gifts = sanitizeGifts(
      Array.isArray(legacy?.gifts) && legacy.gifts.length > 0 ? legacy.gifts : DEFAULT_GIFTS,
      'default',
    )
    const shortId = this.generateUniqueShortId()
    const passcode = this.generateUniquePasscode()

    this.withTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO machines (
            id, short_id, passcode, admin_password_hash, access_password_hash,
            machine_title, recipient_name, subtitle, birthday_wish,
            pure_mode, steady_grip, difficulty, allow_duplicate,
            show_gift_preview_in_3d, draw_limit_mode, max_draws,
            owner_id, is_default, created_at, updated_at
          ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, ?, ?)`,
        )
        .run(
          'default',
          shortId,
          passcode,
          passwordHash,
          config.machineTitle,
          config.recipientName,
          config.subtitle,
          config.birthdayWish,
          config.pureMode ? 1 : 0,
          config.steadyGrip ? 1 : 0,
          config.difficulty,
          config.allowDuplicate ? 1 : 0,
          config.showGiftPreviewIn3D ? 1 : 0,
          config.drawLimitMode,
          config.maxDraws,
          now,
          now,
        )

      this.insertGiftsLocked('default', gifts, now)

      if (Array.isArray(legacy?.logs)) {
        const insertLog = this.db.prepare(
          `INSERT OR IGNORE INTO draw_logs (
            id, machine_id, gift_id, gift_name, gift_emoji,
            gift_description, gift_image_url, gift_color,
            recipient_name, birthday_wish, toy_rarity, time_ms,
            player_id, draw_number, triggered_rule, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 0, 'weighted', ?)`,
        )
        for (const item of legacy.logs.slice(0, MAX_LOGS_RETURNED)) {
          insertLog.run(
            String(item.id || `draw-${now}-${crypto.randomBytes(3).toString('hex')}`),
            'default',
            String(item.giftId || ''),
            String(item.giftName || '神秘礼物'),
            String(item.giftEmoji || '🎁'),
            String(item.giftDescription || ''),
            String(item.giftImageUrl || ''),
            String(item.giftColor || '#FFAFCC'),
            String(item.recipientName || config.recipientName),
            String(item.birthdayWish || config.birthdayWish),
            String(item.toyRarity || 'common'),
            Math.max(0, Number(item.timeMs) || 0),
            Number(item.at) || now,
          )
        }
      }
    })
  }

  private ensureDemoUser(demoPassword: string): void {
    const existing = this.db
      .prepare('SELECT id FROM users WHERE username = ?')
      .get('demo') as { id: string } | undefined
    if (existing) return

    const now = Date.now()
    const userId = 'user-demo'
    const passwordHash = hashPassword(demoPassword)
    const shortId = this.generateUniqueShortId()
    const passcode = this.generateUniquePasscode()
    const machineId = `m-${shortId}`
    const gifts = sanitizeGifts(
      DEFAULT_GIFTS.map((g, idx) =>
        idx === 0 ? { ...g, pityWithinDraws: 3 } : { ...g },
      ),
      shortId,
    )

    this.withTransaction(() => {
      this.db
        .prepare(
          'INSERT INTO users (id, username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(userId, 'demo', '示例创作者', passwordHash, now)

      this.db
        .prepare(
          `INSERT INTO machines (
            id, short_id, passcode, admin_password_hash, access_password_hash,
            machine_title, recipient_name, subtitle, birthday_wish,
            pure_mode, steady_grip, difficulty, allow_duplicate,
            show_gift_preview_in_3d, draw_limit_mode, max_draws,
            owner_id, is_default, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        )
        .run(
          machineId,
          shortId,
          passcode,
          '',
          '',
          'Demo 生日惊喜娃娃机',
          '小寿星',
          DEFAULT_CONFIG.subtitle,
          DEFAULT_CONFIG.birthdayWish,
          0,
          1,
          'easy',
          1,
          0,
          'unlimited',
          3,
          userId,
          now,
          now,
        )

      this.insertGiftsLocked(machineId, gifts, now)
    })
  }

  private withTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }

  private insertGiftsLocked(machineId: string, gifts: GiftItem[], now: number): void {
    const stmt = this.db.prepare(
      `INSERT INTO gifts (
        id, machine_id, sort_order, name, emoji, description,
        image_url, source_url, color, weight, stock,
        pity_within_draws, guaranteed_at_draw, enabled, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    gifts.forEach((gift, idx) => {
      stmt.run(
        gift.id,
        machineId,
        idx,
        gift.name,
        gift.emoji,
        gift.description,
        gift.imageUrl,
        gift.sourceUrl ?? '',
        gift.color,
        gift.weight,
        gift.stock ?? null,
        gift.pityWithinDraws ?? null,
        gift.guaranteedAtDraw ?? null,
        gift.enabled ? 1 : 0,
        now,
      )
    })
  }

  // ==================== Multi-user Accounts ====================

  registerUser(
    username: string,
    password: string,
    displayName?: string,
  ): { user: UserProfile; token: string } {
    const cleanUsername = String(username ?? '').trim()
    if (!USERNAME_RE.test(cleanUsername)) {
      throw new DbValidationError('用户名需为 3 到 24 位字母、数字、下划线或短横线', 400)
    }
    const cleanPassword = String(password ?? '').trim()
    if (cleanPassword.length < 4 || cleanPassword.length > 32) {
      throw new DbValidationError('密码长度需在 4 到 32 位之间', 400)
    }
    const cleanDisplayName = String(displayName ?? '').trim().slice(0, 24) || cleanUsername

    const existing = this.db
      .prepare('SELECT 1 FROM users WHERE LOWER(username) = LOWER(?)')
      .get(cleanUsername)
    if (existing) {
      throw new DbValidationError('该用户名已被注册', 409)
    }

    const now = Date.now()
    const userId = `u-${crypto.randomBytes(8).toString('hex')}`
    const passwordHash = hashPassword(cleanPassword)

    try {
      this.db
        .prepare(
          'INSERT INTO users (id, username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(userId, cleanUsername, cleanDisplayName, passwordHash, now)
    } catch (err) {
      const msg = err instanceof Error ? err.message : ''
      if (msg.includes('UNIQUE')) {
        throw new DbValidationError('该用户名已被注册', 409)
      }
      throw err
    }

    const token = this.createUserSession(userId)
    return {
      user: {
        id: userId,
        username: cleanUsername,
        displayName: cleanDisplayName,
        createdAt: now,
      },
      token,
    }
  }

  loginUser(username: string, password: string): { user: UserProfile; token: string } | null {
    const cleanUsername = String(username ?? '').trim()
    const cleanPassword = String(password ?? '').trim()
    if (!cleanUsername || !cleanPassword) return null
    if (!this.demoEnabled && cleanUsername.toLowerCase() === 'demo') return null

    const row = this.db
      .prepare('SELECT * FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1')
      .get(cleanUsername) as UserRow | undefined
    if (!row) return null
    if (!this.demoEnabled && (row.id === 'user-demo' || row.username.toLowerCase() === 'demo')) {
      return null
    }
    if (!verifyPasswordHash(cleanPassword, row.password_hash)) return null

    const token = this.createUserSession(row.id)
    return {
      user: rowToUser(row),
      token,
    }
  }

  private createUserSession(userId: string): string {
    const token = crypto.randomBytes(24).toString('hex')
    const now = Date.now()
    this.db
      .prepare('INSERT INTO user_sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .run(token, userId, now + SESSION_TTL_MS, now)
    return token
  }

  verifyUserSession(token: string): UserProfile | null {
    if (!token) return null
    const row = this.db
      .prepare(
        `SELECT u.id, u.username, u.display_name, u.created_at, s.expires_at
         FROM user_sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token = ?`,
      )
      .get(token) as
      | { id: string; username: string; display_name: string; created_at: number; expires_at: number }
      | undefined
    if (!row) return null
    if (!this.demoEnabled && (row.id === 'user-demo' || row.username.toLowerCase() === 'demo')) {
      return null
    }
    if (Date.now() > row.expires_at) {
      this.db.prepare('DELETE FROM user_sessions WHERE token = ?').run(token)
      return null
    }
    return {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      createdAt: row.created_at,
    }
  }

  logoutUserSession(token: string): void {
    if (!token) return
    this.db.prepare('DELETE FROM user_sessions WHERE token = ?').run(token)
  }

  listUserMachines(userId: string): MachineSummary[] {
    const rows = this.db
      .prepare(`${MACHINE_SUMMARY_SELECT} WHERE m.owner_id = ? ORDER BY m.created_at DESC`)
      .all(userId) as unknown as MachineSummaryRow[]
    return rows.map(rowToSummary)
  }

  listUnownedMachines(): MachineSummary[] {
    const rows = this.db
      .prepare(
        `${MACHINE_SUMMARY_SELECT} WHERE m.owner_id IS NULL ORDER BY m.is_default DESC, m.created_at DESC`,
      )
      .all() as unknown as MachineSummaryRow[]
    return rows.map(rowToSummary)
  }

  createUserMachine(
    userId: string,
    input: {
      config?: Partial<BirthdayConfig>
      gifts?: Partial<GiftItem>[]
      adminPassword?: string
      accessPassword?: string
    } = {},
  ): { machine: MachineSummary; publicData: PublicData } {
    const userExists = this.db.prepare('SELECT 1 FROM users WHERE id = ?').get(userId)
    if (!userExists) {
      throw new DbValidationError('用户不存在', 401)
    }

    const now = Date.now()
    const shortId = this.generateUniqueShortId()
    const passcode = this.generateUniquePasscode()
    const newId = `m-${shortId}`
    const config = sanitizeConfig(DEFAULT_CONFIG, input.config)
    const gifts = sanitizeGifts(
      Array.isArray(input.gifts) && input.gifts.length > 0 ? input.gifts : DEFAULT_GIFTS,
      shortId,
    )

    // User-owned machines are managed strictly by the owner's account session (no default 123456 backdoor).
    let adminPasswordHash = ''
    if (input.adminPassword?.trim()) {
      const rawAdminPwd = input.adminPassword.trim()
      if (rawAdminPwd.length < 4 || rawAdminPwd.length > 32) {
        throw new DbValidationError('管理密码长度需在 4 到 32 位之间', 400)
      }
      adminPasswordHash = hashPassword(rawAdminPwd)
    }

    const rawAccessPwd = input.accessPassword?.trim() || ''
    if (rawAccessPwd.length > 32) {
      throw new DbValidationError('访问密码长度不能超过 32 位', 400)
    }
    const accessPasswordHash = rawAccessPwd ? hashPassword(rawAccessPwd) : ''

    this.withTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO machines (
            id, short_id, passcode, admin_password_hash, access_password_hash,
            machine_title, recipient_name, subtitle, birthday_wish,
            pure_mode, steady_grip, difficulty, allow_duplicate,
            show_gift_preview_in_3d, draw_limit_mode, max_draws,
            owner_id, is_default, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        )
        .run(
          newId,
          shortId,
          passcode,
          adminPasswordHash,
          accessPasswordHash,
          config.machineTitle,
          config.recipientName,
          config.subtitle,
          config.birthdayWish,
          config.pureMode ? 1 : 0,
          config.steadyGrip ? 1 : 0,
          config.difficulty,
          config.allowDuplicate ? 1 : 0,
          config.showGiftPreviewIn3D ? 1 : 0,
          config.drawLimitMode,
          config.maxDraws,
          userId,
          now,
          now,
        )

      this.insertGiftsLocked(newId, gifts, now)
    })

    const summary = this.getMachineSummary(newId)
    if (!summary) throw new Error('Failed to create machine')

    return {
      machine: summary,
      publicData: this.getPublicData(newId, { accessGranted: true }),
    }
  }

  deleteUserMachine(
    userId: string,
    shortId: string,
  ): { ok: true } | { ok: false; status: 400 | 403 | 404; error: string } {
    const machine = this.getMachineByShortId(shortId)
    if (!machine) {
      return { ok: false, status: 404, error: '未找到对应的娃娃机' }
    }
    if (machine.is_default === 1) {
      return { ok: false, status: 400, error: '默认娃娃机不允许删除' }
    }
    if (machine.owner_id !== userId) {
      return { ok: false, status: 403, error: '无权删除他人创建的娃娃机' }
    }
    this.db.prepare('DELETE FROM machines WHERE id = ?').run(machine.id)
    return { ok: true }
  }

  // ==================== Per-machine Visitor Access Gate ====================

  setAccessPassword(machineId: string, accessPassword: string): void {
    const clean = String(accessPassword ?? '').trim()
    const hash = clean ? hashPassword(clean) : ''
    const now = Date.now()
    this.db
      .prepare('UPDATE machines SET access_password_hash = ?, updated_at = ? WHERE id = ?')
      .run(hash, now, machineId)
  }

  verifyAccessPassword(machineId: string, password: string): boolean {
    const machine = this.getMachineById(machineId)
    if (!machine) return false
    if (!machine.access_password_hash) return true
    if (!password) return false
    return verifyPasswordHash(password, machine.access_password_hash)
  }

  createAccessToken(machineId: string): string {
    const machine = this.getMachineById(machineId)
    if (!machine) throw new Error(`Machine not found: ${machineId}`)
    const payload = Buffer.from(
      JSON.stringify({
        m: machineId,
        exp: Date.now() + ACCESS_TOKEN_TTL_MS,
        v: accessPasswordVersion(machine.access_password_hash),
      }),
      'utf8',
    ).toString('base64url')
    const sig = crypto
      .createHmac('sha256', this.accessTokenSecret)
      .update(payload)
      .digest('base64url')
    return `${payload}.${sig}`
  }

  verifyAccessToken(token: string, expectedMachineId: string): boolean {
    if (!token) return false
    const dotIdx = token.indexOf('.')
    if (dotIdx <= 0) return false
    const payloadB64 = token.slice(0, dotIdx)
    const sigB64 = token.slice(dotIdx + 1)
    if (!payloadB64 || !sigB64) return false

    const expectedSig = crypto
      .createHmac('sha256', this.accessTokenSecret)
      .update(payloadB64)
      .digest()
    let providedSig: Buffer
    try {
      providedSig = Buffer.from(sigB64, 'base64url')
    } catch {
      return false
    }
    if (expectedSig.length !== providedSig.length) return false
    if (!crypto.timingSafeEqual(expectedSig, providedSig)) return false

    let parsed: { m?: unknown; exp?: unknown; v?: unknown }
    try {
      parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
        m?: unknown
        exp?: unknown
        v?: unknown
      }
    } catch {
      return false
    }

    if (parsed.m !== expectedMachineId) return false
    if (typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return false

    const machine = this.getMachineById(expectedMachineId)
    if (!machine) return false
    return parsed.v === accessPasswordVersion(machine.access_password_hash)
  }

  // ==================== Authorization ====================

  canAdminMachine(
    machineId: string,
    tokens: { adminToken?: string; userToken?: string },
  ): boolean {
    const machine = this.getMachineById(machineId)
    if (!machine) return false
    if (tokens.adminToken && this.verifySession(tokens.adminToken, machineId)) {
      return true
    }
    if (tokens.userToken) {
      const user = this.verifyUserSession(tokens.userToken)
      if (user && machine.owner_id === user.id) {
        return true
      }
    }
    return false
  }

  isAnyAdminOrUser(tokens: { adminToken?: string; userToken?: string }): boolean {
    if (tokens.userToken && this.verifyUserSession(tokens.userToken)) {
      return true
    }
    if (tokens.adminToken) {
      const row = this.db
        .prepare('SELECT expires_at FROM admin_sessions WHERE token = ?')
        .get(tokens.adminToken) as { expires_at: number } | undefined
      if (row) {
        if (Date.now() <= row.expires_at) {
          return true
        }
        this.db.prepare('DELETE FROM admin_sessions WHERE token = ?').run(tokens.adminToken)
      }
    }
    return false
  }

  // ==================== Machine Queries & Draws ====================

  getDefaultMachine(): MachineRow {
    const row = this.db
      .prepare('SELECT * FROM machines WHERE is_default = 1 LIMIT 1')
      .get() as MachineRow | undefined
    if (!row) {
      throw new Error('Default machine missing')
    }
    return row
  }

  getMachineById(machineId: string): MachineRow | null {
    const row = this.db.prepare('SELECT * FROM machines WHERE id = ?').get(machineId) as
      | MachineRow
      | undefined
    return row ?? null
  }

  getMachineByShortId(shortId: string): MachineRow | null {
    const clean = shortId.trim().toLowerCase()
    if (!clean) return null
    const row = this.db.prepare('SELECT * FROM machines WHERE short_id = ?').get(clean) as
      | MachineRow
      | undefined
    return row ?? null
  }

  resolveMachine(shortIdOrDefault?: string): MachineRow | null {
    if (!shortIdOrDefault || shortIdOrDefault === 'default') {
      return this.getDefaultMachine()
    }
    return this.getMachineByShortId(shortIdOrDefault)
  }

  lookupPasscode(rawCode: string): PasscodeLookupResult | null {
    const normalized = normalizePasscode(rawCode)
    if (!normalized) return null
    const row = this.db
      .prepare(
        'SELECT short_id, passcode, machine_title, recipient_name, access_password_hash FROM machines WHERE passcode = ?',
      )
      .get(normalized) as
      | {
          short_id: string
          passcode: string
          machine_title: string
          recipient_name: string
          access_password_hash: string
        }
      | undefined
    if (!row) return null
    return {
      shortId: row.short_id,
      passcode: row.passcode,
      machineTitle: row.machine_title,
      recipientName: row.recipient_name,
      requiresAccessPassword: Boolean(row.access_password_hash),
    }
  }

  listMachines(): MachineSummary[] {
    const rows = this.db
      .prepare(`${MACHINE_SUMMARY_SELECT} ORDER BY m.is_default DESC, m.created_at DESC`)
      .all() as unknown as MachineSummaryRow[]
    return rows.map(rowToSummary)
  }

  getGifts(machineId: string): GiftItem[] {
    const rows = this.db
      .prepare('SELECT * FROM gifts WHERE machine_id = ? ORDER BY sort_order ASC, rowid ASC')
      .all(machineId) as unknown as GiftRow[]
    return rows.map(rowToGift)
  }

  getLogs(machineId: string, limit = MAX_LOGS_RETURNED): DrawRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM draw_logs WHERE machine_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?',
      )
      .all(machineId, limit) as unknown as DrawLogRow[]
    return rows.map(rowToDraw)
  }

  getPublicData(
    machineId: string,
    options: { playerId?: string; accessGranted?: boolean } = {},
  ): PublicData {
    const machine = this.getMachineById(machineId)
    if (!machine) throw new Error(`Machine not found: ${machineId}`)
    const config = rowToConfig(machine)
    const requiresAccessPassword = Boolean(machine.access_password_hash)
    const accessGranted = requiresAccessPassword ? Boolean(options.accessGranted) : true

    if (!accessGranted) {
      return {
        shortId: machine.short_id,
        passcode: machine.passcode,
        isDefault: machine.is_default === 1,
        requiresAccessPassword: true,
        accessGranted: false,
        config: {
          ...config,
          subtitle: '',
          birthdayWish: '',
          showGiftPreviewIn3D: false,
        },
        giftCount: 0,
        inStockGiftCount: 0,
        remainingUniqueCount: 0,
        recentDrawsCount: 0,
        playerDrawsCount: 0,
        remainingDraws: null,
        boxColors: [],
        previewImageUrls: [],
        demoAccountEnabled: this.demoEnabled,
      }
    }

    const enabledGifts = this.getGifts(machineId).filter((g) => g.enabled)
    const inStockGifts = enabledGifts.filter((g) => g.stock == null || g.stock > 0)
    const countRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM draw_logs WHERE machine_id = ?')
      .get(machineId) as { cnt: number }
    const recentDrawsCount = Number(countRow?.cnt ?? 0)

    const cleanPlayerId = options.playerId?.trim() || ''
    let playerDrawsCount = 0
    if (cleanPlayerId) {
      const playerRow = this.db
        .prepare('SELECT COUNT(*) AS cnt FROM draw_logs WHERE machine_id = ? AND player_id = ?')
        .get(machineId, cleanPlayerId) as { cnt: number }
      playerDrawsCount = Number(playerRow?.cnt ?? 0)
    }

    const remainingDraws = getRemainingDraws({
      drawLimitMode: config.drawLimitMode,
      maxDraws: config.maxDraws,
      totalDraws: recentDrawsCount,
      playerDraws: playerDrawsCount,
    })

    let remainingUniqueCount = inStockGifts.length
    if (!config.allowDuplicate) {
      const drawnRows =
        config.drawLimitMode === 'per_player' && cleanPlayerId
          ? (this.db
              .prepare(
                'SELECT DISTINCT gift_id FROM draw_logs WHERE machine_id = ? AND player_id = ?',
              )
              .all(machineId, cleanPlayerId) as unknown as { gift_id: string }[])
          : (this.db
              .prepare('SELECT DISTINCT gift_id FROM draw_logs WHERE machine_id = ?')
              .all(machineId) as unknown as { gift_id: string }[])
      const drawnSet = new Set(drawnRows.map((r) => r.gift_id))
      remainingUniqueCount = inStockGifts.filter((g) => !drawnSet.has(g.id)).length
    }

    const previewImageUrls = config.showGiftPreviewIn3D
      ? inStockGifts.map((g) => g.imageUrl.trim()).filter((url) => url.length > 0)
      : []

    return {
      shortId: machine.short_id,
      passcode: machine.passcode,
      isDefault: machine.is_default === 1,
      requiresAccessPassword,
      accessGranted: true,
      config,
      giftCount: enabledGifts.length,
      inStockGiftCount: inStockGifts.length,
      remainingUniqueCount,
      recentDrawsCount,
      playerDrawsCount,
      remainingDraws,
      boxColors: inStockGifts.map((g) => g.color || '#FFAFCC'),
      previewImageUrls,
      demoAccountEnabled: this.demoEnabled,
    }
  }

  drawGift(
    machineId: string,
    timeMs: number,
    toyRarity: string,
    playerId = '',
  ): ServerDrawResult {
    const cleanPlayerId = playerId.trim().slice(0, 64)
    return this.withTransaction(() => {
      const machine = this.getMachineById(machineId)
      if (!machine) {
        return { ok: false, reason: 'not_found', error: '未找到对应的娃娃机' }
      }
      const config = rowToConfig(machine)
      const gifts = this.getGifts(machineId)
      const logRows = this.db
        .prepare(
          'SELECT gift_id, player_id FROM draw_logs WHERE machine_id = ? ORDER BY created_at ASC, rowid ASC',
        )
        .all(machineId) as Array<{ gift_id: string; player_id: string }>

      const history: DrawHistoryEntry[] = logRows.map((r) => ({
        giftId: r.gift_id,
        playerId: r.player_id || undefined,
      }))

      const evaluation = evaluateDraw({
        gifts,
        history,
        allowDuplicate: config.allowDuplicate,
        drawLimitMode: config.drawLimitMode,
        maxDraws: config.maxDraws,
        playerId: cleanPlayerId || undefined,
      })

      if (!evaluation.ok) {
        return {
          ok: false,
          reason: evaluation.reason,
          error: evaluation.message,
        }
      }

      const picked = evaluation.gift
      if (picked.stock != null) {
        const updateRes = this.db
          .prepare('UPDATE gifts SET stock = stock - 1 WHERE machine_id = ? AND id = ? AND stock > 0')
          .run(machineId, picked.id)
        if (updateRes.changes === 0) {
          return {
            ok: false,
            reason: 'out_of_stock',
            error: '礼物池已抽完，请联系房主补充礼物',
          }
        }
      }

      const now = Date.now()
      const draw: DrawRecord = {
        id: `draw-${now}-${crypto.randomBytes(3).toString('hex')}`,
        giftId: picked.id,
        giftName: picked.name,
        giftEmoji: picked.emoji || '🎁',
        giftDescription: picked.description || '',
        giftImageUrl: picked.imageUrl || '',
        giftColor: picked.color || '#FFAFCC',
        recipientName: config.recipientName,
        birthdayWish: config.birthdayWish,
        toyRarity,
        timeMs: Math.max(0, Math.round(timeMs)),
        at: now,
        playerId: cleanPlayerId || undefined,
        drawNumber: evaluation.drawNumber,
        triggeredRule: evaluation.triggeredRule,
      }

      this.db
        .prepare(
          `INSERT INTO draw_logs (
            id, machine_id, gift_id, gift_name, gift_emoji,
            gift_description, gift_image_url, gift_color,
            recipient_name, birthday_wish, toy_rarity, time_ms,
            player_id, draw_number, triggered_rule, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          draw.id,
          machineId,
          draw.giftId,
          draw.giftName,
          draw.giftEmoji,
          draw.giftDescription,
          draw.giftImageUrl,
          draw.giftColor,
          draw.recipientName,
          draw.birthdayWish,
          draw.toyRarity,
          draw.timeMs,
          cleanPlayerId,
          evaluation.drawNumber,
          evaluation.triggeredRule,
          draw.at,
        )

      return {
        ok: true,
        draw,
        publicData: this.getPublicData(machineId, {
          playerId: cleanPlayerId,
          accessGranted: true,
        }),
      }
    })
  }

  verifyAdminPassword(machineId: string, password: string): boolean {
    if (!password) return false
    if (this.envAdminPassword) {
      return verifyPasswordHash(password, this.envAdminPassword)
    }
    const machine = this.getMachineById(machineId)
    if (!machine) return false
    // User-owned machines cannot be unlocked with a legacy machine password (prevents 123456 spoiler bypass)
    if (machine.owner_id) return false
    if (!machine.admin_password_hash) return false
    return verifyPasswordHash(password, machine.admin_password_hash)
  }

  createSession(machineId: string): string {
    const token = crypto.randomBytes(24).toString('hex')
    const now = Date.now()
    this.db
      .prepare('INSERT INTO admin_sessions (token, machine_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .run(token, machineId, now + SESSION_TTL_MS, now)
    return token
  }

  verifySession(token: string, expectedMachineId: string): boolean {
    if (!token) return false
    const row = this.db
      .prepare('SELECT machine_id, expires_at FROM admin_sessions WHERE token = ?')
      .get(token) as { machine_id: string; expires_at: number } | undefined
    if (!row) return false
    if (Date.now() > row.expires_at) {
      this.db.prepare('DELETE FROM admin_sessions WHERE token = ?').run(token)
      return false
    }
    return row.machine_id === expectedMachineId
  }

  pruneExpiredSessions(): void {
    const now = Date.now()
    this.db.prepare('DELETE FROM admin_sessions WHERE expires_at < ?').run(now)
    this.db.prepare('DELETE FROM user_sessions WHERE expires_at < ?').run(now)
  }

  updateConfig(
    machineId: string,
    patch: Partial<BirthdayConfig>,
  ): { config: BirthdayConfig; publicData: PublicData } {
    const machine = this.getMachineById(machineId)
    if (!machine) throw new Error(`Machine not found: ${machineId}`)
    const next = sanitizeConfig(rowToConfig(machine), patch)
    const now = Date.now()
    this.db
      .prepare(
        `UPDATE machines SET
          machine_title = ?, recipient_name = ?, subtitle = ?, birthday_wish = ?,
          pure_mode = ?, steady_grip = ?, difficulty = ?, allow_duplicate = ?,
          show_gift_preview_in_3d = ?, draw_limit_mode = ?, max_draws = ?,
          updated_at = ?
        WHERE id = ?`,
      )
      .run(
        next.machineTitle,
        next.recipientName,
        next.subtitle,
        next.birthdayWish,
        next.pureMode ? 1 : 0,
        next.steadyGrip ? 1 : 0,
        next.difficulty,
        next.allowDuplicate ? 1 : 0,
        next.showGiftPreviewIn3D ? 1 : 0,
        next.drawLimitMode,
        next.maxDraws,
        now,
        machineId,
      )
    return {
      config: next,
      publicData: this.getPublicData(machineId, { accessGranted: true }),
    }
  }

  replaceGifts(
    machineId: string,
    incoming: Partial<GiftItem>[],
  ): { gifts: GiftItem[]; publicData: PublicData } {
    const cleaned = sanitizeGifts(incoming, machineId)
    const now = Date.now()
    this.withTransaction(() => {
      this.db.prepare('DELETE FROM gifts WHERE machine_id = ?').run(machineId)
      this.insertGiftsLocked(machineId, cleaned, now)
      this.db.prepare('UPDATE machines SET updated_at = ? WHERE id = ?').run(now, machineId)
    })
    return {
      gifts: this.getGifts(machineId),
      publicData: this.getPublicData(machineId, { accessGranted: true }),
    }
  }

  resetGifts(machineId: string): { gifts: GiftItem[]; publicData: PublicData } {
    return this.replaceGifts(
      machineId,
      DEFAULT_GIFTS.map((g) => ({ ...g })),
    )
  }

  clearLogs(machineId: string): PublicData {
    this.db.prepare('DELETE FROM draw_logs WHERE machine_id = ?').run(machineId)
    return this.getPublicData(machineId, { accessGranted: true })
  }

  updatePassword(machineId: string, newPassword: string): void {
    const hash = hashPassword(newPassword)
    const now = Date.now()
    this.db
      .prepare('UPDATE machines SET admin_password_hash = ?, updated_at = ? WHERE id = ?')
      .run(hash, now, machineId)
  }

  rotatePasscode(machineId: string): MachineSummary {
    const nextCode = this.generateUniquePasscode()
    const now = Date.now()
    this.db
      .prepare('UPDATE machines SET passcode = ?, updated_at = ? WHERE id = ?')
      .run(nextCode, now, machineId)
    const updated = this.getMachineSummary(machineId)
    if (!updated) throw new Error(`Machine not found: ${machineId}`)
    return updated
  }

  cloneMachine(
    sourceMachineId: string,
    options: {
      config?: Partial<BirthdayConfig>
      gifts?: Partial<GiftItem>[]
      forcePureMode?: boolean
      ownerId?: string | null
      accessPassword?: string
    } = {},
  ): { machine: MachineSummary; token: string; publicData: PublicData } {
    const source = this.getMachineById(sourceMachineId)
    if (!source) throw new Error(`Machine not found: ${sourceMachineId}`)

    const now = Date.now()
    const shortId = this.generateUniqueShortId()
    const passcode = this.generateUniquePasscode()
    const newId = `m-${shortId}`
    const mergedConfig = sanitizeConfig(rowToConfig(source), options.config)
    if (options.forcePureMode) {
      mergedConfig.pureMode = true
    }
    const sourceGifts = options.gifts ? options.gifts : this.getGifts(sourceMachineId)
    const cleanedGifts = sanitizeGifts(
      sourceGifts.length > 0 ? sourceGifts : DEFAULT_GIFTS,
      shortId,
    )
    const cleanAccessPwd = options.accessPassword?.trim() || ''
    const accessPasswordHash = cleanAccessPwd ? hashPassword(cleanAccessPwd) : ''

    let token = ''
    this.withTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO machines (
            id, short_id, passcode, admin_password_hash, access_password_hash,
            machine_title, recipient_name, subtitle, birthday_wish,
            pure_mode, steady_grip, difficulty, allow_duplicate,
            show_gift_preview_in_3d, draw_limit_mode, max_draws,
            owner_id, is_default, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        )
        .run(
          newId,
          shortId,
          passcode,
          source.admin_password_hash,
          accessPasswordHash,
          mergedConfig.machineTitle,
          mergedConfig.recipientName,
          mergedConfig.subtitle,
          mergedConfig.birthdayWish,
          mergedConfig.pureMode ? 1 : 0,
          mergedConfig.steadyGrip ? 1 : 0,
          mergedConfig.difficulty,
          mergedConfig.allowDuplicate ? 1 : 0,
          mergedConfig.showGiftPreviewIn3D ? 1 : 0,
          mergedConfig.drawLimitMode,
          mergedConfig.maxDraws,
          options.ownerId ?? null,
          now,
          now,
        )

      this.insertGiftsLocked(newId, cleanedGifts, now)
      token = this.createSession(newId)
    })

    const created = this.getMachineSummary(newId)
    if (!created) throw new Error('Failed to create machine')

    return {
      machine: created,
      token,
      publicData: this.getPublicData(newId, { accessGranted: true }),
    }
  }

  getMachineSummary(machineId: string): MachineSummary | null {
    const row = this.db
      .prepare(`${MACHINE_SUMMARY_SELECT} WHERE m.id = ?`)
      .get(machineId) as MachineSummaryRow | undefined
    return row ? rowToSummary(row) : null
  }
}
