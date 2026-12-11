// 浏览器环境垫片：localStorage / crypto，供 Node 下跑迁移逻辑测试
const store = new Map<string, string>()

export function resetStorage() {
  store.clear()
}

const localStorageShim = {
  getItem(key: string) { return store.has(key) ? store.get(key)! : null },
  setItem(key: string, value: string) { store.set(key, String(value)) },
  removeItem(key: string) { store.delete(key) },
  clear() { store.clear() },
  get length() { return store.size },
  key(index: number) { return [...store.keys()][index] ?? null },
}

Object.defineProperty(globalThis, 'localStorage', { value: localStorageShim, configurable: true })

if (!globalThis.crypto) {
  Object.defineProperty(globalThis, 'crypto', {
    value: { randomUUID: () => `uuid-${Math.random().toString(36).slice(2)}-${Date.now()}` },
    configurable: true,
  })
}
