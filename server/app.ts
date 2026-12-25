import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express, { type NextFunction, type Request, type Response } from 'express'
import type { BirthdayConfig, GiftItem, UserProfile } from '../shared/types.js'
import { DbValidationError, type ClawDatabase } from './db.js'
import { createUploadsRouter } from './uploads.js'

export interface CreateAppOptions {
  db: ClawDatabase
  distDir?: string
  uploadsDir?: string
}

interface MachineRequest extends Request {
  machineId?: string
  user?: UserProfile
}

export function createApp({ db, distDir, uploadsDir }: CreateAppOptions): express.Express {
  const app = express()
  app.use(express.json({ limit: '4mb' }))

  const resolvedUploadsDir = uploadsDir ?? path.join(os.tmpdir(), 'birthday-claw-uploads')
  app.use(
    createUploadsRouter({
      uploadsDir: resolvedUploadsDir,
      isAuthorized: (req) =>
        db.isAnyAdminOrUser({
          adminToken: req.header('x-admin-token') || '',
          userToken: req.header('x-user-token') || '',
        }),
    }),
  )

  const resolveMachineMiddleware = (shortIdParam?: string) => {
    return (req: MachineRequest, res: Response, next: NextFunction) => {
      const target =
        shortIdParam ?? (typeof req.params.shortId === 'string' ? req.params.shortId : 'default')
      const machine = db.resolveMachine(target)
      if (!machine) {
        res.status(404).json({ error: '未找到对应的娃娃机，请核对短链或口令是否正确' })
        return
      }
      req.machineId = machine.id
      next()
    }
  }

  const requireUser = (req: MachineRequest, res: Response, next: NextFunction) => {
    const token = req.header('x-user-token') || ''
    const user = db.verifyUserSession(token)
    if (!user) {
      res.status(401).json({ error: '请先登录账号' })
      return
    }
    req.user = user
    next()
  }

  const requireAdmin = (req: MachineRequest, res: Response, next: NextFunction) => {
    const machineId = req.machineId
    const adminToken = req.header('x-admin-token') || ''
    const userToken = req.header('x-user-token') || ''
    if (!machineId || !db.canAdminMachine(machineId, { adminToken, userToken })) {
      res.status(401).json({ error: '未登录或登录已过期，请重新输入管理密码或登录账号' })
      return
    }
    if (userToken) {
      req.user = db.verifyUserSession(userToken) ?? undefined
    }
    next()
  }

  const getVisitorContext = (req: MachineRequest) => {
    const playerId = (req.header('x-player-id') || '').trim().slice(0, 64)
    const accessToken = (req.header('x-access-token') || '').trim()
    const accessGranted = db.verifyAccessToken(accessToken, req.machineId!)
    return { playerId, accessGranted }
  }

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, db: 'sqlite', time: Date.now() })
  })

  // ==================== Multi-user Auth & Machines ====================

  app.post('/api/auth/register', (req, res) => {
    try {
      const username = String(req.body?.username ?? '')
      const password = String(req.body?.password ?? '')
      const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName : ''
      const result = db.registerUser(username, password, displayName)
      res.status(201).json({ ...result, machines: [] })
    } catch (err) {
      if (err instanceof DbValidationError) {
        res.status(err.status).json({ error: err.message })
        return
      }
      throw err
    }
  })

  app.post('/api/auth/login', (req, res) => {
    const username = String(req.body?.username ?? '')
    const password = String(req.body?.password ?? '')
    const result = db.loginUser(username, password)
    if (!result) {
      res.status(401).json({ error: '用户名或密码不正确' })
      return
    }
    res.json({
      ...result,
      machines: db.listUserMachines(result.user.id),
    })
  })

  app.post('/api/auth/logout', (req, res) => {
    const token = req.header('x-user-token') || ''
    db.logoutUserSession(token)
    res.json({ ok: true })
  })

  app.get('/api/auth/me', requireUser, (req: MachineRequest, res) => {
    res.json({
      user: req.user,
      machines: db.listUserMachines(req.user!.id),
    })
  })

  app.get('/api/user/machines', requireUser, (req: MachineRequest, res) => {
    res.json({
      machines: db.listUserMachines(req.user!.id),
    })
  })

  app.post('/api/user/machines', requireUser, (req: MachineRequest, res) => {
    try {
      const body = (req.body ?? {}) as {
        config?: Partial<BirthdayConfig>
        gifts?: Partial<GiftItem>[]
        adminPassword?: string
        accessPassword?: string
      }
      const created = db.createUserMachine(req.user!.id, {
        config: body.config,
        gifts: Array.isArray(body.gifts) ? body.gifts : undefined,
        adminPassword: typeof body.adminPassword === 'string' ? body.adminPassword : undefined,
        accessPassword: typeof body.accessPassword === 'string' ? body.accessPassword : undefined,
      })
      res.status(201).json({
        ...created,
        machines: db.listUserMachines(req.user!.id),
      })
    } catch (err) {
      if (err instanceof DbValidationError) {
        res.status(err.status).json({ error: err.message })
        return
      }
      throw err
    }
  })

  app.delete('/api/user/machines/:shortId', requireUser, (req: MachineRequest, res) => {
    const result = db.deleteUserMachine(req.user!.id, String(req.params.shortId ?? ''))
    if (!result.ok) {
      res.status(result.status).json({ error: result.error })
      return
    }
    res.json({
      ok: true,
      machines: db.listUserMachines(req.user!.id),
    })
  })

  // Resolve 6-character birthday passcode -> { shortId, passcode, machineTitle, recipientName, requiresAccessPassword }
  app.get('/api/passcodes/:code', (req, res) => {
    const result = db.lookupPasscode(String(req.params.code ?? ''))
    if (!result) {
      res.status(404).json({ error: '口令不存在或已失效，请检查 6 位生日口令是否正确' })
      return
    }
    res.json(result)
  })

  // Register machine-scoped routes both under /api/machines/:shortId/* and legacy /api/* (default machine)
  const mountMachineRoutes = (prefix: string, fixedShortId?: string) => {
    const resolve = resolveMachineMiddleware(fixedShortId)

    // Public spoiler-free machine config
    app.get(prefix ? `${prefix}/public` : '/api/public-config', resolve, (req: MachineRequest, res) => {
      const ctx = getVisitorContext(req)
      res.json(db.getPublicData(req.machineId!, ctx))
    })

    // Unlock visitor access password for a machine
    app.post(`${prefix || '/api'}/access`, resolve, (req: MachineRequest, res) => {
      const password = String(req.body?.password ?? '')
      if (!db.verifyAccessPassword(req.machineId!, password)) {
        res.status(401).json({ error: '访问密码不正确，请重试' })
        return
      }
      const accessToken = db.createAccessToken(req.machineId!)
      const playerId = (req.header('x-player-id') || '').trim().slice(0, 64)
      const publicData = db.getPublicData(req.machineId!, { playerId, accessGranted: true })
      res.json({ accessToken, publicData })
    })

    // Draw a gift on the server
    app.post(prefix ? `${prefix}/draw` : '/api/draw', resolve, (req: MachineRequest, res) => {
      const ctx = getVisitorContext(req)
      const pub = db.getPublicData(req.machineId!, ctx)
      if (pub.requiresAccessPassword && !pub.accessGranted) {
        res.status(403).json({
          error: '该娃娃机已设置访问密码，请先解锁后再抓礼物',
          reason: 'access_password_required',
        })
        return
      }

      const timeMs = Math.max(0, Number(req.body?.timeMs) || 0)
      const toyRarity = typeof req.body?.toyRarity === 'string' ? req.body.toyRarity : 'common'
      const result = db.drawGift(req.machineId!, timeMs, toyRarity, ctx.playerId)
      if (!result.ok) {
        const status = result.reason === 'not_found' ? 404 : 409
        res.status(status).json({ error: result.error, reason: result.reason })
        return
      }
      res.json({ draw: result.draw, publicData: result.publicData })
    })

    // Admin login
    app.post(`${prefix || '/api'}/admin/login`, resolve, (req: MachineRequest, res) => {
      const password = String(req.body?.password ?? '')
      if (!db.verifyAdminPassword(req.machineId!, password)) {
        res.status(401).json({ error: '密码不正确，请重试' })
        return
      }
      const token = db.createSession(req.machineId!)
      const summary = db.getMachineSummary(req.machineId!)
      res.json({
        token,
        shortId: summary?.shortId ?? '',
        passcode: summary?.passcode ?? '',
      })
    })

    // Admin full data
    app.get(`${prefix || '/api'}/admin/data`, resolve, requireAdmin, (req: MachineRequest, res) => {
      const machineId = req.machineId!
      const machine = db.getMachineSummary(machineId)
      if (!machine) {
        res.status(404).json({ error: '机器不存在' })
        return
      }
      const pub = db.getPublicData(machineId, { accessGranted: true })
      const machines = req.user ? db.listUserMachines(req.user.id) : db.listUnownedMachines()
      res.json({
        machine,
        config: pub.config,
        gifts: db.getGifts(machineId),
        logs: db.getLogs(machineId),
        hasAccessPassword: machine.hasAccessPassword,
        passwordLockedByEnv: db.isPasswordLockedByEnv,
        machines,
      })
    })

    // Update machine config
    app.put(`${prefix || '/api'}/admin/config`, resolve, requireAdmin, (req: MachineRequest, res) => {
      const body = (req.body ?? {}) as Partial<BirthdayConfig>
      const result = db.updateConfig(req.machineId!, body)
      res.json(result)
    })

    // Set or clear visitor access password
    app.post(
      `${prefix || '/api'}/admin/access-password`,
      resolve,
      requireAdmin,
      (req: MachineRequest, res) => {
        const accessPassword = String(req.body?.accessPassword ?? '').trim()
        if (accessPassword.length > 32) {
          res.status(400).json({ error: '访问密码长度不能超过 32 位' })
          return
        }
        db.setAccessPassword(req.machineId!, accessPassword)
        const machine = db.getMachineSummary(req.machineId!)
        res.json({
          ok: true,
          hasAccessPassword: Boolean(accessPassword),
          machine,
          publicData: db.getPublicData(req.machineId!, { accessGranted: true }),
        })
      },
    )

    // Replace gift pool
    app.put(`${prefix || '/api'}/admin/gifts`, resolve, requireAdmin, (req: MachineRequest, res) => {
      const incoming = req.body?.gifts as Partial<GiftItem>[] | undefined
      if (!Array.isArray(incoming)) {
        res.status(400).json({ error: '礼物列表格式不正确' })
        return
      }
      const result = db.replaceGifts(req.machineId!, incoming)
      res.json(result)
    })

    // Reset gifts to defaults
    app.post(`${prefix || '/api'}/admin/gifts/reset`, resolve, requireAdmin, (req: MachineRequest, res) => {
      const result = db.resetGifts(req.machineId!)
      res.json(result)
    })

    // Clear draw logs
    app.delete(`${prefix || '/api'}/admin/logs`, resolve, requireAdmin, (req: MachineRequest, res) => {
      const publicData = db.clearLogs(req.machineId!)
      res.json({ logs: [], publicData })
    })

    // Change admin password
    app.post(`${prefix || '/api'}/admin/password`, resolve, requireAdmin, (req: MachineRequest, res) => {
      if (db.isPasswordLockedByEnv) {
        res.status(400).json({
          error: '当前由环境变量 ADMIN_PASSWORD 锁定密码，请在服务器环境变量中修改',
        })
        return
      }
      const nextPassword = String(req.body?.newPassword ?? '').trim()
      if (nextPassword.length < 4 || nextPassword.length > 32) {
        res.status(400).json({ error: '新密码长度需在 4 到 32 位之间' })
        return
      }
      db.updatePassword(req.machineId!, nextPassword)
      res.json({ ok: true })
    })

    // Rotate 6-character passcode
    app.post(
      `${prefix || '/api'}/admin/passcode/rotate`,
      resolve,
      requireAdmin,
      (req: MachineRequest, res) => {
        const machine = db.rotatePasscode(req.machineId!)
        res.json({
          machine,
          publicData: db.getPublicData(req.machineId!, { accessGranted: true }),
        })
      },
    )

    // Clone current machine into a brand-new standalone /m/<shortId> machine
    app.post(
      `${prefix || '/api'}/admin/clone`,
      resolve,
      requireAdmin,
      (req: MachineRequest, res) => {
        const body = (req.body ?? {}) as {
          config?: Partial<BirthdayConfig>
          gifts?: Partial<GiftItem>[]
          forcePureMode?: boolean
          accessPassword?: string
        }
        const userToken = req.header('x-user-token') || ''
        const user = userToken ? db.verifyUserSession(userToken) : null
        const created = db.cloneMachine(req.machineId!, {
          config: body.config,
          gifts: Array.isArray(body.gifts) ? body.gifts : undefined,
          forcePureMode: body.forcePureMode !== false,
          ownerId: user?.id ?? null,
          accessPassword: typeof body.accessPassword === 'string' ? body.accessPassword : undefined,
        })
        const machines = user ? db.listUserMachines(user.id) : db.listUnownedMachines()
        res.status(201).json({
          ...created,
          machines,
        })
      },
    )
  }

  mountMachineRoutes('/api/machines/:shortId')
  mountMachineRoutes('', 'default')

  // Return JSON 404 for unknown API paths instead of falling through to SPA HTML
  app.all('/api/{*splat}', (_req, res) => {
    res.status(404).json({ error: 'API 路径不存在' })
  })

  // Serve Vite production build & SPA fallback (including /m/:shortId)
  if (distDir && fs.existsSync(distDir)) {
    app.use(express.static(distDir))
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'))
    })
  }

  return app
}
