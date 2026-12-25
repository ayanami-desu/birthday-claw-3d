import { useEffect, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { Physics } from '@react-three/rapier'
import { CLAW, PHYSICS } from '../config/gameConfig'
import { useGameStore } from '../store/gameStore'
import { refs } from '../store/refs'
import { CameraRig } from './CameraRig'
import { Claw } from './Claw'
import { GrabController } from './GrabController'
import { Machine } from './Machine'
import { MinimapRenderer } from './MinimapRenderer'
import { PerfMonitor, Stage } from './Stage'
import { Rooftop } from './Rooftop'
import { Toys, toyRegistry } from './Toys'
import { AimAssist } from './AimAssist'
import { MagicText } from './MagicText'

/** Notify the state machine once all 3D assets are loaded (Suspense resolved) */
function LoadedSignal() {
  const status = useGameStore((s) => s.status)
  const finishLoading = useGameStore((s) => s.finishLoading)
  useEffect(() => {
    if (status === 'LOADING') finishLoading()
  }, [status, finishLoading])
  return null
}

/** RESETTING: reset the claw and notify that rebuild is complete */
function ResetHandler() {
  const status = useGameStore((s) => s.status)
  const finishReset = useGameStore((s) => s.finishReset)
  useEffect(() => {
    if (status === 'RESETTING') {
      refs.clawPos.x = CLAW.homeX
      refs.clawPos.y = CLAW.restY
      refs.clawPos.z = CLAW.homeZ
      refs.closeProgress = 0
      const id = window.setTimeout(finishReset, 300)
      return () => window.clearTimeout(id)
    }
  }, [status, finishReset])
  return null
}

/** Freeze shadow map updates when the scene is idle */
function ShadowController() {
  const lastActive = useRef(performance.now())
  useFrame(({ gl }) => {
    const status = useGameStore.getState().status
    let active =
      status === 'GRABBING' || status === 'MOVING' || status === 'RESETTING' || status === 'LOADING'
    if (!active) {
      for (const body of toyRegistry.values()) {
        if (body.isKinematic()) continue
        if (!body.isSleeping()) {
          active = true
          break
        }
      }
    }
    const now = performance.now()
    if (active) lastActive.current = now
    gl.shadowMap.autoUpdate = now - lastActive.current < 2000
  })
  return null
}

export function Scene() {
  const photo = useGameStore((s) => s.photoMode)
  const quality = useGameStore((s) => s.settings.quality)
  const debug = useGameStore((s) => s.settings.debug)
  const status = useGameStore((s) => s.status)
  const resetNonce = useGameStore((s) => s.resetNonce)

  return (
    <>
      <color attach="background" args={['#2b1836']} />
      <fog attach="fog" args={['#241330', 13, 30]} />
      {/* Warm pearlescent studio lighting for the macaron cabinet */}
      <hemisphereLight args={['#fff1f6', '#4a2b52', 2.2]} />
      <directionalLight
        position={[2.5, 4.2, 2.4]}
        intensity={2.35}
        color="#fff6ee"
        castShadow={quality === 'high'}
        shadow-mapSize={[512, 512]}
        shadow-camera-left={-2}
        shadow-camera-right={2}
        shadow-camera-top={3}
        shadow-camera-bottom={-2.2}
        shadow-camera-near={1}
        shadow-camera-far={12}
      />
      <pointLight position={[0, 1.45, 0.45]} intensity={3.5} distance={6.5} color="#ffe8f2" />
      {photo ? <Stage /> : <Rooftop />}
      <PerfMonitor />
      <ShadowController />

      <Physics
        key={resetNonce}
        gravity={PHYSICS.gravity}
        paused={status === 'PAUSED' || status === 'RESETTING'}
        debug={debug}
      >
        <Machine />
        <Toys />
        <Claw />
        <GrabController />
      </Physics>

      <AimAssist />
      <MagicText />
      <LoadedSignal />
      <ResetHandler />
      <CameraRig />
      <MinimapRenderer />
    </>
  )
}
