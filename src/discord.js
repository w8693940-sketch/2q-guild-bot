const crypto = require('node:crypto')
const { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, EmbedBuilder, AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, PermissionsBitField } = require('discord.js')
const logger = require('./logger')
const { discordToMinecraft, minecraftToDiscord, cleanChat } = require('./format')
const { createStatsCard, CARD_THEMES } = require('./stats-card')
const THEME_STAFF_ROLE_ID = '1585625753431838840'

const commandDefinitions = [
  ['bedwars', 'Show BedWars stats', true], ['skywars', 'Show SkyWars stats', true], ['duels', 'Show Duels stats', true], ['stats', 'Show a player overview', true], ['level', 'Show network and BedWars levels', true],
  ['compare', 'Compare two players', false], ['top', 'Show a leaderboard', false], ['tags', 'Show Urchin player tags', true], ['themes', 'Choose your stat card theme (boosters and staff)', false], ['help', 'Show command help', false], ['botstatus', 'Show service status', false]
]
function slashCommands() {
  const commands = commandDefinitions.map(([name, description, player]) => {
    const c = new SlashCommandBuilder().setName(name).setDescription(description)
    if (player) c.addStringOption(o => o.setName('player').setDescription('Minecraft username').setRequired(true).setMaxLength(16))
    if (name === 'compare') c.addStringOption(o => o.setName('player1').setDescription('First username').setRequired(true).setMaxLength(16)).addStringOption(o => o.setName('player2').setDescription('Second username').setRequired(true).setMaxLength(16))
    if (name === 'top') c.addStringOption(o => o.setName('game').setDescription('Game').setRequired(true).addChoices({ name: 'BedWars', value: 'bedwars' }, { name: 'SkyWars', value: 'skywars' }))
    return c.toJSON()
  })
  commands.push(new SlashCommandBuilder().setName('g').setDescription('Hypixel guild commands').addSubcommand(sub => sub.setName('online').setDescription('List members currently online in the Hypixel guild')).toJSON())
  commands.push(new SlashCommandBuilder().setName('sync-ranks').setDescription('Administrator: immediately sync verified Discord guild rank roles').toJSON())
  commands.push(new SlashCommandBuilder().setName('forceverify').setDescription('Administrator: link a Discord user to a Minecraft account')
    .addUserOption(option => option.setName('discord').setDescription('Discord user').setRequired(true))
    .addStringOption(option => option.setName('minecraft').setDescription('Minecraft username').setRequired(true).setMaxLength(16)).toJSON())
  commands.push(new SlashCommandBuilder().setName('unverify').setDescription('Administrator: remove a user verification')
    .addUserOption(option => option.setName('discord').setDescription('Discord user').setRequired(true)).toJSON())
  commands.push(new SlashCommandBuilder().setName('reverify').setDescription('Administrator: remove and re-open verification for a Discord user')
    .addUserOption(option => option.setName('discord').setDescription('Discord user').setRequired(true)).toJSON())
  return commands
}
async function registerCommands(config) {
  if (!config.discordToken || !config.discordClientId || !config.discordGuildId) throw new Error('Set DISCORD_TOKEN, DISCORD_CLIENT_ID and DISCORD_GUILD_ID first')
  const rest = new REST({ version: '10' }).setToken(config.discordToken)
  await rest.put(Routes.applicationGuildCommands(config.discordClientId, config.discordGuildId), { body: slashCommands() })
}
function createDiscord(config, { api, minecraft, status, db }) {
  if (!config.discordToken) return null
  const pendingVerificationCodes = new Map()
  const pendingVerificationUsers = new Map()
  const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] })
  client.once('clientReady', async () => {
    logger.info(`Discord connected as ${client.user.tag}`)
    try { await ensureVerifyPanel(client, config, db) } catch (error) { logger.warn('Could not ensure verification panel', error) }
    try { await client.syncGuildRanks() } catch (error) { logger.warn('Could not sync guild rank roles', error) }
    client.guildRankSyncTimer = setInterval(() => client.syncGuildRanks().catch(error => logger.warn('Guild rank role sync failed', error)), 30 * 60 * 1000)
    client.guildRankSyncTimer.unref?.()
  })
  client.on('error', error => logger.error('Discord client error', error))
  client.on('messageCreate', async message => {
    if (message.author.bot || message.channelId !== config.discordChannelId || !config.bridgeDiscordToMinecraft) return
    const text = cleanChat(message.content, 150)
    if (text) minecraft.sendGuild(discordToMinecraft(message.member?.displayName || message.author.username, text))
  })
  client.on('interactionCreate', async interaction => {
    try {
      if (interaction.isStringSelectMenu() && interaction.customId.startsWith('stats:mode:')) {
        const [, , ownerId, uuid] = interaction.customId.split(':')
        if (interaction.user.id !== ownerId) return interaction.reply({ content: 'Only the person who ran this stats command can change its mode.', ephemeral: true })
        await interaction.deferUpdate()
        const player = await api.getPlayer(uuid)
        return interaction.editReply(await statsPayload(player, 'bedwars', interaction.values[0], ownerId, await getUserTheme(db, ownerId)))
      }
      if (interaction.isStringSelectMenu() && interaction.customId.startsWith('themes:select:')) {
        const ownerId = interaction.customId.split(':')[2]
        if (interaction.user.id !== ownerId) return interaction.reply({ content: 'Only the person who opened this theme menu can change it.', ephemeral: true })
        if (!await canUseThemes(interaction)) return interaction.update({ content: 'Stat card themes are available to server boosters and staff.', embeds: [], components: [] })
        const theme = interaction.values[0]
        if (!CARD_THEMES[theme]) return interaction.reply({ content: 'That theme is not available.', ephemeral: true })
        await db.run(
          `INSERT INTO settings(key, value) VALUES ($1, $2)
           ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value`,
          [`stats_theme:${ownerId}`, theme]
        )
        return interaction.update(themeMenuPayload(ownerId, theme, `saved **${CARD_THEMES[theme].label}**. your future stat cards will use it.`))
      }
      if (interaction.isButton() && interaction.customId === 'guild-verify:open') {
        if (!interaction.inGuild() || !interaction.guildId) return interaction.reply({ content: 'Use this verification button inside the Discord server.', ephemeral: true })
        const code = issueVerificationCode(interaction.user.id, interaction.guildId, interaction, pendingVerificationCodes, pendingVerificationUsers)
        return interaction.reply({ content: `your 4-digit verification code is **${code}**. send that exact code in Hypixel guild chat or as a private message to the bot within 5 minutes. the bot will link the minecraft account that sends it and assign its guild rank role.`, ephemeral: true })
      }
      if (!interaction.isChatInputCommand()) return
      const name = interaction.commandName
      const ephemeral = name === 'themes'
      await interaction.deferReply({ ephemeral })
      if (name === 'g') {
        if (interaction.options.getSubcommand() !== 'online') return interaction.editReply('Unknown guild command.')
        if (!minecraft?.requestGuildOnline) return interaction.editReply('Minecraft integration is disabled.')
        const players = await minecraft.requestGuildOnline([config.minecraftUsername, interaction.client.user?.username])
        return interaction.editReply({ embeds: [new EmbedBuilder().setColor(0x43d9a3).setTitle(`guild online · ${players.length}`).setDescription(players.join('  •  ') || 'No guild members are online.')], allowedMentions: { parse: [] } })
      }
      if (name === 'help') return interaction.editReply('Commands: /bedwars, /skywars, /duels, /stats, /level, /tags, /g online, /compare, /top, /themes (boosters and staff), /botstatus. Verify with the button in the verification channel.')
      if (name === 'sync-ranks') {
        if (!interaction.memberPermissions?.has('Administrator')) return interaction.editReply('Administrator permission required.')
        await interaction.editReply('Syncing guild rank roles...')
        await client.syncGuildRanks()
        return interaction.editReply('Guild rank roles synced.')
      }
      if (name === 'forceverify') {
        if (!interaction.memberPermissions?.has('Administrator')) return interaction.editReply('Administrator permission required.')
        const discordUser = interaction.options.getUser('discord')
        const minecraftName = interaction.options.getString('minecraft')
        const profile = await api.getVerificationData(minecraftName)
        await db.run(
          `INSERT INTO verified_accounts(discord_user_id, minecraft_uuid, minecraft_username, verified_at)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT(discord_user_id) DO UPDATE SET minecraft_uuid = excluded.minecraft_uuid, minecraft_username = excluded.minecraft_username, verified_at = excluded.verified_at`,
          [discordUser.id, profile.uuid, profile.username, Date.now()]
        )
        await assignGuildRankRole(client, interaction.guildId, discordUser.id, profile.guildRank, config)
        return interaction.editReply(`Force-verified **${discordUser.tag}** as **${profile.username}** (${profile.guildRank || 'no guild rank'}).`)
      }
      if (name === 'unverify') {
        if (!interaction.memberPermissions?.has('Administrator')) return interaction.editReply('Administrator permission required.')
        const discordUser = interaction.options.getUser('discord')
        await db.run('DELETE FROM verified_accounts WHERE discord_user_id = $1', [discordUser.id])
        const guild = await interaction.guild.fetch()
        const member = await guild.members.fetch(discordUser.id)
        const rankRoleIds = Object.values(config.guildRankRoleIds).filter(Boolean)
        const removeIds = rankRoleIds.filter(id => member.roles.cache.has(id))
        if (removeIds.length) await member.roles.remove(removeIds, 'Administrator unverify')
        return interaction.editReply(`Removed verification for **${discordUser.tag}**.`)
      }
      if (name === 'reverify') {
        if (!interaction.memberPermissions?.has('Administrator')) return interaction.editReply('Administrator permission required.')
        const discordUser = interaction.options.getUser('discord')
        await db.run('DELETE FROM verified_accounts WHERE discord_user_id = $1', [discordUser.id])
        const code = issueVerificationCode(discordUser.id, interaction.guildId, interaction, pendingVerificationCodes, pendingVerificationUsers)
        return interaction.editReply(`Re-verification started for **${discordUser.tag}**. Verification code: **${code}**`)
      }
      if (name === 'botstatus') {
        if (!interaction.memberPermissions?.has('Administrator')) return interaction.editReply('Administrator permission required.')
        const s = status()
        return interaction.editReply({ embeds: [new EmbedBuilder().setColor(0x55cc88).setTitle('Guild bot status').addFields(Object.entries(s).map(([k, v]) => ({ name: k, value: String(v), inline: true }))).setTimestamp()] })
      }
      if (name === 'themes') {
        if (!await canUseThemes(interaction)) return interaction.editReply('Stat card themes are available to server boosters and staff.')
        const currentTheme = await getUserTheme(db, interaction.user.id)
        return interaction.editReply(themeMenuPayload(interaction.user.id, currentTheme))
      }
      if (name === 'top') return interaction.editReply('Leaderboards are not available through the official Hypixel public API.')
      if (name === 'tags') {
        if (!api.urchin) return interaction.editReply('Urchin tag lookup is not configured.')
        const player = interaction.options.getString('player')
        return interaction.editReply(api.urchin.formatTags(await api.urchin.getTags(player)))
      }
      if (name === 'compare') {
        const [a, b] = await Promise.all([api.getPlayer(interaction.options.getString('player1')), api.getPlayer(interaction.options.getString('player2'))])
        return interaction.editReply({ embeds: [new EmbedBuilder().setTitle('Player comparison').setColor(0x55cc88).setDescription(`${a.username}: BW FKDR ${a.bedwars.fkdr?.toFixed(2) ?? '—'}, SW wins ${a.skywars.wins}, Duels wins ${a.duels.wins}\n${b.username}: BW FKDR ${b.bedwars.fkdr?.toFixed(2) ?? '—'}, SW wins ${b.skywars.wins}, Duels wins ${b.duels.wins}`)] })
      }
      const game = name === 'level' ? 'stats' : name
      const player = await api.getPlayer(interaction.options.getString('player'))
      if (game === 'bedwars' && !player.bedwars.available) return interaction.editReply(`${player.username} has no BedWars stats yet.`)
      return interaction.editReply(await statsPayload(player, game, 'overall', interaction.user.id, await getUserTheme(db, interaction.user.id)))
    } catch (error) {
      const message = friendlyStatsError(error)
      if (interaction.deferred || interaction.replied) return interaction.editReply(message)
      return interaction.reply({ content: message, ephemeral: interaction.commandName === 'themes' })
    }
  })
  client.bridgeGuildMessage = async ({ username, message, prefix }) => {
    if (!config.bridgeMinecraftToDiscord || !config.discordChannelId) return
    const channel = await client.channels.fetch(config.discordChannelId).catch(() => null)
    if (channel?.isTextBased()) await channel.send({ content: minecraftToDiscord(username, message, prefix), allowedMentions: { parse: [] } }).catch(error => logger.warn('Discord bridge send failed', error))
  }
  client.handleGuildChat = async message => {
    const consumed = await handleVerificationMessage({ ...message, api, config, db, client, pendingVerificationCodes, pendingVerificationUsers })
    if (consumed) return true
    await client.bridgeGuildMessage(message)
    return false
  }
  client.handleDirectMessage = message => handleVerificationMessage({ ...message, api, config, db, client, pendingVerificationCodes, pendingVerificationUsers })
  client.syncGuildRanks = () => syncVerifiedGuildRanks({ client, api, db, config })
  const debugMessageCooldowns = new Map()
  client.sendDebugMessage = async content => {
    if (!config.debugChannelId) return false
    const key = String(content)
    const until = debugMessageCooldowns.get(key) || 0
    if (Date.now() < until) return false
    debugMessageCooldowns.set(key, Date.now() + 10 * 60 * 1000)
    const channel = await client.channels.fetch(config.debugChannelId).catch(() => null)
    if (!channel?.isTextBased()) return false
    await channel.send({ content: cleanChat(content, 1900), allowedMentions: { parse: [] } })
    return true
  }
  return client
}

