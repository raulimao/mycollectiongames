/**
 * Motor de Descoberta da Game TV (CH 201-204) & Ação "+ Desejados" + "Não Tenho Interesse".
 * Reutiliza /proxy/rawg/discover (cache 6h no servidor), recommender.js (DNA, plataformas e
 * localStorage['recommender_ignored']) e protege estritamente o Modo Visitante (?u=...).
 */

import { appStore } from '../store.js'
import { Config } from '../../config.js'
import { GameService } from '../../services/api.js'
import { postProxyJson } from '../../services/proxy.js'
import { HLTBService } from '../../services/hltbService.js'
import { sanitizeUrl } from '../../utils/sanitize.js'
import {
    filterUndiscoveredGames,
    normalizeGameTitleKey,
    normalizeBaseWorkKey,
    buildRecentReleasesCascadeParams,
    filterQualityRecentCandidates,
    buildDiscoveryFilterCacheKey,
    DISCOVERY_CHANNELS,
} from '../../utils/tvHelpers.js'
import { PLATFORM_TO_RAWG_IDS, mapGenreToRawgSlug } from '../../utils/dnaEngine.js'
import { tvState } from './state.js'
import {
    buildDNA,
    resolveCollectionPlatforms,
    resolveTargetPlatformForRec,
    getIgnoredGames,
    ignoreGame,
    clearRecommendationCache,
} from '../recommender.js'
import { showToast } from '../ui/modals.js'

const DISCOVERY_CACHE_TTL_MS = 6 * 60 * 60 * 1000 // 6h
const DISCOVERY_CACHE_MAX_KEYS = 24
const MAX_DISCOVERY_PAGES = 5
const discoveryMemoryCache = new Map()
const pageByCacheKey = new Map()

const setDiscoveryCacheEntry = (cacheKey, items) => {
    if (discoveryMemoryCache.has(cacheKey)) {
        discoveryMemoryCache.delete(cacheKey)
    }
    discoveryMemoryCache.set(cacheKey, {
        items,
        expiry: Date.now() + DISCOVERY_CACHE_TTL_MS,
    })
    while (discoveryMemoryCache.size > DISCOVERY_CACHE_MAX_KEYS) {
        const oldestKey = discoveryMemoryCache.keys().next().value
        if (!oldestKey) break
        discoveryMemoryCache.delete(oldestKey)
        pageByCacheKey.delete(oldestKey)
    }
}

const GENRE_NAME_TO_RAWG_SLUG = {
    action: 'action',
    adventure: 'adventure',
    rpg: 'role-playing-games-rpg',
    'role-playing': 'role-playing-games-rpg',
    strategy: 'strategy',
    shooter: 'shooter',
    puzzle: 'puzzle',
    racing: 'racing',
    sports: 'sports',
    indie: 'indie',
    platformer: 'platformer',
    fighting: 'fighting',
    simulation: 'simulation',
}

const formatIsoDate = (dateObj) => dateObj.toISOString().slice(0, 10)

const buildLast365DaysRange = () => {
    const end = new Date()
    const start = new Date(end.getTime() - 365 * 24 * 60 * 60 * 1000)
    return `${formatIsoDate(start)},${formatIsoDate(end)}`
}

const resolveExplicitPlatformParam = (platformFilter, userGames) => {
    const clean = String(platformFilter || 'all').trim()
    if (clean && clean.toLowerCase() !== 'all' && clean.toLowerCase() !== 'owned') {
        const mapped = PLATFORM_TO_RAWG_IDS[clean]
        if (Array.isArray(mapped) && mapped.length > 0) {
            return mapped.join(',')
        }
    }
    const { rawgPlatformsParam } = resolveCollectionPlatforms(userGames)
    return rawgPlatformsParam || ''
}

const resolveExplicitGenreSlug = (genreFilter) => {
    const clean = String(genreFilter || 'all').trim()
    if (!clean || clean.toLowerCase() === 'all') return ''
    const mapped = mapGenreToRawgSlug(clean)
    if (mapped) return mapped
    const low = clean.toLowerCase()
    for (const [key, slug] of Object.entries(GENRE_NAME_TO_RAWG_SLUG)) {
        if (low.includes(key)) return slug
    }
    return ''
}

