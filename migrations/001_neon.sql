CREATE TABLE IF NOT EXISTS stats_cache (
  uuid TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  payload TEXT NOT NULL,
  expires_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS skyblock_cache (
  uuid TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  expires_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS command_usage (
  id BIGSERIAL PRIMARY KEY,
  player TEXT NOT NULL,
  command TEXT NOT NULL,
  used_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS guild_members (
  uuid TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  joined_at BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS online_state (
  username TEXT PRIMARY KEY,
  online INTEGER NOT NULL,
  changed_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS verified_accounts (
  discord_user_id TEXT PRIMARY KEY,
  minecraft_uuid TEXT NOT NULL UNIQUE,
  minecraft_username TEXT NOT NULL,
  verified_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_cache (
  username TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  updated_at BIGINT NOT NULL
);
