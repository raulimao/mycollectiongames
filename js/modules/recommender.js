/**
 * Game Recommender — Hybrid DNA + Multiplatform Smart Proxy Discovery
 *
 * Constrói o perfil "DNA Gamer" a partir da coleção do usuário (gêneros, subgêneros,
 * ponderados por status) e descobre novos jogos compatíveis com as plataformas reais
 * da coleção via Smart Proxy (/proxy/rawg/discover).
 */

import { postProxyJson } from '../services/proxy.js'
import { escapeHtml } from '../utils/sanitize.js'

const CACHE_KEY = 'recommender_cache_v3'
const IGNORED_KEY = 'recommender_ignored'
const CACHE_TTL = 6 * 60 * 60 * 1000 // 6 hours

// Mapeamento de plataformas do GameVault para IDs de plataforma da API RAWG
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

const RAWG_ID_TO_CANONICAL_PLATFORMS = {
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

// --- STATUS WEIGHTS ---
const STATUS_WEIGHT = {
    Platinado: 4,
    'Jogo Zerado': 3,
    Jogando: 2.5,
    Coleção: 1,
    'À venda': 0.5,
    Backlog: 0.5,
    Desejado: 1.5,
    Vendido: 0.2,
}

export function resolveCollectionPlatforms(allGames = []) {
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

const normalizePlatformName = (name = '') => {
    const low = String(name).toLowerCase()
    if (low.includes('playstation 5')) return 'PlayStation 5'
    if (low.includes('playstation 4')) return 'PlayStation 4'
    if (low.includes('playstation 3')) return 'PlayStation 3'
    if (low.includes('xbox series')) return 'Xbox Series X/S'
    if (low.includes('xbox one')) return 'Xbox One'
    if (low.includes('xbox 360')) return 'Xbox 360'
    if (low.includes('nintendo switch 2') || low.includes('switch 2')) return 'Nintendo Switch 2'
    if (low.includes('nintendo switch')) return 'Nintendo Switch'
    if (low.includes('steam deck')) return 'Steam Deck'
    if (low === 'pc') return 'PC'
    if (low.includes('ios') || low.includes('android') || low.includes('mobile')) return 'Mobile'
    return String(name).trim()
}

export function resolveTargetPlatformForRec(rec, allGames = []) {
    const { predominantPlatform, userPlatforms } = resolveCollectionPlatforms(allGames)
    const recPlatforms = Array.isArray(rec?.platforms)
        ? rec.platforms
              .map((p) => (typeof p === 'string' ? p : p?.platform?.name || ''))
              .map(normalizePlatformName)
              .filter(Boolean)
        : []

    if (recPlatforms.length > 0 && userPlatforms.length > 0) {
        // Prioriza a plataforma mais presente na coleção que também exista no jogo recomendado
        for (const userPlat of userPlatforms) {
            if (recPlatforms.includes(userPlat)) return userPlat
            const userRawgIds = PLATFORM_TO_RAWG_IDS[userPlat] || []
            for (const rid of userRawgIds) {
                const equivalents = RAWG_ID_TO_CANONICAL_PLATFORMS[rid] || []
                if (equivalents.some((eq) => recPlatforms.includes(eq))) return userPlat
            }
        }
    }

    return predominantPlatform || recPlatforms[0] || 'PC'
}

export function formatPlatformBadge(rec = {}) {
    const rawTarget = String(rec?.targetPlatform || '').trim()
    const rawList = Array.isArray(rec?.platforms)
        ? rec.platforms
              .map((p) => (typeof p === 'string' ? p : p?.platform?.name || ''))
              .map((p) => String(p).trim())
              .filter(Boolean)
        : []

    const deduped = []
    const pushUnique = (plat) => {
        if (plat && !deduped.includes(plat)) deduped.push(plat)
    }

    if (rawTarget) pushUnique(rawTarget)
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
        safeTargetPlatform: escapeHtml(targetPlatform),
        safeLabel: escapeHtml(label),
        safeTooltip: escapeHtml(tooltip),
        safePlatforms: platforms.map((p) => escapeHtml(p)),
    }
}

export function getIgnoredGames() {
    try {
        return JSON.parse(localStorage.getItem(IGNORED_KEY) || '[]')
    } catch {
        return []
    }
}

export function ignoreGame(id) {
    const ignored = getIgnoredGames()
    if (!ignored.includes(id)) {
        ignored.push(id)
        localStorage.setItem(IGNORED_KEY, JSON.stringify(ignored))
        clearRecommendationCache()
    }
}

/**
 * Build the Gamer DNA profile from the user's full library.
 */
export function buildDNA(allGames) {
    const genreScores = {}
    const subScores = {}
    let totalWeight = 0
    let hoursSum = 0
    let hoursCount = 0

    allGames.forEach((game) => {
        if (!game.tags || !Array.isArray(game.tags)) return

        const weight = STATUS_WEIGHT[game.status] || 1
        totalWeight += weight

        game.tags.forEach((tag) => {
            if (tag.startsWith('Genre:')) {
                const name = tag.substring(6)
                genreScores[name] = (genreScores[name] || 0) + weight
            } else if (tag.startsWith('Sub:')) {
                const name = tag.substring(4)
                subScores[name] = (subScores[name] || 0) + weight
            } else if (tag.toLowerCase().startsWith('hltb:main:')) {
                const h = parseFloat(tag.toLowerCase().replace('hltb:main:', '').replace('h', ''))
                if (h > 0) {
                    hoursSum += h
                    hoursCount++
                }
            }
        })
    })

    if (totalWeight > 0) {
        for (const k in genreScores) genreScores[k] = genreScores[k] / totalWeight
        for (const k in subScores) subScores[k] = subScores[k] / totalWeight
    }

    const sortedGenres = Object.entries(genreScores).sort((a, b) => b[1] - a[1])

    const topGenres = sortedGenres.slice(0, 5).map(([name]) => name)
    const bottomGenres = sortedGenres.slice(-3).map(([name]) => name)

    const topSubs = Object.entries(subScores)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([name]) => name)

    return {
        genres: genreScores,
        subs: subScores,
        topGenres,
        bottomGenres,
        topSubs,
        avgHours: hoursCount > 0 ? Math.round(hoursSum / hoursCount) : 15,
        totalGames: allGames.length,
    }
}

