const fs = require('node:fs')
const path = require('node:path')
const Database = require('better-sqlite3')
const { neon } = require('@neondatabase/serverless')

const SQLITE_SCHEMA = `
    CREATE TABLE IF NOT EXISTS stats_cache (uuid TEXT PRIMARY KEY, username TEXT NOT NULL, payload TEXT NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS skyblock_cache (uuid TEXT PRIMARY KEY, payload TEXT NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS command_usage (id INTEGER PRIMARY KEY, player TEXT NOT NULL, command TEXT NOT NULL, used_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS guild_members (uuid TEXT PRIMARY KEY, username TEXT NOT NULL, joined_at INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS online_state (username TEXT PRIMARY KEY, online INTEGER NOT NULL, changed_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS verified_accounts (discord_user_id TEXT PRIMARY KEY, minecraft_uuid TEXT NOT NULL UNIQUE, minecraft_username TEXT NOT NULL, verified_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS auth_cache (username TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at INTEGER NOT NULL);
`

class SqliteDatabase {
  constructor(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    this.db = new Database(file)
    this.db.pragma('journal_mode = WAL')
    this.db.exec(SQLITE_SCHEMA)
  }
  async initialize() {}
  async get(query, params = []) {
    return this.db.prepare(toSqliteQuery(query)).get(...params)
  }
  async all(query, params = []) {
    return this.db.prepare(toSqliteQuery(query)).all(...params)
  }
  async run(query, params = []) {
    return this.db.prepare(toSqliteQuery(query)).run(...params)
  }
  close() { this.db.close() }
}

class NeonDatabase {
  constructor(databaseUrl) {
    this.sql = neon(databaseUrl)
  }
  async initialize() {
    const migration = fs.readFileSync(path.join(__dirname, '..', 'migrations', '001_neon.sql'), 'utf8')
    for (const statement of migration.split(';').map(value => value.trim()).filter(Boolean)) {
      await this.sql.query(statement)
    }
  }
  async get(query, params = []) {
    const rows = await this.sql.query(query, params)
    return rows[0]
  }
  async all(query, params = []) {
    return this.sql.query(query, params)
  }
  async run(query, params = []) {
    await this.sql.query(query, params)
    return { changes: 1 }
  }
  close() {}
}

function toSqliteQuery(query) {
  return query.replace(/\$(\d+)/g, '?')
}

function openDatabase(input) {
  if (typeof input === 'object') {
    if (input.databaseUrl) return new NeonDatabase(input.databaseUrl)
    return new SqliteDatabase(input.sqlitePath)
  }
  if (typeof input === 'string' && /^postgres(?:ql)?:\/\//i.test(input)) return new NeonDatabase(input)
  return new SqliteDatabase(String(input))
}

module.exports = { openDatabase }
