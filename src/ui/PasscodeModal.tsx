import { useEffect, useMemo, useRef, useState } from 'react'
import { extractShareTargetFromInput, formatPasscodeToken } from '../../shared/passcode.js'
import { sound } from '../audio/soundManager'
import { useBirthdayStore } from '../store/birthdayStore'
import { useGameStore } from '../store/gameStore'

const DISMISSED_PASSCODE_KEY = 'birthday_claw_dismissed_passcode'
const BARE_6_CODE_RE = /^[A-Za-z0-9]{6}$/

export function markPasscodeDismissed(code: string): void {
  try {
    sessionStorage.setItem(DISMISSED_PASSCODE_KEY, code.toUpperCase())
  } catch {
    // ignore
  }
}

export function isPasscodeDismissed(code: string): boolean {
  try {
    return sessionStorage.getItem(DISMISSED_PASSCODE_KEY) === code.toUpperCase()
  } catch {
    return false
  }
}

export function PasscodeModal() {
  const passcodeModalOpen = useBirthdayStore((s) => s.passcodeModalOpen)
  const setPasscodeModalOpen = useBirthdayStore((s) => s.setPasscodeModalOpen)
  const detectedClipboardPasscode = useBirthdayStore((s) => s.detectedClipboardPasscode)
  const setDetectedClipboardPasscode = useBirthdayStore((s) => s.setDetectedClipboardPasscode)
  const machineNotFound = useBirthdayStore((s) => s.machineNotFound)
  const routeShortId = useBirthdayStore((s) => s.routeShortId)
  const lookupPasscode = useBirthdayStore((s) => s.lookupPasscode)
  const lookupShortId = useBirthdayStore((s) => s.lookupShortId)
  const navigateToMachine = useBirthdayStore((s) => s.navigateToMachine)
  const navigateToHome = useBirthdayStore((s) => s.navigateToHome)

  const updateGameSettings = useGameStore((s) => s.updateSettings)
  const restartGame = useGameStore((s) => s.restartGame)

  const [inputText, setInputText] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const lastAutoSubmittedRef = useRef('')

  const parsedTarget = useMemo(() => extractShareTargetFromInput(inputText), [inputText])

  const enterMachine = async (shortId: string) => {
    setLoading(true)
    const cfg = await navigateToMachine(shortId)
    updateGameSettings({
      steadyGrip: cfg.steadyGrip,
      difficulty: cfg.difficulty,
    })
    restartGame()
    setLoading(false)
    setInputText('')
    setError('')
    lastAutoSubmittedRef.current = ''
    sound.play('click')
  }

  const resolveAndEnter = async (rawText: string) => {
    setError('')
    const target = extractShareTargetFromInput(rawText)
    if (!target) {
      setError('未识别到 6 位生日口令（如 #SR8K92#）或短链，请粘贴完整口令文案或输入 6 位字母数字')
      return
    }
    setLoading(true)
    const lookup =
      target.type === 'passcode'
        ? await lookupPasscode(target.value)
        : await lookupShortId(target.value)
    if (!lookup.ok || !lookup.result) {
      setLoading(false)
      setError(lookup.error || '未找到对应的专属娃娃机')
      return
    }
    await enterMachine(lookup.result.shortId)
  }

  // Auto-submit once user finishes typing a 6-character passcode on mobile/desktop
  useEffect(() => {
    if (!passcodeModalOpen || loading) return
    const trimmed = inputText.trim()
    if (!BARE_6_CODE_RE.test(trimmed)) return
    const upper = trimmed.toUpperCase()
    if (lastAutoSubmittedRef.current === upper) return
    lastAutoSubmittedRef.current = upper
    void resolveAndEnter(upper)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inputText, passcodeModalOpen, loading])

  const handleTextareaPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = e.clipboardData?.getData('text') || ''
    if (!pasted.trim()) return
    const target = extractShareTargetFromInput(pasted)
    if (target) {
      e.preventDefault()
      setInputText(pasted)
      lastAutoSubmittedRef.current = target.value.toUpperCase()
      void resolveAndEnter(pasted)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    await resolveAndEnter(inputText)
  }

  return (
    <>
      {detectedClipboardPasscode && !passcodeModalOpen && (
        <div className="passcode-detected-banner" role="dialog" aria-label="识别到生日口令">
          <div className="passcode-detected-badge">
            🎂 识别到生日口令 {formatPasscodeToken(detectedClipboardPasscode.passcode)}
          </div>
          <div className="passcode-detected-title">
            「{detectedClipboardPasscode.machineTitle}」
          </div>
          <div className="passcode-detected-sub">
            致 {detectedClipboardPasscode.recipientName} 的专属惊喜娃娃机
          </div>
          <div className="passcode-detected-actions">
            <button
              type="button"
              className="btn macaron-secondary-btn small-btn"
              onClick={() => {
                markPasscodeDismissed(detectedClipboardPasscode.passcode)
                setDetectedClipboardPasscode(null)
              }}
            >
              暂不进入
            </button>
            <button
              type="button"
              className="btn macaron-primary-btn small-btn"
              disabled={loading}
              onClick={() => void enterMachine(detectedClipboardPasscode.shortId)}
            >
              {loading ? '进入中...' : '立即抽礼物'}
            </button>
          </div>
        </div>
      )}

      {machineNotFound && !passcodeModalOpen && (
        <div className="modal-backdrop admin-backdrop" role="dialog" aria-modal="true" aria-label="未找到娃娃机">
          <div className="modal admin-login-card">
            <div className="admin-lock-icon" aria-hidden>
              🔎
            </div>
            <h2>没有找到这台娃娃机</h2>
            <p className="admin-sub">
              短链 <code>/m/{routeShortId}</code> 不存在或已失效，请检查链接或直接输入 6 位生日口令。
            </p>
            <div className="btn-row">
              <button
                type="button"
                className="btn macaron-secondary-btn"
                onClick={() => {
                  sound.play('click')
                  void navigateToHome()
                }}
              >
                返回首页
              </button>
              <button
                type="button"
                className="btn macaron-primary-btn"
                onClick={() => {
                  sound.play('click')
                  setPasscodeModalOpen(true)
                }}
              >
                输入生日口令
              </button>
            </div>
          </div>
        </div>
      )}

      {passcodeModalOpen && (
        <div className="modal-backdrop admin-backdrop" role="dialog" aria-modal="true" aria-label="输入生日口令">
          <form className="modal admin-login-card passcode-modal-card" onSubmit={handleSubmit}>
            <button
              type="button"
              className="modal-close light-close"
              aria-label="关闭"
              onClick={() => {
                sound.play('click')
                setPasscodeModalOpen(false)
                setError('')
                lastAutoSubmittedRef.current = ''
              }}
            >
              ✕
            </button>
            <div className="admin-lock-icon" aria-hidden>
              🎟️
            </div>
            <h2>输入生日口令</h2>
            <p className="admin-sub">
              粘贴整段祝福口令，或直接输入 6 位口令码（输满自动直达）
            </p>

            <textarea
              className="admin-textarea passcode-textarea"
              rows={3}
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              placeholder="点击此处长按粘贴整段口令文案，或直接输入 6 位码（如 SR8K92）"
              value={inputText}
              onPaste={handleTextareaPaste}
              onChange={(e) => {
                setInputText(e.target.value)
                if (error) setError('')
                if (e.target.value.trim().toUpperCase() !== lastAutoSubmittedRef.current) {
                  lastAutoSubmittedRef.current = ''
                }
              }}
              autoFocus
            />

            {parsedTarget && (
              <div className="passcode-preview-chip">
                {loading
                  ? '正在查找专属娃娃机...'
                  : parsedTarget.type === 'passcode'
                    ? `✓ 已识别口令：${formatPasscodeToken(parsedTarget.value)}`
                    : `✓ 已识别短链：/m/${parsedTarget.value}`}
              </div>
            )}

            {error && <p className="admin-error">{error}</p>}

            <div className="btn-row">
              <button
                type="button"
                className="btn macaron-secondary-btn"
                onClick={() => {
                  sound.play('click')
                  setPasscodeModalOpen(false)
                  setError('')
                  lastAutoSubmittedRef.current = ''
                }}
              >
                取消
              </button>
              <button
                type="submit"
                className="btn macaron-primary-btn"
                disabled={loading || !inputText.trim()}
              >
                {loading ? '查找中...' : '打开专属娃娃机'}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  )
}
