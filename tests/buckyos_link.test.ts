import { recognizeBuckyosLink } from '../src/buckyos_link'
import { formatAppOpenUrl } from '../src/open_app'

const ZONE = 'alice.web3.buckyos.ai'
const TOKEN = 'Qm9iLXNoYXJlLXRva2VuLWZvci10ZXN0cy0xMjM0NTY3OA'

describe('workspace links', () => {
  it('reads the workspace, its Zone and its slug', () => {
    expect(recognizeBuckyosLink(`https://aiws-2612a0b3.${ZONE}/kyoto-trip/day-1?id=s1&block=b2`)).toEqual({
      kind: 'workspace', icon: 'workspace', title: 'kyoto-trip', titleFrom: 'address', zoneHost: ZONE, currentZone: false,
      open: { url: `https://aiws-2612a0b3.${ZONE}/kyoto-trip/day-1?id=s1&block=b2`, target: 'tab' }, workspaceId: 'ws_2612a0b3',
    })
  })
  it('takes the link text as the title, and the address written out as no text', () => {
    const url = `https://aiws-2612a0b3.${ZONE}/kyoto-trip`
    expect(recognizeBuckyosLink(url, { text: '  京都  四日游 ' })).toMatchObject({ title: '京都 四日游', titleFrom: 'text' })
    expect(recognizeBuckyosLink(url, { text: url })).toMatchObject({ title: 'kyoto-trip', titleFrom: 'address' })
    expect(recognizeBuckyosLink(url, { text: `aiws-2612a0b3.${ZONE}/kyoto-trip/` })).toMatchObject({ titleFrom: 'address' })
  })
  it('falls back to the kind for the origin, the fallback slug and a non-ASCII title', () => {
    for (const path of ['', '/', '/workspace', '/-/tasks']) {
      expect(recognizeBuckyosLink(`https://aiws-2612a0b3.${ZONE}${path}`)).toMatchObject({ title: 'AI Workspace', titleFrom: 'kind' })
    }
  })
  it('is always a tab, also on the current Zone (a Workspace is an origin of its own)', () => {
    expect(recognizeBuckyosLink(`https://aiws-2612a0b3.${ZONE}/plan`, { currentZoneHost: `sys.${ZONE}` })).toMatchObject({ currentZone: true, open: { target: 'tab' } })
  })
  it('leaves out API paths and a host that only looks alike', () => {
    expect(recognizeBuckyosLink(`https://aiws-2612a0b3.${ZONE}/kapi/aiworkspace/asset/ws_2612a0b3/o1`)).toBeNull()
    expect(recognizeBuckyosLink(`https://aiws-2612a0b3.${ZONE}/assets/index.js`)).toBeNull()
    expect(recognizeBuckyosLink(`https://aiws-.${ZONE}/plan`)).toBeNull()
    expect(recognizeBuckyosLink(`https://aiws_2612.${ZONE}/plan`)).toBeNull()
    expect(recognizeBuckyosLink(`https://me:pw@aiws-2612a0b3.${ZONE}/plan`)).toBeNull()
  })
})

describe('Files share links', () => {
  it('reads share.<zone>/s/<token> and the files inside a shared folder', () => {
    expect(recognizeBuckyosLink(`https://share.${ZONE}/s/${TOKEN}`)).toEqual({
      kind: 'file_share', icon: 'file', title: 'Shared files', titleFrom: 'kind', zoneHost: ZONE, currentZone: false,
      open: { url: `https://share.${ZONE}/s/${TOKEN}`, target: 'tab' },
    })
    expect(recognizeBuckyosLink(`https://share.${ZONE}/s/${TOKEN}/d/photos/1.jpg`, { text: 'Photos' })).toMatchObject({ kind: 'file_share', title: 'Photos' })
  })
  it('needs both the share host and the /s/ path', () => {
    expect(recognizeBuckyosLink(`https://share.${ZONE}/other`)).toBeNull()
    expect(recognizeBuckyosLink(`https://${ZONE}/s/${TOKEN}`)).toBeNull()
    expect(recognizeBuckyosLink(`https://share.${ZONE}/s/abc`)).toBeNull()
  })
})

describe('invitations', () => {
  it('reads a resource share invitation on the Zone root', () => {
    expect(recognizeBuckyosLink(`https://${ZONE}/sso/share/inv-AbC_d-1234567890abcdefghijkl`)).toEqual({
      kind: 'share_invite', icon: 'invite', title: 'Invitation', titleFrom: 'kind', zoneHost: ZONE, currentZone: false,
      open: { url: `https://${ZONE}/sso/share/inv-AbC_d-1234567890abcdefghijkl`, target: 'tab' }, inviteId: 'inv-AbC_d-1234567890abcdefghijkl',
    })
  })
  it('reads a share entry, and the Zone of a sys. host', () => {
    expect(recognizeBuckyosLink('https://sys.buckyos.ai/sso/entry?service=aiworkspace&entry=se-1')).toMatchObject({ kind: 'share_invite', zoneHost: 'buckyos.ai', inviteId: 'se-1' })
    expect(recognizeBuckyosLink('https://buckyos.ai/sso/entry?service=aiworkspace')).toBeNull()
    expect(recognizeBuckyosLink(`https://${ZONE}/sso/share/other`)).toBeNull()
  })
})

