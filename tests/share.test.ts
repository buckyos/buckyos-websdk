import { emptyDefaults, matchSelector, readShareMessage, recognizeShare, resolveContentHandlers, googleMapsPoint, isGoogleMapsUrl, PLACE_SCHEMA, SHARE_LIMITS, shareTraits, type ContentHandlerEntry, type ContentRegistry, type ContentSelector, type ShareFileInfo, type ShareLink, type ShareText } from '../src/content'

const text: ShareText = { kind: 'text', text: 'hello' }
const link: ShareLink = { kind: 'link', url: 'https://example.com/' }
const place: ShareLink = { kind: 'link', url: 'https://maps.app.goo.gl/x', data: { schema: PLACE_SCHEMA, value: { name: 'Louvre' } } }
const file = (name: string, mime: string): ShareFileInfo => ({ kind: 'file', name, mime, size: 10 })
const photo = file('a.jpg', 'image/jpeg')
const clip = file('b.mp4', 'video/mp4')
const pdf = file('c.pdf', 'application/pdf')

describe('matching what is shared', () => {
  const handler = (id: string, selectors: ContentSelector[], multiSource: boolean, extra: Partial<ContentHandlerEntry> = {}): ContentHandlerEntry => ({
    provider: 'system', handler_id: id, handler_version: 1, selectors, enabled: true,
    intents: { share: { entry: { type: 'builtin', target: id }, multiSource } }, ...extra,
  })
  const registry: ContentRegistry = {
    schema_version: 1,
    handlers: {
      'system#message': handler('message', [{ mime: '*/*' }], true),
      'system#post': handler('post', [{ mime: ['text/plain', 'text/uri-list', 'image/*', 'video/*', 'audio/*'] }], true),
      'system#save': handler('save', [{ objType: 'cyfile' }], true),
      'notes@alice#one': handler('one', [{ mime: 'text/plain' }], false, { provider: 'app', app_instance_id: 'notes@alice', intents: { open: { entry: { type: 'web', path: '/open' } }, share: { entry: { type: 'web', path: '/share' } } } }),
      'trips@alice#place': handler('place', [{ schema: PLACE_SCHEMA }], false, { provider: 'app', app_instance_id: 'trips@alice', intents: { share: { entry: { type: 'web', path: '/share' } } } }),
    },
  }
  const targets = (...items: Array<ShareText | ShareLink | ShareFileInfo>) =>
    resolveContentHandlers(registry, emptyDefaults(), items.map(shareTraits), 'share', {}, ['notes@alice', 'trips@alice']).map(plan => plan.handlerKey)

  it('sees text, links, places and files as the selectors name them', () => {
    expect(targets(text)).toEqual(expect.arrayContaining(['notes@alice#one', 'system#message', 'system#post']))
    expect(targets(text)).not.toContain('system#save')
    expect(targets(link)).not.toContain('notes@alice#one')
    expect(targets(link)).not.toContain('trips@alice#place')
    expect(targets(photo)).toEqual(expect.arrayContaining(['system#save', 'system#message', 'system#post']))
    expect(targets(pdf)).not.toContain('system#post')
    expect(targets(pdf)).toContain('system#save')
  })

  it('puts a place first where places are taken, and still offers it as a link', () => {
    expect(targets(place)[0]).toBe('trips@alice#place')
    expect(targets(place)).toEqual(expect.arrayContaining(['system#message', 'system#post']))
  })

  it('needs every item taken, and multiSource for several', () => {
    expect(targets(photo, clip)).toEqual(expect.arrayContaining(['system#post', 'system#save', 'system#message']))
    expect(targets(photo, pdf)).not.toContain('system#post')
    expect(targets(photo, pdf)).toContain('system#save')
    expect(targets(text, text)).not.toContain('notes@alice#one')
  })

  it('keeps open and share apart, and hides what is disabled or not installed', () => {
    const plans = resolveContentHandlers(registry, { ...emptyDefaults(), disabled: ['system#post'] }, shareTraits(text), 'share')
    expect(plans.map(plan => plan.handlerKey)).toEqual(['system#message'])
    expect(plans[0]).toMatchObject({ intent: 'share', binding: { entry: { type: 'builtin', target: 'message' } } })
    const open = resolveContentHandlers(registry, emptyDefaults(), { source: { kind: 'object-id', objectId: 'cyfile:a' }, mime: 'text/plain' }, 'open', {}, ['notes@alice'])
    expect(open.map(plan => plan.handlerKey).sort()).toEqual(['notes@alice#one', 'system#preview'])
  })

  it('does not take a default of open for share', () => {
    const defaults = { ...emptyDefaults(), defaults: { open: { 'text/plain': 'system#post' } } }
    expect(resolveContentHandlers(registry, defaults, shareTraits(text), 'share').some(plan => plan.reason === 'user-default')).toBe(false)
  })

  it('gives a file its extension', () => {
    expect(matchSelector({ ext: ['.jpg'] }, shareTraits(photo))).toBeGreaterThan(0)
    expect(shareTraits(file('README', 'text/plain'))).toEqual({ objType: 'cyfile', mime: 'text/plain', name: 'README', size: 10 })
  })
})

