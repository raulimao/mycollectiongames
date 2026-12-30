/**
 * Game Recommender — Facade DNA 2.0 + Multiplatform Smart Proxy Discovery
 *
 * Orquestra o motor puro `js/utils/dnaEngine.js` com:
 * - Cache estruturado em IndexedDB (`CacheService`, TTL 6h) com fallback em memória
 * - Lazy Tracks (cold start = 1 request na trilha ativa; demais sob demanda)
 * - Deduplicação de requests concorrentes (`inFlightRequests`)
 * - Aprendizado negativo Rocchio retrocompatível (`recommender_ignored` + `recommender_ignored_meta`)
 * - Filtro anti-DLC (`exclude_additions: true`) e cascata defensiva anti-trilha-vazia
 */

import { postProxyJson } from '../services/proxy.js'
import { CacheService } from '../services/api.js'
import { normalizeGameTitleKey } from '../utils/tvHelpers.js'
import {
    PLATFORM_TO_RAWG_IDS,
    RAWG_VALID_GENRE_SLUGS,
    mapGenreToRawgSlug,
    resolveCollectionPlatforms,
    resolveHonestPlatform,
    formatHonestPlatformBadge,
    buildUserDNAProfile,
    buildVisualDNASummary,
    buildAffinityBreakdown,
    computeAlignedCardSlice,
    resolvePlatformTuning,
    scoreAndRankCandidates,
    computeDNASignature,
} from '../utils/dnaEngine.js'

const LEGACY_CACHE_KEY = 'recommender_cache_v3'
const IGNORED_KEY = 'recommender_ignored'
const IGNORED_META_KEY = 'recommender_ignored_meta'
const MAX_IGNORED_META = 150
const CACHE_TTL_MINUTES = 360 // 6 horas
const CACHE_TTL_MS = CACHE_TTL_MINUTES * 60 * 1000

const memoryTrackCache = new Map()
const inFlightRequests = new Map()
const storedCacheKeys = new Set()

const trackPagesMap = new Map()
const trackSeenKeysMap = new Map()
const prefetchedPagesMap = new Map()
const inFlightPrefetchMap = new Map()

const getTrackCompositeKey = (safeTrack, platformTuning = {}) =>
    `${safeTrack}::${platformTuning.mode || 'owned'}:${platformTuning.platformName || ''}`

export {
    PLATFORM_TO_RAWG_IDS,
    resolveCollectionPlatforms,
    buildVisualDNASummary,
    buildAffinityBreakdown,
    computeAlignedCardSlice,
    resolvePlatformTuning,
}

const safeStorageGet = (key) => {
    try {
        return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null
    } catch {
        return null
    }
}

const safeStorageSet = (key, val) => {
    try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(key, val)
    } catch {
        /* ignore quota/privacy errors */
    }
}

const safeStorageRemove = (key) => {
    try {
        if (typeof localStorage !== 'undefined') localStorage.removeItem(key)
    } catch {
        /* ignore */
    }
}

export function resolveTargetPlatformForRec(rec, allGames = []) {
    const { userPlatforms } = resolveCollectionPlatforms(allGames)
    const resolution = resolveHonestPlatform(rec?.platforms || [], userPlatforms)
    return resolution.targetPlatform
}

export function formatPlatformBadge(rec = {}) {
    const ownedMatch = rec?.ownedPlatformMatch !== false
    return formatHonestPlatformBadge(rec?.targetPlatform || '', rec?.platforms || [], { ownedMatch })
}

export function getIgnoredGames() {
    try {
        const raw = safeStorageGet(IGNORED_KEY)
        const parsed = JSON.parse(raw || '[]')
        return Array.isArray(parsed) ? parsed : []
    } catch {
        return []
    }
}

export function getIgnoredGamesMeta() {
    try {
        const raw = safeStorageGet(IGNORED_META_KEY)
        const parsed = JSON.parse(raw || '[]')
        return Array.isArray(parsed) ? parsed : []
    } catch {
        return []
    }
}

export function ignoreGame(id, gameMeta = null, { penalize = true } = {}) {
    const ignored = getIgnoredGames()
    if (!ignored.some((item) => String(item) === String(id))) {
        ignored.push(id)
        safeStorageSet(IGNORED_KEY, JSON.stringify(ignored))
    }

    if (penalize !== false && gameMeta && (Array.isArray(gameMeta.genres) || Array.isArray(gameMeta.tags))) {
        const metas = getIgnoredGamesMeta().filter((m) => m && String(m.id) !== String(id))
        const cleanGenres = (Array.isArray(gameMeta.genres) ? gameMeta.genres : [])
            .map((g) => (typeof g === 'string' ? g : g?.name || ''))
            .filter(Boolean)
            .slice(0, 5)
        const cleanTags = (Array.isArray(gameMeta.tags) ? gameMeta.tags : [])
            .map((t) => (typeof t === 'string' ? t : t?.name || ''))
            .filter(Boolean)
            .slice(0, 6)

        metas.push({ id, genres: cleanGenres, tags: cleanTags })
        const capped = metas.slice(-MAX_IGNORED_META)
        safeStorageSet(IGNORED_META_KEY, JSON.stringify(capped))
    }

    clearRecommendationCache()
}

