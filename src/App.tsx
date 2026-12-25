import { Suspense, useEffect, useState } from 'react'
import { Canvas } from '@react-three/fiber'
import { useGLTF } from '@react-three/drei'
import { extractPasscodeFromClipboard } from '../shared/passcode.js'
import { ASSETS, RENDER } from './config/gameConfig'
import { Scene } from './game/Scene'
import { useGameStore } from './store/gameStore'
import { useBirthdayStore } from './store/birthdayStore'
import { detectWebGL } from './utils/capabilities'
import { useKeyboard } from './hooks/useKeyboard'
import { sound } from './audio/soundManager'
import { HUD } from './ui/HUD'
import { Joystick } from './ui/Joystick'
import { StartButton } from './ui/StartButton'
import { LoadingScreen } from './ui/LoadingScreen'
import { ErrorScreen, UnsupportedScreen } from './ui/Modals'
import { GiftRevealModal } from './ui/GiftRevealModal'
import { AdminModal } from './ui/AdminModal'
import { PasscodeModal, isPasscodeDismissed } from './ui/PasscodeModal'
import { AccessGateModal } from './ui/AccessGateModal'
import { PerfPanel } from './ui/PerfPanel'
import { SkipButton } from './ui/SkipButton'

export default function App() {
  const status = useGameStore((s) => s.status)
  const quality = useGameStore((s) => s.settings.quality)
  const setUnsupported = useGameStore((s) => s.setUnsupported)
  const setStatus = useGameStore((s) => s.setStatus)
  const updateSettings = useGameStore((s) => s.updateSettings)
  const fatalError = useGameStore((s) => s.fatalError)
  const leftHanded = useGameStore((s) => s.settings.leftHanded)

  const machineTitle = useBirthdayStore((s) => s.config.machineTitle)
  const loaded = useBirthdayStore((s) => s.loaded)
  const fetchPublicConfig = useBirthdayStore((s) => s.fetchPublicConfig)
  const fetchCurrentUser = useBirthdayStore((s) => s.fetchCurrentUser)
  const setAdminOpen = useBirthdayStore((s) => s.setAdminOpen)

  const [canvasKey, setCanvasKey] = useState(0)

  useKeyboard()

  // BOOT: WebGL detection
  useEffect(() => {
    if (useGameStore.getState().status !== 'BOOT') return
    const { ok, reason } = detectWebGL()
    if (!ok) setUnsupported(reason ?? 'noWebgl')
    else setStatus('LOADING')
  }, [setUnsupported, setStatus])

  // Load online birthday config & sync grip/difficulty to 3D physics
  useEffect(() => {
    const syncMachine = () => {
      void fetchPublicConfig().then((cfg) => {
        updateSettings({
          language: 'zh',
          steadyGrip: cfg.steadyGrip,
          difficulty: cfg.difficulty,
        })
        void fetchCurrentUser()
      })
    }
    syncMachine()
    window.addEventListener('popstate', syncMachine)
    return () => window.removeEventListener('popstate', syncMachine)
  }, [fetchPublicConfig, fetchCurrentUser, updateSettings])

  // Auto-detect Taobao-style birthday passcode (【#SR8K92#】) via zero-permission global paste
  // Intentionally avoids navigator.clipboard.readText() / permissions.query() which can stall or freeze embedded WebViews.
  useEffect(() => {
    if (!loaded) return

    const inspectText = async (text: string) => {
      const code = extractPasscodeFromClipboard(text)
      if (!code) return
      const state = useBirthdayStore.getState()
      if (state.adminOpen || state.passcodeModalOpen) return
      if (state.machinePasscode && state.machinePasscode.toUpperCase() === code) return
      if (isPasscodeDismissed(code)) return
      if (state.detectedClipboardPasscode?.passcode === code) return

      const res = await state.lookupPasscode(code)
      if (res.ok && res.result) {
        useBirthdayStore.getState().setDetectedClipboardPasscode(res.result)
      }
    }

    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return
      }
      const text = e.clipboardData?.getData('text') || ''
      void inspectText(text)
    }

    window.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('paste', onPaste)
    }
  }, [loaded])

  // Open admin modal directly when visiting /#admin
  useEffect(() => {
    const checkHash = () => {
      if (window.location.hash === '#admin') {
        setAdminOpen(true)
      }
    }
    checkHash()
    window.addEventListener('hashchange', checkHash)
    return () => window.removeEventListener('hashchange', checkHash)
  }, [setAdminOpen])

  useEffect(() => {
    document.title = machineTitle || '生日惊喜娃娃机'
    document.documentElement.lang = 'zh-CN'
  }, [machineTitle])

  // Unlock Web Audio across all gesture types (iOS Safari, mobile touch, desktop click/keyboard)
  // Retry until AudioContext is actually running instead of giving up after a single pointerdown.
  useEffect(() => {
    const unlock = () => {
      if (!sound.isRunning()) {
        sound.unlock()
      }
    }
    const onVisibility = () => {
      if (document.hidden) sound.stopMusic()
      else sound.unlock()
    }
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'touchend', 'click', 'keydown']
    for (const ev of events) {
      window.addEventListener(ev, unlock, { capture: true, passive: true })
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      for (const ev of events) {
        window.removeEventListener(ev, unlock, { capture: true })
      }
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  const retryLoad = () => {
    try {
      useGLTF.clear(ASSETS.claw.webp)
    } catch {
      // ignore
    }
    setStatus('LOADING')
    setCanvasKey((k) => k + 1)
  }

  if (status === 'UNSUPPORTED') return <UnsupportedScreen />

  const inGame = !['BOOT', 'LOADING', 'ERROR', 'UNSUPPORTED'].includes(status)

  return (
    <div className="app-root">
      {status !== 'BOOT' && status !== 'ERROR' && (
        <Canvas
          key={canvasKey}
          className="game-canvas"
          shadows={quality === 'high' ? 'percentage' : false}
          dpr={quality === 'high' ? Math.min(window.devicePixelRatio, RENDER.maxDpr) : RENDER.lowDpr}
          camera={{
            position: [0, 1.7, RENDER.cameraRadius],
            fov: 45,
            near: 0.1,
            far: 60,
          }}
          gl={{ toneMappingExposure: 1.32, powerPreference: 'high-performance', stencil: false }}
          onCreated={({ gl }) => {
            gl.domElement.addEventListener('webglcontextlost', (e) => {
              e.preventDefault()
              fatalError('contextLost')
            })
          }}
        >
          <Suspense fallback={null}>
            <Scene />
          </Suspense>
        </Canvas>
      )}

      {inGame && (
        <div className={`ui-layer${leftHanded ? ' swap-hands' : ''}`}>
          <HUD />
          <Joystick />
          <StartButton />
          <SkipButton />
          <PerfPanel />
        </div>
      )}

      <LoadingScreen onRetry={retryLoad} />
      {status === 'ERROR' && <ErrorScreen />}
      {status === 'RESULT' && <GiftRevealModal />}
      <AccessGateModal />
      <PasscodeModal />
      <AdminModal />
    </div>
  )
}
