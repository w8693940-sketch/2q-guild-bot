const path = require('node:path')
const { createCanvas, GlobalFonts, loadImage } = require('@napi-rs/canvas')

const fontPath = path.resolve(__dirname, '..', 'fonts', 'Minecraft-Reference.woff')
if (!GlobalFonts.registerFromPath(fontPath, 'MinecraftReference')) {
  throw new Error(`Could not register the reference Minecraft font at ${fontPath}`)
}

const BEDWARS_WIDTH = 2400
const skinRenderCache = new Map()
const FONT = 'MinecraftReference'
const CARD_THEMES = {
  midnight: { label: 'Midnight', backgroundTop: '#101522', backgroundBottom: '#1b1424', glow: '#415b8b', panel: 'rgba(7, 10, 18, 0.78)', panelBorder: 'rgba(154, 177, 220, 0.22)', tile: 'rgba(8, 11, 18, 0.75)', labelColor: '#c4cbd7', progressTrack: '#303b50', progressFill: '#9bafea' },
  aurora: { label: 'Aurora', backgroundTop: '#0b1a20', backgroundBottom: '#102d32', glow: '#238c7c', panel: 'rgba(4, 17, 20, 0.78)', panelBorder: 'rgba(100, 225, 190, 0.24)', tile: 'rgba(5, 20, 22, 0.75)', labelColor: '#b5d5d0', progressTrack: '#28504f', progressFill: '#57e1bd' },
  sunset: { label: 'Sunset', backgroundTop: '#1b1020', backgroundBottom: '#301a2c', glow: '#a94b2c', panel: 'rgba(20, 8, 15, 0.8)', panelBorder: 'rgba(255, 174, 115, 0.24)', tile: 'rgba(22, 8, 16, 0.76)', labelColor: '#dbc7c6', progressTrack: '#55364f', progressFill: '#ffae73' }
}
const RATIO_TIER_CONFIG = {
  tiers: [
    { color: '#6E7480', thresholds: { fkdr: -Infinity, kdr: -Infinity, wlr: -Infinity, bblr: -Infinity } },
    { color: '#B4B8C0', thresholds: { fkdr: 1, kdr: 0.3, wlr: 0.4, bblr: 0.5 } },
    { color: '#FFFFFF', thresholds: { fkdr: 2.5, kdr: 0.6, wlr: 0.75, bblr: 1 } },
    { color: '#55FF55', thresholds: { fkdr: 4, kdr: 1, wlr: 1.5, bblr: 1.5 } },
    { color: '#00AA00', thresholds: { fkdr: 7, kdr: 1.1, wlr: 2.5, bblr: 2.5 } },
    { color: '#FFFF55', thresholds: { fkdr: 10, kdr: 1.2, wlr: 4, bblr: 4 } },
    { color: '#FFAA00', thresholds: { fkdr: 15, kdr: 1.3, wlr: 6, bblr: 6 } },
    { color: '#FF5555', thresholds: { fkdr: 25, kdr: 1.4, wlr: 10, bblr: 9 } },
    { color: '#C62828', thresholds: { fkdr: 40, kdr: 1.5, wlr: 15, bblr: 15 } },
    { color: '#FF55FF', thresholds: { fkdr: 75, kdr: 1.7, wlr: 25, bblr: 25 } },
    { color: '#9B4DFF', thresholds: { fkdr: 125, kdr: 2, wlr: 50, bblr: 50 } }
  ]
}

