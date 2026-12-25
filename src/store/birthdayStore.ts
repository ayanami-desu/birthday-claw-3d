import { create } from 'zustand'
import { extractShortIdFromPathname } from '../../shared/passcode.js'
import type {
  AdminDataResponse,
  BirthdayConfig,
  DrawRecord,
  GiftItem,
  MachineSummary,
  PasscodeLookupResult,
  PublicData,
  UserProfile,
} from '../../shared/types.js'

export type {
  AdminDataResponse,
  BirthdayConfig,
  DrawRecord,
  GiftItem,
  MachineSummary,
  PasscodeLookupResult,
  PublicData,
  UserProfile,
}

export const DEFAULT_CONFIG: BirthdayConfig = {
  machineTitle: '生日惊喜娃娃机',
  recipientName: '亲爱的寿星',
  subtitle: '摇杆瞄准 · 无限次抓取你的专属生日礼物',
  birthdayWish: '祝你生日快乐！愿新的一岁平安顺遂，所有小愿望都一一实现 🎂✨',
  pureMode: false,
  steadyGrip: true,
  difficulty: 'easy',
  allowDuplicate: true,
  showGiftPreviewIn3D: false,
  drawLimitMode: 'unlimited',
  maxDraws: 3,
}

export const DEFAULT_GIFTS: GiftItem[] = [
  { id: 'gift-1', name: '富士拍立得相机', emoji: '📷', description: '记录每一个闪闪发光的瞬间，定格今天的快乐！', imageUrl: '', color: '#FFAFCC', weight: 10, stock: null, pityWithinDraws: null, guaranteedAtDraw: null, enabled: true },
  { id: 'gift-2', name: '疗愈香薰蜡烛礼盒', emoji: '🕯️', description: '伴着温柔木质花香入眠，愿你每天都被松弛感包围。', imageUrl: '', color: '#FFE599', weight: 15, stock: null, pityWithinDraws: null, guaranteedAtDraw: null, enabled: true },
  { id: 'gift-3', name: '永生乐高花束', emoji: '💐', description: '一束永不凋谢的花，祝你新的一岁永远灿烂热烈。', imageUrl: '', color: '#A8E6CF', weight: 12, stock: null, pityWithinDraws: null, guaranteedAtDraw: null, enabled: true },
  { id: 'gift-4', name: '软乎乎 Jellycat 玩偶', emoji: '🧸', description: '送你一个超好rua的毛绒搭子，开心难过都能抱一抱。', imageUrl: '', color: '#A2D2FF', weight: 12, stock: null, pityWithinDraws: null, guaranteedAtDraw: null, enabled: true },
  { id: 'gift-5', name: '热门潮玩盲盒一整端', emoji: '🎁', description: '拆盒的快乐加倍，祝你手气爆棚直接开出隐藏款！', imageUrl: '', color: '#D8BBFF', weight: 10, stock: null, pityWithinDraws: null, guaranteedAtDraw: null, enabled: true },
  { id: 'gift-6', name: '一个月奶茶自由券', emoji: '🧋', description: '随时随地想喝就点，糖分和快乐我全包啦！', imageUrl: '', color: '#FFC8A2', weight: 18, stock: null, pityWithinDraws: null, guaranteedAtDraw: null, enabled: true },
  { id: 'gift-7', name: '高颜值蓝牙音箱', emoji: '🎵', description: '让喜欢的旋律随时响起，把生活调成浪漫频道。', imageUrl: '', color: '#A2D2FF', weight: 10, stock: null, pityWithinDraws: null, guaranteedAtDraw: null, enabled: true },
  { id: 'gift-8', name: '神秘心愿实现券', emoji: '✨', description: '任意挑选一件你种草已久的小礼物，由我来为你清空购物车！', imageUrl: '', color: '#FFAFCC', weight: 8, stock: null, pityWithinDraws: null, guaranteedAtDraw: null, enabled: true },
]

const ACCESS_TOKENS_MAP_KEY = 'birthday_claw_access_tokens_v1'
const USER_TOKEN_KEY = 'birthday_claw_user_token_v1'
const PLAYER_ID_KEY = 'birthday_claw_player_id'

