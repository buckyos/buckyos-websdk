import {
  base64UrlDecodeToBytes,
  base64UrlDecodeToString,
  getPublicKeyXFromPrivatePem,
  signJwtEdDSA,
  verifyJwtEdDSA,
} from '../namelib'
import { invalid } from './errors'

/** Who signed `APPDOC.jwt`, as the signature proves it: the DID it names (`kid`) and the Ed25519 key (`jwk.x`,
 * base64url) it verified with. Whether that key belongs to that DID, and who the signer is to the installer, is
 * decided by the Zone (`classify_signer`), never by the package. */
export interface PikgSignature {
  signer_did: string
  public_key: string
}

const DID = /^did:[a-z0-9]+:[^\s]+$/

/** `APPDOC.jwt`: a compact JWS, header `{"alg":"EdDSA","kid":"<signer DID>","jwk":{"kty":"OKP","crv":"Ed25519","x":…}}`,
 * claims the AppDoc. */
export async function signAppDoc(appDoc: Record<string, unknown>, privateKeyPem: string, signerDid: string): Promise<string> {
  if (!DID.test(signerDid)) throw invalid('signature', `the signer must be a DID: ${signerDid}`)
  const x = await getPublicKeyXFromPrivatePem(privateKeyPem)
  return await signJwtEdDSA(appDoc, privateKeyPem, { alg: 'EdDSA', kid: signerDid, jwk: { kty: 'OKP', crv: 'Ed25519', x } })
}

/** Verify `APPDOC.jwt` with the key its header carries and return its claims. Anything wrong rejects the package. */
export async function verifyAppDocJwt(jwt: string): Promise<{ claims: Record<string, unknown>; signature: PikgSignature }> {
  const parts = jwt.split('.')
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) {
    throw invalid('signature', 'APPDOC.jwt is not a compact JWS')
  }
  const header = decodeSegment(parts[0], 'header')
  const claims = decodeSegment(parts[1], 'claims')
  if (header.alg !== 'EdDSA') throw invalid('signature', 'APPDOC.jwt must be signed with EdDSA')
  if (typeof header.kid !== 'string' || !DID.test(header.kid)) throw invalid('signature', 'APPDOC.jwt kid must be the signer DID')
  const jwk = header.jwk
  if (!jwk || typeof jwk !== 'object' || Array.isArray(jwk)) throw invalid('signature', 'APPDOC.jwt carries no jwk')
  const { kty, crv, x } = jwk as Record<string, unknown>
  if (kty !== 'OKP' || crv !== 'Ed25519' || typeof x !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(x) || base64UrlDecodeToBytes(x).length !== 32) {
    throw invalid('signature', 'APPDOC.jwt jwk must be an Ed25519 public key')
  }
  try {
    await verifyJwtEdDSA(jwt, { kty: 'OKP', crv: 'Ed25519', x })
  } catch (error) {
    throw invalid('signature', `APPDOC.jwt signature does not verify: ${error instanceof Error ? error.message : String(error)}`)
  }
  return { claims, signature: { signer_did: header.kid, public_key: x } }
}

function decodeSegment(segment: string, label: string): Record<string, unknown> {
  let value: unknown
  try {
    value = JSON.parse(base64UrlDecodeToString(segment))
  } catch {
    throw invalid('signature', `APPDOC.jwt ${label} is not JSON`)
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid('signature', `APPDOC.jwt ${label} must be an object`)
  return value as Record<string, unknown>
}
