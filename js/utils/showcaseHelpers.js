import { parseCardHLTBAndVisibleTags } from './hltbStats.js'

export const VIEW_MODE_STORAGE_KEY = 'gv_view_mode'
export const MAX_SHOWCASE_VISIBLE_TAGS = 4
export const MAX_SHOWCASE_SCREENSHOTS = 4
export const MAX_SHOWCASE_GENRES = 4
export const MAX_SHOWCASE_SUBTAGS = 4

export const SHOWCASE_STATUS_OPTIONS = Object.freeze([
    'Coleção',
    'Backlog',
    'Jogando',
    'Jogo Zerado',
    'Platinado',
    'Desejado',
    'À venda',
    'Vendido',
])

const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

export const normalizeViewMode = (value) => {
    const normalized = String(value || '')
        .trim()
        .toLowerCase()
    return normalized === 'showcase' ? 'showcase' : 'grid'
}

export const stepInertialValue = (current, target, factor = 0.12, epsilon = 0.0005) => {
    const cur = Number.isFinite(Number(current)) ? Number(current) : 0
    const tgt = Number.isFinite(Number(target)) ? Number(target) : 0
    const safeFactor = clamp(Number.isFinite(Number(factor)) ? Number(factor) : 0.12, 0.01, 1)
    const safeEpsilon = Math.max(0, Number.isFinite(Number(epsilon)) ? Number(epsilon) : 0.0005)

    const diff = tgt - cur
    if (Math.abs(diff) <= safeEpsilon) {
        return { value: tgt, velocity: 0, settled: true }
    }

    const step = diff * safeFactor
    const next = cur + step
    if (Math.abs(tgt - next) <= safeEpsilon) {
        return { value: tgt, velocity: tgt - cur, settled: true }
    }

    return { value: next, velocity: step, settled: false }
}

export const resolveSpatialWindow = (activeIndex, totalCount, { behind = 2, ahead = 6 } = {}) => {
    const total = Math.max(0, Math.floor(Number(totalCount) || 0))
    if (total === 0) {
        return { start: 0, end: -1, indices: [] }
    }

    const safeBehind = Math.max(0, Math.floor(Number(behind) || 0))
    const safeAhead = Math.max(0, Math.floor(Number(ahead) || 0))
    const center = clamp(Math.round(Number(activeIndex) || 0), 0, total - 1)
    const start = Math.max(0, center - safeBehind)
    const end = Math.min(total - 1, center + safeAhead)

    const indices = []
    for (let i = start; i <= end; i += 1) {
        indices.push(i)
    }

    return { start, end, indices }
}

