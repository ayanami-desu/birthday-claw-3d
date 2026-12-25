import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useGameStore } from '../store/gameStore'

class FakeAudioContext {
  state: AudioContextState = 'suspended'
  currentTime = 0
  sampleRate = 44100
  destination = {}
  oscillatorsStarted = 0
  resumeCalls = 0
  private listeners = new Map<string, Set<() => void>>()

  addEventListener(type: string, cb: () => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    this.listeners.get(type)!.add(cb)
  }

  async resume() {
    this.resumeCalls += 1
    await Promise.resolve()
    this.state = 'running'
    this.listeners.get('statechange')?.forEach((cb) => cb())
  }

  createGain() {
    return {
      gain: {
        value: 0,
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn().mockReturnThis(),
      disconnect: vi.fn(),
    }
  }

  createOscillator() {
    return {
      type: 'sine' as OscillatorType,
      frequency: {
        value: 0,
        setValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn().mockReturnThis(),
      start: () => {
        this.oscillatorsStarted += 1
      },
      stop: vi.fn(),
    }
  }

  createBuffer(_channels: number, length: number) {
    return {
      getChannelData: () => new Float32Array(length),
    }
  }

  createBufferSource() {
    return {
      buffer: null,
      connect: vi.fn().mockReturnThis(),
      start: vi.fn(),
    }
  }

  createBiquadFilter() {
    return {
      type: 'lowpass',
      frequency: { value: 0 },
      connect: vi.fn().mockReturnThis(),
    }
  }
}

describe('soundManager audio unlock after refresh', () => {
  let fakeCtx: FakeAudioContext | null = null
  const origAudioContext = window.AudioContext

  beforeEach(() => {
    vi.resetModules()
    fakeCtx = null
    useGameStore.getState().updateSettings({ sfx: true, music: true })
    window.AudioContext = function MockAudioContext() {
      fakeCtx = new FakeAudioContext()
      return fakeCtx
    } as unknown as typeof AudioContext
  })

  afterEach(() => {
    window.AudioContext = origAudioContext
  })

  it('starts background music once async AudioContext.resume() resolves after refresh', async () => {
    const { sound } = await import('../audio/soundManager')
    sound.unlock()
    expect(fakeCtx).not.toBeNull()
    expect(fakeCtx!.resumeCalls).toBe(1)

    // Wait for async resume promise to settle
    await new Promise((r) => setTimeout(r, 10))
    expect(fakeCtx!.state).toBe('running')
    expect(fakeCtx!.oscillatorsStarted).toBeGreaterThanOrEqual(1)
    sound.stopMusic()
  })

  it('resumes suspended AudioContext and plays the first SFX click instead of dropping it', async () => {
    useGameStore.getState().updateSettings({ sfx: true, music: false })
    const { sound } = await import('../audio/soundManager')
    sound.play('click')
    expect(fakeCtx).not.toBeNull()
    expect(fakeCtx!.resumeCalls).toBe(1)

    await new Promise((r) => setTimeout(r, 10))
    expect(fakeCtx!.state).toBe('running')
    expect(fakeCtx!.oscillatorsStarted).toBe(1)
    sound.stopMusic()
  })
})
