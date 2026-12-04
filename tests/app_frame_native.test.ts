import { SystemDialogError } from '../src/content'
import { AppFrameClient, AppFrameHost, embedderOrigin, originInZone, HEADER_V2_CAPABILITY, HEADER_V3_CAPABILITY, type AppFrameHostCallbacks, type AppFrameMessage, type AppFrameTransport, type FrameInit, type FrameInsets, type FrameScroll, type HeaderEvent, type HeaderState } from '../src/app-frame'
import { UserPreferencesStore } from '../src/user_preferences'

const globals = globalThis as { window?: unknown; document?: unknown }
const original = { window: globals.window, document: globals.document }
const setWindow = (win: unknown) => { globals.window = win }
afterEach(() => { globals.window = original.window; globals.document = original.document; jest.useRealTimers() })
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const envelope = (type: string, payload: unknown, extra: object = {}) => ({ protocol: 'buckyos.app-frame', version: 1, type, payload, ...extra })
const source = { kind: 'cyfs-path' as const, path: 'cyfs:///home/a.txt' }

/** A view of the client: its bridge, and the transport the client gives the host for it. Messages are copied as JSON. */
class NativeView {
  readonly calls: Array<{ name: string; payload: unknown }> = []
  readonly toApp = new Set<(payload: unknown) => void>()
  readonly toHost = new Set<(message: unknown) => void>()
  readonly opened: string[] = []
  readonly windowListeners: unknown[] = []
  readonly window: Record<string, unknown>
  readonly transport: AppFrameTransport = {
    post: message => { const copy = JSON.parse(JSON.stringify(message)); queueMicrotask(() => this.toApp.forEach(cb => cb(copy))) },
    onMessage: cb => { this.toHost.add(cb); return () => { this.toHost.delete(cb) } },
  }
  constructor(hash = '') {
    this.window = {
      location: { origin: 'https://notes.zone.example', hash, protocol: 'https:' },
      addEventListener: (_: string, fn: unknown) => { this.windowListeners.push(fn) },
      removeEventListener: () => {},
      open: (url: string) => { this.opened.push(url); return null },
      BuckyApi: {
        env: { container: 'desktop-app', formFactor: 'desktop', platform: 'linux', clientVersion: '1', capabilities: [] },
        call: async (name: string, payload: unknown) => {
          this.calls.push({ name, payload })
          if (name === 'frame.post') this.toHost.forEach(cb => cb(JSON.parse(JSON.stringify(payload))))
        },
        on: (event: string, cb: (payload: unknown) => void) => { if (event === 'frame.message') this.toApp.add(cb); return () => { this.toApp.delete(cb) } },
      },
    }
    this.window.parent = this.window
  }
}
const init = (extra: Partial<FrameInit> = {}): Omit<FrameInit, 'nonce'> => ({
  windowId: 'w1', formFactor: 'desktop', theme: { mode: 'light', accent: '#336699' }, locale: 'en', shellCapabilities: ['content.open', 'app.open', 'beforeClose', 'back'],
  presentation: 'window', container: 'desktop-app', ...extra,
})
function native(options: { host?: AppFrameHostCallbacks; init?: Partial<FrameInit>; client?: Partial<ConstructorParameters<typeof AppFrameClient>[0]>; hash?: string } = {}) {
  const view = new NativeView(options.hash)
  setWindow(view.window)
  const host = new AppFrameHost({ transport: view.transport, init: init(options.init), ...options.host })
  const client = new AppFrameClient({ shellOrigin: 'https://zone.example', ...options.client })
  return { view, host, client }
}