async function statsPayload(player, game, mode, ownerId, theme = 'midnight') {
  const card = await createStatsCard(player, game, mode, theme)
  const files = [new AttachmentBuilder(card, { name: 'hypixel-stats.png' })]
  if (game !== 'bedwars') return { files }
  const modeNames = { overall: 'Overall', solos: 'Solos', doubles: 'Doubles', threes: '3s', fours: '4s' }
  const modeMenu = new StringSelectMenuBuilder()
    .setCustomId(`stats:mode:${ownerId}:${player.uuid}`)
    .setPlaceholder('Choose a BedWars mode')
    .addOptions(Object.entries(modeNames).map(([value, label]) => ({ label, value, default: value === mode })))
  return { files, components: [new ActionRowBuilder().addComponents(modeMenu)] }
}

async function getUserTheme(db, userId) {
  const value = (await db?.get('SELECT value FROM settings WHERE key = $1', [`stats_theme:${userId}`]))?.value
  return CARD_THEMES[value] ? value : 'midnight'
}

async function canUseThemes(interaction) {
  if (!interaction.inGuild() || !interaction.guildId) return false
  try {
    const guild = interaction.guild || await interaction.client.guilds.fetch(interaction.guildId)
    const member = await guild.members.fetch(interaction.user.id)
    return Boolean(member.roles.cache.has(THEME_STAFF_ROLE_ID) || member.premiumSince || (guild.premiumSubscriberRole && member.roles.cache.has(guild.premiumSubscriberRole.id)))
  } catch (error) {
    logger.warn(`Could not check booster status for Discord user ${interaction.user.id}`, error)
    return false
  }
}