export function unignoreGame(id) {
    const idStr = String(id)
    const nextIgnored = getIgnoredGames().filter((item) => String(item) !== idStr)
    safeStorageSet(IGNORED_KEY, JSON.stringify(nextIgnored))

    const nextMeta = getIgnoredGamesMeta().filter((item) => item && String(item.id) !== idStr)
    safeStorageSet(IGNORED_META_KEY, JSON.stringify(nextMeta))

    clearRecommendationCache()
}

export function clearIgnoredGames() {
    safeStorageRemove(IGNORED_KEY)
    safeStorageRemove(IGNORED_META_KEY)
    clearRecommendationCache()
}

/**
 * Constrói o perfil DNA Gamer 2.0 (inclui engajamento real + Rocchio negativo).
 */
export function buildDNA(allGames) {
    return buildUserDNAProfile(allGames, getIgnoredGamesMeta())
}

const isIndexedDBAvailable = () => typeof indexedDB !== 'undefined'

const readTrackCache = async (cacheKey) => {
    const mem = memoryTrackCache.get(cacheKey)
    if (mem && Date.now() < mem.expiry) {
        return mem.items
    }
    if (mem) memoryTrackCache.delete(cacheKey)

    if (isIndexedDBAvailable()) {
        try {
            const cached = await CacheService.get(cacheKey)
            if (Array.isArray(cached) && cached.length > 0) {
                memoryTrackCache.set(cacheKey, { items: cached, expiry: Date.now() + CACHE_TTL_MS })
                return cached
            }
        } catch {
            /* fallback to network */
        }
    }
    return null
}

const writeTrackCache = async (cacheKey, items) => {
    if (!Array.isArray(items) || items.length === 0) return
    storedCacheKeys.add(cacheKey)
    memoryTrackCache.set(cacheKey, { items, expiry: Date.now() + CACHE_TTL_MS })

    if (isIndexedDBAvailable()) {
        try {
            await CacheService.set(cacheKey, items, CACHE_TTL_MINUTES)
        } catch {
            /* memory cache still active */
        }
    }
}

async function fetchDiscoverViaProxy(params, platformsParam = '') {
    const payload = {
        page_size: 40,
        exclude_additions: true,
        ...params,
    }
    if (platformsParam) {
        payload.platforms = platformsParam
    }

    try {
        const data = await postProxyJson('/proxy/rawg/discover', payload, 7000)
        return Array.isArray(data?.results) ? data.results : []
    } catch (err) {
        console.warn('[Recommender] Falha ao consultar Smart Proxy /proxy/rawg/discover:', err?.message || err)
        return []
    }
}

const buildTrackQueries = (trackKey, dna, page = 1) => {
    const topSlugs = (dna.topGenreSlugs || []).filter((s) => RAWG_VALID_GENRE_SLUGS.has(s))

    if (trackKey === 'essentials') {
        return [
            { ordering: '-metacritic', metacritic: '85,100', page },
            { ordering: '-metacritic', metacritic: '78,100', page },
        ]
    }

    if (trackKey === 'indie') {
        return [
            { genres: 'indie', ordering: '-rating', metacritic: '78,100', page },
            { genres: 'indie', ordering: '-rating', page },
        ]
    }

    if (trackKey === 'discovery') {
        const topTwoSet = new Set(topSlugs.slice(0, 2))
        const bottomSlugs = (dna.bottomGenres || [])
            .map(mapGenreToRawgSlug)
            .filter((s) => RAWG_VALID_GENRE_SLUGS.has(s) && !topTwoSet.has(s))
        const fallbackExplore = ['indie', 'adventure', 'strategy', 'puzzle'].filter((s) => !topTwoSet.has(s))
        const exploreSlugs = (bottomSlugs.length > 0 ? bottomSlugs : fallbackExplore).slice(0, 2).join(',') || 'indie'

        return [
            { genres: exploreSlugs, ordering: '-rating', metacritic: '72,100', page },
            { genres: exploreSlugs, ordering: '-rating', page },
        ]
    }

    // Trilha padrão: 'top' (Top Match)
    if (topSlugs.length === 0) {
        return [
            { ordering: '-metacritic', metacritic: '85,100', page },
            { ordering: '-rating', page },
        ]
    }

    const primaryGenres = topSlugs.slice(0, 2).join(',')
    return [
        { genres: primaryGenres, ordering: '-metacritic', metacritic: '75,100', page },
        { genres: primaryGenres, ordering: '-rating', page },
    ]
}