const normalizeTag = (t) =>
    t
        .toLowerCase()
        .replace(/role-playing \(rpg\)|role-playing/g, 'rpg')
        .replace(/[^a-z]/g, '')

const getDNAScore = (name, dnaObj) => {
    const search = normalizeTag(name)
    for (const key in dnaObj) {
        const dKey = normalizeTag(key)
        if (dKey && search && (dKey.includes(search) || search.includes(dKey))) {
            return dnaObj[key]
        }
    }
    return 0
}

function scoreCandidate(candidate, dna) {
    let genreMatch = 0
    let subMatch = 0
    let genreTotal = 0
    let subTotal = 0

    if (candidate.genres) {
        candidate.genres.forEach((g) => {
            const dnaScore = getDNAScore(g.name, dna.genres)
            genreMatch += dnaScore
            genreTotal++
        })
    }

    if (candidate.tags) {
        candidate.tags.forEach((t) => {
            const dnaScore = getDNAScore(t.name, dna.subs)
            subMatch += dnaScore
            subTotal++
        })
    }

    const genreScore = genreTotal > 0 ? genreMatch / genreTotal : 0
    const subScore = subTotal > 0 ? subMatch / subTotal : 0
    const ratingScore = (candidate.rating || 0) / 5

    let score = genreScore * 0.6 + subScore * 0.25 + ratingScore * 0.15

    if (candidate.genres) {
        const hasMinorGenre = candidate.genres.some((g) => {
            const s = getDNAScore(g.name, dna.genres)
            return s > 0 && s < 0.05
        })
        if (hasMinorGenre) score += 0.03
    }

    if (candidate.metacritic && candidate.metacritic >= 80) score += 0.05

    return Math.min(Math.round(score * 100), 99)
}

async function fetchDiscoverViaProxy(params, excludeSet, ignoredIds, platformsParam = '') {
    const payload = {
        page_size: 40,
        ...params,
    }
    if (platformsParam) {
        payload.platforms = platformsParam
    }

    try {
        const data = await postProxyJson('/proxy/rawg/discover', payload, 7000)
        const normalize = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '')
        return (data?.results || []).filter((g) => {
            if (ignoredIds.has(g.id)) return false
            return !excludeSet.has(normalize(g.name))
        })
    } catch (err) {
        console.warn('[Recommender] Falha ao consultar Smart Proxy /proxy/rawg/discover:', err?.message || err)
        return []
    }
}

