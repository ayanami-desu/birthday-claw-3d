import { describe, expect, it } from 'vitest'
import {
  buildPasscodeShareText,
  extractPasscodeFromClipboard,
  extractShareTargetFromInput,
  extractShortIdFromPathname,
  formatPasscodeToken,
  normalizePasscode,
} from '../passcode.js'

describe('shared/passcode', () => {
  it('strictly extracts marked passcodes from clipboard text without false positives', () => {
    expect(
      extractPasscodeFromClipboard(
        '🎂 祝小明生日快乐！复制这段口令打开娃娃机，抽你的专属礼物【#SR8K92#】',
      ),
    ).toBe('SR8K92')
    expect(extractPasscodeFromClipboard('口令 #ab34cd# 快来看看')).toBe('AB34CD')
    // Plain 6-char words should NOT auto-trigger clipboard detection
    expect(extractPasscodeFromClipboard('github')).toBeNull()
    expect(extractPasscodeFromClipboard('Hello world 123456')).toBeNull()
  })

  it('parses flexible manual inputs (blessing text, bare 6-char code, or /m/<shortId> URL)', () => {
    expect(
      extractShareTargetFromInput('🎂 祝你生日快乐！复制口令【#sr8k92#】'),
    ).toEqual({ type: 'passcode', value: 'SR8K92' })
    expect(extractShareTargetFromInput('sr8k92')).toEqual({
      type: 'passcode',
      value: 'SR8K92',
    })
    expect(extractShareTargetFromInput('https://claw.example.com/m/Ab34Xy?from=wx')).toEqual({
      type: 'shortId',
      value: 'ab34xy',
    })
    expect(extractShareTargetFromInput('/m/k9m2p7')).toEqual({
      type: 'shortId',
      value: 'k9m2p7',
    })
    expect(extractShareTargetFromInput('invalid text')).toBeNull()
  })

  it('normalizes passcodes and parses browser pathnames', () => {
    expect(normalizePasscode('【#ab12cd#】')).toBe('AB12CD')
    expect(normalizePasscode('too-long-code')).toBeNull()
    expect(extractShortIdFromPathname('/m/k8m2p9')).toBe('k8m2p9')
    expect(extractShortIdFromPathname('/m/K8M2P9/')).toBe('k8m2p9')
    expect(extractShortIdFromPathname('/')).toBeNull()
    expect(extractShortIdFromPathname('/api/health')).toBeNull()
  })

  it('builds Taobao-style birthday passcode share text', () => {
    const text = buildPasscodeShareText({
      recipientName: '阿晴',
      machineTitle: '阿晴的生日盲盒机',
      passcode: 'sr8k92',
    })
    expect(text).toContain('阿晴')
    expect(text).toContain('阿晴的生日盲盒机')
    expect(text).toContain(formatPasscodeToken('SR8K92'))
    expect(extractPasscodeFromClipboard(text)).toBe('SR8K92')
  })
})
