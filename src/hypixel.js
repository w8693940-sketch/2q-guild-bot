const logger = require('./logger')
const originalSetInterval = global.setInterval
let skyhelperNetworth
try {
  global.setInterval = (callback, delay, ...args) => {
    const timer = originalSetInterval(callback, delay, ...args)
    timer.unref?.()
    return timer
  }
  skyhelperNetworth = require('skyhelper-networth')
} finally {
  global.setInterval = originalSetInterval
}
const { ProfileNetworthCalculator, UpdateManager } = skyhelperNetworth
const { constants: skyblockConstants } = require('skyblock-parser')

UpdateManager.disable()

class HypixelApi {
  constructor({ apiKey, db, cacheTtlMs = 60000, fetchImpl = fetch }) {
    this.apiKey = apiKey
    this.db = db
    this.cacheTtlMs = cacheTtlMs
    this.fetch = fetchImpl
    this.inflight = new Map()
    this.lastStatus = 'unknown'
    this.lastRequestAt = 0
  }

  async request(url) {
    if (!this.apiKey) throw new Error('Hypixel API key is not configured')
    const response = await this.fetch(url, { headers: { 'API-Key': this.apiKey }, signal: AbortSignal.timeout(10000) })
    this.lastRequestAt = Date.now()
    if (response.status === 429) throw new Error('Hypixel API rate limit reached; try again shortly')
    if (!response.ok) throw new Error(`Hypixel API returned HTTP ${response.status}`)
    const json = await response.json()
    if (!json.success) throw new Error(json.cause || 'Hypixel API request failed')
    this.lastStatus = 'ok'
    return json
  }

  async resolveUuid(username) {
    if (/^[0-9a-f]{32}$/i.test(username)) return { uuid: username.toLowerCase(), username }
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(username)) return { uuid: username.replaceAll('-', '').toLowerCase(), username }
    if (!/^[A-Za-z0-9_]{1,16}$/.test(username)) throw new Error('Enter a valid Minecraft username')
    const response = await this.fetch(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(username)}`, { signal: AbortSignal.timeout(8000) })
    if (response.status === 404) throw new Error(`Player “${username}” was not found`)
    if (!response.ok) throw new Error(`Username lookup returned HTTP ${response.status}`)
    const player = await response.json()
    if (!player?.id) throw new Error(`Player “${username}” was not found`)
    return { uuid: player.id, username: player.name || username }
  }

  async getPlayer(username) {
    const resolved = await this.resolveUuid(username)
    const cached = await this.db.get('SELECT payload, expires_at FROM stats_cache WHERE uuid = $1', [resolved.uuid])
    if (cached && cached.expires_at > Date.now()) {
      const payload = JSON.parse(cached.payload)
      // Ignore old stat rows that predate decimal-safe SkyWars levelFormatted support.
      if (payload.cardDataVersion === 9 && payload.bedwars?.modes && typeof payload.bedwars.available === 'boolean') return payload
    }
    if (this.inflight.has(resolved.uuid)) return this.inflight.get(resolved.uuid)
    const work = (async () => {
      try {
        const [data, guildData] = await Promise.all([
          this.request(`https://api.hypixel.net/v2/player?uuid=${encodeURIComponent(resolved.uuid)}`),
          this.request(`https://api.hypixel.net/v2/guild?player=${encodeURIComponent(resolved.uuid)}`).catch(error => {
            logger.debug(`Guild tag lookup failed for ${resolved.username}`, error)
            return { guild: null }
          })
        ])
        if (!data.player) throw new Error(`No Hypixel profile found for ${resolved.username}`)
        const result = normalizePlayer(data.player, resolved, guildData.guild)
        await this.db.run(
          `INSERT INTO stats_cache(uuid, username, payload, expires_at) VALUES ($1, $2, $3, $4)
           ON CONFLICT(uuid) DO UPDATE SET username = EXCLUDED.username, payload = EXCLUDED.payload, expires_at = EXCLUDED.expires_at`,
          [resolved.uuid, result.username, JSON.stringify(result), Date.now() + this.cacheTtlMs]
        )
        return result
      } catch (error) {
        this.lastStatus = 'error'
        throw error
      } finally { this.inflight.delete(resolved.uuid) }
    })()
    this.inflight.set(resolved.uuid, work)
    return work
  }

  async getGuild() {
    if (!/^[A-Za-z0-9-]{8,40}$/.test(this.guildId || '')) throw new Error('GUILD_ID must be a Hypixel guild UUID')
    return this.request(`https://api.hypixel.net/v2/guild?id=${encodeURIComponent(this.guildId)}`)
  }

  async getSkyblockData(username) {
    const resolved = await this.resolveUuid(username)
    const cached = await this.db.get('SELECT payload, expires_at FROM skyblock_cache WHERE uuid = $1', [resolved.uuid])
    if (cached && cached.expires_at > Date.now()) return JSON.parse(cached.payload)
    const profilesData = await this.request(`https://api.hypixel.net/v2/skyblock/profiles?uuid=${encodeURIComponent(resolved.uuid)}`)
    const profile = profilesData.profiles?.find(item => item.selected) || profilesData.profiles?.[0]
    if (!profile) throw new Error(`No SkyBlock profile found for ${resolved.username}`)
    const member = profile.members?.[resolved.uuid]
    if (!member) throw new Error(`No SkyBlock profile found for ${resolved.username}`)
    const museumData = await this.request(`https://api.hypixel.net/v2/skyblock/museum?profile=${encodeURIComponent(profile.profile_id)}`)
    const museum = museumData[resolved.uuid] || museumData.members?.[resolved.uuid] || {}
    const networth = await new ProfileNetworthCalculator(member, museum, profile.banking?.balance).getNetworth()
    const result = {
      username: resolved.username,
      networth: networth.networth,
      unsoulboundNetworth: networth.unsoulboundNetworth,
      skillAverage: calculateSkillAverage(member),
      catacombsXp: numeric(member.dungeons?.dungeon_types?.catacombs?.experience),
      slayerXp: Object.values(member.slayer?.slayer_bosses || {}).reduce((total, boss) => total + (numeric(boss.xp) || 0), 0),
      fairySouls: numeric(member.fairy_soul?.total_collected)
    }
    await this.db.run(
      `INSERT INTO skyblock_cache(uuid, payload, expires_at) VALUES ($1, $2, $3)
       ON CONFLICT(uuid) DO UPDATE SET payload = EXCLUDED.payload, expires_at = EXCLUDED.expires_at`,
      [resolved.uuid, JSON.stringify(result), Date.now() + this.cacheTtlMs]
    )
    return result
  }

  async getVerificationData(username) {
    const resolved = await this.resolveUuid(username)
    const [playerResponse, guildResponse] = await Promise.all([
      this.request(`https://api.hypixel.net/v2/player?uuid=${encodeURIComponent(resolved.uuid)}`),
      this.request(`https://api.hypixel.net/v2/guild?player=${encodeURIComponent(resolved.uuid)}`)
    ])
    const player = playerResponse.player
    if (!player) throw new Error(`No Hypixel profile found for ${resolved.username}`)
    const guild = guildResponse.guild
    const member = guild?.members?.find(item => String(item.uuid).replaceAll('-', '').toLowerCase() === resolved.uuid.toLowerCase())
    return {
      uuid: resolved.uuid,
      username: player.displayname || resolved.username,
      linkedDiscord: player.socialMedia?.links?.DISCORD || player.socialMedias?.links?.DISCORD || null,
      guildId: guild?._id || null,
      guildName: guild?.name || null,
      guildRank: member?.rank || null
    }
  }
}

