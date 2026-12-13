import { createHash, randomBytes, randomInt } from 'node:crypto'
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '@firstbeat/shared'

/** 256-bit opaque bearer token, base64url encoded (43 chars). */
export function generateSessionToken(): string {
  return randomBytes(32).toString('base64url')
}

/** Only the SHA-256 hash of a token is ever stored. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

/** Room code from the unambiguous alphabet using crypto randomness. */
export function generateRoomCode(): string {
  let code = ''
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)]
  }
  return code
}

/** Short url-safe random id for engine entities (windows, attempts, commands). */
export function generateShortId(): string {
  return randomBytes(12).toString('base64url')
}

/** Uniform random 32-bit seed for seeded rngs (game randomness, not secrets). */
export function randomSeed(): number {
  return randomBytes(4).readUInt32LE(0)
}
