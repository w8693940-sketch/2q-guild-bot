const mineflayer = require('mineflayer')
const fs = require('node:fs')
const { EventEmitter } = require('node:events')
const logger = require('./logger')
const { parseCommand } = require('./commands')
const { parseGuildChat, parseGuildChatPrefix, parseDirectMessage, parseGuildMemberData, parseGuildList, parseOnlineSystemMessage } = require('./notifications')
const { cleanChat } = require('./format')
const { readAuthSettings } = require('./minecraft-auth-cache')
const { hydrateAuthCache, persistAuthCache } = require('./auth-cache-store')

class MinecraftAdapter extends EventEmitter {
  constructor(config, handlers) { super(); this.config = config; this.handlers = handlers; this.bot = null; this.connected = false; this.stopping = false; this.retry = 0; this.timer = null; this.lastBotMessages = new Set(); this.pendingGuildOnline = null; this.pendingGuildMember = null; this.pendingGuildList = null; this.lobbyAdInterval = null; this.lobbyAdTimeout = null; this.authSyncTimer = null; this.recentJoinRequests = new Map(); this.recruitmentAdIndex = 0 }
  start() { this.stopping = false; this.connect().catch(error => this.scheduleReconnect(error)) }
  async connect() {
    if (this.stopping) return
    fs.mkdirSync(this.config.authCacheDir, { recursive: true })
    try {
      const authUsername = this.config.minecraftAuthUsername || this.config.minecraftUsername
      await hydrateAuthCache(this.config.database, this.config.authCacheDir, authUsername)
      const importedAuth = readAuthSettings(this.config.authCacheDir, authUsername)
      const authTitle = this.config.minecraftAuthTitle || importedAuth?.authTitle
      const authFlow = this.config.minecraftAuthFlow || importedAuth?.flow
      const options = {
        host: this.config.minecraftHost,
        username: authUsername,
        auth: 'microsoft',
        profilesFolder: this.config.authCacheDir,
        version: this.config.minecraftVersion,
        physicsEnabled: false,
        viewDistance: 'tiny',
        onMsaCode: info => logger.info(`Microsoft sign-in: ${info.verification_uri} code ${info.user_code}`)
      }
      if (authTitle || authFlow) {
        options.authTitle = authTitle
        options.flow = authFlow || 'live'
        if (options.flow !== 'msal') options.deviceType = 'Nintendo'
      }
      this.bot = mineflayer.createBot(options)
    } catch (error) { return this.scheduleReconnect(error) }
    this.bot.once('login', async () => {
      this.retry = 0
      this.connected = true
      logger.info('Minecraft authenticated and connected')
      await this.syncAuthCache()
      clearInterval(this.authSyncTimer)
      this.authSyncTimer = setInterval(() => this.syncAuthCache(), 300000)
      this.authSyncTimer.unref?.()
      this.startLobbyAdLoop()
    })
    this.bot.on('messagestr', (message) => this.onMessage(message))
    this.bot.on('kicked', reason => logger.warn(`Minecraft kicked: ${String(reason).slice(0, 180)}`))
    this.bot.on('error', error => logger.warn('Minecraft connection error', error))
    this.bot.on('end', reason => { this.connected = false; clearInterval(this.authSyncTimer); this.authSyncTimer = null; this.stopLobbyAdLoop(); logger.warn(`Minecraft disconnected${reason ? `: ${String(reason).slice(0, 120)}` : ''}`); this.scheduleReconnect() })
  }
  async syncAuthCache() {
    const authUsername = this.config.minecraftAuthUsername || this.config.minecraftUsername
    try { await persistAuthCache(this.config.database, this.config.authCacheDir, authUsername) }
    catch (error) { logger.warn('Could not persist Minecraft authentication cache', error) }
  }
  async onMessage(message) {
    this.pendingGuildOnline?.capture(message)
    this.pendingGuildMember?.capture(message)
    this.pendingGuildList?.capture(message)
    if (/you cannot say the same message twice!?/i.test(cleanChat(message, 180))) {
      this.resendLastMessage()
      return
    }
    const joinRequester = parseGuildJoinRequest(message)
    if (joinRequester) {
      const lastAcceptedAt = this.recentJoinRequests.get(joinRequester.toLowerCase()) || 0
      if (Date.now() - lastAcceptedAt > 60000 && this.connected && this.bot) {
        this.recentJoinRequests.set(joinRequester.toLowerCase(), Date.now())
        const activeBot = this.bot
        try {
          activeBot.chat(`/guild accept ${joinRequester}`)
          logger.info(`Auto-accepted guild join request from ${joinRequester}`)
          const welcomeTimer = setTimeout(() => {
            if (!this.connected || this.bot !== activeBot) return
            this.sendGuild(`Welcome to the guild ${joinRequester}!, !help to figure out what commands you can use :D`)
          }, 1000)
          welcomeTimer.unref?.()
        } catch (error) { logger.warn(`Could not accept guild join request from ${joinRequester}`, error) }
      }
      return
    }
    const guild = parseGuildChat(message)
    if (guild) {
      guild.prefix = parseGuildChatPrefix(message)
      if (guild.username.toLowerCase() === String(this.bot?.username || this.config.minecraftUsername).toLowerCase()) return
      await this.handlers.onGuildChat?.(guild)
      const parsed = parseCommand(guild.message)
      if (parsed) await this.handlers.onCommand?.(parsed, guild.username, response => this.sendGuild(response), guild.prefix)
      return
    }
    const direct = parseDirectMessage(message)
    if (direct) {
      if (direct.username.toLowerCase() === String(this.bot?.username || this.config.minecraftUsername).toLowerCase()) return
      await this.handlers.onDirectMessage?.(direct)
      const parsed = parseCommand(direct.message)
      if (parsed) await this.handlers.onCommand?.(parsed, direct.username, response => this.sendReply(response))
      return
    }
    const online = parseOnlineSystemMessage(message)
    if (online && online.username.toLowerCase() !== String(this.bot?.username || this.config.minecraftUsername).toLowerCase()) this.handlers.onOnline?.(online)
    else if (/(?:joined|left|offline|online)/i.test(message)) logger.debug(`Unmatched Hypixel status-like message: ${cleanChat(message, 180)}`)
  }
  sendGuild(message) {
    if (!this.connected || !this.bot) return false
    const clean = cleanChat(message, 180)
    const line = `/gc ${clean}`
    this.lastBotMessages.add(clean)
    this.lastSentMessage = { command: '/gc', message: clean }
    setTimeout(() => this.lastBotMessages.delete(clean), 15000).unref?.()
    this.bot.chat(line)
    return true
  }
  sendReply(message) {
    if (!this.connected || !this.bot) return false
    const clean = cleanChat(message, 180)
    this.lastSentMessage = { command: '/r', message: clean }
    this.bot.chat(`/r ${clean}`)
    return true
  }
  sendCommand(command) {
    if (!this.connected || !this.bot) return false
    const clean = cleanChat(command, 180)
    if (!clean.startsWith('/')) return false
    this.bot.chat(clean)
    return true
  }
  resendLastMessage() {
    if (!this.connected || !this.bot || !this.lastSentMessage) return false
    const suffix = Array.from({ length: 7 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('')
    this.bot.chat(`${this.lastSentMessage.command} ${this.lastSentMessage.message} ${suffix}`)
    return true
  }
  startLobbyAdLoop() {
    this.stopLobbyAdLoop()
    if (this.config.minecraftLobbyAdsEnabled === false) return
    this.runLobbyAdCycle()
  }
  runLobbyAdCycle() {
    const activeBot = this.bot
    if (!this.connected || !activeBot) return
    const isActive = () => this.connected && this.bot === activeBot
    const command = line => {
      if (!isActive()) return false
      try { activeBot.chat(line); return true }
      catch (error) { logger.warn(`Could not send scheduled Minecraft command ${line}`, error); return false }
    }
    const schedule = (callback, delay) => {
      if (!isActive() || typeof callback !== 'function') {
        if (typeof callback !== 'function') logger.error('Skipped a scheduled Minecraft lobby step because its callback was invalid')
        return
      }
      this.lobbyAdTimeout = setTimeout(() => {
        this.lobbyAdTimeout = null
        if (isActive()) callback()
      }, delay)
      this.lobbyAdTimeout.unref?.()
    }
    const randomDelay = () => randomBetween(18000, 22000)
    const recruitmentAds = [
      'Looking for a guild? 2q has no requirements and an in-game bot for stats. /g join 2q',
      'No requirements, friendly guild chat, and an in-game bot for stats. /g join 2q',
      'Need a guild? 2q is open to everyone, with an in-game bot for stats. /g join 2q',
      'Want a guild with no requirements? 2q has an in-game bot for stats, too. /g join 2q'
    ]
    const sayAd = () => {
      const ad = recruitmentAds[this.recruitmentAdIndex % recruitmentAds.length]
      this.recruitmentAdIndex++
      if (command(`/ac ${ad}`)) {
        logger.info('Sent the scheduled guild recruitment message in public chat')
      }
    }
    const switchLobbyThenAd = (line, next) => {
      if (!command(line)) return
      schedule(() => { sayAd(); next?.() }, 1500)
    }
    const swapBedWars = lobby => {
      if (lobby > 8) {
        switchLobbyThenAd('/l main', () => schedule(() => swapMain(1), randomDelay()))
        return
      }
      schedule(() => switchLobbyThenAd(`/swaplobby ${lobby}`, () => schedule(() => swapBedWars(lobby + 1), randomDelay())), randomDelay())
    }
    const swapMain = lobby => {
      if (lobby > 4) return
      schedule(() => switchLobbyThenAd(`/swaplobby ${lobby}`, () => schedule(() => swapMain(lobby + 1), randomDelay())), randomDelay())
    }

    this.lobbyAdInterval = setTimeout(() => {
      this.lobbyAdInterval = null
      this.runLobbyAdCycle()
    }, randomBetween(570000, 630000))
    this.lobbyAdInterval.unref?.()
    if (!command('/l bw')) return
    schedule(() => { sayAd(); schedule(() => swapBedWars(1), randomDelay()) }, randomDelay())
  }
  stopLobbyAdLoop() {
    clearTimeout(this.lobbyAdInterval)
    clearTimeout(this.lobbyAdTimeout)
    this.lobbyAdInterval = null
    this.lobbyAdTimeout = null
  }
  requestGuildOnline(excludedNames = []) {
    if (!this.connected || !this.bot) return Promise.reject(new Error('Minecraft is not connected'))
    if (this.pendingGuildOnline) return Promise.reject(new Error('A guild online lookup is already running'))
    return new Promise((resolve, reject) => {
      const request = { lines: [], quietTimer: null, maxTimer: null, done: false, started: false }
      const finish = () => {
        if (request.done) return
        request.done = true
        clearTimeout(request.quietTimer); clearTimeout(request.maxTimer)
        if (this.pendingGuildOnline === request) this.pendingGuildOnline = null
        const players = parseGuildOnlineNames(request.lines, excludedNames)
        if (players.length) resolve(players)
        else reject(new Error('Hypixel did not return an online member list. Try the command again in a moment.'))
      }
      request.capture = line => {
        if (request.done) return
        const clean = stripFormatting(line)
        // Hypixel can format /g online as a header or as Guild > lines.
        // Ignore nearby lobby notices, which are unrelated chat messages.
        if (/(?:slid\s+into|joined|left)\s+(?:the\s+)?lobby|lobby\s+server/i.test(clean)) return
        if (!request.started && !/(?:guild|online|member|player|name|master|ruby|diamond|iron|coal)/i.test(clean)) return
        request.started = true
        request.lines.push(clean)
        clearTimeout(request.quietTimer)
        request.quietTimer = setTimeout(finish, 900)
      }
      this.pendingGuildOnline = request
      request.maxTimer = setTimeout(finish, 7000)
      try { this.bot.chat('/g online') } catch (error) { this.pendingGuildOnline = null; clearTimeout(request.maxTimer); reject(error) }
    })
  }
  requestGuildMember(name) {
    if (!this.connected || !this.bot) return Promise.reject(new Error('Minecraft is not connected'))
    if (this.pendingGuildMember) return Promise.reject(new Error('A guild member lookup is already running'))
    this.cancelPendingGuildList()
    const username = String(name || '').trim()
    if (!/^[A-Za-z0-9_]{1,16}$/.test(username)) return Promise.reject(new Error('Enter a valid Minecraft username'))
    return new Promise((resolve, reject) => {
      const request = { lines: [], quietTimer: null, maxTimer: null, done: false, started: false }
      const finish = () => {
        if (request.done) return
        request.done = true
        clearTimeout(request.quietTimer); clearTimeout(request.maxTimer)
        if (this.pendingGuildMember === request) this.pendingGuildMember = null
        const member = parseGuildMemberData(request.lines)
        if (member) resolve(member)
        else reject(new Error('Hypixel did not return the guild member contribution data. Try again in a moment.'))
      }
      request.capture = line => {
        if (request.done) return
        const clean = stripFormatting(line)
        if (!request.started && !/^Rank:\s*/i.test(clean) && !/^Guild Exp Contributions:/i.test(clean)) return
        request.started = true
        request.lines.push(clean)
        clearTimeout(request.quietTimer)
        request.quietTimer = setTimeout(finish, 900)
      }
      this.pendingGuildMember = request
      request.maxTimer = setTimeout(finish, 7000)
      try { this.bot.chat(`/g member ${username}`) } catch (error) { this.pendingGuildMember = null; clearTimeout(request.maxTimer); reject(error) }
    })
  }
  requestGuildList() {
    if (!this.connected || !this.bot) return Promise.reject(new Error('Minecraft is not connected'))
    if (this.pendingGuildList) return Promise.reject(new Error('A guild list lookup is already running'))
    this.cancelPendingGuildMember()
    return new Promise((resolve, reject) => {
      const request = { lines: [], quietTimer: null, maxTimer: null, done: false, started: false }
      const finish = () => {
        if (request.done) return
        request.done = true
        clearTimeout(request.quietTimer); clearTimeout(request.maxTimer)
        if (this.pendingGuildList === request) this.pendingGuildList = null
        const members = parseGuildList(request.lines)
        if (members.length) resolve(members)
        else reject(new Error('Hypixel did not return a guild list. Try again in a moment.'))
      }
      request.capture = line => {
        if (request.done) return
        const clean = stripFormatting(line)
        if (!request.started && !/guild list/i.test(clean) && !/\[(C|I|D|R)\]$/i.test(clean)) return
        request.started = true
        request.lines.push(clean)
        clearTimeout(request.quietTimer)
        request.quietTimer = setTimeout(finish, 900)
      }
      this.pendingGuildList = request
      request.maxTimer = setTimeout(finish, 7000)
      try { this.bot.chat('/gl') } catch (error) { this.pendingGuildList = null; clearTimeout(request.maxTimer); reject(error) }
    })
  }
  cancelPendingGuildList() {
    const pending = this.pendingGuildList
    if (!pending) return
    pending.done = true
    clearTimeout(pending.quietTimer)
    clearTimeout(pending.maxTimer)
    this.pendingGuildList = null
  }
  cancelPendingGuildMember() {
    const pending = this.pendingGuildMember
    if (!pending) return
    pending.done = true
    clearTimeout(pending.quietTimer)
    clearTimeout(pending.maxTimer)
    this.pendingGuildMember = null
  }
  scheduleReconnect(error) {
    if (error) logger.warn('Minecraft connect failed', error)
    if (this.stopping || this.timer) return
    const delay = Math.min(30000, 3000 * (2 ** this.retry++))
    logger.info(`Minecraft reconnect scheduled in ${Math.round(delay / 1000)}s`)
    this.timer = setTimeout(() => { this.timer = null; this.connect() }, delay)
  }
  stop() { this.stopping = true; clearTimeout(this.timer); clearInterval(this.authSyncTimer); this.authSyncTimer = null; this.stopLobbyAdLoop(); this.bot?.quit('Shutting down'); this.connected = false }
}

function randomBetween(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min }
function stripFormatting(text) { return String(text).replace(/§[0-9a-fk-or]/gi, '').replace(/\u00a7x(?:\u00a7[0-9a-f]){6}/gi, '').trim() }
function parseGuildJoinRequest(text) {
  const clean = stripFormatting(text).replace(/\s+/g, ' ').trim()
  if (!/has requested to join the guild\b/i.test(clean)) return null
  const match = clean.match(/(?:^|[^A-Za-z0-9_])(?:Guild\s*>\s*)?(?:The player\s+)?(?:\[[^\]]+\]\s*)?([A-Za-z0-9_]{1,16})\s+has requested to join the guild\b/i)
  return match?.[1] || null
}
function parseGuildOnlineNames(lines, excludedNames = []) {
  const text = lines.join(' ').replace(/Guild\s*>/gi, ' ').replace(/online\s+(?:guild\s+)?members?(?:\s*\(\d+\))?\s*:?/gi, ' ').replace(/(?:guild\s+)?members?\s+online(?:\s*\(\d+\))?\s*:?/gi, ' ').replace(/online\s+players?(?:\s*\(\d+\))?\s*:?/gi, ' ').replace(/\[[^\]]+\]/g, ' ')
  const ignored = new Set([
    'guild', 'online', 'member', 'members', 'player', 'players', 'hypixel', 'list', 'are', 'is', 'now', 'the', 'and', 'none', 'no',
    // Hypixel's /g online output includes table headings and rank section labels.
    'name', 'master', 'coal', 'iron', 'diamond', 'ruby', 'total', 'offline'
  ])
  const excluded = new Set(excludedNames.filter(Boolean).map(name => String(name).toLowerCase()))
  const result = []
  for (const word of text.match(/[A-Za-z0-9_]{1,16}/g) || []) {
    if (/^\d+$/.test(word) || ignored.has(word.toLowerCase()) || excluded.has(word.toLowerCase())) continue
    if (!result.some(name => name.toLowerCase() === word.toLowerCase())) result.push(word)
  }
  return result
}

class MockMinecraftAdapter extends EventEmitter {
  constructor() { super(); this.connected = true; this.sent = [] }
  start() {} stop() { this.connected = false }
  sendGuild(message) { if (!this.connected) return false; this.sent.push(message); return true }
  emitGuild(username, message) { this.emit('guildChat', { username, message }) }
}
module.exports = { MinecraftAdapter, MockMinecraftAdapter, parseGuildOnlineNames }