describe('App Frame over the bridge of the client', () => {
  it('shakes hands without a frame, an origin or a nonce in the address', async () => {
    const inits: FrameInit[] = []
    let ready = 0
    const { view, host, client } = native({ host: { onReady: () => { ready += 1 } }, client: { onInit: value => inits.push(value), onBack: () => true, onBeforeClose: () => 'deny', onOpen: () => ({ accepted: true }) } })
    await flush()
    expect(ready).toBe(1)
    expect(host.capabilities).toEqual(['open', 'beforeClose', 'back'])
    expect(inits[0]).toMatchObject({ windowId: 'w1', presentation: 'window', container: 'desktop-app', theme: { accent: '#336699' } })
    expect(client.init?.nonce).toBeTruthy()
    expect(view.windowListeners).toEqual([])
    expect(await host.back()).toBe(true)
    expect(await host.beforeClose()).toBe('deny')
    expect(await host.open({ requestId: 'r', source })).toEqual({ accepted: true })
    host.dispose(); client.dispose()
    expect(view.toHost.size + view.toApp.size).toBe(0)
  })

  it('carries titles, focus, theme and content requests', async () => {
    const titles: unknown[] = [], opens: unknown[] = [], themes: unknown[] = [], focus: boolean[] = []
    const { host, client, view } = native({
      host: { onTitle: (title, dirty) => titles.push([title, dirty]), onContentOpen: (request, target, extra) => opens.push([request.source, target, extra]) },
      client: { systemOrigin: 'https://zone.example', onTheme: theme => themes.push(theme), onFocus: value => focus.push(value) },
    })
    await flush()
    client.setTitle('Notes', true)
    expect(client.openContent({ source }, 'preview', { newWindow: true, hints: { name: 'a.txt' } })).toBe(true)
    host.setFocused(true)
    host.send('frame.themeChanged', { mode: 'dark', accent: '#112233' })
    await flush()
    expect(titles).toEqual([['Notes', true]])
    expect(opens).toEqual([[source, 'preview', { newWindow: true, hints: { name: 'a.txt' } }]])
    expect(view.opened).toEqual([])
    expect(focus).toEqual([true])
    expect(themes).toEqual([{ mode: 'dark', accent: '#112233' }])
    host.dispose(); client.dispose()
  })

  it('gives the host appearance to getUserPreferences while the page is in the frame', async () => {
    const preferences = new UserPreferencesStore(async () => ({ theme: 'light', locale: 'zh-CN', profile: { name: 'Alice' } }), undefined)
    const { host, client } = native()
    await flush()
    expect(await preferences.get()).toEqual({ theme: 'light', accent: '#336699', locale: 'en', profile: { name: 'Alice' } })
    host.send('frame.themeChanged', { mode: 'dark' })
    host.send('frame.localeChanged', { locale: 'fr' })
    await flush()
    expect(await preferences.get()).toEqual({ theme: 'dark', accent: null, locale: 'fr', profile: { name: 'Alice' } })
    host.dispose(); client.dispose()
    expect(await preferences.get()).toEqual({ theme: 'light', locale: 'zh-CN', profile: { name: 'Alice' } })
  })

  it('answers a new document and gives up on the one before it', async () => {
    const { view, host, client } = native({ client: { onBeforeClose: () => new Promise<never>(() => {}) } })
    await flush()
    const closing = host.beforeClose()
    client.dispose()
    setWindow(view.window)
    const next = new AppFrameClient({ shellOrigin: 'https://zone.example', onBeforeClose: () => 'allow' })
    await expect(closing).rejects.toThrow('reloaded')
    await flush()
    expect(next.init?.windowId).toBe('w1')
    expect(next.init?.nonce).not.toBe(client.init?.nonce)
    expect(await host.beforeClose()).toBe('allow')
    host.dispose(); next.dispose()
  })

  it('ignores an init for another document and messages of the wrong shape', async () => {
    const view = new NativeView()
    setWindow(view.window)
    const client = new AppFrameClient({ shellOrigin: 'https://zone.example' })
    const deliver = (message: unknown) => view.toApp.forEach(cb => cb(message))
    deliver(envelope('frame.init', { ...init(), nonce: 'other' }))
    deliver(null); deliver('x'); deliver({ type: 'frame.init', payload: {} })
    expect(client.init).toBeUndefined()
    const hello = view.calls.find(call => call.name === 'frame.post')?.payload as AppFrameMessage<string, { nonce: string }>
    deliver(envelope('frame.init', { ...init(), nonce: hello.payload.nonce }))
    expect(client.init?.windowId).toBe('w1')
    client.dispose()

    const errors = jest.fn()
    const host = new AppFrameHost({ transport: view.transport, init: init(), onReady: errors })
    view.toHost.forEach(cb => { cb(envelope('frame.hello', { appCapabilities: [] })); cb(envelope('frame.hello', { nonce: 'x'.repeat(200), appCapabilities: [] })); cb(envelope('frame.hello', { nonce: 'n' })); cb({}) })
    expect(errors).not.toHaveBeenCalled()
    expect(host.ready).toBe(false)
    host.dispose()
  })

  it('keeps saying hello until the host is there', async () => {
    jest.useFakeTimers()
    const view = new NativeView()
    setWindow(view.window)
    const client = new AppFrameClient({ shellOrigin: 'https://zone.example' })
    jest.advanceTimersByTime(4000)
    const host = new AppFrameHost({ transport: view.transport, init: init() })
    jest.advanceTimersByTime(250)
    await flush()
    expect(client.init?.windowId).toBe('w1')
    const sent = view.calls.length
    jest.advanceTimersByTime(20000)
    expect(view.calls.length).toBe(sent)
    host.dispose(); client.dispose()
  })

  it('uses the host\'s picker when it has one, and the embedded page otherwise', async () => {
    const dialog = native({ init: { shellCapabilities: ['sysdlg/select'] }, host: { onSystemDialog: async () => ({ ok: true, result: { action: 'cancelled' } }) } })
    await flush()
    await expect(dialog.client.selectContent()).resolves.toEqual({ action: 'cancelled' })
    dialog.client.dispose(); dialog.host.dispose()

    const bare = native()
    await flush()
    await expect(bare.client.selectContent()).rejects.toMatchObject({ code: 'unsupported' })
    bare.client.dispose(); bare.host.dispose()

    const page = native({ client: { systemOrigin: 'https://zone.example' } })
    await flush()
    // the embedded picker is drawn into this document, which is all that can be seen of it here
    const drawn = new Error('drawn into this document')
    globals.document = new Proxy({}, { get: () => { throw drawn } })
    await expect(page.client.selectContent({}, { theme: 'light' })).rejects.toBe(drawn)
    expect(page.view.calls.some(call => (call.payload as AppFrameMessage).type === 'sysdlg.open')).toBe(false)
    page.client.dispose(); page.host.dispose()
  })

  it('names the page itself as the embedder, inside the Zone only', () => {
    const view = new NativeView()
    setWindow(view.window)
    expect(embedderOrigin(origin => originInZone(origin, 'zone.example'))).toBe('https://notes.zone.example')
    expect(embedderOrigin(origin => originInZone(origin, 'other.example'))).toBeNull()
    delete view.window.BuckyApi
    expect(embedderOrigin(() => true)).toBeNull()
  })
})

