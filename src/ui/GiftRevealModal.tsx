import { useEffect, useRef, useState } from 'react'
import { useGameStore } from '../store/gameStore'
import { useBirthdayStore, type DrawRecord } from '../store/birthdayStore'
import { sound } from '../audio/soundManager'

const CONFETTI_COLORS = ['#FFAFCC', '#FFE599', '#A8E6CF', '#A2D2FF', '#D8BBFF', '#FF85B3', '#F0C987']

/** Fullscreen lightweight macaron confetti & firework particles */
function ConfettiCanvas({ active }: { active: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (!active) return
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let raf = 0
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const resize = () => {
      canvas.width = window.innerWidth * dpr
      canvas.height = window.innerHeight * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    window.addEventListener('resize', resize)

    const cx = window.innerWidth / 2
    const cy = window.innerHeight * 0.42
    const particles = Array.from({ length: 85 }, (_, i) => {
      const angle = (Math.PI * 2 * i) / 85 + (Math.random() - 0.5) * 0.4
      const speed = 4 + Math.random() * 9.5
      return {
        x: cx + (Math.random() - 0.5) * 40,
        y: cy + (Math.random() - 0.5) * 30,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 4.2,
        size: 5 + Math.random() * 6,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.25,
        shape: i % 3,
        alpha: 1,
      }
    })

    const tick = () => {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight)
      let alive = false
      for (const p of particles) {
        p.x += p.vx
        p.y += p.vy
        p.vy += 0.22
        p.vx *= 0.99
        p.rot += p.vrot
        p.alpha = Math.max(0, p.alpha - 0.0085)
        if (p.alpha <= 0.01) continue
        alive = true
        ctx.save()
        ctx.globalAlpha = p.alpha
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rot)
        ctx.fillStyle = p.color
        if (p.shape === 0) {
          ctx.fillRect(-p.size / 2, -p.size * 0.3, p.size, p.size * 0.6)
        } else if (p.shape === 1) {
          ctx.beginPath()
          ctx.arc(0, 0, p.size * 0.42, 0, Math.PI * 2)
          ctx.fill()
        } else {
          ctx.beginPath()
          ctx.moveTo(0, -p.size * 0.6)
          ctx.lineTo(p.size * 0.5, p.size * 0.5)
          ctx.lineTo(-p.size * 0.5, p.size * 0.5)
          ctx.closePath()
          ctx.fill()
        }
        ctx.restore()
      }
      if (alive) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
    }
  }, [active])

  if (!active) return null
  return <canvas ref={ref} className="confetti-canvas" aria-hidden />
}

function loadCardImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    const timer = window.setTimeout(() => resolve(null), 5000)
    img.onload = () => {
      window.clearTimeout(timer)
      resolve(img)
    }
    img.onerror = () => {
      window.clearTimeout(timer)
      resolve(null)
    }
    img.src = src
  })
}

function drawBadgeFallbackEmoji(ctx: CanvasRenderingContext2D, emoji: string, badgeColor: string) {
  ctx.fillStyle = badgeColor
  ctx.globalAlpha = 0.25
  ctx.beginPath()
  ctx.arc(375, 390, 130, 0, Math.PI * 2)
  ctx.fill()
  ctx.globalAlpha = 1

  ctx.font = '120px sans-serif'
  ctx.fillText(emoji || '🎁', 375, 430)
}