async function createStatsCard(player, game, mode = 'overall', themeName = 'midnight') {
  const theme = CARD_THEMES[themeName] || CARD_THEMES.midnight
  const metrics = getCardMetrics(player, game, mode)
  const hasProgress = game === 'bedwars' && Number.isFinite(player.bedwars?.level) && Number.isFinite(player.bedwars?.progress?.current) && Number.isFinite(player.bedwars?.progress?.required)
  const gridY = hasProgress ? 510 : 328
  const rows = Math.max(1, Math.ceil(metrics.length / 3))
  const gridBottom = gridY + rows * 195 + (rows - 1) * 12
  const height = gridBottom + 48
  const canvas = createCanvas(BEDWARS_WIDTH, height)
  const ctx = canvas.getContext('2d')
  drawBackground(ctx, BEDWARS_WIDTH, height, theme, true)
  const skin = await getSkinRender(player.uuid, 'body')
  drawDetailedCard(ctx, player, game, mode, theme, skin, metrics, hasProgress, gridY, gridBottom)
  return canvas.toBuffer('image/png')
}

function drawBackground(ctx, width, height, theme, detailed) {
  const scene = createCanvas(480, 348)
  const sceneCtx = scene.getContext('2d')
  const sky = sceneCtx.createLinearGradient(0, 0, 0, scene.height)
  sky.addColorStop(0, '#426782')
  sky.addColorStop(0.55, '#977b72')
  sky.addColorStop(1, '#d39a67')
  sceneCtx.fillStyle = sky
  sceneCtx.fillRect(0, 0, scene.width, scene.height)
  sceneCtx.fillStyle = 'rgba(255, 216, 145, 0.6)'
  sceneCtx.beginPath()
  sceneCtx.arc(360, 92, 48, 0, Math.PI * 2)
  sceneCtx.fill()
  drawFloatingIsland(sceneCtx, 18, 176, 176, 144, '#35665f', '#263a42')
  drawFloatingIsland(sceneCtx, 220, 198, 208, 122, '#5e7562', '#302f3c')
  drawFloatingIsland(sceneCtx, 170, 114, 110, 82, '#657d74', '#3c3a45')
  ctx.save()
  ctx.filter = 'blur(13px)'
  ctx.globalAlpha = 0.82
  ctx.drawImage(scene, 0, 0, width, height)
  ctx.restore()

  const gradient = ctx.createLinearGradient(0, 0, width, height)
  gradient.addColorStop(0, 'rgba(8, 12, 21, 0.47)')
  gradient.addColorStop(1, 'rgba(18, 10, 22, 0.57)')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, width, height)

  for (const [x, y, radius, alpha] of [
    [width * 0.26, height * 0.36, width * 0.42, 0.18],
    [width * 0.78, height * 0.68, width * 0.38, 0.13]
  ]) {
    const glow = ctx.createRadialGradient(x, y, 0, x, y, radius)
    glow.addColorStop(0, colorWithAlpha(theme.glow, alpha))
    glow.addColorStop(1, colorWithAlpha(theme.glow, 0))
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, width, height)
  }
  if (detailed) {
    ctx.beginPath()
    ctx.roundRect(24, 24, width - 48, height - 48, 34)
    ctx.lineWidth = 6
    ctx.strokeStyle = theme.panelBorder
    ctx.stroke()
  }
}

function drawFloatingIsland(ctx, x, y, width, height, topColor, bottomColor) {
  const blocks = Math.max(4, Math.floor(width / 30))
  const blockW = width / blocks
  ctx.fillStyle = topColor
  for (let index = 0; index < blocks; index++) {
    const top = y + ((index * 7) % 4) * 5
    ctx.fillRect(x + index * blockW, top, blockW + 2, 22)
  }
  ctx.fillStyle = bottomColor
  ctx.beginPath()
  ctx.moveTo(x, y + 18)
  ctx.lineTo(x + width, y + 18)
  ctx.lineTo(x + width * 0.82, y + height * 0.55)
  ctx.lineTo(x + width * 0.62, y + height * 0.65)
  ctx.lineTo(x + width * 0.48, y + height)
  ctx.lineTo(x + width * 0.31, y + height * 0.68)
  ctx.lineTo(x + width * 0.12, y + height * 0.58)
  ctx.closePath()
  ctx.fill()
}

