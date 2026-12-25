require('dotenv').config()
const fs = require('node:fs')
const path = require('node:path')
const config = require('./config')
const { openDatabase } = require('./db')

async function main() {
  const db = openDatabase({ databaseUrl: config.databaseUrl, sqlitePath: config.databasePath })
  await db.initialize()
  await db.run('DELETE FROM auth_cache WHERE username = $1', [config.minecraftAuthUsername || config.minecraftUsername])
  db.close()
  if (fs.existsSync(config.authCacheDir)) fs.rmSync(config.authCacheDir, { recursive: true, force: true })
  fs.mkdirSync(config.authCacheDir, { recursive: true })
  console.log(`Minecraft authentication cache cleared at ${path.resolve(config.authCacheDir)}. The next start will request device-code authentication.`)
}

main().catch(error => { console.error(error.message); process.exitCode = 1 })