/** Generate a downloadable birthday gift keepsake PNG card */
async function downloadGiftCard(draw: DrawRecord, machineTitle: string): Promise<void> {
  const c = document.createElement('canvas')
  c.width = 750
  c.height = 1040
  const ctx = c.getContext('2d')
  if (!ctx) return

  const loadedImg = draw.giftImageUrl ? await loadCardImage(draw.giftImageUrl) : null

  const renderCard = (usePhoto: boolean) => {
    // Soft pastel cream background
    const bg = ctx.createLinearGradient(0, 0, 0, 1040)
    bg.addColorStop(0, '#fff7f9')
    bg.addColorStop(0.55, '#fffdf9')
    bg.addColorStop(1, '#ffeff4')
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, 750, 1040)

    // Champagne-gold border
    ctx.strokeStyle = '#e9beae'
    ctx.lineWidth = 6
    ctx.strokeRect(28, 28, 694, 984)
    ctx.strokeStyle = 'rgba(240, 201, 135, 0.55)'
    ctx.lineWidth = 2
    ctx.strokeRect(42, 42, 666, 956)

    ctx.textAlign = 'center'
    ctx.fillStyle = '#b76e79'
    ctx.font = '600 28px "PingFang SC", "Microsoft YaHei", sans-serif'
    ctx.fillText(`✨ ${machineTitle} ✨`, 375, 118)

    ctx.fillStyle = '#5a2944'
    ctx.font = '700 40px "PingFang SC", "Microsoft YaHei", sans-serif'
    ctx.fillText(`致 ${draw.recipientName}`, 375, 192)

    const badgeColor = draw.giftColor || '#ffafcc'
    if (usePhoto && loadedImg && (loadedImg.naturalWidth || loadedImg.width) > 0) {
      // Soft halo behind circular photo medallion
      ctx.fillStyle = badgeColor
      ctx.globalAlpha = 0.28
      ctx.beginPath()
      ctx.arc(375, 390, 134, 0, Math.PI * 2)
      ctx.fill()
      ctx.globalAlpha = 1

      const iw = loadedImg.naturalWidth || loadedImg.width
      const ih = loadedImg.naturalHeight || loadedImg.height
      const side = Math.min(iw, ih)
      const sx = (iw - side) / 2
      const sy = (ih - side) / 2
      const radius = 118

      ctx.save()
      ctx.beginPath()
      ctx.arc(375, 390, radius, 0, Math.PI * 2)
      ctx.clip()
      ctx.drawImage(loadedImg, sx, sy, side, side, 375 - radius, 390 - radius, radius * 2, radius * 2)
      ctx.restore()

      // Crisp inner white border + champagne-gold ring
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 6
      ctx.beginPath()
      ctx.arc(375, 390, radius, 0, Math.PI * 2)
      ctx.stroke()

      ctx.strokeStyle = '#e9beae'
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.arc(375, 390, radius + 5, 0, Math.PI * 2)
      ctx.stroke()
    } else {
      drawBadgeFallbackEmoji(ctx, draw.giftEmoji || '🎁', badgeColor)
    }

    ctx.fillStyle = '#46294a'
    ctx.font = '700 46px "PingFang SC", "Microsoft YaHei", sans-serif'
    ctx.fillText(draw.giftName, 375, 598)

    // Wrap text helper
    const drawWrapped = (text: string, y: number, maxW: number, lineH: number, color: string, size: number) => {
      ctx.fillStyle = color
      ctx.font = `500 ${size}px "PingFang SC", "Microsoft YaHei", sans-serif`
      let line = ''
      let curY = y
      for (const ch of text) {
        const test = line + ch
        if (ctx.measureText(test).width > maxW && line) {
          ctx.fillText(line, 375, curY)
          line = ch
          curY += lineH
        } else {
          line = test
        }
      }
      if (line) ctx.fillText(line, 375, curY)
      return curY
    }

    let nextY = 668
    if (draw.giftDescription) {
      nextY = drawWrapped(draw.giftDescription, nextY, 560, 40, '#785368', 26) + 56
    }

    // Wish divider
    ctx.strokeStyle = 'rgba(233, 190, 174, 0.7)'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(150, nextY - 22)
    ctx.lineTo(600, nextY - 22)
    ctx.stroke()

    drawWrapped(draw.birthdayWish, nextY + 26, 560, 42, '#9a5870', 26)

    ctx.fillStyle = '#c49aa8'
    ctx.font = '500 22px "PingFang SC", "Microsoft YaHei", sans-serif'
    const dateStr = new Date(draw.at).toLocaleDateString('zh-CN')
    ctx.fillText(`🎂 专属生日盲盒凭证 · ${dateStr}`, 375, 956)
  }

  renderCard(true)
  let dataUrl: string
  try {
    dataUrl = c.toDataURL('image/png')
  } catch {
    // Fallback cleanly if an external URL lacks CORS headers and taints the canvas
    renderCard(false)
    dataUrl = c.toDataURL('image/png')
  }

  const link = document.createElement('a')
  link.href = dataUrl
  link.download = `birthday-gift-${draw.giftName}.png`
  link.click()
}