function themeMenuPayload(ownerId, selected, status) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`themes:select:${ownerId}`)
    .setPlaceholder('Choose your stat card theme')
    .addOptions(Object.entries(CARD_THEMES).map(([value, theme]) => ({ label: theme.label, value, default: value === selected })))
  const embed = new EmbedBuilder()
    .setColor(0x9bafea)
    .setTitle('your stat card theme')
    .setDescription(`${status ? `${status}\n\n` : ''}choose a look for your future BedWars, SkyWars, Duels, and overview cards. this is a server booster perk.`)
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)] }
}

function friendlyStatsError(error) {
  const message = String(error?.message || '')
  if (/was not found|no hypixel profile/i.test(message)) return 'I could not find that Minecraft player. Check the username and try again.'
  if (/rate limit|429/i.test(message)) return 'Hypixel is rate-limiting requests right now. Please wait a little and try again.'
  if (/api key is not configured/i.test(message)) return 'The Hypixel API key is not configured on the bot.'
  if (/fetch failed|network|timed out|timeout/i.test(message)) return 'Hypixel or Mojang is temporarily unavailable. Please try again in a moment.'
  return `Could not load those stats: ${message || 'unknown error'}`
}

async function ensureVerifyPanel(client, config, db) {
  if (!config.verifyChannelId || !db) return
  const channel = await client.channels.fetch(config.verifyChannelId).catch(() => null)
  if (!channel?.isTextBased()) throw new Error('Verification channel is missing or not text based')
  const key = `verify_panel_v2:${config.verifyChannelId}`
  const legacyKey = `verify_panel:${config.verifyChannelId}`
  const oldId = (await db.get('SELECT value FROM settings WHERE key = $1', [legacyKey]))?.value
  const panelId = (await db.get('SELECT value FROM settings WHERE key = $1', [key]))?.value
  const embed = new EmbedBuilder()
    .setColor(0x54d6a5)
    .setTitle('verify your hypixel guild account')
    .setDescription('Click **Verify account** to get a 4-digit code. Send that exact code in Hypixel guild chat or as a private message to the bot within 5 minutes. The bot links the Minecraft account that sends it and assigns the matching guild rank role.')
    .setFooter({ text: 'No Hypixel Discord social link is needed. Codes work once and expire after 5 minutes.' })
  const button = new ButtonBuilder().setCustomId('guild-verify:open').setLabel('Verify account').setEmoji('✅').setStyle(ButtonStyle.Success)
  const components = [new ActionRowBuilder().addComponents(button)]
  if (panelId) {
    const panel = await channel.messages.fetch(panelId).catch(() => null)
    if (panel) {
      await panel.edit({ embeds: [embed], components })
      return
    }
  }
  const message = await channel.send({ embeds: [embed], components })
  await db.run(
    `INSERT INTO settings(key, value) VALUES ($1, $2)
     ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value`,
    [key, message.id]
  )
  if (oldId && oldId !== message.id) {
    const oldPanel = await channel.messages.fetch(oldId).catch(() => null)
    if (oldPanel) {
      await oldPanel.edit({
        embeds: [new EmbedBuilder().setColor(0x747f8d).setTitle('verification panel moved').setDescription('Use the newer verification panel posted below to link your account.')],
        components: []
      }).catch(error => logger.warn('Could not retire the previous verification panel', error))
    }
  }
}

