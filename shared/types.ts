export type Difficulty = 'easy' | 'normal' | 'hard'
export type DrawLimitMode = 'unlimited' | 'total' | 'per_player'
export type DrawRule = 'guaranteed_at' | 'pity_within' | 'weighted'

export interface BirthdayConfig {
  machineTitle: string
  recipientName: string
  subtitle: string
  birthdayWish: string
  pureMode: boolean
  steadyGrip: boolean
  difficulty: Difficulty
  allowDuplicate: boolean
  /** Item 2: show uploaded gift photos inside 3D transparent capsules/gift boxes */
  showGiftPreviewIn3D: boolean
  /** Item 4: draw limit mode */
  drawLimitMode: DrawLimitMode
  /** Item 4: max draws allowed when drawLimitMode !== 'unlimited' */
  maxDraws: number
}

export interface GiftItem {
  id: string
  name: string
  emoji: string
  description: string
  imageUrl: string
  sourceUrl?: string
  color: string
  weight: number
  /** Item 4: null/undefined = unlimited, 0 = sold out, >0 = remaining stock */
  stock?: number | null
  /** Item 4: guaranteed to appear at least once within the first N draws (null = disabled) */
  pityWithinDraws?: number | null
  /** Item 4: guaranteed to appear on the exact N-th draw (1-indexed, null = disabled) */
  guaranteedAtDraw?: number | null
  enabled: boolean
}

export interface DrawRecord {
  id: string
  giftId: string
  giftName: string
  giftEmoji: string
  giftDescription: string
  giftImageUrl: string
  giftColor: string
  recipientName: string
  birthdayWish: string
  toyRarity: string
  timeMs: number
  at: number
  playerId?: string
  drawNumber?: number
  triggeredRule?: DrawRule
}

export interface UserProfile {
  id: string
  username: string
  displayName: string
  createdAt: number
}

export interface MachineSummary {
  id: string
  shortId: string
  passcode: string
  isDefault: boolean
  ownerId: string | null
  hasAccessPassword: boolean
  machineTitle: string
  recipientName: string
  giftCount: number
  drawCount: number
  createdAt: number
  updatedAt: number
}

export interface PublicData {
  shortId: string
  passcode: string
  isDefault: boolean
  requiresAccessPassword: boolean
  accessGranted: boolean
  config: BirthdayConfig
  giftCount: number
  inStockGiftCount: number
  remainingUniqueCount: number
  recentDrawsCount: number
  playerDrawsCount: number
  remainingDraws: number | null
  boxColors: string[]
  /** Only populated when config.showGiftPreviewIn3D is true; empty in blind-box mode */
  previewImageUrls: string[]
  /** True only in non-production environments when the built-in demo account is enabled */
  demoAccountEnabled?: boolean
}

export interface PasscodeLookupResult {
  shortId: string
  passcode: string
  machineTitle: string
  recipientName: string
  requiresAccessPassword?: boolean
}

export interface AdminDataResponse {
  machine: MachineSummary
  config: BirthdayConfig
  gifts: GiftItem[]
  logs: DrawRecord[]
  hasAccessPassword: boolean
  passwordLockedByEnv: boolean
  machines: MachineSummary[]
}
