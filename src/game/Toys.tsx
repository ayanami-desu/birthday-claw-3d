import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { BallCollider, RigidBody, type RapierRigidBody } from '@react-three/rapier'
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { ASSETS, PHYSICS, TOY, TOY_TYPE_MAP, type ToyTypeKey } from '../config/gameConfig'
import { toyBodies, useGameStore } from '../store/gameStore'
import { useBirthdayStore } from '../store/birthdayStore'

export function dogModelUrl(): string {
  return ASSETS.claw.webp
}

/** Grab controller manipulates toy rigid bodies directly through this registry */
export const toyRegistry = new Map<number, RapierRigidBody>()
/** Per-toy visual scale driven by the collect animation; consumed by ToyInstances */
const toyScale = new Map<number, number>()

const COLLECT_DELAY = 1500
const COLLECT_DURATION = 800

const MACARON_PALETTE = ['#ffafcc', '#ffe599', '#a8e6cf', '#a2d2ff', '#d8bbff', '#ffc8a2']

const _p = new THREE.Vector3()
const _q = new THREE.Quaternion()
const _s = new THREE.Vector3()
const _base = new THREE.Matrix4()
const _zero = new THREE.Matrix4().makeScale(0, 0, 0)
const _c = new THREE.Color()

/** Physics + game logic only; rendering is done by ToyInstances in batched instanced passes */
function ToyBody({ id, spawn, type }: { id: number; spawn: [number, number]; type: ToyTypeKey }) {
  const def = TOY_TYPE_MAP[type]
  const status = useGameStore((s) => s.toys.find((t) => t.id === id)?.status)
  const [gone, setGone] = useState(false)
  const bodyRef = useRef<RapierRigidBody | null>(null)
  const collect = useRef<{ start: number; fromY: number } | null>(null)

  useEffect(() => {
    toyScale.set(id, 1)
    return () => {
      toyScale.delete(id)
    }
  }, [id])

  useEffect(() => {
    if (status !== 'out') return
    const timer = window.setTimeout(() => {
      const body = bodyRef.current
      if (!body) return
      body.setBodyType(2, true) // KinematicPositionBased
      collect.current = { start: performance.now(), fromY: body.translation().y }
    }, COLLECT_DELAY)
    return () => window.clearTimeout(timer)
  }, [status])

  useFrame(() => {
    const c = collect.current
    const body = bodyRef.current
    if (!c || !body || gone) return
    const t = (performance.now() - c.start) / COLLECT_DURATION
    if (t >= 1) {
      for (let i = 0; i < body.numColliders(); i++) {
        const collider = body.collider(i)
        collider.setSensor(true)
        collider.setCollisionGroups(0)
      }
      body.wakeUp()
      body.setNextKinematicTranslation({ x: 30 + id * 2, y: -60, z: 30 })
      toyScale.set(id, 0)
      setGone(true)
      return
    }
    body.wakeUp()
    const pos = body.translation()
    body.setNextKinematicTranslation({
      x: pos.x,
      y: c.fromY + t * 0.45,
      z: pos.z,
    })
    toyScale.set(id, Math.max(0.01, 1 - t * t))
  })

  return (
    <RigidBody
      ref={(body) => {
        if (!body) return
        bodyRef.current = body
        toyRegistry.set(id, body)
        toyBodies.set(id, body)
        return () => {
          bodyRef.current = null
          toyRegistry.delete(id)
          toyBodies.delete(id)
        }
      }}
      colliders={false}
      position={[spawn[0], PHYSICS.floorY + TOY.radius + 0.35 + (id % 5) * 0.16, spawn[1]]}
      userData={{ toyId: id }}
      linearDamping={0.4}
      angularDamping={0.6}
    >
      <BallCollider args={[TOY.radius * def.scale]} density={def.density} />
    </RigidBody>
  )
}

/**
 * Procedural 3D Macaron Gashapon Capsules (even ids) & Satin-Ribbon Gift Boxes (odd ids),
 * rendered with InstancedMesh for silky mobile 60fps performance and zero external model dependencies.
 * When showGiftPreviewIn3D is enabled and previewImageUrls are available, capsules/boxes become
 * translucent crystal-showcase shells displaying floating circular photo medallions inside.
 */