function drawDetailedCard(ctx, player, game, mode, theme, skin, metrics, hasProgress, gridY, gridBottom) {
  drawPanel(ctx, 48, 44, 2304, 150, theme, 28)
  drawTopBar(ctx, player, game, BEDWARS_WIDTH)

  const contentY = 206
  const leftX = 48, leftW = 560
  const rightX = leftX + leftW + 12, rightW = BEDWARS_WIDTH - 48 - rightX
  const modeName = game === 'bedwars' ? (({ overall: 'Overall', solos: 'Solos', doubles: 'Doubles', threes: '3s', fours: '4s' })[mode] || 'Overall') : 'Overall'

  const availableLeftHeight = gridBottom - contentY
  const skinPanelHeight = Math.round((availableLeftHeight - 12) * 0.43)
  const detailsY = contentY + skinPanelHeight + 12
  const detailsHeight = gridBottom - detailsY
  drawPanel(ctx, leftX, contentY, leftW, skinPanelHeight, theme, 28)
  if (skin) {
    // Skin Render leaves a small transparent margin around the 3D model; use
    // the whole panel height so the visible player fills about 90% of it.
    drawFullBody(ctx, skin, leftX + 30, contentY, leftW - 60, skinPanelHeight)
  }

  drawPanel(ctx, rightX, contentY, rightW, 110, theme, 28)
  const title = game === 'bedwars' ? `Bed Wars - ${modeName}` : `Hypixel - ${game[0].toUpperCase()}${game.slice(1)}`
  centerText(ctx, title, rightX, contentY + 78, rightW, 67, FONT, '#f2d783')

  const progress = hasProgress ? player.bedwars.progress : null
  if (progress) drawExperience(ctx, rightX, contentY + 122, rightW, 170, progress, player.bedwars.level, theme)

  const tileH = 195, gapX = 12, gapY = 12
  const tileW = (rightW - gapX * 2) / 3
  for (let index = 0; index < metrics.length; index++) {
    const x = rightX + (index % 3) * (tileW + gapX)
    const y = gridY + Math.floor(index / 3) * (tileH + gapY)
    drawDetailedTile(ctx, metrics[index], x, y, tileW, tileH, theme)
  }

  const details = getCardDetails(player, game)
  if (details.length) drawDetailsPanel(ctx, leftX, detailsY, leftW, detailsHeight, details, theme)
}