describe('app.open', () => {
  it('asks the host and returns its answer', async () => {
    const requests: unknown[] = []
    const { client, host } = native({ host: { onAppOpen: async request => { requests.push(request); return request.app === 'files' ? { ok: true } : { ok: false, code: 'not_found' } } } })
    await flush()
    expect(await client.openApp({ app: 'files', path: '/app/files', window: 'w', mode: 'new' })).toEqual({ ok: true })
    expect(await client.openApp({ app: 'gone', zone: 'did:bns:bob' })).toEqual({ ok: false, code: 'not_found' })
    expect(requests).toEqual([{ app: 'files', path: '/app/files', window: 'w', mode: 'new' }, { app: 'gone', zone: 'did:bns:bob' }])
    host.dispose(); client.dispose()
  })

  it('refuses a malformed request, too many of them, and one the host cannot serve', async () => {
    const onAppOpen = jest.fn(async () => ({ ok: true as const }))
    const { client, host, view } = native({ host: { onAppOpen } })
    await flush()
    expect(await client.openApp({ app: 'files', path: '//evil.example' })).toEqual({ ok: false, code: 'denied' })
    const replies: unknown[] = []
    view.toApp.add(message => { const m = message as AppFrameMessage; if (m.type === 'app.openResult') replies.push(m.payload) })
    view.toHost.forEach(cb => { cb(envelope('app.open', { app: '../x' }, { id: 'raw' })); cb(envelope('app.open', { app: 'files' })) })
    await flush()
    expect(replies).toEqual([{ ok: false, code: 'denied' }])
    expect(onAppOpen).not.toHaveBeenCalled()
    for (let i = 0; i < 5; i++) expect(await client.openApp({ app: 'files' })).toEqual({ ok: true })
    expect(await client.openApp({ app: 'files' })).toEqual({ ok: false, code: 'denied' })
    expect(onAppOpen).toHaveBeenCalledTimes(5)
    host.dispose(); client.dispose()

    const unsupported = native({ init: { shellCapabilities: [] }, host: { onAppOpen } })
    await flush()
    expect(await unsupported.client.openApp({ app: 'files' })).toEqual({ ok: false, code: 'unsupported' })
    unsupported.host.dispose(); unsupported.client.dispose()

    const without = native()
    await flush()
    expect(await without.client.openApp({ app: 'files' })).toEqual({ ok: false, code: 'unsupported' })
    without.host.dispose(); without.client.dispose()
  })

  it('counts content requests separately', async () => {
    const opens: unknown[] = []
    const { client, host } = native({ host: { onAppOpen: () => ({ ok: true }), onContentOpen: request => opens.push(request.source) } })
    await flush()
    for (let i = 0; i < 5; i++) await client.openApp({ app: 'files' })
    for (let i = 0; i < 7; i++) client.openContent({ source })
    await flush()
    expect(opens).toHaveLength(5)
    host.dispose(); client.dispose()
  })

  it('does not wait for a host that never answers, or past dispose', async () => {
    jest.useFakeTimers()
    const { client, host } = native({ host: { onAppOpen: () => new Promise<never>(() => {}) } })
    await flush()
    const first = client.openApp({ app: 'files' }), second = client.openApp({ app: 'files' })
    jest.advanceTimersByTime(29000)
    jest.advanceTimersByTime(2000)
    await expect(first).resolves.toEqual({ ok: false, code: 'unsupported' })
    const third = client.openApp({ app: 'files' })
    client.dispose()
    await expect(third).resolves.toEqual({ ok: false, code: 'unsupported' })
    await second
    host.dispose()
  })

  describe('from a standalone tab', () => {
    /** A tab the page opened; once it shows a page of the Zone root it is another origin's, whose address cannot be read. */
    class Tab {
      address = 'about:blank'
      focused = 0
      readonly location = ((tab: Tab) => ({
        get href(): string { if (tab.address !== 'about:blank') throw new Error('cross-origin'); return tab.address },
        set href(value: string) { tab.address = value },
      }))(this)
      focus() { this.focused += 1 }
    }
    function standalone() {
      const tabs = new Map<string, Tab>(), opened: string[][] = [], here: string[] = []
      const page = { gesture: true, blocked: false }
      const view = new NativeView()
      delete view.window.BuckyApi
      Object.assign(view.window, {
        navigator: { userActivation: { get isActive() { return page.gesture } } },
        open: (url: string, name: string, features = '') => {
          opened.push([url, name, features])
          if (name === '_blank' || page.blocked) return null
          const tab = tabs.get(name) ?? new Tab()
          tabs.set(name, tab)
          return tab
        },
      })
      Object.assign(view.window.location as object, { assign: (url: string) => here.push(url) })
      setWindow(view.window)
      const client = new AppFrameClient({ shellOrigin: 'https://zone.example', systemOrigin: 'https://zone.example' })
      return { client, tabs, opened, here, page }
    }

    it('opens an App\'s own page in the tab of its window', async () => {
      const { client, tabs, opened } = standalone()
      expect(await client.openApp({ app: 'messagehub', path: '/?entityId=did%3Abns%3Ajarvis' })).toEqual({ ok: true })
      const messagehub = tabs.get('zone.example|messagehub|')!
      expect(messagehub).toMatchObject({ address: 'https://zone.example/app/messagehub?entityId=did%3Abns%3Ajarvis', focused: 1 })
      await client.openApp({ app: 'files', path: '/a?b#c', window: 'w 1' })
      expect(tabs.get('zone.example|files|w%201')?.address).toBe('https://zone.example/app/files/a?b#c')
      expect(opened.every(([url, name]) => url === '' && name !== '_blank')).toBe(true)
      expect(await client.openApp({ app: 'files', zone: 'did:bns:bob' })).toEqual({ ok: false, code: 'unsupported' })
      expect(await new AppFrameClient({ shellOrigin: 'https://zone.example' }).openApp({ app: 'files' })).toEqual({ ok: false, code: 'unsupported' })
    })

    it('reuses the tab of the same App, which goes to another page only when one is named', async () => {
      const { client, tabs } = standalone()
      await client.openApp({ app: 'messagehub', path: '/?entityId=a' })
      const messagehub = tabs.get('zone.example|messagehub|')!
      messagehub.address = 'https://zone.example/messagehub?entityId=a'
      await client.openApp({ app: 'messagehub' })
      expect(messagehub).toMatchObject({ address: 'https://zone.example/messagehub?entityId=a', focused: 2 })
      await client.openApp({ app: 'messagehub', path: '/' })
      expect(messagehub).toMatchObject({ address: 'https://zone.example/app/messagehub', focused: 3 })
      expect(tabs.size).toBe(1)
    })

    it('opens a new tab for mode new, and this tab without a gesture or a tab', async () => {
      const { client, tabs, opened, here, page } = standalone()
      await client.openApp({ app: 'messagehub', path: '/?entityId=a' })
      await client.openApp({ app: 'messagehub', path: '/?entityId=b', mode: 'new' })
      expect(opened[opened.length - 1]).toEqual(['https://zone.example/app/messagehub?entityId=b', '_blank', 'noopener'])
      expect(tabs.size).toBe(1)
      page.gesture = false
      await client.openApp({ app: 'messagehub', path: '/?entityId=c' })
      page.gesture = true
      page.blocked = true
      await client.openApp({ app: 'files' })
      expect(here).toEqual(['https://zone.example/app/messagehub?entityId=c', 'https://zone.example/app/files'])
      expect(opened).toHaveLength(3)
    })

    it('opens Preview\'s own page for a preview, and the system entry for the rest', () => {
      const { client, tabs, opened } = standalone()
      expect(client.openContent({ source }, 'preview', { hints: { name: 'a.txt' } })).toBe(true)
      expect(tabs.get('zone.example|preview|')?.address).toBe('https://zone.example/app/preview?open=cyfs%3A%2F%2F%2Fhome%2Fa.txt')
      client.openContent({ source }, 'preview', { newWindow: true })
      expect(opened[opened.length - 1]).toEqual(['https://zone.example/app/preview?open=cyfs%3A%2F%2F%2Fhome%2Fa.txt', '_blank', 'noopener'])
      client.openContent({ source }, 'chooser')
      expect(opened[opened.length - 1]).toEqual(['https://zone.example/?open=cyfs%3A%2F%2F%2Fhome%2Fa.txt&intent=chooser', '_blank', 'noopener'])
    })
  })
})

