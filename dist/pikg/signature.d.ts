/** Who signed `APPDOC.jwt`, as the signature proves it: the DID it names (`kid`) and the Ed25519 key (`jwk.x`,
 * base64url) it verified with. Whether that key belongs to that DID, and who the signer is to the installer, is
 * decided by the Zone (`classify_signer`), never by the package. */
export interface PikgSignature {
    signer_did: string;
    public_key: string;
}
/** `APPDOC.jwt`: a compact JWS, header `{"alg":"EdDSA","kid":"<signer DID>","jwk":{"kty":"OKP","crv":"Ed25519","x":…}}`,
 * claims the AppDoc. */
export declare function signAppDoc(appDoc: Record<string, unknown>, privateKeyPem: string, signerDid: string): Promise<string>;
/** Verify `APPDOC.jwt` with the key its header carries and return its claims. Anything wrong rejects the package. */
export declare function verifyAppDocJwt(jwt: string): Promise<{
    claims: Record<string, unknown>;
    signature: PikgSignature;
}>;
//# sourceMappingURL=signature.d.ts.map