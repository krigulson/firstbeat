import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspect } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { FileSpotifyTokenStore } from '../src'

const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})

const tokens = { accessToken: 'AT-secret', refreshToken: 'RT-secret', expiresAt: 1, scope: 's', authorizedAt: 0 }

describe('FileSpotifyTokenStore', () => {
  it('keeps the connection across restarts in a file only this user can read', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fb-spotify-'))
    dirs.push(dir)
    const path = join(dir, 'nested', 'spotify.json')
    await new FileSpotifyTokenStore(path).set('account', tokens)
    // A new instance (= server restart) reads it back.
    expect(await new FileSpotifyTokenStore(path).get('account')).toEqual(tokens)
    expect((await stat(path)).mode & 0o777).toBe(0o600)
    const again = new FileSpotifyTokenStore(path)
    await again.delete('account')
    expect(await new FileSpotifyTokenStore(path).get('account')).toBeNull()
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({})
    // Never prints tokens.
    expect(inspect(again)).not.toContain('secret')
    expect(JSON.stringify(again)).not.toContain('secret')
  })
})