function ToyInstances({ ids }: { ids: number[] }) {
  const boxColors = useBirthdayStore((s) => s.boxColors)
  const showGiftPreviewIn3D = useBirthdayStore((s) => s.config.showGiftPreviewIn3D)
  const rawPreviewUrls = useBirthdayStore((s) => s.previewImageUrls)

  const previewUrlsKey = showGiftPreviewIn3D && Array.isArray(rawPreviewUrls)
    ? rawPreviewUrls.filter(Boolean).join('\n')
    : ''
  const previewUrls = useMemo(
    () => (previewUrlsKey ? previewUrlsKey.split('\n') : []),
    [previewUrlsKey],
  )
  const showPreview = showGiftPreviewIn3D && previewUrls.length > 0

  const geometries = useMemo(() => {
    // 1. Gashapon Capsule geometries
    const capBottom = new THREE.SphereGeometry(0.168, 22, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2)
    const capTop = new THREE.SphereGeometry(0.168, 22, 12, 0, Math.PI * 2, 0, Math.PI / 2)
    const capSeam = new THREE.TorusGeometry(0.166, 0.011, 8, 26)
    capSeam.rotateX(Math.PI / 2)
    const capStar = new THREE.OctahedronGeometry(0.058, 0)
    capStar.translate(0, 0.025, 0)

    // 2. Satin-Ribbon Gift Box geometries
    const giftCube = new RoundedBoxGeometry(0.242, 0.242, 0.242, 3, 0.032)

    const ribbonParts: THREE.BufferGeometry[] = []
    const r1 = new THREE.BoxGeometry(0.254, 0.252, 0.044).toNonIndexed()
    const r2 = new THREE.BoxGeometry(0.044, 0.252, 0.254).toNonIndexed()
    const bowL = new THREE.TorusGeometry(0.042, 0.014, 8, 16)
      .rotateY(Math.PI / 5)
      .rotateZ(0.42)
      .translate(-0.038, 0.15, 0)
      .toNonIndexed()
    const bowR = new THREE.TorusGeometry(0.042, 0.014, 8, 16)
      .rotateY(-Math.PI / 5)
      .rotateZ(-0.42)
      .translate(0.038, 0.15, 0)
      .toNonIndexed()
    const knot = new THREE.SphereGeometry(0.022, 10, 8).translate(0, 0.136, 0).toNonIndexed()
    ribbonParts.push(r1, r2, bowL, bowR, knot)
    const giftRibbon = mergeGeometries(ribbonParts)

    // 3. Inner 3D photo medallion card + champagne-gold bezel ring
    const medallionGeo = new THREE.CircleGeometry(0.092, 24)
    const medallionRimGeo = new THREE.RingGeometry(0.09, 0.104, 24)

    return {
      capBottom,
      capTop,
      capSeam,
      capStar,
      giftCube,
      giftRibbon,
      medallionGeo,
      medallionRimGeo,
    }
  }, [])

  useEffect(() => {
    return () => {
      Object.values(geometries).forEach((g) => g.dispose())
    }
  }, [geometries])

  // Load and cache THREE.Textures for preview medallions; dispose cleanly on change/unmount
  const [medallionMaterials, setMedallionMaterials] = useState<THREE.MeshBasicMaterial[]>([])

  useEffect(() => {
    if (!showPreview) {
      setMedallionMaterials([])
      return
    }

    let cancelled = false
    const loader = new THREE.TextureLoader()
    loader.setCrossOrigin('anonymous')

    const loadedTextures: THREE.Texture[] = []
    const materials: THREE.MeshBasicMaterial[] = previewUrls.map((url) => {
      const mat = new THREE.MeshBasicMaterial({
        color: '#ffffff',
        side: THREE.DoubleSide,
        toneMapped: false,
        transparent: true,
        opacity: 0,
      })
      loader.load(
        url,
        (tex) => {
          if (cancelled) {
            tex.dispose()
            return
          }
          tex.colorSpace = THREE.SRGBColorSpace
          tex.needsUpdate = true
          loadedTextures.push(tex)
          mat.map = tex
          mat.opacity = 1
          mat.needsUpdate = true
        },
        undefined,
        () => {
          // Graceful no-op if a preview URL fails to load
        },
      )
      return mat
    })

    setMedallionMaterials(materials)

    return () => {
      cancelled = true
      for (const tex of loadedTextures) {
        tex.dispose()
      }
      for (const mat of materials) {
        mat.map?.dispose()
        mat.dispose()
      }
    }
  }, [showPreview, previewUrls])

  const capBottomRef = useRef<THREE.InstancedMesh>(null)
  const capTopRef = useRef<THREE.InstancedMesh>(null)
  const capSeamRef = useRef<THREE.InstancedMesh>(null)
  const capStarRef = useRef<THREE.InstancedMesh>(null)
  const giftCubeRef = useRef<THREE.InstancedMesh>(null)
  const giftRibbonRef = useRef<THREE.InstancedMesh>(null)
  const medallionRimRef = useRef<THREE.InstancedMesh>(null)
  const medallionMeshRefs = useRef<Array<THREE.Mesh | null>>([])

  const matrixState = useRef({ initialized: [] as boolean[], hasBody: [] as boolean[], scale: [] as number[] })

  useEffect(() => {
    matrixState.current = { initialized: [], hasBody: [], scale: [] }
  }, [ids, showPreview, medallionMaterials])

  // Apply macaron palette colors to capsules and gift boxes
  useEffect(() => {
    const palette = boxColors.length > 0 ? boxColors : MACARON_PALETTE
    const targets = [capBottomRef.current, giftCubeRef.current]
    for (const im of targets) {
      if (!im) continue
      for (let i = 0; i < ids.length; i++) {
        im.setColorAt(i, _c.set(palette[i % palette.length]))
      }
      if (im.instanceColor) im.instanceColor.needsUpdate = true
    }
    if (giftRibbonRef.current) {
      const ribbonTints = ['#fff0e6', '#ffd2e4', '#ffe9b0', '#e6f6ff']
      for (let i = 0; i < ids.length; i++) {
        giftRibbonRef.current.setColorAt(i, _c.set(ribbonTints[i % ribbonTints.length]))
      }
      if (giftRibbonRef.current.instanceColor) giftRibbonRef.current.instanceColor.needsUpdate = true
    }
  }, [ids, boxColors, showPreview])

  useFrame(() => {
    const toys = useGameStore.getState().toys
    const cache = matrixState.current
    let changed = false

    for (let i = 0; i < ids.length; i++) {
      const id = ids[i]
      const body = toyRegistry.get(id)
      const sc = toyScale.get(id) ?? 1
      const hasBody = Boolean(body)
      if (
        cache.initialized[i] &&
        cache.hasBody[i] === hasBody &&
        cache.scale[i] === sc &&
        (!body || body.isSleeping())
      ) {
        continue
      }

      const visible = Boolean(body && sc > 0.001)
      if (visible && body) {
        const t = body.translation()
        const r = body.rotation()
        _p.set(t.x, t.y, t.z)
        _q.set(r.x, r.y, r.z, r.w)
        _s.setScalar(sc * TOY_TYPE_MAP[toys[i]?.type ?? 'shiba'].scale)
        _base.compose(_p, _q, _s)
      }

      const isCapsule = id % 2 === 0
      const capMat = visible && isCapsule ? _base : _zero
      const boxMat = visible && !isCapsule ? _base : _zero

      capBottomRef.current?.setMatrixAt(i, capMat)
      capTopRef.current?.setMatrixAt(i, capMat)
      capSeamRef.current?.setMatrixAt(i, capMat)
      capStarRef.current?.setMatrixAt(i, showPreview ? _zero : capMat)
      giftCubeRef.current?.setMatrixAt(i, boxMat)
      giftRibbonRef.current?.setMatrixAt(i, boxMat)

      if (showPreview) {
        medallionRimRef.current?.setMatrixAt(i, visible ? _base : _zero)
        const medallionMesh = medallionMeshRefs.current[i]
        if (medallionMesh) {
          medallionMesh.visible = visible
          if (visible) {
            medallionMesh.matrix.copy(_base)
          }
        }
      }

      cache.initialized[i] = true
      cache.hasBody[i] = hasBody
      cache.scale[i] = sc
      changed = true
    }

    if (changed) {
      for (const im of [
        capBottomRef.current,
        capTopRef.current,
        capSeamRef.current,
        capStarRef.current,
        giftCubeRef.current,
        giftRibbonRef.current,
        medallionRimRef.current,
      ]) {
        if (im) im.instanceMatrix.needsUpdate = true
      }
    }
  })

  return (
    <>
      {/* Gashapon pastel bottom shell (opaque in blind-box mode, crystal-tinted in 3D preview mode) */}
      <instancedMesh
        ref={capBottomRef}
        args={[geometries.capBottom, undefined, ids.length]}
        castShadow={!showPreview}
        frustumCulled={false}
        renderOrder={showPreview ? 1 : 0}
      >
        {showPreview ? (
          <meshPhysicalMaterial
            key="cap-crystal"
            transparent
            opacity={0.38}
            roughness={0.08}
            metalness={0.05}
            depthWrite={false}
          />
        ) : (
          <meshStandardMaterial key="cap-opaque" roughness={0.22} metalness={0.08} />
        )}
      </instancedMesh>
      {/* Gashapon champagne-gold seam ring */}
      <instancedMesh
        ref={capSeamRef}
        args={[geometries.capSeam, undefined, ids.length]}
        frustumCulled={false}
      >
        <meshStandardMaterial color="#f0c987" roughness={0.25} metalness={0.65} />
      </instancedMesh>
      {/* Gashapon inner glowing surprise star (hidden when photo medallions are active) */}
      <instancedMesh
        ref={capStarRef}
        args={[geometries.capStar, undefined, ids.length]}
        frustumCulled={false}
      >
        <meshBasicMaterial color="#ffe999" toneMapped={false} />
      </instancedMesh>
      {/* Gashapon translucent crystal upper dome */}
      <instancedMesh
        ref={capTopRef}
        args={[geometries.capTop, undefined, ids.length]}
        frustumCulled={false}
        renderOrder={1}
      >
        <meshPhysicalMaterial
          color="#fff7fb"
          transparent
          opacity={showPreview ? 0.32 : 0.44}
          roughness={0.08}
          metalness={0.05}
          depthWrite={false}
        />
      </instancedMesh>

      {/* Pastel Gift Box body (opaque in blind-box mode, crystal-showcase in 3D preview mode) */}
      <instancedMesh
        ref={giftCubeRef}
        args={[geometries.giftCube, undefined, ids.length]}
        castShadow={!showPreview}
        frustumCulled={false}
        renderOrder={showPreview ? 1 : 0}
      >
        {showPreview ? (
          <meshPhysicalMaterial
            key="box-crystal"
            transparent
            opacity={0.34}
            roughness={0.08}
            metalness={0.05}
            depthWrite={false}
          />
        ) : (
          <meshStandardMaterial key="box-opaque" roughness={0.3} metalness={0.06} />
        )}
      </instancedMesh>
      {/* Satin Ribbon & Bow */}
      <instancedMesh
        ref={giftRibbonRef}
        args={[geometries.giftRibbon, undefined, ids.length]}
        castShadow
        frustumCulled={false}
      >
        <meshStandardMaterial roughness={0.24} metalness={0.35} />
      </instancedMesh>

      {/* Inner photo medallions & champagne-gold frames (only mounted when 3D preview is enabled) */}
      {showPreview && medallionMaterials.length > 0 && (
        <>
          <instancedMesh
            ref={medallionRimRef}
            args={[geometries.medallionRimGeo, undefined, ids.length]}
            frustumCulled={false}
          >
            <meshBasicMaterial color="#f0c987" side={THREE.DoubleSide} toneMapped={false} />
          </instancedMesh>
          {ids.map((id, i) => (
            <mesh
              key={id}
              ref={(el) => {
                medallionMeshRefs.current[i] = el
              }}
              geometry={geometries.medallionGeo}
              material={medallionMaterials[i % medallionMaterials.length]}
              matrixAutoUpdate={false}
              frustumCulled={false}
            />
          ))}
        </>
      )}
    </>
  )
}

export function Toys() {
  const toys = useGameStore((s) => s.toys)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ids = useMemo(() => toys.map((t) => t.id), [toys.length])
  return (
    <>
      {toys.map((t) => (
        <ToyBody key={t.id} id={t.id} spawn={t.spawn} type={t.type} />
      ))}
      <ToyInstances ids={ids} />
    </>
  )
}
