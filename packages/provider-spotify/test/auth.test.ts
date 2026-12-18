import { inspect } from 'node:util'
import { describe, expect, it } from 'vitest'
import {
  AUTH_STATE_TTL_MS,
  InMemorySpotifyTokenStore,
  REFRESH_TOKEN_MAX_AGE_MS,
  SpotifyAuthError,
  codeChallengeS256,
  createSpotifyAuthProvider,
  generateCodeVerifier,
  generateState,
} from '../src'
import type { SpotifyTokenSet } from '../src'
import { CLIENT_ID, FakeFetch, ManualClock, REDIRECT_URI, enabledConfig, json } from './helpers'

const TOKEN_URL = 'https://accounts.spotify.com/api/token'

function setup() {
  const fake = new FakeFetch()
  const clock = new ManualClock()
  const store = new InMemorySpotifyTokenStore()
  const auth = createSpotifyAuthProvider(enabledConfig(), {
    tokenStore: store,
    fetch: fake.fetch,
    now: clock.now,
  })
  return { fake, clock, store, auth }
}

const tokenResponse = (overrides: Record<string, unknown> = {}) =>
  json(200, {
    access_token: 'access-1',
    token_type: 'Bearer',
    scope: 'user-read-playback-state user-modify-playback-state',
    expires_in: 3600,
    refresh_token: 'refresh-1',
    ...overrides,
  })

async function connect(ctx: ReturnType<typeof setup>, sessionKey = 'session-a') {
  ctx.fake.on('POST', TOKEN_URL, () => tokenResponse())
  const { state } = await ctx.auth.startAuthorization(sessionKey)
  await ctx.auth.completeAuthorization({ state, code: 'auth-code' })
}

describe('PKCE helpers', () => {
  it('generates 64-character verifiers from the unreserved alphabet', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 50; i++) {
      const v = generateCodeVerifier()
      expect(v).toMatch(/^[A-Za-z0-9\-._~]{64}$/)
      seen.add(v)
    }
    expect(seen.size).toBe(50)
    expect(() => generateCodeVerifier(42)).toThrow(RangeError)
    expect(() => generateCodeVerifier(129)).toThrow(RangeError)
  })

  it('computes the S256 challenge (RFC 7636 appendix B vector)', () => {
    expect(codeChallengeS256('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    )
  })

  it('generates 256-bit base64url states', () => {
    expect(generateState()).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(generateState()).not.toBe(generateState())
  })
})

