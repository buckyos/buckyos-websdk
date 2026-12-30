import { ContentRegistryClient, contentDescriptor, emptyDefaults, handlerOfApp, parseSystemOpen, readContentHints, resolveContentHandlers, systemOpenUrl, type ContentRegistry } from '../src/content'

describe('system content open entry', () => {
  const source = { kind: 'cyfs-path' as const, path: 'cyfs:///home/alice/pics/a b#1.png' }

  it('round-trips a chooser request through the Zone root URL', () => {
    const url = new URL(systemOpenUrl('https://zone.example', {
      request: { source, session: { kind: 'container', container: { kind: 'cyfs-path', path: 'cyfs:///home/alice/pics' }, current: source } },
      target: 'chooser',
      hints: { name: 'a b#1.png', mime: 'image/png', size: 42 },
      from: 'text-editor.buckyos.bns.did',
    }))
    expect(url.origin).toBe('https://zone.example')
    expect(url.pathname).toBe('/')
    const parsed = parseSystemOpen(url.searchParams)
    expect(parsed).toEqual({
      request: { source, session: { kind: 'container', container: { kind: 'cyfs-path', path: 'cyfs:///home/alice/pics' }, current: source } },
      target: 'chooser',
      hints: { name: 'a b#1.png', mime: 'image/png', size: 42 },
      from: 'text-editor.buckyos.bns.did',
    })
  })

  it('keeps the old default/preview deep links and rejects foreign references', () => {
    expect(parseSystemOpen(new URLSearchParams('open=obj://chunk:abc&intent=preview'))).toMatchObject({ request: { source: { kind: 'object-id', objectId: 'chunk:abc' } }, target: 'preview' })
    expect(parseSystemOpen(new URLSearchParams('open=cyfs:///home/a.txt'))?.target).toBe('default')
    expect(parseSystemOpen(new URLSearchParams('open=https://evil.example/x'))).toBeUndefined()
    expect(parseSystemOpen(new URLSearchParams('open=cyfs:///a&from=x"y'))?.from).toBeUndefined()
  })

  it('accepts only well-formed hints', () => {
    expect(readContentHints({ name: '../x', mime: 'text/html; charset=utf-8', size: -1 })).toEqual({})
    expect(readContentHints({ name: 'r.pdf', mime: 'Application/PDF', size: '7' })).toEqual({ name: 'r.pdf', mime: 'application/pdf', size: 7 })
  })

  it('chooses a reader of a native object by the format the asking App names', () => {
    const page = { kind: 'object-id' as const, objectId: `jobj:${'a'.repeat(64)}` }
    const url = new URL(systemOpenUrl('https://zone.example', { request: { source: page }, target: 'default', hints: { schema: 'binder.page.v1' } }))
    const { hints } = parseSystemOpen(url.searchParams)!
    expect(hints).toEqual({ schema: 'binder.page.v1' })
    expect(readContentHints({ schema: 'binder.page.*' })).toEqual({})
    const handler = (id: string, schema: string | string[]) => ({ provider: 'app' as const, app_instance_id: id, handler_id: 'page', handler_version: 1,
      enabled: true, selectors: [{ objType: 'jobj', schema }], intents: { open: { entry: { type: 'web' as const, path: '/page' } } } })
    const registry: ContentRegistry = { schema_version: 1, handlers: { 'binder@a#page': handler('binder@a', 'binder.page.v1'), 'ledger@a#page': handler('ledger@a', 'ledger.*') } }
    const readers = (source: Parameters<typeof contentDescriptor>[0], schema?: string) =>
      resolveContentHandlers(registry, emptyDefaults(), contentDescriptor(source, { schema }), 'open', {}, ['binder@a', 'ledger@a']).map(plan => plan.handlerKey)
    expect(readers(page, hints.schema)).toEqual(['binder@a#page', 'system#preview'])
    expect(readers(page, 'ledger.book.v3')).toEqual(['ledger@a#page', 'system#preview'])
    expect(readers(page, 'binder.page.v2')).toEqual(['system#preview'])
    expect(readers(page)).toEqual(['system#preview'])
    // What a path holds may have changed since: the hint is for the one object it names.
    expect(readers({ kind: 'cyfs-path', path: 'cyfs:///home/alice/page' }, 'binder.page.v1')).toEqual(['system#preview'])
  })

  it('offers an App once, by the handler that fits best', () => {
    const handler = (instance: string, id: string, mime: string, priority: number) => ({
      provider: 'app' as const, app_instance_id: instance, handler_id: id, handler_version: 1, enabled: true, selectors: [{ mime }],
      intents: { open: { entry: { type: 'web' as const, path: '/open' }, priority } },
    })
    // Text Editor: text by default, and anything else as text when the user asks for it.
    const registry: ContentRegistry = { schema_version: 1, handlers: {
      'editor@a#any-as-text': handler('editor@a', 'any-as-text', '*/*', 10), 'editor@a#text': handler('editor@a', 'text', 'text/*', 60),
      'editor@b#text': handler('editor@b', 'text', 'text/*', 50),
    } }
    const choices = (name: string, defaults = emptyDefaults()) =>
      resolveContentHandlers(registry, defaults, contentDescriptor({ kind: 'cyfs-path', path: `cyfs:///home/alice/${name}` }), 'open', {}, ['editor@a', 'editor@b']).map(plan => plan.handlerKey)
    expect(choices('trip.md')).toEqual(['editor@a#text', 'editor@b#text', 'system#preview'])
    expect(choices('photo.png')).toEqual(['system#preview', 'editor@a#any-as-text'])
    // The handler the user chose stays the one offered; a disabled one leaves its place to the other.
    expect(choices('trip.md', { ...emptyDefaults(), defaults: { open: { 'mime:text/markdown': 'editor@a#any-as-text' } } })).toEqual(['editor@a#any-as-text', 'editor@b#text', 'system#preview'])
    expect(choices('trip.md', { ...emptyDefaults(), disabled: ['editor@a#text'] })).toEqual(['editor@b#text', 'system#preview', 'editor@a#any-as-text'])
  })

  it('matches every handler of the same App, whatever instance', () => {
    expect(handlerOfApp({ appInstanceId: 'text-editor.buckyos.bns.did@devtest' }, 'text-editor.buckyos.bns.did')).toBe(true)
    expect(handlerOfApp({ appInstanceId: 'text-editor.buckyos.bns.did@bob' }, 'text-editor.buckyos.bns.did@devtest')).toBe(true)
    expect(handlerOfApp({ appInstanceId: 'notes.fixture.bns.did@owner' }, 'text-editor.buckyos.bns.did')).toBe(false)
    expect(handlerOfApp({}, 'text-editor.buckyos.bns.did')).toBe(false)
  })
})