function normalizePlayer(player, resolved, guild = null) {
  const stats = player.stats || {}
  const bw = stats.Bedwars || {}
  const hasBedwarsStats = Object.keys(bw).some(key => /(?:wins|losses|kills|deaths|final_kills|final_deaths|beds_broken|beds_lost|games_played)_bedwars$/.test(key))
  const sw = stats.SkyWars || {}
  const duels = stats.Duels || {}
  const ratio = (a, b) => (a ?? 0) / Math.max(1, b ?? 0)
  const bedwarsRatio = (a, b) => a / Math.max(1, b)
  const bwLevel = Number(bw.Experience || 0) >= 0 ? bedwarsLevel(Number(bw.Experience || 0)) : null
  const bedwarsExperience = numeric(bw.Experience)
  const formattedSwLevel = typeof sw.levelFormatted === 'string'
    ? (() => {
        const match = String(sw.levelFormatted).replace(/[§][0-9a-fk-or]/gi, '').match(/\d+(?:\.\d+)?/)
        return match ? Math.floor(Number(match[0])) : null
      })()
    : null
  const swExperience = numeric(sw.skywars_experience)
    ?? numeric(sw.experience)
    ?? numeric(sw.SkyWarsExperience)
    ?? numeric(sw.skywarsExperience)
  const apiSwLevel = numeric(sw.level)
    ?? numeric(sw.skywars_level)
    ?? numeric(sw.skywars_star)
    ?? numeric(sw.star)
    ?? numeric(sw.stars)
  const swLevel = Number.isFinite(formattedSwLevel) && formattedSwLevel > 0
    ? formattedSwLevel
    : swExperience != null && swExperience > 0
      ? skywarsLevel(swExperience)
      : apiSwLevel != null ? Math.floor(apiSwLevel) : skywarsLevel(swExperience)
  const bestDuelsWinstreak = numeric(duels.best_overall_winstreak)
    ?? numeric(duels.best_all_modes_winstreak)
    ?? numeric(duels.best_winstreak)
  const uuid = String(player.uuid || resolved.uuid).replaceAll('-', '')
  const mostPlayedMode = findMostPlayedMode(bw)
  return {
    cardDataVersion: 9,
    uuid,
    username: player.displayname || resolved.username,
    rank: rankName(player),
    monthlyRankColor: player.monthlyRankColor || 'GOLD',
    rankPlusColor: player.rankPlusColor || 'RED',
    guildTag: guild?.tag || null,
    guildTagColor: guild?.tagColor || null,
      networkLevel: player.networkExp == null ? null : Math.floor((Math.sqrt(2 * Number(player.networkExp) + 30625) - 125) / 10),
    bedwars: {
      available: hasBedwarsStats,
      level: bw.Experience == null ? null : bwLevel, experience: bedwarsExperience, progress: bedwarsProgress(bedwarsExperience),
      tokens: numeric(bw.coins),
      gamesPlayed: numeric(bw.games_played_bedwars),
      mostPlayedMode,
      apiFields: bedwarsApiFields(bw, ''),
      wins: numeric(bw.wins_bedwars) ?? 0, losses: numeric(bw.losses_bedwars) ?? 0,
      winLoss: bedwarsRatio(numeric(bw.wins_bedwars) ?? 0, numeric(bw.losses_bedwars) ?? 0),
      kills: numeric(bw.kills_bedwars) ?? 0, deaths: numeric(bw.deaths_bedwars) ?? 0,
      kd: bedwarsRatio(numeric(bw.kills_bedwars) ?? 0, numeric(bw.deaths_bedwars) ?? 0),
      finalKills: numeric(bw.final_kills_bedwars) ?? 0, finalDeaths: numeric(bw.final_deaths_bedwars) ?? 0,
      fkdr: bedwarsRatio(numeric(bw.final_kills_bedwars) ?? 0, numeric(bw.final_deaths_bedwars) ?? 0),
      bedsBroken: numeric(bw.beds_broken_bedwars) ?? 0, bedsLost: numeric(bw.beds_lost_bedwars) ?? 0,
      winstreak: optionalWinstreak(bw),
      modes: {
        overall: bedwarsModeStats(bw, ''),
        solos: bedwarsModeStats(bw, 'eight_one_'),
        doubles: bedwarsModeStats(bw, 'eight_two_'),
        threes: bedwarsModeStats(bw, 'four_three_'),
        fours: bedwarsModeStats(bw, 'four_four_'),
        fourVsFour: bedwarsModeStats(bw, 'two_four_')
      }
    },
    skywars: {
      level: swLevel, wins: numeric(sw.wins) ?? 0, losses: numeric(sw.losses) ?? 0,
      winLoss: ratio(numeric(sw.wins) ?? 0, numeric(sw.losses) ?? 0), kills: numeric(sw.kills) ?? 0, deaths: numeric(sw.deaths) ?? 0,
      kd: ratio(numeric(sw.kills) ?? 0, numeric(sw.deaths) ?? 0), souls: numeric(sw.souls) ?? 0,
      apiFields: { level: swLevel, wins: numeric(sw.wins) ?? 0, losses: numeric(sw.losses) ?? 0, kills: numeric(sw.kills) ?? 0, deaths: numeric(sw.deaths) ?? 0, souls: numeric(sw.souls) ?? 0 }
    },
    duels: {
      wins: numeric(duels.wins), losses: numeric(duels.losses),
      currentWinstreak: numeric(duels.current_winstreak), bestWinstreak: bestDuelsWinstreak,
      winLoss: ratio(numeric(duels.wins), numeric(duels.losses)), kills: numeric(duels.kills), deaths: numeric(duels.deaths),
      kd: ratio(numeric(duels.kills), numeric(duels.deaths)),
      apiFields: {
        wins: numeric(duels.wins), losses: numeric(duels.losses), kills: numeric(duels.kills), deaths: numeric(duels.deaths),
        currentWinstreak: numeric(duels.current_winstreak), bestWinstreak: bestDuelsWinstreak
      }
    },
    fetchedAt: Date.now()
  }
}