const buildDiscoverPayloadForChannel = (
    channelKey,
    userGames,
    { platformFilter = 'all', genreFilter = 'all', page = 1 } = {},
) => {
    const rawgPlatformsParam = resolveExplicitPlatformParam(platformFilter, userGames)
    const explicitGenreSlug = resolveExplicitGenreSlug(genreFilter)
    const safePage = Math.max(1, Math.min(MAX_DISCOVERY_PAGES, Math.floor(Number(page) || 1)))
    const base = { page_size: 40, page: safePage, exclude_additions: true }
    if (rawgPlatformsParam) base.platforms = rawgPlatformsParam

    if (channelKey === 'DISCOVER_NEW') {
        return {
            ...base,
            ...(explicitGenreSlug ? { genres: explicitGenreSlug } : {}),
            dates: buildLast365DaysRange(),
            ordering: '-added',
            metacritic: '75,100',
        }
    }

    if (channelKey === 'DISCOVER_ELITE') {
        return {
            ...base,
            ...(explicitGenreSlug ? { genres: explicitGenreSlug } : {}),
            metacritic: '85,100',
            ordering: '-metacritic',
        }
    }

    if (channelKey === 'DISCOVER_INDIE') {
        const indieGenres =
            explicitGenreSlug && explicitGenreSlug !== 'indie' ? `indie,${explicitGenreSlug}` : 'indie'
        return {
            ...base,
            genres: indieGenres,
            metacritic: '80,100',
            ordering: '-rating',
        }
    }

    // DISCOVER_DNA (CH 201) — respeita gênero explícito do usuário ou herda slugs oficiais DNA 2.0
    if (explicitGenreSlug) {
        return {
            ...base,
            genres: explicitGenreSlug,
            ordering: '-rating',
            metacritic: '78,100',
        }
    }

    const dna = buildDNA(userGames)
    const slugs =
        Array.isArray(dna.topGenreSlugs) && dna.topGenreSlugs.length > 0
            ? dna.topGenreSlugs
            : (dna.topGenres || [])
                  .map((g) => {
                      const low = String(g || '').toLowerCase()
                      for (const [key, slug] of Object.entries(GENRE_NAME_TO_RAWG_SLUG)) {
                          if (low.includes(key)) return slug
                      }
                      return ''
                  })
                  .filter(Boolean)
    const uniqueSlugs = Array.from(new Set(slugs)).slice(0, 2)

    return {
        ...base,
        ...(uniqueSlugs.length > 0 ? { genres: uniqueSlugs.join(',') } : {}),
        ordering: '-rating',
        metacritic: '78,100',
    }
}

const normalizeRawgCandidate = (raw, userGames, channelKey, explicitPlatform = 'all') => {
    const platforms = Array.isArray(raw.platforms)
        ? raw.platforms.map((p) => p?.platform?.name).filter(Boolean)
        : []
    const genres = Array.isArray(raw.genres) ? raw.genres.map((g) => g?.name).filter(Boolean) : []
    const tags = Array.isArray(raw.tags) ? raw.tags.slice(0, 6).map((t) => t?.name).filter(Boolean) : []
    const cleanExplicit = String(explicitPlatform || 'all').trim()
    const matchesExplicit =
        cleanExplicit &&
        cleanExplicit.toLowerCase() !== 'all' &&
        platforms.some((p) => String(p || '').toLowerCase().includes(cleanExplicit.toLowerCase()))
    const targetPlatform = matchesExplicit
        ? cleanExplicit
        : resolveTargetPlatformForRec({ platforms }, userGames)

    return {
        id: `disc_${raw.id}`,
        rawgId: raw.id,
        title: raw.name,
        name: raw.name,
        platform: targetPlatform,
        targetPlatform,
        platforms,
        status: 'Descoberta',
        metacritic: raw.metacritic || null,
        rating: raw.rating || 0,
        released: raw.released || '',
        image_url: sanitizeUrl(raw.background_image || ''),
        genres,
        rawTags: tags,
        tags: genres.map((g) => `Genre:${g}`),
        isDiscovery: true,
        discoveryChannel: channelKey,
    }
}