describe('Agent browser links', () => {
  it('opens in the Desktop on the current Zone, as the App page that names the Agent', () => {
    const link = recognizeBuckyosLink(`https://${ZONE}/?agent_browser=jarvis&mode=page&group=old`, { currentZoneHost: ZONE })
    expect(link).toEqual({
      kind: 'agent_browser', icon: 'browser', title: 'Agent browser', titleFrom: 'kind', zoneHost: ZONE, currentZone: true, agent: 'jarvis',
      open: { url: `https://${ZONE}/?agent_browser=jarvis&mode=page&group=old`, target: 'desktop', app: { app: 'agent-browser', path: '/?agent=jarvis&mode=page' } },
    })
  })
  it('opens another Zone\'s in a tab', () => {
    expect(recognizeBuckyosLink(`https://bob.example.org/?agent_browser=jarvis`, { currentZoneHost: ZONE })).toMatchObject({ zoneHost: 'bob.example.org', currentZone: false, open: { target: 'tab' } })
  })
  it('resolves a relative link against the current Zone, which a port and sys. do not change', () => {
    const link = recognizeBuckyosLink('/?agent_browser=', { currentZoneHost: `sys.${ZONE}:443` })
    expect(link).toMatchObject({ zoneHost: ZONE, currentZone: true, open: { url: `https://${ZONE}/?agent_browser=`, target: 'desktop', app: { app: 'agent-browser', path: '/' } } })
    expect(link?.agent).toBeUndefined()
    expect(recognizeBuckyosLink('/?agent_browser=jarvis', { base: 'http://127.0.0.1:4173', currentZoneHost: '127.0.0.1' })).toMatchObject({ zoneHost: '127.0.0.1', currentZone: true })
    expect(recognizeBuckyosLink('/?agent_browser=jarvis')).toBeNull()
  })
  it('is titled by the site it opens', () => {
    const page = encodeURIComponent('https://www.tabelog.com/kyoto/rst/1/')
    expect(recognizeBuckyosLink(`https://${ZONE}/?agent_browser=jarvis&mode=page&url=${page}`, { currentZoneHost: ZONE })).toMatchObject({
      title: 'tabelog.com', titleFrom: 'address',
      open: { target: 'desktop', app: { app: 'agent-browser', path: `/?agent=jarvis&mode=page&url=${page}` } },
    })
  })
  it('only on the Desktop root', () => {
    expect(recognizeBuckyosLink(`https://${ZONE}/messagehub?agent_browser=jarvis`)).toBeNull()
  })
})

describe('App pages', () => {
  it('reads /?open-app= on any Zone', () => {
    expect(recognizeBuckyosLink(`https://${ZONE}/?open-app=files&path=%2Fhome%2Falice`, { currentZoneHost: ZONE })).toEqual({
      kind: 'app', icon: 'app', title: 'files', titleFrom: 'address', zoneHost: ZONE, currentZone: true, appId: 'files',
      open: { url: `https://${ZONE}/?open-app=files&path=%2Fhome%2Falice`, target: 'desktop', app: { app: 'files', path: '/home/alice' } },
    })
    expect(recognizeBuckyosLink('https://bob.example.org/?open-app=files')).toMatchObject({ kind: 'app', currentZone: false, open: { target: 'tab' } })
    expect(recognizeBuckyosLink(`https://${ZONE}/?open-app=..%2Fx`)).toBeNull()
  })
  it('reads /app/<app> only on a Zone the caller knows', () => {
    expect(recognizeBuckyosLink(`https://${ZONE}/app/settings/appearance?x=1`, { currentZoneHost: ZONE })).toMatchObject({
      kind: 'app', appId: 'settings', open: { target: 'desktop', app: { app: 'settings', path: '/appearance?x=1' } },
    })
    expect(recognizeBuckyosLink(`https://${ZONE}/app/files?path=%2Fhome`, { currentZoneHost: ZONE })?.open.app).toEqual({ app: 'files', path: '/?path=%2Fhome' })
    expect(recognizeBuckyosLink(`https://${ZONE}/app/files`, { currentZoneHost: ZONE })?.open.app).toEqual({ app: 'files' })
    expect(recognizeBuckyosLink('https://bob.example.org/app/files', { currentZoneHost: ZONE, knownZoneHosts: ['bob.example.org'] })).toMatchObject({ kind: 'app', currentZone: false, open: { target: 'tab' } })
    expect(recognizeBuckyosLink('https://example.com/app/files', { currentZoneHost: ZONE })).toBeNull()
  })
  it('reads buckyos://app.open and opens it through its Zone\'s page', () => {
    const address = formatAppOpenUrl({ zoneHost: ZONE, app: 'files', path: '/home/alice' })
    expect(recognizeBuckyosLink(address)).toMatchObject({
      kind: 'app', zoneHost: ZONE, currentZone: false,
      open: { url: `https://${ZONE}/?open-app=files&path=%2Fhome%2Falice`, target: 'tab' },
    })
    expect(recognizeBuckyosLink(address, { currentZoneHost: ZONE })?.open).toMatchObject({ target: 'desktop', app: { app: 'files', path: '/home/alice' } })
  })
})

describe('everything else', () => {
  it.each([
    'https://example.com/',
    'https://example.com/?ref=aiws-1.x',
    'ftp://share.example.com/s/abcdefghijk',
    'mailto:alice@example.com',
    'buckyos://sign.payload?v=1&request_url=https%3A%2F%2Fa',
    'https://jump.buckyos.org/go/app.install#v=1&identifier=x',
    'not a url',
    '',
    `https://aiws-1.${ZONE}/${'a'.repeat(9000)}`,
  ].map(address => [address.length > 80 ? `${address.slice(0, 40)}… (${address.length} characters)` : JSON.stringify(address), address]))('%s is a plain link', (_name, address) => {
    expect(recognizeBuckyosLink(address, { currentZoneHost: ZONE })).toBeNull()
  })
})
