/**
 * PKCE (RFC 7636) helpers using node:crypto.
 */
import { createHash, randomBytes } from 'node:crypto'

/** RFC 7636 "unreserved" characters allowed in a code verifier. */
const UNRESERVED = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~'
/** Largest multiple of the alphabet size below 256, for unbiased rejection sampling. */
const REJECT_AT = Math.floor(256 / UNRESERVED.length) * UNRESERVED.length

export const CODE_VERIFIER_LENGTH = 64

/** Cryptographically random code verifier (43–128 chars; default 64). */
export function generateCodeVerifier(length: number = CODE_VERIFIER_LENGTH): string {
  if (!Number.isInteger(length) || length < 43 || length > 128) {
    throw new RangeError('PKCE code verifier length must be an integer between 43 and 128')
  }
  let out = ''
  while (out.length < length) {
    for (const byte of randomBytes(length * 2)) {
      if (byte >= REJECT_AT) continue
      out += UNRESERVED[byte % UNRESERVED.length]
      if (out.length === length) break
    }
  }
  return out
}

/** S256 code challenge: BASE64URL(SHA-256(verifier)) without padding. */
export function codeChallengeS256(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url')
}

/** Opaque, unguessable OAuth state (256 bits, base64url). */
export function generateState(): string {
  return randomBytes(32).toString('base64url')
}