function getCardMetrics(player, game, mode) {
  const defs = game === 'bedwars'
    ? [
        { title: 'WINS', field: 'wins', color: '#55FF55' }, { title: 'LOSSES', field: 'losses', color: '#FF5555' }, { title: 'WLR', ratio: 'wlr', numerator: 'wins', denominator: 'losses' },
        { title: 'FINAL KILLS', field: 'finalKills', color: '#55FF55' }, { title: 'FINAL DEATHS', field: 'finalDeaths', color: '#FF5555' }, { title: 'FKDR', ratio: 'fkdr', numerator: 'finalKills', denominator: 'finalDeaths' },
        { title: 'KILLS', field: 'kills', color: '#55FF55' }, { title: 'DEATHS', field: 'deaths', color: '#FF5555' }, { title: 'KDR', ratio: 'kdr', numerator: 'kills', denominator: 'deaths' },
        { title: 'BEDS BROKEN', field: 'bedsBroken', color: '#55FF55' }, { title: 'BEDS LOST', field: 'bedsLost', color: '#FF5555' }, { title: 'BBLR', ratio: 'bblr', numerator: 'bedsBroken', denominator: 'bedsLost' }
      ]
    : game === 'skywars'
      ? [
          { title: 'SKYWARS LEVEL', field: 'level', color: '#FFFFFF' }, { title: 'WINS', field: 'wins', color: '#55FF55' }, { title: 'LOSSES', field: 'losses', color: '#FF5555' },
          { title: 'WLR', ratio: 'wlr', numerator: 'wins', denominator: 'losses' }, { title: 'KILLS', field: 'kills', color: '#55FF55' }, { title: 'DEATHS', field: 'deaths', color: '#FF5555' },
          { title: 'KDR', ratio: 'kdr', numerator: 'kills', denominator: 'deaths' }, { title: 'SOULS', field: 'souls', color: '#FFFFFF' }
        ]
      : game === 'duels'
        ? [
            { title: 'CWS', field: 'currentWinstreak', color: '#55FFFF' }, { title: 'BWS', field: 'bestWinstreak', color: '#FFAA00' }, { title: 'WINS', field: 'wins', color: '#55FF55' },
            { title: 'LOSSES', field: 'losses', color: '#FF5555' }, { title: 'WLR', ratio: 'wlr', numerator: 'wins', denominator: 'losses' },
            { title: 'KILLS', field: 'kills', color: '#55FF55' }, { title: 'DEATHS', field: 'deaths', color: '#FF5555' }, { title: 'KDR', ratio: 'kdr', numerator: 'kills', denominator: 'deaths' }
          ]
        : [
            { title: 'NETWORK LEVEL', direct: player.networkLevel }, { title: 'BEDWARS STARS', direct: player.bedwars?.level },
            { title: 'BEDWARS FKDR', ratio: 'fkdr', source: player.bedwars?.apiFields, numerator: 'finalKills', denominator: 'finalDeaths' },
            { title: 'BEDWARS WLR', ratio: 'wlr', source: player.bedwars?.apiFields, numerator: 'wins', denominator: 'losses' },
            { title: 'SKYWARS WINS', direct: player.skywars?.apiFields?.wins, color: '#55FF55' },
            { title: 'DUELS WINS', direct: player.duels?.apiFields?.wins, color: '#55FF55' }
          ]
  const source = game === 'bedwars' ? (player.bedwars?.modes?.[mode] || player.bedwars)
    : game === 'skywars' ? player.skywars?.apiFields
      : game === 'duels' ? player.duels?.apiFields : null
  return defs.map(def => {
    if ('direct' in def) return Number.isFinite(def.direct) ? { title: def.title, value: formatNumber(def.direct), color: def.color || '#FFFFFF' } : null
    const values = def.source || source
    if (def.field) {
      const value = Number.isFinite(values?.[def.field]) ? values[def.field] : game === 'bedwars' ? 0 : null
      return Number.isFinite(value) ? { title: def.title, value: formatNumber(value), color: def.color } : null
    }
    const numerator = values?.[def.numerator], denominator = values?.[def.denominator]
    if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) {
      if (game !== 'bedwars') return null
      const safeNumerator = Number.isFinite(numerator) ? numerator : 0
      const safeDenominator = Number.isFinite(denominator) ? denominator : 0
      const value = safeNumerator / Math.max(1, safeDenominator)
      return { title: def.title, value: value.toFixed(2), color: ratioTierColor(def.ratio, value) }
    }
    const value = numerator / Math.max(1, denominator)
    return { title: def.title, value: value.toFixed(2), color: ratioTierColor(def.ratio, value) }
  }).filter(Boolean)
}

function getCardDetails(player, game) {
  if (game === 'bedwars') return [
    ['TOKENS', formatNumber(Number.isFinite(player.bedwars?.tokens) ? player.bedwars.tokens : 0)],
    Number.isFinite(player.bedwars?.winstreak) ? ['WINSTREAK', formatNumber(player.bedwars.winstreak)] : null,
    Number.isFinite(player.bedwars?.gamesPlayed) ? ['GAMES PLAYED', formatNumber(player.bedwars.gamesPlayed)] : null,
    player.bedwars?.mostPlayedMode ? ['MAIN MODE', player.bedwars.mostPlayedMode.toUpperCase()] : null
  ].filter(Boolean)
  if (game === 'skywars') return [
    Number.isFinite(player.skywars?.apiFields?.level) ? ['SKYWARS LEVEL', formatNumber(player.skywars.apiFields.level)] : null,
    Number.isFinite(player.skywars?.apiFields?.souls) ? ['SOULS', formatNumber(player.skywars.apiFields.souls)] : null
  ].filter(Boolean)
  if (game === 'stats') return Number.isFinite(player.networkLevel) ? [['NETWORK LEVEL', formatNumber(player.networkLevel)]] : []
  return []
}

