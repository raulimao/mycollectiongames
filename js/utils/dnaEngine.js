/**
 * Motor puro do DESCOBERTA DNA 2.0 (sem DOM / sem fetch).
 *
 * Responsabilidades:
 * - Perfil ponderado por engajamento real (incluindo Zerado, Vendido=0 e Abandonado=-1.5)
 * - Fallback para game.genre sem diluir o denominador
 * - Aprendizado negativo Rocchio (jogos ignorados + abandonados)
 * - Similaridade de Cosseno calibrada (L2) + qualidade bayesiana (anti-1-voto)
 * - Re-ranking MMR + diversidade de franquias + explicações rastreáveis
 * - Deduplicação canônica unificada (reutilizando normalizeGameTitleKey)
 * - Resolução honesta de plataformas e badge anti-XSS
 */

import { escapeHtml } from './sanitize.js'
import { normalizeGameTitleKey } from './tvHelpers.js'

export const STATUS_WEIGHTS = {
    platinado: 4.5,
    'jogo zerado': 3.5,
    zerado: 3.5,
    jogando: 2.5,
    desejado: 1.5,
    coleção: 1.0,
    colecao: 1.0,
    backlog: 0.5,
    'à venda': 0,
    'a venda': 0,
    vendido: 0,
    abandonado: -1.5,
}

export const PLATFORM_TO_RAWG_IDS = {
    PC: [4],
    'PlayStation 5': [187],
    'PlayStation 4': [18],
    'PlayStation 3': [16],
    'Xbox Series X/S': [186],
    'Xbox Series X': [186],
    'Xbox One': [1],
    'Xbox 360': [14],
    'Nintendo Switch': [7],
    'Nintendo Switch 2': [7],
    'Steam Deck': [4],
    Mobile: [3, 21],
}

export const RAWG_ID_TO_CANONICAL_PLATFORMS = {
    4: ['PC', 'Steam Deck'],
    187: ['PlayStation 5'],
    18: ['PlayStation 4'],
    16: ['PlayStation 3'],
    186: ['Xbox Series X/S', 'Xbox Series X'],
    1: ['Xbox One'],
    14: ['Xbox 360'],
    7: ['Nintendo Switch', 'Nintendo Switch 2'],
    3: ['Mobile'],
    21: ['Mobile'],
}

// Slugs oficiais aceitos pela API RAWG (/api/games?genres=...)
export const RAWG_VALID_GENRE_SLUGS = new Set([
    'action',
    'indie',
    'adventure',
    'role-playing-games-rpg',
    'strategy',
    'shooter',
    'casual',
    'simulation',
    'puzzle',
    'arcade',
    'platformer',
    'racing',
    'sports',
    'fighting',
    'family',
    'board-games',
    'educational',
    'card',
    'massively-multiplayer',
])

const KNOWN_FRANCHISE_PREFIXES = [
    'the legend of zelda',
    'assassins creed',
    'final fantasy',
    'grand theft auto',
    'resident evil',
    'metal gear',
    'dark souls',
    'super mario',
    'mario kart',
    'monster hunter',
    'call of duty',
    'red dead',
    'god of war',
    'the elder scrolls',
    'elder scrolls',
    'street fighter',
    'mortal kombat',
    'dragon quest',
    'fire emblem',
    'kingdom hearts',
    'tomb raider',
    'far cry',
    'mega man',
    'hollow knight',
    'metroid',
    'persona',
    'pokemon',
    'witcher',
    'xenoblade',
    'splatoon',
    'borderlands',
    'bioshock',
    'castlevania',
    'diablo',
    'fallout',
    'kirby',
    'yakuza',
    'sonic',
    'forza',
    'halo',
    'hades',
]

export const getStatusWeight = (status) => {
    const key = String(status || '')
        .trim()
        .toLowerCase()
    if (key in STATUS_WEIGHTS) return STATUS_WEIGHTS[key]
    return 1.0
}