describe('the header of a mobile container', () => {
  const tabs = { kind: 'tabs' as const, items: [{ id: 'all', label: 'All', active: true }, { id: 'mine', label: 'Mine' }] }

  it('merges what the App sets and reports what the user does', async () => {
    const headers: HeaderState[] = [], events: HeaderEvent[] = []
    const { client, host } = native({ host: { onHeader: header => headers.push(header) }, client: { onHeaderEvent: event => events.push(event) } })
    client.setHeader({ title: 'Notes', search: { placeholder: 'Search' } })
    await flush()
    client.setHeader({ second_row: tabs, menu: [{ id: 'del', label: 'Delete', icon: 'trash', danger: true }], back: true })
    client.setHeader({ search: null })
    host.headerEvent({ kind: 'search', value: 'x' })
    host.headerEvent({ kind: 'item', id: 'mine' })
    host.headerEvent({ kind: 'title', id: 'pages' })
    host.headerEvent({ kind: 'list' })
    host.headerEvent({ kind: 'address', value: 'https://a.example/' })
    host.headerEvent({ kind: 'title' })
    host.headerEvent({ kind: 'address_action', id: 'add' })
    host.send('header.event', { kind: 'swipe', id: 'mine' })
    await flush()
    expect(headers).toEqual([
      { title: 'Notes', search: { placeholder: 'Search' } },
      { title: 'Notes', search: { placeholder: 'Search' }, second_row: tabs, menu: [{ id: 'del', label: 'Delete', icon: 'trash', danger: true }], back: true },
      { title: 'Notes', search: null, second_row: tabs, menu: [{ id: 'del', label: 'Delete', icon: 'trash', danger: true }], back: true },
    ])
    expect(events).toEqual([
      { kind: 'search', value: 'x' }, { kind: 'item', id: 'mine' }, { kind: 'title', id: 'pages' }, { kind: 'list' }, { kind: 'address', value: 'https://a.example/' },
      { kind: 'title' }, { kind: 'address_action', id: 'add' },
    ])
    host.dispose(); client.dispose()
  })

  it('carries the subtitle, the title menu, the list button and each kind of second row', async () => {
    const headers: HeaderState[] = []
    const { client, host } = native({ host: { onHeader: header => headers.push(header) } })
    await flush()
    client.setHeader({ subtitle: '3 unread', title_menu: [{ id: 'home', label: 'Home', active: true }], list: { active: true }, second_row: { kind: 'path', items: [{ id: '/', label: 'Home' }, { id: '/a', label: 'a' }] } })
    client.setHeader({ second_row: { kind: 'address', value: 'example.com', placeholder: 'Address', loading: true, secure: true } })
    client.setHeader({ subtitle: null, list: null, title_menu: [], second_row: null })
    await flush()
    expect(headers).toEqual([
      { subtitle: '3 unread', title_menu: [{ id: 'home', label: 'Home', active: true }], list: { active: true }, second_row: { kind: 'path', items: [{ id: '/', label: 'Home' }, { id: '/a', label: 'a' }] } },
      { subtitle: '3 unread', title_menu: [{ id: 'home', label: 'Home', active: true }], list: { active: true }, second_row: { kind: 'address', value: 'example.com', placeholder: 'Address', loading: true, secure: true } },
      { subtitle: null, title_menu: [], list: null, second_row: null },
    ])
    host.dispose(); client.dispose()
  })

  it('carries the title panel and the action of the address row (header.v3)', async () => {
    const headers: HeaderState[] = []
    const { client, host } = native({ init: { shellCapabilities: [HEADER_V2_CAPABILITY, HEADER_V3_CAPABILITY] }, host: { onHeader: header => headers.push(header) } })
    await flush()
    client.setHeader({ title: 'Agent', title_menu: [{ id: 'home', label: 'Home' }], title_panel: {}, second_row: { kind: 'address', value: 'a.example', action: { id: 'add', label: 'Add', icon: 'plus' } } })
    client.setHeader({ title_panel: { open: true } })
    client.setHeader({ title_panel: null, second_row: { kind: 'address', value: 'a.example', action: null } })
    await flush()
    expect(client.init?.shellCapabilities).toContain(HEADER_V3_CAPABILITY)
    expect(headers).toEqual([
      { title: 'Agent', title_menu: [{ id: 'home', label: 'Home' }], title_panel: {}, second_row: { kind: 'address', value: 'a.example', action: { id: 'add', label: 'Add', icon: 'plus' } } },
      { title: 'Agent', title_menu: [{ id: 'home', label: 'Home' }], title_panel: { open: true }, second_row: { kind: 'address', value: 'a.example', action: { id: 'add', label: 'Add', icon: 'plus' } } },
      { title: 'Agent', title_menu: [{ id: 'home', label: 'Home' }], title_panel: null, second_row: { kind: 'address', value: 'a.example' } },
    ])
    host.dispose(); client.dispose()
  })

  it('drops what is not valid', async () => {
    const headers: HeaderState[] = []
    const { view, host, client } = native({ host: { onHeader: header => headers.push(header) } })
    await flush()
    view.toHost.forEach(cb => cb(envelope('header.set', {
      title: 'x'.repeat(300), subtitle: 'y'.repeat(300), search: 'on', back: 'yes', extra: 1, list: 'open',
      second_row: { kind: 'tabs', items: [{ id: 'a', label: 'A', active: 'yes', html: '<b>' }, { id: '', label: 'B' }, null, 'c', { id: 'd' }] },
      title_menu: Array.from({ length: 40 }, (_, i) => ({ id: `t${i}`, label: 'T', active: 1 })),
      menu: Array.from({ length: 40 }, (_, i) => ({ id: `m${i}`, label: 'M' })),
    })))
    view.toHost.forEach(cb => cb(envelope('header.set', { second_row: [{ id: 'a', label: 'A' }] })))
    view.toHost.forEach(cb => cb(envelope('header.set', { second_row: { kind: 'html', value: '<b>' } })))
    view.toHost.forEach(cb => cb(envelope('header.set', { second_row: { kind: 'address', value: 'u'.repeat(3000), placeholder: 7, loading: 'yes' } })))
    view.toHost.forEach(cb => cb(envelope('header.set', { title_panel: 'open', second_row: { kind: 'address', value: 'a', action: { id: '', label: 'Add' } } })))
    view.toHost.forEach(cb => cb(envelope('header.set', { title_panel: { open: 1, html: '<b>' }, second_row: { kind: 'address', value: 'a', action: { id: 'add', label: 'L'.repeat(300), icon: 7, danger: true } } })))
    view.toHost.forEach(cb => cb(envelope('header.set', { second_row: { kind: 'address', value: 'a', action: { id: 'x'.repeat(129), label: 'Add' } } })))
    expect(headers).toHaveLength(7)
    expect(headers[0].title).toHaveLength(256)
    expect(headers[0].subtitle).toHaveLength(256)
    expect(headers[0].second_row).toEqual({ kind: 'tabs', items: [{ id: 'a', label: 'A' }] })
    expect(headers[0].menu).toHaveLength(32)
    expect(headers[0].title_menu).toHaveLength(32)
    expect(headers[0].title_menu?.[0]).toEqual({ id: 't0', label: 'T' })
    expect(Object.keys(headers[0]).sort()).toEqual(['menu', 'second_row', 'subtitle', 'title', 'title_menu'])
    expect(headers[2].second_row).toEqual({ kind: 'tabs', items: [{ id: 'a', label: 'A' }] })
    expect(headers[3].second_row).toEqual({ kind: 'address', value: 'u'.repeat(2048) })
    expect(headers[4].title_panel).toBeUndefined()
    expect(headers[4].second_row).toEqual({ kind: 'address', value: 'a' })
    expect(headers[5].title_panel).toEqual({})
    expect(headers[5].second_row).toEqual({ kind: 'address', value: 'a', action: { id: 'add', label: 'L'.repeat(128) } })
    expect(headers[6].second_row).toEqual({ kind: 'address', value: 'a' })
    host.dispose(); client.dispose()
  })

  it('starts empty for a new document, which sets its own', async () => {
    const headers: HeaderState[] = []
    const { view, host, client } = native({ host: { onHeader: header => headers.push(header) } })
    await flush()
    client.setHeader({ title: 'One' })
    await flush()
    client.dispose()
    setWindow(view.window)
    const next = new AppFrameClient({ shellOrigin: 'https://zone.example' })
    next.setHeader({ back: true })
    await flush()
    expect(headers).toEqual([{ title: 'One' }, {}, { back: true }])
    host.dispose(); next.dispose()
  })
})

