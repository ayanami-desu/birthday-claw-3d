import { useEffect, useMemo, useState } from 'react'
import QRCode from 'qrcode'
import { buildPasscodeShareText, formatPasscodeToken } from '../../shared/passcode.js'
import type { DrawLimitMode } from '../../shared/types.js'
import {
  DEFAULT_CONFIG,
  DEFAULT_GIFTS,
  useBirthdayStore,
  type BirthdayConfig,
  type GiftItem,
  type MachineSummary,
} from '../store/birthdayStore'
import { useGameStore } from '../store/gameStore'
import { sound } from '../audio/soundManager'
import { uploadGiftImage } from '../utils/imageUpload'

type AdminView = 'step1' | 'step2' | 'step3' | 'logs' | 'machines'
type UserAuthMode = 'login' | 'register'

const COLOR_SWATCHES = ['#FFAFCC', '#FFE599', '#A8E6CF', '#A2D2FF', '#D8BBFF', '#FFC8A2']

function buildShortMachineUrl(shortId: string): string {
  if (typeof window === 'undefined') return `/m/${shortId}`
  return `${window.location.origin}/m/${shortId}`
}

function fallbackCopyText(text: string): boolean {
  try {
    const el = document.createElement('textarea')
    el.value = text
    el.setAttribute('readonly', '')
    el.style.position = 'fixed'
    el.style.opacity = '0'
    el.style.pointerEvents = 'none'
    document.body.appendChild(el)
    el.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(el)
    return ok
  } catch {
    return false
  }
}

async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      const ok = await Promise.race<boolean>([
        navigator.clipboard.writeText(text).then(() => true),
        new Promise<boolean>((resolve) => window.setTimeout(() => resolve(false), 600)),
      ])
      if (ok) return true
    } catch {
      // fall through to execCommand copy
    }
  }
  return fallbackCopyText(text)
}

function parseOptionalPositiveInt(raw: string, minValue: number): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const num = Math.floor(Number(trimmed))
  if (!Number.isFinite(num)) return null
  return Math.max(minValue, num)
}

function summarizeGiftStrategy(gift: GiftItem): string {
  const parts = [`权重 ${gift.weight}`]
  if (gift.stock != null) parts.push(`库存 ${gift.stock}`)
  if (gift.guaranteedAtDraw != null) parts.push(`第${gift.guaranteedAtDraw}次必出`)
  if (gift.pityWithinDraws != null) parts.push(`前${gift.pityWithinDraws}次保底`)
  return parts.join(' · ')
}