export const normalizeFeatureKey = (raw = '') => {
    const base = String(raw || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim()

    if (!base) return ''
    if (
        base === 'rpg' ||
        base === 'jrpg' ||
        base.includes('role-playing') ||
        base.includes('role playing') ||
        base === 'action rpg' ||
        base === 'tactical rpg'
    ) {
        return 'rpg'
    }
    if (base === 'acao' || base === 'action') return 'action'
    if (base === 'aventura' || base === 'adventure') return 'adventure'
    if (base === 'estrategia' || base === 'strategy') return 'strategy'
    if (base === 'esportes' || base === 'sports') return 'sports'
    if (base === 'corrida' || base === 'racing') return 'racing'
    if (base === 'luta' || base === 'fighting') return 'fighting'
    if (base === 'plataforma' || base === 'platformer') return 'platformer'
    if (base === 'simulacao' || base === 'simulation') return 'simulation'
    if (base === 'tiro' || base === 'fps' || base === 'shooter') return 'shooter'

    return base.replace(/[^a-z0-9]/g, '')
}

export const mapGenreToRawgSlug = (rawGenre = '') => {
    const key = normalizeFeatureKey(rawGenre)
    if (!key) return ''
    if (key === 'rpg') return 'role-playing-games-rpg'
    if (key === 'boardgames') return 'board-games'
    if (key === 'massivelymultiplayer' || key === 'mmo' || key === 'mmorpg') return 'massively-multiplayer'

    const slug = String(rawGenre || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim()
        .replace(/\s+/g, '-')

    if (RAWG_VALID_GENRE_SLUGS.has(key)) return key
    if (RAWG_VALID_GENRE_SLUGS.has(slug)) return slug
    return ''
}

export const normalizePlatformName = (name = '') => {
    const low = String(name || '').toLowerCase()
    if (low.includes('playstation 5') || low === 'ps5') return 'PlayStation 5'
    if (low.includes('playstation 4') || low === 'ps4') return 'PlayStation 4'
    if (low.includes('playstation 3') || low === 'ps3') return 'PlayStation 3'
    if (low.includes('xbox series')) return 'Xbox Series X/S'
    if (low.includes('xbox one')) return 'Xbox One'
    if (low.includes('xbox 360')) return 'Xbox 360'
    if (low.includes('nintendo switch 2') || low.includes('switch 2')) return 'Nintendo Switch 2'
    if (low.includes('nintendo switch')) return 'Nintendo Switch'
    if (low.includes('steam deck')) return 'Steam Deck'
    if (low === 'pc') return 'PC'
    if (low.includes('ios') || low.includes('android') || low.includes('mobile')) return 'Mobile'
    return String(name || '').trim()
}

export const resolveCollectionPlatforms = (allGames = []) => {
    const games = Array.isArray(allGames) ? allGames : []
    const counts = {}

    for (const game of games) {
        const plat = String(game?.platform || '').trim()
        if (!plat) continue
        counts[plat] = (counts[plat] || 0) + 1
    }

    const sortedPlatforms = Object.entries(counts)
        .sort((a, b) => b[1] - a[1])
        .map(([plat]) => plat)

    const predominantPlatform = sortedPlatforms[0] || 'PC'

    const rawgIds = []
    for (const plat of sortedPlatforms) {
        const mapped = PLATFORM_TO_RAWG_IDS[plat]
        if (!mapped) continue
        for (const id of mapped) {
            if (!rawgIds.includes(id)) rawgIds.push(id)
        }
    }

    return {
        predominantPlatform,
        userPlatforms: sortedPlatforms,
        rawgIds,
        rawgPlatformsParam: rawgIds.join(','),
    }
}

export const resolveHonestPlatform = (candidatePlatforms = [], userPlatforms = [], preferredPlatform = null) => {
    const normalizedCandidate = Array.from(
        new Set(
            (Array.isArray(candidatePlatforms) ? candidatePlatforms : [])
                .map((p) => (typeof p === 'string' ? p : p?.platform?.name || ''))
                .map(normalizePlatformName)
                .filter(Boolean),
        ),
    )

    const normalizedUser = Array.isArray(userPlatforms) ? userPlatforms.filter(Boolean) : []
    const normalizedPreferred = preferredPlatform ? normalizePlatformName(preferredPlatform) : ''

    if (normalizedCandidate.length === 0) {
        return {
            targetPlatform: normalizedPreferred || normalizedUser[0] || 'PC',
            ownedMatch: false,
            platforms: [],
        }
    }

    const matchesCandidate = (plat) => {
        if (normalizedCandidate.includes(plat)) return true
        const rawgIds = PLATFORM_TO_RAWG_IDS[plat] || []
        for (const rid of rawgIds) {
            const equivalents = RAWG_ID_TO_CANONICAL_PLATFORMS[rid] || []
            if (equivalents.some((eq) => normalizedCandidate.includes(eq))) {
                return true
            }
        }
        return false
    }

    if (normalizedPreferred && matchesCandidate(normalizedPreferred)) {
        return {
            targetPlatform: normalizedPreferred,
            ownedMatch: true,
            platforms: normalizedCandidate,
        }
    }

    for (const userPlat of normalizedUser) {
        if (matchesCandidate(userPlat)) {
            return {
                targetPlatform: userPlat,
                ownedMatch: true,
                platforms: normalizedCandidate,
            }
        }
    }

    // Sem interseção com a coleção: NUNCA fabrica uma plataforma possuída — usa a 1ª plataforma real do jogo
    return {
        targetPlatform: normalizedCandidate[0],
        ownedMatch: false,
        platforms: normalizedCandidate,
    }
}

export const formatHonestPlatformBadge = (targetPlatformRaw = '', platformsList = [], options = {}) => {
    const ownedMatch = options.ownedMatch !== false
    const rawTarget = String(targetPlatformRaw || '').trim()
    const rawList = Array.isArray(platformsList)
        ? platformsList
              .map((p) => (typeof p === 'string' ? p : p?.platform?.name || ''))
              .map((p) => String(p).trim())
              .filter(Boolean)
        : []

    const deduped = []
    const pushUnique = (plat) => {
        if (plat && !deduped.includes(plat)) deduped.push(plat)
    }

    // Só coloca targetPlatform na frente se realmente pertencer às plataformas do jogo (ou se lista vazia / match possuído)
    const targetExistsInList = rawList.some((p) => p === rawTarget)
    if (rawTarget && (rawList.length === 0 || ownedMatch || targetExistsInList)) {
        pushUnique(rawTarget)
    }
    rawList.forEach(pushUnique)

    const targetPlatform = deduped[0] || 'Multiplataforma'
    const platforms = deduped.length > 0 ? deduped : [targetPlatform]
    const extraCount = Math.max(0, platforms.length - 1)
    const label = extraCount > 0 ? `${targetPlatform} +${extraCount}` : targetPlatform
    const tooltip = platforms.join(', ')

    return {
        targetPlatform,
        platforms,
        extraCount,
        label,
        tooltip,
        ownedMatch: Boolean(ownedMatch && rawList.length > 0),
        safeTargetPlatform: escapeHtml(targetPlatform),
        safeLabel: escapeHtml(label),
        safeTooltip: escapeHtml(tooltip),
        safePlatforms: platforms.map((p) => escapeHtml(p)),
    }
}

const normalizeL2 = (vectorMap) => {
    let sumSq = 0
    for (const val of Object.values(vectorMap)) {
        if (val > 0) sumSq += val * val
    }
    const norm = Math.sqrt(sumSq)
    const out = {}
    if (norm <= 0) return out
    for (const [k, v] of Object.entries(vectorMap)) {
        if (v > 0) out[k] = v / norm
    }
    return out
}

const extractGameFeatures = (game) => {
    const genres = []
    const subs = []
    let mainHours = 0

    const tags = Array.isArray(game?.tags) ? game.tags : []
    for (const rawTag of tags) {
        const tag = String(rawTag || '').trim()
        if (!tag) continue
        if (tag.startsWith('Genre:')) {
            const name = tag.substring(6).trim()
            if (name) genres.push(name)
        } else if (tag.startsWith('Sub:')) {
            const name = tag.substring(4).trim()
            if (name) subs.push(name)
        } else {
            const hltbMatch = tag.match(/^hltb:main:(\d+(?:\.\d+)?)h?$/i)
            if (hltbMatch) {
                const parsed = parseFloat(hltbMatch[1])
                if (parsed > 0) mainHours = parsed
            }
        }
    }

    // Fallback para coluna game.genre quando não há tags Genre:*
    if (genres.length === 0 && typeof game?.genre === 'string' && game.genre.trim()) {
        game.genre
            .split(/[,/•|;]/)
            .map((part) => part.trim())
            .filter(Boolean)
            .forEach((g) => genres.push(g))
    }

    return { genres, subs, mainHours }
}

/**
 * Constrói o perfil DNA 2.0 ponderado por engajamento real + feedback negativo Rocchio.
 */
export const buildUserDNAProfile = (allGames = [], ignoredMetaList = []) => {
    const games = Array.isArray(allGames) ? allGames : []
    const ignoredMetas = Array.isArray(ignoredMetaList) ? ignoredMetaList : []

    const positiveGenreRaw = {}
    const positiveSubRaw = {}
    const negativeGenreWeights = {}
    const negativeSubWeights = {}
    const displayNames = {}
    const anchorCandidates = []

    let contributingGames = 0
    let hoursSum = 0
    let hoursCount = 0

    for (const game of games) {
        const weight = getStatusWeight(game?.status)
        const { genres, subs, mainHours } = extractGameFeatures(game)

        if (mainHours > 0) {
            hoursSum += mainHours
            hoursCount++
        }

        // Nunca dilui o denominador com jogos sem gênero/subgênero ou peso zero (Vendido / À venda)
        if ((genres.length === 0 && subs.length === 0) || weight === 0) continue

        const uniqueGenreKeys = []
        const uniqueSubKeys = []

        for (const g of genres) {
            const key = normalizeFeatureKey(g)
            if (!key) continue
            if (!displayNames[key]) displayNames[key] = g
            if (!uniqueGenreKeys.includes(key)) uniqueGenreKeys.push(key)
        }
        for (const s of subs) {
            const key = normalizeFeatureKey(s)
            if (!key) continue
            if (!displayNames[key]) displayNames[key] = s
            if (!uniqueSubKeys.includes(key)) uniqueSubKeys.push(key)
        }

        if (weight > 0) {
            contributingGames++
            uniqueGenreKeys.forEach((k) => {
                positiveGenreRaw[k] = (positiveGenreRaw[k] || 0) + weight
            })
            uniqueSubKeys.forEach((k) => {
                positiveSubRaw[k] = (positiveSubRaw[k] || 0) + weight
            })
            if (game?.title) {
                anchorCandidates.push({
                    title: String(game.title).trim(),
                    status: String(game.status || 'Coleção').trim(),
                    weight,
                    metacritic: Number(game?.metacritic) || 0,
                    genreKeys: uniqueGenreKeys,
                    subKeys: uniqueSubKeys,
                })
            }
        } else if (weight < 0) {
            const negMag = Math.abs(weight)
            uniqueGenreKeys.forEach((k) => {
                negativeGenreWeights[k] = (negativeGenreWeights[k] || 0) + negMag
            })
            uniqueSubKeys.forEach((k) => {
                negativeSubWeights[k] = (negativeSubWeights[k] || 0) + negMag
            })
        }
    }

    // Aprendizado Negativo — Rocchio sobre jogos ignorados ("Não é pra mim")
    const ROCCHIO_GENRE_STEP = 0.7
    const ROCCHIO_SUB_STEP = 0.5
    for (const meta of ignoredMetas) {
        const metaGenres = Array.isArray(meta?.genres) ? meta.genres : []
        const metaTags = Array.isArray(meta?.tags) ? meta.tags : []
        metaGenres.forEach((g) => {
            const k = normalizeFeatureKey(typeof g === 'string' ? g : g?.name)
            if (k) negativeGenreWeights[k] = (negativeGenreWeights[k] || 0) + ROCCHIO_GENRE_STEP
        })
        metaTags.forEach((t) => {
            const k = normalizeFeatureKey(typeof t === 'string' ? t : t?.name)
            if (k) negativeSubWeights[k] = (negativeSubWeights[k] || 0) + ROCCHIO_SUB_STEP
        })
    }

    // Ajuste Rocchio com piso de segurança (nunca zera todo o perfil positivo)
    const ROCCHIO_BETA = 0.55
    const adjustedGenreWeights = {}
    for (const [k, posVal] of Object.entries(positiveGenreRaw)) {
        const negVal = negativeGenreWeights[k] || 0
        const floor = posVal * 0.15
        adjustedGenreWeights[k] = Math.max(floor, posVal - ROCCHIO_BETA * negVal)
    }

    const adjustedSubWeights = {}
    for (const [k, posVal] of Object.entries(positiveSubRaw)) {
        const negVal = negativeSubWeights[k] || 0
        const floor = posVal * 0.15
        adjustedSubWeights[k] = Math.max(floor, posVal - ROCCHIO_BETA * negVal)
    }

    const genreVector = normalizeL2(adjustedGenreWeights)
    const subVector = normalizeL2(adjustedSubWeights)

    const sortedGenreEntries = Object.entries(adjustedGenreWeights).sort((a, b) => b[1] - a[1])
    const sortedSubEntries = Object.entries(adjustedSubWeights).sort((a, b) => b[1] - a[1])

    const maxGenreVal = sortedGenreEntries[0]?.[1] || 1
    const maxSubVal = sortedSubEntries[0]?.[1] || 1

    // Mapas retrocompatíveis (0..1 relativos ao pico para gráficos Radar)
    const genresLegacy = {}
    for (const [k, v] of sortedGenreEntries) {
        genresLegacy[displayNames[k] || k] = v / maxGenreVal
    }
    const subsLegacy = {}
    for (const [k, v] of sortedSubEntries) {
        subsLegacy[displayNames[k] || k] = v / maxSubVal
    }

    const topGenres = sortedGenreEntries.slice(0, 5).map(([k]) => displayNames[k] || k)
    const bottomGenres = sortedGenreEntries.slice(-3).map(([k]) => displayNames[k] || k)
    const topSubs = sortedSubEntries.slice(0, 8).map(([k]) => displayNames[k] || k)
    const topGenreSlugs = Array.from(
        new Set(topGenres.map(mapGenreToRawgSlug).filter((s) => RAWG_VALID_GENRE_SLUGS.has(s))),
    )

    // Até 40 âncoras diversificadas por engajamento + metacritic (elimina viés alfabético A/B)
    const anchorGames = anchorCandidates
        .sort(
            (a, b) =>
                b.weight - a.weight ||
                (b.metacritic || 0) - (a.metacritic || 0) ||
                deterministicTextHash(b.title) - deterministicTextHash(a.title),
        )
        .slice(0, 40)

    return {
        genres: genresLegacy,
        subs: subsLegacy,
        genreWeights: adjustedGenreWeights,
        subWeights: adjustedSubWeights,
        genreVector,
        subVector,
        negativeGenreWeights,
        negativeSubWeights,
        displayNames,
        topGenres,
        bottomGenres,
        topSubs,
        topGenreSlugs,
        anchorGames,
        avgHours: hoursCount > 0 ? Math.round(hoursSum / hoursCount) : 15,
        totalGames: games.length,
        contributingGames,
    }
}

export const extractFranchiseKey = (title = '') => {
    const cleaned = String(title || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/['’`]/g, '')
        .replace(/[^a-z0-9:\-\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()

    if (!cleaned) return ''

    for (const prefix of KNOWN_FRANCHISE_PREFIXES) {
        if (cleaned === prefix || cleaned.startsWith(`${prefix} `) || cleaned.startsWith(`${prefix}:`)) {
            return prefix
        }
    }

    const head = cleaned.split(/[:\-–—]/)[0].trim()
    const words = head
        .replace(/\b(ii|iii|iv|v|vi|vii|viii|ix|x|\d+)\b/g, '')
        .trim()
        .split(/\s+/)
        .filter(Boolean)

    return words.slice(0, 2).join(' ')
}

const computeCosineWithUnitQuery = (featureKeys, userL2Vector) => {
    if (!featureKeys.length) return 0
    const unique = Array.from(new Set(featureKeys))
    let dot = 0
    for (const key of unique) {
        dot += userL2Vector[key] || 0
    }
    return Math.min(1, dot / Math.sqrt(unique.length))
}

const computeBayesianQuality = (candidate) => {
    const rating = Number(candidate?.rating) || 0
    const meta = Number(candidate?.metacritic) || 0
    const explicitVotes = Number(candidate?.ratings_count)
    const hasVotes = Number.isFinite(explicitVotes) && explicitVotes > 0

    // Média bayesiana para evitar jogos obscuros de 1 voto com nota 5.0
    const priorVotes = 50
    const priorMean = 3.55
    const effectiveVotes = hasVotes ? explicitVotes : meta >= 75 ? 120 : 40
    const bayesianStar = rating > 0 ? (effectiveVotes * rating + priorVotes * priorMean) / (effectiveVotes + priorVotes) : priorMean
    const ratingNorm = Math.min(1, Math.max(0, bayesianStar / 5))

    if (meta > 0) {
        const metaNorm = Math.min(1, Math.max(0, meta / 100))
        return metaNorm * 0.6 + ratingNorm * 0.4
    }
    return ratingNorm * 0.92
}

const GENERIC_GENRE_KEYS = new Set(['action', 'adventure', 'indie', 'casual'])

const deterministicTextHash = (text = '') => {
    const str = String(text || '')
    let hash = 2166136261
    for (let i = 0; i < str.length; i += 1) {
        hash ^= str.charCodeAt(i)
        hash = Math.imul(hash, 16777619)
    }
    return hash >>> 0
}

const normalizeStatusBucket = (status = '') => {
    const s = String(status).trim().toLowerCase()
    if (s === 'platinado') return 'platinado'
    if (s === 'jogo zerado' || s === 'zerado') return 'zerado'
    if (s === 'jogando') return 'jogando'
    if (s === 'desejado') return 'desejado'
    return 'colecao'
}

const formatSingleAnchorReason = (anchor) => {
    const bucket = normalizeStatusBucket(anchor.status)
    const title = anchor.title
    if (bucket === 'platinado') return `Porque você platinou ${title}`
    if (bucket === 'zerado') return `Porque você zerou ${title}`
    if (bucket === 'jogando') return `Pelo que você está jogando em ${title}`
    if (bucket === 'desejado') return `Alinhado com ${title} da sua lista de desejos`
    return `Combina com ${title} da sua coleção`
}

const formatPairAnchorReason = (a1, a2) => {
    const b1 = normalizeStatusBucket(a1.status)
    const b2 = normalizeStatusBucket(a2.status)

    if (b1 === b2) {
        if (b1 === 'platinado') return `Porque você platinou ${a1.title} e ${a2.title}`
        if (b1 === 'zerado') return `Porque você zerou ${a1.title} e ${a2.title}`
        if (b1 === 'jogando') return `Pelo que você está jogando em ${a1.title} e ${a2.title}`
        if (b1 === 'desejado') return `Alinhado com ${a1.title} e ${a2.title} da sua lista de desejos`
        return `Combina com ${a1.title} e ${a2.title} da sua coleção`
    }

    if ((b1 === 'platinado' || b1 === 'zerado') && b2 === 'jogando') {
        const v1 = b1 === 'platinado' ? 'platinou' : 'zerou'
        return `Porque você ${v1} ${a1.title} e está jogando ${a2.title}`
    }
    if ((b1 === 'platinado' || b1 === 'zerado') && b2 === 'desejado') {
        const v1 = b1 === 'platinado' ? 'platinou' : 'zerou'
        return `Porque você ${v1} ${a1.title} e deseja ${a2.title}`
    }
    if ((b1 === 'platinado' || b1 === 'zerado') && b2 === 'colecao') {
        const v1 = b1 === 'platinado' ? 'platinou' : 'zerou'
        return `Porque você ${v1} ${a1.title} e tem ${a2.title} na coleção`
    }
    if (b1 === 'platinado' && b2 === 'zerado') {
        return `Porque você platinou ${a1.title} e zerou ${a2.title}`
    }
    if (b1 === 'zerado' && b2 === 'platinado') {
        return `Porque você zerou ${a1.title} e platinou ${a2.title}`
    }

    // Demais combinações mistas: cita apenas a âncora principal com verbo 100% preciso
    return formatSingleAnchorReason(a1)
}

const scoreAnchorMatch = (candName, candGenreKeys, candSubKeys, anchor, usageCount = 0) => {
    let overlapScore = 0

    for (const gKey of anchor.genreKeys || []) {
        if (candGenreKeys.has(gKey)) {
            overlapScore += GENERIC_GENRE_KEYS.has(gKey) ? 1.1 : 2.6
        }
    }
    for (const sKey of anchor.subKeys || []) {
        if (candSubKeys.has(sKey) || candGenreKeys.has(sKey)) {
            overlapScore += 3.6
        }
    }

    if (overlapScore <= 0) return 0

    const weightBoost = 1 + Math.min(Number(anchor.weight) || 1, 4.5) * 0.16
    const metaBoost = 1 + (Number(anchor.metacritic) || 75) / 600
    const tieBreak = (deterministicTextHash(`${candName}::${anchor.title}`) % 100) / 1000
    const base = overlapScore * weightBoost * metaBoost + tieBreak

    // Orçamento de exposição: rotaciona âncoras já citadas no lote
    const rotationDivisor = 1 + usageCount * 1.45
    const capPenalty = usageCount >= 2 ? 0.12 : 1
    return (base / rotationDivisor) * capPenalty
}

const buildEditorialFallbackReason = (candidate, candGenres, candTags) => {
    const genrePair = candGenres.slice(0, 2).join(' & ')
    const primaryLabel = candTags[0] || candGenres[0] || ''
    const hash = deterministicTextHash(candidate?.name || '')

    if (genrePair && Number(candidate?.metacritic) >= 80) {
        return `Destaque em ${genrePair} · Metacritic ${candidate.metacritic}`
    }
    if (primaryLabel) {
        return hash % 2 === 0
            ? `Afinidade forte com seu gosto por ${primaryLabel}`
            : `Destaque editorial em ${primaryLabel}`
    }
    return 'Destaque editorial alinhado ao seu perfil'
}

export const buildMatchReason = (candidate, dnaProfile, anchorUsageCount = null) => {
    const candGenres = (Array.isArray(candidate?.genres) ? candidate.genres : [])
        .map((g) => (typeof g === 'string' ? g : g?.name || ''))
        .filter(Boolean)
    const candTags = (Array.isArray(candidate?.tags) ? candidate.tags : [])
        .map((t) => (typeof t === 'string' ? t : t?.name || ''))
        .filter(Boolean)

    const candGenreKeys = new Set(candGenres.map(normalizeFeatureKey).filter(Boolean))
    const candSubKeys = new Set(candTags.map(normalizeFeatureKey).filter(Boolean))
    const candName = String(candidate?.name || candidate?.title || '')

    const anchors = Array.isArray(dnaProfile?.anchorGames) ? dnaProfile.anchorGames : []
    const getUsage = (title) => (anchorUsageCount ? anchorUsageCount.get(title) || 0 : 0)

    const scoredAnchors = anchors
        .map((anchor) => {
            const usage = getUsage(anchor.title)
            const score = scoreAnchorMatch(candName, candGenreKeys, candSubKeys, anchor, usage)
            return { anchor, score, usage }
        })
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score)

    // Se todas as âncoras compatíveis já atingiram o orçamento de 2 usos no lote, usa frase editorial variada
    const freshAnchors = anchorUsageCount
        ? scoredAnchors.filter((item) => item.usage < 2)
        : scoredAnchors

    if (freshAnchors.length === 0) {
        return buildEditorialFallbackReason(candidate, candGenres, candTags)
    }

    const first = freshAnchors[0]
    const second =
        freshAnchors.length >= 2 &&
        freshAnchors[1].score >= first.score * 0.72 &&
        freshAnchors[1].usage === 0 &&
        first.usage === 0
            ? freshAnchors[1]
            : null

    if (second) {
        const pairedText = formatPairAnchorReason(first.anchor, second.anchor)
        const citedSecond = pairedText.includes(second.anchor.title)
        if (anchorUsageCount) {
            anchorUsageCount.set(first.anchor.title, first.usage + 1)
            if (citedSecond) {
                anchorUsageCount.set(second.anchor.title, second.usage + 1)
            }
        }
        return pairedText
    }

    if (anchorUsageCount) {
        anchorUsageCount.set(first.anchor.title, first.usage + 1)
    }
    return formatSingleAnchorReason(first.anchor)
}

/**
 * Calcula quantos cards renderizar na grade mantendo fileiras completas (múltiplo exato de colunas)
 * enquanto `hasMore === true`, liberando o restante apenas no fim da trilha (`hasMore === false`).
 */
export const computeAlignedCardSlice = (totalCards = 0, columnCount = 1, { hasMore = false, batchRows = 2 } = {}) => {
    const safeTotal = Math.max(0, Math.floor(Number(totalCards) || 0))
    const cols = Math.max(1, Math.floor(Number(columnCount) || 1))
    const rows = Math.max(1, Math.floor(Number(batchRows) || 2))
    const batchSize = cols * rows

    if (!hasMore || cols <= 1 || safeTotal < cols) {
        return { visibleCount: safeTotal, bufferedCount: 0, batchSize }
    }

    const aligned = Math.floor(safeTotal / cols) * cols
    return {
        visibleCount: aligned,
        bufferedCount: safeTotal - aligned,
        batchSize,
    }
}

const scoreSingleCandidate = (candidate, dnaProfile) => {
    const genreKeys = (Array.isArray(candidate?.genres) ? candidate.genres : [])
        .map((g) => normalizeFeatureKey(typeof g === 'string' ? g : g?.name))
        .filter(Boolean)
    const subKeys = (Array.isArray(candidate?.tags) ? candidate.tags : [])
        .map((t) => normalizeFeatureKey(typeof t === 'string' ? t : t?.name))
        .filter(Boolean)

    const quality = computeBayesianQuality(candidate)
    const hasDNA = dnaProfile && Object.keys(dnaProfile.genreVector || {}).length > 0

    if (!hasDNA) {
        return Math.min(96, Math.max(40, Math.round(quality * 94)))
    }

    const genreCosine = computeCosineWithUnitQuery(genreKeys, dnaProfile.genreVector || {})
    const subCosine = computeCosineWithUnitQuery(subKeys, dnaProfile.subVector || {})

    // Penalidade negativa (jogos abandonados + ignorados)
    const negGenres = dnaProfile.negativeGenreWeights || {}
    const negSubs = dnaProfile.negativeSubWeights || {}
    let negHits = 0
    for (const k of genreKeys) {
        if (negGenres[k] > 0) negHits += Math.min(1, negGenres[k] / 2)
    }
    for (const k of subKeys) {
        if (negSubs[k] > 0) negHits += Math.min(0.5, negSubs[k] / 3)
    }
    const negPenalty = Math.min(0.28, negHits * 0.16)

    // Calibração: afinidade real + qualidade bayesiana + bônus de subgênero
    const baseBoost = genreCosine > 0 ? 0.14 : 0
    const subBoost = subCosine > 0 ? Math.min(0.1, subCosine * 0.14) : 0
    const rawScore = baseBoost + genreCosine * 0.56 + quality * 0.28 + subBoost - negPenalty

    return Math.min(98, Math.max(10, Math.round(rawScore * 100)))
}

const featureJaccard = (setA, setB) => {
    if (!setA.size || !setB.size) return 0
    let inter = 0
    for (const v of setA) {
        if (setB.has(v)) inter++
    }
    const union = setA.size + setB.size - inter
    return union > 0 ? inter / union : 0
}

/**
 * Re-ranking determinístico com Maximal Marginal Relevance (MMR) e teto por franquia.
 */
export const rerankWithMMR = (scoredItems, { limit = 10, lambda = 0.78, maxPerFranchise = 2 } = {}) => {
    if (!Array.isArray(scoredItems) || scoredItems.length === 0) return []
    const safeLimit = Math.max(1, Number(limit) || 10)
    const safeMaxFranchise = Math.max(1, Number(maxPerFranchise) || 2)

    const pool = [...scoredItems].sort(
        (a, b) =>
            b.matchScore - a.matchScore ||
            (Number(b.metacritic) || 0) - (Number(a.metacritic) || 0) ||
            String(a.name || '').localeCompare(String(b.name || '')),
    )

    const selected = []
    const franchiseCounts = new Map()
    const remaining = pool.map((item) => ({
        item,
        franchise: extractFranchiseKey(item.name),
        features: new Set([
            ...(item.genres || []).map(normalizeFeatureKey),
            ...(item.tags || []).map(normalizeFeatureKey),
        ]),
    }))

    while (selected.length < safeLimit && remaining.length > 0) {
        let bestIdx = -1
        let bestMmr = -Infinity

        for (let i = 0; i < remaining.length; i++) {
            const cand = remaining[i]
            if (cand.franchise && (franchiseCounts.get(cand.franchise) || 0) >= safeMaxFranchise) {
                continue
            }

            const rel = (cand.item.matchScore || 0) / 100
            let maxSim = 0
            for (const picked of selected) {
                let sim = featureJaccard(cand.features, picked.features)
                if (cand.franchise && cand.franchise === picked.franchise) {
                    sim = Math.max(sim, 0.9)
                }
                if (sim > maxSim) maxSim = sim
            }

            const mmr = selected.length === 0 ? rel : lambda * rel - (1 - lambda) * maxSim
            if (mmr > bestMmr) {
                bestMmr = mmr
                bestIdx = i
            }
        }

        if (bestIdx === -1) break

        const chosen = remaining.splice(bestIdx, 1)[0]
        selected.push(chosen)
        if (chosen.franchise) {
            franchiseCounts.set(chosen.franchise, (franchiseCounts.get(chosen.franchise) || 0) + 1)
        }
    }

    return selected.map((s) => s.item)
}

const BASE_WORK_TRAILING_SUFFIX_PATTERNS = [
    /\s*\((?:19|20)\d{2}\)\s*$/i,
    /[\s:\-–—/|]+(?:the\s+complete\s+story|game\s+of\s+the\s+year\s+edition|game\s+of\s+the\s+year|definitive\s+edition|complete\s+edition|ultimate\s+edition|anniversary\s+edition|deluxe\s+edition|switch\s+edition|director['’]?s\s+cut|directors\s+cut|next[\s-]gen|remastered|remake|definitive|complete|ultimate|anniversary|deluxe|goty|royal|golden|reload|vengeance|portable|fes|hd|dx|3d)\s*$/i,
]

/**
 * Normaliza o título para chave de obra-base removendo anos entre parênteses no final
 * e sufixos canônicos de remake/edição/relançamento sem afetar spin-offs ou sequências.
 */
export const normalizeBaseWorkKey = (title = '') => {
    let normalized = String(title || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[’‘]/g, "'")
        .toLowerCase()
        .trim()

    let changed = true
    let guard = 0
    while (changed && guard < 6) {
        changed = false
        guard += 1
        for (const pattern of BASE_WORK_TRAILING_SUFFIX_PATTERNS) {
            const next = normalized.replace(pattern, '').trim()
            if (next && next !== normalized) {
                normalized = next
                changed = true
            }
        }
    }

    return normalized.replace(/[^a-z0-9]/g, '')
}

/**
 * Pipeline completo de pontuação, deduplicação canônica + obra-base (remakes/versões), plataforma honesta, explicação e MMR.
 */
export const scoreAndRankCandidates = (
    candidates = [],
    dnaProfile = {},
    {
        allGames = [],
        ignoredIds = new Set(),
        excludeTitleKeys = new Set(),
        preferredPlatform = null,
        limit = 10,
        maxPerFranchise = 2,
        reasonPrefix = '',
    } = {},
) => {
    const safeAllGames = Array.isArray(allGames) ? allGames : []
    const ownedTitleKeys = new Set(
        safeAllGames
            .map((g) => normalizeGameTitleKey(g?.title || g?.name || ''))
            .filter(Boolean),
    )
    const ownedBaseWorkKeys = new Set(
        safeAllGames
            .map((g) => normalizeBaseWorkKey(g?.title || g?.name || ''))
            .filter(Boolean),
    )

    const ignoredIdSet = ignoredIds instanceof Set ? ignoredIds : new Set(ignoredIds || [])
    const extraExcluded = excludeTitleKeys instanceof Set ? excludeTitleKeys : new Set(excludeTitleKeys || [])
    const { userPlatforms } = resolveCollectionPlatforms(safeAllGames)
    const seenKeys = new Set()
    const seenBaseWorkKeys = new Set()

    const scored = []

    for (const raw of Array.isArray(candidates) ? candidates : []) {
        if (!raw || !raw.name) continue
        if (ignoredIdSet.has(raw.id) || ignoredIdSet.has(Number(raw.id)) || ignoredIdSet.has(String(raw.id))) {
            continue
        }

        const canonicalKey = normalizeGameTitleKey(raw.name)
        const baseWorkKey = normalizeBaseWorkKey(raw.name)
        if (!canonicalKey) continue
        if (
            ownedTitleKeys.has(canonicalKey) ||
            (baseWorkKey && ownedBaseWorkKeys.has(baseWorkKey)) ||
            extraExcluded.has(canonicalKey) ||
            seenKeys.has(canonicalKey) ||
            (baseWorkKey && seenBaseWorkKeys.has(baseWorkKey))
        ) {
            continue
        }
        seenKeys.add(canonicalKey)
        if (baseWorkKey) seenBaseWorkKeys.add(baseWorkKey)

        const genres = (Array.isArray(raw.genres) ? raw.genres : [])
            .map((g) => (typeof g === 'string' ? g : g?.name || ''))
            .filter(Boolean)
        const tags = (Array.isArray(raw.tags) ? raw.tags : [])
            .slice(0, 6)
            .map((t) => (typeof t === 'string' ? t : t?.name || ''))
            .filter(Boolean)
        const screenshots = (Array.isArray(raw.short_screenshots) ? raw.short_screenshots : [])
            .map((s) => (typeof s === 'string' ? s : s?.image || ''))
            .filter(Boolean)
            .slice(1, 4)

        const platformResolution = resolveHonestPlatform(raw.platforms || [], userPlatforms, preferredPlatform)
        const matchScore = scoreSingleCandidate(raw, dnaProfile)

        const rec = {
            id: raw.id,
            name: raw.name,
            image: raw.background_image || raw.image || '',
            screenshots,
            rating: raw.rating || 0,
            ratingsCount: raw.ratings_count || 0,
            metacritic: raw.metacritic || null,
            released: raw.released || '',
            genres,
            tags,
            platforms: platformResolution.platforms,
            targetPlatform: platformResolution.targetPlatform,
            ownedPlatformMatch: platformResolution.ownedMatch,
            matchScore,
            slug: raw.slug || '',
            reason: '',
        }

        scored.push(rec)
    }

    const ranked = rerankWithMMR(scored, { limit, maxPerFranchise })
    const anchorUsageCount = new Map()
    for (const rec of ranked) {
        rec.reason =
            buildMatchReason(rec, dnaProfile, anchorUsageCount) ||
            (reasonPrefix && rec.genres[0] ? `${reasonPrefix} ${rec.genres[0]}` : 'Destaque editorial alinhado ao seu perfil')
    }

    return ranked
}

/**
 * Gera assinatura determinística do estado do DNA + ignorados + trilha + plataformas para cache em IndexedDB.
 */
export const computeDNASignature = (dnaProfile = {}, ignoredIds = [], trackKey = 'top', platformsParam = '', tuning = '') => {
    const genreSig = Object.entries(dnaProfile.genreWeights || {})
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([k, v]) => `${k}:${Math.round(v * 100)}`)
        .join('|')

    const negSig = Object.entries(dnaProfile.negativeGenreWeights || {})
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([k, v]) => `${k}:${Math.round(v * 100)}`)
        .join('|')

    const ignoredSig = Array.from(new Set((Array.isArray(ignoredIds) ? ignoredIds : []).map(String)))
        .sort()
        .join(',')

    return `dna2::${trackKey}::${platformsParam || 'all'}::${tuning || 'default'}::g[${genreSig}]::n[${negSig}]::i[${ignoredSig}]`
}

/**
 * Gera resumo visual normalizado (0..100%) do DNA do usuário para o Painel Visual da Fase 14.2.
 */
export const buildVisualDNASummary = (dnaProfile = {}, ignoredMetaList = [], allGames = []) => {
    const genreWeights = dnaProfile?.genreWeights || {}
    const displayNames = dnaProfile?.displayNames || {}
    const sorted = Object.entries(genreWeights)
        .filter(([, v]) => Number(v) > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)

    const maxWeight = sorted[0]?.[1] || 1
    const topGenres = sorted.map(([key, weight]) => ({
        key,
        name: displayNames[key] || key,
        percent: Math.min(100, Math.max(8, Math.round((weight / maxWeight) * 100))),
    }))

    const { userPlatforms } = resolveCollectionPlatforms(allGames)
    const topPlatforms = userPlatforms.slice(0, 6)
    const anchorGames = Array.isArray(dnaProfile?.anchorGames) ? dnaProfile.anchorGames : []
    const anchorCount = anchorGames.length
    const anchorTitles = anchorGames
        .slice(0, 3)
        .map((g) => g?.title)
        .filter(Boolean)
    const negativeSignalCount = Array.isArray(ignoredMetaList) ? ignoredMetaList.length : 0

    return {
        topGenres,
        topPlatforms,
        anchorCount,
        anchorTitles,
        negativeSignalCount,
        avgHours: Number(dnaProfile?.avgHours) || 15,
    }
}

/**
 * Gera barras editoriais limpas de afinidade (gêneros + subgêneros do jogo vs gosto do jogador)
 * e uma frase humana de conexão com jogos favoritos, sem jargão de ML.
 */
export const buildAffinityBreakdown = (candidate = {}, dnaProfile = {}) => {
    const genreWeights = dnaProfile?.genreWeights || {}
    const subWeights = dnaProfile?.subWeights || {}
    const displayNames = dnaProfile?.displayNames || {}
    const anchors = Array.isArray(dnaProfile?.anchorGames) ? dnaProfile.anchorGames : []

    const maxGenre = Math.max(0.0001, ...Object.values(genreWeights).map((v) => Number(v) || 0))
    const maxSub = Math.max(0.0001, ...Object.values(subWeights).map((v) => Number(v) || 0))

    const rawGenres = (Array.isArray(candidate?.genres) ? candidate.genres : [])
        .map((g) => (typeof g === 'string' ? g : g?.name || ''))
        .map((g) => String(g).trim())
        .filter(Boolean)
    const rawTags = (Array.isArray(candidate?.tags) ? candidate.tags : [])
        .map((t) => (typeof t === 'string' ? t : t?.name || ''))
        .map((t) => String(t).trim())
        .filter((t) => t && t.length <= 28)

    const seenKeys = new Set()
    const bars = []

    const pushFeature = (label, kind) => {
        const key = normalizeFeatureKey(label)
        if (!key || seenKeys.has(key)) return
        seenKeys.add(key)

        const weight = kind === 'genre' ? Number(genreWeights[key]) || 0 : Number(subWeights[key]) || 0
        const maxRef = kind === 'genre' ? maxGenre : maxSub
        const matched = weight > 0
        const percent = matched
            ? Math.min(100, Math.max(24, Math.round((weight / maxRef) * 100)))
            : kind === 'genre'
                ? 18
                : 12

        bars.push({
            label: displayNames[key] || label,
            percent,
            matched,
            kind,
        })
    }

    rawGenres.forEach((g) => pushFeature(g, 'genre'))
    rawTags.forEach((t) => pushFeature(t, 'sub'))

    // Ordena: afinidades reais primeiro por intensidade, depois gêneros exploratórios
    bars.sort((a, b) => Number(b.matched) - Number(a.matched) || b.percent - a.percent)
    const topBars = bars.slice(0, 5)

    // Se o jogo tiver poucos rótulos, complementa com até 3 traços do perfil do jogador para contexto visual
    if (topBars.length < 3) {
        const fallbackGenres = Object.entries(genreWeights)
            .filter(([, v]) => Number(v) > 0)
            .sort((a, b) => b[1] - a[1])
        for (const [k, v] of fallbackGenres) {
            if (topBars.length >= 4) break
            if (seenKeys.has(k)) continue
            seenKeys.add(k)
            topBars.push({
                label: displayNames[k] || k,
                percent: Math.min(100, Math.max(15, Math.round((Number(v) / maxGenre) * 100))),
                matched: false,
                kind: 'profile',
            })
        }
    }

    const candKeys = new Set([...rawGenres, ...rawTags].map(normalizeFeatureKey).filter(Boolean))
    const scoredAnchors = anchors
        .map((a) => {
            const overlap =
                (a.genreKeys || []).filter((k) => candKeys.has(k)).length * 2 +
                (a.subKeys || []).filter((k) => candKeys.has(k)).length * 1.5
            return { title: a.title, overlap, weight: Number(a.weight) || 0 }
        })
        .filter((a) => a.title && a.overlap > 0)
        .sort((a, b) => b.overlap - a.overlap || b.weight - a.weight)

    const matchedAnchors = scoredAnchors.slice(0, 2).map((a) => a.title)
    const matchedLabels = topBars.filter((b) => b.matched).slice(0, 2).map((b) => b.label)

    let headline = 'Combina com o estilo dos jogos mais marcantes da sua biblioteca.'
    if (matchedLabels.length > 0 && matchedAnchors.length >= 2) {
        headline = `Sintonia em ${matchedLabels.join(' e ')} — na mesma linha de ${matchedAnchors[0]} e ${matchedAnchors[1]}.`
    } else if (matchedLabels.length > 0 && matchedAnchors.length === 1) {
        headline = `Sintonia em ${matchedLabels.join(' e ')} — no mesmo espírito de ${matchedAnchors[0]}.`
    } else if (matchedAnchors.length > 0) {
        headline = `Selecionado pela proximidade com ${matchedAnchors.join(' e ')}.`
    } else if (matchedLabels.length > 0) {
        headline = `Forte afinidade com seu gosto por ${matchedLabels.join(' e ')}.`
    }

    return {
        bars: topBars,
        headline,
        matchedAnchors,
    }
}

/**
 * Resolve o filtro de sintonia de plataforma ('owned' | '<plataforma específica>' | 'all').
 */
export const resolvePlatformTuning = (platformFilter = 'owned', allGames = []) => {
    const raw = String(platformFilter || 'owned').trim()
    const low = raw.toLowerCase()

    if (low === 'all' || low === 'todas') {
        return { mode: 'all', platformName: null, rawgPlatformsParam: '' }
    }

    if (!raw || low === 'owned' || low === 'minhas') {
        const { rawgPlatformsParam } = resolveCollectionPlatforms(allGames)
        return { mode: 'owned', platformName: null, rawgPlatformsParam }
    }

    const normalized = normalizePlatformName(raw)
    const mappedIds = PLATFORM_TO_RAWG_IDS[normalized] || PLATFORM_TO_RAWG_IDS[raw] || []
    return {
        mode: 'specific',
        platformName: normalized,
        rawgPlatformsParam: mappedIds.join(','),
    }
}