describe('a share across a window boundary', () => {
  const message = (items: unknown[], extra: object = {}) => ({ requestId: 'r-12345678', handlerId: 'share-message', items, ...extra })
  const url = `/.buckyos/share/${'a'.repeat(32)}/0`

  it('copies a good one', () => {
    const items = [text, { ...place, title: 'Louvre', text: 'Paris' }, { ...photo, url }]
    expect(readShareMessage(message(items, { origin: { app: 'Maps' }, more: 1 }))).toEqual(message(items, { origin: { app: 'Maps' } }))
  })

  it('refuses what is not one', () => {
    const good = { kind: 'text', text: 'a' }
    expect(readShareMessage(message([good]))).toBeTruthy()
    for (const items of [
      [], Array(SHARE_LIMITS.items + 1).fill(good), [{ kind: 'text', text: '' }], [{ kind: 'text', text: 'é'.repeat(SHARE_LIMITS.textBytes / 2 + 1) }],
      [{ kind: 'link', url: 'javascript:alert(1)' }], [{ kind: 'link', url: `https://example.com/${'a'.repeat(SHARE_LIMITS.url)}` }],
      [{ ...link, title: 'a'.repeat(SHARE_LIMITS.title + 1) }], [{ ...photo, url: 'https://evil.example/a' }], [{ ...photo, url: '/.buckyos/share/../x/0' }],
      [{ ...photo, name: '../a.jpg', url }], [{ ...photo, size: -1, url }], [{ ...link, data: { schema: '', value: {} } }], [{ ...link, data: { schema: 's', value: [] } }],
      [{ kind: 'other' }], [null],
    ]) expect(readShareMessage(message(items))).toBeUndefined()
    expect(readShareMessage({ ...message([good]), requestId: 'short' })).toBeUndefined()
    expect(readShareMessage({ ...message([good]), handlerId: 'a#b' })).toBeUndefined()
    expect(readShareMessage(null)).toBeUndefined()
  })
})