export function GiftRevealModal() {
  const resultInfo = useGameStore((s) => s.resultInfo)
  const playAgain = useGameStore((s) => s.playAgain)
  const closeResult = useGameStore((s) => s.closeResult)

  const activeDraw = useBirthdayStore((s) => s.activeDraw)
  const drawLoading = useBirthdayStore((s) => s.drawLoading)
  const drawError = useBirthdayStore((s) => s.drawError)
  const config = useBirthdayStore((s) => s.config)
  const remainingDraws = useBirthdayStore((s) => s.remainingDraws)
  const inStockGiftCount = useBirthdayStore((s) => s.inStockGiftCount)

  const [opened, setOpened] = useState(false)
  const [imgError, setImgError] = useState(false)
  const [savingCard, setSavingCard] = useState(false)

  useEffect(() => {
    setOpened(false)
    setImgError(false)
  }, [resultInfo, activeDraw?.giftImageUrl])

  if (!resultInfo) return null
  const ok = resultInfo.result === 'success'
  const showDrawError = ok && !drawLoading && Boolean(drawError) && !activeDraw
  const outOfDraws = remainingDraws === 0
  const outOfStock = inStockGiftCount === 0
  const cannotPlayAgain = outOfDraws || outOfStock
  const playAgainLabel = outOfStock
    ? '礼物已全部抽完'
    : outOfDraws
      ? '抓取次数已用完'
      : '再抓一次'

  const handleOpenBox = () => {
    if (drawLoading) return
    sound.unlock()
    sound.play('success')
    sound.vibrate([40, 30, 80])
    setOpened(true)
  }

  return (
    <div className="modal-backdrop see-through" role="dialog" aria-modal="true" aria-label="抓取结果">
      <ConfettiCanvas active={ok && opened && !showDrawError} />

      {showDrawError ? (
        <div className="modal birthday-miss-card">
          <button
            className="modal-close light-close"
            aria-label="关闭"
            onClick={() => {
              sound.play('click')
              closeResult()
            }}
          >
            ✕
          </button>
          <div className="miss-icon" aria-hidden>
            🎀
          </div>
          <h2>暂时无法开启盲盒</h2>
          <p className="miss-desc">{drawError}</p>
          <button
            className="btn macaron-primary-btn full-width"
            autoFocus
            onClick={() => {
              sound.play('click')
              closeResult()
            }}
          >
            我知道了
          </button>
        </div>
      ) : ok ? (
        !opened ? (
          <div className="modal birthday-unbox-card" onClick={handleOpenBox}>
            <div className="unbox-glow" />
            <div className="unbox-badge">🎉 抓到生日盲盒啦！</div>
            <div className="unbox-gift-icon" aria-hidden>
              🎁
            </div>
            <h2>快拆开看看里面是什么！</h2>
            <p className="unbox-sub">送给 {config.recipientName} 的专属惊喜</p>
            <button
              className="btn macaron-primary-btn"
              disabled={drawLoading}
              onClick={(e) => {
                e.stopPropagation()
                handleOpenBox()
              }}
            >
              {drawLoading ? '正在打开盲盒...' : '✨ 点击拆开礼盒'}
            </button>
          </div>
        ) : (
          <div className="modal birthday-reveal-card">
            <button
              className="modal-close light-close"
              aria-label="关闭"
              onClick={() => {
                sound.play('click')
                closeResult()
              }}
            >
              ✕
            </button>
            <div className="reveal-tag">🎂 致 {activeDraw?.recipientName || config.recipientName}</div>
            <div
              className="reveal-visual"
              style={{
                background: `radial-gradient(circle, ${activeDraw?.giftColor || '#FFAFCC'}44 0%, transparent 72%)`,
              }}
            >
              {activeDraw?.giftImageUrl && !imgError ? (
                <img
                  src={activeDraw.giftImageUrl}
                  alt={activeDraw.giftName}
                  className="reveal-img"
                  decoding="async"
                  onError={() => setImgError(true)}
                />
              ) : (
                <span className="reveal-emoji">{activeDraw?.giftEmoji || '🎁'}</span>
              )}
            </div>
            <h2 className="reveal-gift-name">{activeDraw?.giftName || '神秘生日大礼'}</h2>
            {activeDraw?.giftDescription && (
              <p className="reveal-gift-desc">{activeDraw.giftDescription}</p>
            )}
            <div className="reveal-wish-box">
              <div className="reveal-wish-label">💌 专属生日祝福</div>
              <p>{activeDraw?.birthdayWish || config.birthdayWish}</p>
            </div>

            <div className="btn-row reveal-actions">
              {activeDraw && (
                <button
                  className="btn macaron-secondary-btn"
                  disabled={savingCard}
                  onClick={() => {
                    sound.play('click')
                    setSavingCard(true)
                    void downloadGiftCard(activeDraw, config.machineTitle).finally(() => {
                      setSavingCard(false)
                    })
                  }}
                >
                  {savingCard ? '生成中...' : '保存礼物卡'}
                </button>
              )}
              <button
                className="btn macaron-primary-btn"
                autoFocus={!cannotPlayAgain}
                disabled={cannotPlayAgain}
                onClick={() => {
                  sound.play('click')
                  playAgain()
                }}
              >
                {playAgainLabel}
              </button>
            </div>
          </div>
        )
      ) : (
        <div className="modal birthday-miss-card">
          <button
            className="modal-close light-close"
            aria-label="关闭"
            onClick={() => {
              sound.play('click')
              closeResult()
            }}
          >
            ✕
          </button>
          <div className="miss-icon" aria-hidden>
            🎀
          </div>
          <h2>差一点点就抓稳啦！</h2>
          <p className="miss-desc">
            {resultInfo.slipped
              ? '盲盒在半空晃得太开心滑下去啦～'
              : resultInfo.bounced
                ? '礼盒在出货口边上弹回去了一点点～'
                : '爪子这次刚好擦肩而过，可以看着落点光圈或下方小地图再瞄准哦！'}
          </p>
          <p className="miss-unlimited">
            {remainingDraws != null
              ? `✨ 剩余 ${remainingDraws} 次机会`
              : '✨ 机会不限次，随时可以再来一把'}
          </p>
          <button
            className="btn macaron-primary-btn full-width"
            autoFocus={!cannotPlayAgain}
            disabled={cannotPlayAgain}
            onClick={() => {
              sound.play('click')
              playAgain()
            }}
          >
            {outOfStock ? '礼物已全部抽完' : outOfDraws ? '抓取次数已用完' : '再来一次'}
          </button>
        </div>
      )}
    </div>
  )
}
