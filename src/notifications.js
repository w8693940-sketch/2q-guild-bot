function stripFormatting(text) { return String(text).replace(/§[0-9a-fk-or]/gi, '').replace(/\s+/g, ' ').trim() }
function parseGuildChat(text) {
  const clean = stripFormatting(text)
  const match = clean.match(/^Guild\s*>\s*(?:\[[^\]]+\]\s*)*([A-Za-z0-9_]{1,16})(?:\s*\[[^\]]+\])?:\s*(.*)$/)
  return match ? { username: match[1], message: match[2] } : null
}
function parseGuildChatPrefix(text) {
  const clean = stripFormatting(text)
  const match = clean.match(/^Guild\s*>\s*((?:\[[^\]]+\]\s*)*)[A-Za-z0-9_]{1,16}(?:\s*(\[[^\]]+\]))?:\s*/)
  if (!match) return ''
  const prefix = match[1].trim()
  const suffix = match[2] || ''
  return `${prefix}${/\[(?:GM|S)\]/i.test(suffix) ? ` ${suffix}` : ''}`.trim().replace(/\s+/g, ' ')
}
function parseDirectMessage(text) {
  const clean = stripFormatting(text)
  const match = clean.match(/^From\s+(?:\[[^\]]+\]\s*)*([A-Za-z0-9_]{1,16})(?:\s*\[[^\]]+\])?:\s*(.*)$/)
  return match ? { username: match[1], message: match[2] } : null
}
function parseGuildMemberData(lines) {
  const cleanLines = lines.map(line => stripFormatting(line))
  const rankLine = cleanLines.find(line => /^Rank:\s*/i.test(line))
  const rank = rankLine?.replace(/^Rank:\s*/i, '').trim()
  const gexpLines = cleanLines.filter(line => /^(?:Today|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}\s+\d{4}):\s*[\d,]+\s+Guild (?:Exp(?:erience)?)/i.test(line))
  const weeklyGexp = gexpLines.slice(0, 7).reduce((total, line) => {
    const match = line.match(/:\s*([\d,]+)\s+Guild (?:Exp(?:erience)?)/i)
    return total + (match ? Number(match[1].replaceAll(',', '')) : 0)
  }, 0)
  if (!rank || !gexpLines.length) return null
  return { rank, weeklyGexp }
}
function parseGuildList(lines) {
  const members = []
  for (const line of lines) {
    const clean = stripFormatting(line).replace(/^Guild\s*>\s*/i, '')
    const match = clean.match(/^(?:\[[^\]]+\]\s*)*([A-Za-z0-9_]{1,16})\s+\[(I|II|III|IV)\]$/i)
    if (!match) continue
    const rank = { I: 'Iron', II: 'Gold', III: 'Diamond', IV: 'Emerald' }[match[2].toUpperCase()]
    if (!members.some(member => member.username.toLowerCase() === match[1].toLowerCase())) {
      members.push({ username: match[1], rank })
    }
  }
  return members
}
function parseOnlineSystemMessage(text) {
  const clean = stripFormatting(text)
  const match = clean.match(/^(?:Guild|G)\s*>\s*(?:\[[^\]]+\]\s*)?([A-Za-z0-9_]{1,16}) (is now online|joined Hypixel|joined the server|joined|logged in|went offline|left Hypixel|left the server|left|logged out)[.!]?$/i)
  if (!match) return null
  return { username: match[1], online: /online|joined/i.test(match[2]) }
}
function detectGuildMembership(text) {
  const clean = stripFormatting(text)
  const match = clean.match(/^(?:Guild > )?(?:\[[^\]]+\] )?([A-Za-z0-9_]{1,16}) (?:joined|has joined) the guild\.?$/i)
  const leave = clean.match(/^(?:Guild > )?(?:\[[^\]]+\] )?([A-Za-z0-9_]{1,16}) (?:left|has left|was kicked from) the guild\.?$/i)
  if (match) return { username: match[1], joined: true }
  if (leave) return { username: leave[1], joined: false }
  return null
}
async function transition(db, table, key, value, now = Date.now()) {
  const existing = await db.get(`SELECT online FROM ${table} WHERE ${key} = $1`, [value?.username])
  if (existing && Boolean(existing.online) === Boolean(value.online)) return false
  await db.run(
    `INSERT INTO ${table}(${key}, online, changed_at) VALUES ($1, $2, $3)
     ON CONFLICT(${key}) DO UPDATE SET online = EXCLUDED.online, changed_at = EXCLUDED.changed_at`,
    [value.username, value.online ? 1 : 0, now]
  )
  return true
}
async function syncGuildMembers(db, members, now = Date.now()) {
  const previous = new Map((await db.all('SELECT uuid, username, joined_at FROM guild_members')).map(row => [row.uuid, row]))
  const current = new Map(members.map(m => [m.uuid.replaceAll('-', ''), m]))
  const joined = [], left = []
  for (const [uuid, member] of current) if (!previous.has(uuid)) joined.push(member)
  for (const [uuid, member] of previous) if (!current.has(uuid)) left.push(member)
  await db.run('DELETE FROM guild_members')
  for (const [uuid, member] of current) {
    await db.run(
      'INSERT INTO guild_members(uuid, username, joined_at) VALUES ($1, $2, $3)',
      [uuid, member.username, member.joinedAt || now]
    )
  }
  return { joined, left }
}
async function updateOnlineState(db, username, online, now = Date.now()) {
  const existing = await db.get('SELECT online FROM online_state WHERE LOWER(username) = LOWER($1)', [username])
  if (existing && Boolean(existing.online) === Boolean(online)) return false
  await db.run(
    `INSERT INTO online_state(username, online, changed_at) VALUES ($1, $2, $3)
     ON CONFLICT(username) DO UPDATE SET online = EXCLUDED.online, changed_at = EXCLUDED.changed_at`,
    [username, online ? 1 : 0, now]
  )
  return true
}
module.exports = { parseGuildChat, parseGuildChatPrefix, parseDirectMessage, parseGuildMemberData, parseGuildList, parseOnlineSystemMessage, detectGuildMembership, syncGuildMembers, updateOnlineState }
