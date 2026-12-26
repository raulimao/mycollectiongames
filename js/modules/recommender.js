/**
 * Game Recommender — Hybrid DNA + RAWG Discovery
 * 
 * Builds a "Gamer DNA" profile from the user's library (genres, subgenres, 
 * weighted by play status) and discovers new Switch games via RAWG API,
 * scoring each candidate against the profile.
 * 
 * Overhauled to support multi-track (Top, Discovery, Essentials) and Ignored lists.
 */

import { Config } from '../config.js'

const RAWG_KEY = Config.RAWG_API_KEY
const SWITCH_PLATFORM_ID = 7
const CACHE_KEY = 'recommender_cache_v2'
const IGNORED_KEY = 'recommender_ignored'
const CACHE_TTL = 6 * 60 * 60 * 1000 // 6 hours

// --- STATUS WEIGHTS ---
const STATUS_WEIGHT = {
    'Platinado': 4,
    'Jogo Zerado': 3,
    'Jogando': 2.5,
    'Coleção': 1,
    'À venda': 0.5,
    'Backlog': 0.5,
    'Desejado': 1.5,
    'Vendido': 0.2,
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
        // Clear cache so it fetches fresh data next time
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

    allGames.forEach(game => {
        if (!game.tags || !Array.isArray(game.tags)) return

        const weight = STATUS_WEIGHT[game.status] || 1
        totalWeight += weight

        game.tags.forEach(tag => {
            if (tag.startsWith('Genre:')) {
                const name = tag.substring(6)
                genreScores[name] = (genreScores[name] || 0) + weight
            } else if (tag.startsWith('Sub:')) {
                const name = tag.substring(4)
                subScores[name] = (subScores[name] || 0) + weight
            } else if (tag.toLowerCase().startsWith('hltb:main:')) {
                const h = parseFloat(tag.toLowerCase().replace('hltb:main:', '').replace('h', ''))
                if (h > 0) { hoursSum += h; hoursCount++ }
            }
        })
    })

    if (totalWeight > 0) {
        for (const k in genreScores) genreScores[k] = genreScores[k] / totalWeight
        for (const k in subScores) subScores[k] = subScores[k] / totalWeight
    }

    const sortedGenres = Object.entries(genreScores).sort((a, b) => b[1] - a[1])
    
    const topGenres = sortedGenres.slice(0, 5).map(([name]) => name)
    // Para a trilha Discovery (Saindo da zona de conforto)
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

const normalizeTag = (t) => t.toLowerCase().replace(/role-playing \(rpg\)|role-playing/g, 'rpg').replace(/[^a-z]/g, '')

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
        candidate.genres.forEach(g => {
            const dnaScore = getDNAScore(g.name, dna.genres)
            genreMatch += dnaScore
            genreTotal++
        })
    }

    if (candidate.tags) {
        candidate.tags.forEach(t => {
            const dnaScore = getDNAScore(t.name, dna.subs)
            subMatch += dnaScore
            subTotal++
        })
    }

    const genreScore = genreTotal > 0 ? (genreMatch / genreTotal) : 0
    const subScore = subTotal > 0 ? (subMatch / subTotal) : 0
    const ratingScore = (candidate.rating || 0) / 5

    let score = (genreScore * 0.60) + (subScore * 0.25) + (ratingScore * 0.15)

    if (candidate.genres) {
        const hasMinorGenre = candidate.genres.some(g => {
            const s = getDNAScore(g.name, dna.genres)
            return s > 0 && s < 0.05
        })
        if (hasMinorGenre) score += 0.03
    }

    if (candidate.metacritic && candidate.metacritic >= 80) score += 0.05

    return Math.min(Math.round(score * 100), 99)
}

async function fetchRAWG(params, excludeSet, ignoredIds) {
    const query = new URLSearchParams({
        key: RAWG_KEY,
        platforms: SWITCH_PLATFORM_ID,
        page_size: 40,
        ...params
    })

    const url = `https://api.rawg.io/api/games?${query.toString()}`
    try {
        const ctrl = new AbortController()
        const tid = setTimeout(() => ctrl.abort(), 6000)
        const res = await fetch(url, { signal: ctrl.signal })
        clearTimeout(tid)

        if (!res.ok) {
            if (res.status === 404) return [] // Fim da paginação
            console.warn(`[Recommender] RAWG status ${res.status}`)
            return []
        }
        const data = await res.json()

        const normalize = (t) => t.toLowerCase().replace(/[^a-z0-9]/g, '')
        return (data.results || []).filter(g => {
            if (ignoredIds.has(g.id)) return false
            return !excludeSet.has(normalize(g.name))
        })
    } catch (err) {
        console.warn('[Recommender] Falha ao consultar RAWG para recomendações:', err?.message || err)
        return []
    }
}

