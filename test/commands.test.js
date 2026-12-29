const test = require('node:test')
const assert = require('node:assert/strict')
const { parseCommand, Cooldowns, executeCommand, isStaffPrefix, promotionPlan, promotionMessage } = require('../src/commands')
const { normalizePlayer, skywarsLevel } = require('../src/hypixel')
const { formatGame, discordToMinecraft, minecraftToDiscord } = require('../src/format')
const { parseGuildChat, parseGuildChatPrefix, parseDirectMessage, parseGuildMemberData, parseGuildList, parseOnlineSystemMessage, detectGuildMembership, updateOnlineState, syncGuildMembers } = require('../src/notifications')
const { MockMinecraftAdapter, MinecraftAdapter } = require('../src/minecraft')
const { UrchinApi } = require('../src/urchin')
const { openDatabase } = require('../src/db')
const { hydrateAuthCache, persistAuthCache } = require('../src/auth-cache-store')
const { getCardMetrics } = require('../src/stats-card')
const { extractAuthToken, writeAuthToken, exchangeLiveRefreshToken, readAuthTitle, readAuthSettings, buildMsalCache } = require('../src/minecraft-auth-cache')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

test('parses commands and aliases', () => {
  assert.deepEqual(parseCommand('!bw Ninja'), { command: 'bedwars', args: ['Ninja'] })
  assert.deepEqual(parseCommand('!1s Ninja'), { command: 'bedwars_solos', args: ['Ninja'] })
  assert.deepEqual(parseCommand('!4v4 Ninja'), { command: 'bedwars_fourVsFour', args: ['Ninja'] })
  assert.deepEqual(parseCommand('!dbw Ninja'), { command: 'bedwars_daily', args: ['Ninja'] })
  assert.deepEqual(parseCommand('!promote'), { command: 'promote', args: [] })
  assert.deepEqual(parseCommand('!gexp'), { command: 'gexp', args: [] })
  assert.deepEqual(parseCommand('!forcepromote'), { command: 'force_promote', args: [] })
  assert.deepEqual(parseCommand('!say /l bw'), { command: 'say', args: ['/l', 'bw'] })
  assert.equal(parseCommand('hello'), null)
})
test('recognizes guild staff and GM prefixes', () => {
  assert.equal(isStaffPrefix('[MVP++] [GM]'), true)
  assert.equal(isStaffPrefix('[S]'), true)
  assert.equal(isStaffPrefix('[MVP++]'), false)
})
test('plans sequential guild promotions from weekly GEXP', () => {
  assert.deepEqual(promotionPlan('Iron', 74999), [])
  assert.deepEqual(promotionPlan('Iron', 75000), ['Gold'])
  assert.deepEqual(promotionPlan('Iron', 125000), ['Gold', 'Diamond'])
  assert.deepEqual(promotionPlan('Gold', 250000), ['Diamond', 'Emerald'])
  assert.deepEqual(promotionPlan('Diamond', 250000), ['Emerald'])
  assert.deepEqual(promotionPlan('[I]', 150000), ['Gold', 'Diamond'])
  assert.equal(promotionMessage(['Diamond', 'Emerald'], 193888), 'Promoted to Emerald, Weekly GEXP: 193,888')
})
test('cooldowns are per player and command', () => {
  const c = new Cooldowns(5000)
  assert.equal(c.check('A', 'stats', 10000).allowed, true)
  assert.equal(c.check('A', 'stats', 12000).allowed, false)
  assert.equal(c.check('B', 'stats', 12000).allowed, true)
})
test('normalizes official raw statistics and formats compact responses', () => {
  const player = normalizePlayer({ uuid: 'abc', displayname: 'Ninja', packageRank: 'MVP_PLUS', networkExp: 100000, stats: { Bedwars: { Experience: 7000, wins_bedwars: 2, losses_bedwars: 1, final_kills_bedwars: 8, final_deaths_bedwars: 4, beds_broken_bedwars: 3 }, SkyWars: { wins: 9 }, Duels: { wins: 5 } } }, { uuid: 'abc', username: 'Ninja' })
  assert.equal(player.rank, 'MVP+')
  assert.equal(formatGame(player, 'bedwars'), 'BedWars Ninja: ★4 | FKDR 2.00 | WLR 2.00 | Finals 8 | Wins 2')
})
test('formats SkyWars totals and BedWars mode commands', async () => {
  const player = normalizePlayer({
    uuid: 'abc', displayname: 'Ninja',
    stats: {
      SkyWars: { level: 10, wins: 9, losses: 3, kills: 12, deaths: 4 },
      Duels: {},
      Bedwars: {
        eight_one_wins_bedwars: 5, eight_one_losses_bedwars: 2,
        eight_one_final_kills_bedwars: 7, eight_one_final_deaths_bedwars: 1,
        two_four_wins_bedwars: 11, two_four_losses_bedwars: 4,
        two_four_final_kills_bedwars: 13, two_four_final_deaths_bedwars: 2
      }
    }
  }, { uuid: 'abc', username: 'Ninja' })
  assert.equal(formatGame(player, 'skywars'), 'SkyWars Ninja: ★10 | WLR 3.00 | K/D 3.00 | Kills 12 | Wins 9')
  assert.equal(formatGame(player, 'bedwars', 'solos'), 'BedWars 1s Ninja: FKDR 7.00 | WLR 2.50 | Finals 7 | Wins 5')
  assert.equal(formatGame(player, 'bedwars', 'fourVsFour'), 'BedWars 4v4 Ninja: FKDR 6.50 | WLR 2.75 | Finals 13 | Wins 11')
  const api = { getPlayer: async () => player }
  assert.equal(await executeCommand(parseCommand('!1s Ninja'), 'Sender', api), 'BedWars 1s Ninja: FKDR 7.00 | WLR 2.50 | Finals 7 | Wins 5')
})
test('calculates SkyWars stars from experience when level is missing', () => {
  assert.equal(skywarsLevel(15000), 12)
  assert.equal(skywarsLevel(1500000), 36)
  const player = normalizePlayer({
    uuid: 'abc',
    displayname: 'Ninja',
    stats: { SkyWars: { skywars_experience: 15000, wins: 9, losses: 3, kills: 12, deaths: 4 } }
  }, { uuid: 'abc', username: 'Ninja' })
  assert.equal(formatGame(player, 'skywars'), 'SkyWars Ninja: ★12 | WLR 3.00 | K/D 3.00 | Kills 12 | Wins 9')
})
test('prefers the live SkyWars level and shows ratios with zero deaths or losses', () => {
  const player = normalizePlayer({
    uuid: 'abc',
    displayname: 'sl6m',
    stats: { SkyWars: { level: 7.0, skywars_experience: 0, wins: 49, losses: 0, kills: 151, deaths: 0 } }
  }, { uuid: 'abc', username: 'sl6m' })
  assert.equal(formatGame(player, 'skywars'), 'SkyWars sl6m: ★7 | WLR 49.00 | K/D 151.00 | Kills 151 | Wins 49')
})
test('prefers SkyWars XP over an inconsistent live level field', () => {
  const player = normalizePlayer({
    uuid: 'abc',
    displayname: 'Fo',
    stats: { SkyWars: { level: 13, skywars_experience: 125000, wins: 342, losses: 3000, kills: 3986, deaths: 3265 } }
  }, { uuid: 'abc', username: 'Fo' })
  assert.equal(formatGame(player, 'skywars'), 'SkyWars Fo: ★18 | WLR 0.11 | K/D 1.22 | Kills 3,986 | Wins 342')
})
test('supports legacy SkyWars experience key names', () => {
  for (const key of ['experience', 'SkyWarsExperience', 'skywarsExperience']) {
    const player = normalizePlayer({
      uuid: 'abc',
      displayname: 'Fo',
      stats: { SkyWars: { level: 13, [key]: 125000 } }
    }, { uuid: 'abc', username: 'Fo' })
    assert.equal(formatGame(player, 'skywars'), 'SkyWars Fo: ★18 | WLR 0.00 | K/D 0.00 | Kills 0 | Wins 0')
  }
})
test('uses the API levelFormatted SkyWars star directly', () => {
  const player = normalizePlayer({
    uuid: 'abc',
    displayname: 'Espenode',
    stats: { SkyWars: { levelFormatted: '§b500✦', level: 46, skywars_experience: 0, wins: 114760, losses: 92548, kills: 575420, deaths: 95268 } }
  }, { uuid: 'abc', username: 'Espenode' })
  assert.equal(formatGame(player, 'skywars'), 'SkyWars Espenode: ★500 | WLR 1.24 | K/D 6.04 | Kills 575,420 | Wins 114,760')
})
test('does not turn decimal levelFormatted stars into huge levels', () => {
  const player = normalizePlayer({
    uuid: 'abc',
    displayname: 'DecimalStar',
    stats: { SkyWars: { levelFormatted: '§e18.5✫', level: 46, skywars_experience: 0 } }
  }, { uuid: 'abc', username: 'DecimalStar' })
  assert.equal(formatGame(player, 'skywars'), 'SkyWars DecimalStar: ★18 | WLR 0.00 | K/D 0.00 | Kills 0 | Wins 0')
})
test('BedWars card includes missing losses and final deaths as zero', () => {
  const player = normalizePlayer({
    uuid: 'abc', displayname: 'Ninja',
    stats: {
      Bedwars: {
        eight_one_wins_bedwars: 3,
        eight_one_final_kills_bedwars: 5
      }
    }
  }, { uuid: 'abc', username: 'Ninja' })
  const metrics = getCardMetrics(player, 'bedwars', 'solos')
  assert.equal(metrics.find(item => item.title === 'LOSSES').value, '0')
  assert.equal(metrics.find(item => item.title === 'FINAL DEATHS').value, '0')
})
test('adds Urchin tag code and reason to BedWars output', async () => {
  const player = normalizePlayer({
    uuid: 'abc', displayname: 'Snowykittie',
    stats: { Bedwars: { Experience: 7000, wins_bedwars: 2, losses_bedwars: 1, final_kills_bedwars: 8, final_deaths_bedwars: 4 } }
  }, { uuid: 'abc', username: 'Snowykittie' })
  const api = { getPlayer: async () => player }
  const urchin = {
    getTags: async () => ({ tags: [{ tag_type: 'blatant_cheater', reason: 'stasis, legit scaff, and more' }] }),
    formatBedwarsTag: result => {
      const tag = result.tags[0]
      return { suffix: '[BC]', detail: `Blatant Cheater: ${tag.reason}` }
    }
  }
  assert.equal(
    await executeCommand(parseCommand('!bedwars Snowykittie'), 'Sender', api, urchin),
    'BedWars Snowykittie [BC]: ★4 | FKDR 2.00 | WLR 2.00 | Finals 8 | Wins 2 | Urchin: Blatant Cheater: stasis, legit scaff, and more'
  )
})
test('uses Urchin rank prefix for all player stats commands', async () => {
  const player = normalizePlayer({
    uuid: 'abc', displayname: 'Ninja',
    stats: { Bedwars: { Experience: 7000, wins_bedwars: 2, losses_bedwars: 1, final_kills_bedwars: 8, final_deaths_bedwars: 4 }, SkyWars: { level: 10, wins: 9, losses: 3, kills: 12, deaths: 4 }, Duels: {} }
  }, { uuid: 'abc', username: 'Ninja' })
  const api = {
    getPlayer: async () => player,
    getSkyblockData: async () => ({ username: 'Ninja', networth: 100, unsoulboundNetworth: 50, skillAverage: 40, catacombsXp: 10, slayerXp: 20, fairySouls: 30 })
  }
  const urchin = {
    getTags: async () => ({ player: '[MVP++] Ninja', tags: [] }),
    formatBedwarsTag: () => null
  }
  assert.equal(await executeCommand(parseCommand('!bw Ninja'), 'Sender', api, urchin), 'BedWars [MVP++] Ninja: ★4 | FKDR 2.00 | WLR 2.00 | Finals 8 | Wins 2')
  assert.equal(await executeCommand(parseCommand('!sw Ninja'), 'Sender', api, urchin), 'SkyWars [MVP++] Ninja: ★10 | WLR 3.00 | K/D 3.00 | Kills 12 | Wins 9')
  assert.equal(await executeCommand(parseCommand('!nw Ninja'), 'Sender', api, urchin), 'Networth [MVP++] Ninja: NW 100 | Unsoulbound 50')
})
test('formats Urchin tag type and reason', () => {
  const urchin = new UrchinApi({ apiKey: 'test-key' })
  assert.deepEqual(
    urchin.formatBedwarsTag({ tags: [{ tag_type: 'closet_cheater', reason: 'aim assistance' }] }),
    { suffix: '[CC]', detail: 'Closet Cheater: aim assistance' }
  )
  assert.deepEqual(
    urchin.formatBedwarsTag({ tags: [{ tag_type: 'confirmed_cheater', reason: 'staff evidence' }] }),
    { suffix: '[CCC]', detail: 'Confirmed Cheater: staff evidence' }
  )
  assert.deepEqual(
    urchin.formatBedwarsTag({ tags: [{ tag_type: 'replays_needed', reason: 'review requested' }] }),
    { suffix: '[RN]', detail: 'Replays Needed: review requested' }
  )
})
test('formats Urchin daily BedWars session stats', async () => {
  const urchin = {
    getBedwarsPeriod: async (player, period) => {
      assert.equal(player, 'Ninja')
      assert.equal(period, 'daily')
      return { username: 'Ninja', wins: 8, losses: 4, finalKills: 12, finalDeaths: 3 }
    }
  }
  assert.equal(
    await executeCommand(parseCommand('!dbw Ninja'), 'Sender', {}, urchin),
    'Daily BedWars Ninja: FKDR 4.00 | WLR 2.00 | Finals 12 | Wins 8'
  )
})
test('extracts Urchin BedWars period delta counters', async () => {
  const urchin = new UrchinApi({
    apiKey: 'test-key',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        displayname: 'Ninja',
        delta: {
          stats: {
            Bedwars: {
              wins_bedwars: 8,
              losses_bedwars: { old: 0, new: 4 },
              final_kills_bedwars: 12,
              final_deaths_bedwars: { old: null, new: 3 }
            }
          }
        }
      })
    })
  })
  assert.deepEqual(
    await urchin.getBedwarsPeriod('Ninja', 'weekly'),
    { username: 'Ninja', wins: 8, losses: 4, finalKills: 12, finalDeaths: 3 }
  )
})
test('preserves Urchin rank prefix without Minecraft color codes', async () => {
  const urchin = new UrchinApi({
    apiKey: 'test-key',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        displayname: '§b[MVP§9++§b] Ninja',
        delta: { stats: { Bedwars: {} } }
      })
    })
  })
  assert.equal((await urchin.getBedwarsPeriod('Ninja', 'daily')).username, '[MVP++] Ninja')
})
test('formats Duels current winstreak, best winstreak, and wins', () => {
  const player = normalizePlayer({ uuid: 'abc', displayname: 'Ninja', stats: { Duels: { wins: 42, losses: 21, kills: 84, deaths: 42, current_winstreak: 3, best_overall_winstreak: 12, best_winstreak: 99 } } }, { uuid: 'abc', username: 'Ninja' })
  assert.equal(formatGame(player, 'duels'), 'Duels Ninja: WLR 2.00 | K/D 2.00 | CWS 3 | BWS 12 | Wins 42')
})
test('formats SkyBlock networth and stats commands', async () => {
  const api = {
    getSkyblockData: async () => ({
      username: 'Ninja', networth: 279241639435, unsoulboundNetworth: 206160969058,
      skillAverage: 54.32, catacombsXp: 956503462, slayerXp: 13700000, fairySouls: 267
    })
  }
  assert.equal(await executeCommand(parseCommand('!nw Ninja'), 'Sender', api), 'Networth Ninja: NW 279.24B | Unsoulbound 206.16B')
  assert.equal(await executeCommand(parseCommand('!sb Ninja'), 'Sender', api), 'SkyBlock Ninja: SA 54.32 | Cata XP 956.50M | Slayer XP 13.70M | Fairy Souls 267')
  assert.equal(await executeCommand(parseCommand('!ranks'), 'Sender', api), 'Guild ranks: Iron 0 GEXP, Gold 75k+, Diamond 125k+, Emerald 250k+')
})
test('detects guild chat and only explicit system status', () => {
  assert.deepEqual(parseGuildChat('Guild > Ninja: hello'), { username: 'Ninja', message: 'hello' })
  assert.deepEqual(parseGuildChat('Guild > [MVP++] Ninja: hello'), { username: 'Ninja', message: 'hello' })
  assert.deepEqual(parseGuildChat('Guild > [VIP] MoeDreamz [I]: bye stridency'), { username: 'MoeDreamz', message: 'bye stridency' })
  for (const marker of ['I', 'R', 'GM', 'S', 'D']) assert.deepEqual(parseGuildChat(`Guild > [VIP] MoeDreamz [${marker}]: hello`), { username: 'MoeDreamz', message: 'hello' })
  assert.equal(parseGuildChat('G > Ninja: hello'), null)
  assert.equal(parseOnlineSystemMessage('Guild > Ninja: hi'), null)
  assert.deepEqual(parseOnlineSystemMessage('Guild > Ninja is now online!'), { username: 'Ninja', online: true })
  assert.deepEqual(detectGuildMembership('Guild > Ninja joined the guild.'), { username: 'Ninja', joined: true })
})
test('includes GM and S suffixes in guild chat prefixes', () => {
  assert.equal(parseGuildChatPrefix('Guild > [MVP++] Ninja [GM]: !say hi'), '[MVP++] [GM]')
  assert.equal(parseGuildChatPrefix('Guild > [VIP] Ninja [S]: !say hi'), '[VIP] [S]')
  assert.equal(parseGuildChatPrefix('Guild > [VIP] Ninja [I]: !say hi'), '[VIP]')
})
test('parses guild member rank and seven-day GEXP', () => {
  assert.deepEqual(parseGuildMemberData([
    'Rank: Iron',
    'Guild Exp Contributions:',
    'Today: 10,000 Guild Experience',
    'Dec 24 2026: 20,000 Guild Experience',
    'Dec 23 2026: 30,000 Guild Experience',
    'Dec 22 2026: 40,000 Guild Experience',
    'Dec 21 2026: 50,000 Guild Experience',
    'Dec 20 2026: 60,000 Guild Experience',
    'Dec 19 2026: 70,000 Guild Experience',
    'Dec 18 2026: 80,000 Guild Experience'
  ]), { rank: 'Iron', weeklyGexp: 280000 })
})
test('parses guild list rank markers', () => {
  assert.deepEqual(parseGuildList([
    'Guild List',
    '[MVP++] snowflake52 [I]',
    '[VIP] Ninja [II]',
    '[MVP+] Moe [III]',
    '[MVP++] Alex [IV]'
  ]), [
    { username: 'snowflake52', rank: 'Iron' },
    { username: 'Ninja', rank: 'Gold' },
    { username: 'Moe', rank: 'Diamond' },
    { username: 'Alex', rank: 'Emerald' }
  ])
})
test('parses direct messages and routes commands through /r', async () => {
  assert.deepEqual(parseDirectMessage('From [MVP+] Ninja: !bw'), { username: 'Ninja', message: '!bw' })
  const adapter = new MinecraftAdapter({ minecraftUsername: 'GuildBot' }, {
    onCommand: async (parsed, sender, reply) => {
      assert.deepEqual(parsed, { command: 'bedwars', args: [] })
      assert.equal(sender, 'Ninja')
      reply('BedWars Ninja: ★5')
    }
  })
  adapter.connected = true
  adapter.bot = { chat: message => { adapter.lastChat = message } }
  await adapter.onMessage('From [MVP+] Ninja: !bw')
  assert.equal(adapter.lastChat, '/r BedWars Ninja: ★5')
})
test('routes direct messages through the verification handler', async () => {
  let handled = null
  const adapter = new MinecraftAdapter({ minecraftUsername: 'GuildBot' }, {
    onDirectMessage: message => { handled = message }
  })
  await adapter.onMessage('From Ninja: 1234')
  assert.deepEqual(handled, { username: 'Ninja', message: '1234' })
})
test('retries a duplicate chat message with a random suffix', async () => {
  const adapter = new MinecraftAdapter({ minecraftUsername: 'GuildBot' }, {})
  adapter.connected = true
  adapter.bot = { chat: message => { adapter.sentChat = message } }
  adapter.sendGuild('hello')
  await adapter.onMessage('You cannot say the same message twice!')
  assert.match(adapter.sentChat, /^\/gc hello [a-z]{7}$/)
})
test('formats bridge messages safely and mock adapter captures output', () => {
  assert.match(discordToMinecraft('User', '@everyone hi'), /＠everyone/)
  assert.match(minecraftToDiscord('Ninja', 'hello'), /Ninja \(Minecraft\)/)
  const adapter = new MockMinecraftAdapter(); adapter.sendGuild('ok'); assert.deepEqual(adapter.sent, ['ok'])
})
test('minecraft bridge ignores its own echoed guild message', async () => {
  let bridged = 0
  const adapter = new MinecraftAdapter({ minecraftUsername: 'GuildBot' }, { onGuildChat: () => bridged++ })
  await adapter.onMessage('Guild > GuildBot: [Discord] Someone: hello')
  await adapter.onMessage('Guild > Ninja: hello')
  assert.equal(bridged, 1)
})
test('minecraft sends replies through /gc', () => {
  const adapter = new MinecraftAdapter({ minecraftUsername: 'GuildBot' }, {})
  adapter.connected = true
  adapter.bot = { chat: message => { adapter.lastChat = message } }
  assert.equal(adapter.sendGuild('BedWars Ninja: ★5 | FKDR 3.00 | WLR 2.00'), true)
  assert.equal(adapter.lastChat, '/gc BedWars Ninja: ★5 | FKDR 3.00 | WLR 2.00')
})
test('minecraft passes guild rank prefix to staff commands', async () => {
  let receivedPrefix = null
  const adapter = new MinecraftAdapter({ minecraftUsername: 'GuildBot' }, {
    onCommand: async (parsed, sender, reply, prefix) => {
      assert.equal(parsed.command, 'say')
      assert.equal(sender, 'Ninja')
      receivedPrefix = prefix
    }
  })
  await adapter.onMessage('Guild > [MVP++] [GM] Ninja: !say hi')
  assert.equal(receivedPrefix, '[MVP++] [GM]')
})
test('minecraft executes staff slash commands', () => {
  const adapter = new MinecraftAdapter({ minecraftUsername: 'GuildBot' }, {})
  adapter.connected = true
  adapter.bot = { chat: message => { adapter.lastChat = message } }
  assert.equal(adapter.sendCommand('/l bw'), true)
  assert.equal(adapter.lastChat, '/l bw')
})
test('minecraft lobby advertisements can be disabled', () => {
  const adapter = new MinecraftAdapter({ minecraftUsername: 'GuildBot', minecraftLobbyAdsEnabled: false }, {})
  adapter.connected = true
  adapter.bot = { chat: () => { throw new Error('lobby advertisement command was sent') } }
  adapter.startLobbyAdLoop()
  assert.equal(adapter.lobbyAdInterval, null)
  assert.equal(adapter.lobbyAdTimeout, null)
})
test('sqlite state suppresses duplicate presence and finds membership changes', async () => {
  const db = openDatabase(':memory:')
  await db.initialize()
  assert.equal(await updateOnlineState(db, 'Ninja', true, 1), true)
  assert.equal(await updateOnlineState(db, 'ninja', true, 2), false)
  assert.equal(await updateOnlineState(db, 'Ninja', false, 3), true)
  assert.equal((await syncGuildMembers(db, [{ uuid: 'abc', username: 'Ninja' }], 10)).joined.length, 1)
  assert.equal((await syncGuildMembers(db, [{ uuid: 'abc', username: 'Ninja' }], 11)).joined.length, 0)
  assert.equal((await syncGuildMembers(db, [], 12)).left.length, 1)
  db.close()
})
test('Hypixel player cache prevents repeated profile requests', async () => {
  const db = openDatabase(':memory:')
  await db.initialize()
  let profileCalls = 0
  const fetchImpl = async url => {
    if (String(url).includes('api.mojang.com')) return { ok: true, status: 200, json: async () => ({ id: '0123456789abcdef0123456789abcdef', name: 'Ninja' }) }
    profileCalls++
    return { ok: true, status: 200, json: async () => ({ success: true, player: { uuid: '0123456789abcdef0123456789abcdef', displayname: 'Ninja', stats: {} } }) }
  }
  const { HypixelApi } = require('../src/hypixel')
  const api = new HypixelApi({ apiKey: 'test-key', db, fetchImpl })
  await api.getPlayer('Ninja'); await api.getPlayer('Ninja')
  assert.equal(profileCalls, 1)
  db.close()
})
test('auth cache round-trips through the database', async () => {
  const db = openDatabase(':memory:')
  await db.initialize()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guild-auth-db-test-'))
  const username = 'Ninja'
  const hash = require('../src/minecraft-auth-cache').accountHash(username)
  fs.writeFileSync(path.join(dir, `${hash}_auth-cache.json`), JSON.stringify({ authTitle: 'client', flow: 'live' }))
  fs.writeFileSync(path.join(dir, `${hash}_live-cache.json`), JSON.stringify({ token: { refresh_token: 'secret' } }))
  assert.equal(await persistAuthCache(db, dir, username), true)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  assert.equal(await hydrateAuthCache(db, dir, username), true)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, `${hash}_auth-cache.json`), 'utf8')), { authTitle: 'client', flow: 'live' })
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, `${hash}_live-cache.json`), 'utf8')), { token: { refresh_token: 'secret' } })
  fs.rmSync(dir, { recursive: true, force: true })
  db.close()
})
test('token imports recognize launcher JSON and create Mineflayer cache entries', () => {
  const parsed = extractAuthToken(JSON.stringify({ accounts: [{ email: 'account@example.test', clientId: 'launcher-client', tokens: { refresh_token: 'fake-refresh-token-for-test-only' } }] }), 'account@example.test')
  assert.equal(parsed.token, 'fake-refresh-token-for-test-only')
  assert.equal(parsed.tokenType, 'refresh')
  assert.equal(parsed.authTitle, 'launcher-client')
  assert.equal(parsed.authFlow, null)
})
test('access-token-only exports import as temporary auth cache entries', () => {
  const parsed = extractAuthToken(JSON.stringify({ username: 'Ninja', client_id: 'launcher-client', expires_in: 3600, access_token: 'fake-access-token-for-test-only' }), 'Ninja')
  assert.equal(parsed.tokenType, 'access')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guild-access-test-'))
  try {
    const saved = writeAuthToken({ cacheDir: dir, username: 'Ninja', token: parsed.token, tokenType: parsed.tokenType, expiresInMs: parsed.expiresIn, authTitle: parsed.authTitle })
    const cache = JSON.parse(fs.readFileSync(saved.tokenPath, 'utf8'))
    assert.equal(cache.token.access_token, 'fake-access-token-for-test-only')
    assert.equal(cache.token.refresh_token, 'fake-access-token-for-test-only')
    assert.equal(cache.token.expires_in, 3600000)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
test('live refresh-token import exchanges and stores rotated Microsoft credentials', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guild-live-refresh-test-'))
  let form
  try {
    const saved = await exchangeLiveRefreshToken({ cacheDir: dir, username: 'Ninja', refreshToken: 'fake-refresh-token', authTitle: 'minecraft-client', fetchImpl: async (url, options) => {
      assert.match(url, /login\.live\.com\/oauth20_token/)
      form = new URLSearchParams(options.body)
      return { ok: true, status: 200, json: async () => ({ access_token: 'new-access', refresh_token: 'rotated-refresh', expires_in: 3600, token_type: 'bearer' }) }
    } })
    const cache = JSON.parse(fs.readFileSync(saved.tokenPath, 'utf8'))
    assert.equal(form.get('client_id'), 'minecraft-client')
    assert.equal(form.get('scope'), 'service::user.auth.xboxlive.com::MBI_SSL')
    assert.equal(cache.token.refresh_token, 'rotated-refresh')
    assert.equal(cache.token.expires_in, 3600000)
    assert.deepEqual(readAuthSettings(dir, 'Ninja'), { authTitle: 'minecraft-client', flow: 'live' })
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
test('msal-scoped exports select msal flow and produce the cache shape prismarine-auth reads', () => {
  const parsed = extractAuthToken(JSON.stringify({ client_id: 'launcher-client', scope: 'XboxLive.signin XboxLive.offline_access', refresh_token: 'fake-refresh-token-for-test-only' }))
  assert.equal(parsed.authFlow, 'msal')
  const cache = buildMsalCache({ token: 'fake-access-token', tokenType: 'access', authTitle: 'launcher-client', expiresInMs: 3600000 })
  assert.equal(Object.values(cache.AccessToken)[0].client_id, 'launcher-client')
  assert.equal(Object.values(cache.RefreshToken)[0].secret, 'fake-access-token')
})
