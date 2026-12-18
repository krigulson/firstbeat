# FIRSTBEAT — Spotify Feasibility

_Last updated: 2026-12-14. Based on the official Spotify developer pages the Lead reviewed on 2026-12-13,
recorded in `docs/research/spotify-research-notes.md`. Spotify changes its platform often; re-check before
relying on any detail below._

## Conclusion

**Spotify-backed gameplay is blocked.** Spotify's Developer Policy explicitly prohibits games and
trivia quizzes, and separately requires showing cover art and metadata during playback, which would
reveal the answer in a guessing game. FIRSTBEAT therefore:

- ships **demo** playback (synthesized placeholder audio, never the real recording) and **manual**
  playback (the DJ plays the real song from their own source on the shared speaker), with song facts from
  a built-in curated catalog — no Spotify involvement;
- keeps a complete, tested Spotify adapter in `packages/provider-spotify` that **refuses to operate**
  unless `SPOTIFY_GAMEPLAY_ENABLED=true`. That flag must stay unset unless Spotify grants **written
  approval** for this use (decision D-005).

## Sources

| Source                                                                     | URL                                                          | Version seen                                                                                                                                                     |
| -------------------------------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Spotify Developer Policy                                                   | https://developer.spotify.com/policy                         | Page shows "Effective as of 7 January, 2027" (upcoming revision). The previous public version was "Effective as of 15 May, 2025". Both contain the games clause. |
| Spotify Developer Terms                                                    | https://developer.spotify.com/terms                          | "Last Updated: December 8, 2026"                                                                                                                                 |
| Web API docs (reference, authorization tutorials, rate limits, changelog)  | https://developer.spotify.com/documentation/web-api          | as of 2026-12-13                                                                                                                                                 |
| Web Playback SDK docs                                                      | https://developer.spotify.com/documentation/web-playback-sdk | as of 2026-12-13                                                                                                                                                 |
| Spotify for Developers blog (posts of 6 Feb 2026, 23 Jul 2026, 8 Dec 2026) | https://developer.spotify.com/blog                           | —                                                                                                                                                                |

Quotes below are verbatim where shown in quotation marks; everything else is a summary.

## 1. Developer Policy findings

| Section                | Text                                                                                                                                                                                                                            | Impact on FIRSTBEAT                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| §III.2                 | "Do not create a game, including trivia quizzes."                                                                                                                                                                               | Direct prohibition. FIRSTBEAT is a music guessing game. **Blocking.**                                    |
| §II.5 (streaming SDAs) | "there shall be no playback of Spotify Content without showing relevant cover art and metadata, and relevant Spotify attributions, in your SDA."                                                                                | Showing title/artist/cover while the clip plays gives away the answer. **Blocking** for the game design. |
| §III.4                 | "Do not create any product or service which includes any non-interactive internet webcasting service. For example, you can't create an application which plays content from a single source to several simultaneous listeners." | Arguably relevant: one shared speaker for a group of players.                                            |
| §III.7                 | "Do not permit any device or system to segue, mix, re-mix, or overlap any Spotify Content with any other audio content (including other Spotify Content)."                                                                      | FIRSTBEAT's buzzer/countdown sound effects must never overlap Spotify audio.                             |
| §II.4.1 / §II.4.2      | Attribution with Spotify Marks; Spotify metadata and cover art must link back to Spotify.                                                                                                                                       | The adapter maps every track with an `open.spotify.com` attribution link.                                |
| §IV.1                  | Streaming only for Premium subscribers.                                                                                                                                                                                         | Playback needs Premium accounts.                                                                         |
| §III.10                | Personal, non-commercial use; not for businesses or public places.                                                                                                                                                              | Rules out bars, events and other public venues.                                                          |
| §V.2                   | Audio Preview Clips "may only be used to promote the underlying content".                                                                                                                                                       | 30-second previews cannot be used as quiz clips.                                                         |

Community and staff forum threads treat games and quizzes as prohibited; Spotify declines to comment on
individual approvals. We found **no published process for obtaining an exception** to §III.2.

## 2. Developer Terms findings

- §IV.2: no modifying or altering Spotify Content (except resizing metadata/cover art); no stream ripping.
  FIRSTBEAT never downloads, records or alters audio. Spotify mode would only tell a Spotify player where
  to start.
- §IV.3.1: no persistent copies, databases or compilations of Spotify Content. The adapter persists no
  Spotify metadata, and Spotify tracks are never added to the built-in catalog. The server must not
  persist Spotify search results either: keep them only for the current DJ turn.

