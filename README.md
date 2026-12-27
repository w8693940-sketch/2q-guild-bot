# Hypixel guild bot

A small Node.js service that combines Mineflayer, Discord.js, the official Hypixel public API, SQLite, and an HTTP health endpoint. Run one instance for one Minecraft account and one Discord guild.

## Requirements

- Node.js 20 or newer (use the current Node LTS offered by Wispbyte)
- A Microsoft account that owns Minecraft Java Edition
- A Discord application and bot, with the **Server Members Intent** not required; enable **Message Content Intent** in the Discord developer portal for the chat bridge
- A Hypixel API key and a Hypixel guild UUID

Hypixel's public API provides player and guild snapshots. It does not provide an official live guild chat websocket, and guild member records do not include usernames. Membership changes are therefore detected by periodic API snapshots, then UUIDs are resolved before an announcement. The initial poll seeds the local snapshot without announcing the whole guild. Online/offline announcements are emitted only for explicit recognized system chat lines. `/top` and `!top` report unavailable because the public API has no general player leaderboard endpoint suitable for this bot. BedWars winstreak is shown as `Hidden` when the profile does not expose it. If the API omits another statistic, it is displayed as unavailable rather than inferred.

## Install locally

1. Copy `.env.example` to `.env` and fill in the values below. Keep `.env`, `auth/`, and `data/` private.
2. Install dependencies with `npm ci`.
3. Register Discord slash commands with `npm run register-commands`.
4. Start with `npm start`.
5. For standard login, open the printed Microsoft URL on any device and enter the printed device code. The password is never requested or logged. Mineflayer stores refresh credentials under `AUTH_CACHE_DIR`; persist this directory across restarts and restrict access to it. Alternatively, import a launcher token export with `npm run import-minecraft-token`; the prompt accepts a one-account export file or hidden one-line token entry. The token is written only to the local auth cache, never to `.env` or logs. Refresh-token imports can refresh after expiry; access-token-only imports work only until the access token expires, then need a new token or device-code sign-in.

The bot sends guild chat with Hypixel's `/gc` command, so the Minecraft account must already be in the configured guild and allowed to speak. Do not configure a public Discord channel for the bridge unless its members are trusted to send messages as the Minecraft account.

## Configuration

Set these in `.env`:

