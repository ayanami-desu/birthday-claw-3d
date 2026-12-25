import { useState } from 'react'
import { sound } from '../audio/soundManager'
import { useBirthdayStore } from '../store/birthdayStore'
import { useGameStore } from '../store/gameStore'

export function AccessGateModal() {
  const loaded = useBirthdayStore((s) => s.loaded)
  const requiresAccessPassword = useBirthdayStore((s) => s.requiresAccessPassword)
  const accessGranted = useBirthdayStore((s) => s.accessGranted)
  const adminOpen = useBirthdayStore((s) => s.adminOpen)
  const machineNotFound = useBirthdayStore((s) => s.machineNotFound)
  const config = useBirthdayStore((s) => s.config)
  const unlockMachineAccess = useBirthdayStore((s) => s.unlockMachineAccess)
  const navigateToHome = useBirthdayStore((s) => s.navigateToHome)
  const setAdminOpen = useBirthdayStore((s) => s.setAdminOpen)

  const updateGameSettings = useGameStore((s) => s.updateSettings)
  const restartGame = useGameStore((s) => s.restartGame)

  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  if (!loaded || !requiresAccessPassword || accessGranted || adminOpen || machineNotFound) {
    return null
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!password.trim()) {
      setError('请输入访问密码')
      return
    }
    setError('')
    setLoading(true)
    const res = await unlockMachineAccess(password)
    setLoading(false)
    if (!res.ok) {
      setError(res.error || '访问密码不正确，请重试')
      return
    }
    const nextCfg = useBirthdayStore.getState().config
    updateGameSettings({
      steadyGrip: nextCfg.steadyGrip,
      difficulty: nextCfg.difficulty,
    })
    restartGame()
    setPassword('')
    sound.play('click')
  }

  const handleGoHome = async () => {
    sound.play('click')
    setError('')
    setPassword('')
    const cfg = await navigateToHome()
    updateGameSettings({
      steadyGrip: cfg.steadyGrip,
      difficulty: cfg.difficulty,
    })
    restartGame()
  }

  return (
    <div className="modal-backdrop admin-backdrop" role="dialog" aria-modal="true" aria-label="专属娃娃机访问验证">
      <form className="modal admin-login-card access-gate-card" onSubmit={handleSubmit}>
        <div className="admin-lock-icon" aria-hidden>
          🔒
        </div>
        <h2>专属生日娃娃机已加密</h2>
        <div className="access-gate-meta">
          <div className="access-gate-title">✨ {config.machineTitle}</div>
          <div className="access-gate-recipient">致 {config.recipientName}</div>
        </div>
        <p className="admin-sub">输入好友发给你的访问密码，即可解锁并抓取专属礼物</p>

        <input
          type="password"
          className="admin-input"
          placeholder="请输入访问密码"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value)
            if (error) setError('')
          }}
          autoFocus
          autoComplete="off"
        />

        {error && <p className="admin-error">{error}</p>}

        <div className="btn-row">
          <button
            type="button"
            className="btn macaron-secondary-btn"
            disabled={loading}
            onClick={() => void handleGoHome()}
          >
            返回首页
          </button>
          <button type="submit" className="btn macaron-primary-btn" disabled={loading}>
            {loading ? '验证中...' : '进入抽礼物'}
          </button>
        </div>

        {!config.pureMode && (
          <button
            type="button"
            className="access-gate-admin-link"
            onClick={() => {
              sound.play('click')
              setAdminOpen(true)
            }}
          >
            我是房主？进入管理后台
          </button>
        )}
      </form>
    </div>
  )
}
