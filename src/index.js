require('dotenv').config()
const http = require('node:http')
const config = require('./config')
const logger = require('./logger')
const { openDatabase } = require('./db')
const { HypixelApi } = require('./hypixel')
const { UrchinApi } = require('./urchin')
const { MinecraftAdapter } = require('./minecraft')
const { createDiscord } = require('./discord')
const { Cooldowns, executeCommand, isStaffPrefix, promotionPlan, promotionMessage } = require('./commands')
const { syncGuildMembers, updateOnlineState } = require('./notifications')

async function main() {
const db = openDatabase({ databaseUrl: config.databaseUrl, sqlitePath: config.databasePath })
await db.initialize()
config.database = db
const api = new HypixelApi({ apiKey: config.hypixelApiKey, db, cacheTtlMs: config.statsCacheTtlMs })
api.urchin = new UrchinApi({ apiKey: config.urchinApiKey })
api.guildId = config.guildId
const cooldowns = new Cooldowns(config.commandCooldownMs, { compare: config.compareCooldownMs, top: config.topCooldownMs })
let minecraft, discord
const startedAt = Date.now()
const status = () => ({ app: 'running', minecraft: minecraft?.connected ? 'connected' : config.minecraftEnabled ? 'disconnected' : 'disabled', discord: discord?.isReady() ? 'connected' : config.discordToken ? 'disconnected' : 'disabled', hypixelApi: api.lastStatus, uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000), memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024) })

if (config.minecraftEnabled && config.minecraftUsername) {
  minecraft = new MinecraftAdapter(config, {
    onGuildChat: message => discord?.handleGuildChat(message),
    onDirectMessage: message => discord?.handleDirectMessage(message),
    onOnline: async event => {
      if (!await updateOnlineState(db, event.username, event.online)) return
      await new Promise(resolve => setTimeout(resolve, 1000))
      minecraft.sendGuild(config.messages[event.online ? 'onlineJoin' : 'onlineLeave'].replaceAll('{player}', event.username))
    },
    onCommand: async (parsed, sender, reply, prefix) => {
      if (parsed.command === 'gexp') {
        const target = parsed.args[0] || sender
        try {
          const member = await minecraft.requestGuildMember(target)
          return reply(`Weekly GEXP: ${member.weeklyGexp.toLocaleString('en-US')}`)
        } catch (error) {
          logger.warn(`Guild GEXP lookup failed for ${target}`, error)
          return reply(error.message || 'Could not get Weekly GEXP.')
        }
      }
      if (parsed.command === 'promote') {
        const target = sender
        try {
          const member = await minecraft.requestGuildMember(target)
          const ranks = promotionPlan(member.rank, member.weeklyGexp)
          if (!ranks.length) return reply(`Weekly GEXP not enough for promotion, Weekly GEXP: ${member.weeklyGexp.toLocaleString('en-US')}`)
          for (const rank of ranks) {
            if (!minecraft.sendCommand(`/g promote ${target}`)) return reply(`Could not promote ${target}.`)
            await new Promise(resolve => setTimeout(resolve, 1500))
          }
          reply(promotionMessage(ranks, member.weeklyGexp))
        } catch (error) {
          logger.warn(`Guild promotion failed for ${target}`, error)
          reply(error.message || 'Could not promote that guild member.')
        }
        return
      }
      if (parsed.command === 'say') {
        if (!isStaffPrefix(prefix)) return reply('Only guild staff or GM can use !say.')
        const text = parsed.args.join(' ').trim()
        if (!text) return reply('Usage: !say <text or /command>')
        if (text.startsWith('/')) return minecraft.sendCommand(text)
        return reply(text)
      }
      const check = cooldowns.check(sender, parsed.command)
      if (!check.allowed) return reply(`${sender}, please wait ${Math.ceil(check.remainingMs / 1000)}s before using another command.`)
      await db.run('INSERT INTO command_usage(player, command, used_at) VALUES ($1, $2, $3)', [sender, parsed.command, Date.now()])
      try { reply(await executeCommand(parsed, sender, api, api.urchin)) }
      catch (error) { logger.warn(`Command ${parsed.command} failed`, error); reply(error.message || 'Could not fetch stats right now.') }
    }
  })
  minecraft.start()
} else logger.info('Minecraft integration disabled or missing MINECRAFT_USERNAME')