function numeric(value) { if (value == null || value === '') return null; const n = Number(value); return Number.isFinite(n) ? n : null }
function calculateSkillAverage(member) {
  const experience = member.player_data?.experience || {}
  const skills = ['combat', 'mining', 'farming', 'foraging', 'fishing', 'enchanting', 'alchemy', 'taming']
  const levels = skills.map(skill => skillLevel(numeric(experience[`SKILL_${skill.toUpperCase()}`]) || 0, skill))
  return levels.reduce((sum, level) => sum + level, 0) / levels.length
}
function skillLevel(xp, skill) {
  const maxLevel = skill === 'foraging' ? 60 : skyblockConstants.levelCaps[skill] || 50
  let level = 0
  let required = 0
  for (let next = 1; next <= maxLevel; next++) {
    const nextXp = skyblockConstants.levelingXp[next]
    if (xp < required + nextXp) return level + Math.max(0, Math.min((xp - required) / nextXp, 1))
    required += nextXp
    level = next
  }
  return level
}
function optionalWinstreak(bedwarsStats) {
  const raw = bedwarsStats.winstreak ?? bedwarsStats.winstreak_bedwars
  return raw == null || raw === '' ? null : numeric(raw)
}
function bedwarsApiFields(bw, prefix) {
  const get = name => numeric(bw[`${prefix}${name}_bedwars`])
  return {
    wins: get('wins'), losses: get('losses'),
    finalKills: get('final_kills'), finalDeaths: get('final_deaths'),
    kills: get('kills'), deaths: get('deaths'),
    bedsBroken: get('beds_broken'), bedsLost: get('beds_lost')
  }
}
function findMostPlayedMode(bw) {
  const modes = [
    ['Solos', 'eight_one_'], ['Doubles', 'eight_two_'], ['Threes', 'four_three_'], ['Fours', 'four_four_']
  ].map(([label, prefix]) => ({ label, games: numeric(bw[`${prefix}games_played_bedwars`]) }))
    .filter(mode => Number.isFinite(mode.games))
  if (!modes.length) return null
  const mostPlayed = modes.reduce((best, mode) => mode.games > best.games ? mode : best)
  return mostPlayed.games > 0 ? mostPlayed.label : null
}
function bedwarsProgress(exp) {
  if (!Number.isFinite(exp) || exp < 0) return null
  let remaining = Math.floor(exp % 487000)
  for (const required of [500, 1000, 2000, 3500]) {
    if (remaining < required) return { current: remaining, required }
    remaining -= required
  }
  return { current: remaining % 5000, required: 5000 }
}
function bedwarsModeStats(bw, prefix) {
  const get = name => numeric(bw[`${prefix}${name}_bedwars`]) ?? 0
  const wins = get('wins'), losses = get('losses'), kills = get('kills'), deaths = get('deaths')
  const finalKills = get('final_kills'), finalDeaths = get('final_deaths')
  const bedsBroken = get('beds_broken'), bedsLost = get('beds_lost')
  const ratio = (a, b) => a / Math.max(1, b)
  return {
    wins, losses, kills, deaths, finalKills, finalDeaths, bedsBroken, bedsLost,
    fkdr: ratio(finalKills, finalDeaths), winLoss: ratio(wins, losses), kd: ratio(kills, deaths),
    bedLoss: ratio(bedsBroken, bedsLost), apiFields: bedwarsApiFields(bw, prefix)
  }
}
function bedwarsLevel(exp) {
  if (exp < 0) return 0
  let level = Math.floor(exp / 487000) * 100
  let left = exp % 487000
  for (const step of [500, 1000, 2000, 3500]) {
    if (left <= 0) break
    if (left < step) return level
    left -= step
    level++
  }
  return level + Math.floor(left / 5000)
}
function skywarsLevel(exp) {
  if (!Number.isFinite(exp) || exp < 0) return null
  const thresholds = [
    0, 20, 70, 150, 250, 500, 1000, 2000, 3500, 6000,
    10000, 15000, 20000, 30000, 50000, 75000, 100000, 125000,
    150000, 200000, 250000, 300000, 350000, 400000, 450000,
    500000, 600000, 700000, 800000, 900000, 1000000, 1100000,
    1200000, 1300000, 1400000, 1500000
  ]
  if (exp >= thresholds[thresholds.length - 1]) {
    return thresholds.length + Math.floor((exp - thresholds[thresholds.length - 1]) / 100000)
  }
  let level = 1
  for (let index = 1; index < thresholds.length; index++) {
    if (exp < thresholds[index]) break
    level = index + 1
  }
  return level
}
function rankName(p) {
  if (p.rank && p.rank !== 'NORMAL') return p.rank
  if (p.monthlyPackageRank === 'SUPERSTAR') return 'MVP++'
  const rank = p.newPackageRank || p.packageRank
  return ({ MVP_PLUS: 'MVP+', MVP: 'MVP', VIP_PLUS: 'VIP+', VIP: 'VIP' })[rank] || 'None'
}
module.exports = { HypixelApi, normalizePlayer, bedwarsLevel, skywarsLevel, rankName }