describe('createSpotifyAuthProvider — authorization', () => {
  it('builds an Authorization Code + PKCE (S256) authorize URL without leaking the verifier', async () => {
    const { auth } = setup()
    const { authorizeUrl, state } = await auth.startAuthorization('session-a')
    const url = new URL(authorizeUrl)
    expect(`${url.origin}${url.pathname}`).toBe('https://accounts.spotify.com/authorize')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: CLIENT_ID,
      response_type: 'code',
      redirect_uri: REDIRECT_URI,
      state,
      scope: 'user-read-playback-state user-modify-playback-state playlist-read-private playlist-read-collaborative playlist-modify-private',
      code_challenge_method: 'S256',
      code_challenge: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
    })
    expect(auth.isConfigured()).toBe(true)
  })

  it('exchanges the code with the matching verifier and no client secret', async () => {
    const ctx = setup()
    ctx.fake.on('POST', TOKEN_URL, () => tokenResponse())
    const { authorizeUrl, state } = await ctx.auth.startAuthorization('session-a')
    const challenge = new URL(authorizeUrl).searchParams.get('code_challenge')
    expect(await ctx.auth.completeAuthorization({ state, code: 'auth-code' })).toEqual({
      sessionKey: 'session-a',
    })

    const [call] = ctx.fake.calledWith('POST', TOKEN_URL)
    expect(call!.headers.get('content-type')).toBe('application/x-www-form-urlencoded')
    expect(call!.headers.get('authorization')).toBeNull()
    const form = new URLSearchParams(call!.body ?? '')
    expect(form.get('grant_type')).toBe('authorization_code')
    expect(form.get('code')).toBe('auth-code')
    expect(form.get('redirect_uri')).toBe(REDIRECT_URI)
    expect(form.get('client_id')).toBe(CLIENT_ID)
    expect(form.has('client_secret')).toBe(false)
    expect(codeChallengeS256(form.get('code_verifier')!)).toBe(challenge)
    expect(form.get('code_verifier')).toHaveLength(64)

    expect(await ctx.auth.isConnected('session-a')).toBe(true)
    expect(await ctx.auth.isConnected('session-b')).toBe(false)
    expect(await ctx.store.get('session-a')).toEqual({
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      expiresAt: ctx.clock.time + 3_600_000,
      scope: 'user-read-playback-state user-modify-playback-state',
      authorizedAt: ctx.clock.time,
    })
  })

  it('binds the state to the session and allows it only once', async () => {
    const ctx = setup()
    await connect(ctx, 'session-a')
    const { state } = await ctx.auth.startAuthorization('session-b')
    await ctx.auth.completeAuthorization({ state, code: 'c1' })
    await expect(ctx.auth.completeAuthorization({ state, code: 'c2' })).rejects.toMatchObject({
      code: 'invalid_state',
    })
    expect(ctx.fake.calledWith('POST', TOKEN_URL)).toHaveLength(2)
  })

  it('rejects unknown and expired states (10 minutes)', async () => {
    const ctx = setup()
    ctx.fake.on('POST', TOKEN_URL, () => tokenResponse())
    await expect(
      ctx.auth.completeAuthorization({ state: 'forged', code: 'x' }),
    ).rejects.toBeInstanceOf(SpotifyAuthError)
    const { state } = await ctx.auth.startAuthorization('session-a')
    ctx.clock.time += AUTH_STATE_TTL_MS
    await expect(ctx.auth.completeAuthorization({ state, code: 'x' })).rejects.toMatchObject({
      code: 'state_expired',
    })
    expect(ctx.fake.calls).toHaveLength(0)
  })

  it('invalidates an older pending state when the same session starts again', async () => {
    const ctx = setup()
    ctx.fake.on('POST', TOKEN_URL, () => tokenResponse())
    const first = await ctx.auth.startAuthorization('session-a')
    const second = await ctx.auth.startAuthorization('session-a')
    await expect(
      ctx.auth.completeAuthorization({ state: first.state, code: 'x' }),
    ).rejects.toMatchObject({
      code: 'invalid_state',
    })
    await expect(
      ctx.auth.completeAuthorization({ state: second.state, code: 'x' }),
    ).resolves.toEqual({
      sessionKey: 'session-a',
    })
  })

  it('reports a failed token exchange without echoing secrets', async () => {
    const ctx = setup()
    ctx.fake.on('POST', TOKEN_URL, () =>
      json(400, { error: 'invalid_grant', error_description: 'Invalid authorization code' }),
    )
    const { state } = await ctx.auth.startAuthorization('session-a')
    const err = await ctx.auth
      .completeAuthorization({ state, code: 'secret-code' })
      .catch((e: unknown) => e)
    expect(err).toMatchObject({ code: 'token_exchange_failed' })
    expect(String((err as Error).message)).not.toContain('secret-code')
    expect(await ctx.auth.isConnected('session-a')).toBe(false)
  })

  it('rejects an empty session key', async () => {
    const { auth } = setup()
    await expect(auth.startAuthorization('')).rejects.toMatchObject({ code: 'invalid_session' })
  })
})

