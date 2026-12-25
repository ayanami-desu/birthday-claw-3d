import { useEffect, useRef, useState } from 'react'
import { minimapLayout } from '../game/MinimapRenderer'
import { CLAW } from '../config/gameConfig'
import { toyRegistry } from '../game/Toys'
import { remainingToys, useGameStore } from '../store/gameStore'
import { useBirthdayStore } from '../store/birthdayStore'
import { sound } from '../audio/soundManager'
import { refs } from '../store/refs'

export function HUD() {
  const status = useGameStore((s) => s.status)
  const toys = useGameStore((s) => s.toys)
  const settings = useGameStore((s) => s.settings)
  const updateSettings = useGameStore((s) => s.updateSettings)
  const shakeMachine = useGameStore((s) => s.shakeMachine)
  const restartGame = useGameStore((s) => s.restartGame)
  const slipFlash = useGameStore((s) => s.slipFlash)
  const clearSlipFlash = useGameStore((s) => s.clearSlipFlash)

  const config = useBirthdayStore((s) => s.config)
  const currentUser = useBirthdayStore((s) => s.currentUser)
  const remainingDraws = useBirthdayStore((s) => s.remainingDraws)
  const inStockGiftCount = useBirthdayStore((s) => s.inStockGiftCount)
  const setAdminOpen = useBirthdayStore((s) => s.setAdminOpen)
  const setPasscodeModalOpen = useBirthdayStore((s) => s.setPasscodeModalOpen)

  const [mm, setMap] = useState(() => minimapLayout(window.innerWidth))
  const [shakeCooling, setShakeCooling] = useState(false)
  const nextView = useRef(-1)
  const secretTap = useRef({ count: 0, lastAt: 0 })

  useEffect(() => {
    if (!shakeCooling) return
    const id = window.setTimeout(() => setShakeCooling(false), 1200)
    return () => window.clearTimeout(id)
  }, [shakeCooling])

  useEffect(() => {
    if (!slipFlash) return
    const id = window.setTimeout(clearSlipFlash, 1700)
    return () => window.clearTimeout(id)
  }, [slipFlash, clearSlipFlash])

  useEffect(() => {
    const onResize = () => setMap(minimapLayout(window.innerWidth))
    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', onResize)
    }
  }, [])

  const leftCount = remainingToys(toys)
  const isBoxFull = leftCount >= toys.length
  const prizesExhausted = inStockGiftCount === 0 || remainingDraws === 0
  const canInteract = status === 'READY' || status === 'MOVING' || status === 'UNPAID'
  const drawsLabel =
    remainingDraws === null
      ? '机会不限次'
      : remainingDraws > 0
        ? `剩余 ${remainingDraws} 次`
        : '次数已用完'

  // Secret 5-tap on the top birthday banner opens the password-gated admin panel even in Pure Mode
  const handleBannerTap = () => {
    const now = Date.now()
    if (now - secretTap.current.lastAt > 1200) {
      secretTap.current.count = 1
    } else {
      secretTap.current.count += 1
    }
    secretTap.current.lastAt = now
    if (secretTap.current.count >= 5) {
      secretTap.current.count = 0
      sound.play('click')
      setAdminOpen(true)
    }
  }

  return (
    <>
      <div className="hud-top birthday-hud-top">
        <div className="birthday-banner" onClick={handleBannerTap} title="连续轻点 5 次可进入管理后台">
          <div className="birthday-banner-title">✨ {config.machineTitle}</div>
          <div className="birthday-banner-sub">
            <span>致 {config.recipientName}</span>
            <span className="dot">·</span>
            <span>橱窗礼盒 {leftCount}</span>
            <span className="dot">·</span>
            <span>{drawsLabel}</span>
          </div>
        </div>

        <div className="hud-right">
          <button
            className="icon-btn macaron-icon-btn"
            aria-label={settings.sfx ? '静音' : '开启音效'}
            onClick={() => {
              sound.unlock()
              const next = !settings.sfx
              updateSettings({ sfx: next, music: next })
              sound.syncMusic()
              if (next) sound.play('click')
            }}
          >
            {settings.sfx ? '🔊' : '🔇'}
            <i className="btn-label">{settings.sfx ? '音效' : '静音'}</i>
          </button>

          <button
            className="icon-btn macaron-icon-btn"
            aria-label="切换视角"
            onClick={() => {
              sound.play('click')
              nextView.current = (nextView.current + 1) % 3
              refs.viewRequest = nextView.current
            }}
          >
            ◈<i className="btn-label">视角</i>
          </button>

          <button
            className="icon-btn macaron-icon-btn"
            aria-label="晃动礼盒"
            disabled={!canInteract || leftCount === 0 || shakeCooling}
            onClick={() => {
              sound.unlock()
              sound.play('close')
              sound.vibrate([30, 30, 30])
              shakeMachine()
              setShakeCooling(true)
            }}
          >
            ↔<i className="btn-label">摇晃</i>
          </button>

          <button
            className="icon-btn macaron-icon-btn"
            aria-label={isBoxFull ? '礼盒已满' : prizesExhausted ? '无可抽礼物' : '补满礼盒'}
            title={isBoxFull ? '橱窗礼盒已满，无需补盒' : prizesExhausted ? '礼物或次数已用完' : '补满橱窗礼盒'}
            disabled={!canInteract || isBoxFull || prizesExhausted}
            onClick={() => {
              if (isBoxFull || prizesExhausted) return
              sound.unlock()
              sound.play('click')
              restartGame()
            }}
          >
            ↻<i className="btn-label">补盒</i>
          </button>

          {!config.pureMode && (
            <button
              className="icon-btn macaron-icon-btn"
              data-role="passcode"
              aria-label="输入生日口令"
              onClick={() => {
                sound.play('click')
                setPasscodeModalOpen(true)
              }}
            >
              🎟️
              <i className="btn-label">口令</i>
            </button>
          )}

          {!config.pureMode && (
            <button
              className="icon-btn macaron-icon-btn"
              data-role="admin"
              aria-label={currentUser ? '我的娃娃机' : '制作我的娃娃机'}
              onClick={() => {
                sound.play('click')
                setAdminOpen(true)
              }}
            >
              {currentUser ? '👤' : '🎁'}
              <i className="btn-label">{currentUser ? '我的' : '制作'}</i>
            </button>
          )}
        </div>
      </div>

      {config.subtitle && status !== 'GRABBING' && (
        <div className="birthday-hint-pill" aria-live="polite">
          {config.subtitle}
        </div>
      )}

      {slipFlash && (
        <div className="slip-flash" role="status">
          {remainingDraws === null
            ? '哎呀微微晃掉啦～别灰心，机会不限次！'
            : '哎呀微微晃掉啦～再瞄准一点试试看！'}
        </div>
      )}

      {settings.minimap && (
        <div
          className="minimap-frame macaron-minimap"
          onPointerDown={(e) => {
            const st = useGameStore.getState()
            if (st.overlay !== 'none' || useBirthdayStore.getState().adminOpen || e.button !== 0) return
            if (st.status !== 'READY' && st.status !== 'MOVING') return
            const box = e.currentTarget.getBoundingClientRect()
            const x = ((e.clientX - box.left) / box.width - 0.5) * 2.1
            const z = ((e.clientY - box.top) / box.height - 0.5) * 2.1
            const c = Math.cos(refs.cameraAzimuth)
            const s = Math.sin(refs.cameraAzimuth)
            const wx = x * c + z * s
            const wz = z * c - x * s
            let target = { x: wx, z: wz }
            if (st.settings.aimAssist) {
              let nearest = 0.18
              for (const toy of st.toys) {
                if (toy.status !== 'inBox') continue
                const p = toyRegistry.get(toy.id)?.translation()
                if (!p) continue
                const distance = Math.hypot(p.x - wx, p.z - wz)
                if (distance < nearest) {
                  target = p
                  nearest = distance
                }
              }
            }
            refs.dropOnArrival = false
            refs.destination = {
              x: Math.max(CLAW.boundsX[0], Math.min(CLAW.boundsX[1], target.x)),
              z: Math.max(CLAW.boundsZ[0], Math.min(CLAW.boundsZ[1], target.z)),
            }
            sound.play('click')
          }}
          aria-label="俯视瞄准小地图"
          style={{ width: mm.size, height: mm.size, top: mm.top, right: mm.right }}
        >
          <span>点按瞄准</span>
        </div>
      )}
    </>
  )
}
