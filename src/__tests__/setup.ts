function createMemoryStorage(): Storage {
  const store = new Map<string, string>()
  return {
    get length() {
      return store.size
    },
    clear() {
      store.clear()
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null
    },
    removeItem(key: string) {
      store.delete(key)
    },
    setItem(key: string, value: string) {
      store.set(key, String(value))
    },
  }
}

// Node 25+ defines a globalThis.localStorage getter returning undefined unless --localstorage-file is set,
// which can shadow jsdom's window.localStorage under Vitest.
if (typeof window !== 'undefined') {
  try {
    if (!window.localStorage || typeof window.localStorage.getItem !== 'function') {
      Object.defineProperty(window, 'localStorage', {
        value: createMemoryStorage(),
        configurable: true,
        writable: true,
      })
    }
  } catch {
    Object.defineProperty(window, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    })
  }
}
