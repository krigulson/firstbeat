-- FIRSTBEAT initial schema.
-- Rooms hold the opaque engine snapshot (JSONB); sessions hold only SHA-256 token hashes.

CREATE TABLE IF NOT EXISTS rooms (
  id          uuid PRIMARY KEY,
  code        text NOT NULL UNIQUE,
  snapshot    jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash      text PRIMARY KEY,
  room_id         uuid NOT NULL,
  participant_id  text NOT NULL,
  role            text NOT NULL CHECK (role IN ('player', 'spectator')),
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sessions_room_id_idx ON sessions (room_id);

CREATE TABLE IF NOT EXISTS game_results (
  id           bigserial PRIMARY KEY,
  room_id      uuid NOT NULL,
  game_number  integer NOT NULL,
  results      jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS game_results_room_id_idx ON game_results (room_id);