describe('recognizing a shared text', () => {
  const link = 'https://maps.app.goo.gl/AbCdEf123456'

  it('takes a place from what Google Maps shares', () => {
    expect(recognizeShare({ text: `Machu Picchu\n08680, Peru\n${link}` })).toEqual({
      kind: 'link', url: link, title: 'Machu Picchu', text: 'Machu Picchu\n08680, Peru',
      data: { schema: PLACE_SCHEMA, value: { name: 'Machu Picchu', address: '08680, Peru' } },
    })
    expect(recognizeShare({ title: 'Café de Flore', text: `Café de Flore\n172 Bd Saint-Germain\n+33 1 45 48 55 26\n\n${link}` })).toMatchObject({
      title: 'Café de Flore', data: { value: { name: 'Café de Flore', address: '172 Bd Saint-Germain' } },
    })
    expect(recognizeShare({ title: '东京塔', text: link })).toEqual({ kind: 'link', url: link, title: '东京塔', data: { schema: PLACE_SCHEMA, value: { name: '东京塔' } } })
  })

  it('reads the name and the point of a full address', () => {
    const url = 'https://www.google.co.jp/maps/place/Tokyo+Tower/@35.6,139.7,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d35.6585805!4d139.7454329'
    expect(recognizeShare({ text: url })).toEqual({ kind: 'link', url, title: 'Tokyo Tower', data: { schema: PLACE_SCHEMA, value: { name: 'Tokyo Tower', geo: { lat: 35.6585805, lon: 139.7454329 } } } })
    expect(googleMapsPoint('https://www.google.com/maps/place/X/@35.6,139.7,17z')).toBeUndefined()
    expect(googleMapsPoint('https://www.google.com/maps/place/X/data=%213d-13.165%214d-72.549')).toEqual({ lat: -13.165, lon: -72.549 })
    expect(googleMapsPoint('https://www.google.com/maps/place/X/data=!3d95.1!4d10')).toBeUndefined()
    expect(googleMapsPoint('https://evil.example/maps/place/X/data=!3d1!4d1')).toBeUndefined()
  })

  it('takes a route for a link, not for a place', () => {
    expect(recognizeShare({ text: `To see fastest route with current traffic visit ${link}` })).not.toHaveProperty('data')
    expect(recognizeShare({ title: 'A to B', text: 'https://www.google.com/maps/dir/A/B' })).toEqual({ kind: 'link', url: 'https://www.google.com/maps/dir/A/B', title: 'A to B' })
  })

  it('knows the hosts of Google Maps only', () => {
    for (const url of [link, 'https://goo.gl/maps/x', 'https://www.google.com/maps/place/x', 'https://google.de/maps', 'https://www.google.com.br/maps/search/x', 'https://maps.google.co.uk/?q=x'])
      expect(isGoogleMapsUrl(url)).toBe(true)
    for (const url of ['https://goo.gl/x', 'https://www.google.com/search?q=maps', 'https://maps.google.evil.example/', 'https://www.google.com.evil.example/maps', 'https://maps.app.goo.gl.evil.example/x', 'ftp://maps.google.com/'])
      expect(isGoogleMapsUrl(url)).toBe(false)
  })

  it('takes a page for a link with its title', () => {
    expect(recognizeShare({ title: 'Example  Domain', text: 'https://example.com/a?b=1#c' })).toEqual({ kind: 'link', url: 'https://example.com/a?b=1#c', title: 'Example Domain' })
    expect(recognizeShare({ text: 'Look at this: https://example.com/a.' })).toEqual({ kind: 'link', url: 'https://example.com/a', title: 'Look at this:' })
    expect(recognizeShare({ text: '“Quote” https://x.com/a/status/1?s=20' })).toMatchObject({ kind: 'link', url: 'https://x.com/a/status/1?s=20' })
    expect(recognizeShare({ text: '看这个https://example.com/一篇文章' })).toMatchObject({ kind: 'link', url: 'https://example.com/' })
    expect(recognizeShare({ text: 'buckyos://open?app=files' })).toMatchObject({ kind: 'link', url: 'buckyos://open?app=files' })
  })

  it('leaves the rest a text', () => {
    expect(recognizeShare({ text: '  hello \n world ' })).toEqual({ kind: 'text', text: 'hello \n world' })
    expect(recognizeShare({ title: 'only a title' })).toEqual({ kind: 'text', text: 'only a title' })
    expect(recognizeShare({ text: 'https://a.example/ and https://b.example/' })).toMatchObject({ kind: 'text' })
    const article = `${'long '.repeat(80)}https://a.example/ ${'more '.repeat(80)}`
    expect(recognizeShare({ text: article })).toEqual({ kind: 'text', text: article.trim() })
    expect(recognizeShare({ text: '  ' })).toBeUndefined()
    expect(recognizeShare({ text: `https://example.com/${'a'.repeat(5000)}` })).toMatchObject({ kind: 'text' })
  })
})
