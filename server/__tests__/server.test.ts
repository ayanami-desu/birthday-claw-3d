// @vitest-environment node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { createApp } from '../app.js'
import { ClawDatabase } from '../db.js'

async function startTestServer(db: ClawDatabase, uploadsDir?: string) {
  const app = createApp({ db, uploadsDir })
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const { port } = server.address() as AddressInfo
  const baseUrl = `http://127.0.0.1:${port}`
  return {
    baseUrl,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()))
      }),
  }
}

describe('SQLite backend API (multi-user, access gate, draw strategies, migrations)', () => {
  const cleanups: Array<() => Promise<void> | void> = []

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()
      if (fn) await fn()
    }
  })

  it('serves default machine, resolves passcodes, runs no-duplicate draws, and clones isolated machines', async () => {
    const db = new ClawDatabase(':memory:')
    const srv = await startTestServer(db)
    cleanups.push(async () => {
      await srv.close()
      db.close()
    })

    // 1. Health & default public config (spoiler-free)
    const health = await fetch(`${srv.baseUrl}/api/health`).then((r) => r.json())
    expect(health.ok).toBe(true)
    expect(health.db).toBe('sqlite')

    const pub = await fetch(`${srv.baseUrl}/api/machines/default/public`).then((r) => r.json())
    expect(pub.shortId).toMatch(/^[a-z0-9]{6}$/)
    expect(pub.passcode).toMatch(/^[A-Z0-9]{6}$/)
    expect(pub.isDefault).toBe(true)
    expect(pub.requiresAccessPassword).toBe(false)
    expect(pub.accessGranted).toBe(true)
    expect(pub.giftCount).toBe(8)
    expect(pub.inStockGiftCount).toBe(8)
    expect(pub.previewImageUrls).toEqual([])
    expect(JSON.stringify(pub)).not.toContain('富士拍立得相机')

    // 2. Passcode lookup (case-insensitive)
    const lookup = await fetch(`${srv.baseUrl}/api/passcodes/${pub.passcode.toLowerCase()}`).then((r) =>
      r.json(),
    )
    expect(lookup.shortId).toBe(pub.shortId)
    expect(lookup.passcode).toBe(pub.passcode)
    expect(lookup.machineTitle).toBe(pub.config.machineTitle)

    const missingCode = await fetch(`${srv.baseUrl}/api/passcodes/ZZZZZZ`)
    expect(missingCode.status).toBe(404)

    // 3. Admin login + update config + custom 2-gift pool with allowDuplicate=false
    const badLogin = await fetch(`${srv.baseUrl}/api/machines/default/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong' }),
    })
    expect(badLogin.status).toBe(401)

    const login = await fetch(`${srv.baseUrl}/api/machines/default/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: '123456' }),
    }).then((r) => r.json())
    expect(login.token).toBeTruthy()

    const authHeaders = {
      'Content-Type': 'application/json',
      'x-admin-token': login.token as string,
    }

    await fetch(`${srv.baseUrl}/api/machines/default/admin/config`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ recipientName: '小羽', allowDuplicate: false }),
    })

    await fetch(`${srv.baseUrl}/api/machines/default/admin/gifts`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        gifts: [
          { id: 'g-a', name: '礼物A', emoji: '🎁', weight: 10, enabled: true, color: '#FFAFCC' },
          { id: 'g-b', name: '礼物B', emoji: '🧸', weight: 10, enabled: true, color: '#A2D2FF' },
        ],
      }),
    })

    // Draw twice without replacement -> must get both distinct gifts
    const draw1 = await fetch(`${srv.baseUrl}/api/machines/${pub.shortId}/draw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeMs: 3200, toyRarity: 'rare' }),
    }).then((r) => r.json())
    const draw2 = await fetch(`${srv.baseUrl}/api/machines/${pub.shortId}/draw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeMs: 2800, toyRarity: 'common' }),
    }).then((r) => r.json())

    expect(new Set([draw1.draw.giftId, draw2.draw.giftId])).toEqual(new Set(['g-a', 'g-b']))
    expect(draw2.publicData.recentDrawsCount).toBe(2)

    // 4. Rotate passcode -> old passcode returns 404, new passcode resolves
    const rotated = await fetch(`${srv.baseUrl}/api/machines/default/admin/passcode/rotate`, {
      method: 'POST',
      headers: authHeaders,
    }).then((r) => r.json())
    expect(rotated.machine.passcode).toMatch(/^[A-Z0-9]{6}$/)
    const newLookup = await fetch(`${srv.baseUrl}/api/passcodes/${rotated.machine.passcode}`)
    expect(newLookup.status).toBe(200)

    // 5. Clone into standalone pure-mode machine -> isolated logs & independent shortId/passcode
    const cloned = await fetch(`${srv.baseUrl}/api/machines/default/admin/clone`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        config: { machineTitle: '给阿明的惊喜', recipientName: '阿明' },
        forcePureMode: true,
      }),
    }).then((r) => r.json())

    expect(cloned.machine.shortId).not.toBe(pub.shortId)
    expect(cloned.machine.passcode).not.toBe(rotated.machine.passcode)
    expect(cloned.token).toBeTruthy()
    expect(cloned.publicData.config.pureMode).toBe(true)
    expect(cloned.publicData.recentDrawsCount).toBe(0)
    expect(cloned.machines.length).toBe(2)

    // Verify new machine is reachable by shortId and passcode
    const clonedPub = await fetch(`${srv.baseUrl}/api/machines/${cloned.machine.shortId}/public`).then(
      (r) => r.json(),
    )
    expect(clonedPub.config.recipientName).toBe('阿明')
    expect(clonedPub.config.pureMode).toBe(true)

    const clonedLookup = await fetch(`${srv.baseUrl}/api/passcodes/${cloned.machine.passcode}`).then(
      (r) => r.json(),
    )
    expect(clonedLookup.shortId).toBe(cloned.machine.shortId)

    // Admin token from default machine must NOT grant access to cloned machine
    const crossAuth = await fetch(`${srv.baseUrl}/api/machines/${cloned.machine.shortId}/admin/data`, {
      headers: { 'x-admin-token': login.token as string },
    })
    expect(crossAuth.status).toBe(401)

    // Cloned machine's own token works
    const ownAuth = await fetch(`${srv.baseUrl}/api/machines/${cloned.machine.shortId}/admin/data`, {
      headers: { 'x-admin-token': cloned.token as string },
    })
    expect(ownAuth.status).toBe(200)
  })

  it('supports multi-user registration, login, isolated machine creation/deletion, and cross-user isolation', async () => {
    const db = new ClawDatabase(':memory:')
    const srv = await startTestServer(db)
    cleanups.push(async () => {
      await srv.close()
      db.close()
    })

    // Pre-seeded demo account logs in and already owns a starter machine
    const demoLoginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'demo', password: 'demo1234' }),
    })
    expect(demoLoginRes.status).toBe(200)
    const demoLogin = await demoLoginRes.json()
    expect(demoLogin.user.username).toBe('demo')
    expect(demoLogin.machines.length).toBe(1)
    expect(demoLogin.machines[0].machineTitle).toContain('Demo')

    // Production mode (seedDemoUser: false) blocks demo login & hides demo flag even on an existing DB
    const prodTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claw-prod-demo-'))
    const prodDbPath = path.join(prodTmpDir, 'claw.db')
    cleanups.push(() => fs.rmSync(prodTmpDir, { recursive: true, force: true }))
    const devDb = new ClawDatabase(prodDbPath, { seedDemoUser: true })
    const devDemo = devDb.loginUser('demo', 'demo1234')
    expect(devDemo).not.toBeNull()
    devDb.close()

    const prodDb = new ClawDatabase(prodDbPath, { seedDemoUser: false })
    cleanups.push(() => prodDb.close())
    expect(prodDb.loginUser('demo', 'demo1234')).toBeNull()
    expect(prodDb.verifyUserSession(devDemo!.token)).toBeNull()
    expect(prodDb.getPublicData(prodDb.getDefaultMachine().id).demoAccountEnabled).toBe(false)

    // Invalid username / short password rejected
    const badReg = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'a', password: '12' }),
    })
    expect(badReg.status).toBe(400)

    // Register User A & User B
    const regARes = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice_01', password: 'secret-a', displayName: 'Alice' }),
    })
    expect(regARes.status).toBe(201)
    const regA = await regARes.json()
    expect(regA.user.username).toBe('alice_01')
    expect(regA.user.displayName).toBe('Alice')
    expect(regA.token).toBeTruthy()

    // Duplicate username returns 409
    const dupReg = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'ALICE_01', password: 'secret-a' }),
    })
    expect(dupReg.status).toBe(409)

    const regB = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bob_02', password: 'secret-b' }),
    }).then((r) => r.json())

    // User A creates an isolated machine
    const createRes = await fetch(`${srv.baseUrl}/api/user/machines`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-token': regA.token as string,
      },
      body: JSON.stringify({
        config: { machineTitle: 'Alice给小美的惊喜', recipientName: '小美' },
        gifts: [
          { id: 'u-g1', name: '口红礼盒', emoji: '💄', color: '#FFAFCC', weight: 10, enabled: true },
        ],
      }),
    })
    expect(createRes.status).toBe(201)
    const created = await createRes.json()
    expect(created.machine.ownerId).toBe(regA.user.id)
    expect(created.machine.giftCount).toBe(1)
    expect(created.machine.drawCount).toBe(0)

    // User A can manage their machine with x-user-token alone
    const adminDataA = await fetch(
      `${srv.baseUrl}/api/machines/${created.machine.shortId}/admin/data`,
      { headers: { 'x-user-token': regA.token as string } },
    )
    expect(adminDataA.status).toBe(200)
    const adminDataPayload = await adminDataA.json()
    expect(adminDataPayload.machines.length).toBe(1)
    expect(adminDataPayload.machines[0].shortId).toBe(created.machine.shortId)

    // User-owned machine MUST reject default 123456 machine-password login (prevents spoiler bypass)
    const legacyBackdoor = await fetch(
      `${srv.baseUrl}/api/machines/${created.machine.shortId}/admin/login`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: '123456' }),
      },
    )
    expect(legacyBackdoor.status).toBe(401)

    // User B cannot access or delete User A's machine
    const crossAdminB = await fetch(
      `${srv.baseUrl}/api/machines/${created.machine.shortId}/admin/data`,
      { headers: { 'x-user-token': regB.token as string } },
    )
    expect(crossAdminB.status).toBe(401)

    const crossDeleteB = await fetch(
      `${srv.baseUrl}/api/user/machines/${created.machine.shortId}`,
      {
        method: 'DELETE',
        headers: { 'x-user-token': regB.token as string },
      },
    )
    expect(crossDeleteB.status).toBe(403)

    const listB = await fetch(`${srv.baseUrl}/api/user/machines`, {
      headers: { 'x-user-token': regB.token as string },
    }).then((r) => r.json())
    expect(listB.machines).toEqual([])

    // User A cannot delete the default unowned machine
    const defaultPub = await fetch(`${srv.baseUrl}/api/machines/default/public`).then((r) => r.json())
    const delDefault = await fetch(`${srv.baseUrl}/api/user/machines/${defaultPub.shortId}`, {
      method: 'DELETE',
      headers: { 'x-user-token': regA.token as string },
    })
    expect(delDefault.status).toBe(400)

    // User A deletes own machine
    const delOwn = await fetch(`${srv.baseUrl}/api/user/machines/${created.machine.shortId}`, {
      method: 'DELETE',
      headers: { 'x-user-token': regA.token as string },
    })
    expect(delOwn.status).toBe(200)
    const afterDel = await delOwn.json()
    expect(afterDel.machines).toEqual([])

    // Logout invalidates token
    await fetch(`${srv.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { 'x-user-token': regA.token as string },
    })
    const meAfterLogout = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { 'x-user-token': regA.token as string },
    })
    expect(meAfterLogout.status).toBe(401)

    // Login again works
    const loginA = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice_01', password: 'secret-a' }),
    })
    expect(loginA.status).toBe(200)
  })

  it('enforces per-machine visitor access password gate without leaking spoilers', async () => {
    const db = new ClawDatabase(':memory:')
    const srv = await startTestServer(db)
    cleanups.push(async () => {
      await srv.close()
      db.close()
    })

    const reg = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'gate_owner', password: 'owner-pwd' }),
    }).then((r) => r.json())

    const created = await fetch(`${srv.baseUrl}/api/user/machines`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-token': reg.token as string,
      },
      body: JSON.stringify({
        config: {
          machineTitle: '秘密生日机',
          recipientName: '阿杰',
          birthdayWish: '超级机密生日祝福',
          showGiftPreviewIn3D: true,
        },
        gifts: [
          {
            id: 'secret-gift',
            name: '隐藏Switch',
            emoji: '🎮',
            imageUrl: '/uploads/switch.png',
            color: '#FFAFCC',
            weight: 10,
            enabled: true,
          },
        ],
        accessPassword: 'vip-666',
      }),
    }).then((r) => r.json())

    const shortId = created.machine.shortId as string
    expect(created.machine.hasAccessPassword).toBe(true)

    // Locked public response hides wishes, boxColors, and previewImageUrls
    const lockedPub = await fetch(`${srv.baseUrl}/api/machines/${shortId}/public`).then((r) =>
      r.json(),
    )
    expect(lockedPub.requiresAccessPassword).toBe(true)
    expect(lockedPub.accessGranted).toBe(false)
    expect(lockedPub.config.birthdayWish).toBe('')
    expect(lockedPub.boxColors).toEqual([])
    expect(lockedPub.previewImageUrls).toEqual([])

    const lookup = await fetch(`${srv.baseUrl}/api/passcodes/${created.machine.passcode}`).then((r) =>
      r.json(),
    )
    expect(lookup.requiresAccessPassword).toBe(true)

    // Draw before unlock returns 403
    const lockedDraw = await fetch(`${srv.baseUrl}/api/machines/${shortId}/draw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeMs: 1200, toyRarity: 'common' }),
    })
    expect(lockedDraw.status).toBe(403)

    // Wrong access password returns 401
    const badAccess = await fetch(`${srv.baseUrl}/api/machines/${shortId}/access`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong' }),
    })
    expect(badAccess.status).toBe(401)

    // Correct access password unlocks
    const unlocked = await fetch(`${srv.baseUrl}/api/machines/${shortId}/access`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'vip-666' }),
    }).then((r) => r.json())
    expect(unlocked.accessToken).toBeTruthy()
    expect(unlocked.publicData.accessGranted).toBe(true)
    expect(unlocked.publicData.config.birthdayWish).toBe('超级机密生日祝福')
    expect(unlocked.publicData.previewImageUrls).toEqual(['/uploads/switch.png'])

    // Draw with valid x-access-token succeeds
    const okDraw = await fetch(`${srv.baseUrl}/api/machines/${shortId}/draw`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-access-token': unlocked.accessToken as string,
      },
      body: JSON.stringify({ timeMs: 1500, toyRarity: 'rare' }),
    })
    expect(okDraw.status).toBe(200)

    // Changing access password invalidates previous access token
    await fetch(`${srv.baseUrl}/api/machines/${shortId}/admin/access-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-token': reg.token as string,
      },
      body: JSON.stringify({ accessPassword: 'new-vip-999' }),
    })
    const staleDraw = await fetch(`${srv.baseUrl}/api/machines/${shortId}/draw`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-access-token': unlocked.accessToken as string,
      },
      body: JSON.stringify({ timeMs: 1500, toyRarity: 'common' }),
    })
    expect(staleDraw.status).toBe(403)

    // Clearing access password disables the gate
    await fetch(`${srv.baseUrl}/api/machines/${shortId}/admin/access-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-token': reg.token as string,
      },
      body: JSON.stringify({ accessPassword: '' }),
    })
    const openPub = await fetch(`${srv.baseUrl}/api/machines/${shortId}/public`).then((r) =>
      r.json(),
    )
    expect(openPub.requiresAccessPassword).toBe(false)
    expect(openPub.accessGranted).toBe(true)
  })

  it('enforces guaranteedAtDraw, pityWithinDraws, atomic stock, draw limits, and 3D preview spoiler rules', async () => {
    const db = new ClawDatabase(':memory:')
    const srv = await startTestServer(db)
    cleanups.push(async () => {
      await srv.close()
      db.close()
    })

    const login = await fetch(`${srv.baseUrl}/api/machines/default/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: '123456' }),
    }).then((r) => r.json())

    const authHeaders = {
      'Content-Type': 'application/json',
      'x-admin-token': login.token as string,
    }

    // Configure gifts:
    // - normal gift with stock: 2, imageUrl set
    // - guaranteedAtDraw: 2 with stock: 1, imageUrl set
    // - pityWithinDraws: 3 with stock: 1, imageUrl set
    // - disabled gift with imageUrl (must NEVER appear in previewImageUrls)
    await fetch(`${srv.baseUrl}/api/machines/default/admin/config`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        showGiftPreviewIn3D: false,
        drawLimitMode: 'total',
        maxDraws: 4,
      }),
    })

    await fetch(`${srv.baseUrl}/api/machines/default/admin/gifts`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        gifts: [
          {
            id: 'g-normal',
            name: '普通礼盒',
            emoji: '🎁',
            imageUrl: '/uploads/normal.png',
            color: '#FFAFCC',
            weight: 100,
            stock: 2,
            enabled: true,
          },
          {
            id: 'g-exact-2',
            name: '第2抽必出大奖',
            emoji: '👑',
            imageUrl: '/uploads/crown.png',
            color: '#FFE599',
            weight: 1,
            stock: 1,
            guaranteedAtDraw: 2,
            enabled: true,
          },
          {
            id: 'g-pity-3',
            name: '前3抽保底礼物',
            emoji: '✨',
            imageUrl: '/uploads/pity.png',
            color: '#A2D2FF',
            weight: 1,
            stock: 1,
            pityWithinDraws: 3,
            enabled: true,
          },
          {
            id: 'g-disabled',
            name: '未启用剧透图',
            emoji: '🚫',
            imageUrl: '/uploads/hidden.png',
            color: '#D8BBFF',
            weight: 10,
            stock: 5,
            enabled: false,
          },
        ],
      }),
    })

    // Blind-box mode: previewImageUrls MUST be empty
    const blindPub = await fetch(`${srv.baseUrl}/api/machines/default/public`).then((r) => r.json())
    expect(blindPub.previewImageUrls).toEqual([])
    expect(blindPub.inStockGiftCount).toBe(3)
    expect(blindPub.remainingDraws).toBe(4)

    // Enable 3D preview -> only enabled in-stock gift images appear
    await fetch(`${srv.baseUrl}/api/machines/default/admin/config`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ showGiftPreviewIn3D: true }),
    })
    const previewPub = await fetch(`${srv.baseUrl}/api/machines/default/public`).then((r) =>
      r.json(),
    )
    expect(previewPub.previewImageUrls).toEqual([
      '/uploads/normal.png',
      '/uploads/crown.png',
      '/uploads/pity.png',
    ])

    // Draw #1, #2, #3, #4 (total stock across all 3 enabled gifts is 2+1+1 = 4)
    const d1 = await fetch(`${srv.baseUrl}/api/machines/default/draw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-player-id': 'p1' },
      body: JSON.stringify({ timeMs: 1000 }),
    }).then((r) => r.json())
    expect(d1.draw.drawNumber).toBe(1)

    const d2 = await fetch(`${srv.baseUrl}/api/machines/default/draw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-player-id': 'p2' },
      body: JSON.stringify({ timeMs: 1000 }),
    }).then((r) => r.json())
    expect(d2.draw.drawNumber).toBe(2)
    expect(d2.draw.giftId).toBe('g-exact-2')
    expect(d2.draw.triggeredRule).toBe('guaranteed_at')

    const d3 = await fetch(`${srv.baseUrl}/api/machines/default/draw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-player-id': 'p1' },
      body: JSON.stringify({ timeMs: 1000 }),
    }).then((r) => r.json())
    expect(d3.draw.drawNumber).toBe(3)

    // Within first 3 draws, g-pity-3 MUST have been drawn
    const firstThreeIds = [d1.draw.giftId, d2.draw.giftId, d3.draw.giftId]
    expect(firstThreeIds).toContain('g-pity-3')
    if (d3.draw.giftId === 'g-pity-3' && d1.draw.giftId !== 'g-pity-3') {
      expect(d3.draw.triggeredRule).toBe('pity_within')
    }

    const d4 = await fetch(`${srv.baseUrl}/api/machines/default/draw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-player-id': 'p2' },
      body: JSON.stringify({ timeMs: 1000 }),
    }).then((r) => r.json())
    expect(d4.draw.drawNumber).toBe(4)
    expect(d4.publicData.remainingDraws).toBe(0)
    expect(d4.publicData.inStockGiftCount).toBe(0)
    expect(d4.publicData.previewImageUrls).toEqual([])

    // 5th draw hits total draw limit -> 409 draw_limit_reached
    const d5 = await fetch(`${srv.baseUrl}/api/machines/default/draw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-player-id': 'p3' },
      body: JSON.stringify({ timeMs: 1000 }),
    })
    expect(d5.status).toBe(409)
    const d5Body = await d5.json()
    expect(d5Body.reason).toBe('draw_limit_reached')

    // Raise maxDraws to 10 -> now all stock is 0 so next draw returns 409 out_of_stock
    await fetch(`${srv.baseUrl}/api/machines/default/admin/config`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ maxDraws: 10 }),
    })
    const outOfStockRes = await fetch(`${srv.baseUrl}/api/machines/default/draw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-player-id': 'p3' },
      body: JSON.stringify({ timeMs: 1000 }),
    })
    expect(outOfStockRes.status).toBe(409)
    const outOfStockBody = await outOfStockRes.json()
    expect(outOfStockBody.reason).toBe('out_of_stock')

    // Test per_player draw limit mode on a clean cloned machine
    const cloned = await fetch(`${srv.baseUrl}/api/machines/default/admin/clone`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        config: { drawLimitMode: 'per_player', maxDraws: 2, allowDuplicate: true },
        gifts: [
          { id: 'pp-1', name: '糖果', emoji: '🍬', color: '#FFAFCC', weight: 10, stock: null, enabled: true },
        ],
      }),
    }).then((r) => r.json())

    const ppShortId = cloned.machine.shortId as string
    const p1d1 = await fetch(`${srv.baseUrl}/api/machines/${ppShortId}/draw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-player-id': 'player-one' },
      body: JSON.stringify({ timeMs: 800 }),
    }).then((r) => r.json())
    expect(p1d1.publicData.remainingDraws).toBe(1)

    const p1d2 = await fetch(`${srv.baseUrl}/api/machines/${ppShortId}/draw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-player-id': 'player-one' },
      body: JSON.stringify({ timeMs: 800 }),
    }).then((r) => r.json())
    expect(p1d2.publicData.remainingDraws).toBe(0)

    const p1d3 = await fetch(`${srv.baseUrl}/api/machines/${ppShortId}/draw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-player-id': 'player-one' },
      body: JSON.stringify({ timeMs: 800 }),
    })
    expect(p1d3.status).toBe(409)

    // Player two still has 2 remaining draws
    const p2Pub = await fetch(`${srv.baseUrl}/api/machines/${ppShortId}/public`, {
      headers: { 'x-player-id': 'player-two' },
    }).then((r) => r.json())
    expect(p2Pub.remainingDraws).toBe(2)

    const p2d1 = await fetch(`${srv.baseUrl}/api/machines/${ppShortId}/draw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-player-id': 'player-two' },
      body: JSON.stringify({ timeMs: 800 }),
    })
    expect(p2d1.status).toBe(200)
  })

  it('migrates legacy data/store.json automatically into SQLite on first boot', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claw-sqlite-test-'))
    const legacyPath = path.join(tmpDir, 'store.json')
    const dbPath = path.join(tmpDir, 'claw.db')
    cleanups.push(() => {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    })

    fs.writeFileSync(
      legacyPath,
      JSON.stringify({
        adminPassword: 'my-secret-pwd',
        config: {
          machineTitle: '旧版迁移测试机',
          recipientName: '老朋友',
        },
        gifts: [{ id: 'old-1', name: '复古黑胶唱片', emoji: '💿', color: '#FFE599', weight: 20, enabled: true }],
        logs: [
          {
            id: 'old-log-1',
            giftId: 'old-1',
            giftName: '复古黑胶唱片',
            giftEmoji: '💿',
            recipientName: '老朋友',
            at: 1700000000000,
          },
        ],
      }),
      'utf-8',
    )

    const db = new ClawDatabase(dbPath, { legacyStorePath: legacyPath })
    cleanups.push(() => db.close())

    const def = db.getDefaultMachine()
    const pub = db.getPublicData(def.id)
    expect(pub.config.machineTitle).toBe('旧版迁移测试机')
    expect(pub.config.recipientName).toBe('老朋友')
    expect(pub.giftCount).toBe(1)
    expect(pub.recentDrawsCount).toBe(1)
    expect(db.verifyAdminPassword(def.id, 'my-secret-pwd')).toBe(true)
    expect(db.verifyAdminPassword(def.id, '123456')).toBe(false)
  })

  it('safely upgrades an older V1 SQLite schema without losing existing machines, gifts, or logs', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claw-v1-upgrade-'))
    const dbPath = path.join(tmpDir, 'claw.db')
    cleanups.push(() => {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    })

    // Seed a V1 database lacking new columns & user tables
    const raw = new DatabaseSync(dbPath)
    raw.exec(`
      CREATE TABLE machines (
        id TEXT PRIMARY KEY,
        short_id TEXT NOT NULL UNIQUE,
        passcode TEXT NOT NULL UNIQUE,
        admin_password_hash TEXT NOT NULL,
        machine_title TEXT NOT NULL,
        recipient_name TEXT NOT NULL,
        subtitle TEXT NOT NULL,
        birthday_wish TEXT NOT NULL,
        pure_mode INTEGER NOT NULL DEFAULT 0,
        steady_grip INTEGER NOT NULL DEFAULT 1,
        difficulty TEXT NOT NULL DEFAULT 'easy',
        allow_duplicate INTEGER NOT NULL DEFAULT 1,
        owner_id TEXT,
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE gifts (
        id TEXT NOT NULL,
        machine_id TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        name TEXT NOT NULL,
        emoji TEXT NOT NULL DEFAULT '🎁',
        description TEXT NOT NULL DEFAULT '',
        image_url TEXT NOT NULL DEFAULT '',
        source_url TEXT NOT NULL DEFAULT '',
        color TEXT NOT NULL DEFAULT '#FFAFCC',
        weight INTEGER NOT NULL DEFAULT 10,
        stock INTEGER,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (machine_id, id)
      );
      CREATE TABLE draw_logs (
        id TEXT PRIMARY KEY,
        machine_id TEXT NOT NULL,
        gift_id TEXT NOT NULL,
        gift_name TEXT NOT NULL,
        gift_emoji TEXT NOT NULL,
        gift_description TEXT NOT NULL DEFAULT '',
        gift_image_url TEXT NOT NULL DEFAULT '',
        gift_color TEXT NOT NULL DEFAULT '#FFAFCC',
        recipient_name TEXT NOT NULL,
        birthday_wish TEXT NOT NULL DEFAULT '',
        toy_rarity TEXT NOT NULL DEFAULT 'common',
        time_ms INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE admin_sessions (
        token TEXT PRIMARY KEY,
        machine_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
    `)
    raw
      .prepare(
        `INSERT INTO machines VALUES ('default', 'v1test', 'V1CODE', '123456', 'V1娃娃机', '老友', '副标题', '祝福语', 0, 1, 'easy', 1, NULL, 1, 1000, 1000)`,
      )
      .run()
    raw
      .prepare(
        `INSERT INTO gifts VALUES ('v1-g1', 'default', 0, 'V1礼物', '🎁', '', '', '', '#FFAFCC', 10, NULL, 1, 1000)`,
      )
      .run()
    raw
      .prepare(
        `INSERT INTO draw_logs VALUES ('v1-log1', 'default', 'v1-g1', 'V1礼物', '🎁', '', '', '#FFAFCC', '老友', '祝福语', 'common', 1200, 1000)`,
      )
      .run()
    raw.close()

    const db = new ClawDatabase(dbPath)
    cleanups.push(() => db.close())

    const pub = db.getPublicData('default')
    expect(pub.shortId).toBe('v1test')
    expect(pub.config.machineTitle).toBe('V1娃娃机')
    expect(pub.config.drawLimitMode).toBe('unlimited')
    expect(pub.config.showGiftPreviewIn3D).toBe(false)
    expect(pub.giftCount).toBe(1)
    expect(pub.recentDrawsCount).toBe(1)
  })
})
