# Spotify research notes (gathered 2026-12-13)

Raw notes gathered by the Lead from official developer.spotify.com pages. Source material for
`docs/SPOTIFY_FEASIBILITY.md`. Quotes are verbatim where marked.

## Developer Policy (https://developer.spotify.com/policy)
- Page shows "Effective as of 7 January, 2027" (an upcoming revision; the Dec 8 2026 blog says the
  updated Terms/Policy are "effective for existing developers as of January 7, 2027"). A previous
  public version was "Effective as of 15 May, 2025". Both contain the games clause.
- §III.2: "Do not create a game, including trivia quizzes."
- §III.4: "Do not create any product or service which includes any non-interactive internet webcasting
  service. For example, you can't create an application which plays content from a single source to
  several simultaneous listeners." (arguably relevant to one shared speaker for a group)
- §III.7: "Do not permit any device or system to segue, mix, re-mix, or overlap any Spotify Content with
  any other audio content (including other Spotify Content)." (sound effects over a clip)
- §II.5 (streaming SDAs): "there shall be no playback of Spotify Content without showing relevant cover
  art and metadata, and relevant Spotify attributions, in your SDA." → conflicts with hiding the track.
- §II.4.1/§II.4.2: attribution with Spotify Marks; metadata/cover art must link back to Spotify.
- §IV.1: streaming only for Premium subscribers.
- §III.10: personal, non-commercial use; not for businesses/public places.
- §V.2: Audio Preview Clips "may only be used to promote the underlying content".
- Community/staff threads confirm games & quizzes are treated as prohibited; Spotify declines to comment
  on individual approvals.

## Developer Terms (https://developer.spotify.com/terms) — "Last Updated: December 8, 2026"
- §IV.2: no modifying/altering Spotify Content (except resizing metadata/cover art); no stream ripping.
- §IV.3.1: no persistent copies, databases or compilations of Spotify Content.

## Access tiers / Development Mode
- Feb 6 2026 blog: new Dev Mode Client IDs (from Feb 11 2026; existing from Mar 9 2026) require the app
  owner to have Premium, "Each Client ID will be limited to up to five authorized users", reduced endpoint set.
- Jul 23 2026: Client IDs per developer increased from 1 to 25; quota counted per developer account.
- Dec 8 2026 + December 2026 changelog: "Development Mode → Personal tier"; "Extended Quota Access →
  Business tier". Personal tier: "Your apps can serve up to 5 users." Business tier: "a registered business,
  Know Your Business (KYB) verification, and approval for their integration" (no 250K MAU requirement now).
- Rate limits: bucket limits not published; 429 with Retry-After; QUOTA_EXCEEDED reason for quota.

## Endpoints (Personal tier, after Feb 2026 removals and Dec 2026 partial reverts)
- Removed: GET /artists/{id}/top-tracks, GET /browse/new-releases, GET /markets, browse categories,
  GET /users/{id}, GET /users/{id}/playlists, /playlists/{id}/tracks (→ /items), per-type library endpoints.
- Restored in Dec 2026: GET /tracks (several), /albums, /artists, etc.
- Search: limit max reduced 50 → 10 (default 5) in Feb 2026; `best_match` param added Dec 2026.
- Not on supported list: recommendations, audio-features, audio-analysis. preview_url status unclear.
- Track fields removed: popularity, linked_from, external_ids, available_markets (later restored).
- Still available: GET /tracks/{id}, GET /me/playlists, GET /playlists/{id}, GET /playlists/{id}/items
  (user-owned accessible playlists' items; others metadata only), GET /me, Search, Player endpoints.

## Player endpoints (scopes)
- PUT /me/player/play (body: uris, position_ms; query: device_id) — user-modify-playback-state; Premium only.
- PUT /me/player/pause — user-modify-playback-state.
- GET /me/player — user-read-playback-state. GET /me/player/devices — user-read-playback-state.
- PUT /me/player (transfer) — user-modify-playback-state.
- "The order of execution is not guaranteed when you use this API with other Player API endpoints."

## Web Playback SDK
- Requires Premium ("mobile only types of premium subscriptions are excluded"); scope `streaming`.
- Supported in Chrome, Firefox, Safari, Edge on desktop and mobile; iOS: playback doesn't auto-start after
  transfer — needs user interaction; call `player.activateElement()` from a user gesture.
- "This SDK must not be used in commercial projects without Spotify's prior written approval."
- Token via getOAuthToken; access tokens expire after 1 hour.

## OAuth (Authorization Code with PKCE)
- GET https://accounts.spotify.com/authorize (client_id, response_type=code, redirect_uri, state, scope,
  code_challenge_method=S256, code_challenge). POST https://accounts.spotify.com/api/token (no secret).
- Access token: 1 hour. Refresh tokens: 6 months (180 days) from authorization, not extended by refresh
  (new apps from Jun 18 2026, existing from Jul 20 2026). Expired → 400 invalid_grant → re-authorize.
  Refresh response may include a new refresh_token (store it; old one stops working).