const TRACK_REASON_PREFIX = {
    top: 'Porque você joga muito',
    discovery: 'Novos Horizontes com',
    essentials: 'Clássico imperdível de',
    indie: 'Pérola Indie em',
}

/**
 * Busca, pontua e ranqueia uma única trilha sob demanda (Lazy Track) com cache IndexedDB,
 * deduplicação in-flight e cascata defensiva anti-vazio.
 */
export async function getRecommendationTrack(trackKey = 'top', allGames = [], options = {}) {
    const safeTrack = ['top', 'discovery', 'essentials', 'indie'].includes(trackKey) ? trackKey : 'top'
    const count = Math.max(1, Number(options.count) || 10)
    const page = Math.max(1, Number(options.page) || 1)
    const skipCache = Boolean(options.skipCache) || page > 1

    // Remove chave legada síncrona do localStorage caso ainda exista
    if (safeStorageGet(LEGACY_CACHE_KEY)) {
        safeStorageRemove(LEGACY_CACHE_KEY)
    }

    const dna = buildDNA(allGames)
    const platformFilter = options.platformFilter || 'owned'
    const platformTuning = resolvePlatformTuning(platformFilter, allGames)
    const compositeKey = getTrackCompositeKey(safeTrack, platformTuning)
    const preferredPlatform = platformTuning.mode === 'specific' ? platformTuning.platformName : null
    const ignoredIds = getIgnoredGames()
    const ignoredSet = new Set(ignoredIds)
    const tuning = options.tuning || `p${page}_c${count}_pf:${platformTuning.mode}:${platformTuning.platformName || ''}`
    const cacheKey = computeDNASignature(dna, ignoredIds, safeTrack, platformTuning.rawgPlatformsParam, tuning)

    if (!skipCache) {
        const cached = await readTrackCache(cacheKey)
        if (cached) {
            trackPagesMap.set(compositeKey, 1)
            trackSeenKeysMap.set(
                compositeKey,
                new Set(cached.map((item) => normalizeGameTitleKey(item.name)).filter(Boolean)),
            )
            return cached
        }
    }

    if (inFlightRequests.has(cacheKey)) {
        return inFlightRequests.get(cacheKey)
    }

    const requestPromise = (async () => {
        const queries = buildTrackQueries(safeTrack, dna, page)
        const excludeKeys = page > 1 ? trackSeenKeysMap.get(compositeKey) || new Set() : new Set()
        let collectedRaw = []
        let ranked = []

        for (let i = 0; i < queries.length; i++) {
            const rawResults = await fetchDiscoverViaProxy(queries[i], platformTuning.rawgPlatformsParam)
            if (rawResults.length > 0) {
                collectedRaw = collectedRaw.concat(rawResults)
                ranked = scoreAndRankCandidates(collectedRaw, dna, {
                    allGames,
                    ignoredIds: ignoredSet,
                    excludeTitleKeys: excludeKeys,
                    preferredPlatform,
                    limit: count,
                    maxPerFranchise: 2,
                    reasonPrefix: TRACK_REASON_PREFIX[safeTrack],
                })
            }
            // Cascata defensiva: só relaxa para o nível 2 se o nível 1 retornar 0 candidatos inéditos
            if (ranked.length > 0) break
        }

        if (page === 1) {
            trackPagesMap.set(compositeKey, 1)
            trackSeenKeysMap.set(
                compositeKey,
                new Set(ranked.map((item) => normalizeGameTitleKey(item.name)).filter(Boolean)),
            )
            if (ranked.length > 0) {
                await writeTrackCache(cacheKey, ranked)
            }
        } else {
            const seenSet = trackSeenKeysMap.get(compositeKey) || new Set()
            ranked.forEach((item) => {
                const k = normalizeGameTitleKey(item.name)
                if (k) seenSet.add(k)
            })
            trackSeenKeysMap.set(compositeKey, seenSet)
        }

        return ranked
    })()

    inFlightRequests.set(cacheKey, requestPromise)
    try {
        return await requestPromise
    } finally {
        inFlightRequests.delete(cacheKey)
    }
}

