function cleanPlayerName(value) {
  return String(value || '')
    .replace(/§[0-9a-fk-or]/gi, '')
    .replace(/\u00a7x(?:\u00a7[0-9a-f]){6}/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

class UrchinApi {
  constructor({ apiKey, fetchImpl = fetch, baseUrl = 'https://api.urchin.gg' }) {
    this.apiKey = apiKey
    this.fetch = fetchImpl
    this.baseUrl = baseUrl.replace(/\/$/, '')
  }

  async getTags(player) {
    if (!this.apiKey) throw new Error('Urchin API key is not configured')
    const name = String(player || '').trim()
    if (!/^(?:[A-Za-z0-9_]{1,16}|[0-9a-f]{32}|[0-9a-f-]{36})$/i.test(name)) throw new Error('Enter a valid Minecraft username or UUID')
    const url = new URL(`${this.baseUrl}/v3/player/tags`)
    url.searchParams.set('player', name)
    const response = await this.fetch(url, {
      headers: { 'X-API-Key': this.apiKey, 'User-Agent': 'HypixelGuildBridge/1.0 (+https://urchin.gg/docs)' },
      signal: AbortSignal.timeout(10000)
    })
    if (response.status === 401) throw new Error('Urchin rejected the API key. Check URCHIN_API_KEY in the host settings.')
    if (response.status === 403) throw new Error('Urchin denied tag lookup for this API key.')
    if (response.status === 404) return { player: name, tags: [] }
    if (response.status === 429) throw new Error('Urchin rate limit reached; try again shortly.')
    if (!response.ok) throw new Error(`Urchin API returned HTTP ${response.status}`)
    const data = await response.json()
    const tags = Array.isArray(data) ? data : data.tags || data.player?.tags
    if (!Array.isArray(tags)) throw new Error('Urchin returned an unexpected tag response.')
    return { player: cleanPlayerName(data.displayname || data.username || data.player?.username || name), tags }
  }

  async getBedwarsPeriod(player, period) {
    if (!this.apiKey) throw new Error('Urchin API key is not configured')
    if (!['daily', 'weekly', 'monthly', 'yearly'].includes(period)) throw new Error('Invalid Urchin session period')
    const name = String(player || '').trim()
    if (!/^(?:[A-Za-z0-9_]{1,16}|[0-9a-f]{32}|[0-9a-f-]{36})$/i.test(name)) throw new Error('Enter a valid Minecraft username or UUID')
    const url = new URL(`${this.baseUrl}/v3/player/sessions/${period}`)
    url.searchParams.set('player', name)
    const response = await this.fetch(url, {
      headers: { 'X-API-Key': this.apiKey, 'User-Agent': 'HypixelGuildBridge/1.0 (+https://urchin.gg/docs)' },
      signal: AbortSignal.timeout(10000)
    })
    if (response.status === 401) throw new Error('Urchin rejected the API key. Check URCHIN_API_KEY in the host settings.')
    if (response.status === 403) throw new Error('Urchin denied session lookup for this API key.')
    if (response.status === 404) throw new Error(`No Urchin ${period} session found for ${name}`)
    if (response.status === 429) throw new Error('Urchin rate limit reached; try again shortly.')
    if (!response.ok) throw new Error(`Urchin API returned HTTP ${response.status}`)
    const data = await response.json()
    const bedwars = data.delta?.stats?.Bedwars || {}
    const value = key => {
      const raw = bedwars[key]
      if (raw == null) return null
      if (typeof raw === 'object') return Number.isFinite(raw.new) ? raw.new : null
      return Number.isFinite(raw) ? raw : null
    }
    return {
      username: cleanPlayerName(data.displayname || name),
      wins: value('wins_bedwars'),
      losses: value('losses_bedwars'),
      finalKills: value('final_kills_bedwars'),
      finalDeaths: value('final_deaths_bedwars')
    }
  }

  formatTags(result) {
    if (!result.tags.length) return `Urchin tags for ${result.player}: none found.`
    const items = result.tags.slice(0, 5).map(tag => {
      if (typeof tag === 'string') return tag
      const type = tag.tag_type || tag.type || tag.name || tag.tag || 'Tag'
      const reason = tag.reason ? `: ${String(tag.reason).replace(/[\r\n]/g, ' ').slice(0, 36)}` : ''
      return `${String(type).slice(0, 24)}${reason}`
    })
    const suffix = result.tags.length > items.length ? ` +${result.tags.length - items.length}` : ''
    return `Urchin community tags ${result.player}: ${items.join(', ')}${suffix}`.slice(0, 170)
  }

  formatBedwarsTag(result) {
    const tag = result.tags?.[0]
    if (!tag) return null
    const type = typeof tag === 'string' ? tag : tag.tag_type || tag.type || tag.name || tag.tag || 'tag'
    const code = type === 'blatant_cheater' ? 'BC'
      : type === 'closet_cheater' ? 'CC'
        : type === 'confirmed_cheater' ? 'CCC'
          : type === 'sniper' ? 'S'
            : type === 'replays_needed' ? 'RN'
              : String(type).split(/[_\s-]+/).filter(Boolean).map(part => part[0]).join('').toUpperCase().slice(0, 3) || 'TAG'
    const label = String(type).replace(/[_-]+/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase())
    const reason = typeof tag === 'object' && tag.reason ? `: ${String(tag.reason).replace(/[\r\n]/g, ' ').slice(0, 36)}` : ''
    return { suffix: `[${code}]`, detail: `${label}${reason}` }
  }
}

module.exports = { UrchinApi }
