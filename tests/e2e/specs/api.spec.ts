import { expect, test } from '@playwright/test'

const PROFILE = { name: 'Api', avatar: { emoji: '🎧', hue: 262 } }
const NOT_FOUND = { error: { code: 'ROOM_NOT_FOUND' } }

test.describe('HTTP API smoke', () => {
  test('GET /api/health reports an in-memory server without revealing room counts', async ({
    request,
  }) => {
    const res = await request.get('/api/health')
    expect(res.status()).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(body).toMatchObject({ status: 'ok', persistence: 'memory' })
    expect(typeof body.uptimeSec).toBe('number')
    expect(body, 'no room count (anti-enumeration)').not.toHaveProperty('rooms')
  })

  test('unknown, malformed and over-long room codes all get the same ROOM_NOT_FOUND', async ({
    request,
  }) => {
    const codes = ['ZZZZZ', 'Q7F8K', 'zzzzz', 'O0I1L', 'AB!CD', 'A', 'ABCDEFGHJKMNPQRSTUVWXYZ']
    const seen = new Set<string>()
    for (const code of codes) {
      for (const [path, data] of [
        [`/api/rooms/${encodeURIComponent(code)}/join`, { profile: PROFILE }],
        [`/api/rooms/${encodeURIComponent(code)}/spectate`, {}],
      ] as const) {
        const res = await request.post(path, { data })
        expect(res.status(), `${path}`).toBe(404)
        expect(await res.json(), `${path}`).toEqual(NOT_FOUND)
        seen.add(`${res.status()} ${await res.text()}`)
      }
    }
    expect(seen.size, 'responses are byte-identical').toBe(1)
  })

  test('create → join → resume returns the same player; session tokens are opaque', async ({
    request,
  }) => {
    const created = await request.post('/api/rooms', {
      data: { profile: PROFILE, settings: { playbackMode: 'demo' } },
    })
    expect(created.status()).toBe(201)
    const host = (await created.json()) as {
      code: string
      role: string
      participantId: string
      token: string
    }
    expect(host.code).toMatch(/^[A-HJ-NP-Z2-9]{5}$/)
    expect(host.role).toBe('player')
    expect(host.token.length).toBeGreaterThanOrEqual(32)

    const joined = await request.post(`/api/rooms/${host.code}/join`, {
      data: { profile: { ...PROFILE, name: 'Guest' } },
    })
    expect(joined.status()).toBe(200)
    const guest = (await joined.json()) as { participantId: string; token: string }
    expect(guest.participantId).not.toBe(host.participantId)

    const resumed = await request.post(`/api/rooms/${host.code}/join`, {
      data: { profile: { ...PROFILE, name: 'Guest' }, resumeToken: guest.token },
    })
    expect(((await resumed.json()) as { participantId: string }).participantId).toBe(
      guest.participantId,
    )

    // Codes are case-insensitive for people typing them.
    const lower = await request.post(`/api/rooms/${host.code.toLowerCase()}/spectate`, { data: {} })
    expect(lower.status()).toBe(200)
    expect(((await lower.json()) as { role: string }).role).toBe('spectator')
  })

  test('Spotify stays gated; demo audio is never labelled as the real recording', async ({
    request,
  }) => {
    const providers = (await (await request.get('/api/providers')).json()) as {
      playbackModes: Array<{ mode: string; available: boolean; isRealAudio: boolean }>
      spotify: { gameplayEnabled: boolean }
    }
    expect(providers.spotify.gameplayEnabled).toBe(false)
    expect(providers.playbackModes.find((m) => m.mode === 'demo')).toMatchObject({
      available: true,
      isRealAudio: false,
    })
    expect(providers.playbackModes.find((m) => m.mode === 'spotify')).toMatchObject({
      available: false,
    })

    const res = await request.post('/api/rooms', {
      data: { profile: PROFILE, settings: { playbackMode: 'spotify' } },
    })
    expect(res.status()).toBeGreaterThanOrEqual(400)
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      'PROVIDER_UNAVAILABLE',
    )
  })

  test('SPA fallback, API 404s and security headers', async ({ request }) => {
    const spa = await request.get('/room/ABCDE')
    expect(spa.status()).toBe(200)
    expect(spa.headers()['content-type']).toContain('text/html')
    expect(await spa.text()).toContain('<div id="app"')

    const api404 = await request.get('/api/does-not-exist')
    expect(api404.status()).toBe(404)
    expect(api404.headers()['content-type']).toContain('application/json')

    const home = await request.get('/')
    const headers = home.headers()
    expect(headers['content-security-policy']).toContain("default-src 'self'")
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'")
    expect(headers['x-content-type-options']).toBe('nosniff')
  })
})