function getOrCreatePlayerId(): string {
  if (typeof localStorage === 'undefined') return 'player-ssr'
  try {
    const existing = localStorage.getItem(PLAYER_ID_KEY)
    if (existing && existing.trim()) return existing.trim()
    const generated = `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
    localStorage.setItem(PLAYER_ID_KEY, generated)
    return generated
  } catch {
    return `p-${Math.random().toString(36).slice(2, 10)}`
  }
}

function getStoredUserToken(): string {
  if (typeof localStorage === 'undefined') return ''
  try {
    return localStorage.getItem(USER_TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

function setStoredUserToken(token: string): void {
  if (typeof localStorage === 'undefined') return
  try {
    if (token) localStorage.setItem(USER_TOKEN_KEY, token)
    else localStorage.removeItem(USER_TOKEN_KEY)
  } catch {
    // ignore storage errors
  }
}

function readAccessTokenMap(): Record<string, string> {
  if (typeof sessionStorage === 'undefined') return {}
  try {
    const raw = sessionStorage.getItem(ACCESS_TOKENS_MAP_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, string>
      if (parsed && typeof parsed === 'object') return parsed
    }
  } catch {
    // ignore storage errors
  }
  return {}
}

function getStoredAccessToken(machineKey: string): string {
  const map = readAccessTokenMap()
  return map[machineKey] || ''
}

function setStoredAccessToken(machineKey: string, token: string): void {
  if (typeof sessionStorage === 'undefined') return
  const map = readAccessTokenMap()
  if (token) {
    map[machineKey] = token
  } else {
    delete map[machineKey]
  }
  try {
    sessionStorage.setItem(ACCESS_TOKENS_MAP_KEY, JSON.stringify(map))
  } catch {
    // ignore storage errors
  }
}

function apiPrefix(routeShortId: string | null): string {
  return routeShortId ? `/api/machines/${encodeURIComponent(routeShortId)}` : '/api/machines/default'
}

function tokenKeyFor(routeShortId: string | null, machineShortId: string): string {
  return routeShortId || machineShortId || 'default'
}

async function fetchJsonSafe(
  url: string,
  init?: RequestInit,
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> } | null> {
  try {
    const res = await fetch(url, init)
    const ct = res.headers.get('content-type') || ''
    if (!ct.includes('application/json')) return null
    const data = (await res.json()) as Record<string, unknown>
    return { ok: res.ok, status: res.status, data }
  } catch {
    return null
  }
}

interface BirthdayStore {
  config: BirthdayConfig
  boxColors: string[]
  previewImageUrls: string[]
  giftCount: number
  inStockGiftCount: number
  recentDrawsCount: number
  playerDrawsCount: number
  remainingDraws: number | null
  loaded: boolean
  demoAccountEnabled: boolean
  routeShortId: string | null
  machineShortId: string
  machinePasscode: string
  isDefaultMachine: boolean
  machineNotFound: boolean
  requiresAccessPassword: boolean
  accessGranted: boolean
  hasAccessPassword: boolean
  activeDraw: DrawRecord | null
  drawLoading: boolean
  drawError: string
  adminOpen: boolean
  adminOwnerId: string | null
  adminGifts: GiftItem[]
  adminLogs: DrawRecord[]
  passcodeModalOpen: boolean
  detectedClipboardPasscode: PasscodeLookupResult | null
  userToken: string
  currentUser: UserProfile | null
  userMachines: MachineSummary[]

  fetchPublicConfig: (overrideShortId?: string | null) => Promise<BirthdayConfig>
  navigateToMachine: (shortId: string) => Promise<BirthdayConfig>
  navigateToHome: () => Promise<BirthdayConfig>
  lookupPasscode: (code: string) => Promise<{ ok: boolean; result?: PasscodeLookupResult; error?: string }>
  lookupShortId: (shortId: string) => Promise<{ ok: boolean; result?: PasscodeLookupResult; error?: string }>
  setPasscodeModalOpen: (open: boolean) => void
  setDetectedClipboardPasscode: (result: PasscodeLookupResult | null) => void
  unlockMachineAccess: (password: string) => Promise<{ ok: boolean; error?: string }>
  triggerDraw: (timeMs: number, toyRarity: string) => Promise<DrawRecord | null>
  clearActiveDraw: () => void
  setAdminOpen: (open: boolean) => void
  fetchAdminData: () => Promise<boolean>
  saveAdminConfig: (patch: Partial<BirthdayConfig>) => Promise<{ ok: boolean; error?: string }>
  saveAdminGifts: (gifts: GiftItem[]) => Promise<{ ok: boolean; error?: string }>
  resetAdminGifts: () => Promise<{ ok: boolean; error?: string }>
  clearAdminLogs: () => Promise<{ ok: boolean; error?: string }>
  saveAccessPassword: (accessPassword: string) => Promise<{ ok: boolean; error?: string }>
  rotatePasscode: () => Promise<{ ok: boolean; passcode?: string; error?: string }>
  cloneAsNewMachine: (
    config: BirthdayConfig,
    gifts: GiftItem[],
    forcePureMode?: boolean,
  ) => Promise<{ ok: boolean; machine?: MachineSummary; error?: string }>
  fetchCurrentUser: () => Promise<UserProfile | null>
  registerUser: (
    username: string,
    password: string,
    displayName: string,
  ) => Promise<{ ok: boolean; user?: UserProfile; error?: string }>
  loginUser: (
    username: string,
    password: string,
  ) => Promise<{ ok: boolean; user?: UserProfile; error?: string }>
  logoutUser: () => Promise<void>
  createUserMachine: (payload: {
    config: BirthdayConfig
    gifts: GiftItem[]
    accessPassword?: string
  }) => Promise<{ ok: boolean; machine?: MachineSummary; publicData?: PublicData; error?: string }>
  deleteUserMachine: (shortId: string) => Promise<{ ok: boolean; error?: string }>
}

export const useBirthdayStore = create<BirthdayStore>((set, get) => {
  const buildUserHeaders = (extra: Record<string, string> = {}): Record<string, string> => {
    const headers: Record<string, string> = { ...extra }
    const { userToken } = get()
    if (userToken) headers['x-user-token'] = userToken
    return headers
  }

  const buildPublicHeaders = (
    routeShortId: string | null,
    extra: Record<string, string> = {},
  ): Record<string, string> => {
    const headers: Record<string, string> = {
      'x-player-id': getOrCreatePlayerId(),
      ...extra,
    }
    const key = tokenKeyFor(routeShortId, get().machineShortId)
    const accessToken =
      getStoredAccessToken(key) ||
      (routeShortId ? getStoredAccessToken(routeShortId) : getStoredAccessToken('default'))
    if (accessToken) {
      headers['x-access-token'] = accessToken
    }
    return headers
  }

  const applyPublicData = (data: PublicData) => {
    const cfg = { ...DEFAULT_CONFIG, ...data.config }
    const requiresAccess = Boolean(data.requiresAccessPassword)
    set({
      config: cfg,
      boxColors: data.boxColors?.length ? data.boxColors : get().boxColors,
      previewImageUrls: Array.isArray(data.previewImageUrls) ? data.previewImageUrls : [],
      giftCount: data.giftCount ?? 0,
      inStockGiftCount: data.inStockGiftCount ?? data.giftCount ?? 0,
      recentDrawsCount: data.recentDrawsCount ?? 0,
      playerDrawsCount: data.playerDrawsCount ?? 0,
      remainingDraws: data.remainingDraws ?? null,
      machineShortId: data.shortId || get().machineShortId,
      machinePasscode: data.passcode || get().machinePasscode,
      isDefaultMachine: Boolean(data.isDefault),
      requiresAccessPassword: requiresAccess,
      accessGranted: requiresAccess ? Boolean(data.accessGranted) : true,
      demoAccountEnabled: Boolean(data.demoAccountEnabled),
    })
  }

  return {
    config: DEFAULT_CONFIG,
    boxColors: ['#FFAFCC', '#FFE599', '#A8E6CF', '#A2D2FF', '#D8BBFF'],
    previewImageUrls: [],
    giftCount: DEFAULT_GIFTS.length,
    inStockGiftCount: DEFAULT_GIFTS.length,
    recentDrawsCount: 0,
    playerDrawsCount: 0,
    remainingDraws: null,
    loaded: false,
    demoAccountEnabled: false,
    routeShortId:
      typeof window !== 'undefined' ? extractShortIdFromPathname(window.location.pathname) : null,
    machineShortId: '',
    machinePasscode: '',
    isDefaultMachine: true,
    machineNotFound: false,
    requiresAccessPassword: false,
    accessGranted: true,
    hasAccessPassword: false,
    activeDraw: null,
    drawLoading: false,
    drawError: '',
    adminOpen: false,
    adminOwnerId: null,
    adminGifts: DEFAULT_GIFTS,
    adminLogs: [],
    passcodeModalOpen: false,
    detectedClipboardPasscode: null,
    userToken: getStoredUserToken(),
    currentUser: null,
    userMachines: [],

    fetchPublicConfig: async (overrideShortId) => {
      const routeShortId =
        overrideShortId !== undefined
          ? overrideShortId
          : typeof window !== 'undefined'
            ? extractShortIdFromPathname(window.location.pathname)
            : null

      const endpoint = `${apiPrefix(routeShortId)}/public`
      const res = await fetchJsonSafe(endpoint, {
        headers: buildPublicHeaders(routeShortId),
        cache: 'no-store',
      })
      if (res) {
        if (res.status === 404 && routeShortId) {
          set({
            loaded: true,
            routeShortId,
            machineShortId: '',
            machinePasscode: '',
            isDefaultMachine: false,
            machineNotFound: true,
            requiresAccessPassword: false,
            accessGranted: true,
            drawError: '',
          })
          return get().config
        }
        if (res.ok) {
          const data = res.data as unknown as PublicData
          const cfg = { ...DEFAULT_CONFIG, ...data.config }
          const resolvedShortId = data.shortId || routeShortId || ''
          applyPublicData(data)
          set({
            loaded: true,
            routeShortId,
            machineShortId: resolvedShortId,
            machinePasscode: data.passcode || '',
            isDefaultMachine: Boolean(data.isDefault),
            machineNotFound: false,
            drawError: '',
          })
          return cfg
        }
      }

      set({
        loaded: true,
        routeShortId,
        drawError: '服务连接异常，请稍后刷新重试',
      })
      return get().config
    },

    navigateToMachine: async (shortId) => {
      const clean = shortId.trim().toLowerCase()
      if (typeof window !== 'undefined') {
        const targetPath = `/m/${encodeURIComponent(clean)}`
        if (window.location.pathname !== targetPath) {
          window.history.pushState(null, '', targetPath)
        }
      }
      set({
        passcodeModalOpen: false,
        detectedClipboardPasscode: null,
        activeDraw: null,
        drawError: '',
      })
      return get().fetchPublicConfig(clean)
    },

    navigateToHome: async () => {
      if (typeof window !== 'undefined' && window.location.pathname !== '/') {
        window.history.pushState(null, '', '/')
      }
      set({
        passcodeModalOpen: false,
        detectedClipboardPasscode: null,
        machineNotFound: false,
        activeDraw: null,
        drawError: '',
      })
      return get().fetchPublicConfig(null)
    },

    lookupPasscode: async (code) => {
      const res = await fetchJsonSafe(`/api/passcodes/${encodeURIComponent(code.trim().toUpperCase())}`, {
        cache: 'no-store',
      })
      if (!res) return { ok: false, error: '网络连接失败，请稍后重试' }
      if (!res.ok) return { ok: false, error: String(res.data.error || '未找到对应口令，请核对 6 位口令码') }
      return { ok: true, result: res.data as unknown as PasscodeLookupResult }
    },

    lookupShortId: async (shortId) => {
      const res = await fetchJsonSafe(`/api/machines/${encodeURIComponent(shortId.trim().toLowerCase())}/public`, {
        headers: { 'x-player-id': getOrCreatePlayerId() },
        cache: 'no-store',
      })
      if (!res) return { ok: false, error: '网络连接失败，请稍后重试' }
      if (!res.ok) return { ok: false, error: String(res.data.error || '未找到对应的娃娃机短链') }
      const pub = res.data as unknown as PublicData
      return {
        ok: true,
        result: {
          shortId: pub.shortId,
          passcode: pub.passcode,
          machineTitle: pub.config.machineTitle,
          recipientName: pub.config.recipientName,
          requiresAccessPassword: pub.requiresAccessPassword,
        },
      }
    },

    setPasscodeModalOpen: (open) => set({ passcodeModalOpen: open }),
    setDetectedClipboardPasscode: (result) => set({ detectedClipboardPasscode: result }),

    unlockMachineAccess: async (password) => {
      const routeShortId = get().routeShortId
      const res = await fetchJsonSafe(`${apiPrefix(routeShortId)}/access`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-player-id': getOrCreatePlayerId(),
        },
        body: JSON.stringify({ password }),
      })
      if (!res) return { ok: false, error: '网络连接失败，请稍后重试' }
      if (!res.ok) return { ok: false, error: String(res.data.error || '访问密码不正确，请重试') }
      const accessToken = String(res.data.accessToken || '')
      const pub = res.data.publicData as PublicData | undefined
      const key = tokenKeyFor(routeShortId, pub?.shortId || get().machineShortId)
      if (accessToken) {
        setStoredAccessToken(key, accessToken)
        if (pub?.shortId) setStoredAccessToken(pub.shortId, accessToken)
        if (get().isDefaultMachine || pub?.isDefault) setStoredAccessToken('default', accessToken)
      }
      if (pub) {
        applyPublicData(pub)
      }
      set({ accessGranted: true, drawError: '' })
      return { ok: true }
    },

    triggerDraw: async (timeMs, toyRarity) => {
      set({ drawLoading: true, drawError: '' })
      const res = await fetchJsonSafe(`${apiPrefix(get().routeShortId)}/draw`, {
        method: 'POST',
        headers: buildPublicHeaders(get().routeShortId, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ timeMs, toyRarity }),
      })
      if (!res) {
        set({
          activeDraw: null,
          drawLoading: false,
          drawError: '网络连接失败，未能开启盲盒，请稍后重试',
        })
        return null
      }
      if (res.ok) {
        const payload = res.data as unknown as { draw: DrawRecord; publicData: PublicData }
        applyPublicData(payload.publicData)
        set({
          activeDraw: payload.draw,
          drawLoading: false,
          drawError: '',
        })
        return payload.draw
      }
      if (res.data.publicData) {
        applyPublicData(res.data.publicData as PublicData)
      }
      if (res.status === 403 && res.data.requiresAccessPassword) {
        set({ requiresAccessPassword: true, accessGranted: false })
      }
      set({
        activeDraw: null,
        drawLoading: false,
        drawError: String(res.data.error || '本次无法抽取礼物'),
      })
      return null
    },

    clearActiveDraw: () => set({ activeDraw: null, drawError: '' }),
    setAdminOpen: (open) => set({ adminOpen: open }),

    fetchAdminData: async () => {
      const { userToken, routeShortId } = get()
      if (!userToken) return false

      const res = await fetchJsonSafe(`${apiPrefix(routeShortId)}/admin/data`, {
        headers: buildUserHeaders(),
        cache: 'no-store',
      })
      if (!res || !res.ok) return false

      const payload = res.data as unknown as AdminDataResponse
      set({
        config: { ...DEFAULT_CONFIG, ...payload.config },
        adminGifts: Array.isArray(payload.gifts) ? payload.gifts : [],
        adminLogs: Array.isArray(payload.logs) ? payload.logs : [],
        adminOwnerId: payload.machine?.ownerId ?? null,
        machineShortId: payload.machine?.shortId || get().machineShortId,
        machinePasscode: payload.machine?.passcode || get().machinePasscode,
        isDefaultMachine: Boolean(payload.machine?.isDefault),
        hasAccessPassword: Boolean(payload.hasAccessPassword ?? payload.machine?.hasAccessPassword),
        userMachines: Array.isArray(payload.machines) ? payload.machines : get().userMachines,
      })
      return true
    },

    saveAdminConfig: async (patch) => {
      const merged: BirthdayConfig = { ...get().config, ...patch }
      const res = await fetchJsonSafe(`${apiPrefix(get().routeShortId)}/admin/config`, {
        method: 'PUT',
        headers: buildUserHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(merged),
      })
      if (!res) return { ok: false, error: '网络连接失败，请稍后重试' }
      if (!res.ok) return { ok: false, error: String(res.data.error || '保存失败') }
      const pub = res.data.publicData as PublicData | undefined
      if (pub) applyPublicData(pub)
      set({
        config: { ...DEFAULT_CONFIG, ...(res.data.config as Partial<BirthdayConfig>) },
      })
      return { ok: true }
    },

    saveAdminGifts: async (gifts) => {
      const res = await fetchJsonSafe(`${apiPrefix(get().routeShortId)}/admin/gifts`, {
        method: 'PUT',
        headers: buildUserHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ gifts }),
      })
      if (!res) return { ok: false, error: '网络连接失败，请稍后重试' }
      if (!res.ok) return { ok: false, error: String(res.data.error || '保存礼物失败') }
      const pub = res.data.publicData as PublicData | undefined
      if (pub) applyPublicData(pub)
      set({ adminGifts: res.data.gifts as GiftItem[] })
      return { ok: true }
    },

    resetAdminGifts: async () => {
      const res = await fetchJsonSafe(`${apiPrefix(get().routeShortId)}/admin/gifts/reset`, {
        method: 'POST',
        headers: buildUserHeaders(),
      })
      if (!res) return { ok: false, error: '网络连接失败，请稍后重试' }
      if (!res.ok) return { ok: false, error: String(res.data.error || '重置失败') }
      const pub = res.data.publicData as PublicData | undefined
      if (pub) applyPublicData(pub)
      set({ adminGifts: res.data.gifts as GiftItem[] })
      return { ok: true }
    },

    clearAdminLogs: async () => {
      const res = await fetchJsonSafe(`${apiPrefix(get().routeShortId)}/admin/logs`, {
        method: 'DELETE',
        headers: buildUserHeaders(),
      })
      if (!res) return { ok: false, error: '网络连接失败，请稍后重试' }
      if (!res.ok) return { ok: false, error: String(res.data.error || '清空失败') }
      const pub = res.data.publicData as PublicData | undefined
      if (pub) applyPublicData(pub)
      set({ adminLogs: [], recentDrawsCount: 0, playerDrawsCount: 0 })
      return { ok: true }
    },

    saveAccessPassword: async (accessPassword) => {
      const res = await fetchJsonSafe(`${apiPrefix(get().routeShortId)}/admin/access-password`, {
        method: 'POST',
        headers: buildUserHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ accessPassword }),
      })
      if (!res) return { ok: false, error: '网络连接失败，请稍后重试' }
      if (!res.ok) return { ok: false, error: String(res.data.error || '设置访问密码失败') }
      const enabled = Boolean(res.data.hasAccessPassword ?? accessPassword.trim().length > 0)
      set((s) => ({
        hasAccessPassword: enabled,
        requiresAccessPassword: enabled,
        userMachines: s.userMachines.map((m) =>
          m.shortId === s.machineShortId ? { ...m, hasAccessPassword: enabled } : m,
        ),
      }))
      return { ok: true }
    },

    rotatePasscode: async () => {
      const res = await fetchJsonSafe(`${apiPrefix(get().routeShortId)}/admin/passcode/rotate`, {
        method: 'POST',
        headers: buildUserHeaders(),
      })
      if (!res || !res.ok) {
        return { ok: false, error: String(res?.data.error || '重置口令失败') }
      }
      const machine = res.data.machine as MachineSummary
      set({
        machinePasscode: machine.passcode,
        userMachines: get().userMachines.map((m) => (m.id === machine.id ? machine : m)),
      })
      return { ok: true, passcode: machine.passcode }
    },

    cloneAsNewMachine: async (config, gifts, forcePureMode = true) => {
      const res = await fetchJsonSafe(`${apiPrefix(get().routeShortId)}/admin/clone`, {
        method: 'POST',
        headers: buildUserHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ config, gifts, forcePureMode }),
      })
      if (!res || !res.ok) {
        return { ok: false, error: String(res?.data.error || '创建专属短链失败') }
      }
      const machine = res.data.machine as MachineSummary
      if (get().userToken) {
        void get().fetchCurrentUser()
      }
      return { ok: true, machine }
    },

    fetchCurrentUser: async () => {
      const token = get().userToken
      if (!token) {
        set({ currentUser: null, userMachines: [] })
        return null
      }
      const res = await fetchJsonSafe('/api/auth/me', {
        headers: { 'x-user-token': token },
        cache: 'no-store',
      })
      if (!res) return null
      if (res.status === 401) {
        setStoredUserToken('')
        set({ userToken: '', currentUser: null, userMachines: [] })
        return null
      }
      if (!res.ok) return null
      const user = (res.data.user as UserProfile) || null
      const machines = Array.isArray(res.data.machines) ? (res.data.machines as MachineSummary[]) : []
      set({ currentUser: user, userMachines: machines })
      return user
    },

    registerUser: async (username, password, displayName) => {
      const res = await fetchJsonSafe('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, displayName }),
      })
      if (!res) return { ok: false, error: '网络连接失败，请稍后重试' }
      if (!res.ok) return { ok: false, error: String(res.data.error || '注册失败') }
      const token = String(res.data.token || res.data.userToken || '')
      const user = res.data.user as UserProfile
      const machines = Array.isArray(res.data.machines) ? (res.data.machines as MachineSummary[]) : []
      if (token) setStoredUserToken(token)
      set({ userToken: token, currentUser: user, userMachines: machines })
      if (token) {
        await get().fetchAdminData()
      }
      return { ok: true, user }
    },

    loginUser: async (username, password) => {
      const res = await fetchJsonSafe('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      })
      if (!res) return { ok: false, error: '网络连接失败，请稍后重试' }
      if (!res.ok) return { ok: false, error: String(res.data.error || '用户名或密码不正确') }
      const token = String(res.data.token || res.data.userToken || '')
      const user = res.data.user as UserProfile
      const machines = Array.isArray(res.data.machines) ? (res.data.machines as MachineSummary[]) : []
      if (token) setStoredUserToken(token)
      set({ userToken: token, currentUser: user, userMachines: machines })
      if (token) {
        await get().fetchCurrentUser()
        await get().fetchAdminData()
      }
      return { ok: true, user }
    },

    logoutUser: async () => {
      const token = get().userToken
      if (token) {
        await fetchJsonSafe('/api/auth/logout', {
          method: 'POST',
          headers: { 'x-user-token': token },
        })
      }
      setStoredUserToken('')
      set({ userToken: '', currentUser: null, userMachines: [], adminOwnerId: null })
    },

    createUserMachine: async (payload) => {
      const token = get().userToken
      if (!token) {
        return { ok: false, error: '请先登录账号后再创建机器' }
      }
      const res = await fetchJsonSafe('/api/user/machines', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-token': token,
        },
        body: JSON.stringify(payload),
      })
      if (!res) return { ok: false, error: '网络连接失败，请稍后重试' }
      if (!res.ok) return { ok: false, error: String(res.data.error || '创建娃娃机失败') }
      const machine = res.data.machine as MachineSummary
      const publicData = res.data.publicData as PublicData | undefined
      const nextUserMachines = Array.isArray(res.data.machines)
        ? (res.data.machines as MachineSummary[])
        : [machine, ...get().userMachines.filter((m) => m.id !== machine.id)]
      set({ userMachines: nextUserMachines })
      return { ok: true, machine, publicData }
    },

    deleteUserMachine: async (shortId) => {
      const token = get().userToken
      if (!token) return { ok: false, error: '请先登录账号' }
      const res = await fetchJsonSafe(`/api/user/machines/${encodeURIComponent(shortId)}`, {
        method: 'DELETE',
        headers: { 'x-user-token': token },
      })
      if (!res) return { ok: false, error: '网络连接失败，请稍后重试' }
      if (!res.ok) return { ok: false, error: String(res.data.error || '删除机器失败') }
      const nextUserMachines = Array.isArray(res.data.machines)
        ? (res.data.machines as MachineSummary[])
        : get().userMachines.filter((m) => m.shortId !== shortId)
      set({ userMachines: nextUserMachines })
      if (get().machineShortId === shortId) {
        await get().navigateToHome()
      }
      return { ok: true }
    },
  }
})
