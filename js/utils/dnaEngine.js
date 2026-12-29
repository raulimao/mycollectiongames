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

export const resolveHonestPlatform = (candidatePlatforms = [], userPlatforms = []) => {
    const normalizedCandidate = Array.from(
        new Set(
            (Array.isArray(candidatePlatforms) ? candidatePlatforms : [])
                .map((p) => (typeof p === 'string' ? p : p?.platform?.name || ''))
                .map(normalizePlatformName)
                .filter(Boolean),
        ),
    )

    const normalizedUser = Array.isArray(userPlatforms) ? userPlatforms.filter(Boolean) : []

    if (normalizedCandidate.length === 0) {
        return {
            targetPlatform: normalizedUser[0] || 'PC',
            ownedMatch: false,
            platforms: [],
        }
    }

    for (const userPlat of normalizedUser) {
        if (normalizedCandidate.includes(userPlat)) {
            return {
                targetPlatform: userPlat,
                ownedMatch: true,
                platforms: normalizedCandidate,
            }
        }
        const userRawgIds = PLATFORM_TO_RAWG_IDS[userPlat] || []
        for (const rid of userRawgIds) {
            const equivalents = RAWG_ID_TO_CANONICAL_PLATFORMS[rid] || []
            if (equivalents.some((eq) => normalizedCandidate.includes(eq))) {
                return {
                    targetPlatform: userPlat,
                    ownedMatch: true,
                    platforms: normalizedCandidate,
                }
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

    const anchorGames = anchorCandidates
        .sort((a, b) => b.weight - a.weight || a.title.localeCompare(b.title))
        .slice(0, 12)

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

const statusToPortugueseVerb = (status = '') => {
    const s = String(status).trim().toLowerCase()
    if (s === 'platinado') return 'platinou'
    if (s === 'jogo zerado' || s === 'zerado') return 'zerou'
    if (s === 'jogando') return 'joga'
    if (s === 'desejado') return 'deseja'
    return 'curte'
}

export const buildMatchReason = (candidate, dnaProfile) => {
    const candGenres = (Array.isArray(candidate?.genres) ? candidate.genres : [])
        .map((g) => (typeof g === 'string' ? g : g?.name || ''))
        .filter(Boolean)
    const candTags = (Array.isArray(candidate?.tags) ? candidate.tags : [])
        .map((t) => (typeof t === 'string' ? t : t?.name || ''))
        .filter(Boolean)

    const candGenreKeys = new Set(candGenres.map(normalizeFeatureKey).filter(Boolean))
    const candSubKeys = new Set(candTags.map(normalizeFeatureKey).filter(Boolean))

    const anchors = Array.isArray(dnaProfile?.anchorGames) ? dnaProfile.anchorGames : []
    const matchedAnchors = anchors
        .map((anchor) => {
            const gOverlap = (anchor.genreKeys || []).filter((k) => candGenreKeys.has(k)).length
            const sOverlap = (anchor.subKeys || []).filter((k) => candSubKeys.has(k)).length
            const relevance = gOverlap * 2 + sOverlap * 1.5
            return { anchor, relevance }
        })
        .filter((item) => item.relevance > 0)
        .sort((a, b) => b.relevance * b.anchor.weight - a.relevance * a.anchor.weight)

    if (matchedAnchors.length >= 2) {
        const a1 = matchedAnchors[0].anchor
        const a2 = matchedAnchors[1].anchor
        const v1 = statusToPortugueseVerb(a1.status)
        const v2 = statusToPortugueseVerb(a2.status)
        if (v1 === v2) {
            return `Porque você ${v1} ${a1.title} e ${a2.title}`
        }
        return `Porque você ${v1} ${a1.title} e ${v2} ${a2.title}`
    }

    if (matchedAnchors.length === 1) {
        const a1 = matchedAnchors[0].anchor
        const v1 = statusToPortugueseVerb(a1.status)
        return `Porque você ${v1} ${a1.title}`
    }

    const primaryGenre = candGenres[0] || ''
    if (primaryGenre && candidate?.metacritic >= 80) {
        return `Destaque em ${primaryGenre} · Metacritic ${candidate.metacritic}`
    }
    if (primaryGenre) {
        return `Baseado no seu DNA de ${primaryGenre}`
    }
    return 'Selecionado pelo seu DNA Gamer'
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

/**
 * Pipeline completo de pontuação, deduplicação canônica, plataforma honesta, explicação e MMR.
 */
export const scoreAndRankCandidates = (
    candidates = [],
    dnaProfile = {},
    {
        allGames = [],
        ignoredIds = new Set(),
        excludeTitleKeys = new Set(),
        limit = 10,
        maxPerFranchise = 2,
        reasonPrefix = '',
    } = {},
) => {
    const ownedTitleKeys = new Set(
        (Array.isArray(allGames) ? allGames : [])
            .map((g) => normalizeGameTitleKey(g?.title || g?.name || ''))
            .filter(Boolean),
    )

    const ignoredIdSet = ignoredIds instanceof Set ? ignoredIds : new Set(ignoredIds || [])
    const extraExcluded = excludeTitleKeys instanceof Set ? excludeTitleKeys : new Set(excludeTitleKeys || [])
    const { userPlatforms } = resolveCollectionPlatforms(allGames)
    const seenKeys = new Set()

    const scored = []

    for (const raw of Array.isArray(candidates) ? candidates : []) {
        if (!raw || !raw.name) continue
        if (ignoredIdSet.has(raw.id) || ignoredIdSet.has(Number(raw.id)) || ignoredIdSet.has(String(raw.id))) {
            continue
        }

        const canonicalKey = normalizeGameTitleKey(raw.name)
        if (!canonicalKey) continue
        if (ownedTitleKeys.has(canonicalKey) || extraExcluded.has(canonicalKey) || seenKeys.has(canonicalKey)) {
            continue
        }
        seenKeys.add(canonicalKey)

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

        const platformResolution = resolveHonestPlatform(raw.platforms || [], userPlatforms)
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
            reason:
                buildMatchReason({ name: raw.name, genres, tags, metacritic: raw.metacritic }, dnaProfile) ||
                (reasonPrefix && genres[0] ? `${reasonPrefix} ${genres[0]}` : 'Baseado no seu DNA'),
        }

        scored.push(rec)
    }

    return rerankWithMMR(scored, { limit, maxPerFranchise })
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
    const anchorCount = Array.isArray(dnaProfile?.anchorGames) ? dnaProfile.anchorGames.length : 0
    const negativeSignalCount = Array.isArray(ignoredMetaList) ? ignoredMetaList.length : 0

    return {
        topGenres,
        topPlatforms,
        anchorCount,
        negativeSignalCount,
        avgHours: Number(dnaProfile?.avgHours) || 15,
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
