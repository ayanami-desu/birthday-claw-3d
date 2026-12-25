import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { refs } from '../store/refs'
import { useBirthdayStore } from '../store/birthdayStore'
import { prefersReducedMotion } from '../utils/capabilities'
import { CabinetGlass } from './CabinetGlass'

// Pearlescent Macaron & Champagne Rose-Gold palette
const pearlCream = '#fff7f2'
const strawberry = '#ffb6c8'
const champagne = '#e9beae'
const twilight = '#46294a'
const mintSoft = '#b8eedc'
const peachGlow = '#ffd1dc'

/** Bake the pearlescent macaron cabinet shell into a single vertex-colored mesh. */
function sculptShell() {
  const parts: THREE.BufferGeometry[] = []
  function add(g: THREE.BufferGeometry, tint: string, x: number, y: number, z: number, angle = 0) {
    const color = new THREE.Color(tint)
    const attr = new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3)
    for (let i = 0; i < attr.count; i++) attr.setXYZ(i, color.r, color.g, color.b)
    g.setAttribute('color', attr)
    parts.push(g.rotateZ(angle).translate(x, y, z))
  }
  const box = (
    color: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    r: number,
    angle = 0,
  ) => add(new RoundedBoxGeometry(w, h, d, 3, r), color, x, y, z, angle)

  const oval = (
    color: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    angle = 0,
  ) => add(new THREE.SphereGeometry(1, 24, 14).scale(w, h, d).toNonIndexed(), color, x, y, z, angle)

  // Upper crown & cornice
  box(strawberry, 0, 1.963, 0, 2.08, 0.16, 2.02, 0.07)
  box(champagne, 0, 1.878, 0, 2.0, 0.078, 1.97, 0.03)
  box(pearlCream, 0, 1.788, -0.902, 1.85, 0.14, 0.09, 0.034)

  // Four corner pillars with rose-gold collars
  for (const x of [-0.924, 0.924]) {
    for (const z of [-0.91, 0.91]) {
      box(pearlCream, x, 0.85, z, 0.115, 2.08, 0.115, 0.052)
      box(champagne, x, 0.002, z, 0.15, 0.24, 0.15, 0.046)
    }
  }

  // Lower arcade console base
  box(strawberry, 0, -1.09, 0, 2.04, 1.04, 2.04, 0.16)
  box(champagne, 0, -1.47, 0, 2.09, 0.24, 2.1, 0.105)
  box(peachGlow, 0, -0.97, 1.01, 1.82, 0.68, 0.13, 0.065)

  // Control console housing (left side)
  box(pearlCream, -0.431, -0.94, 1.18, 1.09, 1.25, 0.36, 0.13)
  box(strawberry, -0.427, -0.96, 1.365, 0.895, 1.03, 0.025, 0.012)
  for (const x of [-0.2, -0.68]) oval(twilight, x, -0.166, 1.18, 0.153, 0.043, 0.153)
  box(champagne, -0.436, -0.26, 1.096, 1.18, 0.175, 0.61, 0.085)
  box(pearlCream, -0.44, -0.35, 1.12, 1.16, 0.092, 0.54, 0.04)

  // Interior playfield deck & chute surround (preserving exact collider geometry)
  box(pearlCream, -0.44, -0.36, -0.017, 1.115, 0.49, 1.87, 0.063)
  box(pearlCream, 0.47, -0.36, -0.27, 0.98, 0.49, 1.28, 0.04)
  box(pearlCream, 0.905, -0.36, 0.66, 0.16, 0.49, 0.69, 0.045)
  box(twilight, 0.49, -0.608, 0.685, 0.74, 0.055, 0.61, 0.02)

  // Soft pastel playfield floor mat
  box(mintSoft, 0, -0.101, -0.26, 1.78, 0.044, 1.27, 0.018)
  box(mintSoft, -0.37, -0.101, 0.614, 1.046, 0.044, 0.5, 0.018)

  // Front chute bezel in champagne rose-gold
  for (const x of [0.114, 0.856]) box(champagne, x, -0.366, 0.957, 0.09, 0.51, 0.1, 0.04)
  box(champagne, 0.482, -0.625, 0.966, 0.83, 0.077, 0.077, 0.033)

  // Decorative speaker vents & jewel lights on front panel
  for (let i = 0; i < 5; i++) {
    box(twilight, -0.708 + 0.051 * i, -0.679, 1.38, 0.024, 0.181, 0.018, 0.009, 0.18)
  }
  box(twilight, -0.432, -1.16, 1.381, 0.62, 0.23, 0.028, 0.014)
  for (let i = 0; i < 5; i++) {
    oval(i % 2 ? '#ffe599' : '#ff85b3', -0.669 + 0.12 * i, -1.16, 1.39, 0.037, 0.037, 0.023)
  }

  // Cute glossy gift badge accent on lower right front
  oval(pearlCream, 0.53, -1.041, 1.09, 0.143, 0.107, 0.031)
  for (const s of [-1, 1]) {
    oval(champagne, 0.53 + s * 0.145, -0.94, 1.09, 0.045, 0.052, 0.025, -s * 0.48)
  }

  return mergeGeometries(parts)
}

