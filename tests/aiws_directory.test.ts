import { AiWorkspaceClient } from '../src/aiworkspace_client'

describe('AI Workspace directory media', () => {
  it('reports photo comment support for native, mounted and older directories', async () => {
    const call = jest.fn()
      .mockResolvedValueOnce({ ok: true, mount: null, photo_comments: true })
      .mockResolvedValueOnce({ ok: true, mount: '/home/photos', photo_comments: false })
      .mockResolvedValueOnce({ ok: true, mount: null })
    const client = new AiWorkspaceClient({ call } as never)
    const native: boolean | undefined = (await client.dirList('ws', 'album')).photo_comments
    expect(native).toBe(true)
    expect((await client.dirList('ws', 'mount')).photo_comments).toBe(false)
    expect((await client.dirList('ws', 'legacy')).photo_comments).toBeUndefined()
  })

  it('exposes optional durations and distinguishes a capped query from an exact fit', async () => {
    const video = { entity_id: 'album', name: 'a.mov', object_id: 'file:ab', duration_ms: 1234 }
    const call = jest.fn()
      .mockResolvedValueOnce({ ok: true, members: { 'a.mov': video }, truncated: false })
      .mockResolvedValueOnce({ ok: true, items: [video], truncated: true })
      .mockResolvedValueOnce({ ok: true, items: [video], truncated: false })
      .mockResolvedValueOnce({ ok: true, items: [{ entity_id: 'album', name: 'b.mov' }] })
    const client = new AiWorkspaceClient({ call } as never)
    const list = await client.dirList('ws', 'album')
    const ms: number | undefined = list.members['a.mov'].duration_ms
    expect(ms).toBe(1234)
    const result = await client.dirQuery('ws', ['album'], { limit: 1 })
    expect(call).toHaveBeenLastCalledWith('dir.query', { workspace_id: 'ws', entity_ids: ['album'], limit: 1 })
    const truncated: boolean | undefined = result.truncated
    const duration: number | undefined = result.items[0].duration_ms
    expect([truncated, duration]).toEqual([true, ms])
    const exact = await client.dirQuery('ws', ['album'], { limit: 1 })
    expect(exact.truncated).toBe(false)
    const legacy = await client.dirQuery('ws', ['album'])
    expect(legacy.truncated).toBeUndefined()
    expect(legacy.items[0].duration_ms).toBeUndefined()
  })
})