export const computeSpatialCardTransform = ({
    delta = 0,
    index = 0,
    velocity = 0,
    pointerX = 0,
    pointerY = 0,
    isMobile = false,
    stageWidth = 0,
    centerOffsetX = 0,
} = {}) => {
    const d = Number.isFinite(Number(delta)) ? Number(delta) : 0
    const idx = Math.max(0, Math.floor(Number(index) || 0))
    const v = clamp(Number.isFinite(Number(velocity)) ? Number(velocity) : 0, -2, 2)
    const px = clamp(Number.isFinite(Number(pointerX)) ? Number(pointerX) : 0, -1, 1)
    const py = clamp(Number.isFinite(Number(pointerY)) ? Number(pointerY) : 0, -1, 1)
    const offsetX = isMobile ? 0 : Number.isFinite(Number(centerOffsetX)) ? Number(centerOffsetX) : 0

    const wideFactor = isMobile
        ? 1
        : clamp((Number(stageWidth) || 1440) / 1440, 0.85, 1.48)

    // Distribuição alternada e orgânica ao longo do túnel 3D (leque aberto em Ultrawide)
    const laneSign = idx % 2 === 0 ? 1 : -1
    const waveX = Math.sin(idx * 1.47 + 0.65)
    const waveY = Math.cos(idx * 1.19 - 0.4)

    let x
    let y
    let z
    let scale
    let rotateX
    let rotateY
    let opacity
    let blur

    if (d >= 0) {
        const focusRelease = Math.min(1, d / 0.95)
        const baseLaneX = (isMobile ? 54 : 235) * wideFactor
        const organicX = (isMobile ? 28 : 122) * wideFactor
        const organicY = isMobile ? 32 : 76

        z = -Math.min(1700, d * (isMobile ? 260 : 320))
        x =
            offsetX +
            laneSign * baseLaneX * Math.pow(d, 0.84) +
            waveX * organicX * focusRelease +
            px * (14 + d * 12)
        y =
            waveY * organicY * focusRelease -
            d * (isMobile ? 14 : 20) +
            py * (10 + d * 8)

        scale = clamp(1 - d * 0.095, 0.42, 1)
        rotateY = clamp(-laneSign * Math.min(24, d * 8.5) + px * 9 + v * 6, -28, 28)
        rotateX = clamp(-py * 7 + Math.min(10, d * 2.1) - v * 4.5, -20, 20)
        blur = d <= 0.3 ? 0 : clamp((d - 0.3) * 1.05, 0, 6.2)

        if (d > 6.4) {
            opacity = 0
        } else {
            const horizonFade = d > 4.6 ? (d - 4.6) * 0.24 : 0
            opacity = clamp(1 - Math.max(0, d - 0.55) * 0.12 - horizonFade, 0.08, 1)
        }
    } else {
        const absD = Math.abs(d)
        const exitSpreadX = (isMobile ? 210 : 520) * wideFactor

        z = Math.min(520, absD * (isMobile ? 230 : 310))
        x = offsetX + laneSign * exitSpreadX * Math.pow(absD, 1.1) + px * 22
        y = waveY * (isMobile ? 36 : 52) + absD * 36 + py * 14
        scale = clamp(1 + absD * 0.18, 1, 1.38)
        rotateY = clamp(laneSign * Math.min(30, absD * 17) + px * 8 + v * 7, -34, 34)
        rotateX = clamp(-py * 7 - v * 4.5, -20, 20)
        blur = clamp(absD * 4.8, 0, 10)
        opacity = clamp(1 - absD * 1.15, 0, 1)
    }

    const zIndex = Math.max(1, 120 - Math.round(Math.abs(d) * 12) + (d < 0 ? 15 : 0))
    const sheenX = clamp(50 + px * 38 + v * 12, 8, 92)
    const sheenY = clamp(50 + py * 38, 8, 92)

    return {
        x: Math.round(x * 100) / 100 || 0,
        y: Math.round(y * 100) / 100 || 0,
        z: Math.round(z * 100) / 100 || 0,
        scale: Math.round(scale * 1000) / 1000 || 0,
        rotateX: Math.round(rotateX * 100) / 100 || 0,
        rotateY: Math.round(rotateY * 100) / 100 || 0,
        opacity: Math.round(opacity * 1000) / 1000 || 0,
        blur: Math.round(blur * 100) / 100 || 0,
        zIndex,
        sheenX: Math.round(sheenX * 10) / 10 || 0,
        sheenY: Math.round(sheenY * 10) / 10 || 0,
    }
}

const ATMOSPHERE_PALETTES = Object.freeze({
    platinum: {
        mood: 'platinum',
        primaryRgb: [236, 179, 54],
        secondaryRgb: [134, 86, 255],
        accentOklch: 'oklch(82% 0.16 84)',
    },
    nintendo: {
        mood: 'nintendo',
        primaryRgb: [232, 62, 82],
        secondaryRgb: [242, 146, 56],
        accentOklch: 'oklch(68% 0.21 24)',
    },
    playstation: {
        mood: 'playstation',
        primaryRgb: [46, 114, 246],
        secondaryRgb: [36, 206, 232],
        accentOklch: 'oklch(68% 0.18 248)',
    },
    xbox: {
        mood: 'xbox',
        primaryRgb: [36, 198, 122],
        secondaryRgb: [22, 162, 186],
        accentOklch: 'oklch(73% 0.17 156)',
    },
    pc: {
        mood: 'pc',
        primaryRgb: [148, 86, 255],
        secondaryRgb: [44, 214, 242],
        accentOklch: 'oklch(70% 0.20 292)',
    },
    mobile: {
        mood: 'mobile',
        primaryRgb: [228, 78, 196],
        secondaryRgb: [72, 176, 255],
        accentOklch: 'oklch(71% 0.21 330)',
    },
    default: {
        mood: 'default',
        primaryRgb: [122, 92, 246],
        secondaryRgb: [56, 188, 224],
        accentOklch: 'oklch(70% 0.18 282)',
    },
})