function processCandidates(candidates, dna, count, reasonPrefix, globalSeen) {
    const scored = candidates.map(c => {
        let primaryGenre = c.genres && c.genres.length > 0 ? c.genres[0].name : ''
        const screenshots = (c.short_screenshots || []).map(s => s.image).slice(1, 4)

        return {
            id: c.id,
            name: c.name,
            image: c.background_image,
            screenshots: screenshots,
            rating: c.rating,
            metacritic: c.metacritic,
            released: c.released,
            genres: c.genres?.map(g => g.name) || [],
            tags: c.tags?.slice(0, 5).map(t => t.name) || [],
            matchScore: scoreCandidate(c, dna),
            slug: c.slug,
            reason: primaryGenre ? `${reasonPrefix} ${primaryGenre}` : 'Baseado no seu DNA',
        }
    })

    // Deduplicate globally across all tracks
    const unique = scored.filter(g => {
        const key = g.name.toLowerCase()
        if (globalSeen.has(key)) return false
        globalSeen.add(key)
        return true
    })

    // Shuffle top 30
    const topCandidates = unique.sort((a,b) => b.matchScore - a.matchScore).slice(0, 30)
    for (let i = topCandidates.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [topCandidates[i], topCandidates[j]] = [topCandidates[j], topCandidates[i]]
    }

    return topCandidates.slice(0, count).sort((a, b) => b.matchScore - a.matchScore)
}

const trackPages = {
    top: 1,
    discovery: 1,
    essentials: 1
}

export async function getRecommendations(allGames, countPerTrack = 10) {
    trackPages.top = 1
    trackPages.discovery = 1
    trackPages.essentials = 1

    try {
        const cached = localStorage.getItem(CACHE_KEY)
        if (cached) {
            const parsed = JSON.parse(cached)
            if (Date.now() - parsed.timestamp < CACHE_TTL && parsed.data?.topMatch?.length > 0) {
                return parsed.data // Retorna o objeto com as 3 faixas
            }
        }
    } catch (e) { /* ignore cache errors */ }

    const dna = buildDNA(allGames)
    
    // Otimização: Create exclude set once
    const normalize = (t) => t.toLowerCase().replace(/[^a-z0-9]/g, '')
    const existingTitles = allGames.map(g => g.title)
    const excludeSet = new Set(existingTitles.map(normalize))
    const ignoredIds = new Set(getIgnoredGames())
    const globalSeen = new Set()

    let topMatch = [], discovery = [], essentials = []

    // Fallback de Ponto Cego: Cold Start (Se a biblioteca estiver vazia)
    if (dna.topGenres.length === 0) {
        try {
            const essRes = await fetchRAWG({ ordering: '-metacritic', metacritic: '85,100' }, excludeSet, ignoredIds)
            essentials = processCandidates(essRes, { genres: {}, subs: {} }, countPerTrack * 3, 'Mais Aclamados do', globalSeen)
            return { topMatch: [], discovery: [], essentials }
        } catch (e) {
            return { topMatch: [], discovery: [], essentials: [] }
        }
    }

    const RAWG_VALID_GENRES = new Set(['action', 'indie', 'adventure', 'role-playing-games', 'strategy', 'shooter', 'casual', 'simulation', 'puzzle', 'arcade', 'platformer', 'racing', 'sports', 'fighting', 'family', 'board-games', 'educational', 'card'])

    // 1. Top Match (Baseado nos Top 3 Generos)
    let genreSlugs = dna.topGenres
        .map(g => g.toLowerCase().replace(/role-playing \(rpg\)|role-playing/g, 'role-playing-games').replace(/\s+/g, '-'))
        .filter(g => RAWG_VALID_GENRES.has(g))
        .slice(0, 1)
        .join(',')
    
    if (!genreSlugs) genreSlugs = 'action,adventure' // Fallback
    
    // 2. Discovery: Corrige o Overlap filtrando rigidamente o Top 3
    const topGenreSet = new Set(dna.topGenres.slice(0,3).map(g => g.toLowerCase()))
    const validBottom = dna.bottomGenres.filter(g => !topGenreSet.has(g.toLowerCase()))
    
    let discoverySlugs = validBottom
        .map(g => g.toLowerCase().replace(/role-playing \(rpg\)|role-playing/g, 'role-playing-games').replace(/\s+/g, '-'))
        .filter(g => RAWG_VALID_GENRES.has(g))
        .slice(0, 1)
        .join(',')
        
    if (!discoverySlugs) discoverySlugs = 'indie' // Fallback absoluto para forçar a descoberta

    try {
        const [topRes, discRes, essRes] = await Promise.all([
            fetchRAWG({ genres: genreSlugs, ordering: '-rating' }, excludeSet, ignoredIds),
            fetchRAWG({ genres: discoverySlugs, ordering: '-rating' }, excludeSet, ignoredIds),
            fetchRAWG({ ordering: '-metacritic', metacritic: '80,100' }, excludeSet, ignoredIds)
        ])

        // Processa na ordem de prioridade passando o globalSeen para garantir unicidade
        topMatch = processCandidates(topRes, dna, countPerTrack, 'Porque você joga muito', globalSeen)
        discovery = processCandidates(discRes, dna, countPerTrack, 'Novos Horizontes com', globalSeen)
        essentials = processCandidates(essRes, dna, countPerTrack, 'Clássico imperdível de', globalSeen)

        const result = { topMatch, discovery, essentials }

        localStorage.setItem(CACHE_KEY, JSON.stringify({
            timestamp: Date.now(),
            data: result,
        }))

        return result
    } catch (e) {
        console.error('[Recommender] RAWG fetch error:', e)
        return { topMatch: [], discovery: [], essentials: [] }
    }
}

