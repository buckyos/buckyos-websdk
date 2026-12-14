import { namelib } from 'buckyos'

export function pem(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  const encoded = btoa(binary).match(/.{1,64}/g)!.join('\n')
  return `-----BEGIN PRIVATE KEY-----\n${encoded}\n-----END PRIVATE KEY-----\n`
}

export async function writeIdentity(
  root: string,
  did: string,
  name: string,
  identityHome = '.buckyos',
): Promise<void> {
  const directory = namelib.DID.fromStr(did).toFilename()
  const publicDirectory = `${root}/${identityHome}/local/identity/${directory}`
  const securityDirectory = `${root}/${identityHome}/security/${directory}`
  await Deno.mkdir(publicDirectory, { recursive: true })
  await Deno.mkdir(securityDirectory, { recursive: true })
  await Deno.writeTextFile(`${publicDirectory}/did.json`, JSON.stringify({ id: did, name }))
  const keyPair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey))
  await Deno.writeTextFile(`${securityDirectory}/authentication.private.pem`, pem(pkcs8))
}