/**
 * Cold start otimizado (1 requisição inicial na trilha ativa; demais trilhas via Lazy Track).
 * Mantém assinatura e shape retrocompatíveis `{ topMatch, discovery, essentials }`.
 */
export async function getRecommendations(allGames, countPerTrack = 10) {
    trackPagesMap.clear()

    const dna = buildDNA(allGames)

    // Cold start sem tags de gênero: carrega apenas 'essentials' (1 request)
    if (dna.topGenres.length === 0) {
        const essentials = await getRecommendationTrack('essentials', allGames, { count: countPerTrack })
        return { topMatch: [], discovery: [], essentials, lazyTracks: true }
    }

    // Cold start padrão: carrega exclusivamente 'top' (1 request em vez de 3!)
    const topMatch = await getRecommendationTrack('top', allGames, { count: countPerTrack })
    return { topMatch, discovery: [], essentials: [], lazyTracks: true }
}

/**
 * Pré-carrega em background a próxima página de uma trilha na chave composta `track::platform`,
 * deduplicando chamadas concorrentes para que `loadMoreTrack` entregue em 0ms ou reutilize a Promise in-flight.
 */
export async function prefetchNextTrackPage(trackId, allGames, countPerTrack = 12, options = {}) {
    const safeTrack = ['top', 'discovery', 'essentials', 'indie'].includes(trackId) ? trackId : 'top'
    const platformFilter = options.platformFilter || 'owned'
    const platformTuning = resolvePlatformTuning(platformFilter, allGames)
    const compositeKey = getTrackCompositeKey(safeTrack, platformTuning)
    const nextPage = (trackPagesMap.get(compositeKey) || 1) + 1

    const ready = prefetchedPagesMap.get(compositeKey)
    if (ready && ready.page === nextPage) {
        return ready.items
    }

    const activeFlight = inFlightPrefetchMap.get(compositeKey)
    if (activeFlight && activeFlight.page === nextPage) {
        return activeFlight.promise
    }

    const promise = getRecommendationTrack(safeTrack, allGames, {
        count: countPerTrack,
        page: nextPage,
        platformFilter,
        skipCache: true,
    })
        .then((items) => {
            prefetchedPagesMap.set(compositeKey, { page: nextPage, items })
            return items
        })
        .finally(() => {
            const cur = inFlightPrefetchMap.get(compositeKey)
            if (cur && cur.promise === promise) {
                inFlightPrefetchMap.delete(compositeKey)
            }
        })

    inFlightPrefetchMap.set(compositeKey, { page: nextPage, promise })
    return promise
}

export async function loadMoreTrack(trackId, allGames, countPerTrack = 12, options = {}) {
    const safeTrack = ['top', 'discovery', 'essentials', 'indie'].includes(trackId) ? trackId : 'top'
    const platformFilter = options.platformFilter || 'owned'
    const platformTuning = resolvePlatformTuning(platformFilter, allGames)
    const compositeKey = getTrackCompositeKey(safeTrack, platformTuning)
    const nextPage = (trackPagesMap.get(compositeKey) || 1) + 1

    // 1. Buffer pré-buscado pronto -> entrega em 0ms!
    const ready = prefetchedPagesMap.get(compositeKey)
    if (ready && ready.page === nextPage) {
        prefetchedPagesMap.delete(compositeKey)
        trackPagesMap.set(compositeKey, nextPage)
        return ready.items
    }

    // 2. Prefetch já em andamento -> reaproveita a Promise in-flight sem duplicar requisição HTTP!
    const activeFlight = inFlightPrefetchMap.get(compositeKey)
    if (activeFlight && activeFlight.page === nextPage) {
        const items = await activeFlight.promise
        prefetchedPagesMap.delete(compositeKey)
        trackPagesMap.set(compositeKey, nextPage)
        return items
    }

    // 3. Busca direta quando ainda não houve prefetch
    trackPagesMap.set(compositeKey, nextPage)
    return getRecommendationTrack(safeTrack, allGames, {
        count: countPerTrack,
        page: nextPage,
        platformFilter,
        skipCache: true,
    })
}

export function clearRecommendationCache() {
    safeStorageRemove(LEGACY_CACHE_KEY)
    memoryTrackCache.clear()
    inFlightRequests.clear()
    trackPagesMap.clear()
    trackSeenKeysMap.clear()
    prefetchedPagesMap.clear()
    inFlightPrefetchMap.clear()

    if (isIndexedDBAvailable() && storedCacheKeys.size > 0) {
        const keys = Array.from(storedCacheKeys)
        storedCacheKeys.clear()
        keys.forEach((k) => {
            CacheService.remove(k).catch(() => {})
        })
    }
}