export const resolveAtmospherePalette = (game) => {
    const status = String(game?.status || '').toLowerCase()
    const platform = String(game?.platform || '').toLowerCase()

    if (status.includes('platin')) return ATMOSPHERE_PALETTES.platinum
    if (platform.includes('nintendo') || platform.includes('switch')) return ATMOSPHERE_PALETTES.nintendo
    if (platform.includes('playstation') || platform.includes('ps')) return ATMOSPHERE_PALETTES.playstation
    if (platform.includes('xbox')) return ATMOSPHERE_PALETTES.xbox
    if (platform.includes('pc') || platform.includes('steam')) return ATMOSPHERE_PALETTES.pc
    if (platform.includes('mobile')) return ATMOSPHERE_PALETTES.mobile
    return ATMOSPHERE_PALETTES.default
}

export const lerpRgb = (fromRgb, toRgb, factor = 0.06) => {
    const f = clamp(Number(factor) || 0.06, 0.01, 1)
    return [
        fromRgb[0] + (toRgb[0] - fromRgb[0]) * f,
        fromRgb[1] + (toRgb[1] - fromRgb[1]) * f,
        fromRgb[2] + (toRgb[2] - fromRgb[2]) * f,
    ]
}

const decodeBasicEntities = (text) =>
    text
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;|&#x27;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&mdash;/gi, '—')
        .replace(/&ndash;/gi, '–')

export const sanitizeSynopsisText = (rawHtmlOrText, maxLength = 240) => {
    if (typeof rawHtmlOrText !== 'string' || !rawHtmlOrText.trim()) return ''
    const limit = Math.max(20, Math.floor(Number(maxLength) || 240))

    const stripped = rawHtmlOrText
        .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<(br|\/p|\/div|\/li)\b[^>]*\/?>/gi, ' ')
        .replace(/<[^>]*>/g, '')

    const clean = decodeBasicEntities(stripped).replace(/\s+/g, ' ').trim()
    if (!clean) return ''
    if (clean.length <= limit) return clean

    const slice = clean.slice(0, limit)
    const lastSpace = slice.lastIndexOf(' ')
    const cut = lastSpace >= Math.floor(limit * 0.6) ? slice.slice(0, lastSpace) : slice
    return `${cut.replace(/[,;:\-–—\s]+$/, '')}…`
}