| Variable | Purpose |
| --- | --- |
| `DISCORD_TOKEN` | Discord bot token |
| `DISCORD_CLIENT_ID` | Discord application ID |
| `DISCORD_GUILD_ID` | Server where slash commands are registered |
| `DISCORD_CHANNEL_ID` | Channel bridged to guild chat |
| `DEBUG_CHANNEL_ID` | Discord channel for automatic promotion/demotion debug messages |
| `VERIFY_CHANNEL_ID` | Channel where the persistent account verification panel is posted |
| `GUILD_ROLE_COAL_ID`, `GUILD_ROLE_IRON_ID`, `GUILD_ROLE_DIAMOND_ID`, `GUILD_ROLE_RUBY_ID` | Discord role IDs assigned after matching a Hypixel guild rank; defaults are set for your server |
| `HYPIXEL_API_KEY` | Hypixel API key (sent only in the API-Key request header) |
| `URCHIN_API_KEY` | Urchin API key for `!tags [player]` lookups |
| `MINECRAFT_USERNAME` | Java account's in-game username |
| `MINECRAFT_AUTH_USERNAME` | Optional stable auth-cache identifier; for token imports, set this to the same value entered in the importer |
| `MINECRAFT_AUTH_TITLE` | Optional Microsoft OAuth client ID; overrides the value saved with an imported token |
| `MINECRAFT_AUTH_FLOW` | Optional auth flow (`msal` or `live`); overrides imported-token metadata |
| `MINECRAFT_ENABLED` | Set `false` to disable Minecraft |
| `MINECRAFT_LOBBY_ADS_ENABLED` | Set `false` to disable scheduled guild recruitment messages and lobby switching |
| `GUILD_ID` | Hypixel guild UUID (API membership snapshot) |
| `GUILD_ROLE_IRON_ID`, `GUILD_ROLE_GOLD_ID`, `GUILD_ROLE_DIAMOND_ID`, `GUILD_ROLE_EMERALD_ID` | Discord role IDs for guild ranks; roles can also be matched by name (Iron, Gold, Diamond, Emerald) |
| `PORT` | Health endpoint port, default `3000` |
| `DATABASE_URL` | Pooled Neon PostgreSQL connection string; preferred for app queries |
| `DATABASE_URL_UNPOOLED` | Direct Neon PostgreSQL connection string; used for migrations/admin tasks |
| `DATABASE_PATH` | Local SQLite fallback path, default `./data/bot.sqlite` |
| `AUTH_CACHE_DIR` | Temporary Mineflayer auth-cache directory, default `./auth` |
| `MINECRAFT_HOST` / `MINECRAFT_VERSION` | Server and protocol; defaults `mc.hypixel.net` and `1.8.9` |
| `COMMAND_COOLDOWN_MS` | General per-player cooldown, default 5000 |
| `COMPARE_COOLDOWN_MS` / `TOP_COOLDOWN_MS` | Special command cooldowns, defaults 10000 and 60000 |
| `STATS_CACHE_TTL_MS` | Player stat cache lifetime, default 60000 |
| `GUILD_POLL_INTERVAL_MS` | Membership snapshot interval, default 300000 |
| `MC_TO_DISCORD` / `DISCORD_TO_MC` | Independently enable each bridge direction |
| `ONLINE_JOIN_MESSAGE`, `ONLINE_LEAVE_MESSAGE` | Templates for recognized status messages; use `{player}` |
| `GUILD_JOIN_MESSAGE`, `GUILD_LEAVE_MESSAGE` | Templates for membership changes; use `{player}` |

The bot reads guild formatted chat lines (`Guild > Name: message`) and private messages (`From Name: message`), ignores its own commands, Discord bots, and mentions, and truncates bridge output to chat-safe lengths. Discord `/botstatus` is administrator-only. Keep slash commands in a private or trusted server because stat commands can consume API quota.

## Commands

In Minecraft guild chat or via a private message to the bot: `!bedwars [player]`, `!bw [player]`, `!1s [player]`, `!2s [player]`, `!3s [player]`, `!4s [player]`, `!4v4 [player]`, `!dbw [player]`, `!wbw [player]`, `!mbw [player]`, `!ybw [player]`, `!skywars [player]`, `!sw [player]`, `!duels [player]`, `!stats [player]`, `!level [player]`, `!nw [player]`, `!sb [player]`, `!ranks`, `!say <text or /command>`, `!promote`, `!gexp [player]`, `!forcepromote`, `!tags [player]`, `!compare player1 player2`, `!top bedwars|skywars`, `!help`. Leaving off the player uses the command sender. Player stats use Urchin's formatted display name, including rank prefixes such as `[MVP++]`, without Minecraft color codes. `!bedwars` also adds the player's Urchin tag code and reason when available. `!dbw`, `!wbw`, `!mbw`, and `!ybw` show Urchin daily, weekly, monthly, and yearly BedWars changes. `!nw` shows total and unsoulbound SkyBlock networth; `!sb` shows skill average, Catacombs XP, Slayer XP, and fairy souls. `!say` is available only to guild chat users with `[GM]` or `[S]` prefixes; `!say hi` sends `hi` to guild chat, while `!say /l bw` executes `/l bw`. `!promote` checks the command sender's `/g member` contribution history. `!forcepromote` is staff-only and checks every Iron, Gold, Diamond, and Emerald member through the Hypixel guild API. `!gexp [player]` shows the target's latest seven-day Guild EXP total. Automatic promotion/demotion scans run every 3 hours and space member checks one minute apart. Promotion thresholds are Iron 0, Gold 75k+, Diamond 125k+, and Emerald 250k+. Emerald below 250k, Diamond below 125k, and Gold below 75k are demoted automatically. Replies are kept compact; guild replies use `/gc`, while private-message replies use `/r`.

