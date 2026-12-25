import type { DrawLimitMode, DrawRule, GiftItem } from './types.js'

export interface DrawHistoryEntry {
  giftId: string
  playerId?: string
}

export interface DrawEngineInput {
  gifts: GiftItem[]
  history: DrawHistoryEntry[]
  allowDuplicate: boolean
  drawLimitMode: DrawLimitMode
  maxDraws: number
  playerId?: string
  random?: () => number
}

export type DrawEngineResult =
  | { ok: true; gift: GiftItem; drawNumber: number; triggeredRule: DrawRule }
  | { ok: false; reason: 'draw_limit_reached' | 'out_of_stock'; message: string }

function pickWeighted(pool: GiftItem[], random: () => number): GiftItem {
  if (pool.length === 1) {
    return pool[0]
  }

  const weights = pool.map((gift) => Math.max(1, gift.weight || 1))
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0)
  const unit = Math.min(Math.max(random(), 0), 1)
  let cursor = unit * totalWeight

  for (let i = 0; i < pool.length; i += 1) {
    cursor -= weights[i]
    if (cursor < 0) {
      return pool[i]
    }
  }

  return pool[pool.length - 1]
}

export function getRemainingDraws(input: {
  drawLimitMode: DrawLimitMode
  maxDraws: number
  totalDraws: number
  playerDraws: number
}): number | null {
  switch (input.drawLimitMode) {
    case 'unlimited':
      return null
    case 'total':
      return Math.max(0, input.maxDraws - input.totalDraws)
    case 'per_player':
      return Math.max(0, input.maxDraws - input.playerDraws)
  }
}

export function evaluateDraw(input: DrawEngineInput): DrawEngineResult {
  const {
    gifts,
    history,
    allowDuplicate,
    drawLimitMode,
    maxDraws,
    playerId,
    random = Math.random,
  } = input

  const totalDraws = history.length
  const playerDraws = playerId
    ? history.filter((entry) => entry.playerId === playerId).length
    : totalDraws

  const remaining = getRemainingDraws({
    drawLimitMode,
    maxDraws,
    totalDraws,
    playerDraws,
  })

  if (remaining === 0) {
    return {
      ok: false,
      reason: 'draw_limit_reached',
      message: '本轮抽奖次数已用完',
    }
  }

  const scopedHistory =
    drawLimitMode === 'per_player' && playerId
      ? history.filter((entry) => entry.playerId === playerId)
      : history

  const drawNumber =
    drawLimitMode === 'per_player' ? scopedHistory.length + 1 : totalDraws + 1

  const eligibleGifts = gifts.filter(
    (gift) => gift.enabled === true && (gift.stock == null || gift.stock > 0),
  )

  if (eligibleGifts.length === 0) {
    return {
      ok: false,
      reason: 'out_of_stock',
      message: '礼物池已抽完，请联系房主补充礼物',
    }
  }

  // Priority 1: Exact position guarantee (guaranteedAtDraw)
  const guaranteedGifts = eligibleGifts.filter(
    (gift) => gift.guaranteedAtDraw === drawNumber,
  )
  if (guaranteedGifts.length > 0) {
    return {
      ok: true,
      gift: pickWeighted(guaranteedGifts, random),
      drawNumber,
      triggeredRule: 'guaranteed_at',
    }
  }

  // Priority 2: Interval pity (pityWithinDraws) via pigeonhole urgency
  const drawnGiftIds = new Set(scopedHistory.map((entry) => entry.giftId))
  const undrawnPityGifts = eligibleGifts
    .filter(
      (gift) =>
        gift.pityWithinDraws != null &&
        gift.pityWithinDraws >= 1 &&
        !drawnGiftIds.has(gift.id),
    )
    .sort((a, b) => (a.pityWithinDraws as number) - (b.pityWithinDraws as number))

  if (undrawnPityGifts.length > 0) {
    for (let i = 0; i < undrawnPityGifts.length; i += 1) {
      const deadline = undrawnPityGifts[i].pityWithinDraws as number
      const isLastForDeadline =
        i === undrawnPityGifts.length - 1 ||
        undrawnPityGifts[i + 1].pityWithinDraws !== deadline
      if (!isLastForDeadline) continue

      const count = i + 1
      if (deadline - drawNumber + 1 <= count) {
        const urgentSubset = undrawnPityGifts.slice(0, count)
        return {
          ok: true,
          gift: pickWeighted(urgentSubset, random),
          drawNumber,
          triggeredRule: 'pity_within',
        }
      }
    }
  }

  // Priority 3: Normal weighted draw
  let weightedPool = eligibleGifts
  if (!allowDuplicate) {
    const undrawnEligible = eligibleGifts.filter(
      (gift) => !drawnGiftIds.has(gift.id),
    )
    if (undrawnEligible.length > 0) {
      weightedPool = undrawnEligible
    }
  }

  return {
    ok: true,
    gift: pickWeighted(weightedPool, random),
    drawNumber,
    triggeredRule: 'weighted',
  }
}