function issueVerificationCode(userId, guildId, interaction, byCode, byUser) {
  const oldCode = byUser.get(userId)
  if (oldCode) removeVerificationCode(oldCode, byCode, byUser)
  let code
  do {
    code = String(crypto.randomInt(10000)).padStart(4, '0')
  } while (byCode.has(code))
  const pending = { code, userId, guildId, interaction, expiresAt: Date.now() + 5 * 60 * 1000, timer: null }
  pending.timer = setTimeout(() => {
    if (byCode.get(code) !== pending) return
    removeVerificationCode(code, byCode, byUser)
    interaction.editReply({ content: 'your verification code expired. click **Verify account** to get a new one.' }).catch(() => {})
  }, 5 * 60 * 1000)
  pending.timer.unref?.()
  byCode.set(code, pending)
  byUser.set(userId, code)
  return code
}

function removeVerificationCode(code, byCode, byUser) {
  const pending = byCode.get(code)
  if (!pending) return null
  clearTimeout(pending.timer)
  byCode.delete(code)
  if (byUser.get(pending.userId) === code) byUser.delete(pending.userId)
  return pending
}

async function handleVerificationMessage({ username, message, api, config, db, client, pendingVerificationCodes, pendingVerificationUsers }) {
  const code = String(message || '').trim().toUpperCase()
  const pending = pendingVerificationCodes.get(code)
  if (!pending || pending.expiresAt <= Date.now()) return false
  removeVerificationCode(code, pendingVerificationCodes, pendingVerificationUsers)
  try {
    const profile = await api.getVerificationData(username)
    const existing = await db.get('SELECT discord_user_id FROM verified_accounts WHERE minecraft_uuid = $1', [profile.uuid])
    if (existing && existing.discord_user_id !== pending.userId) {
      await updateVerificationReply(pending.interaction, `**${profile.username}** is already linked to another Discord account. Ask a server admin to resolve that link.`)
      return true
    }
    try {
      await db.run(
        `INSERT INTO verified_accounts(discord_user_id, minecraft_uuid, minecraft_username, verified_at)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT(discord_user_id) DO UPDATE SET minecraft_uuid = excluded.minecraft_uuid, minecraft_username = excluded.minecraft_username, verified_at = excluded.verified_at`,
        [pending.userId, profile.uuid, profile.username, Date.now()]
      )
    } catch (error) {
      if (error.code === '23505' || /unique constraint/i.test(String(error.message))) {
        await updateVerificationReply(pending.interaction, 'That Minecraft account is already linked to another Discord account. Ask a server admin to resolve that link.')
        return true
      }
      throw error
    }

    const roleResult = await assignGuildRankRole(client, pending.guildId, pending.userId, profile.guildRank, config)
    const suffix = roleResult ? ` ${roleResult}` : ` Your **${profile.guildRank}** guild role is assigned.`
    await updateVerificationReply(pending.interaction, `linked **${profile.username}** to your Discord account.${suffix}`)
    logger.info(`Verified Discord user ${pending.userId} through Minecraft chat as ${profile.username} (${profile.uuid})`)
  } catch (error) {
    logger.warn(`Minecraft verification failed for Discord user ${pending.userId}`, error)
    const detail = /was not found|no hypixel profile/i.test(String(error.message))
      ? 'I could not find that Minecraft profile.'
      : /rate limit|429/i.test(String(error.message))
        ? 'Hypixel is rate-limiting requests right now.'
        : 'The profile lookup failed temporarily.'
    await updateVerificationReply(pending.interaction, `${detail} click **Verify account** and try with a new code.`)
  }
  return true
}