const isSafeHttpsUrl = (value) => {
    if (typeof value !== 'string') return false
    const trimmed = value.trim()
    return /^https:\/\/[^\s"'<>]+$/i.test(trimmed)
}

export const extractShowcaseRichDetails = (rawDetailsPayload) => {
    const src = rawDetailsPayload?.details && typeof rawDetailsPayload.details === 'object'
        ? rawDetailsPayload.details
        : rawDetailsPayload && typeof rawDetailsPayload === 'object'
            ? rawDetailsPayload
            : {}

    const rawDesc = src.description_ptbr || src.description_raw || src.description || ''
    const synopsis = sanitizeSynopsisText(rawDesc, 240)

    const releasedStr = typeof src.released === 'string' ? src.released.trim() : ''
    const yearMatch = releasedStr.match(/^(\d{4})/)
    const releaseYear = yearMatch ? yearMatch[1] : null

    const devCandidate =
        src.developers?.[0]?.name ||
        (typeof src.developer === 'string' ? src.developer : '') ||
        src.publishers?.[0]?.name
    const developer = typeof devCandidate === 'string' && devCandidate.trim() ? devCandidate.trim() : null

    const pubCandidate =
        src.publishers?.[0]?.name ||
        (typeof src.publisher === 'string' ? src.publisher : '')
    const publisher = typeof pubCandidate === 'string' && pubCandidate.trim() ? pubCandidate.trim() : null

    const esrbCandidate =
        src.esrb_rating?.name ||
        (typeof src.esrbRating === 'string' ? src.esrbRating : '')
    const esrbRating = typeof esrbCandidate === 'string' && esrbCandidate.trim() ? esrbCandidate.trim() : null

    const rawRating = Number(src.rating)
    const communityRating =
        Number.isFinite(rawRating) && rawRating > 0
            ? Math.round(clamp(rawRating, 0, 5) * 10) / 10
            : null

    const seenShots = new Set()
    const screenshots = []
    const pushShot = (candidate) => {
        if (screenshots.length >= MAX_SHOWCASE_SCREENSHOTS) return
        const url = typeof candidate === 'string' ? candidate : candidate?.image
        if (!isSafeHttpsUrl(url)) return
        const cleanUrl = url.trim()
        if (seenShots.has(cleanUrl)) return
        seenShots.add(cleanUrl)
        screenshots.push(cleanUrl)
    }

    if (Array.isArray(src.short_screenshots)) src.short_screenshots.forEach(pushShot)
    if (Array.isArray(src.screenshots)) src.screenshots.forEach(pushShot)
    pushShot(src.background_image_additional)
    pushShot(src.background_image)

    const seenGenres = new Set()
    const genres = []
    if (Array.isArray(src.genres)) {
        src.genres.forEach((g) => {
            if (genres.length >= MAX_SHOWCASE_GENRES) return
            const name = typeof g === 'string' ? g.trim() : String(g?.name || '').trim()
            if (!name) return
            const key = name.toLowerCase()
            if (seenGenres.has(key)) return
            seenGenres.add(key)
            genres.push(name)
        })
    }

    const seenSubTags = new Set()
    const subTags = []
    if (Array.isArray(src.tags)) {
        src.tags.forEach((t) => {
            if (subTags.length >= MAX_SHOWCASE_SUBTAGS) return
            const name = typeof t === 'string' ? t.trim() : String(t?.name || '').trim()
            if (!name || name.length > 28) return
            const key = name.toLowerCase()
            if (seenSubTags.has(key) || seenGenres.has(key)) return
            seenSubTags.add(key)
            subTags.push(name)
        })
    }

    return {
        synopsis,
        releaseYear,
        developer,
        publisher,
        esrbRating,
        subTags,
        communityRating,
        screenshots,
        genres,
    }
}

const COMPLETED_PROGRESS_STATUSES = new Set(['jogo zerado', 'zerado', 'platinado'])
const PLAYING_PROGRESS_STATUSES = new Set(['jogando'])

const normalizeProgressStatus = (status) =>
    String(status || '')
        .trim()
        .toLowerCase()

export const computePlayProgress = (hoursPlayed, hltbMainHours, status = '') => {
    const normalizedStatus = normalizeProgressStatus(status)
    const played = Number(hoursPlayed)
    const hasPersonalHours = Number.isFinite(played) && played > 0
    const main = Number(hltbMainHours)
    const hasMain = Number.isFinite(main) && main > 0
    const roundedPlayed = hasPersonalHours ? Math.round(played) : 0
    const roundedMain = hasMain ? Math.round(main) : 0

    // Somente jogos efetivamente zerados/platinados podem exibir "Concluído" (100%)
    if (COMPLETED_PROGRESS_STATUSES.has(normalizedStatus)) {
        const label =
            roundedPlayed > 0
                ? `Concluído · ${roundedPlayed}h jogadas`
                : roundedMain > 0
                  ? `Concluído · ~${roundedMain}h de história`
                  : 'Concluído'
        return {
            percent: 100,
            hoursPlayed: roundedPlayed || roundedMain,
            targetHours: roundedMain,
            completed: true,
            label,
        }
    }

    // Somente status "Jogando" com horas pessoais reais exibe progresso em campanha (nunca "Concluído")
    if (PLAYING_PROGRESS_STATUSES.has(normalizedStatus) && hasPersonalHours) {
        if (hasMain) {
            if (played < main) {
                const percent = clamp(Math.round((played / main) * 100), 1, 99)
                return {
                    percent,
                    hoursPlayed: roundedPlayed,
                    targetHours: roundedMain,
                    completed: false,
                    label: `${roundedPlayed}h jogadas de ${roundedMain}h`,
                }
            }
            return {
                percent: 100,
                hoursPlayed: roundedPlayed,
                targetHours: roundedMain,
                completed: false,
                label: `${roundedPlayed}h jogadas (história ~${roundedMain}h)`,
            }
        }
        return {
            percent: 100,
            hoursPlayed: roundedPlayed,
            targetHours: 0,
            completed: false,
            label: `${roundedPlayed}h jogadas`,
        }
    }

    // Coleção, Backlog, Desejado, À venda, Vendido, etc.: nunca exibem progresso falso
    return null
}

export const computeCostPerHour = (pricePaid, hltbMainHours) => {
    const price = Number(pricePaid)
    const hours = Number(hltbMainHours)
    if (!Number.isFinite(price) || !Number.isFinite(hours) || price <= 0 || hours <= 0) {
        return null
    }
    const perHour = price / hours
    if (!Number.isFinite(perHour) || perHour <= 0) return null
    return `R$ ${perHour.toFixed(2).replace('.', ',')}/h`
}

export const computeRemainingHoursLabel = (hoursPlayed, hltbMainHours, status = '') => {
    if (!PLAYING_PROGRESS_STATUSES.has(normalizeProgressStatus(status))) {
        return null
    }
    const played = Number(hoursPlayed)
    const main = Number(hltbMainHours)
    if (!Number.isFinite(played) || !Number.isFinite(main) || played <= 0 || main <= 0) {
        return null
    }
    if (played >= main) return null
    const remaining = Math.max(1, Math.round(main - played))
    return `Faltam ~${remaining}h para fechar a história`
}

export const resolveVaultHighlightBadge = (game) => {
    const status = String(game?.status || '').toLowerCase()
    const mc = Number(game?.metacritic)
    if (status.includes('platin')) return 'Platinado'
    if (Number.isFinite(mc) && mc >= 90) return 'Elite 90+'
    if (status === 'jogando') return 'Em Campanha'
    return null
}

export const pickRandomShowcaseIndex = (currentIndex, totalCount, rng = Math.random) => {
    const total = Math.max(0, Math.floor(Number(totalCount) || 0))
    if (total <= 1) return 0
    const cur = clamp(Math.round(Number(currentIndex) || 0), 0, total - 1)
    const raw = typeof rng === 'function' ? Number(rng()) : Math.random()
    const safeRand = Number.isFinite(raw) ? clamp(raw, 0, 0.9999999) : 0
    const slot = Math.floor(safeRand * (total - 1))
    return slot >= cur ? slot + 1 : slot
}

export const resolveIndexFromRailRatio = (ratio, totalCount) => {
    const total = Math.max(0, Math.floor(Number(totalCount) || 0))
    if (total <= 1) return 0
    const r = Number.isFinite(Number(ratio)) ? clamp(Number(ratio), 0, 1) : 0
    return clamp(Math.round(r * (total - 1)), 0, total - 1)
}

export const shouldUseLandscapeBoxFrame = (naturalWidth, naturalHeight) => {
    const w = Number(naturalWidth)
    const h = Number(naturalHeight)
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return false
    return w > h * 1.22
}

export const resolveNeighborTitles = (games, activeIndex = 0) => {
    if (!Array.isArray(games) || games.length === 0) {
        return { prevTitle: null, nextTitle: null }
    }
    const idx = clamp(Math.round(Number(activeIndex) || 0), 0, games.length - 1)
    const prevRaw = idx > 0 ? games[idx - 1]?.title : null
    const nextRaw = idx < games.length - 1 ? games[idx + 1]?.title : null
    return {
        prevTitle: typeof prevRaw === 'string' && prevRaw.trim() ? prevRaw.trim() : null,
        nextTitle: typeof nextRaw === 'string' && nextRaw.trim() ? nextRaw.trim() : null,
    }
}

const extractLocalGenres = (game) => {
    const seen = new Set()
    const genres = []
    const pushGenre = (raw) => {
        if (genres.length >= MAX_SHOWCASE_GENRES) return
        const clean = String(raw || '').trim()
        if (!clean) return
        const key = clean.toLowerCase()
        if (seen.has(key)) return
        seen.add(key)
        genres.push(clean)
    }

    if (typeof game?.genre === 'string' && game.genre.trim()) {
        game.genre.split(/[,/|]+/).forEach(pushGenre)
    }
    if (Array.isArray(game?.tags)) {
        game.tags.forEach((t) => {
            if (typeof t === 'string' && /^genre:/i.test(t)) {
                pushGenre(t.replace(/^genre:/i, ''))
            }
        })
    }
    return genres
}

// Lê exclusivamente horas pessoais explícitas (hours_played).
// Nunca lê game.playtime (média comunitária RAWG) nem tags Time:Xh (poluídas pelo fallback RAWG em main.js).
const extractPersonalHoursPlayed = (game) => {
    const direct = Number(game?.hours_played)
    return Number.isFinite(direct) && direct > 0 ? direct : 0
}

const formatBRL = (value) => {
    const num = Number(value)
    if (!Number.isFinite(num) || num <= 0) return null
    return `R$ ${num.toFixed(2).replace('.', ',')}`
}

export const formatSpatialCounter = (activeIndex, totalCount) => {
    const total = Math.max(0, Math.floor(Number(totalCount) || 0))
    if (total === 0) return '00 / 00'
    const current = clamp(Math.round(Number(activeIndex) || 0) + 1, 1, total)
    const width = Math.max(2, String(total).length)
    return `${String(current).padStart(width, '0')} / ${String(total).padStart(width, '0')}`
}

export const buildShowcaseItemModel = (game, index = 0, { isSharedMode = false } = {}) => {
    const safeGame = game && typeof game === 'object' ? game : {}
    const { hltb, visibleTags } = parseCardHLTBAndVisibleTags(safeGame.tags || [])
    const safeIndex = Math.max(0, Math.floor(Number(index) || 0)) + 1
    const indexLabel = String(safeIndex).padStart(2, '0')

    let displayPrice = null
    let effectivePriceNum = 0
    if (!isSharedMode) {
        if (safeGame.status === 'À venda' || safeGame.status === 'Vendido') {
            effectivePriceNum = Number(safeGame.price_sold) > 0 ? Number(safeGame.price_sold) : Number(safeGame.price_paid) || 0
            displayPrice = formatBRL(safeGame.price_sold) || formatBRL(safeGame.price_paid)
        } else {
            effectivePriceNum = Number(safeGame.price_paid) || 0
            displayPrice = formatBRL(safeGame.price_paid)
        }
    }

    const costPerHour = !isSharedMode ? computeCostPerHour(effectivePriceNum, hltb.main) : null

    const personalNote = !isSharedMode && typeof safeGame.notes === 'string' && safeGame.notes.trim()
        ? sanitizeSynopsisText(safeGame.notes, 160)
        : null

    const safeStatus = String(safeGame.status || 'Coleção').trim() || 'Coleção'
    const hoursPlayed = extractPersonalHoursPlayed(safeGame)
    const playProgress = computePlayProgress(hoursPlayed, hltb.main, safeStatus)
    const remainingHoursLabel = computeRemainingHoursLabel(hoursPlayed, hltb.main, safeStatus)
    const highlightBadge = resolveVaultHighlightBadge(safeGame)
    const genres = extractLocalGenres(safeGame)
    const mc = Number(safeGame.metacritic)

    return {
        indexLabel,
        title: String(safeGame.title || 'Sem título').trim() || 'Sem título',
        platform: String(safeGame.platform || 'Outros').trim() || 'Outros',
        status: safeStatus,
        metacritic: Number.isFinite(mc) && mc > 0 ? Math.round(mc) : null,
        hltb,
        genres,
        hoursPlayed,
        playProgress,
        remainingHoursLabel,
        highlightBadge,
        visibleTags: visibleTags.slice(0, MAX_SHOWCASE_VISIBLE_TAGS),
        displayPrice,
        costPerHour,
        personalNote,
        imageUrl: typeof safeGame.image_url === 'string' && safeGame.image_url.trim() ? safeGame.image_url.trim() : '',
    }
}
