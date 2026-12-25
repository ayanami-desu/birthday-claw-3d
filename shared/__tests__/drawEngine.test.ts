import { describe, expect, it } from 'vitest'
import { evaluateDraw, getRemainingDraws, type DrawHistoryEntry } from '../drawEngine.js'
import type { GiftItem } from '../types.js'

function makeGift(overrides: Partial<GiftItem> & { id: string }): GiftItem {
  return {
    name: overrides.id,
    emoji: '🎁',
    description: '',
    imageUrl: '',
    color: '#ff6b9d',
    weight: 1,
    enabled: true,
    ...overrides,
  }
}

describe('shared/drawEngine - getRemainingDraws', () => {
  it('returns null for unlimited mode', () => {
    expect(
      getRemainingDraws({
        drawLimitMode: 'unlimited',
        maxDraws: 3,
        totalDraws: 10,
        playerDraws: 5,
      }),
    ).toBeNull()
  })

  it('computes remaining draws in total mode and clamps at 0', () => {
    expect(
      getRemainingDraws({
        drawLimitMode: 'total',
        maxDraws: 5,
        totalDraws: 2,
        playerDraws: 1,
      }),
    ).toBe(3)
    expect(
      getRemainingDraws({
        drawLimitMode: 'total',
        maxDraws: 5,
        totalDraws: 7,
        playerDraws: 2,
      }),
    ).toBe(0)
  })

  it('computes remaining draws in per_player mode and clamps at 0', () => {
    expect(
      getRemainingDraws({
        drawLimitMode: 'per_player',
        maxDraws: 3,
        totalDraws: 10,
        playerDraws: 1,
      }),
    ).toBe(2)
    expect(
      getRemainingDraws({
        drawLimitMode: 'per_player',
        maxDraws: 3,
        totalDraws: 10,
        playerDraws: 4,
      }),
    ).toBe(0)
  })
})

describe('shared/drawEngine - draw limits & stock eligibility', () => {
  it('blocks when total draw limit is reached even if gifts are available', () => {
    const gifts = [makeGift({ id: 'g1' })]
    const history: DrawHistoryEntry[] = [{ giftId: 'g1' }, { giftId: 'g1' }]

    const result = evaluateDraw({
      gifts,
      history,
      allowDuplicate: true,
      drawLimitMode: 'total',
      maxDraws: 2,
    })

    expect(result).toEqual({
      ok: false,
      reason: 'draw_limit_reached',
      message: '本轮抽奖次数已用完',
    })
  })

  it('enforces per_player limits independently per playerId and falls back to total when playerId is omitted', () => {
    const gifts = [makeGift({ id: 'g1' })]
    const history: DrawHistoryEntry[] = [
      { giftId: 'g1', playerId: 'alice' },
      { giftId: 'g1', playerId: 'alice' },
      { giftId: 'g1', playerId: 'bob' },
    ]

    const aliceResult = evaluateDraw({
      gifts,
      history,
      allowDuplicate: true,
      drawLimitMode: 'per_player',
      maxDraws: 2,
      playerId: 'alice',
    })
    expect(aliceResult).toEqual({
      ok: false,
      reason: 'draw_limit_reached',
      message: '本轮抽奖次数已用完',
    })

    const bobResult = evaluateDraw({
      gifts,
      history,
      allowDuplicate: true,
      drawLimitMode: 'per_player',
      maxDraws: 2,
      playerId: 'bob',
    })
    expect(bobResult).toMatchObject({
      ok: true,
      drawNumber: 2,
      gift: gifts[0],
    })

    const anonResult = evaluateDraw({
      gifts,
      history,
      allowDuplicate: true,
      drawLimitMode: 'per_player',
      maxDraws: 2,
    })
    expect(anonResult).toEqual({
      ok: false,
      reason: 'draw_limit_reached',
      message: '本轮抽奖次数已用完',
    })
  })

  it('excludes disabled and stock=0 gifts and returns out_of_stock when none eligible', () => {
    const gifts = [
      makeGift({ id: 'disabled', enabled: false, stock: 5 }),
      makeGift({ id: 'sold-out', enabled: true, stock: 0 }),
      makeGift({ id: 'negative-stock', enabled: true, stock: -1 }),
    ]

    expect(
      evaluateDraw({
        gifts,
        history: [],
        allowDuplicate: true,
        drawLimitMode: 'unlimited',
        maxDraws: 0,
      }),
    ).toEqual({
      ok: false,
      reason: 'out_of_stock',
      message: '礼物池已抽完，请联系房主补充礼物',
    })

    const unlimitedAndPositive = [
      ...gifts,
      makeGift({ id: 'unlimited-null', stock: null }),
      makeGift({ id: 'unlimited-undef', stock: undefined }),
      makeGift({ id: 'positive', stock: 1 }),
    ]
    const seen = new Set<string>()
    for (const r of [0, 0.4, 0.9]) {
      const res = evaluateDraw({
        gifts: unlimitedAndPositive,
        history: [],
        allowDuplicate: true,
        drawLimitMode: 'unlimited',
        maxDraws: 0,
        random: () => r,
      })
      expect(res.ok).toBe(true)
      if (res.ok) seen.add(res.gift.id)
    }
    expect(seen).toEqual(new Set(['unlimited-null', 'unlimited-undef', 'positive']))
  })

  it('prioritizes draw_limit_reached over out_of_stock', () => {
    expect(
      evaluateDraw({
        gifts: [makeGift({ id: 'empty', stock: 0 })],
        history: [{ giftId: 'empty' }],
        allowDuplicate: true,
        drawLimitMode: 'total',
        maxDraws: 1,
      }),
    ).toEqual({
      ok: false,
      reason: 'draw_limit_reached',
      message: '本轮抽奖次数已用完',
    })
  })
})

