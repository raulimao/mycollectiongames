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
    buildRecentReleasesCascadeParams,
    filterQualityRecentCandidates,
} from '../../utils/tvHelpers.js'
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
const discoveryMemoryCache = new Map()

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

const buildDiscoverPayloadForChannel = (channelKey, userGames) => {
    const { rawgPlatformsParam } = resolveCollectionPlatforms(userGames)
    const base = { page_size: 40, page: 1, exclude_additions: true }
    if (rawgPlatformsParam) base.platforms = rawgPlatformsParam

    if (channelKey === 'DISCOVER_NEW') {
        return {
            ...base,
            dates: buildLast365DaysRange(),
            ordering: '-added',
            metacritic: '75,100',
        }
    }

    if (channelKey === 'DISCOVER_ELITE') {
        return {
            ...base,
            metacritic: '85,100',
            ordering: '-metacritic',
        }
    }

    if (channelKey === 'DISCOVER_INDIE') {
        return {
            ...base,
            genres: 'indie',
            metacritic: '80,100',
            ordering: '-rating',
        }
    }

    // DISCOVER_DNA (CH 201) — herda slugs oficiais DNA 2.0 (inclui role-playing-games-rpg)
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

const normalizeRawgCandidate = (raw, userGames, channelKey) => {
    const platforms = Array.isArray(raw.platforms)
        ? raw.platforms.map((p) => p?.platform?.name).filter(Boolean)
        : []
    const genres = Array.isArray(raw.genres) ? raw.genres.map((g) => g?.name).filter(Boolean) : []
    const tags = Array.isArray(raw.tags) ? raw.tags.slice(0, 6).map((t) => t?.name).filter(Boolean) : []
    const targetPlatform = resolveTargetPlatformForRec({ platforms }, userGames)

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

export const clearTVDiscoveryCache = (channelKey = null) => {
    if (channelKey) discoveryMemoryCache.delete(channelKey)
    else discoveryMemoryCache.clear()
}

const fetchRecentReleasesWithCascade = async (userGames, ignoredIds) => {
    const { rawgPlatformsParam } = resolveCollectionPlatforms(userGames)
    const levels = buildRecentReleasesCascadeParams(new Date())
    const mergedNormalized = []
    const seenIds = new Set()

    for (const stage of levels) {
        const payload = {
            exclude_additions: true,
            ...stage.params,
            ...(rawgPlatformsParam && stage.level < 3 ? { platforms: rawgPlatformsParam } : {}),
        }
        try {
            const data = await postProxyJson('/proxy/rawg/discover', payload, 7000)
            const rawResults = Array.isArray(data?.results) ? data.results : []
            const qualityFiltered =
                stage.level >= 2 ? filterQualityRecentCandidates(rawResults) : rawResults

            qualityFiltered
                .filter((item) => item && item.id && item.name)
                .forEach((item) => {
                    if (seenIds.has(item.id)) return
                    seenIds.add(item.id)
                    mergedNormalized.push(normalizeRawgCandidate(item, userGames, 'DISCOVER_NEW'))
                })

            const undiscovered = filterUndiscoveredGames(mergedNormalized, userGames, ignoredIds)
            if (undiscovered.length >= 6) {
                return { normalized: mergedNormalized, undiscovered }
            }
        } catch (err) {
            console.warn(`[GameTV Discovery] CH 202 nível ${stage.level} falhou:`, err?.message || err)
        }
    }

    return {
        normalized: mergedNormalized,
        undiscovered: filterUndiscoveredGames(mergedNormalized, userGames, ignoredIds),
    }
}

export const fetchDiscoveryPool = async (channelKey = 'DISCOVER_DNA') => {
    if (!Config.isProxyAvailable()) return []

    const state = appStore.get()
    const userGames =
        Array.isArray(state.allGamesStats) && state.allGamesStats.length > 0
            ? state.allGamesStats
            : state.games || []
    const ignoredIds = getIgnoredGames()

    const cached = discoveryMemoryCache.get(channelKey)
    if (cached && Date.now() < cached.expiry) {
        return filterUndiscoveredGames(cached.items, userGames, ignoredIds)
    }

    if (channelKey === 'DISCOVER_NEW') {
        const { normalized, undiscovered } = await fetchRecentReleasesWithCascade(userGames, ignoredIds)
        if (normalized.length > 0) {
            discoveryMemoryCache.set(channelKey, {
                items: normalized,
                expiry: Date.now() + DISCOVERY_CACHE_TTL_MS,
            })
        }
        return undiscovered
    }

    const payload = buildDiscoverPayloadForChannel(channelKey, userGames)
    try {
        const data = await postProxyJson('/proxy/rawg/discover', payload, 7000)
        const rawResults = Array.isArray(data?.results) ? data.results : []
        const normalized = rawResults
            .filter((item) => item && item.id && item.name)
            .map((item) => normalizeRawgCandidate(item, userGames, channelKey))

        if (normalized.length > 0) {
            discoveryMemoryCache.set(channelKey, {
                items: normalized,
                expiry: Date.now() + DISCOVERY_CACHE_TTL_MS,
            })
        }

        return filterUndiscoveredGames(normalized, userGames, ignoredIds)
    } catch (err) {
        console.warn('[GameTV Discovery] Falha ao consultar /proxy/rawg/discover:', err?.message || err)
        return []
    }
}

export const dismissDiscoveryGame = (discoveryGame) => {
    const rawgId = discoveryGame?.rawgId ?? discoveryGame?.id
    if (rawgId !== undefined && rawgId !== null) {
        ignoreGame(rawgId, {
            genres: discoveryGame?.genres || [],
            tags: discoveryGame?.rawTags || discoveryGame?.tags || [],
        })
    }
    clearTVDiscoveryCache()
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
        clearTVDiscoveryCache()
        showToast(`${title} adicionado aos Desejados (${targetPlatform})!`, 'success')
        return { ok: true, game: saved }
    } catch (err) {
        console.error('[GameTV Discovery] Erro ao salvar em Desejados:', err)
        showToast('Não foi possível salvar o jogo nos Desejados.', 'error')
        return { ok: false, reason: 'error', error: err }
    }
}