/** Draw the pearlescent top marquee banner texture dynamically from admin config */
function createMarqueeTexture(title: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 320
  const ctx = canvas.getContext('2d')!

  // Pearlescent cream-blush gradient
  const bg = ctx.createLinearGradient(0, 0, 0, 320)
  bg.addColorStop(0, '#fffaf7')
  bg.addColorStop(0.5, '#fff0ec')
  bg.addColorStop(1, '#ffe4e8')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, 1024, 320)

  // Inner champagne rose-gold border with soft neon pink glow
  ctx.save()
  ctx.strokeStyle = '#ff9ec2'
  ctx.lineWidth = 10
  ctx.shadowColor = '#ff85b3'
  ctx.shadowBlur = 24
  ctx.strokeRect(22, 22, 980, 276)
  ctx.restore()

  ctx.strokeStyle = '#e6b8a2'
  ctx.lineWidth = 4
  ctx.strokeRect(32, 32, 960, 256)

  // Sparkle stars on left & right
  const drawStar = (cx: number, cy: number, r: number, color: string) => {
    ctx.save()
    ctx.fillStyle = color
    ctx.beginPath()
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4
      const rad = i % 2 === 0 ? r : r * 0.36
      const px = cx + Math.cos(a) * rad
      const py = cy + Math.sin(a) * rad
      if (i === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }
  drawStar(105, 160, 24, '#ff92b8')
  drawStar(145, 118, 12, '#f0c987')
  drawStar(919, 160, 24, '#ff92b8')
  drawStar(879, 202, 12, '#f0c987')

  // Title text with metallic rose-plum finish
  const cleanTitle = (title || '生日惊喜娃娃机').slice(0, 14)
  const fontSize = cleanTitle.length > 9 ? 76 : 96
  ctx.font = `700 ${fontSize}px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  ctx.save()
  ctx.shadowColor = 'rgba(210, 120, 145, 0.35)'
  ctx.shadowBlur = 12
  ctx.shadowOffsetY = 5
  const textGrad = ctx.createLinearGradient(0, 95, 0, 235)
  textGrad.addColorStop(0, '#c98882')
  textGrad.addColorStop(0.5, '#9d5866')
  textGrad.addColorStop(1, '#c78c82')
  ctx.fillStyle = textGrad
  ctx.fillText(cleanTitle, 512, 164)
  ctx.restore()

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

/** Draw the velvety twilight-berry starlit back wall inside the showcase chamber */
function createBackwallTexture(recipientName: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 768
  canvas.height = 896
  const ctx = canvas.getContext('2d')!

  // Deep velvety twilight-berry gradient (high contrast behind glossy pastel gifts)
  const grad = ctx.createRadialGradient(384, 340, 40, 384, 460, 560)
  grad.addColorStop(0, '#6e3f6e')
  grad.addColorStop(0.52, '#4c2c52')
  grad.addColorStop(1, '#311a38')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 768, 896)

  // Soft warm spotlight halo behind the claw
  const halo = ctx.createRadialGradient(384, 300, 10, 384, 300, 290)
  halo.addColorStop(0, 'rgba(255, 224, 240, 0.24)')
  halo.addColorStop(0.6, 'rgba(255, 175, 204, 0.08)')
  halo.addColorStop(1, 'rgba(0, 0, 0, 0)')
  ctx.fillStyle = halo
  ctx.fillRect(0, 0, 768, 896)

  // Patterned warm-white glowing stars (inspired by the reference layout)
  const drawFiveStar = (cx: number, cy: number, r: number, alpha: number) => {
    ctx.save()
    ctx.translate(cx, cy)
    ctx.fillStyle = `rgba(255, 245, 228, ${alpha})`
    ctx.shadowColor = 'rgba(255, 235, 205, 0.7)'
    ctx.shadowBlur = 14
    ctx.beginPath()
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5
      const rad = i % 2 === 0 ? r : r * 0.45
      const x = Math.cos(a) * rad
      const y = Math.sin(a) * rad
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }

  for (let row = 0; row < 8; row++) {
    const cols = row % 2 === 0 ? 5 : 4
    const y = 90 + row * 98
    const startX = row % 2 === 0 ? 96 : 168
    for (let col = 0; col < cols; col++) {
      const x = startX + col * 144
      const dist = Math.hypot(x - 384, y - 340)
      const alpha = Math.max(0.28, 0.88 - dist / 620)
      drawFiveStar(x, y, 22, alpha)
    }
  }

  // Crisp glowing birthday greeting in upper chamber
  ctx.save()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.shadowColor = 'rgba(255, 145, 190, 0.75)'
  ctx.shadowBlur = 22
  ctx.fillStyle = '#fff9f5'
  ctx.font = '700 58px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
  const line1 = recipientName && recipientName !== '亲爱的寿星' ? `祝 ${recipientName.slice(0, 8)} 生日快乐` : '祝你生日快乐'
  ctx.fillText(line1, 384, 152)

  ctx.font = '600 36px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
  ctx.fillStyle = '#ffe5f0'
  ctx.fillText('推动摇杆 · 抓取专属惊喜', 384, 218)
  ctx.restore()

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

export function PuppyCabinet() {
  const machineTitle = useBirthdayStore((s) => s.config.machineTitle)
  const recipientName = useBirthdayStore((s) => s.config.recipientName)

  const shell = useMemo(() => sculptShell(), [])
  const marqueeTex = useMemo(() => createMarqueeTexture(machineTitle), [machineTitle])
  const backwallTex = useMemo(() => createBackwallTexture(recipientName), [recipientName])

  useEffect(() => () => marqueeTex.dispose(), [marqueeTex])
  useEffect(() => () => backwallTex.dispose(), [backwallTex])

  const marqueeRef = useRef<THREE.Group>(null)
  useFrame(({ clock }) => {
    if (!marqueeRef.current || prefersReducedMotion()) return
    const t = clock.elapsedTime
    const age = (performance.now() - refs.successPulseAt) / 1000
    const hop = refs.successPulseAt && age < 1 ? Math.sin(age * Math.PI) ** 2 * 0.08 : 0
    marqueeRef.current.position.y = 2.34 + Math.sin(t * 2.2) * 0.008 + hop
  })

  return (
    <>
      <StarShower />

      {/* Main pearlescent macaron cabinet shell */}
      <mesh geometry={shell} receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.36} metalness={0.08} />
      </mesh>

      {/* Top Pearlescent & Rose-Gold Neon Marquee Header */}
      <group ref={marqueeRef} position={[0, 2.34, 0]}>
        <mesh castShadow>
          <boxGeometry args={[2.06, 0.56, 1.98]} />
          <meshStandardMaterial color="#f2cfc1" roughness={0.28} metalness={0.35} />
        </mesh>
        {/* Front illuminated title plate */}
        <mesh position={[0, 0, 0.996]}>
          <planeGeometry args={[1.92, 0.46]} />
          <meshBasicMaterial map={marqueeTex} toneMapped={false} />
        </mesh>
        {/* Back illuminated title plate (for orbiting around) */}
        <mesh position={[0, 0, -0.996]} rotation-y={Math.PI}>
          <planeGeometry args={[1.92, 0.46]} />
          <meshBasicMaterial map={marqueeTex} toneMapped={false} />
        </mesh>
        {/* Top sakura-pink neon trim bars */}
        <mesh position={[0, 0.285, 0.99]}>
          <boxGeometry args={[2.04, 0.028, 0.028]} />
          <meshBasicMaterial color="#ff9ec7" toneMapped={false} />
        </mesh>
        <mesh position={[0, -0.285, 0.99]}>
          <boxGeometry args={[2.04, 0.028, 0.028]} />
          <meshBasicMaterial color="#ff9ec7" toneMapped={false} />
        </mesh>
      </group>

      {/* Velvety twilight-berry starlit interior back wall */}
      <mesh position={[0, 0.9, -0.84]}>
        <planeGeometry args={[1.74, 1.96]} />
        <meshBasicMaterial map={backwallTex} toneMapped={false} />
      </mesh>

      {/* Dual-color Sakura Pink & Ice Blue Neon Light Tubes inside the 4 glass corners */}
      {[
        [-0.84, -0.83, '#ff85b3'],
        [0.84, -0.83, '#a6e3ff'],
        [-0.84, 0.83, '#a6e3ff'],
        [0.84, 0.83, '#ff85b3'],
      ].map(([x, z, color], idx) => (
        <mesh key={idx} position={[x as number, 0.88, z as number]}>
          <cylinderGeometry args={[0.018, 0.018, 1.9, 12]} />
          <meshBasicMaterial color={color as string} toneMapped={false} />
        </mesh>
      ))}

      {/* Subtle neon under-glow rim along the bottom showcase glass */}
      <mesh position={[0, -0.06, 0.86]}>
        <boxGeometry args={[1.72, 0.02, 0.02]} />
        <meshBasicMaterial color="#ff9ec7" toneMapped={false} />
      </mesh>

      <CabinetGlass />

      {/* Illuminated pastel prize chute glow */}
      <mesh position={[0.49, 0.16, 0.644]}>
        <boxGeometry args={[0.658, 0.55, 0.535]} />
        <meshBasicMaterial color="#ffd6eb" transparent opacity={0.18} depthWrite={false} />
      </mesh>
    </>
  )
}

function StarShower() {
  const batch = useRef<THREE.InstancedMesh>(null)
  const dummy = useMemo(() => new THREE.Object3D(), [])
  const star = useMemo(() => {
    const shape = new THREE.Shape()
    for (let i = 0; i < 10; i++) {
      const a = Math.PI / 2 + (i * Math.PI) / 5
      const r = i % 2 ? 0.48 : 1
      if (i === 0) shape.moveTo(0, 1)
      else shape.lineTo(r * Math.cos(a), r * Math.sin(a))
    }
    shape.closePath()
    return new THREE.ExtrudeGeometry(shape, {
      depth: 0.16,
      bevelSize: 0.045,
      bevelThickness: 0.055,
      bevelSegments: 1,
    })
  }, [])
  const colors = useMemo(
    () => ['#ffe599', '#fff7f2', '#ffafcc', '#a8e6cf', '#a2d2ff'].map((c) => new THREE.Color(c)),
    [],
  )
  useFrame(() => {
    const mesh = batch.current
    if (!mesh) return
    const age = (performance.now() - refs.successPulseAt) / 1000
    mesh.visible = refs.successPulseAt > 0 && age < 2.2 && !prefersReducedMotion()
    if (!mesh.visible) return
    const initColors = !mesh.instanceColor
    for (let i = 0; i < mesh.count; i++) {
      const side = i % 2 ? -1 : 1
      const t = Math.max(0, age - (i % 7) * 0.032)
      const speed = 3.7 + ((i * 13) % 23) * 0.135
      dummy.position.set(
        side * (0.92 + t * (0.65 + ((i * 7) % 11) * 0.25)),
        -0.32 + speed * t - 3.95 * t * t,
        0.88 + Math.sin(i * 67) * t * 1.4,
      )
      dummy.rotation.set(t * 2 + i, Math.sin(t * 5 + i), side * t * 4 + i)
      dummy.scale.setScalar((0.049 + (i % 4) * 0.018) * Math.min(1, t * 16) * Math.max(0, 1 - t * 0.52))
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
      if (initColors) mesh.setColorAt(i, colors[i % colors.length])
    }
    mesh.instanceMatrix.needsUpdate = true
    if (initColors && mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  })
  return (
    <instancedMesh ref={batch} args={[star, undefined, 56]} frustumCulled={false}>
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
  )
}