function drawTopBar(ctx, player, game, width) {
  const baseline = 139
  const size = 69
  const level = game === 'bedwars' ? player.bedwars?.level : null
  const rank = String(player.rank || '').toUpperCase()
  const colors = rankColors(rank, player)
  const segments = []
  let totalWidth = 0
  const addText = (text, color, gap = 0) => {
    const w = textWidth(ctx, text, size, FONT) + gap
    segments.push({ text, color, w })
    totalWidth += w
  }
  const addStar = color => {
    const w = size * 0.78
    segments.push({ star: true, color, w })
    totalWidth += w
  }

  if (Number.isFinite(level)) {
    const color = starsColor(level)
    addText('[', '#c9ced8')
    addText(formatNumber(level), color)
    addStar(color)
    addText(']', color, 18)
  }
  if (rank && rank !== 'NONE') {
    addText('[', colors.bracket)
    if (rank === 'MVP++') {
      addText('MVP', colors.rank)
      addText('++', colors.plus)
    } else {
      addText(rank.replace(/\+$/, ''), colors.rank)
      if (rank.endsWith('+')) addText('+', colors.plus)
    }
    addText(']', colors.bracket, 18)
  }
  const nameColor = rank && rank !== 'NONE' ? colors.rank : '#FFFFFF'
  addText(String(player.username || '').toUpperCase(), nameColor, player.guildTag ? 18 : 0)
  if (player.guildTag) addText(`[${String(player.guildTag).toUpperCase()}]`, guildTagColor(player.guildTagColor))

  let x = (width - totalWidth) / 2
  for (const segment of segments) {
    if (segment.star) drawPixelStar(ctx, x, baseline - size * 0.82, size * 0.68, segment.color)
    else drawText(ctx, segment.text, x, baseline, size, FONT, segment.color)
    x += segment.w
  }
}

function drawPixelStar(ctx, x, y, size, color) {
  const cells = 11
  const center = cells / 2
  const outer = cells / 2
  const inner = outer * 0.43
  const points = Array.from({ length: 10 }, (_, index) => {
    const angle = -Math.PI / 2 + index * Math.PI / 5
    const radius = index % 2 === 0 ? outer : inner
    return [center + Math.cos(angle) * radius, center + Math.sin(angle) * radius]
  })
  const inside = (px, py) => {
    let result = false
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [xi, yi] = points[i], [xj, yj] = points[j]
      if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) result = !result
    }
    return result
  }
  const cell = size / cells
  const shadow = shadowOffset(size)
  for (let row = 0; row < cells; row++) {
    for (let col = 0; col < cells; col++) {
      if (!inside(col + 0.5, row + 0.5)) continue
      ctx.fillStyle = shadowColor(color)
      ctx.fillRect(x + col * cell + shadow, y + row * cell + shadow, cell, cell)
      ctx.fillStyle = color
      ctx.fillRect(x + col * cell, y + row * cell, cell, cell)
    }
  }
}

function drawExperience(ctx, x, y, width, height, progress, level, theme) {
  drawPanel(ctx, x, y, width, height, theme, 25)
  const current = Math.floor(progress.current)
  const required = Math.floor(progress.required)
  if (!Number.isFinite(current) || !Number.isFinite(required) || required <= 0) return
  const starColor = starsColor(level)
  centerText(ctx, `${formatNumber(current)} / ${formatNumber(required)} XP`, x, y + 58, width, 39, FONT, '#E8EAF0')
  drawStarLabel(ctx, level, x + 20, y + 132, 47, starColor)
  drawStarLabel(ctx, level + 1, x + width - 20, y + 132, 47, starsColor(level + 1), 'right')

  const barX = x + 205, barY = y + 111, barW = width - 410, barH = 32
  roundedRect(ctx, barX, barY, barW, barH, 17, theme.progressTrack)
  const filled = Math.max(0, Math.min(barW, barW * current / required))
  if (filled > 0) roundedRect(ctx, barX, barY, Math.max(barH, filled), barH, 17, theme.progressFill)
}