Discord slash commands: `/bedwars player`, `/skywars player`, `/duels player`, `/stats player`, `/level player`, `/tags player`, `/compare player1 player2`, `/top game`, `/g online`, `/themes`, `/help`, `/botstatus`, `/sync-ranks`, `/forceverify`, `/unverify`, `/reverify`. Administrator-only verification commands use `/forceverify discord minecraft`, `/unverify discord`, and `/reverify discord`. `/reverify` removes the user's current link and creates a new verification code. Slash replies are public; `/themes` stays private because it changes the caller's personal setting. Stat cards use the licensed Minecraft-inspired font in `fonts/`; BedWars uses an angled full-body skin, blurred original block-island backdrop, XP bar, player details, and a 3×4 stat grid. Fields unavailable in the Hypixel API are omitted from the card. The BedWars mode menu can only be used by the command author. Server boosters and staff can use `/themes` to select a persistent Midnight, Aurora, or Sunset card theme. API results are cached briefly to reduce requests. `/g online` asks the connected Minecraft account for `/g online` and formats the returned names in Discord.

Verification uses a one-time four-digit code instead of a Hypixel social-link check. Click the persistent **Verify account** button, then send the exact code in Hypixel guild chat or as a private message to the bot within five minutes. The bot links the sender's Minecraft UUID to that Discord user and assigns the configured role for the sender's current guild rank. No `GUILD_ID` or public Discord social link is required for this verification flow; the Minecraft chat message itself proves account ownership. A Minecraft account can be linked to only one Discord account at a time.

On Discord startup, the bot creates or updates the persistent verification panel in `VERIFY_CHANNEL_ID`, and synchronizes verified Discord users' guild rank roles with their current Hypixel guild rank. It repeats this sync every 30 minutes. The bot needs Manage Roles, and its highest role must sit above the configured guild rank roles.

## Neon and Render deployment

Set `DATABASE_URL` to the pooled Neon connection string. The app creates its PostgreSQL tables automatically and stores the Mineflayer authentication cache in Neon. `AUTH_CACHE_DIR` is only a temporary local working directory and does not need persistent storage. On Render, set `AUTH_CACHE_DIR=/tmp/auth`; on a local machine, keep the default `./auth`. Configure environment variables in the host panel rather than uploading `.env`. Allow outbound HTTPS to Microsoft, Mojang, Hypixel, Discord, and Neon.

`GET /health` returns connection state, API state, uptime, and process RSS. It does not return tokens or credentials.

To switch Minecraft accounts, stop the bot, run `npm run logout-minecraft` (or remove only the configured auth cache in the host file manager), change `MINECRAFT_USERNAME`, then start and complete device login or import that account's token again. This removes cached authentication, so confirm the auth directory path first.

Imported tokens must match the Microsoft OAuth client and flow used to issue them. In `live` flow, the importer validates and rotates a refresh token using the Xbox MBI scope expected by Mineflayer. In `msal` flow, it exchanges refresh tokens with `XboxLive.signin` and stores the resulting MSAL cache; the client must permit that scope. If a full export includes `client_id` and scope/flow metadata, the importer reads those values. For a raw token or export without that metadata, enter the actual issuing client ID and flow; the importer does not guess. Access-token-only imports are temporary and require an access token meant for Xbox sign-in. Some launcher exports use an unsupported client, scope, or token audience; if login fails, use the standard device-code login instead.

## Tests and operational notes

Run `npm test` for offline tests covering parsing, cooldowns, stat formatting, recognized system messages, and bridge formatting. These tests use no live Minecraft, Discord, or Hypixel credentials. Live connections require working credentials and account/server permissions.

SQLite stores stats cache rows, command usage, guild membership snapshots, online states, and a seed marker. It never stores Microsoft tokens. Hypixel raw API fields are normalized only when available; missing counters are rendered as zero and unavailable ratios as `—`.
#   2 q - g u i l d - b o t  
 