const prioritizeDiscoveryDimensionMatches = (items, { platformFilter = 'all', genreFilter = 'all' } = {}) => {
    const platNeedle = String(platformFilter || 'all').trim().toLowerCase()
    const genNeedle = String(genreFilter || 'all').trim().toLowerCase()
    const hasPlat = Boolean(platNeedle && platNeedle !== 'all' && platNeedle !== 'owned')
    const hasGen = Boolean(genNeedle && genNeedle !== 'all')
    if (!hasPlat && !hasGen) return items

    const matchesPlat = (item) =>
        !hasPlat ||
        String(item.targetPlatform || item.platform || '').toLowerCase().includes(platNeedle) ||
        (Array.isArray(item.platforms) &&
            item.platforms.some((p) => String(p || '').toLowerCase().includes(platNeedle)))

    const matchesGen = (item) =>
        !hasGen ||
        (Array.isArray(item.genres) &&
            item.genres.some((g) => {
                const gl = String(g || '').toLowerCase()
                return gl === genNeedle || gl.includes(genNeedle) || genNeedle.includes(gl)
            }))

    const exact = items.filter((it) => matchesPlat(it) && matchesGen(it))
    if (exact.length > 0) return exact
    return items
}

export const clearTVDiscoveryCache = (channelKey = null) => {
    if (channelKey) {
        const prefix = `${channelKey}::`
        for (const k of Array.from(discoveryMemoryCache.keys())) {
            if (k === channelKey || k.startsWith(prefix)) {
                discoveryMemoryCache.delete(k)
                pageByCacheKey.delete(k)
            }
        }
    } else {
        discoveryMemoryCache.clear()
        pageByCacheKey.clear()
    }
}

/**
 * Sincronia bidirecional (Coleção / Descoberta DNA -> Game TV):
 * Purga jogos adicionados/ignorados dos pools, cache e Shuffle Bags sem encerrar a TV/PiP ativa.
 */
export const invalidateDiscoveryCaches = ({ removedTitleKey = '', removedRawgId = null, clearAll = false } = {}) => {
    const cleanTitleKey = normalizeGameTitleKey(removedTitleKey)
    const cleanBaseKey = normalizeBaseWorkKey(removedTitleKey)
    const rawgIdStr = removedRawgId !== undefined && removedRawgId !== null ? String(removedRawgId) : ''

    const matchesRemoved = (item) => {
        if (!item) return false
        if (rawgIdStr) {
            const itemId = item.rawgId ?? item.id
            if (itemId !== undefined && itemId !== null && String(itemId) === rawgIdStr) return true
        }
        if (cleanTitleKey) {
            const k = normalizeGameTitleKey(item.title || item.name || '')
            if (k && k === cleanTitleKey) return true
        }
        if (cleanBaseKey) {
            const bk = normalizeBaseWorkKey(item.title || item.name || '')
            if (bk && bk === cleanBaseKey) return true
        }
        return false
    }

    if (clearAll || (!cleanTitleKey && !rawgIdStr)) {
        clearTVDiscoveryCache()
        Object.keys(DISCOVERY_CHANNELS).forEach((chKey) => {
            tvState.discoveryPools[chKey] = null
            tvState.epgSchedule[chKey] = null
        })
        if (tvState.shuffleBags && typeof tvState.shuffleBags === 'object') {
            Object.keys(tvState.shuffleBags).forEach((bagKey) => {
                if (bagKey.startsWith('DISCOVER_')) delete tvState.shuffleBags[bagKey]
            })
        }
        return
    }

    for (const [cacheKey, entry] of discoveryMemoryCache.entries()) {
        if (entry && Array.isArray(entry.items)) {
            entry.items = entry.items.filter((item) => !matchesRemoved(item))
            discoveryMemoryCache.set(cacheKey, entry)
        }
    }

    Object.keys(DISCOVERY_CHANNELS).forEach((chKey) => {
        const pool = tvState.discoveryPools[chKey]
        if (Array.isArray(pool)) {
            tvState.discoveryPools[chKey] = pool.filter((item) => !matchesRemoved(item))
        }
        const sched = tvState.epgSchedule[chKey]
        if (sched && (matchesRemoved(sched.nowGame) || matchesRemoved(sched.nextGame))) {
            tvState.epgSchedule[chKey] = null
        }
    })

    if (tvState.shuffleBags && typeof tvState.shuffleBags === 'object') {
        Object.keys(tvState.shuffleBags).forEach((bagKey) => {
            if (bagKey.startsWith('DISCOVER_') && Array.isArray(tvState.shuffleBags[bagKey])) {
                tvState.shuffleBags[bagKey] = tvState.shuffleBags[bagKey].filter((item) => !matchesRemoved(item))
            }
        })
    }
}