function drawStarLabel(ctx, level, edgeX, baseline, size, color, align = 'left') {
  const left = `[${formatNumber(level)}`
  const right = ']'
  const starSize = size * 0.62
  const gap = size * 0.08
  const total = textWidth(ctx, left, size, FONT) + gap + starSize + gap + textWidth(ctx, right, size, FONT)
  let x = align === 'right' ? edgeX - total : edgeX
  drawText(ctx, left, x, baseline, size, FONT, color)
  x += textWidth(ctx, left, size, FONT) + gap
  drawPixelStar(ctx, x, baseline - size * 0.76, starSize, color)
  x += starSize + gap
  drawText(ctx, right, x, baseline, size, FONT, color)
}

function drawDetailedTile(ctx, tile, x, y, width, height, theme) {
  drawPanel(ctx, x, y, width, height, theme, 22)
  centerText(ctx, tile.title, x, y + 60, width, 43, FONT, theme.labelColor)
  const valueSize = fitFontSize(ctx, tile.value, 85, width - 48, FONT)
  centerText(ctx, tile.value, x, y + 155, width, valueSize, FONT, tile.color)
}

function drawDetailsPanel(ctx, x, y, width, height, details, theme) {
  drawPanel(ctx, x, y, width, height, theme, 26)
  const labelLinesFor = label => ({ 'GAMES PLAYED': ['GAMES', 'PLAYED'], 'MAIN MODE': ['MAIN', 'MODE'] })[label] || [label]
  const panelPadding = 24
  const cellGap = 12
  const columns = details.length <= 2 ? 1 : 2
  const rows = Math.ceil(details.length / columns)
  const cellW = (width - panelPadding * 2 - cellGap * (columns - 1)) / columns
  const allLabelLines = details.flatMap(([label]) => labelLinesFor(label))
  const maxLabelWidth = Math.max(...allLabelLines.map(label => textWidth(ctx, label, 45, FONT)))
  const labelFontSize = Math.min(45, Math.floor(45 * (cellW - 20) / maxLabelWidth))
  for (const [label, value] of details) {
    const index = details.findIndex(([detailLabel]) => detailLabel === label)
    const col = index % columns, row = Math.floor(index / columns)
    const cellX = x + panelPadding + col * (cellW + cellGap)
    const cellH = height / rows
    const cellY = y + row * cellH
    drawCenteredLabelAndValue(ctx, labelLinesFor(label), value, cellX, cellY, cellW, cellH, labelFontSize, fitFontSize(ctx, value, 62, cellW - 2 * shadowOffset(62), FONT), theme.labelColor)
  }
}

function fitFontSize(ctx, text, preferred, maxWidth, family) {
  const widthAtPreferred = textWidth(ctx, text, preferred, family)
  return widthAtPreferred <= maxWidth ? preferred : Math.max(22, Math.floor(preferred * maxWidth / widthAtPreferred))
}