async function assignGuildRankRole(client, guildId, userId, guildRank, config) {
  try {
    const guild = await client.guilds.fetch(guildId)
    const me = await guild.members.fetchMe()
    const member = await guild.members.fetch(userId)
    const rankRoleNames = ['iron', 'gold', 'diamond', 'emerald']
    const mappedRoleIds = [...new Set([
      ...Object.values(config.guildRankRoleIds).filter(Boolean),
      ...rankRoleNames.map(name => guild.roles.cache.find(role => role.name.trim().toLowerCase() === name)?.id).filter(Boolean)
    ])]
    if (!guildRank) {
      const removeIds = mappedRoleIds.filter(id => member.roles.cache.has(id))
      if (removeIds.length) await member.roles.remove(removeIds, 'Minecraft guild rank synchronization')
      return ''
    }
    const rankKey = String(guildRank).trim().toLowerCase()
    const configuredRoleId = config.guildRankRoleIds[rankKey]
    const role = configuredRoleId ? await guild.roles.fetch(configuredRoleId) : guild.roles.cache.find(role => role.name.trim().toLowerCase() === rankKey)
    const roleId = role?.id
    if (!roleId || !role) return `The account is linked, but no Discord role is configured or named **${guildRank}**.`
    if (!me.permissions.has(PermissionsBitField.Flags.ManageRoles) || me.roles.highest.comparePositionTo(role) <= 0) return 'The account is linked, but the bot needs **Manage Roles** and its top role must be above the guild rank roles.'
    const removeIds = mappedRoleIds.filter(id => id && id !== roleId && member.roles.cache.has(id))
    if (removeIds.length) await member.roles.remove(removeIds, 'Minecraft guild-chat account verification')
    if (!member.roles.cache.has(roleId)) await member.roles.add(roleId, 'Minecraft guild-chat account verification')
    return ''
  } catch (error) {
    logger.warn(`Could not assign verified guild role ${guildRank} to Discord user ${userId}`, error)
    return `The account is linked, but I could not update the **${guildRank}** Discord role.`
  }
}

