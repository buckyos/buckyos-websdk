// Scene template data (buckyos notepads/aiws-scene-template-schema-todo.md S2, S11): the ajv helper answers the
// shared validation vectors exactly as the aiworkspace service (store/tests/scene.rs), and the websdk's RFC 8785
// gives the same ObjIds as cyfs-ndn and the aiworkspace core. The vectors and the schema documents are read from a
// sibling buckyos checkout (publish/schemas/), or SCENE_SCHEMAS_DIR.
import * as fs from 'fs'
import * as path from 'path'
import {
  SceneValidator, formatSceneProblems, isFinalSchemaUrl, normalizeAjvErrors, sceneInstanceObjId, sceneProblems, schemaDocumentProblem, schemaMatches, schemaObjId,
} from '../src/aiws_scene'
import { buildNamedObjectByJson } from '../src/ndn_types'

/* eslint-disable @typescript-eslint/no-explicit-any */
const dir = process.env.SCENE_SCHEMAS_DIR ?? path.join(__dirname, '../../buckyos/publish/schemas')
const present = fs.existsSync(path.join(dir, 'tests/validation-vectors.json'))
const read = (p: string) => JSON.parse(fs.readFileSync(path.join(dir, p), 'utf8'))
const TEAM_TRIP = 'https://ndn.buckyos.org/schemas/team-trip/v0.json'

/** publish/schemas/<name>/v<N>.json */
function documents(): Record<string, any>[] {
  const out: Record<string, any>[] = []
  for (const name of fs.readdirSync(dir)) {
    const sub = path.join(dir, name)
    if (name === 'tests' || !fs.statSync(sub).isDirectory()) continue
    for (const f of fs.readdirSync(sub)) if (/^v\d+\.json$/.test(f)) out.push(read(`${name}/${f}`))
  }
  return out
}

if (!present) test.skip(`shared vectors (none at ${dir}; set SCENE_SCHEMAS_DIR)`, () => {})
const describeShared = present ? describe : describe.skip

describeShared('scene schemas: the shared vectors', () => {
  test('every case answers exactly the problems the service answers', () => {
    const file = read('tests/validation-vectors.json')
    const v = new SceneValidator(documents())
    for (const c of file.cases) {
      const got = v.problems(file.schema, c.data).map(p => ({ pointer: p.pointer, keyword: p.keyword }))
      expect({ name: c.name, problems: got }).toEqual({ name: c.name, problems: c.problems })
    }
    // a third party's documents: relative $ref, escaped pointers, anyOf, the common keywords
    const group = file.documents
    const own = new SceneValidator(group.documents)
    for (const c of group.cases) {
      const got = own.problems(group.schema, c.data).map(p => ({ pointer: p.pointer, keyword: p.keyword }))
      expect({ name: c.name, problems: got }).toEqual({ name: c.name, problems: c.problems })
    }
  })

  test('RFC 8785: the same canonical text and ObjId as cyfs-ndn and the core', () => {
    const file = read('tests/jcs-vectors.json')
    for (const vec of file.vectors) {
      const [id, text] = buildNamedObjectByJson(vec.obj_type, vec.value)
      expect({ name: vec.name, text, id: id.toString() }).toEqual({ name: vec.name, text: vec.canonical, id: vec.obj_id })
    }
  })

  test('the documents: their own $id, a known instance type, ObjIds of the lock', () => {
    const docs = documents()
    expect(docs.length).toBeGreaterThanOrEqual(4)
    for (const d of docs) expect(schemaDocumentProblem(d)).toBeNull()
    const v = new SceneValidator(docs)
    expect(v.objType(TEAM_TRIP)).toBe('team-trip')
    expect(v.objType('https://ndn.buckyos.org/schemas/place/v0.json')).toBeNull()
    for (const item of read('schemas.lock.json').items) {
      const doc = docs.find(d => d.$id === item.url)
      expect(doc && schemaObjId(doc)).toBe(item.obj_id)
    }
  })
})

describe('scene schemas: the helper', () => {
  const club = { $schema: 'https://json-schema.org/draft/2020-12/schema', $id: 'https://example.com/schemas/club/v0.json', 'x-buckyos:obj-type': 'club', type: 'object',
    required: ['name', 'founded'], additionalProperties: false,
    properties: { name: { type: 'string', minLength: 1 }, founded: { type: 'string', format: 'date' }, venue: { $ref: '../venue/v0.json' }, 'a/b': { type: 'number' } } }
  const venue = { $schema: 'https://json-schema.org/draft/2020-12/schema', $id: 'https://example.com/schemas/venue/v0.json', type: 'object', required: ['name'], properties: { name: { type: 'string' } } }

  test('missing and unexpected properties are named by their own pointer, sorted', () => {
    const problems = sceneProblems([club, venue], club.$id, { founded: '2027-13-01', venue: {}, extra: 1, 'a/b': 'x' })
    expect(problems.map(p => [p.pointer, p.keyword])).toEqual([['/a~1b', 'type'], ['/extra', 'additionalProperties'], ['/founded', 'format'], ['/name', 'required'], ['/venue/name', 'required']])
    expect(formatSceneProblems(problems.slice(0, 2))).toBe('/a~1b (type), /extra (additionalProperties)')
    expect(sceneProblems({ [club.$id]: club, [venue.$id]: venue }, club.$id, { name: 'Chess', founded: '2027-02-28' })).toEqual([])
  })

  test('a wizard step sees only its own fields', () => {
    const v = new SceneValidator([club, venue])
    expect(v.problemsAt(club.$id, {}, ['/name']).map(p => p.pointer)).toEqual(['/name'])
    expect(v.problemsAt(club.$id, { venue: {} }, ['/venue']).map(p => p.pointer)).toEqual(['/venue/name'])
  })

  test('nothing is fetched: a $ref outside the set fails to compile', () => {
    expect(() => new SceneValidator([club]).problems(club.$id, {})).toThrow()
    expect(() => new SceneValidator([{ $id: 'https://example.com/x.json' }])).toThrow(/\$schema/)
  })

  test('a failed anyOf is one problem, as the service reports it', () => {
    const either = { $schema: 'https://json-schema.org/draft/2020-12/schema', $id: 'https://example.com/schemas/either/v0.json', type: 'object',
      properties: { who: { anyOf: [{ type: 'string' }, { type: 'object', required: ['did'] }] } } }
    expect(sceneProblems([either], either.$id, { who: 3 }).map(p => [p.pointer, p.keyword])).toEqual([['/who', 'anyOf']])
    expect(normalizeAjvErrors(null)).toEqual([])
  })

  test('URLs: final versions, families, ObjIds', () => {
    expect([isFinalSchemaUrl('https://a.example/s/v1.json'), isFinalSchemaUrl('https://a.example/s/v12.json'), isFinalSchemaUrl(TEAM_TRIP), isFinalSchemaUrl('https://a.example/s/v01.json')]).toEqual([true, true, false, false])
    expect(schemaMatches('https://ndn.buckyos.org/schemas/team-trip/v*', TEAM_TRIP)).toBe(true)
    expect(schemaMatches(['https://ndn.buckyos.org/schemas/place/v0.json'], TEAM_TRIP)).toBe(false)
    expect(schemaMatches(TEAM_TRIP, null)).toBe(false)
    expect(schemaObjId(club)).toMatch(/^cyschema:[0-9a-f]{64}$/)
    expect(sceneInstanceObjId('club', club.$id, { name: 'Chess' })).toMatch(/^club:[0-9a-f]{64}$/)
  })
})