function drawCenteredLabelAndValue(ctx, labelLines, value, x, y, width, height, labelSize, valueSize, labelColor) {
  const lineHeight = labelSize * 1.16
  const labelMetrics = labelLines.map(line => {
    ctx.font = `${labelSize}px ${FONT}`
    return ctx.measureText(line)
  })
  ctx.font = `${valueSize}px ${FONT}`
  const valueMetrics = ctx.measureText(value)
  const firstLabelHeight = labelMetrics[0].actualBoundingBoxAscent + labelMetrics[0].actualBoundingBoxDescent
  const lastLabelHeight = labelMetrics[labelMetrics.length - 1].actualBoundingBoxAscent + labelMetrics[labelMetrics.length - 1].actualBoundingBoxDescent
  const labelBlockHeight = labelLines.length === 1 ? firstLabelHeight : firstLabelHeight + lineHeight * (labelLines.length - 1)
  const valueHeight = valueMetrics.actualBoundingBoxAscent + valueMetrics.actualBoundingBoxDescent
  const gap = 28
  const groupHeight = labelBlockHeight + gap + valueHeight
  const groupTop = y + (height - groupHeight) / 2
  for (let index = 0; index < labelLines.length; index++) {
    const baseline = groupTop + labelMetrics[index].actualBoundingBoxAscent + index * lineHeight
    centerText(ctx, labelLines[index], x, baseline, width, labelSize, FONT, labelColor)
  }
  const valueBaseline = groupTop + labelBlockHeight + gap + valueMetrics.actualBoundingBoxAscent
  centerText(ctx, value, x, valueBaseline, width, valueSize, FONT, '#FFFFFF')
}

function drawFullBody(ctx, image, x, y, width, height) {
  const scale = Math.min(width / image.width, height / image.height)
  const drawW = image.width * scale, drawH = image.height * scale
  ctx.save()
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(image, x + (width - drawW) / 2, y + (height - drawH) / 2, drawW, drawH)
  ctx.restore()
}

function drawPanel(ctx, x, y, width, height, theme, radius) {
  roundedRect(ctx, x, y, width, height, radius, theme.panel)
  ctx.beginPath()
  ctx.roundRect(x, y, width, height, radius)
  ctx.lineWidth = 2
  ctx.strokeStyle = theme.panelBorder
  ctx.stroke()
}

function roundedRect(ctx, x, y, width, height, radius, color) {
  ctx.beginPath()
  ctx.roundRect(x, y, width, height, radius)
  ctx.fillStyle = color
  ctx.fill()
}

function centerText(ctx, text, x, baseline, width, size, family, color) {
  ctx.font = `${size}px ${family}`
  ctx.letterSpacing = '-0.08em'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = shadowColor(color)
  ctx.fillText(String(text), x + width / 2 + shadowOffset(size), baseline + shadowOffset(size), width)
  ctx.fillStyle = color
  ctx.fillText(String(text), x + width / 2, baseline, width)
  ctx.textAlign = 'left'
}

function drawText(ctx, text, x, baseline, size, family, color) {
  ctx.font = `${size}px ${family}`
  ctx.letterSpacing = '-0.08em'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = shadowColor(color)
  ctx.fillText(String(text), x + shadowOffset(size), baseline + shadowOffset(size))
  ctx.fillStyle = color
  ctx.fillText(String(text), x, baseline)
  return x + ctx.measureText(String(text)).width
}

function textWidth(ctx, text, size, family) {
  ctx.font = `${size}px ${family}`
  ctx.letterSpacing = '-0.08em'
  return ctx.measureText(String(text)).width
}

function shadowOffset(size) { return Math.max(1, Math.round(size / 8)) }
function shadowColor(color) {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return '#303030'
  const channels = [0, 2, 4].map(index => Math.round(parseInt(color.slice(index + 1, index + 3), 16) * 0.25).toString(16).padStart(2, '0'))
  return `#${channels.join('')}`
}

function rankColors(rank, player = {}) {
  if (rank === 'MVP++') return { rank: minecraftColor(player.monthlyRankColor, '#FFAA00'), plus: minecraftColor(player.rankPlusColor, '#FF5555'), bracket: minecraftColor(player.monthlyRankColor, '#FFAA00') }
  if (rank.includes('ADMIN') || rank === 'YOUTUBE') return { rank: '#FF5555', bracket: '#FF5555' }
  if (rank.includes('MOD')) return { rank: '#00AA00', bracket: '#00AA00' }
  if (rank.includes('HELPER')) return { rank: '#5555FF', bracket: '#5555FF' }
  if (rank.includes('MVP')) return { rank: '#55FFFF', plus: minecraftColor(player.rankPlusColor, '#FF5555'), bracket: '#55FFFF' }
  if (rank.includes('VIP')) return { rank: '#55FF55', plus: '#FFFF55', bracket: '#55FF55' }
  return { rank: '#C8D3E2', plus: '#C8D3E2', bracket: '#C8D3E2' }
}