const mergeUniqueNormalizedItems = (existing = [], incoming = []) => {
    const merged = []
    const seenIds = new Set()
    const seenKeys = new Set()
    const seenBaseKeys = new Set()

    for (const item of [...existing, ...incoming]) {
        if (!item) continue
        const idStr = item.rawgId !== undefined && item.rawgId !== null ? String(item.rawgId) : ''
        const titleKey = normalizeGameTitleKey(item.title || item.name || '')
        const baseKey = normalizeBaseWorkKey(item.title || item.name || '')
        if (!titleKey) continue
        if ((idStr && seenIds.has(idStr)) || seenKeys.has(titleKey) || (baseKey && seenBaseKeys.has(baseKey))) {
            continue
        }
        if (idStr) seenIds.add(idStr)
        seenKeys.add(titleKey)
        if (baseKey) seenBaseKeys.add(baseKey)
        merged.push(item)
    }
    return merged
}

const fetchRecentReleasesWithCascade = async (
    userGames,
    ignoredIds,
    { platformFilter = 'all', genreFilter = 'all', page = 1, signal = null } = {},
) => {
    const rawgPlatformsParam = resolveExplicitPlatformParam(platformFilter, userGames)
    const explicitGenreSlug = resolveExplicitGenreSlug(genreFilter)
    const levels = buildRecentReleasesCascadeParams(new Date(), page)
    const mergedNormalized = []
    const seenIds = new Set()
    let rawCountReceived = 0

    for (const stage of levels) {
        if (signal?.aborted) break
        const payload = {
            exclude_additions: true,
            ...stage.params,
            ...(rawgPlatformsParam && stage.level < 3 ? { platforms: rawgPlatformsParam } : {}),
            ...(explicitGenreSlug ? { genres: explicitGenreSlug } : {}),
        }
        try {
            const data = await postProxyJson('/proxy/rawg/discover', payload, 7000)
            if (signal?.aborted) break
            const rawResults = Array.isArray(data?.results) ? data.results : []
            rawCountReceived += rawResults.length
            const qualityFiltered =
                stage.level >= 2 ? filterQualityRecentCandidates(rawResults) : rawResults

            qualityFiltered
                .filter((item) => item && item.id && item.name)
                .forEach((item) => {
                    if (seenIds.has(item.id)) return
                    seenIds.add(item.id)
                    mergedNormalized.push(
                        normalizeRawgCandidate(item, userGames, 'DISCOVER_NEW', platformFilter),
                    )
                })

            const undiscovered = prioritizeDiscoveryDimensionMatches(
                filterUndiscoveredGames(mergedNormalized, userGames, ignoredIds),
                { platformFilter, genreFilter },
            )
            if (undiscovered.length >= 6) {
                return { normalized: mergedNormalized, undiscovered, rawCountReceived }
            }
        } catch (err) {
            console.warn(`[GameTV Discovery] CH 202 nível ${stage.level} falhou:`, err?.message || err)
        }
    }

    return {
        normalized: mergedNormalized,
        undiscovered: prioritizeDiscoveryDimensionMatches(
            filterUndiscoveredGames(mergedNormalized, userGames, ignoredIds),
            { platformFilter, genreFilter },
        ),
        rawCountReceived,
    }
}