describe('content registry client', () => {
  const client = (values: Record<string, string>) => new ContentRegistryClient({
    get: async (key: string) => {
      if (!(key in values)) throw new Error(`system_config key not found: ${key}`)
      return { value: values[key] }
    },
    set: async () => undefined,
  }, 'alice')
  const registry = JSON.stringify({ schema_version: 1, handlers: {} })

  it('reads schema 1 and takes missing defaults as empty', async () => {
    const c = client({ 'system/content_registry': registry })
    await c.refresh()
    expect(c.registry).toEqual({ schema_version: 1, handlers: {} })
    expect(c.defaults).toEqual(emptyDefaults())
  })

  it('refuses a registry or defaults of another schema_version', async () => {
    await expect(client({ 'system/content_registry': JSON.stringify({ handlers: {} }) }).refresh())
      .rejects.toThrow(/^system\/content_registry: found schema_version nothing, expected 1\. .*pre-release build of BuckyOS/)
    await expect(client({
      'system/content_registry': registry,
      'users/alice/content_defaults': JSON.stringify({ schema_version: 2, defaults: {}, disabled: [] }),
    }).refresh()).rejects.toThrow(/^users\/alice\/content_defaults: found schema_version 2, expected 1\. .*pre-release build of BuckyOS/)
  })
})