describe('the layout a header.v2 host shares with the page', () => {
  const style = () => {
    const values = new Map<string, string>()
    globals.document = { documentElement: { style: { setProperty: (name: string, value: string) => values.set(name, value) } } }
    return values
  }

  it('sets the insets on the page: zero before the handshake, then what the host covers', async () => {
    const values = style()
    const seen: FrameInsets[] = []
    const { host, client } = native({ init: { insets: { top: 104, bottom: 92 }, shellCapabilities: [HEADER_V2_CAPABILITY] }, client: { onInsets: insets => seen.push(insets) } })
    expect(values.get('--buckyos-inset-top')).toBe('0px')
    await flush()
    expect(values.get('--buckyos-inset-top')).toBe('104px')
    expect(values.get('--buckyos-inset-bottom')).toBe('92px')
    host.setInsets({ top: 52.4, bottom: -3 })
    host.setInsets({ top: 52, bottom: 0 })
    await flush()
    expect(values.get('--buckyos-inset-top')).toBe('52px')
    expect(values.get('--buckyos-inset-bottom')).toBe('0px')
    expect(client.insets).toEqual({ top: 52, bottom: 0 })
    expect(seen).toEqual([{ top: 0, bottom: 0 }, { top: 104, bottom: 92 }, { top: 52, bottom: 0 }])
    host.dispose(); client.dispose()
  })

  it('reports the scroller once a frame, only when it changed, and only to a host that takes it', async () => {
    style()
    const frames: Array<() => void> = []
    const raf = globalThis as { requestAnimationFrame?: unknown; cancelAnimationFrame?: unknown }
    raf.requestAnimationFrame = (fn: () => void) => frames.push(fn)
    raf.cancelAnimationFrame = () => {}
    const scrolls: FrameScroll[] = []
    const listeners: Array<() => void> = []
    const el = { scrollTop: 0, scrollHeight: 2000, clientHeight: 800, addEventListener: (_: string, fn: () => void) => listeners.push(fn), removeEventListener: () => listeners.splice(0) }
    const { host, client } = native({ init: { shellCapabilities: [HEADER_V2_CAPABILITY] }, host: { onScroll: scroll => scrolls.push(scroll) } })
    const stop = client.observeScroll(el as unknown as Element)
    await flush()
    el.scrollTop = 100; listeners.forEach(fn => fn()); listeners.forEach(fn => fn())
    el.scrollTop = 1200; listeners.forEach(fn => fn())
    expect(frames).toHaveLength(1)
    frames.shift()!()
    listeners.forEach(fn => fn()); frames.shift()!()
    await flush()
    expect(scrolls).toEqual([{ top: 0, end: false }, { top: 1200, end: true }])
    stop()
    expect(listeners).toHaveLength(0)
    host.dispose(); client.dispose()

    const quiet: FrameScroll[] = []
    const other = native({ host: { onScroll: scroll => quiet.push(scroll) } })
    other.client.observeScroll(el as unknown as Element)
    await flush()
    expect(quiet).toEqual([])
    other.host.dispose(); other.client.dispose()
    delete raf.requestAnimationFrame; delete raf.cancelAnimationFrame
  })
})

