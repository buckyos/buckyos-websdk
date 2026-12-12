import vectors from './invoke_vectors.json'
import { buildJumpUrl, invokeToJump, invokeToZoneUrl, jumpToInvoke, zoneUrlToInvoke, parseInvokeUrl } from '../src/invoke'

test.each(vectors.valid)('%s', (jump, invoke, page) => {
  expect(jumpToInvoke(jump)).toBe(invoke)
  expect(invokeToJump(invoke)).toBe(jump)
  expect(invokeToZoneUrl(invoke, 'alice.web3.buckyos.ai')).toBe(page)
  expect(invokeToZoneUrl(zoneUrlToInvoke(page))).toBe(page.includes('/sysdlg/') && !page.endsWith('#direct') ? page + '#direct' : page)
})
test.each(vectors.invalid)('rejects %s', raw => {
  if (raw.startsWith('https:')) expect(() => jumpToInvoke(raw)).toThrow()
  else expect(parseInvokeUrl(raw)).toBeUndefined()
})
test('fails closed on a bad destination or resource', () => {
  for (const targetHost of ['https://x', 'x:443', 'x@y.org', 'x.y/path', '', 'share.alice.example']) {
    expect(() => buildJumpUrl('app.install', { identifier: 'a' }, { targetHost })).toThrow()
  }
  for (const bad of ['https://share.a.b/app/files', 'https://a.b/s/token', 'https://a.b/sysdlg/saveas?url=file:x', 'https://a.b/app/notes/../../login']) {
    expect(() => zoneUrlToInvoke(bad)).toThrow()
  }
  expect(() => buildJumpUrl('file.saveas', { url: 'https://a.org/' + '中'.repeat(1400) })).toThrow()
  expect(() => buildJumpUrl('app.open', { app: 'x', path: '/' + '!'.repeat(3000) + '中'.repeat(360) }, { targetHost: 'example.org' })).toThrow()
  expect(buildJumpUrl('app.install', { identifier: 'a' }, { targetHost: 'sys.example.org', jumpBase: 'invalid' })).toBe('https://jump.example.org/go/app.install#v=1&desktop=sys&identifier=a')
})
