const { formatGame, formatCompare, formatSkyblockNetworth, formatSkyblockStats, formatBedwarsPeriod } = require('./format')
const logger = require('./logger')
const aliases = {
  bw: 'bedwars', bedwars: 'bedwars', '1s': 'bedwars_solos', '2s': 'bedwars_doubles',
  '3s': 'bedwars_threes', '4s': 'bedwars_fours', '4v4': 'bedwars_fourVsFour',
  dbw: 'bedwars_daily', wbw: 'bedwars_weekly', mbw: 'bedwars_monthly', ybw: 'bedwars_yearly',
  sw: 'skywars', skywars: 'skywars', duels: 'duels', stats: 'stats', level: 'level',
  compare: 'compare', top: 'top', tags: 'tags', nw: 'networth', networth: 'networth',
  sb: 'skyblock', skyblock: 'skyblock', ranks: 'ranks', say: 'say', promote: 'promote',
  gexp: 'gexp', forcepromote: 'force_promote', fpromote: 'force_promote',
  checkpromote: 'force_promote', help: 'help'
}
function parseCommand(message) {
  const text = String(message).trim()
  if (!text.startsWith('!')) return null
  const [raw, ...args] = text.slice(1).split(/\s+/)
  const command = aliases[(raw || '').toLowerCase()]
  return command ? { command, args } : { command: 'unknown', args: [raw, ...args] }
}
class Cooldowns {
  constructor(defaultMs = 5000, overrides = {}) { this.defaultMs = defaultMs; this.overrides = overrides; this.last = new Map() }
  check(player, command, now = Date.now()) {
    const key = `${String(player).toLowerCase()}:${this.overrides[command] ? command : 'global'}`
    const duration = this.overrides[command] ?? this.defaultMs
    const until = (this.last.get(key) || 0) + duration
    if (now < until) return { allowed: false, remainingMs: until - now }
    this.last.set(key, now)
    if (this.last.size > 2000) for (const [k, t] of this.last) if (now - t > 3600000) this.last.delete(k)
    return { allowed: true, remainingMs: 0 }
  }
}
const HELP = '!bedwars [player], !bw [player], !1s [player], !2s [player], !3s [player], !4s [player], !4v4 [player], !dbw [player], !wbw [player], !mbw [player], !ybw [player], !skywars [player], !sw [player], !duels [player], !stats [player], !level [player], !nw [player], !sb [player], !ranks, !say <text or /command>, !promote, !gexp [player], !forcepromote, !tags [player], !compare player1 player2, !top bedwars|skywars, !help'
function isStaffPrefix(prefix) {
  return /\[(?:GM|S)\]/i.test(String(prefix || ''))
}
function promotionPlan(rank, weeklyGexp) {
  const rawRank = String(rank || '').trim().toLowerCase()
  const current = { i: 'iron', ii: 'gold', iii: 'diamond', iv: 'emerald', iron: 'iron', gold: 'gold', diamond: 'diamond', emerald: 'emerald' }[rawRank.replace(/[\[\]]/g, '')] || rawRank
  const gexp = Number(weeklyGexp)
  if (!Number.isFinite(gexp)) return []
  const thresholds = {
    iron: [['Gold', 75000], ['Diamond', 125000], ['Emerald', 250000]],
    gold: [['Diamond', 125000], ['Emerald', 250000]],
    diamond: [['Emerald', 250000]]
  }
  return (thresholds[current] || []).filter(([, threshold]) => gexp >= threshold).map(([name]) => name)
}
function promotionMessage(ranks, weeklyGexp) {
  const finalRank = ranks[ranks.length - 1]
  return `Promoted to ${finalRank}, Weekly GEXP: ${Number(weeklyGexp).toLocaleString('en-US')}`
}
async function getUrchinContext(player, urchin) {
  if (!urchin?.getTags) return { displayName: null, tag: null }
  try {
    const result = await urchin.getTags(player)
    return {
      displayName: result.player,
      tag: urchin.formatBedwarsTag ? urchin.formatBedwarsTag(result) : null
    }
  } catch (error) {
    logger.warn(`Urchin lookup failed for ${player}`, error)
    return { displayName: null, tag: null }
  }
}
async function executeCommand(parsed, sender, api, urchin) {
  if (parsed.command === 'help') return HELP
  if (parsed.command === 'unknown') return 'Unknown command. Use !help.'
  if (parsed.command === 'top') return 'Leaderboards are unavailable: the public API does not provide a guild chat leaderboard source.'
  if (parsed.command === 'ranks') return 'Guild ranks: Iron 0 GEXP, Gold 75k+, Diamond 125k+, Emerald 250k+'
  if (parsed.command === 'tags') {
    if (!urchin) return 'Urchin tag lookup is not configured.'
    return urchin.formatTags(await urchin.getTags(parsed.args[0] || sender))
  }
  if (parsed.command === 'compare') {
    if (parsed.args.length !== 2) return 'Usage: !compare player1 player2'
    const [a, b, contextA, contextB] = await Promise.all([
      api.getPlayer(parsed.args[0]), api.getPlayer(parsed.args[1]),
      getUrchinContext(parsed.args[0], urchin), getUrchinContext(parsed.args[1], urchin)
    ])
    return formatCompare(a, b, { a: contextA.displayName, b: contextB.displayName })
  }
  const playerName = parsed.args[0] || sender
  const context = await getUrchinContext(playerName, urchin)
  if (parsed.command === 'networth') return formatSkyblockNetworth(await api.getSkyblockData(playerName), context.displayName)
  if (parsed.command === 'skyblock') return formatSkyblockStats(await api.getSkyblockData(playerName), context.displayName)
  if (parsed.command.startsWith('bedwars_') && ['daily', 'weekly', 'monthly', 'yearly'].includes(parsed.command.slice('bedwars_'.length))) {
    if (!urchin) return 'Urchin session lookup is not configured.'
    const period = parsed.command.slice('bedwars_'.length)
    return formatBedwarsPeriod(await urchin.getBedwarsPeriod(playerName, period), period)
  }
  const bedwarsMode = parsed.command.startsWith('bedwars_') ? parsed.command.slice('bedwars_'.length) : null
  const game = parsed.command === 'level' ? 'stats' : parsed.command
  const tag = parsed.command === 'bedwars' ? context.tag : null
  return formatGame(await api.getPlayer(playerName), bedwarsMode ? 'bedwars' : game, bedwarsMode, tag, context.displayName)
}
module.exports = { parseCommand, Cooldowns, executeCommand, isStaffPrefix, promotionPlan, promotionMessage, HELP }