describe('shared/drawEngine - Priority 1: guaranteedAtDraw', () => {
  it('triggers exact position guarantee over pity and non-duplicate rules', () => {
    const gifts = [
      makeGift({ id: 'normal', weight: 100 }),
      makeGift({ id: 'pity', pityWithinDraws: 2 }),
      makeGift({ id: 'exact', guaranteedAtDraw: 2, weight: 1 }),
    ]

    const res = evaluateDraw({
      gifts,
      history: [{ giftId: 'exact' }],
      allowDuplicate: false,
      drawLimitMode: 'unlimited',
      maxDraws: 0,
      random: () => 0.99,
    })

    expect(res).toEqual({
      ok: true,
      gift: gifts[2],
      drawNumber: 2,
      triggeredRule: 'guaranteed_at',
    })
  })

  it('picks weighted among multiple eligible gifts sharing guaranteedAtDraw and skips ineligible ones', () => {
    const gifts = [
      makeGift({ id: 'g-sold', guaranteedAtDraw: 1, stock: 0, weight: 100 }),
      makeGift({ id: 'g-a', guaranteedAtDraw: 1, weight: 1 }),
      makeGift({ id: 'g-b', guaranteedAtDraw: 1, weight: 3 }),
    ]

    const first = evaluateDraw({
      gifts,
      history: [],
      allowDuplicate: true,
      drawLimitMode: 'total',
      maxDraws: 5,
      random: () => 0.1,
    })
    const second = evaluateDraw({
      gifts,
      history: [],
      allowDuplicate: true,
      drawLimitMode: 'total',
      maxDraws: 5,
      random: () => 0.5,
    })

    expect(first).toMatchObject({ ok: true, gift: gifts[1], drawNumber: 1, triggeredRule: 'guaranteed_at' })
    expect(second).toMatchObject({ ok: true, gift: gifts[2], drawNumber: 1, triggeredRule: 'guaranteed_at' })
  })

  it('scopes guaranteedAtDraw drawNumber per player in per_player mode', () => {
    const gifts = [
      makeGift({ id: 'welcome', guaranteedAtDraw: 1 }),
      makeGift({ id: 'filler', weight: 10 }),
    ]
    const history: DrawHistoryEntry[] = [
      { giftId: 'welcome', playerId: 'p1' },
      { giftId: 'filler', playerId: 'p1' },
    ]

    const p2Draw1 = evaluateDraw({
      gifts,
      history,
      allowDuplicate: false,
      drawLimitMode: 'per_player',
      maxDraws: 3,
      playerId: 'p2',
    })

    expect(p2Draw1).toMatchObject({
      ok: true,
      gift: gifts[0],
      drawNumber: 1,
      triggeredRule: 'guaranteed_at',
    })
  })
})