function processCandidates(candidates, dna, count, reasonPrefix, globalSeen, allGames) {
    const scored = candidates.map((c) => {
        const primaryGenre = c.genres && c.genres.length > 0 ? c.genres[0].name : ''
        const screenshots = (c.short_screenshots || []).map((s) => s.image).slice(1, 4)
        const recPlatforms = (c.platforms || [])
            .map((p) => p?.platform?.name)
            .filter(Boolean)
            .map(normalizePlatformName)

        const recObj = {
            id: c.id,
            name: c.name,
            image: c.background_image,
            screenshots,
            rating: c.rating,
            metacritic: c.metacritic,
            released: c.released,
            genres: c.genres?.map((g) => g.name) || [],
            tags: c.tags?.slice(0, 5).map((t) => t.name) || [],
            platforms: [...new Set(recPlatforms)],
            matchScore: scoreCandidate(c, dna),
            slug: c.slug,
            reason: primaryGenre ? `${reasonPrefix} ${primaryGenre}` : 'Baseado no seu DNA',
        }
        recObj.targetPlatform = resolveTargetPlatformForRec(recObj, allGames)
        return recObj
    })

    const unique = scored.filter((g) => {
        const key = String(g.name || '').toLowerCase()
        if (globalSeen.has(key)) return false
        globalSeen.add(key)
        return true
    })

    const topCandidates = unique.sort((a, b) => b.matchScore - a.matchScore).slice(0, 30)
    for (let i = topCandidates.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[topCandidates[i], topCandidates[j]] = [topCandidates[j], topCandidates[i]]
    }

    return topCandidates.slice(0, count).sort((a, b) => b.matchScore - a.matchScore)
}

const trackPages = {
    top: 1,
    discovery: 1,
    essentials: 1,
}

const RAWG_VALID_GENRES = new Set([
    'action',
    'indie',
    'adventure',
    'role-playing-games',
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
])

const mapGenreToSlug = (g) =>
    String(g || '')
        .toLowerCase()
        .replace(/^rpg$|role-playing \(rpg\)|role-playing/g, 'role-playing-games')
        .replace(/\s+/g, '-')

export async function getRecommendations(allGames, countPerTrack = 10) {
    trackPages.top = 1
    trackPages.discovery = 1
    trackPages.essentials = 1

    const platformProfile = resolveCollectionPlatforms(allGames)
    const cacheSignature = `${platformProfile.rawgPlatformsParam || 'all'}::${allGames.length}`

    try {
        const cached = localStorage.getItem(CACHE_KEY)
        if (cached) {
            const parsed = JSON.parse(cached)
            if (
                parsed.signature === cacheSignature &&
                Date.now() - parsed.timestamp < CACHE_TTL &&
                parsed.data?.topMatch?.length > 0
            ) {
                return parsed.data
            }
        }
    } catch {
        /* ignore cache errors */
    }

    const dna = buildDNA(allGames)

    const normalize = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '')
    const existingTitles = allGames.map((g) => g.title)
    const excludeSet = new Set(existingTitles.map(normalize))
    const ignoredIds = new Set(getIgnoredGames())
    const globalSeen = new Set()

    // Fallback de Ponto Cego: Cold Start (Se a biblioteca estiver vazia ou sem tags de gênero)
    if (dna.topGenres.length === 0) {
        try {
            const essRes = await fetchDiscoverViaProxy(
                { ordering: '-metacritic', metacritic: '85,100' },
                excludeSet,
                ignoredIds,
                platformProfile.rawgPlatformsParam
            )
            const essentials = processCandidates(
                essRes,
                { genres: {}, subs: {} },
                countPerTrack * 3,
                'Mais Aclamados de',
                globalSeen,
                allGames
            )
            return { topMatch: [], discovery: [], essentials }
        } catch {
            return { topMatch: [], discovery: [], essentials: [] }
        }
    }

    let genreSlugs = dna.topGenres
        .map(mapGenreToSlug)
        .filter((g) => RAWG_VALID_GENRES.has(g))
        .slice(0, 1)
        .join(',')

    if (!genreSlugs) genreSlugs = 'action,adventure'

    const topGenreSet = new Set(dna.topGenres.slice(0, 3).map((g) => g.toLowerCase()))
    const validBottom = dna.bottomGenres.filter((g) => !topGenreSet.has(g.toLowerCase()))

    let discoverySlugs = validBottom
        .map(mapGenreToSlug)
        .filter((g) => RAWG_VALID_GENRES.has(g))
        .slice(0, 1)
        .join(',')

    if (!discoverySlugs) discoverySlugs = 'indie'

    try {
        const [topRes, discRes, essRes] = await Promise.all([
            fetchDiscoverViaProxy(
                { genres: genreSlugs, ordering: '-rating' },
                excludeSet,
                ignoredIds,
                platformProfile.rawgPlatformsParam
            ),
            fetchDiscoverViaProxy(
                { genres: discoverySlugs, ordering: '-rating' },
                excludeSet,
                ignoredIds,
                platformProfile.rawgPlatformsParam
            ),
            fetchDiscoverViaProxy(
                { ordering: '-metacritic', metacritic: '80,100' },
                excludeSet,
                ignoredIds,
                platformProfile.rawgPlatformsParam
            ),
        ])

        const topMatch = processCandidates(
            topRes,
            dna,
            countPerTrack,
            'Porque você joga muito',
            globalSeen,
            allGames
        )
        const discovery = processCandidates(
            discRes,
            dna,
            countPerTrack,
            'Novos Horizontes com',
            globalSeen,
            allGames
        )
        const essentials = processCandidates(
            essRes,
            dna,
            countPerTrack,
            'Clássico imperdível de',
            globalSeen,
            allGames
        )

        const result = { topMatch, discovery, essentials }

        localStorage.setItem(
            CACHE_KEY,
            JSON.stringify({
                signature: cacheSignature,
                timestamp: Date.now(),
                data: result,
            })
        )

        return result
    } catch (e) {
        console.error('[Recommender] Proxy discover error:', e)
        return { topMatch: [], discovery: [], essentials: [] }
    }
}