describe('App Frame in an iframe', () => {
  class FakeWindow {
    peer!: FakeWindow
    parent: FakeWindow = this
    readonly location: { origin: string; hash: string; protocol: string }
    readonly received: unknown[] = []
    private listeners = new Set<(event: unknown) => void>()
    constructor(readonly origin: string, hash = '') { this.location = { origin, hash, protocol: 'https:' } }
    addEventListener(_: string, fn: (event: unknown) => void) { this.listeners.add(fn) }
    removeEventListener(_: string, fn: (event: unknown) => void) { this.listeners.delete(fn) }
    deliver(data: unknown, source: unknown, from: string) { this.received.push(data); this.listeners.forEach(fn => fn({ data, source, origin: from })) }
    postMessage(data: unknown, targetOrigin: string) { if (targetOrigin === this.origin) queueMicrotask(() => this.deliver(data, this.peer, this.peer.origin)) }
  }
  const hello = (nonce: string) => envelope('frame.hello', { nonce, appCapabilities: [] })
  function connect(callbacks: AppFrameHostCallbacks = {}) {
    const shell = new FakeWindow('https://zone.example'), app = new FakeWindow('https://app.zone.example', '#bfp=nonce-1')
    shell.peer = app; app.peer = shell; app.parent = shell
    setWindow(shell)
    const host = new AppFrameHost({ target: () => app as unknown as Window, origin: app.origin, init: { ...init({ shellCapabilities: ['app.open'] }), nonce: 'nonce-1' }, ...callbacks })
    return { shell, app, host }
  }

  it('still checks the window, the origin and the nonce', async () => {
    const { shell, app, host } = connect()
    shell.deliver(hello('nonce-1'), new FakeWindow('https://app.zone.example'), app.origin)
    shell.deliver(hello('nonce-1'), app, 'https://evil.example')
    shell.deliver(hello('nonce-2'), app, app.origin)
    expect(host.ready).toBe(false)
    shell.deliver(hello('nonce-1'), app, app.origin)
    expect(host.ready).toBe(true)
    host.dispose()
    expect(host.ready).toBe(false)
  })

  it('does not use the bridge inside a frame, even when there is one', async () => {
    const { app, host } = connect()
    const call = jest.fn()
    ;(app as unknown as { BuckyApi: unknown }).BuckyApi = { env: { container: 'desktop-app', formFactor: 'desktop', platform: 'linux', clientVersion: '1', capabilities: [] }, call, on: call }
    setWindow(app)
    const client = new AppFrameClient({ shellOrigin: 'https://zone.example' })
    await flush()
    expect(client.init?.nonce).toBe('nonce-1')
    expect(call).not.toHaveBeenCalled()
    host.dispose(); client.dispose()
  })

  it('carries app.open and the header to the shell', async () => {
    const opens: unknown[] = [], headers: unknown[] = []
    const { app, host } = connect({ onAppOpen: request => { opens.push(request); return { ok: true } }, onHeader: header => headers.push(header) })
    setWindow(app)
    const client = new AppFrameClient({ shellOrigin: 'https://zone.example' })
    await flush()
    expect(await client.openApp({ app: 'messagehub', path: '/?notify=1' })).toEqual({ ok: true })
    client.setHeader({ title: 'T' })
    await flush()
    expect(opens).toEqual([{ app: 'messagehub', path: '/?notify=1' }])
    expect(headers).toEqual([{ title: 'T' }])
    // a reply from another origin does not count
    const pending = client.openApp({ app: 'files' })
    app.deliver(envelope('app.openResult', { ok: false, code: 'denied' }, { replyTo: 'x' }), app.parent, 'https://evil.example')
    await expect(pending).resolves.toEqual({ ok: true })
    host.dispose(); client.dispose()
  })

  it('has no picker of its own when the shell offers none', async () => {
    const { app, host } = connect()
    setWindow(app)
    const client = new AppFrameClient({ shellOrigin: 'https://zone.example', systemOrigin: 'https://zone.example' })
    await flush()
    await expect(client.selectContent()).rejects.toBeInstanceOf(SystemDialogError)
    host.dispose(); client.dispose()
  })
})
