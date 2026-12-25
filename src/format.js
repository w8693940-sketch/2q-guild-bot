function n(value) { return Number.isFinite(value) ? Math.floor(value).toLocaleString('en-US') : '—' }
function ratio(value) { return Number.isFinite(value) ? value.toFixed(2) : '—' }
function formatGame(player, game, mode, tag, displayName) {
  const name = displayName || player.username
  if (game === 'bedwars') {
    const s = mode ? player.bedwars.modes[mode] : player.bedwars
    if (!mode && !s.available) return `BedWars ${name}: no BedWars stats found.`
    const label = mode ? ` ${mode === 'fourVsFour' ? '4v4' : { solos: '1s', doubles: '2s', threes: '3s', fours: '4s' }[mode]}` : ''
    const level = mode ? '' : `★${n(s.level)} | `
    const tagDetail = tag?.detail ? ` | Urchin: ${tag.detail}` : ''
    return `BedWars${label} ${name}${tag?.suffix ? ` ${tag.suffix}` : ''}: ${level}FKDR ${ratio(s.fkdr)} | WLR ${ratio(s.winLoss)} | Finals ${n(s.finalKills)} | Wins ${n(s.wins)}${tagDetail}`
  }
  if (game === 'skywars') {
    const s = player.skywars
    return `SkyWars ${name}: ★${n(s.level)} | WLR ${ratio(s.winLoss)} | K/D ${ratio(s.kd)} | Kills ${n(s.kills)} | Wins ${n(s.wins)}`
  }
  if (game === 'duels') {
    const s = player.duels
    return `Duels ${name}: WLR ${ratio(s.winLoss)} | K/D ${ratio(s.kd)} | CWS ${n(s.currentWinstreak)} | BWS ${n(s.bestWinstreak)} | Wins ${n(s.wins)}`
  }
  return `Stats ${name}: Network ★${n(player.networkLevel)} | BW ★${n(player.bedwars.level)} FKDR ${ratio(player.bedwars.fkdr)} WLR ${ratio(player.bedwars.winLoss)} | SW WLR ${ratio(player.skywars.winLoss)} | Duels WLR ${ratio(player.duels.winLoss)}`
}
function formatCompare(a, b, names = {}) { return `${names.a || a.username}: BW FKDR ${ratio(a.bedwars.fkdr)}, SW wins ${n(a.skywars.wins)}, Duels wins ${n(a.duels.wins)} | ${names.b || b.username}: BW FKDR ${ratio(b.bedwars.fkdr)}, SW wins ${n(b.skywars.wins)}, Duels wins ${n(b.duels.wins)}` }
function compactNumber(value) {
  if (!Number.isFinite(value)) return '—'
  if (Math.abs(value) >= 1e9) return `${(value / 1e9).toFixed(2)}B`
  if (Math.abs(value) >= 1e6) return `${(value / 1e6).toFixed(2)}M`
  if (Math.abs(value) >= 1e3) return `${(value / 1e3).toFixed(2)}K`
  return Math.floor(value).toLocaleString('en-US')
}
function formatSkyblockNetworth(data, displayName) {
  return `Networth ${displayName || data.username}: NW ${compactNumber(data.networth)} | Unsoulbound ${compactNumber(data.unsoulboundNetworth)}`
}
function formatSkyblockStats(data, displayName) {
  const average = Number.isFinite(data.skillAverage) ? data.skillAverage.toFixed(2) : '—'
  return `SkyBlock ${displayName || data.username}: SA ${average} | Cata XP ${compactNumber(data.catacombsXp)} | Slayer XP ${compactNumber(data.slayerXp)} | Fairy Souls ${n(data.fairySouls)}`
}
function formatBedwarsPeriod(data, period) {
  const label = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', yearly: 'Yearly' }[period]
  const fkdr = Number.isFinite(data.finalKills) && Number.isFinite(data.finalDeaths)
    ? (data.finalKills / Math.max(1, data.finalDeaths)).toFixed(2)
    : '—'
  const wlr = Number.isFinite(data.wins) && Number.isFinite(data.losses)
    ? (data.wins / Math.max(1, data.losses)).toFixed(2)
    : '—'
  return `${label} BedWars ${data.username}: FKDR ${fkdr} | WLR ${wlr} | Finals ${n(data.finalKills)} | Wins ${n(data.wins)}`
}
function discordEmbed(player, game) {
  const s = game === 'bedwars' ? player.bedwars : game === 'skywars' ? player.skywars : game === 'duels' ? player.duels : null
  const title = `${game === 'stats' ? 'Hypixel Overview' : game[0].toUpperCase() + game.slice(1)} — ${player.username}`
  const fields = game === 'bedwars' ? [['Level', n(s.level)], ['Wins / Losses', `${n(s.wins)} / ${n(s.losses)}`], ['W/L', ratio(s.winLoss)], ['Kills / Deaths', `${n(s.kills)} / ${n(s.deaths)}`], ['Final Kills / Deaths', `${n(s.finalKills)} / ${n(s.finalDeaths)}`], ['FKDR', ratio(s.fkdr)], ['Beds Broken / Lost', `${n(s.bedsBroken)} / ${n(s.bedsLost)}`]]
    : game === 'skywars' ? [['Level', n(s.level)], ['Wins / Losses', `${n(s.wins)} / ${n(s.losses)}`], ['W/L', ratio(s.winLoss)], ['Kills / Deaths', `${n(s.kills)} / ${n(s.deaths)}`], ['K/D', ratio(s.kd)], ['Souls', n(s.souls)]]
      : game === 'duels' ? [['Current Winstreak', n(s.currentWinstreak)], ['Best Winstreak', n(s.bestWinstreak)], ['Wins', n(s.wins)], ['Wins / Losses', `${n(s.wins)} / ${n(s.losses)}`], ['W/L', ratio(s.winLoss)], ['Kills / Deaths', `${n(s.kills)} / ${n(s.deaths)}`], ['K/D', ratio(s.kd)]]
        : [['Network Level', n(player.networkLevel)], ['BedWars Level', n(player.bedwars.level)], ['BedWars FKDR', ratio(player.bedwars.fkdr)], ['SkyWars Wins', n(player.skywars.wins)], ['Duels Wins', n(player.duels.wins)]]
  return { color: 0x55cc88, title, description: `**Rank:** ${player.rank} · **UUID:** ${player.uuid}`, fields: fields.map(([name, value]) => ({ name, value, inline: true })), footer: { text: 'Hypixel public API' } }
}
function cleanChat(text, max = 180) { return String(text).replace(/[§\x00-\x1f]/g, '').replace(/@/g, '＠').slice(0, max) }
function discordToMinecraft(username, content) { return cleanChat(`${username}: ${content}`, 180) }
function minecraftToDiscord(username, content, prefix) {
  if (arguments.length < 3) return `🎮 ${cleanChat(username, 32)} (Minecraft): ${cleanChat(content, 150)}`
  const cleanPrefix = cleanChat(prefix || '', 32)
  const cleanName = cleanChat(username, 32)
  return `${cleanPrefix ? `${cleanPrefix} ` : ''}${cleanName}: ${cleanChat(content, 150)}`
}
module.exports = { formatGame, formatCompare, formatSkyblockNetworth, formatSkyblockStats, formatBedwarsPeriod, discordEmbed, discordToMinecraft, minecraftToDiscord, cleanChat }