export async function loadMoreTrack(trackId, allGames, countPerTrack = 10) {
    const dna = buildDNA(allGames)
    const platformProfile = resolveCollectionPlatforms(allGames)
    const normalize = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '')
    const existingTitles = allGames.map((g) => g.title)
    const excludeSet = new Set(existingTitles.map(normalize))
    const ignoredIds = new Set(getIgnoredGames())
    const globalSeen = new Set()

    trackPages[trackId] = (trackPages[trackId] || 1) + 1
    const page = trackPages[trackId]

    let params = {}
    let reasonPrefix = ''

    if (dna.topGenres.length === 0) {
        params = { ordering: '-metacritic', metacritic: '85,100', page }
        reasonPrefix = 'Mais Aclamados de'
    } else {
        const topGenreSet = new Set(dna.topGenres.slice(0, 3).map((g) => g.toLowerCase()))

        if (trackId === 'top') {
            let genreSlugs = dna.topGenres
                .map(mapGenreToSlug)
                .filter((g) => RAWG_VALID_GENRES.has(g))
                .slice(0, 1)
                .join(',')
            if (!genreSlugs) genreSlugs = 'action,adventure'
            params = { genres: genreSlugs, ordering: '-rating', page }
            reasonPrefix = 'Porque você joga muito'
        } else if (trackId === 'discovery') {
            const validBottom = dna.bottomGenres.filter((g) => !topGenreSet.has(g.toLowerCase()))
            let discoverySlugs = validBottom
                .map(mapGenreToSlug)
                .filter((g) => RAWG_VALID_GENRES.has(g))
                .slice(0, 1)
                .join(',')
            if (!discoverySlugs) discoverySlugs = 'indie'
            params = { genres: discoverySlugs, ordering: '-rating', page }
            reasonPrefix = 'Novos Horizontes com'
        } else if (trackId === 'essentials') {
            params = { ordering: '-metacritic', metacritic: '80,100', page }
            reasonPrefix = 'Clássico imperdível de'
        }
    }

    try {
        const res = await fetchDiscoverViaProxy(
            params,
            excludeSet,
            ignoredIds,
            platformProfile.rawgPlatformsParam
        )
        return processCandidates(res, dna, countPerTrack, reasonPrefix, globalSeen, allGames)
    } catch (e) {
        console.error(`[Recommender] Failed to load more for ${trackId}:`, e)
        return []
    }
}

export function clearRecommendationCache() {
    localStorage.removeItem(CACHE_KEY)
}
