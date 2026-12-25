import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import express, { type NextFunction, type Request, type Response } from 'express'

export interface UploadsRouterOptions {
  uploadsDir: string
  isAuthorized: (req: Request) => boolean
}

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 // 2 MB
const FILENAME_REGEX = /^[a-zA-Z0-9._-]+$/

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

const EXT_TO_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
}

function matchesMagicBytes(mimeType: string, buf: Buffer): boolean {
  if (mimeType === 'image/jpeg') {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
  }
  if (mimeType === 'image/png') {
    return (
      buf.length >= 4 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    )
  }
  if (mimeType === 'image/webp') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    )
  }
  return false
}

export function createUploadsRouter(options: UploadsRouterOptions): express.Router {
  const router = express.Router()
  const resolvedUploadsDir = path.resolve(options.uploadsDir)
  const jsonParser = express.json({ limit: '4mb' })

  const requireAuth = (req: Request, res: Response, next: NextFunction) => {
    if (!options.isAuthorized(req)) {
      res.status(401).json({ error: '未登录或无权限上传图片' })
      return
    }
    next()
  }

  router.post(
    '/api/uploads/image',
    requireAuth,
    jsonParser,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const dataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl.trim() : ''
        if (!dataUrl) {
          res.status(400).json({ error: '缺少图片 dataUrl 参数' })
          return
        }

        const commaIdx = dataUrl.indexOf(',')
        if (!dataUrl.startsWith('data:') || commaIdx === -1) {
          res.status(400).json({ error: '无效的图片 Data URL 格式' })
          return
        }

        const header = dataUrl.slice(5, commaIdx).toLowerCase()
        const headerParts = header.split(';').map((p: string) => p.trim())
        const mimeType = headerParts[0] || ''
        const isBase64 = headerParts.slice(1).includes('base64')
        if (!isBase64) {
          res.status(400).json({ error: '仅支持 Base64 编码的 Data URL' })
          return
        }

        const ext = MIME_TO_EXT[mimeType]
        if (!ext) {
          res.status(400).json({ error: '仅支持 JPG、PNG 或 WebP 格式的图片' })
          return
        }

        const base64Part = dataUrl.slice(commaIdx + 1).replace(/\s+/g, '')
        if (!base64Part || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64Part)) {
          res.status(400).json({ error: '图片 Base64 数据格式无效' })
          return
        }

        const approxBytes = Math.floor((base64Part.length * 3) / 4)
        if (approxBytes > MAX_UPLOAD_BYTES + 4) {
          res.status(413).json({ error: '图片体积不能超过 2MB' })
          return
        }

        const buffer = Buffer.from(base64Part, 'base64')
        if (buffer.length === 0) {
          res.status(400).json({ error: '图片内容不能为空' })
          return
        }
        if (buffer.length > MAX_UPLOAD_BYTES) {
          res.status(413).json({ error: '图片体积不能超过 2MB' })
          return
        }

        if (!matchesMagicBytes(mimeType, buffer)) {
          res.status(400).json({ error: '图片文件头校验失败，请上传有效的 JPG、PNG 或 WebP 图片' })
          return
        }

        await fs.promises.mkdir(resolvedUploadsDir, { recursive: true })
        const filename = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.${ext}`
        const targetPath = path.join(resolvedUploadsDir, filename)
        await fs.promises.writeFile(targetPath, buffer)

        res.status(201).json({
          url: `/uploads/${filename}`,
          size: buffer.length,
          mimeType,
        })
      } catch (err) {
        next(err)
      }
    },
  )

  router.get('/uploads/:filename', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const filename = typeof req.params.filename === 'string' ? req.params.filename : ''
      if (
        !filename ||
        !FILENAME_REGEX.test(filename) ||
        filename.includes('..') ||
        filename.startsWith('.')
      ) {
        res.status(400).json({ error: '无效的文件名' })
        return
      }

      const filePath = path.resolve(resolvedUploadsDir, filename)
      if (!filePath.startsWith(resolvedUploadsDir + path.sep)) {
        res.status(400).json({ error: '无效的文件路径' })
        return
      }

      let stat: fs.Stats
      try {
        stat = await fs.promises.stat(filePath)
      } catch {
        res.status(404).json({ error: '图片不存在' })
        return
      }

      if (!stat.isFile()) {
        res.status(404).json({ error: '图片不存在' })
        return
      }

      const ext = path.extname(filename).toLowerCase()
      const contentType = EXT_TO_MIME[ext] || 'application/octet-stream'
      const data = await fs.promises.readFile(filePath)

      res.setHeader('Content-Type', contentType)
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.status(200).send(data)
    } catch (err) {
      next(err)
    }
  })

  router.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    const e = err as { status?: number; statusCode?: number; type?: string } | null
    if (e && (e.status === 413 || e.statusCode === 413 || e.type === 'entity.too.large')) {
      res.status(413).json({ error: '图片体积过大，请压缩后再试（最大 2MB）' })
      return
    }
    if (e && e.type === 'entity.parse.failed') {
      res.status(400).json({ error: '请求体 JSON 格式不正确' })
      return
    }
    next(err)
  })

  return router
}