describe('shared/drawEngine - Priority 2: pityWithinDraws', () => {
  it('waits until the last safe draw for a single pity gift, and skips if already drawn', () => {
    const gifts = [
      makeGift({ id: 'common', weight: 100 }),
      makeGift({ id: 'hero', pityWithinDraws: 3, weight: 1 }),
    ]

    // Draw 1: common (0.0 picks common because weight 100 vs 1)
    const d1 = evaluateDraw({
      gifts,
      history: [],
      allowDuplicate: true,
      drawLimitMode: 'unlimited',
      maxDraws: 0,
      random: () => 0,
    })
    expect(d1).toMatchObject({ ok: true, gift: gifts[0], drawNumber: 1, triggeredRule: 'weighted' })

    // Draw 2: still safe (3 - 2 + 1 = 2 > 1)
    const d2 = evaluateDraw({
      gifts,
      history: [{ giftId: 'common' }],
      allowDuplicate: true,
      drawLimitMode: 'unlimited',
      maxDraws: 0,
      random: () => 0,
    })
    expect(d2).toMatchObject({ ok: true, gift: gifts[0], drawNumber: 2, triggeredRule: 'weighted' })

    // Draw 3: urgent (3 - 3 + 1 = 1 <= 1) -> must pick hero
    const d3 = evaluateDraw({
      gifts,
      history: [{ giftId: 'common' }, { giftId: 'common' }],
      allowDuplicate: true,
      drawLimitMode: 'unlimited',
      maxDraws: 0,
      random: () => 0,
    })
    expect(d3).toMatchObject({ ok: true, gift: gifts[1], drawNumber: 3, triggeredRule: 'pity_within' })

    // If hero was already drawn earlier, draw 3 is normal weighted
    const d3AlreadyDrawn = evaluateDraw({
      gifts,
      history: [{ giftId: 'hero' }, { giftId: 'common' }],
      allowDuplicate: true,
      drawLimitMode: 'unlimited',
      maxDraws: 0,
      random: () => 0,
    })
    expect(d3AlreadyDrawn).toMatchObject({
      ok: true,
      gift: gifts[0],
      drawNumber: 3,
      triggeredRule: 'weighted',
    })
  })

  it('handles multi-gift pigeonhole urgency with equal deadlines', () => {
    const gifts = [
      makeGift({ id: 'filler', weight: 100 }),
      makeGift({ id: 'pity-a', pityWithinDraws: 3, weight: 1 }),
      makeGift({ id: 'pity-b', pityWithinDraws: 3, weight: 1 }),
    ]

    // Draw 1: 3 - 1 + 1 = 3 > 2 -> normal weighted
    const d1 = evaluateDraw({
      gifts,
      history: [],
      allowDuplicate: true,
      drawLimitMode: 'unlimited',
      maxDraws: 0,
      random: () => 0,
    })
    expect(d1).toMatchObject({ ok: true, gift: gifts[0], drawNumber: 1, triggeredRule: 'weighted' })

    // Draw 2: 3 - 2 + 1 = 2 <= 2 -> urgent! Picks from [pity-a, pity-b]
    const d2 = evaluateDraw({
      gifts,
      history: [{ giftId: 'filler' }],
      allowDuplicate: true,
      drawLimitMode: 'unlimited',
      maxDraws: 0,
      random: () => 0,
    })
    expect(d2).toMatchObject({ ok: true, gift: gifts[1], drawNumber: 2, triggeredRule: 'pity_within' })

    // Draw 3: 3 - 3 + 1 = 1 <= 1 -> picks remaining pity-b
    const d3 = evaluateDraw({
      gifts,
      history: [{ giftId: 'filler' }, { giftId: 'pity-a' }],
      allowDuplicate: true,
      drawLimitMode: 'unlimited',
      maxDraws: 0,
      random: () => 0,
    })
    expect(d3).toMatchObject({ ok: true, gift: gifts[2], drawNumber: 3, triggeredRule: 'pity_within' })
  })

  it('picks only from the tightest urgent subset when staggered deadlines overlap', () => {
    // At draw 3:
    // - deadline 3 has count 1 (p3): 3 - 3 + 1 = 1 <= 1 (urgent!)
    // - deadline 4 has count 2 (p3, p4): 4 - 3 + 1 = 2 <= 2 (also urgent)
    // Must pick p3 (the tightest urgent subset), never p4, even if random=0.99 and p4 has huge weight.
    const gifts = [
      makeGift({ id: 'p3', pityWithinDraws: 3, weight: 1 }),
      makeGift({ id: 'p4', pityWithinDraws: 4, weight: 1000 }),
    ]

    const d3 = evaluateDraw({
      gifts,
      history: [{ giftId: 'other' }, { giftId: 'other' }],
      allowDuplicate: true,
      drawLimitMode: 'unlimited',
      maxDraws: 0,
      random: () => 0.99,
    })
    expect(d3).toMatchObject({ ok: true, gift: gifts[0], drawNumber: 3, triggeredRule: 'pity_within' })

    const d4 = evaluateDraw({
      gifts,
      history: [{ giftId: 'other' }, { giftId: 'other' }, { giftId: 'p3' }],
      allowDuplicate: true,
      drawLimitMode: 'unlimited',
      maxDraws: 0,
      random: () => 0,
    })
    expect(d4).toMatchObject({ ok: true, gift: gifts[1], drawNumber: 4, triggeredRule: 'pity_within' })
  })

  it('satisfies cascading multi-gift deadlines (pity=2, pity=3, pity=3) across any random sequence', () => {
    const gifts = [
      makeGift({ id: 'filler', weight: 100 }),
      makeGift({ id: 'p2', pityWithinDraws: 2, weight: 1 }),
      makeGift({ id: 'p3a', pityWithinDraws: 3, weight: 2 }),
      makeGift({ id: 'p3b', pityWithinDraws: 3, weight: 3 }),
    ]

    for (const fixedRandom of [0, 0.35, 0.7, 0.999]) {
      const history: DrawHistoryEntry[] = []
      const drawOrder: string[] = []
      for (let i = 0; i < 3; i += 1) {
        const res = evaluateDraw({
          gifts,
          history,
          allowDuplicate: true,
          drawLimitMode: 'unlimited',
          maxDraws: 0,
          random: () => fixedRandom,
        })
        expect(res.ok).toBe(true)
        if (res.ok) {
          history.push({ giftId: res.gift.id })
          drawOrder.push(res.gift.id)
        }
      }
      expect(drawOrder.slice(0, 2)).toContain('p2')
      expect(drawOrder).toContain('p3a')
      expect(drawOrder).toContain('p3b')
    }
  })

  it('triggers overdue pity when drawNumber exceeds deadline and ignores pityWithinDraws < 1', () => {
    const gifts = [
      makeGift({ id: 'invalid-zero', pityWithinDraws: 0, weight: 100 }),
      makeGift({ id: 'invalid-neg', pityWithinDraws: -2, weight: 100 }),
      makeGift({ id: 'exact3', guaranteedAtDraw: 3 }),
      makeGift({ id: 'overdue', pityWithinDraws: 3, weight: 1 }),
    ]

    // Draw 3 was taken by exact3, so draw 4 has overdue pity (3 - 4 + 1 = 0 <= 1)
    const d4 = evaluateDraw({
      gifts,
      history: [{ giftId: 'a' }, { giftId: 'b' }, { giftId: 'exact3' }],
      allowDuplicate: true,
      drawLimitMode: 'unlimited',
      maxDraws: 0,
      random: () => 0,
    })
    expect(d4).toMatchObject({ ok: true, gift: gifts[3], drawNumber: 4, triggeredRule: 'pity_within' })
  })

  it('scopes pityWithinDraws per player in per_player mode', () => {
    const gifts = [
      makeGift({ id: 'common', weight: 100 }),
      makeGift({ id: 'pity2', pityWithinDraws: 2, weight: 1 }),
    ]
    // Player 1 already drew pity2 on draw 1; Player 2 drew common on draw 1
    const history: DrawHistoryEntry[] = [
      { giftId: 'pity2', playerId: 'p1' },
      { giftId: 'common', playerId: 'p2' },
    ]

    const p2Draw2 = evaluateDraw({
      gifts,
      history,
      allowDuplicate: true,
      drawLimitMode: 'per_player',
      maxDraws: 5,
      playerId: 'p2',
      random: () => 0,
    })
    expect(p2Draw2).toMatchObject({
      ok: true,
      gift: gifts[1],
      drawNumber: 2,
      triggeredRule: 'pity_within',
    })
  })
})

