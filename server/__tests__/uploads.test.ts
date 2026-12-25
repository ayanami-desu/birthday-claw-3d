// @vitest-environment node
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { afterEach, describe, expect, it } from 'vitest'
import { createUploadsRouter } from '../uploads.js'

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
])
const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00])
const VALID_WEBP = Buffer.concat([
  Buffer.from('RIFF', 'ascii'),
  Buffer.from([0x18, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP', 'ascii'),
  Buffer.from('VP8 ', 'ascii'),
  Buffer.from([0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
])

function toDataUrl(mimeType: string, buf: Buffer): string {
  return `data:${mimeType};base64,${buf.toString('base64')}`
}

async function startUploadsServer(uploadsDir: string) {
  const app = express()
  app.use(
    createUploadsRouter({
      uploadsDir,
      isAuthorized: (req) => req.header('x-admin-token') === 'secret-token',
    }),
  )
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const { port } = server.address() as AddressInfo
  return {
    port,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()))
      }),
  }
}

describe('uploads router (image upload & safe serving)', () => {
  const cleanups: Array<() => Promise<void> | void> = []

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()
      if (fn) await fn()
    }
  })

  it('rejects unauthorized uploads with 401', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claw-uploads-'))
    const srv = await startUploadsServer(tmpDir)
    cleanups.push(async () => {
      await srv.close()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    })

    const res = await fetch(`${srv.baseUrl}/api/uploads/image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl: toDataUrl('image/png', VALID_PNG) }),
    })
    expect(res.status).toBe(401)
    const body = (await res.json()) as { error?: string }
    expect(body.error).toBeTruthy()
  })

  it('accepts valid PNG, JPEG, and WebP uploads and serves them safely with immutable & nosniff headers', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claw-uploads-'))
    const srv = await startUploadsServer(tmpDir)
    cleanups.push(async () => {
      await srv.close()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    })

    const cases = [
      { mime: 'image/png', buf: VALID_PNG, ext: '.png' },
      { mime: 'image/jpeg', buf: VALID_JPEG, ext: '.jpg' },
      { mime: 'image/webp', buf: VALID_WEBP, ext: '.webp' },
    ]

    for (const item of cases) {
      const uploadRes = await fetch(`${srv.baseUrl}/api/uploads/image`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-token': 'secret-token',
        },
        body: JSON.stringify({ dataUrl: toDataUrl(item.mime, item.buf), filename: 'gift' + item.ext }),
      })
      expect(uploadRes.status).toBe(201)
      const payload = (await uploadRes.json()) as { url: string; size: number; mimeType: string }
      expect(payload.url).toMatch(new RegExp(`^/uploads/[0-9]+-[a-f0-9]+\\${item.ext}$`))
      expect(payload.size).toBe(item.buf.length)
      expect(payload.mimeType).toBe(item.mime)

      const getRes = await fetch(`${srv.baseUrl}${payload.url}`)
      expect(getRes.status).toBe(200)
      expect(getRes.headers.get('content-type')).toContain(item.mime)
      expect(getRes.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
      expect(getRes.headers.get('x-content-type-options')).toBe('nosniff')
      const received = Buffer.from(await getRes.arrayBuffer())
      expect(received.equals(item.buf)).toBe(true)
    }
  })

  it('rejects SVG, HTML, invalid MIME types, and mismatched magic bytes with 400', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claw-uploads-'))
    const srv = await startUploadsServer(tmpDir)
    cleanups.push(async () => {
      await srv.close()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    })

    const svgDataUrl = toDataUrl('image/svg+xml', Buffer.from('<svg onload="alert(1)"/>'))
    const svgRes = await fetch(`${srv.baseUrl}/api/uploads/image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': 'secret-token' },
      body: JSON.stringify({ dataUrl: svgDataUrl }),
    })
    expect(svgRes.status).toBe(400)

    const htmlRes = await fetch(`${srv.baseUrl}/api/uploads/image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': 'secret-token' },
      body: JSON.stringify({ dataUrl: toDataUrl('text/html', Buffer.from('<h1>xss</h1>')) }),
    })
    expect(htmlRes.status).toBe(400)

    // Spoofed PNG MIME with HTML payload -> magic byte check must fail
    const spoofedRes = await fetch(`${srv.baseUrl}/api/uploads/image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': 'secret-token' },
      body: JSON.stringify({ dataUrl: toDataUrl('image/png', Buffer.from('<script>alert(1)</script>')) }),
    })
    expect(spoofedRes.status).toBe(400)

    // Spoofed WebP MIME with PNG bytes -> magic byte check must fail
    const mismatchRes = await fetch(`${srv.baseUrl}/api/uploads/image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': 'secret-token' },
      body: JSON.stringify({ dataUrl: toDataUrl('image/webp', VALID_PNG) }),
    })
    expect(mismatchRes.status).toBe(400)
  })

  it('rejects payloads exceeding 2MB with 413', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claw-uploads-'))
    const srv = await startUploadsServer(tmpDir)
    cleanups.push(async () => {
      await srv.close()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    })

    const oversized = Buffer.alloc(2 * 1024 * 1024 + 128, 0)
    VALID_PNG.copy(oversized, 0)

    const res = await fetch(`${srv.baseUrl}/api/uploads/image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': 'secret-token' },
      body: JSON.stringify({ dataUrl: toDataUrl('image/png', oversized) }),
    })
    expect(res.status).toBe(413)
  })

  it('rejects path traversal attempts and missing files on GET /uploads/:filename', async () => {
    const parentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claw-uploads-parent-'))
    const uploadsDir = path.join(parentDir, 'uploads')
    fs.mkdirSync(uploadsDir, { recursive: true })
    fs.writeFileSync(path.join(parentDir, 'secret.txt'), 'top-secret')

    const srv = await startUploadsServer(uploadsDir)
    cleanups.push(async () => {
      await srv.close()
      fs.rmSync(parentDir, { recursive: true, force: true })
    })

    const encodedTraversal = await fetch(`${srv.baseUrl}/uploads/..%2Fsecret.txt`)
    expect(encodedTraversal.status).toBe(400)

    const doubleDotInName = await fetch(`${srv.baseUrl}/uploads/foo..bar.png`)
    expect(doubleDotInName.status).toBe(400)

    // Raw HTTP request bypassing WHATWG URL dot-segment normalization
    const rawDotDotStatus = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        { hostname: '127.0.0.1', port: srv.port, path: '/uploads/..', method: 'GET' },
        (res) => {
          res.resume()
          resolve(res.statusCode ?? 0)
        },
      )
      req.on('error', reject)
      req.end()
    })
    expect(rawDotDotStatus).toBe(400)

    const invalidChars = await fetch(`${srv.baseUrl}/uploads/bad$file.png`)
    expect(invalidChars.status).toBe(400)

    const hiddenFile = await fetch(`${srv.baseUrl}/uploads/.env`)
    expect(hiddenFile.status).toBe(400)

    const missingFile = await fetch(`${srv.baseUrl}/uploads/nonexistent.png`)
    expect(missingFile.status).toBe(404)
  })
})