function minecraftColor(value, fallback = '#FFFFFF') {
  return ({
    BLACK: '#000000', DARK_BLUE: '#0000AA', DARK_GREEN: '#00AA00', DARK_AQUA: '#00AAAA', DARK_RED: '#AA0000',
    DARK_PURPLE: '#AA00AA', GOLD: '#FFAA00', GRAY: '#AAAAAA', DARK_GRAY: '#555555', BLUE: '#5555FF',
    GREEN: '#55FF55', AQUA: '#55FFFF', RED: '#FF5555', LIGHT_PURPLE: '#FF55FF', YELLOW: '#FFFF55', WHITE: '#FFFFFF'
  })[String(value || '').toUpperCase()] || fallback
}

function guildTagColor(value) {
  return ({
    BLACK: '#000000', DARK_BLUE: '#0000AA', DARK_GREEN: '#00AA00', DARK_AQUA: '#00AAAA', DARK_RED: '#AA0000',
    DARK_PURPLE: '#AA00AA', GOLD: '#FFAA00', GRAY: '#AAAAAA', DARK_GRAY: '#555555', BLUE: '#5555FF',
    GREEN: '#55FF55', AQUA: '#55FFFF', RED: '#FF5555', LIGHT_PURPLE: '#FF55FF', YELLOW: '#FFFF55', WHITE: '#FFFFFF'
  })[String(value || '').toUpperCase()] || '#FFFFFF'
}

function starsColor(level) {
  const tier = Math.floor(Math.max(0, Number(level) || 0) / 100)
  return ['#AAAAAA', '#FFFFFF', '#FFAA00', '#55FFFF', '#55FF55', '#5555FF', '#AA0000', '#FF55FF', '#0000AA', '#AA00AA'][tier % 10]
}

function ratioTierColor(metric, value) {
  let color = RATIO_TIER_CONFIG.tiers[0].color
  if (!Number.isFinite(value)) return color
  for (const tier of RATIO_TIER_CONFIG.tiers) if (value >= tier.thresholds[metric]) color = tier.color
  return color
}

function formatNumber(value) {
  return Number.isFinite(value) ? Math.floor(value).toLocaleString('en-US') : '—'
}

function colorWithAlpha(hex, alpha) {
  const value = hex.replace('#', '')
  const red = parseInt(value.slice(0, 2), 16)
  const green = parseInt(value.slice(2, 4), 16)
  const blue = parseInt(value.slice(4, 6), 16)
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`
}

async function getSkinRender(uuid, type = 'bust') {
  if (!uuid) return null
  const key = `${uuid}:${type}`
  const cached = skinRenderCache.get(key)
  if (cached && cached.expiresAt > Date.now()) return cached.image
  try {
    const size = type === 'body' ? 512 : 256
    const response = await fetch(`https://skinrender.dev/render/${encodeURIComponent(uuid)}/${type}?size=${size}&yaw=35&pitch=12&aa=2&overlay=true&default=none`, { signal: AbortSignal.timeout(10000) })
    if (!response.ok) return null
    const image = await loadImage(Buffer.from(await response.arrayBuffer()))
    skinRenderCache.set(key, { image, expiresAt: Date.now() + 3600000 })
    if (skinRenderCache.size > 200) skinRenderCache.delete(skinRenderCache.keys().next().value)
    return image
  } catch { return null }
}

module.exports = { createStatsCard, CARD_THEMES, getCardMetrics }