export function AdminModal() {
  const adminOpen = useBirthdayStore((s) => s.adminOpen)
  const setAdminOpen = useBirthdayStore((s) => s.setAdminOpen)
  const adminOwnerId = useBirthdayStore((s) => s.adminOwnerId)
  const fetchAdminData = useBirthdayStore((s) => s.fetchAdminData)
  const config = useBirthdayStore((s) => s.config)
  const adminGifts = useBirthdayStore((s) => s.adminGifts)
  const adminLogs = useBirthdayStore((s) => s.adminLogs)
  const machineShortId = useBirthdayStore((s) => s.machineShortId)
  const machinePasscode = useBirthdayStore((s) => s.machinePasscode)
  const isDefaultMachine = useBirthdayStore((s) => s.isDefaultMachine)
  const hasAccessPassword = useBirthdayStore((s) => s.hasAccessPassword)
  const demoAccountEnabled = useBirthdayStore((s) => s.demoAccountEnabled)
  const userToken = useBirthdayStore((s) => s.userToken)
  const currentUser = useBirthdayStore((s) => s.currentUser)
  const userMachines = useBirthdayStore((s) => s.userMachines)

  const saveAdminConfig = useBirthdayStore((s) => s.saveAdminConfig)
  const saveAdminGifts = useBirthdayStore((s) => s.saveAdminGifts)
  const resetAdminGifts = useBirthdayStore((s) => s.resetAdminGifts)
  const clearAdminLogs = useBirthdayStore((s) => s.clearAdminLogs)
  const saveAccessPassword = useBirthdayStore((s) => s.saveAccessPassword)
  const rotatePasscode = useBirthdayStore((s) => s.rotatePasscode)
  const cloneAsNewMachine = useBirthdayStore((s) => s.cloneAsNewMachine)
  const navigateToMachine = useBirthdayStore((s) => s.navigateToMachine)
  const navigateToHome = useBirthdayStore((s) => s.navigateToHome)
  const loginUser = useBirthdayStore((s) => s.loginUser)
  const registerUser = useBirthdayStore((s) => s.registerUser)
  const logoutUser = useBirthdayStore((s) => s.logoutUser)
  const createUserMachine = useBirthdayStore((s) => s.createUserMachine)
  const deleteUserMachine = useBirthdayStore((s) => s.deleteUserMachine)

  const updateGameSettings = useGameStore((s) => s.updateSettings)
  const restartGame = useGameStore((s) => s.restartGame)

  const [view, setView] = useState<AdminView>('step1')
  const [userAuthMode, setUserAuthMode] = useState<UserAuthMode>('login')

  // User auth state
  const [usernameInput, setUsernameInput] = useState('')
  const [displayNameInput, setDisplayNameInput] = useState('')
  const [userPasswordInput, setUserPasswordInput] = useState('')

  const [authError, setAuthError] = useState('')
  const [authLoading, setAuthLoading] = useState(false)

  // Local editable drafts
  const [cfgDraft, setCfgDraft] = useState<BirthdayConfig>(config)
  const [giftsDraft, setGiftsDraft] = useState<GiftItem[]>(adminGifts)
  const [accessPwdInput, setAccessPwdInput] = useState('')
  const [clonedMachine, setClonedMachine] = useState<MachineSummary | null>(null)
  const [includeShortUrlInCopy, setIncludeShortUrlInCopy] = useState(true)
  const [showQrCode, setShowQrCode] = useState(false)
  const [qrDataUrl, setQrDataUrl] = useState('')
  const [toast, setToast] = useState('')
  const [saving, setSaving] = useState(false)

  // Gift editor UI states
  const [uploadingGiftId, setUploadingGiftId] = useState<string | null>(null)
  const [expandedStrategy, setExpandedStrategy] = useState<Record<string, boolean>>({})

  // Create new machine inline form in "我的机器"
  const [creatingMachineOpen, setCreatingMachineOpen] = useState(false)
  const [newMachineTitle, setNewMachineTitle] = useState('给朋友的生日娃娃机')
  const [newRecipientName, setNewRecipientName] = useState('亲爱的寿星')
  const [newBirthdayWish, setNewBirthdayWish] = useState(DEFAULT_CONFIG.birthdayWish)
  const [newMachineAccessPwd, setNewMachineAccessPwd] = useState('')
  const [confirmDeleteShortId, setConfirmDeleteShortId] = useState<string | null>(null)

  const isLoggedIn = Boolean(currentUser)
  const canEditCurrentMachine = Boolean(
    currentUser &&
      (adminOwnerId === currentUser.id ||
        userMachines.some((m) => m.shortId === machineShortId)),
  )

  useEffect(() => {
    if (!adminOpen || !userToken) return
    void fetchAdminData().then((ok) => {
      if (!ok && currentUser) {
        setView('machines')
      }
    })
  }, [adminOpen, userToken, currentUser, fetchAdminData])

  useEffect(() => {
    setCfgDraft(config)
  }, [config])

  useEffect(() => {
    setGiftsDraft(adminGifts)
  }, [adminGifts])

  useEffect(() => {
    if (!toast) return
    const id = window.setTimeout(() => setToast(''), 3000)
    return () => window.clearTimeout(id)
  }, [toast])

  // Target machine for Step 3 Share (newly cloned machine if just created, otherwise current machine)
  const shareTarget = useMemo(() => {
    if (clonedMachine) {
      return {
        shortId: clonedMachine.shortId,
        passcode: clonedMachine.passcode,
        machineTitle: clonedMachine.machineTitle,
        recipientName: clonedMachine.recipientName,
        hasAccessPassword: clonedMachine.hasAccessPassword,
        isNewClone: true,
      }
    }
    return {
      shortId: machineShortId,
      passcode: machinePasscode,
      machineTitle: cfgDraft.machineTitle,
      recipientName: cfgDraft.recipientName,
      hasAccessPassword,
      isNewClone: false,
    }
  }, [
    clonedMachine,
    machineShortId,
    machinePasscode,
    cfgDraft.machineTitle,
    cfgDraft.recipientName,
    hasAccessPassword,
  ])

  const activeShareUrl = useMemo(() => {
    return shareTarget.shortId ? buildShortMachineUrl(shareTarget.shortId) : ''
  }, [shareTarget.shortId])

  const passcodeShareText = useMemo(() => {
    if (!shareTarget.passcode) return ''
    return buildPasscodeShareText({
      recipientName: shareTarget.recipientName,
      machineTitle: shareTarget.machineTitle,
      passcode: shareTarget.passcode,
      includeUrl: includeShortUrlInCopy && activeShareUrl ? activeShareUrl : undefined,
    })
  }, [shareTarget, includeShortUrlInCopy, activeShareUrl])

  // Generate QR code only when Step 3 is active, QR option is enabled, and a URL exists
  useEffect(() => {
    if (!adminOpen || view !== 'step3' || !showQrCode || !activeShareUrl) {
      setQrDataUrl('')
      return
    }
    let cancelled = false
    void QRCode.toDataURL(activeShareUrl, {
      width: 240,
      margin: 2,
      color: { dark: '#46294a', light: '#fffdf9' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url)
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('')
      })
    return () => {
      cancelled = true
    }
  }, [adminOpen, view, showQrCode, activeShareUrl])

  if (!adminOpen) return null

  const close = () => {
    sound.play('click')
    setAdminOpen(false)
    if (window.location.hash === '#admin') {
      history.replaceState(null, '', window.location.pathname + window.location.search)
    }
  }

  const handleDemoLogin = async () => {
    setAuthError('')
    setAuthLoading(true)
    const res = await loginUser('demo', 'demo1234')
    setAuthLoading(false)
    if (!res.ok) {
      setAuthError(res.error || 'Demo 账号登录失败，可能已在服务端禁用')
      return
    }
    const machines = useBirthdayStore.getState().userMachines
    if (machines.length > 0) {
      await handleSwitchMachine(machines[0])
      setToast('已登录 Demo 账号并进入示例娃娃机！')
    } else {
      setView('machines')
    }
    sound.play('click')
  }

  const handleUserAuth = async (e: React.FormEvent) => {
    e.preventDefault()
    setAuthError('')
    if (!usernameInput.trim() || !userPasswordInput) {
      setAuthError('请输入用户名和密码')
      return
    }
    setAuthLoading(true)
    const res =
      userAuthMode === 'login'
        ? await loginUser(usernameInput.trim(), userPasswordInput)
        : await registerUser(
            usernameInput.trim(),
            userPasswordInput,
            displayNameInput.trim() || usernameInput.trim(),
          )
    setAuthLoading(false)
    if (!res.ok) {
      setAuthError(res.error || '操作失败，请重试')
      return
    }
    setUserPasswordInput('')
    setAuthError('')
    const canEdit = await fetchAdminData()
    if (canEdit) {
      setView('step1')
    } else {
      setView('machines')
      if (userAuthMode === 'register') {
        setCreatingMachineOpen(true)
      }
    }
    sound.play('click')
  }

  const persistConfigDraft = async (): Promise<boolean> => {
    setSaving(true)
    const prevDiff = config.difficulty
    const res = await saveAdminConfig(cfgDraft)
    setSaving(false)
    if (res.ok) {
      updateGameSettings({
        steadyGrip: cfgDraft.steadyGrip,
        difficulty: cfgDraft.difficulty,
      })
      if (prevDiff !== cfgDraft.difficulty) {
        restartGame()
      }
      sound.play('click')
      return true
    }
    setToast(res.error || '保存失败')
    return false
  }

  const handleStep1SaveOnly = async (e: React.FormEvent) => {
    e.preventDefault()
    if (await persistConfigDraft()) {
      setToast('祝福与玩法设置已保存！')
    }
  }

  const handleStep1Next = async () => {
    if (await persistConfigDraft()) {
      setToast('第 1 步已保存，接下来挑礼物吧！')
      setView('step2')
    }
  }

  const persistGiftsDraft = async (): Promise<boolean> => {
    if (giftsDraft.filter((g) => g.enabled).length === 0) {
      setToast('请至少保留一个启用状态的礼物')
      return false
    }
    setSaving(true)
    const res = await saveAdminGifts(giftsDraft)
    setSaving(false)
    if (res.ok) {
      sound.play('click')
      return true
    }
    setToast(res.error || '保存失败')
    return false
  }

  const handleSaveGifts = async () => {
    if (await persistGiftsDraft()) {
      setToast('礼物清单已保存！')
    }
  }

  const handleStep2Next = async () => {
    if (await persistGiftsDraft()) {
      setToast('礼物清单已保存，去生成口令或短链吧！')
      setView('step3')
    }
  }

  const addGift = () => {
    const nextColor = COLOR_SWATCHES[giftsDraft.length % COLOR_SWATCHES.length]
    const id = `gift-${Date.now()}`
    setGiftsDraft((prev) => [
      {
        id,
        name: '新惊喜礼物',
        emoji: '🎁',
        description: '一份充满心意的生日小惊喜！',
        imageUrl: '',
        color: nextColor,
        weight: 10,
        stock: null,
        pityWithinDraws: null,
        guaranteedAtDraw: null,
        enabled: true,
      },
      ...prev,
    ])
  }

  const updateGift = (id: string, patch: Partial<GiftItem>) => {
    setGiftsDraft((prev) => prev.map((g) => (g.id === id ? { ...g, ...patch } : g)))
  }

  const removeGift = (id: string) => {
    setGiftsDraft((prev) => prev.filter((g) => g.id !== id))
  }

  const handleUploadGiftPhoto = async (giftId: string, file: File) => {
    setUploadingGiftId(giftId)
    const res = await uploadGiftImage(file, { userToken })
    setUploadingGiftId(null)
    if (!res.ok) {
      setToast(res.error)
      return
    }
    updateGift(giftId, { imageUrl: res.url })
    setToast('实物图上传成功！别忘了点击保存改动')
    sound.play('click')
  }

  const handleSaveAccessPassword = async (clear = false) => {
    const nextPwd = clear ? '' : accessPwdInput.trim()
    if (!clear && nextPwd.length > 32) {
      setToast('访问密码长度不能超过 32 位')
      return
    }
    setSaving(true)
    const res = await saveAccessPassword(nextPwd)
    setSaving(false)
    if (res.ok) {
      setAccessPwdInput('')
      setToast(nextPwd ? '已开启独立访问密码保护！' : '已取消访问密码保护')
      sound.play('click')
    } else {
      setToast(res.error || '设置访问密码失败')
    }
  }

  const handleCopyPasscode = async () => {
    if (!passcodeShareText) return
    const ok = await copyText(passcodeShareText)
    setToast(
      ok
        ? `已复制生日口令文案 ${formatPasscodeToken(shareTarget.passcode)}！`
        : '复制失败，请手动选中下方文案复制',
    )
    sound.play('click')
  }

  const handleCopyShortUrl = async () => {
    if (!activeShareUrl) return
    const ok = await copyText(activeShareUrl)
    setToast(ok ? '已复制专属短链！' : '复制失败，请长按下方输入框复制')
    sound.play('click')
  }

  const handleRotatePasscode = async () => {
    setSaving(true)
    const res = await rotatePasscode()
    setSaving(false)
    if (res.ok && res.passcode) {
      setClonedMachine(null)
      setToast(`口令已更新为 ${formatPasscodeToken(res.passcode)}`)
      sound.play('click')
    } else {
      setToast(res.error || '更新口令失败')
    }
  }

  const handleCloneNewMachine = async () => {
    const enabledCount = giftsDraft.filter((g) => g.enabled).length
    if (enabledCount === 0) {
      setToast('请至少启用 1 个礼物再创建专属机器')
      return
    }
    setSaving(true)
    const res = await cloneAsNewMachine(cfgDraft, giftsDraft, true)
    setSaving(false)
    if (res.ok && res.machine) {
      setClonedMachine(res.machine)
      setView('step3')
      const newUrl = buildShortMachineUrl(res.machine.shortId)
      const shareCopy = buildPasscodeShareText({
        recipientName: res.machine.recipientName,
        machineTitle: res.machine.machineTitle,
        passcode: res.machine.passcode,
        includeUrl: includeShortUrlInCopy ? newUrl : undefined,
      })
      const copied = await copyText(shareCopy)
      setToast(
        copied
          ? `已生成独立防剧透机器 /m/${res.machine.shortId}，口令文案已复制！`
          : `已生成独立防剧透机器 /m/${res.machine.shortId}（口令 ${formatPasscodeToken(res.machine.passcode)}）`,
      )
      sound.play('click')
    } else {
      setToast(res.error || '创建独立机器失败')
    }
  }

  const handleDownloadQr = () => {
    if (!qrDataUrl) return
    const a = document.createElement('a')
    a.href = qrDataUrl
    a.download = `birthday-claw-${shareTarget.shortId || 'share'}.png`
    a.click()
    sound.play('click')
  }

  const handleSwitchMachine = async (target: MachineSummary) => {
    setClonedMachine(null)
    const cfg = target.isDefault ? await navigateToHome() : await navigateToMachine(target.shortId)
    updateGameSettings({
      steadyGrip: cfg.steadyGrip,
      difficulty: cfg.difficulty,
    })
    restartGame()
    await fetchAdminData()
    setView('step1')
    setToast(`已切换到「${target.machineTitle}」(/m/${target.shortId})`)
    sound.play('click')
  }

  const handleCreateUserMachine = async (e: React.FormEvent) => {
    e.preventDefault()
    const freshConfig: BirthdayConfig = {
      ...DEFAULT_CONFIG,
      machineTitle: newMachineTitle.trim() || '生日惊喜娃娃机',
      recipientName: newRecipientName.trim() || '亲爱的寿星',
      birthdayWish: newBirthdayWish.trim() || DEFAULT_CONFIG.birthdayWish,
      pureMode: true,
    }
    const freshGifts = DEFAULT_GIFTS.map((g) => ({ ...g }))
    setSaving(true)
    const res = await createUserMachine({
      config: freshConfig,
      gifts: freshGifts,
      accessPassword: newMachineAccessPwd.trim() || undefined,
    })
    setSaving(false)
    if (!res.ok || !res.machine) {
      setToast(res.error || '新建娃娃机失败')
      return
    }
    setCreatingMachineOpen(false)
    setNewMachineAccessPwd('')
    await handleSwitchMachine(res.machine)
    setView('step2')
    setToast(`已创建新机器 /m/${res.machine.shortId}，现在可以挑选礼物了！`)
  }

  const handleDeleteMachine = async (shortId: string) => {
    if (confirmDeleteShortId !== shortId) {
      setConfirmDeleteShortId(shortId)
      return
    }
    setSaving(true)
    const res = await deleteUserMachine(shortId)
    setSaving(false)
    setConfirmDeleteShortId(null)
    if (res.ok) {
      setToast('已删除该娃娃机')
      sound.play('click')
    } else {
      setToast(res.error || '删除失败')
    }
  }

  const renderNonOwnerGuard = () => (
    <div className="non-owner-notice">
      <div className="non-owner-icon" aria-hidden>
        🎀
      </div>
      <h3>{isDefaultMachine ? '首页为公开试玩示例机' : '这台娃娃机属于其他创作者'}</h3>
      <p>
        {isDefaultMachine
          ? '首页示例机仅供体验展示。点击下方创建或进入你自己的专属娃娃机，即可自由定制祝福与礼物：'
          : '只有该机器的创建账号才能编辑配置与礼物池。你可以切换到自己的机器或新建一台：'}
      </p>
      <div className="non-owner-actions">
        <button
          type="button"
          className="btn macaron-primary-btn full-width"
          onClick={() => {
            setCreatingMachineOpen(true)
            setView('machines')
          }}
        >
          ＋ 创建一台我的生日娃娃机
        </button>
        {userMachines.length > 0 && (
          <button
            type="button"
            className="btn macaron-secondary-btn full-width"
            onClick={() => setView('machines')}
          >
            管理我的娃娃机 ({userMachines.length})
          </button>
        )}
      </div>
    </div>
  )

  return (
    <div className="modal-backdrop admin-backdrop" role="dialog" aria-modal="true" aria-label="娃娃机创作台">
      {!isLoggedIn ? (
        <div className="modal admin-login-card">
          <button type="button" className="modal-close light-close" aria-label="关闭" onClick={close}>
            ✕
          </button>
          <div className="admin-lock-icon" aria-hidden>
            🎁
          </div>
          <h2>我的生日娃娃机</h2>

          <form className="auth-form" onSubmit={handleUserAuth}>
            <div className="auth-mode-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={userAuthMode === 'login'}
                className={`auth-mode-tab${userAuthMode === 'login' ? ' active' : ''}`}
                onClick={() => {
                  setUserAuthMode('login')
                  setAuthError('')
                }}
              >
                登录账号
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={userAuthMode === 'register'}
                className={`auth-mode-tab${userAuthMode === 'register' ? ' active' : ''}`}
                onClick={() => {
                  setUserAuthMode('register')
                  setAuthError('')
                }}
              >
                注册新账号
              </button>
            </div>
            <p className="admin-sub">
              登录后可创建专属生日娃娃机，独立管理礼物、口令与中奖记录
            </p>
            <div className="auth-inputs-stack">
              <input
                type="text"
                className="admin-input"
                placeholder="用户名（字母/数字/下划线，3-24位）"
                value={usernameInput}
                onChange={(e) => setUsernameInput(e.target.value)}
                autoFocus
                autoComplete="username"
              />
              {userAuthMode === 'register' && (
                <input
                  type="text"
                  className="admin-input"
                  placeholder="显示昵称（如：送礼小助手，可选）"
                  value={displayNameInput}
                  onChange={(e) => setDisplayNameInput(e.target.value)}
                  maxLength={24}
                />
              )}
              <input
                type="password"
                className="admin-input"
                placeholder="账号密码（至少 4 位）"
                value={userPasswordInput}
                onChange={(e) => setUserPasswordInput(e.target.value)}
                autoComplete={userAuthMode === 'login' ? 'current-password' : 'new-password'}
              />
            </div>
            {authError && <p className="admin-error">{authError}</p>}
            <div className="btn-row auth-btn-row">
              <button type="button" className="btn macaron-secondary-btn" onClick={close}>
                先去试玩
              </button>
              <button type="submit" className="btn macaron-primary-btn" disabled={authLoading}>
                {authLoading
                  ? '处理中...'
                  : userAuthMode === 'login'
                    ? '登录进入'
                    : '注册并建机'}
              </button>
            </div>
            {demoAccountEnabled && (
              <button
                type="button"
                className="demo-login-btn"
                disabled={authLoading}
                onClick={() => void handleDemoLogin()}
              >
                ✨ 一键试用 Demo 账号（demo / demo1234）
              </button>
            )}
          </form>
        </div>
      ) : (
        <div className="modal admin-panel-card">
          <div className="admin-header">
            <div className="admin-header-info">
              <h2>🎀 {currentUser?.displayName || currentUser?.username}</h2>
              <span className="admin-header-tip">
                {`${isDefaultMachine ? '首页示例机' : `/m/${machineShortId}`}${machinePasscode ? ` · ${formatPasscodeToken(machinePasscode)}` : ''}`}
              </span>
            </div>
            <div className="admin-header-actions">
              <button
                type="button"
                className="admin-mini-btn"
                onClick={() => setView('machines')}
              >
                我的机器 ({userMachines.length})
              </button>
              <button
                type="button"
                className="admin-mini-btn primary-mini"
                onClick={() => {
                  setCreatingMachineOpen(true)
                  setView('machines')
                }}
              >
                ＋新建
              </button>
              <button
                type="button"
                className="admin-mini-btn"
                onClick={() => {
                  void logoutUser()
                  setToast('已退出登录')
                }}
              >
                退出
              </button>
              <button type="button" className="modal-close light-close static-close" aria-label="关闭" onClick={close}>
                ✕
              </button>
            </div>
          </div>

          <div className="admin-nav-strip">
            <div className="wizard-stepper" role="tablist" aria-label="极速 3 步建机">
              <button
                type="button"
                role="tab"
                aria-selected={view === 'step1'}
                className={`wizard-step${view === 'step1' ? ' active' : ''}`}
                onClick={() => setView('step1')}
              >
                <span className="wizard-num">1</span>
                <span>祝福</span>
              </button>
              <span className="wizard-arrow" aria-hidden>
                ›
              </span>
              <button
                type="button"
                role="tab"
                aria-selected={view === 'step2'}
                className={`wizard-step${view === 'step2' ? ' active' : ''}`}
                onClick={() => setView('step2')}
              >
                <span className="wizard-num">2</span>
                <span>礼物 ({giftsDraft.length})</span>
              </button>
              <span className="wizard-arrow" aria-hidden>
                ›
              </span>
              <button
                type="button"
                role="tab"
                aria-selected={view === 'step3'}
                className={`wizard-step${view === 'step3' ? ' active' : ''}`}
                onClick={() => setView('step3')}
              >
                <span className="wizard-num">3</span>
                <span>分享</span>
              </button>
            </div>

            <div className="admin-util-pills">
              <button
                type="button"
                className={`admin-util-pill${view === 'logs' ? ' active' : ''}`}
                onClick={() => {
                  setView('logs')
                  if (canEditCurrentMachine) void fetchAdminData()
                }}
              >
                记录 ({adminLogs.length})
              </button>
              <button
                type="button"
                className={`admin-util-pill${view === 'machines' ? ' active' : ''}`}
                onClick={() => setView('machines')}
              >
                我的机器 ({userMachines.length})
              </button>
            </div>
          </div>

          {toast && <div className="admin-toast">{toast}</div>}

          <div className="admin-body">
            {view !== 'machines' && !canEditCurrentMachine && renderNonOwnerGuard()}

            {view === 'step1' && canEditCurrentMachine && (
              <form className="admin-form" onSubmit={handleStep1SaveOnly}>
                <div className="step-intro-pill">
                  ✨ 第 1 步：填写机台名称、寿星昵称与生日祝福即可，其余参数已预设好！
                </div>

                <label className="admin-field">
                  <span>机台标题</span>
                  <input
                    className="admin-input"
                    value={cfgDraft.machineTitle}
                    onChange={(e) => setCfgDraft({ ...cfgDraft, machineTitle: e.target.value })}
                    maxLength={30}
                  />
                </label>

                <label className="admin-field">
                  <span>寿星昵称</span>
                  <input
                    className="admin-input"
                    value={cfgDraft.recipientName}
                    onChange={(e) => setCfgDraft({ ...cfgDraft, recipientName: e.target.value })}
                    maxLength={30}
                  />
                </label>

                <label className="admin-field">
                  <span>专属生日祝福语（中奖卡片展示）</span>
                  <textarea
                    className="admin-textarea"
                    rows={3}
                    value={cfgDraft.birthdayWish}
                    onChange={(e) => setCfgDraft({ ...cfgDraft, birthdayWish: e.target.value })}
                    maxLength={200}
                  />
                </label>

                <div className="wizard-cta-row">
                  <button
                    type="submit"
                    className="btn macaron-secondary-btn"
                    disabled={saving}
                  >
                    {saving ? '保存中...' : '仅保存'}
                  </button>
                  <button
                    type="button"
                    className="btn macaron-primary-btn wizard-next-btn"
                    disabled={saving}
                    onClick={() => void handleStep1Next()}
                  >
                    {saving ? '保存中...' : '下一步：添加礼物 →'}
                  </button>
                </div>

                <details className="admin-advanced-box">
                  <summary>⚙️ 更多玩法与安全设置</summary>
                  <div className="admin-advanced-body">
                    <label className="admin-field">
                      <span>底部引导小字</span>
                      <input
                        className="admin-input"
                        value={cfgDraft.subtitle}
                        onChange={(e) => setCfgDraft({ ...cfgDraft, subtitle: e.target.value })}
                        maxLength={80}
                      />
                    </label>

                    <div className="admin-field">
                      <span>每人 / 全局抓取次数规则</span>
                      <div className="limit-mode-pills">
                        {(
                          [
                            ['unlimited', '不限次畅玩'],
                            ['total', '限定总次数'],
                            ['per_player', '限定每人次数'],
                          ] as [DrawLimitMode, string][]
                        ).map(([mode, label]) => (
                          <button
                            key={mode}
                            type="button"
                            className={`limit-mode-pill${cfgDraft.drawLimitMode === mode ? ' active' : ''}`}
                            onClick={() => setCfgDraft({ ...cfgDraft, drawLimitMode: mode })}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      {cfgDraft.drawLimitMode !== 'unlimited' && (
                        <label className="max-draws-row">
                          <span>
                            {cfgDraft.drawLimitMode === 'total'
                              ? '本机累计最多可中奖次数：'
                              : '每位朋友最多可中奖次数：'}
                          </span>
                          <input
                            type="number"
                            min={1}
                            max={999}
                            className="admin-input weight-input"
                            value={cfgDraft.maxDraws}
                            onChange={(e) =>
                              setCfgDraft({
                                ...cfgDraft,
                                maxDraws: Math.max(1, Math.min(999, Math.floor(Number(e.target.value) || 1))),
                              })
                            }
                          />
                        </label>
                      )}
                    </div>

                    <div className="admin-toggle-list">
                      <label className="admin-switch">
                        <div>
                          <strong>3D 橱窗透明礼盒直显实物图</strong>
                          <small>开启后已上传照片的礼物会在 3D 透明胶囊/礼盒内展示；关闭则保持神秘盲盒</small>
                        </div>
                        <input
                          type="checkbox"
                          checked={cfgDraft.showGiftPreviewIn3D}
                          onChange={(e) =>
                            setCfgDraft({ ...cfgDraft, showGiftPreviewIn3D: e.target.checked })
                          }
                        />
                      </label>

                      <label className="admin-switch">
                        <div>
                          <strong>稳抓模式（抓中后不滑落）</strong>
                          <small>开启后夹住礼盒稳稳进洞；关闭则保留真实晃动挑战</small>
                        </div>
                        <input
                          type="checkbox"
                          checked={cfgDraft.steadyGrip}
                          onChange={(e) => setCfgDraft({ ...cfgDraft, steadyGrip: e.target.checked })}
                        />
                      </label>

                      <label className="admin-switch">
                        <div>
                          <strong>允许重复抽中同一礼物</strong>
                          <small>关闭后已抽出的礼物不再重复出现，直到清空记录或全部抽完</small>
                        </div>
                        <input
                          type="checkbox"
                          checked={cfgDraft.allowDuplicate}
                          onChange={(e) => setCfgDraft({ ...cfgDraft, allowDuplicate: e.target.checked })}
                        />
                      </label>

                      <label className="admin-switch">
                        <div>
                          <strong>纯净防剧透模式（隐藏后台入口）</strong>
                          <small>隐藏右上角 ⚙️ 按钮；可连点顶部灯牌 5 次或访问 #admin 唤回</small>
                        </div>
                        <input
                          type="checkbox"
                          checked={cfgDraft.pureMode}
                          onChange={(e) => setCfgDraft({ ...cfgDraft, pureMode: e.target.checked })}
                        />
                      </label>
                    </div>

                    <label className="admin-field">
                      <span>抓取难度与摆件密度</span>
                      <select
                        className="admin-input"
                        value={cfgDraft.difficulty}
                        onChange={(e) =>
                          setCfgDraft({
                            ...cfgDraft,
                            difficulty: e.target.value as BirthdayConfig['difficulty'],
                          })
                        }
                      >
                        <option value="easy">轻松模式（推荐，好瞄准）</option>
                        <option value="normal">标准模式（适中速度）</option>
                        <option value="hard">街机挑战（灵敏偏快）</option>
                      </select>
                    </label>

                    <button type="submit" className="btn macaron-save-btn full-width" disabled={saving}>
                      {saving ? '保存中...' : '保存以上玩法设置'}
                    </button>

                    <div className="admin-pwd-box">
                      <div className="pwd-head-row">
                        <span className="admin-pwd-title">独立访问密码（防外人误入）</span>
                        <span className={`status-badge${hasAccessPassword ? ' locked' : ''}`}>
                          {hasAccessPassword ? '🔒 已加密' : '🔓 未加密'}
                        </span>
                      </div>
                      <div className="admin-pwd-row">
                        <input
                          type="text"
                          className="admin-input"
                          placeholder="留空不加密，输入密码后点击保存"
                          value={accessPwdInput}
                          onChange={(e) => setAccessPwdInput(e.target.value)}
                          maxLength={32}
                        />
                        <button
                          type="button"
                          className="btn macaron-secondary-btn"
                          disabled={saving}
                          onClick={() => void handleSaveAccessPassword(false)}
                        >
                          保存
                        </button>
                        {hasAccessPassword && (
                          <button
                            type="button"
                            className="btn danger-soft"
                            disabled={saving}
                            onClick={() => void handleSaveAccessPassword(true)}
                          >
                            清除
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </details>
              </form>
            )}

            {view === 'step2' && canEditCurrentMachine && (
              <div className="admin-gifts-wrap">
                <div className="admin-gifts-toolbar">
                  <button type="button" className="btn macaron-primary-btn small-btn" onClick={addGift}>
                    ＋ 新增礼物
                  </button>
                  <button
                    type="button"
                    className="btn macaron-secondary-btn small-btn"
                    onClick={async () => {
                      const res = await resetAdminGifts()
                      if (res.ok) setToast('已恢复默认 8 个生日礼物示例')
                    }}
                  >
                    恢复示例
                  </button>
                  <button
                    type="button"
                    className="btn macaron-save-btn small-btn"
                    disabled={saving}
                    onClick={() => void handleSaveGifts()}
                  >
                    {saving ? '保存中...' : '保存改动'}
                  </button>
                </div>

                <div className="gift-editor-list">
                  {giftsDraft.map((gift) => {
                    const strategyOpen = Boolean(expandedStrategy[gift.id])
                    const isUploading = uploadingGiftId === gift.id
                    return (
                      <div key={gift.id} className={`gift-editor-item${gift.enabled ? '' : ' disabled'}`}>
                        <div className="gift-card-main">
                          <div className="gift-thumb-col">
                            <div
                              className="gift-thumb-preview"
                              style={{ backgroundColor: `${gift.color || '#FFAFCC'}33` }}
                            >
                              {gift.imageUrl ? (
                                <img src={gift.imageUrl} alt={gift.name} className="gift-thumb-img" />
                              ) : (
                                <span className="gift-thumb-emoji">{gift.emoji || '🎁'}</span>
                              )}
                            </div>
                            <label className={`gift-upload-btn${isUploading ? ' uploading' : ''}`}>
                              <span>{isUploading ? '上传中...' : '📷 传图'}</span>
                              <input
                                type="file"
                                accept="image/*"
                                disabled={isUploading}
                                className="sr-only"
                                onChange={(e) => {
                                  const file = e.target.files?.[0]
                                  e.target.value = ''
                                  if (file) {
                                    void handleUploadGiftPhoto(gift.id, file)
                                  }
                                }}
                              />
                            </label>
                            {gift.imageUrl && (
                              <button
                                type="button"
                                className="gift-clear-photo-btn"
                                onClick={() => updateGift(gift.id, { imageUrl: '' })}
                              >
                                清图
                              </button>
                            )}
                          </div>

                          <div className="gift-fields-col">
                            <div className="gift-editor-top">
                              <input
                                className="admin-input emoji-input"
                                value={gift.emoji}
                                onChange={(e) => updateGift(gift.id, { emoji: e.target.value })}
                                aria-label="图标"
                                maxLength={4}
                              />
                              <input
                                className="admin-input name-input"
                                value={gift.name}
                                placeholder="礼物名称"
                                onChange={(e) => updateGift(gift.id, { name: e.target.value })}
                                maxLength={40}
                              />
                            </div>

                            <input
                              className="admin-input gift-desc-input"
                              value={gift.description}
                              placeholder="拆开盲盒时的礼物小文案（可选）"
                              onChange={(e) => updateGift(gift.id, { description: e.target.value })}
                              maxLength={160}
                            />

                            <div className="gift-card-meta-row">
                              <label className="gift-enable-chk">
                                <input
                                  type="checkbox"
                                  checked={gift.enabled}
                                  onChange={(e) => updateGift(gift.id, { enabled: e.target.checked })}
                                />
                                <span>启用</span>
                              </label>

                              <button
                                type="button"
                                className={`gift-strategy-toggle${strategyOpen ? ' open' : ''}`}
                                onClick={() =>
                                  setExpandedStrategy((prev) => ({
                                    ...prev,
                                    [gift.id]: !prev[gift.id],
                                  }))
                                }
                              >
                                <span>🎯 概率与保底</span>
                                <small>{summarizeGiftStrategy(gift)}</small>
                              </button>

                              <button
                                type="button"
                                className="gift-del-btn"
                                aria-label="删除礼物"
                                onClick={() => removeGift(gift.id)}
                              >
                                删除
                              </button>
                            </div>
                          </div>
                        </div>

                        {strategyOpen && (
                          <div className="gift-strategy-panel">
                            <div className="gift-strategy-grid">
                              <label className="strategy-field">
                                <span>权重（概率比重）</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={100}
                                  className="admin-input"
                                  value={gift.weight}
                                  onChange={(e) =>
                                    updateGift(gift.id, {
                                      weight: Math.max(1, Math.min(100, Number(e.target.value) || 1)),
                                    })
                                  }
                                />
                              </label>

                              <label className="strategy-field">
                                <span>库存限量（留空=不限）</span>
                                <input
                                  type="number"
                                  min={0}
                                  max={999}
                                  placeholder="不限"
                                  className="admin-input"
                                  value={gift.stock ?? ''}
                                  onChange={(e) =>
                                    updateGift(gift.id, {
                                      stock: parseOptionalPositiveInt(e.target.value, 0),
                                    })
                                  }
                                />
                              </label>

                              <label className="strategy-field">
                                <span>区间保底：前 N 次必出</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={999}
                                  placeholder="不启用"
                                  className="admin-input"
                                  value={gift.pityWithinDraws ?? ''}
                                  onChange={(e) =>
                                    updateGift(gift.id, {
                                      pityWithinDraws: parseOptionalPositiveInt(e.target.value, 1),
                                    })
                                  }
                                />
                              </label>

                              <label className="strategy-field">
                                <span>指定顺位：第 N 次必出</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={999}
                                  placeholder="不启用"
                                  className="admin-input"
                                  value={gift.guaranteedAtDraw ?? ''}
                                  onChange={(e) =>
                                    updateGift(gift.id, {
                                      guaranteedAtDraw: parseOptionalPositiveInt(e.target.value, 1),
                                    })
                                  }
                                />
                              </label>
                            </div>

                            <div className="strategy-extra-row">
                              <div className="color-row">
                                {COLOR_SWATCHES.map((c) => (
                                  <button
                                    key={c}
                                    type="button"
                                    className={`color-dot${gift.color === c ? ' active' : ''}`}
                                    style={{ backgroundColor: c }}
                                    aria-label={`选择颜色 ${c}`}
                                    onClick={() => updateGift(gift.id, { color: c })}
                                  />
                                ))}
                              </div>
                              <input
                                className="admin-input img-input"
                                value={gift.imageUrl}
                                placeholder="图片 URL（可直接粘贴链接或点上方 📷 传图）"
                                onChange={(e) => updateGift(gift.id, { imageUrl: e.target.value })}
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>

                <div className="wizard-footer-cta">
                  <button
                    type="button"
                    className="btn macaron-primary-btn full-width"
                    disabled={saving}
                    onClick={() => void handleStep2Next()}
                  >
                    {saving ? '保存中...' : '保存并去分享 →'}
                  </button>
                </div>
              </div>
            )}

            {view === 'step3' && canEditCurrentMachine && (
              <div className="admin-share-tab">
                <div className="share-section-card">
                  <div className="share-section-head">
                    <div>
                      <strong>
                        {shareTarget.isNewClone
                          ? '✨ 新建独立防剧透机器'
                          : `🎂 当前娃娃机（/m/${shareTarget.shortId}）`}
                      </strong>
                      <small>
                        发微信/QQ 推荐使用生日口令，朋友粘贴口令或打开短链即可直达
                      </small>
                    </div>
                    {shareTarget.isNewClone && (
                      <button
                        type="button"
                        className="admin-mini-btn"
                        onClick={() => setClonedMachine(null)}
                      >
                        看当前机
                      </button>
                    )}
                  </div>

                  {shareTarget.hasAccessPassword && (
                    <div className="share-lock-banner">
                      🔒 已启用访问密码保护（朋友需输入你设置的访问密码才能进入抓取）
                    </div>
                  )}

                  <div className="passcode-hero-box">
                    <div className="passcode-hero-head">
                      <span className="passcode-hero-label">6 位生日口令</span>
                      <label className="share-option-toggle">
                        <input
                          type="checkbox"
                          checked={includeShortUrlInCopy}
                          onChange={(e) => setIncludeShortUrlInCopy(e.target.checked)}
                        />
                        <span>文案附带短链</span>
                      </label>
                    </div>
                    <div className="passcode-hero-code">
                      {formatPasscodeToken(shareTarget.passcode || '------')}
                    </div>
                    <textarea
                      className="admin-textarea share-copy-box"
                      rows={includeShortUrlInCopy ? 3 : 2}
                      readOnly
                      value={passcodeShareText}
                      onFocus={(e) => e.currentTarget.select()}
                    />
                    <div className="share-btn-row">
                      <button
                        type="button"
                        className="btn macaron-primary-btn small-btn"
                        onClick={() => void handleCopyPasscode()}
                      >
                        {includeShortUrlInCopy ? '📋 复制口令+短链' : '📋 复制纯口令'}
                      </button>
                      {!shareTarget.isNewClone && (
                        <button
                          type="button"
                          className="btn macaron-secondary-btn small-btn"
                          disabled={saving}
                          onClick={() => void handleRotatePasscode()}
                        >
                          换个口令
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="short-url-block">
                    <span className="share-sub-label">专属短链（可选单独发送）</span>
                    <div className="short-url-row">
                      <input
                        className="admin-input admin-share-output"
                        readOnly
                        value={activeShareUrl}
                        onFocus={(e) => e.currentTarget.select()}
                      />
                      <button
                        type="button"
                        className="btn macaron-secondary-btn small-btn"
                        onClick={() => void handleCopyShortUrl()}
                      >
                        复制短链
                      </button>
                    </div>
                  </div>

                  <div className="qr-optional-block">
                    <button
                      type="button"
                      className="btn macaron-secondary-btn small-btn full-width"
                      onClick={() => {
                        sound.play('click')
                        setShowQrCode((v) => !v)
                      }}
                    >
                      {showQrCode ? '收起专属二维码' : '📱 生成专属二维码（微信可长按识别）'}
                    </button>

                    {showQrCode && qrDataUrl && (
                      <div className="qr-preview-box">
                        <img
                          src={qrDataUrl}
                          alt={`娃娃机 ${shareTarget.shortId} 专属二维码`}
                          className="qr-preview-img"
                        />
                        <div className="qr-preview-meta">
                          <strong>专属扫码入口</strong>
                          <small>可保存图片发朋友圈、微信长按识别或印在生日贺卡上</small>
                          <button
                            type="button"
                            className="btn macaron-secondary-btn small-btn"
                            onClick={handleDownloadQr}
                          >
                            ⬇️ 下载二维码 PNG
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="share-section-card clone-card">
                  <div className="share-section-head">
                    <div>
                      <strong>✨ 另存为独立新机器（防剧透）</strong>
                      <small>
                        把当前配置和礼物克隆成全新独立短链与口令（默认隐藏顶部按钮），适合同时送多位朋友
                      </small>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn macaron-save-btn full-width"
                    disabled={saving}
                    onClick={() => void handleCloneNewMachine()}
                  >
                    {saving ? '生成中...' : '✨ 另存为独立新机器（防剧透）'}
                  </button>
                </div>
              </div>
            )}

            {view === 'logs' && canEditCurrentMachine && (
              <div className="admin-logs-wrap">
                <div className="admin-gifts-toolbar">
                  <button
                    type="button"
                    className="btn macaron-secondary-btn small-btn"
                    onClick={() => void fetchAdminData()}
                  >
                    刷新记录
                  </button>
                  <button
                    type="button"
                    className="btn danger-soft small-btn"
                    disabled={adminLogs.length === 0}
                    onClick={async () => {
                      const res = await clearAdminLogs()
                      if (res.ok) setToast('已清空全部中奖记录')
                    }}
                  >
                    清空记录
                  </button>
                </div>

                {adminLogs.length === 0 ? (
                  <div className="admin-empty">还没有人抓到礼物哦，快去试玩一把吧 🎁</div>
                ) : (
                  <ul className="admin-log-list">
                    {adminLogs.map((log) => (
                      <li key={log.id} className="admin-log-item">
                        <span className="log-emoji">{log.giftEmoji}</span>
                        <div className="log-info">
                          <div className="log-title-row">
                            <strong>{log.giftName}</strong>
                            {log.drawNumber != null && (
                              <span className="log-badge draw-num">#{log.drawNumber}</span>
                            )}
                            {log.triggeredRule === 'guaranteed_at' && (
                              <span className="log-badge rule-guaranteed">指定必出</span>
                            )}
                            {log.triggeredRule === 'pity_within' && (
                              <span className="log-badge rule-pity">区间保底</span>
                            )}
                          </div>
                          <small>
                            寿星：{log.recipientName} · {new Date(log.at).toLocaleString('zh-CN')}
                          </small>
                        </div>
                        {log.timeMs > 0 && (
                          <span className="log-time">{(log.timeMs / 1000).toFixed(1)}s</span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {view === 'machines' && (
              <div className="admin-machines-wrap">
                <div className="machines-top-actions">
                  <button
                    type="button"
                    className="btn macaron-primary-btn full-width"
                    onClick={() => setCreatingMachineOpen((v) => !v)}
                  >
                    {creatingMachineOpen ? '收起新建表单' : '＋ 新建一台给朋友的娃娃机'}
                  </button>
                </div>

                {creatingMachineOpen && (
                  <form className="share-section-card create-machine-card" onSubmit={handleCreateUserMachine}>
                    <div className="share-section-head">
                      <div>
                        <strong>✨ 快速新建独立娃娃机</strong>
                        <small>自动生成专属短链与 6 位口令，礼物独立互不影响</small>
                      </div>
                    </div>
                    <label className="admin-field">
                      <span>机台标题</span>
                      <input
                        className="admin-input"
                        value={newMachineTitle}
                        onChange={(e) => setNewMachineTitle(e.target.value)}
                        maxLength={30}
                      />
                    </label>
                    <label className="admin-field">
                      <span>寿星昵称</span>
                      <input
                        className="admin-input"
                        value={newRecipientName}
                        onChange={(e) => setNewRecipientName(e.target.value)}
                        maxLength={30}
                      />
                    </label>
                    <label className="admin-field">
                      <span>生日祝福语</span>
                      <textarea
                        className="admin-textarea"
                        rows={2}
                        value={newBirthdayWish}
                        onChange={(e) => setNewBirthdayWish(e.target.value)}
                        maxLength={200}
                      />
                    </label>
                    {currentUser && (
                      <label className="admin-field">
                        <span>访客访问密码（可选，留空不加密）</span>
                        <input
                          type="text"
                          className="admin-input"
                          placeholder="例如：0815"
                          value={newMachineAccessPwd}
                          onChange={(e) => setNewMachineAccessPwd(e.target.value)}
                          maxLength={32}
                        />
                      </label>
                    )}
                    <button type="submit" className="btn macaron-save-btn full-width" disabled={saving}>
                      {saving ? '创建中...' : '立即创建并去添礼物 →'}
                    </button>
                  </form>
                )}

                <div className="share-section-card">
                  <span className="share-sub-label">我的娃娃机 ({userMachines.length})</span>

                  {userMachines.length === 0 ? (
                    <div className="admin-empty">
                      还没有专属娃娃机，点上方「＋ 新建一台给朋友的娃娃机」马上开始吧 🎀
                    </div>
                  ) : (
                    <ul className="machine-list">
                      {userMachines.map((m) => {
                        const isCurrent = m.shortId === machineShortId
                        const canDelete = Boolean(
                          currentUser && !m.isDefault && m.ownerId === currentUser.id,
                        )
                        return (
                          <li key={m.id} className={`machine-list-item${isCurrent ? ' current' : ''}`}>
                            <div className="machine-list-info">
                              <div className="machine-title-line">
                                <strong>
                                  {m.machineTitle}
                                  {m.isDefault ? '（默认）' : ''}
                                </strong>
                                {m.hasAccessPassword && (
                                  <span className="machine-lock-pill" title="已开启访问密码">
                                    🔒 加密
                                  </span>
                                )}
                              </div>
                              <small>
                                致 {m.recipientName} · /m/{m.shortId} · {formatPasscodeToken(m.passcode)}
                              </small>
                              <small className="machine-counts">
                                {m.giftCount} 件礼物 · {m.drawCount} 次抓取
                              </small>
                            </div>
                            <div className="machine-item-actions">
                              {!isCurrent ? (
                                <button
                                  type="button"
                                  className="admin-mini-btn"
                                  onClick={() => void handleSwitchMachine(m)}
                                >
                                  进入
                                </button>
                              ) : (
                                <span className="machine-current-tag">当前</span>
                              )}
                              {canDelete && (
                                <button
                                  type="button"
                                  className={`admin-mini-btn delete-mini${confirmDeleteShortId === m.shortId ? ' confirming' : ''}`}
                                  disabled={saving}
                                  onClick={() => void handleDeleteMachine(m.shortId)}
                                >
                                  {confirmDeleteShortId === m.shortId ? '确认删?' : '删除'}
                                </button>
                              )}
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