export const fetchDiscoveryPool = async (
    channelKey = 'DISCOVER_DNA',
    { platformFilter = 'all', genreFilter = 'all', signal = null, loadNextPage = false } = {},
) => {
    if (!Config.isProxyAvailable()) return []
    if (signal?.aborted) return []

    const state = appStore.get()
    const userGames =
        Array.isArray(state.allGamesStats) && state.allGamesStats.length > 0
            ? state.allGamesStats
            : state.games || []
    const ignoredIds = getIgnoredGames()
    const cacheKey = buildDiscoveryFilterCacheKey(channelKey, platformFilter, genreFilter)

    const cached = discoveryMemoryCache.get(cacheKey)
    const hasValidCache = Boolean(cached && Date.now() < cached.expiry)
    const pageMeta = pageByCacheKey.get(cacheKey) || { page: 1, exhausted: false }

    if (hasValidCache && !loadNextPage) {
        return prioritizeDiscoveryDimensionMatches(
            filterUndiscoveredGames(cached.items, userGames, ignoredIds),
            { platformFilter, genreFilter },
        )
    }

    let targetPage = 1
    if (loadNextPage && hasValidCache) {
        if (pageMeta.exhausted || pageMeta.page >= MAX_DISCOVERY_PAGES) {
            return prioritizeDiscoveryDimensionMatches(
                filterUndiscoveredGames(cached.items, userGames, ignoredIds),
                { platformFilter, genreFilter },
            )
        }
        targetPage = pageMeta.page + 1
    }

    const baseItems = hasValidCache && targetPage > 1 ? cached.items : []

    if (channelKey === 'DISCOVER_NEW') {
        const { normalized, rawCountReceived } = await fetchRecentReleasesWithCascade(userGames, ignoredIds, {
            platformFilter,
            genreFilter,
            page: targetPage,
            signal,
        })
        if (signal?.aborted) return []
        const merged = mergeUniqueNormalizedItems(baseItems, normalized)
        const exhausted = rawCountReceived === 0 || (targetPage > 1 && merged.length === baseItems.length)
        pageByCacheKey.set(cacheKey, { page: targetPage, exhausted })
        if (merged.length > 0) {
            setDiscoveryCacheEntry(cacheKey, merged)
        }
        return prioritizeDiscoveryDimensionMatches(
            filterUndiscoveredGames(merged, userGames, ignoredIds),
            { platformFilter, genreFilter },
        )
    }

    const payload = buildDiscoverPayloadForChannel(channelKey, userGames, {
        platformFilter,
        genreFilter,
        page: targetPage,
    })
    try {
        const data = await postProxyJson('/proxy/rawg/discover', payload, 7000)
        if (signal?.aborted) return []
        const rawResults = Array.isArray(data?.results) ? data.results : []
        const normalized = rawResults
            .filter((item) => item && item.id && item.name)
            .map((item) => normalizeRawgCandidate(item, userGames, channelKey, platformFilter))

        const merged = mergeUniqueNormalizedItems(baseItems, normalized)
        const exhausted =
            rawResults.length === 0 ||
            (targetPage > 1 && merged.length === baseItems.length)
        pageByCacheKey.set(cacheKey, { page: targetPage, exhausted })
        if (merged.length > 0) {
            setDiscoveryCacheEntry(cacheKey, merged)
        }

        return prioritizeDiscoveryDimensionMatches(
            filterUndiscoveredGames(merged, userGames, ignoredIds),
            { platformFilter, genreFilter },
        )
    } catch (err) {
        console.warn('[GameTV Discovery] Falha ao consultar /proxy/rawg/discover:', err?.message || err)
        if (baseItems.length > 0) {
            return prioritizeDiscoveryDimensionMatches(
                filterUndiscoveredGames(baseItems, userGames, ignoredIds),
                { platformFilter, genreFilter },
            )
        }
        return []
    }
}

const sanitizeRawDiscoveryTags = (discoveryGame) => {
    const rawSource = Array.isArray(discoveryGame?.rawTags)
        ? discoveryGame.rawTags
        : Array.isArray(discoveryGame?.tags)
          ? discoveryGame.tags
          : []
    return rawSource
        .map((t) => (typeof t === 'string' ? t : t?.name || ''))
        .map((t) => String(t).trim())
        .filter((t) => t && !/^(?:genre|sub|hltb|time):/i.test(t))
        .slice(0, 6)
}

