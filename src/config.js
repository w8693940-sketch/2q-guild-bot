const path = require('node:path')

function bool(value, fallback = false) {
  if (value == null || value === '') return fallback
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase())
}

const config = {
  discordToken: process.env.DISCORD_TOKEN,
  discordClientId: process.env.DISCORD_CLIENT_ID,
  discordGuildId: process.env.DISCORD_GUILD_ID,
  discordChannelId: process.env.DISCORD_CHANNEL_ID,
  debugChannelId: process.env.DEBUG_CHANNEL_ID || '1586313804801773578',
  rankSyncDebugChannelId: process.env.RANK_SYNC_DEBUG_CHANNEL_ID || '1586739512023851140',
  verifyChannelId: process.env.VERIFY_CHANNEL_ID || '1585574039785570325',
  guildRankRoleIds: {
    iron: process.env.GUILD_ROLE_IRON_ID || '1585573751507001405',
    gold: process.env.GUILD_ROLE_GOLD_ID,
    diamond: process.env.GUILD_ROLE_DIAMOND_ID || '1585573739863744683',
    emerald: process.env.GUILD_ROLE_EMERALD_ID
  },
  hypixelApiKey: process.env.HYPIXEL_API_KEY,
  urchinApiKey: process.env.URCHIN_API_KEY,
  minecraftUsername: process.env.MINECRAFT_USERNAME,
  minecraftAuthUsername: process.env.MINECRAFT_AUTH_USERNAME,
  minecraftAuthTitle: process.env.MINECRAFT_AUTH_TITLE,
  minecraftAuthFlow: process.env.MINECRAFT_AUTH_FLOW,
  minecraftEnabled: bool(process.env.MINECRAFT_ENABLED, true),
  minecraftLobbyAdsEnabled: bool(process.env.MINECRAFT_LOBBY_ADS_ENABLED, true),
  guildId: process.env.GUILD_ID,
  port: Number(process.env.PORT || 3000),
  logLevel: process.env.LOG_LEVEL || 'info',
  databaseUrl: process.env.DATABASE_URL,
  databaseUrlUnpooled: process.env.DATABASE_URL_UNPOOLED,
  databasePath: path.resolve(process.env.DATABASE_PATH || './data/bot.sqlite'),
  authCacheDir: path.resolve(process.env.AUTH_CACHE_DIR || './auth'),
  minecraftHost: process.env.MINECRAFT_HOST || 'mc.hypixel.net',
  minecraftVersion: process.env.MINECRAFT_VERSION || '1.8.9',
  commandCooldownMs: Number(process.env.COMMAND_COOLDOWN_MS || 5000),
  compareCooldownMs: Number(process.env.COMPARE_COOLDOWN_MS || 10000),
  topCooldownMs: Number(process.env.TOP_COOLDOWN_MS || 60000),
  statsCacheTtlMs: Number(process.env.STATS_CACHE_TTL_MS || 60000),
  guildPollIntervalMs: Number(process.env.GUILD_POLL_INTERVAL_MS || 300000),
  bridgeMinecraftToDiscord: bool(process.env.MC_TO_DISCORD, true),
  bridgeDiscordToMinecraft: bool(process.env.DISCORD_TO_MC, true),
  messages: {
    onlineJoin: process.env.ONLINE_JOIN_MESSAGE || '{player} is now online! 🟢',
    onlineLeave: process.env.ONLINE_LEAVE_MESSAGE || '{player} went offline! 🔴',
    guildJoin: process.env.GUILD_JOIN_MESSAGE || 'Welcome to the guild, {player}! 🎉',
    guildLeave: process.env.GUILD_LEAVE_MESSAGE || 'Goodbye {player}! Thanks for being part of our guild! 👋'
  }
}

module.exports = config