describe('shared/drawEngine - Priority 3: weighted & allowDuplicate', () => {
  it('avoids duplicates when allowDuplicate=false and falls back when all eligible gifts are drawn', () => {
    const gifts = [
      makeGift({ id: 'g1', weight: 10 }),
      makeGift({ id: 'g2', weight: 1 }),
    ]

    // g1 already drawn, so allowDuplicate=false forces g2 even with random=0
    const d2 = evaluateDraw({
      gifts,
      history: [{ giftId: 'g1' }],
      allowDuplicate: false,
      drawLimitMode: 'unlimited',
      maxDraws: 0,
      random: () => 0,
    })
    expect(d2).toEqual({
      ok: true,
      gift: gifts[1],
      drawNumber: 2,
      triggeredRule: 'weighted',
    })

    // Both drawn -> fallback to all eligible gifts (g1 wins at random=0)
    const d3 = evaluateDraw({
      gifts,
      history: [{ giftId: 'g1' }, { giftId: 'g2' }],
      allowDuplicate: false,
      drawLimitMode: 'unlimited',
      maxDraws: 0,
      random: () => 0,
    })
    expect(d3).toEqual({
      ok: true,
      gift: gifts[0],
      drawNumber: 3,
      triggeredRule: 'weighted',
    })
  })

  it('scopes allowDuplicate=false per player in per_player mode', () => {
    const gifts = [
      makeGift({ id: 'g1', weight: 100 }),
      makeGift({ id: 'g2', weight: 1 }),
    ]
    const history: DrawHistoryEntry[] = [{ giftId: 'g1', playerId: 'p1' }]

    // p2 has not drawn g1 yet, so g1 is still in p2's undrawn pool
    const p2 = evaluateDraw({
      gifts,
      history,
      allowDuplicate: false,
      drawLimitMode: 'per_player',
      maxDraws: 5,
      playerId: 'p2',
      random: () => 0,
    })
    expect(p2).toEqual({
      ok: true,
      gift: gifts[0],
      drawNumber: 1,
      triggeredRule: 'weighted',
    })
  })

  it('respects weighted probabilities and clamps weights < 1 to 1', () => {
    const gifts = [
      makeGift({ id: 'zero-weight', weight: 0 }), // clamped to 1
      makeGift({ id: 'neg-weight', weight: -5 }), // clamped to 1
      makeGift({ id: 'heavy', weight: 2 }), // weight 2 -> total 4
    ]

    const pick0 = evaluateDraw({
      gifts,
      history: [],
      allowDuplicate: true,
      drawLimitMode: 'unlimited',
      maxDraws: 0,
      random: () => 0.1,
    })
    const pick1 = evaluateDraw({
      gifts,
      history: [],
      allowDuplicate: true,
      drawLimitMode: 'unlimited',
      maxDraws: 0,
      random: () => 0.3,
    })
    const pick2 = evaluateDraw({
      gifts,
      history: [],
      allowDuplicate: true,
      drawLimitMode: 'unlimited',
      maxDraws: 0,
      random: () => 0.6,
    })
    const pickBoundary1 = evaluateDraw({
      gifts,
      history: [],
      allowDuplicate: true,
      drawLimitMode: 'unlimited',
      maxDraws: 0,
      random: () => 1,
    })

    expect(pick0).toMatchObject({ ok: true, gift: gifts[0] })
    expect(pick1).toMatchObject({ ok: true, gift: gifts[1] })
    expect(pick2).toMatchObject({ ok: true, gift: gifts[2] })
    expect(pickBoundary1).toMatchObject({ ok: true, gift: gifts[2] })
  })
})