export const dismissDiscoveryGame = (discoveryGame, { penalize = true } = {}) => {
    const rawgId = discoveryGame?.rawgId ?? discoveryGame?.id
    const shouldPenalize = penalize !== false
    if (rawgId !== undefined && rawgId !== null) {
        ignoreGame(
            rawgId,
            shouldPenalize
                ? {
                      genres: discoveryGame?.genres || [],
                      tags: sanitizeRawDiscoveryTags(discoveryGame),
                  }
                : null,
            { penalize: shouldPenalize },
        )
    }
    invalidateDiscoveryCaches({
        removedTitleKey: discoveryGame?.title || discoveryGame?.name || '',
        removedRawgId: rawgId,
    })
}

export const addDiscoveryGameToWishlist = async (discoveryGame, selectedPlatform = null) => {
    const state = appStore.get()
    if (state.isSharedMode || !state.user) {
        showToast('Faça login na sua conta para adicionar jogos aos Desejados.', 'warning')
        return { ok: false, reason: 'auth_required' }
    }

    const title = String(discoveryGame?.title || discoveryGame?.name || '').trim()
    if (!title) return { ok: false, reason: 'invalid_game' }

    const userGames =
        Array.isArray(state.allGamesStats) && state.allGamesStats.length > 0
            ? state.allGamesStats
            : state.games || []

    const targetPlatform =
        selectedPlatform ||
        discoveryGame.targetPlatform ||
        resolveTargetPlatformForRec(discoveryGame, userGames)

    const targetKey = normalizeGameTitleKey(title)
    const alreadyOwned = userGames.some((g) => normalizeGameTitleKey(g?.title) === targetKey)
    if (alreadyOwned) {
        showToast(`${title} já está em uma das suas listas.`, 'info')
        return { ok: false, reason: 'duplicate' }
    }

    try {
        const existsRemote = await GameService.checkDuplicate(state.user.id, title, targetPlatform)
        if (existsRemote) {
            showToast(`${title} já está cadastrado em ${targetPlatform}.`, 'info')
            return { ok: false, reason: 'duplicate' }
        }

        const hasCyrillic = (str) => /[А-Яа-яЁё]/.test(String(str || ''))
        const newTags = []
        ;(discoveryGame.genres || []).forEach((g) => {
            if (!hasCyrillic(g)) newTags.push(`Genre:${g}`)
        })
        ;(discoveryGame.rawTags || []).forEach((t) => {
            if (!hasCyrillic(t)) newTags.push(`Sub:${t}`)
        })

        try {
            const hltbData = await HLTBService.search(title)
            if (hltbData && hltbData.mainStory > 0) {
                newTags.push(`hltb:main:${hltbData.mainStory}h`)
                newTags.push(`hltb:extras:${hltbData.mainExtras}h`)
                newTags.push(`hltb:100:${hltbData.completionist}h`)
            }
        } catch {
            // HLTB é enriquecimento best-effort
        }

        const payload = {
            title,
            platform: targetPlatform,
            status: 'Desejado',
            image_url: sanitizeUrl(discoveryGame.image_url || ''),
            metacritic: discoveryGame.metacritic || null,
            tags: newTags,
        }

        const savedRaw = await GameService.addGame(payload)
        const saved = Array.isArray(savedRaw) ? savedRaw[0] : savedRaw || { ...payload, id: `local_${Date.now()}` }
        const updatedStats = [...userGames, saved]
        const updatedGames = Array.isArray(state.games) ? [...state.games, saved] : updatedStats
        appStore.setState({ allGamesStats: updatedStats, games: updatedGames })
        clearRecommendationCache()
        invalidateDiscoveryCaches({ removedTitleKey: title, removedRawgId: discoveryGame?.rawgId })
        showToast(`${title} adicionado aos Desejados (${targetPlatform})!`, 'success')
        return { ok: true, game: saved }
    } catch (err) {
        console.error('[GameTV Discovery] Erro ao salvar em Desejados:', err)
        showToast('Não foi possível salvar o jogo nos Desejados.', 'error')
        return { ok: false, reason: 'error', error: err }
    }
}
