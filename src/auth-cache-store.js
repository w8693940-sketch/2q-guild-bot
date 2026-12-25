const fs = require('node:fs')
const path = require('node:path')
const { accountHash, writePrivateJson } = require('./minecraft-auth-cache')

function cacheFiles(cacheDir, username) {
  const prefix = `${accountHash(username)}_`
  return fs.readdirSync(cacheDir).filter(name => name.startsWith(prefix)).map(name => ({
    name,
    value: JSON.parse(fs.readFileSync(path.join(cacheDir, name), 'utf8'))
  }))
}

async function hydrateAuthCache(db, cacheDir, username) {
  if (!db) return false
  const row = await db.get('SELECT payload FROM auth_cache WHERE username = $1', [username])
  if (!row) return false
  const payload = JSON.parse(row.payload)
  if (!payload?.files || typeof payload.files !== 'object') return false
  fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 })
  for (const [name, value] of Object.entries(payload.files)) {
    if (!name.startsWith(`${accountHash(username)}_`)) continue
    writePrivateJson(path.join(cacheDir, name), value)
  }
  return true
}

async function persistAuthCache(db, cacheDir, username) {
  if (!db || !fs.existsSync(cacheDir)) return false
  const files = Object.fromEntries(cacheFiles(cacheDir, username).map(file => [file.name, file.value]))
  if (!Object.keys(files).length) return false
  await db.run(
    `INSERT INTO auth_cache(username, payload, updated_at) VALUES ($1, $2, $3)
     ON CONFLICT(username) DO UPDATE SET payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at`,
    [username, JSON.stringify({ files }), Date.now()]
  )
  return true
}

module.exports = { hydrateAuthCache, persistAuthCache }
