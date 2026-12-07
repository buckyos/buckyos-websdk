import { getBrowserUserInfo, saveBrowserUserInfo } from '../src/account'

describe('browser user info', () => {
  const store = new Map<string, string>()
  beforeAll(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => { store.set(key, value) },
        removeItem: (key: string) => { store.delete(key) },
      },
    })
  })
  afterAll(() => {
    delete (globalThis as { localStorage?: unknown }).localStorage
  })

  it('reads what it saved and drops a record without user_name', () => {
    saveBrowserUserInfo({ user_name: 'Alice', user_id: 'alice', user_type: 'user' })
    expect(getBrowserUserInfo()).toEqual({ user_name: 'Alice', user_id: 'alice', user_type: 'user' })
    store.set('user_info', JSON.stringify({ user_name: ' ', user_id: 'alice', user_type: 'user' }))
    expect(getBrowserUserInfo()).toEqual({ user_name: 'alice', user_id: 'alice', user_type: 'user' })
    store.set('user_info', JSON.stringify({ show_name: 'Alice', user_id: 'alice', user_type: 'user' }))
    expect(getBrowserUserInfo()).toBeNull()
  })
})
