import { useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { RigidBody, CuboidCollider } from '@react-three/rapier'
import * as THREE from 'three'
import { PHYSICS } from '../config/gameConfig'
import { refs } from '../store/refs'
import { useGameStore } from '../store/gameStore'
import { PuppyCabinet } from './PuppyCabinet'

const W = PHYSICS
export const COIN_SLOT = { x: -0.21, y: -0.655, z: 1.39 }

/** Cabinet model + static colliders + interactive 3D macaron joystick & grab button */
export function Machine() {
  const hand = useRef<THREE.Group>(null)
  const btn = useRef<THREE.Mesh>(null)

  useFrame((_, delta) => {
    const damp = 1 - Math.exp(-12 * delta)
    // Control panel joystick tilts smoothly toward the movement direction
    if (hand.current) {
      const targetX = refs.moveVec.z * 0.42
      const targetZ = -refs.moveVec.x * 0.42
      hand.current.rotation.x += (targetX - hand.current.rotation.x) * damp
      hand.current.rotation.z += (targetZ - hand.current.rotation.z) * damp
    }
    // Peach-pink grab button depresses when descent begins
    if (btn.current) {
      const grabbing = useGameStore.getState().status === 'GRABBING'
      const sinceDescend = performance.now() - refs.phaseStart
      const pressed = grabbing && refs.grabPhase === 'descend' && sinceDescend < 350
      const targetY = -0.121 - (pressed ? 0.036 : 0)
      btn.current.position.y += (targetY - btn.current.position.y) * damp
    }
  })

  const wallH = (W.wallTop - W.floorY) / 2
  const wallCY = W.floorY + wallH
  const holeCX = (W.hole.minX + W.hole.maxX) / 2
  const holeW = (W.hole.maxX - W.hole.minX) / 2
  const chuteWallH = (W.guardWallTop - W.chuteFloorY) / 2
  const chuteWallCY = (W.guardWallTop + W.chuteFloorY) / 2

  return (
    <>
      {/* 3D Pearlescent Arcade Joystick */}
      <group ref={hand} position={[-0.68, -0.17, 1.18]}>
        <mesh position-y={0.102}>
          <cylinderGeometry args={[0.032, 0.046, 0.22, 16]} />
          <meshStandardMaterial color="#e9beae" metalness={0.55} roughness={0.25} />
        </mesh>
        <mesh position-y={0.238}>
          <sphereGeometry args={[0.108, 24, 16]} />
          <meshStandardMaterial color="#ff7ea8" roughness={0.16} metalness={0.12} />
        </mesh>
      </group>

      {/* 3D Glossy Peach-Pink Grab Button */}
      <mesh ref={btn} position={[-0.2, -0.121, 1.18]}>
        <cylinderGeometry args={[0.125, 0.132, 0.094, 32]} />
        <meshStandardMaterial
          color="#ff8fab"
          emissive="#ff6b9d"
          emissiveIntensity={0.25}
          roughness={0.18}
          metalness={0.1}
        />
      </mesh>

      <PuppyCabinet />

      {/* Champagne rose-gold decorative plate (replaces coin slot for unlimited free play) */}
      <mesh position={[COIN_SLOT.x, COIN_SLOT.y, COIN_SLOT.z]}>
        <boxGeometry args={[0.14, 0.22, 0.014]} />
        <meshStandardMaterial color="#e9beae" metalness={0.6} roughness={0.28} />
      </mesh>
      <mesh position={[COIN_SLOT.x, COIN_SLOT.y, COIN_SLOT.z + 0.009]}>
        <circleGeometry args={[0.042, 20]} />
        <meshBasicMaterial color="#ff85b3" toneMapped={false} />
      </mesh>

      <RigidBody type="fixed" colliders={false}>
        {/* Floor: three panels avoiding the exit hole */}
        <CuboidCollider
          args={[W.wallX, 0.05, (W.hole.minZ - W.wallZBack) / 2]}
          position={[0, W.floorY - 0.05, (W.hole.minZ + W.wallZBack) / 2]}
        />
        <CuboidCollider
          args={[(W.hole.minX + W.wallX) / 2, 0.05, (W.wallZFront - W.hole.minZ) / 2]}
          position={[(W.hole.minX - W.wallX) / 2, W.floorY - 0.05, (W.wallZFront + W.hole.minZ) / 2]}
        />
        <CuboidCollider
          args={[(W.wallX - W.hole.maxX) / 2, 0.05, (W.wallZFront - W.hole.minZ) / 2]}
          position={[(W.wallX + W.hole.maxX) / 2, W.floorY - 0.05, (W.wallZFront + W.hole.minZ) / 2]}
        />
        {/* Four walls */}
        <CuboidCollider args={[0.05, wallH, (W.wallZFront - W.wallZBack) / 2]} position={[-W.wallX - 0.05, wallCY, 0]} />
        <CuboidCollider args={[0.05, wallH, (W.wallZFront - W.wallZBack) / 2]} position={[W.wallX + 0.05, wallCY, 0]} />
        <CuboidCollider args={[W.wallX + 0.1, wallH, 0.05]} position={[0, wallCY, W.wallZBack - 0.05]} />
        <CuboidCollider args={[W.wallX + 0.1, wallH, 0.05]} position={[0, wallCY, W.wallZFront + 0.05]} />
        {/* Exit chute */}
        <CuboidCollider
          args={[holeW + 0.06, 0.03, (0.93 - W.hole.minZ) / 2 + 0.06]}
          position={[holeCX, W.chuteFloorY - 0.03, (0.93 + W.hole.minZ) / 2]}
        />
        <CuboidCollider
          args={[0.03, chuteWallH, (0.93 - W.hole.minZ) / 2]}
          position={[W.hole.minX - 0.03, chuteWallCY, (0.93 + W.hole.minZ) / 2]}
        />
        <CuboidCollider
          args={[0.03, chuteWallH, (0.93 - W.hole.minZ) / 2]}
          position={[W.hole.maxX + 0.03, chuteWallCY, (0.93 + W.hole.minZ) / 2]}
        />
        <CuboidCollider args={[holeW, chuteWallH, 0.03]} position={[holeCX, chuteWallCY, W.hole.minZ - 0.03]} />
        <CuboidCollider args={[holeW, chuteWallH, 0.03]} position={[holeCX, chuteWallCY, 0.96]} />
      </RigidBody>
    </>
  )
}