## 3. Access tiers and the 5-user limit

- **6 Feb 2026 (blog):** new Development Mode Client IDs (from 11 Feb 2026; existing ones from 9 Mar 2026)
  require the app owner to have Premium. "Each Client ID will be limited to up to five authorized users."
  A reduced endpoint set applies.
- **23 Jul 2026:** Client IDs per developer went from 1 to 25, with the quota counted per developer
  account.
- **8 Dec 2026 (blog + December 2026 changelog):** "Development Mode" became the **Personal tier** ("Your
  apps can serve up to 5 users.") and "Extended Quota Access" became the **Business tier**. The Business
  tier requires "a registered business, Know Your Business (KYB) verification, and approval for their
  integration". There is no longer a 250K MAU requirement.

For FIRSTBEAT, a Personal-tier app could serve at most 5 Spotify-authorized users, and the app owner must
have Premium. Only the account that controls the speaker needs to authorize (normally the host), but that
person must be one of the 5. Anything beyond friends-and-family testing would need the Business tier.

## 4. Premium requirements

- `PUT /me/player/play` and the other playback-control endpoints work only for Premium users.
- Web Playback SDK: Premium required ("mobile only types of premium subscriptions are excluded").
- Policy §IV.1: streaming only for Premium subscribers.

## 5. Endpoints and scopes

What the gated adapter uses:

| Purpose                             | Endpoint                                                         | Scope                        | Notes                                                                                                                      |
| ----------------------------------- | ---------------------------------------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Search tracks                       | `GET /v1/search?type=track`                                      | — (user token)               | `limit` max reduced from 50 to 10 (default 5) in Feb 2026; adapter caps at 10. `best_match` param added Dec 2026 (unused). |
| Track by id                         | `GET /v1/tracks/{id}`                                            | —                            | Restored for the Personal tier in Dec 2026.                                                                                |
| List devices                        | `GET /v1/me/player/devices`                                      | `user-read-playback-state`   |                                                                                                                            |
| Player state (confirmation polling) | `GET /v1/me/player`                                              | `user-read-playback-state`   | 204 when nothing is playing.                                                                                               |
| Start at position                   | `PUT /v1/me/player/play?device_id=` body `{ uris, position_ms }` | `user-modify-playback-state` | Premium only.                                                                                                              |
| Pause                               | `PUT /v1/me/player/pause?device_id=`                             | `user-modify-playback-state` |                                                                                                                            |
| (not used) Transfer playback        | `PUT /v1/me/player`                                              | `user-modify-playback-state` |                                                                                                                            |

Requested scopes: **`user-read-playback-state user-modify-playback-state`** only. `streaming` would be
needed only for the Web Playback SDK, which is not implemented. No profile, library or playlist scopes.

Spotify warns that for the Player API "The order of execution is not guaranteed when you use this API with
other Player API endpoints." The adapter therefore serializes commands per room and confirms the outcome
by reading the player state.

## 6. Removed and changed endpoints (Personal tier)

- **Removed (Feb 2026):** `GET /artists/{id}/top-tracks`, `GET /browse/new-releases`, `GET /markets`,
  browse categories, `GET /users/{id}`, `GET /users/{id}/playlists`, `/playlists/{id}/tracks` (replaced
  by `/items`), and the per-type library endpoints.
- **Restored (Dec 2026):** `GET /tracks` (several), `/albums`, `/artists` and others.
- **Not on the supported list:** recommendations, audio-features, audio-analysis. The status of
  `preview_url` is unclear (and §V.2 forbids quiz use of previews anyway).
- **Track object fields removed:** `popularity`, `linked_from`, `external_ids`. `available_markets` was
  removed and later restored.
- **Still available:** `GET /tracks/{id}`, `GET /me/playlists`, `GET /playlists/{id}`,
  `GET /playlists/{id}/items` (items only for user-owned accessible playlists; metadata only for others),
  `GET /me`, Search and the Player endpoints.

Consequence: there is no Spotify data for genre, region or theme categories, and no reliable original
release year. The album `release_date` may belong to a remaster or compilation, so the adapter marks
years `provider_release_date` / `approximate`, supports only decade filters (as `approximate`, via
`year:`), and reports genre/region/theme as `unsupported`.

## 7. Web Playback SDK constraints (not implemented)

- Premium required (see §4); scope `streaming`.
- Supported in Chrome, Firefox, Safari and Edge on desktop and mobile. On iOS, playback does not start
  automatically after a transfer and needs user interaction: call `player.activateElement()` from a user
  gesture.
- "This SDK must not be used in commercial projects without Spotify's prior written approval."
- The token is provided through `getOAuthToken`; access tokens expire after 1 hour.

FIRSTBEAT uses Spotify Connect remote control instead, so audio stays on the user's own Spotify device.
The browser never receives a Spotify token.

## 8. OAuth (Authorization Code with PKCE) and token lifetimes

- Authorize: `GET https://accounts.spotify.com/authorize` with `client_id`, `response_type=code`,
  `redirect_uri`, `state`, `scope`, `code_challenge_method=S256`, `code_challenge`.
- Token: `POST https://accounts.spotify.com/api/token` — no client secret with PKCE.
- Access tokens last **1 hour**.
- Refresh tokens last **6 months (180 days) from authorization and are not extended by refreshing**
  (new apps from 18 Jun 2026, existing apps from 20 Jul 2026). An expired refresh token returns
  `400 invalid_grant`, and the user must authorize again.
- A refresh response may include a new `refresh_token`. Store it, because the old one stops working.

The adapter's implementation:

- 64-character verifier from `node:crypto` (unbiased sampling), S256 challenge, and a 256-bit `state`
  bound to the requesting FIRSTBEAT session. The state expires after 10 minutes and works only once.
- The state is also bound to the **browser** that started the flow (login-CSRF protection): the server's
  `POST /api/spotify/authorize` sets an `HttpOnly`, `SameSite=Lax` cookie (`Secure` over HTTPS, path
  `/api/spotify/callback`, 10 minutes) holding the state, and the callback only completes when that
  cookie matches the `state` parameter (constant-time compare); it is cleared afterwards. A victim who
  opens someone else's authorize link therefore cannot attach their Spotify account to that room.
  `SPOTIFY_REDIRECT_URI` must use the same host name as the web app (cookies are per host).
- Pending states are capped at 1,000.
- The verifier never leaves the server.
- Access tokens are refreshed 60 s before expiry, with one in-flight refresh per session.
- Rotated refresh tokens are stored.
- `invalid_grant` drops the tokens, so the session counts as not connected. 429 and 5xx keep the tokens.
- Refresh tokens older than 180 days are treated as expired locally.
- No client secret is used. A configured `SPOTIFY_CLIENT_SECRET` is ignored and flagged.
- Redirect URIs must be `https` (or `http` on a loopback address for local development).
- Tokens are never logged, and the in-memory store never prints them.
- Disconnect forgets the tokens. Spotify offers no revocation endpoint, so users remove access in their
  Spotify account settings. Closing a room also forgets that room's tokens.

## 9. Rate limits

Bucket limits are not published. Spotify answers `429` with a `Retry-After` header, and quota problems
carry the reason `QUOTA_EXCEEDED`. The adapter waits for a short `Retry-After` (≤ 2 s) at most twice.
Otherwise it fails fast with the retry delay attached: catalog calls throw, and playback reports
`rate_limited`. It only retries idempotent GETs on 5xx, once.

## 10. What would require Spotify approval

| Need                                     | Requirement                                                                                                          |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Any Spotify-backed game or quiz          | Contradicts §III.2. Would need explicit written permission from Spotify. There is no published exception process.    |
| Hiding metadata during playback          | Contradicts §II.5. Would need to be covered by the same written permission, or the game design would have to change. |
| More than 5 users                        | Business tier: registered business, KYB verification and approval of the integration.                                |
| Web Playback SDK in a commercial project | "prior written approval" (SDK terms). Not used by FIRSTBEAT.                                                         |
| Public or commercial venues              | §III.10 limits use to personal, non-commercial settings.                                                             |

## 11. What the adapter implements and how it is gated

`packages/provider-spotify`:

| Export                                                                           | What it does                                                                                                                                                                                                                               |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `loadSpotifyConfig(env)`                                                         | Reads `SPOTIFY_CLIENT_ID` and `SPOTIFY_REDIRECT_URI`. `gameplayEnabled` is true only for `SPOTIFY_GAMEPLAY_ENABLED === 'true'`. `configured` requires a valid client id and redirect URI. `problems` lists developer-facing config issues. |
| `spotifyAvailability(config)`                                                    | `policy_restricted` unless gameplay is enabled (checked first), then `not_configured`, else available. Safe to call while disabled; used for `ProviderInfo`.                                                                               |
| `SPOTIFY_POLICY_NOTE`                                                            | Developer-facing summary of why gameplay is disabled.                                                                                                                                                                                      |
| `createSpotifyAuthProvider(config, { tokenStore, fetch?, now? })`                | `AuthProvider` with Authorization Code + PKCE, refresh and disconnect (§8). Also offers `getAccessToken` and `tokenSource(sessionKey)`.                                                                                                    |
| `SpotifyTokenStore`, `InMemorySpotifyTokenStore`                                 | Token persistence interface and the default in-memory store.                                                                                                                                                                               |
| `createSpotifyCatalog({ config, tokens, fetch?, market? })`                      | `CatalogProvider` over Search (limit ≤ 10) and `GET /tracks/{id}`, with honest year mapping, artwork and link-back attribution.                                                                                                            |
| `createSpotifyPlaybackProvider({ config, tokensForRoom, fetch?, now?, sleep? })` | Spotify Connect `ServerPlaybackProvider` with confirmed playback (§3.3 of `MUSIC_PROVIDER_ARCHITECTURE.md`).                                                                                                                               |

The gate:

- `createSpotifyAuthProvider`, `createSpotifyCatalog` and `createSpotifyPlaybackProvider` call
  `assertSpotifyEnabled(config)`. They throw `SpotifyGameplayDisabledError` unless the flag is exactly
  `true`, and `SpotifyNotConfiguredError` without a valid client id and redirect URI. Tests check that
  this happens without any HTTP call.
- All HTTP goes through an injectable `fetch`. The test suite uses a fake fetch and never touches the
  network.
- The adapter does not bypass policy, authentication, rate limits or DRM. Audio is played only by
  Spotify's own clients through Spotify Connect.

Also: `createSpotifyDeviceLookup` (which Connect device playback would use, for the host's setup card),
`resolveSpotifyTrack` (finds the Spotify recording of a built-in or custom song by title + artist, strict
match) and the optional `SPOTIFY_DEVICE_NAME` preferred device.

The server wires OAuth routes behind the same gate: `/api/spotify/authorize`, `/link` + `/start/:code`
(one-time link to finish the sign-in on the server computer, D-014), `/callback`, `/status` and
`/disconnect`. The web app has a host-only Spotify card in the lobby.

Not implemented:

- the Web Playback SDK;
- playlist import (the `custom` category);
- persistent encrypted token storage (a server restart forgets the connection).

**Local experiments (D-014).** On 2026-12-14 the owner switched Spotify on in a local `.env` to try it
out, aware that the Developer Policy prohibits games. This is a private, owner-made choice for testing,
not an approval: nothing in this document changed, and the default stays off.

## 12. If Spotify grants written approval

1. Obtain **written** approval from Spotify that explicitly covers a music guessing game. It must also
   address §II.5 (metadata during playback) and §III.4 (one speaker for a group). Keep it on file, and
   record the reference in `docs/DECISIONS.md`.
2. If more than 5 users are needed, apply for the Business tier (registered business, KYB, integration
   approval).
3. Register the app, add the exact redirect URI, and set `SPOTIFY_CLIENT_ID`, `SPOTIFY_REDIRECT_URI` and
   `SPOTIFY_GAMEPLAY_ENABLED=true` on the server. Never add a client secret.
4. Wire the server's OAuth routes (start → redirect to `authorizeUrl`; callback → verify that the
   returned `sessionKey` matches the caller's session). Replace `InMemorySpotifyTokenStore` with an
   encrypted persistent store if reconnecting after restarts matters.
5. Make sure the UI meets the attribution rules: Spotify Marks, a link back on every Spotify track and
   cover art. Also make sure no FIRSTBEAT sound effect overlaps Spotify audio (§III.7).
6. Re-verify the endpoints, scopes and limits in this document against the current Spotify docs, then run
   an end-to-end test with a Premium account and a real Connect device.
7. Keep `demo` and `manual` as the defaults. Spotify stays an opt-in mode that reports its availability
   honestly.

## Scopes in use (D-024)
`user-read-playback-state`, `user-modify-playback-state` (Connect playback), `playlist-read-private`,
`playlist-read-collaborative` (own playlists as a song source) and `playlist-modify-private` (saving a
finished game's songs as a new private playlist on the owner's account).