discord = createDiscord(config, { api, minecraft, status, db })
if (discord) discord.login(config.discordToken).catch(error => logger.error('Discord login failed', error))

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' || req.url !== '/health') { res.writeHead(404); return res.end('not found') }
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(status()))
})
server.listen(config.port, () => logger.info(`Health endpoint listening on ${config.port}`))

let guildTimer
async function pollGuild() {
  if (!config.guildId || !config.hypixelApiKey) return
  try {
    const response = await api.getGuild()
    if (!response.guild) return
    const members = (response.guild.members || []).map(m => ({ uuid: m.uuid, username: m.uuid, joinedAt: m.joined }))
    const changes = await syncGuildMembers(db, members)
    const seeded = await db.get("SELECT value FROM settings WHERE key = $1", ['guild_snapshot_seeded'])
    if (!seeded) {
      await db.run(
        `INSERT INTO settings(key, value) VALUES ($1, $2)
         ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value`,
        ['guild_snapshot_seeded', '1']
      )
    } else {
      for (const [membersChanged, key] of [[changes.joined, 'guildJoin'], [changes.left, 'guildLeave']]) {
        for (const m of membersChanged) {
          try {
            const player = await api.getPlayer(m.uuid)
            minecraft?.sendGuild(config.messages[key].replaceAll('{player}', player.username))
          } catch (error) { logger.warn(`Could not resolve guild member ${m.uuid}`, error) }
        }
      }
    }
  } catch (error) { logger.warn('Guild membership poll failed', error) }
  guildTimer = setTimeout(pollGuild, config.guildPollIntervalMs)
  guildTimer.unref?.()
}
if (config.guildId) pollGuild()

let autoPromotionTimer = null
let autoPromotionRunning = false
function startAutoPromotionLoop() {
  if (autoPromotionTimer) return
  autoPromotionTimer = setInterval(async () => {
    if (autoPromotionRunning || !minecraft?.connected) return
    autoPromotionRunning = true
    try {
      let guildId = config.guildId
      if (!guildId) {
        const profile = await api.getVerificationData(config.minecraftUsername)
        guildId = profile.guildId
      }
      if (!guildId) return
      api.guildId = guildId
      const response = await api.getGuild()
      const coalMembers = (response.guild?.members || []).filter(member => String(member.rank || '').toLowerCase() === 'coal')
      for (const member of coalMembers) {
        await new Promise(resolve => setTimeout(resolve, 30000))
        try {
          const player = await api.getPlayer(member.uuid)
          const data = await minecraft.requestGuildMember(player.username)
          const ranks = promotionPlan(data.rank, data.weeklyGexp)
          if (!ranks.length) continue
          for (const rank of ranks) {
            if (!minecraft.sendCommand(`/g promote ${player.username}`)) break
            await new Promise(resolve => setTimeout(resolve, 1500))
          }
          minecraft.sendGuild(promotionMessage(ranks, data.weeklyGexp))
          await discord?.syncGuildRanks()
        } catch (error) {
          logger.warn(`Automatic guild promotion failed for ${member.uuid}`, error)
        }
      }
    } catch (error) {
      logger.warn('Automatic guild promotion scan failed', error)
    } finally {
      autoPromotionRunning = false
    }
  }, 30 * 60 * 1000)
  autoPromotionTimer.unref?.()
}
startAutoPromotionLoop()

async function shutdown(signal) {
  logger.info(`Received ${signal}; shutting down`)
  clearTimeout(guildTimer)
  clearInterval(autoPromotionTimer)
  server.close()
  minecraft?.stop()
  if (discord) await discord.destroy()
  db.close()
  process.exit(0)
}
process.once('SIGINT', () => shutdown('SIGINT'))
process.once('SIGTERM', () => shutdown('SIGTERM'))
}

main().catch(error => {
  logger.error('Application startup failed', error)
  process.exitCode = 1
})