export async function loadMoreTrack(trackId, allGames, countPerTrack = 10) {
    const dna = buildDNA(allGames)
    const normalize = (t) => t.toLowerCase().replace(/[^a-z0-9]/g, '')
    const existingTitles = allGames.map(g => g.title)
    const excludeSet = new Set(existingTitles.map(normalize))
    const ignoredIds = new Set(getIgnoredGames())
    const globalSeen = new Set() // Resetting global seen for fresh page
    
    // Increment page for this track
    trackPages[trackId] = (trackPages[trackId] || 1) + 1
    const page = trackPages[trackId]

    let params = {}
    let reasonPrefix = ''

    const RAWG_VALID_GENRES = new Set(['action', 'indie', 'adventure', 'role-playing-games', 'strategy', 'shooter', 'casual', 'simulation', 'puzzle', 'arcade', 'platformer', 'racing', 'sports', 'fighting', 'family', 'board-games', 'educational', 'card'])

    if (dna.topGenres.length === 0) {
        params = { ordering: '-metacritic', metacritic: '85,100', page }
        reasonPrefix = 'Mais Aclamados do'
    } else {
        const topGenreSet = new Set(dna.topGenres.slice(0,3).map(g => g.toLowerCase()))
        
        if (trackId === 'top') {
            let genreSlugs = dna.topGenres
                .map(g => g.toLowerCase().replace(/role-playing \(rpg\)|role-playing/g, 'role-playing-games').replace(/\s+/g, '-'))
                .filter(g => RAWG_VALID_GENRES.has(g))
                .slice(0, 1)
                .join(',')
            if (!genreSlugs) genreSlugs = 'action,adventure'
            params = { genres: genreSlugs, ordering: '-rating', page }
            reasonPrefix = 'Porque você joga muito'
        } else if (trackId === 'discovery') {
            const validBottom = dna.bottomGenres.filter(g => !topGenreSet.has(g.toLowerCase()))
            let discoverySlugs = validBottom
                .map(g => g.toLowerCase().replace(/role-playing \(rpg\)|role-playing/g, 'role-playing-games').replace(/\s+/g, '-'))
                .filter(g => RAWG_VALID_GENRES.has(g))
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
        const res = await fetchRAWG(params, excludeSet, ignoredIds)
        return processCandidates(res, dna, countPerTrack, reasonPrefix, globalSeen)
    } catch (e) {
        console.error(`[Recommender] Failed to load more for ${trackId}:`, e)
        return []
    }
}

export function clearRecommendationCache() {
    localStorage.removeItem(CACHE_KEY)
}