describe('createSpotifyAuthProvider — tokens and refresh', () => {
  it('returns the cached access token while it is valid', async () => {
    const ctx = setup()
    await connect(ctx)
    expect(await ctx.auth.getAccessToken('session-a')).toBe('access-1')
    expect(ctx.fake.calledWith('POST', TOKEN_URL)).toHaveLength(1)
  })

  it('refreshes shortly before expiry and stores a rotated refresh token', async () => {
    const ctx = setup()
    await connect(ctx)
    const authorizedAt = ctx.clock.time
    ctx.clock.time += 3_600_000 - 30_000
    ctx.fake.on('POST', TOKEN_URL, () =>
      tokenResponse({ access_token: 'access-2', refresh_token: 'refresh-2' }),
    )
    expect(await ctx.auth.getAccessToken('session-a')).toBe('access-2')
    const form = new URLSearchParams(ctx.fake.calledWith('POST', TOKEN_URL)[1]!.body ?? '')
    expect(Object.fromEntries(form)).toEqual({
      grant_type: 'refresh_token',
      refresh_token: 'refresh-1',
      client_id: CLIENT_ID,
    })
    expect(await ctx.store.get('session-a')).toMatchObject({
      refreshToken: 'refresh-2',
      authorizedAt,
    })
  })

  it('keeps the old refresh token when none is returned', async () => {
    const ctx = setup()
    await connect(ctx)
    ctx.clock.time += 3_600_000
    ctx.fake.on('POST', TOKEN_URL, () =>
      json(200, { access_token: 'access-2', token_type: 'Bearer', expires_in: 3600, scope: 'x' }),
    )
    expect(await ctx.auth.getAccessToken('session-a')).toBe('access-2')
    expect((await ctx.store.get('session-a'))!.refreshToken).toBe('refresh-1')
  })

  it('drops the tokens on invalid_grant (expired or revoked)', async () => {
    const ctx = setup()
    await connect(ctx)
    ctx.clock.time += 3_600_000
    ctx.fake.on('POST', TOKEN_URL, () =>
      json(400, { error: 'invalid_grant', error_description: 'Refresh token revoked' }),
    )
    expect(await ctx.auth.getAccessToken('session-a')).toBeNull()
    expect(await ctx.auth.isConnected('session-a')).toBe(false)
    expect(await ctx.store.get('session-a')).toBeNull()
  })

  it('keeps the tokens on 429 and 5xx', async () => {
    const ctx = setup()
    await connect(ctx)
    ctx.clock.time += 3_600_000
    ctx.fake.on(
      'POST',
      TOKEN_URL,
      () => json(429, {}, { 'Retry-After': '7' }),
      () => json(503, {}),
    )
    await expect(ctx.auth.getAccessToken('session-a')).rejects.toMatchObject({
      code: 'rate_limited',
      retryAfterMs: 7_000,
    })
    await expect(ctx.auth.getAccessToken('session-a')).rejects.toMatchObject({
      code: 'refresh_failed',
    })
    expect((await ctx.store.get('session-a'))!.refreshToken).toBe('refresh-1')
    expect(await ctx.auth.isConnected('session-a')).toBe(true)
  })

  it('performs a single refresh for concurrent callers', async () => {
    const ctx = setup()
    await connect(ctx)
    ctx.clock.time += 3_600_000
    ctx.fake.on('POST', TOKEN_URL, () =>
      tokenResponse({ access_token: 'access-2', refresh_token: 'refresh-2' }),
    )
    const results = await Promise.all([1, 2, 3].map(() => ctx.auth.getAccessToken('session-a')))
    expect(results).toEqual(['access-2', 'access-2', 'access-2'])
    expect(ctx.fake.calledWith('POST', TOKEN_URL)).toHaveLength(2) // exchange + one refresh
  })

  it('treats a refresh token older than 180 days as expired without calling Spotify', async () => {
    const ctx = setup()
    await connect(ctx)
    ctx.clock.time += REFRESH_TOKEN_MAX_AGE_MS
    expect(await ctx.auth.isConnected('session-a')).toBe(false)
    expect(await ctx.auth.getAccessToken('session-a')).toBeNull()
    expect(ctx.fake.calledWith('POST', TOKEN_URL)).toHaveLength(1)
  })

  it('forces a refresh after invalidation (e.g. a 401 from the Web API)', async () => {
    const ctx = setup()
    await connect(ctx)
    ctx.fake.on('POST', TOKEN_URL, () => tokenResponse({ access_token: 'access-2' }))
    const source = ctx.auth.tokenSource('session-a')
    await source.invalidate()
    expect(await source.getAccessToken()).toBe('access-2')
  })

  it('disconnect forgets the tokens', async () => {
    const ctx = setup()
    await connect(ctx)
    await ctx.auth.disconnect('session-a')
    expect(await ctx.auth.isConnected('session-a')).toBe(false)
    expect(await ctx.auth.getAccessToken('session-a')).toBeNull()
  })
})

describe('InMemorySpotifyTokenStore', () => {
  it('never prints tokens when serialized or inspected', async () => {
    const store = new InMemorySpotifyTokenStore()
    const tokens: SpotifyTokenSet = {
      accessToken: 'very-secret-access',
      refreshToken: 'very-secret-refresh',
      expiresAt: 1,
      scope: '',
      authorizedAt: 0,
    }
    await store.set('s', tokens)
    for (const text of [JSON.stringify(store), String(store), inspect(store, { depth: 5 })]) {
      expect(text).not.toContain('very-secret')
    }
    expect(store.size).toBe(1)
  })

  it('returns copies', async () => {
    const store = new InMemorySpotifyTokenStore()
    await store.set('s', {
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: 1,
      scope: '',
      authorizedAt: 0,
    })
    const copy = await store.get('s')
    copy!.accessToken = 'mutated'
    expect((await store.get('s'))!.accessToken).toBe('a')
  })
})