async function syncVerifiedGuildRanks({ client, api, db, config }) {
  const accounts = await db.all('SELECT discord_user_id, minecraft_username FROM verified_accounts')
  let guildId = config.guildId
  if (!guildId) {
    const profile = await api.getVerificationData(config.minecraftUsername)
    guildId = profile.guildId
  }
  if (!guildId) return
  api.guildId = guildId
  const guildResponse = await api.getGuild()
  const guildRanks = new Map((guildResponse.guild?.members || []).map(member => [
    String(member.uuid).replaceAll('-', '').toLowerCase(),
    member.rank
  ]))
  const debugChannel = config.rankSyncDebugChannelId
    ? await client.channels.fetch(config.rankSyncDebugChannelId).catch(() => null)
    : null
  if (debugChannel?.isTextBased()) {
    await debugChannel.send({ content: `Rank sync started — ${accounts.length} verified account(s)`, allowedMentions: { parse: [] } })
  }
  for (const account of accounts) {
    try {
      const resolved = await api.resolveUuid(account.minecraft_username)
      const rank = guildRanks.get(resolved.uuid.toLowerCase())
      let discordName = `<@${account.discord_user_id}>`
      try {
        const guild = await client.guilds.fetch(config.discordGuildId)
        discordName = (await guild.members.fetch(account.discord_user_id)).displayName
      } catch {}
      await assignGuildRankRole(client, config.discordGuildId, account.discord_user_id, rank, config)
      if (debugChannel?.isTextBased()) {
        await debugChannel.send({ content: `${account.minecraft_username} — ${rank || 'No guild rank'} — Discord: ${discordName}`, allowedMentions: { parse: [] } })
      }
    } catch (error) {
      logger.warn(`Could not sync guild rank for Discord user ${account.discord_user_id}`, error)
      if (debugChannel?.isTextBased()) {
        await debugChannel.send({ content: `Sync error — ${account.minecraft_username} — ${error.message}`, allowedMentions: { parse: [] } })
      }
    }
  }
  if (debugChannel?.isTextBased()) {
    await debugChannel.send({ content: 'Rank sync complete', allowedMentions: { parse: [] } })
  }
}

async function updateVerificationReply(interaction, content) {
  try { await interaction.editReply({ content, components: [] }) }
  catch { await interaction.followUp({ content, ephemeral: true }).catch(() => {}) }
}

module.exports = { createDiscord, registerCommands, slashCommands }
