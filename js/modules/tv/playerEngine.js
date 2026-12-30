/**
 * Motor de Mídia & Player da Game TV:
 * - Lazy-load da YouTube IFrame API (carregada SOMENTE ao abrir a TV, zero custo no boot)
 * - Resolução de mídia (YouTube Proxy, RAWG MP4, Galeria Ken Burns) com propagação correta de forcedFormat
 * - Sincronização de controles Play/Pause/Mute (Desktop, Mobile e Fullscreen)
 * - Retry resiliente + fallback Web Audio para faixas Lo-Fi no canal MUSEU HD
 */

import { appStore } from '../store.js'
import { Config } from '../../config.js'
import { GameService, CacheService } from '../../services/api.js'
import { postProxyJson } from '../../services/proxy.js'
import {
    TV_CHANNELS,
    DISCOVERY_CHANNELS,
    ALL_TV_CHANNELS,
    buildDiverseEPGSchedule,
    detectPlaybackLoopWrap,
    normalizeGameTitleKey,
    buildGallerySlides,
    resolveGallerySlideAtTime,
    createVideoPlaylistSession,
    stepVideoPlaylist,
    markPlaylistVideoFailed,
    resolveDiscoveryForcedFormat,
    filterTVPoolByDimensions,
    resolveVideoMetadataById,
    isLikelyPortugueseVideo,
    rankPortugueseReviewVideos,
    buildYouTubeCaptionParams,
} from '../../utils/tvHelpers.js'
import { loadScriptOnce } from '../../utils/lazyLoader.js'
import {
    tvState,
    MAX_RECENT_GAMES_MEMORY,
    registerTimeout,
    registerInterval,
    clearNamedTimer,
    clearAllTimers,
    recordHistoryEntry,
    mergeVideoMetadata,
    setVideoPlaylist,
    clearVideoPlaylist,
    isVideoPlaylistActive,
} from './state.js'
import { pickNextLofiTrack, playAmbientLofiFallbackChord, playStaticNoise, playBumperChord } from './audio.js'
import { fetchDiscoveryPool } from './discovery.js'
import { syncTVMediaSession } from './mediaSession.js'
import {
    updateDocumentPiPUI,
    isDocumentPiPActive,
    getDocumentPiPMode,
    updateDocumentPiPVideo,
    controlDocumentPiPPlayer,
    closeDocumentPiP,
} from '../pipManager.js'
import { showToast } from '../ui/modals.js'

const YT_IFRAME_API_URL = 'https://www.youtube.com/iframe_api'
const MAX_LOFI_ERROR_RETRIES = 3
const STARTUP_STALL_TIMEOUT_MS = 15000
let discoveryHydrateAbortController = null

const isReviewFormat = (format = '') => {
    const f = String(format || '').trim().toUpperCase()
    return f === 'ANÁLISE' || f === 'ANALISE' || f === 'REVIEW'
}

export const buildYouTubeEmbedUrlWithPrefs = (videoId, captionsEnabled = Boolean(tvState.captionsEnabled)) => {
    const cap = buildYouTubeCaptionParams(captionsEnabled)
    const params = new URLSearchParams({
        autoplay: '1',
        controls: '0',
        fs: '1',
        modestbranding: '1',
        enablejsapi: '1',
        disablekb: '1',
        rel: '0',
        iv_load_policy: '3',
        cc_load_policy: String(cap.cc_load_policy),
        cc_lang_pref: cap.cc_lang_pref,
        hl: cap.hl,
    })
    return `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?${params.toString()}`
}

export const abortDiscoveryPreviewHydration = () => {
    if (discoveryHydrateAbortController) {
        try {
            discoveryHydrateAbortController.abort()
        } catch {
            // Ignora
        }
        discoveryHydrateAbortController = null
    }
    tvState.discoveryHydrating = false
}

export const ensureYouTubeAPI = () => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return Promise.resolve()
    if (window.YT && typeof window.YT.Player === 'function') return Promise.resolve()
    return loadScriptOnce(YT_IFRAME_API_URL, () => Boolean(window.YT && typeof window.YT.Player === 'function')).catch(
        () => {},
    )
}

export const destroyYouTubePlayer = () => {
    if (window.tvPlayer && typeof window.tvPlayer.destroy === 'function') {
        try {
            window.tvPlayer.destroy()
        } catch {
            // Ignora falha caso o nó DOM já tenha sido removido
        }
    }
    window.tvPlayer = null
    tvState.mainPlayerVideoId = null
}

export const sanitizeQueryTitle = (title = '') =>
    String(title)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()

export const fetchYoutubeVideoIds = async (
    query,
    { lang = null, preferPortugueseReviews = false } = {},
) => {
    if (!query || !Config.isProxyAvailable()) return []
    const langTag = lang ? String(lang).trim() : 'global'
    const cacheKey = `yt_v5_${langTag}_${query.toLowerCase().replace(/\s+/g, '_')}`
    const cached = await CacheService.get(cacheKey)
    if (cached && Array.isArray(cached.ids) && cached.ids.length > 0) {
        if (Array.isArray(cached.videos) && cached.videos.length > 0) {
            const ordered = preferPortugueseReviews ? rankPortugueseReviewVideos(cached.videos) : cached.videos
            mergeVideoMetadata(ordered)
            return ordered.map((v) => v.id).filter(Boolean)
        }
        return cached.ids
    }

    try {
        const body = lang ? { query, lang } : { query }
        const data = await postProxyJson('/proxy/youtube', body, 6000)
        const rawVideos = Array.isArray(data?.videos)
            ? data.videos.filter((v) => v && typeof v === 'object' && v.id)
            : []
        const rankedVideos = preferPortugueseReviews ? rankPortugueseReviewVideos(rawVideos) : rawVideos
        const ids =
            rankedVideos.length > 0
                ? rankedVideos.map((v) => v.id)
                : Array.isArray(data?.videoIds)
                  ? data.videoIds
                  : data?.videoId
                    ? [data.videoId]
                    : []
        if (rankedVideos.length > 0) mergeVideoMetadata(rankedVideos)
        if (ids.length > 0) {
            await CacheService.set(cacheKey, { ids, videos: rankedVideos }, 1440)
            return ids
        }
    } catch {
        // Retorna vazio em caso de indisponibilidade do proxy YouTube
    }
    return []
}

export const getFilteredPool = () => {
    const { allGamesStats, games } = appStore.get()
    const source = allGamesStats && allGamesStats.length > 0 ? allGamesStats : games || []
    return filterTVPoolByDimensions(source, {
        scope: tvState.currentTVScope,
        platform: tvState.platformFilter,
        genre: tvState.genreFilter,
    })
}

export const isDiscoveryChannel = (channelKey = tvState.currentTVChannel) =>
    Boolean(DISCOVERY_CHANNELS[channelKey])

export const getActiveChannelPool = (channelKey = tvState.currentTVChannel) => {
    if (isDiscoveryChannel(channelKey)) {
        return Array.isArray(tvState.discoveryPools[channelKey]) ? tvState.discoveryPools[channelKey] : []
    }
    return getFilteredPool()
}

export const ensureDiscoveryPool = async (channelKey = tvState.currentTVChannel, { signal = null } = {}) => {
    if (!isDiscoveryChannel(channelKey)) return getFilteredPool()
    const pool = await fetchDiscoveryPool(channelKey, {
        platformFilter: tvState.platformFilter,
        genreFilter: tvState.genreFilter,
        signal,
    })
    if (signal?.aborted) return []
    tvState.discoveryPools[channelKey] = Array.isArray(pool) ? pool : []
    return tvState.discoveryPools[channelKey]
}

export const hydrateDiscoveryChannelPreviews = async ({ force = false, onUpdate = null } = {}) => {
    if (!tvState.tvBox || !Config.isProxyAvailable()) return
    const keys = Object.keys(DISCOVERY_CHANNELS)
    const alreadyHydrated =
        !force && keys.every((k) => Boolean(tvState.epgSchedule[k]?.nowGame?.image_url))
    if (alreadyHydrated) return

    abortDiscoveryPreviewHydration()
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    discoveryHydrateAbortController = controller
    const signal = controller?.signal || null
    tvState.discoveryHydrating = true
    onUpdate?.()

    try {
        await Promise.allSettled(
            keys.map(async (chKey) => {
                const pool = await fetchDiscoveryPool(chKey, {
                    platformFilter: tvState.platformFilter,
                    genreFilter: tvState.genreFilter,
                    signal,
                })
                if (signal?.aborted) return
                tvState.discoveryPools[chKey] = Array.isArray(pool) ? pool : []
            }),
        )
        if (signal?.aborted || !tvState.tvBox) return

        // Distribui capas e títulos distintos entre os 4 canais CH 201–204
        const usedTitles = new Set()
        keys.forEach((chKey) => {
            const pool = Array.isArray(tvState.discoveryPools[chKey]) ? tvState.discoveryPools[chKey] : []
            if (pool.length === 0) {
                tvState.epgSchedule[chKey] = null
                return
            }
            const withImg = pool.filter((g) => Boolean(g?.image_url))
            const ordered = withImg.length > 0 ? withImg : pool
            const distinctNow = ordered.find((g) => !usedTitles.has(normalizeGameTitleKey(g.title))) || ordered[0]
            usedTitles.add(normalizeGameTitleKey(distinctNow.title))
            const nextGame =
                ordered.find(
                    (g) =>
                        normalizeGameTitleKey(g.title) !== normalizeGameTitleKey(distinctNow.title) &&
                        !usedTitles.has(normalizeGameTitleKey(g.title)),
                ) ||
                ordered.find((g) => normalizeGameTitleKey(g.title) !== normalizeGameTitleKey(distinctNow.title)) ||
                null
            tvState.epgSchedule[chKey] = { nowGame: distinctNow, nextGame }
        })
    } finally {
        if (discoveryHydrateAbortController === controller) {
            discoveryHydrateAbortController = null
            tvState.discoveryHydrating = false
            if (tvState.tvBox) onUpdate?.()
        }
    }
}

export const removeGameFromDiscoveryPools = (game) => {
    const targetKey = normalizeGameTitleKey(game?.title || game?.name || '')
    if (!targetKey) return
    Object.keys(DISCOVERY_CHANNELS).forEach((chKey) => {
        const list = tvState.discoveryPools[chKey]
        if (Array.isArray(list)) {
            tvState.discoveryPools[chKey] = list.filter(
                (item) => normalizeGameTitleKey(item?.title || item?.name || '') !== targetKey,
            )
        }
        const sched = tvState.epgSchedule[chKey]
        if (
            sched &&
            (normalizeGameTitleKey(sched.nowGame?.title) === targetKey ||
                normalizeGameTitleKey(sched.nextGame?.title) === targetKey)
        ) {
            tvState.epgSchedule[chKey] = null
        }
    })
}

export const refreshEPGSchedule = (activeGame = null) => {
    const vaultPool = getFilteredPool()
    if (vaultPool.length > 0) {
        const schedule = buildDiverseEPGSchedule(TV_CHANNELS, vaultPool, {
            activeChannel: !isDiscoveryChannel(tvState.currentTVChannel) ? tvState.currentTVChannel : null,
            activeGame: !isDiscoveryChannel(tvState.currentTVChannel) ? activeGame : null,
            recentTitles: tvState.recentGameTitles,
            existingSchedule: tvState.epgSchedule,
        })
        Object.keys(TV_CHANNELS).forEach((chKey) => {
            tvState.epgSchedule[chKey] = schedule[chKey] || tvState.epgSchedule[chKey]
        })
    }

    Object.keys(DISCOVERY_CHANNELS).forEach((chKey) => {
        const discPool = tvState.discoveryPools[chKey]
        if (Array.isArray(discPool) && discPool.length > 0) {
            const discSched = buildDiverseEPGSchedule(
                { [chKey]: DISCOVERY_CHANNELS[chKey] },
                discPool,
                {
                    activeChannel: chKey === tvState.currentTVChannel ? chKey : null,
                    activeGame: chKey === tvState.currentTVChannel ? activeGame : null,
                    recentTitles: tvState.recentGameTitles,
                    existingSchedule: tvState.epgSchedule,
                },
            )
            if (discSched[chKey]) tvState.epgSchedule[chKey] = discSched[chKey]
        }
    })
}

export const buildLiveTickerMessages = () => {
    const { allGamesStats, games, isSharedMode } = appStore.get()
    const pool = (allGamesStats && allGamesStats.length > 0 ? allGamesStats : games) || []
    if (pool.length === 0) {
        return ['📡 VAULT CABLE NETWORK AO VIVO • SINTONIZANDO SUA COLEÇÃO']
    }

    const backlogCount = pool.filter((g) => g.status === 'Backlog').length
    const playingGames = pool.filter((g) => g.status === 'Jogando')
    const wishlistCount = pool.filter((g) => g.status === 'Desejado').length
    const completedCount = pool.filter((g) => ['Platinado', 'Jogo Zerado'].includes(g.status)).length
    const topMeta = [...pool].sort((a, b) => (Number(b.metacritic) || 0) - (Number(a.metacritic) || 0))[0]
    const mostExpensive = [...pool].sort((a, b) => (Number(b.price_paid) || 0) - (Number(a.price_paid) || 0))[0]

    const msgs = [
        `📡 VAULT NETWORK HD • ${pool.length} JOGOS NO ACERVO (${completedCount} FINALIZADOS)`,
        `⏳ RADAR DE BACKLOG: ${backlogCount} JOGOS AGUARDANDO SUA PRÓXIMA SESSÃO`,
    ]
    if (playingGames.length > 0) {
        msgs.push(
            `🎮 EM CAMPANHA ATIVA: ${playingGames
                .map((g) => g.title.toUpperCase())
                .slice(0, 3)
                .join(' • ')}`,
        )
    }
    if (topMeta && topMeta.metacritic) {
        msgs.push(`🏆 ACLAMAÇÃO CRÍTICA: ${topMeta.title.toUpperCase()} LIDERA COM METACRITIC ${topMeta.metacritic}`)
    }
    // Privacidade: nunca expõe cotação financeira no ticker em Modo Visitante (?u=...)
    if (!isSharedMode && mostExpensive && Number(mostExpensive.price_paid) > 0) {
        const val = Number(mostExpensive.price_paid).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
        msgs.push(`💎 COTAÇÃO DO COFRE: ${mostExpensive.title.toUpperCase()} É O ITEM DE MAIOR VALOR (${val})`)
    }
    if (wishlistCount > 0) {
        msgs.push(`🔥 HYPE MONITOR: ${wishlistCount} JOGOS NA LISTA DE DESEJOS`)
    }
    return msgs
}

export const buildCategoryQueries = (game, format) => {
    const cleanName = sanitizeQueryTitle(game.title)
    const platform = game.platform && game.platform !== 'Outros' ? sanitizeQueryTitle(game.platform) : ''

    if (format === 'TRAILER') {
        return [
            `${cleanName} ${platform} official launch trailer`.trim(),
            `${cleanName} official story reveal trailer`.trim(),
            `${cleanName} ${platform} cinematic trailer`.trim(),
        ]
    }
    if (format === 'GAMEPLAY') {
        return [
            `${cleanName} ${platform} gameplay walkthrough no commentary`.trim(),
            `${cleanName} longplay full gameplay 60fps`.trim(),
            `${cleanName} ${platform} boss fight combat gameplay`.trim(),
        ]
    }
    if (format === 'OST') {
        return [
            `${cleanName} ost original soundtrack main theme`.trim(),
            `${cleanName} full soundtrack ost music`.trim(),
        ]
    }
    if (isReviewFormat(format)) {
        return [
            `${cleanName} analise vale a pena pt br`.trim(),
            `${cleanName} analise critica jogo portugues`.trim(),
            `${cleanName} review pt br analise completa`.trim(),
        ]
    }
    return [
        `${cleanName} analise vale a pena pt br`.trim(),
        `${cleanName} analise critica jogo portugues`.trim(),
    ]
}

export const selectFreshVideoCandidate = (videoIds, format, sameGameMode = false) => {
    if (!Array.isArray(videoIds) || videoIds.length === 0) return null

    const currentVideoId = tvState.currentActiveResult?.id || null
    const unseen = videoIds.filter(
        (id) => id && id !== currentVideoId && !tvState.playedMediaSignatures.has(`yt:${id}`),
    )

    if (unseen.length > 0) {
        let candidatePool = unseen
        if (isReviewFormat(format)) {
            const ptUnseen = unseen.filter((id) => isLikelyPortugueseVideo(tvState.videoMetaMap[id] || {}))
            if (ptUnseen.length > 0) candidatePool = ptUnseen
        }
        const windowSize = isReviewFormat(format)
            ? Math.min(2, candidatePool.length)
            : sameGameMode || format !== 'TRAILER'
              ? Math.min(4, candidatePool.length)
              : Math.min(2, candidatePool.length)
        const chosenIdx = isReviewFormat(format) && !sameGameMode ? 0 : Math.floor(Math.random() * windowSize)
        const chosenId = candidatePool[chosenIdx]
        const remainingUnseen = unseen.filter((id) => id !== chosenId)
        const alreadySeen = videoIds.filter((id) => id && id !== chosenId && !remainingUnseen.includes(id))
        return {
            videoId: chosenId,
            candidateIds: [chosenId, ...remainingUnseen, ...alreadySeen],
        }
    }

    const nonCurrent = videoIds.filter((id) => id && id !== currentVideoId)
    const fallbackPool = nonCurrent.length > 0 ? nonCurrent : videoIds
    const chosenId = fallbackPool[Math.floor(Math.random() * fallbackPool.length)]
    return {
        videoId: chosenId,
        candidateIds: videoIds,
    }
}

export const resolveMediaForGameAndFormat = async (game, format, options = {}) => {
    if (!game) return null
    const { sameGameMode = false } = options

    if (format === 'ARTWORK') {
        const details = await GameService.getGameDetails(game.title).catch(() => null)
        const rawUrls = []
        if (details) {
            const shotLists = [details.screenshots, details.short_screenshots]
            shotLists.forEach((list) => {
                if (!Array.isArray(list)) return
                list.forEach((s) => {
                    const u = typeof s === 'string' ? s : s?.image
                    if (u) rawUrls.push(u)
                })
            })
            if (details.background_image_additional) rawUrls.push(details.background_image_additional)
            if (details.background_image) rawUrls.push(details.background_image)
        }
        if (game.image_url) rawUrls.push(game.image_url)

        const gallery = buildGallerySlides(rawUrls, game.title)
        if (gallery.slides.length === 0) return null

        const cleanName = sanitizeQueryTitle(game.title)
        const ostTrackIds = cleanName ? await fetchYoutubeVideoIds(`${cleanName} ost original soundtrack`) : []
        return {
            game,
            format,
            type: 'artwork',
            urls: gallery.slides.map((s) => s.url),
            slides: gallery.slides,
            slideDurationSec: gallery.slideDurationSec,
            totalDurationSec: gallery.totalDurationSec,
            ostTrackIds: Array.isArray(ostTrackIds) ? ostTrackIds.slice(0, 6) : [],
            audioLabel: ostTrackIds.length > 0 ? 'OST do Jogo' : 'Ambient Lo-Fi',
        }
    }

    if (format === 'TRAILER') {
        const details = await GameService.getGameDetails(game.title)
        if (details && details.trailers && details.trailers.length > 0) {
            const unseenRawg = details.trailers.filter((t) => {
                const u = t?.data?.max || t?.data?.['480']
                return u && u !== tvState.currentActiveResult?.url && !tvState.playedMediaSignatures.has(`rawg:${u}`)
            })
            if (unseenRawg.length > 0) {
                const trailer = unseenRawg[Math.floor(Math.random() * unseenRawg.length)]
                const url = trailer?.data?.max || trailer?.data?.['480']
                if (url) {
                    return { game, format, type: 'rawg', url, isSameGameZap: sameGameMode }
                }
            }
        }
    }

    const queries = buildCategoryQueries(game, format)
    const offsetKey = `${game.title}__${format}`
    const startVariant = sameGameMode ? (tvState.sameGameQueryOffset[offsetKey] || 0) % queries.length : 0
    if (sameGameMode) {
        tvState.sameGameQueryOffset[offsetKey] = (tvState.sameGameQueryOffset[offsetKey] || 0) + 1
    }

    const reviewMode = isReviewFormat(format)
    for (let qIdx = 0; qIdx < queries.length; qIdx++) {
        const query = queries[(startVariant + qIdx) % queries.length]
        const videoIds = await fetchYoutubeVideoIds(query, {
            lang: reviewMode ? 'pt-BR' : null,
            preferPortugueseReviews: reviewMode,
        })
        if (videoIds.length === 0) continue

        const hasUnseenInBatch = videoIds.some(
            (id) => id && id !== tvState.currentActiveResult?.id && !tvState.playedMediaSignatures.has(`yt:${id}`),
        )
        if (!hasUnseenInBatch && qIdx + 1 < queries.length) {
            continue
        }

        const picked = selectFreshVideoCandidate(videoIds, format, sameGameMode)
        if (picked && picked.videoId) {
            const embedUrl = buildYouTubeEmbedUrlWithPrefs(picked.videoId, tvState.captionsEnabled)
            return {
                game,
                format,
                type: 'youtube',
                url: embedUrl,
                id: picked.videoId,
                candidateIds: picked.candidateIds,
                currentCandidateIdx: 0,
                isSameGameZap: sameGameMode,
            }
        }
    }
    return null
}

export const pickRandomGameWithVideo = async (
    sessionId,
    isBackgroundPrefetch = false,
    preferredGame = null,
    options = {},
) => {
    const { sameGameMode = false, forcedFormat = null } = options
    const isDiscChannel = isDiscoveryChannel(tvState.currentTVChannel)
    const pool = isDiscChannel ? await ensureDiscoveryPool(tvState.currentTVChannel) : getFilteredPool()
    if (pool.length === 0) return null

    const tagDiscoveryIfNeeded = (resolved) => {
        if (!resolved) return null
        if (isDiscChannel || resolved.game?.isDiscovery) {
            return {
                ...resolved,
                isDiscovery: true,
                discoveryChannel: tvState.currentTVChannel,
            }
        }
        return resolved
    }

    if (sameGameMode && preferredGame) {
        let formatOrder
        if (forcedFormat) {
            const otherFormats = ['GAMEPLAY', 'TRAILER', 'ANÁLISE', 'OST', 'ARTWORK'].filter((f) => f !== forcedFormat)
            formatOrder = [forcedFormat, ...otherFormats]
        } else if (isDiscChannel || tvState.currentTVChannel === 'MIX') {
            const allVideoFormats = isDiscChannel ? ['GAMEPLAY', 'ANÁLISE', 'TRAILER'] : ['GAMEPLAY', 'TRAILER', 'ANÁLISE', 'OST']
            const currentFmt = tvState.currentActiveResult?.format
            const diffFormats = allVideoFormats.filter((f) => f !== currentFmt)
            for (let i = diffFormats.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1))
                ;[diffFormats[i], diffFormats[j]] = [diffFormats[j], diffFormats[i]]
            }
            formatOrder = [...diffFormats, ...(currentFmt && currentFmt !== 'ARTWORK' ? [currentFmt] : [])]
        } else if (tvState.currentTVChannel === 'ARTWORK') {
            formatOrder = ['TRAILER', 'GAMEPLAY', 'OST']
        } else {
            const fallbackFormats = ['GAMEPLAY', 'TRAILER', 'ANÁLISE', 'OST'].filter(
                (f) => f !== tvState.currentTVChannel,
            )
            formatOrder = [tvState.currentTVChannel, ...fallbackFormats]
        }

        for (const fmt of formatOrder) {
            if (!isBackgroundPrefetch && (sessionId !== tvState.currentZapSessionId || !tvState.tvBox)) return null
            const resolved = await resolveMediaForGameAndFormat(preferredGame, fmt, { sameGameMode: true })
            if (resolved) return tagDiscoveryIfNeeded(resolved)
        }
        return null
    }

    const shuffled = [...pool]
    for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
    }

    const currentTitle = tvState.currentActiveResult?.game?.title || null
    shuffled.sort((a, b) => {
        const aIsCurrent = a.title === currentTitle ? 1 : 0
        const bIsCurrent = b.title === currentTitle ? 1 : 0
        if (aIsCurrent !== bIsCurrent) return aIsCurrent - bIsCurrent

        const aRecentIdx = tvState.recentGameTitles.indexOf(a.title)
        const bRecentIdx = tvState.recentGameTitles.indexOf(b.title)
        const aScore = aRecentIdx === -1 ? -1 : aRecentIdx
        const bScore = bRecentIdx === -1 ? -1 : bRecentIdx
        return aScore - bScore
    })

    if (preferredGame && (!currentTitle || preferredGame.title !== currentTitle || pool.length === 1)) {
        const idx = shuffled.findIndex((g) => g.title === preferredGame.title)
        if (idx > 0) {
            const [item] = shuffled.splice(idx, 1)
            shuffled.unshift(item)
        } else if (idx === -1) {
            shuffled.unshift(preferredGame)
        }
    }

    const effectiveDiscoveryFormat = isDiscChannel
        ? forcedFormat || resolveDiscoveryForcedFormat(tvState.discoveryFormat)
        : null

    let allowedFormats = isDiscChannel
        ? effectiveDiscoveryFormat
            ? [effectiveDiscoveryFormat]
            : ['GAMEPLAY', 'ANÁLISE', 'TRAILER']
        : ['TRAILER', 'GAMEPLAY', 'ANÁLISE', 'ARTWORK', 'OST']
    if (!isDiscChannel && tvState.currentTVChannel !== 'MIX') {
        allowedFormats = [tvState.currentTVChannel]
    } else if (!effectiveDiscoveryFormat && tvState.currentActiveResult?.format) {
        const nonRepeating = allowedFormats.filter((f) => f !== tvState.currentActiveResult.format)
        if (nonRepeating.length > 0) allowedFormats = nonRepeating
    }

    const maxAttempts = Math.min(10, shuffled.length)
    for (let i = 0; i < maxAttempts; i++) {
        if (!isBackgroundPrefetch && (sessionId !== tvState.currentZapSessionId || !tvState.tvBox)) return null
        if (isBackgroundPrefetch && !tvState.tvBox) return null

        const game = shuffled[i]
        const format = allowedFormats[Math.floor(Math.random() * allowedFormats.length)]
        const resolved = await resolveMediaForGameAndFormat(game, format, { sameGameMode: false })
        if (resolved) return tagDiscoveryIfNeeded(resolved)
    }
    return null
}

export const triggerPrefetch = () => {
    if (!tvState.tvBox || tvState.isPrefetching) return
    const targetChannel = tvState.currentTVChannel
    const targetScope = tvState.currentTVScope
    const targetDiscFmt = isDiscoveryChannel(targetChannel) ? tvState.discoveryFormat : null

    if (
        tvState.prefetchedItem &&
        tvState.prefetchedItem.channel === targetChannel &&
        tvState.prefetchedItem.scope === targetScope &&
        tvState.prefetchedItem.discoveryFormat === targetDiscFmt &&
        tvState.prefetchedItem.result
    ) {
        return
    }

    const scheduledNextGame = tvState.epgSchedule[targetChannel]?.nextGame || null
    tvState.isPrefetching = true
    pickRandomGameWithVideo(tvState.currentZapSessionId, true, scheduledNextGame)
        .then((res) => {
            if (
                res &&
                tvState.tvBox &&
                tvState.currentTVChannel === targetChannel &&
                tvState.currentTVScope === targetScope &&
                (!isDiscoveryChannel(targetChannel) || tvState.discoveryFormat === targetDiscFmt)
            ) {
                tvState.prefetchedItem = {
                    channel: targetChannel,
                    scope: targetScope,
                    discoveryFormat: targetDiscFmt,
                    result: res,
                }
            }
        })
        .catch(() => {})
        .finally(() => {
            tvState.isPrefetching = false
        })
}

export const applyIframeFullscreenAttrs = () => {
    if (!tvState.tvBox || !tvState.tvBox.body) return
    const iframes = tvState.tvBox.body.querySelectorAll('iframe')
    iframes.forEach((iframe) => {
        iframe.setAttribute('allow', 'autoplay; fullscreen; encrypted-media; picture-in-picture')
        iframe.setAttribute('allowfullscreen', '')
        iframe.referrerPolicy = 'strict-origin-when-cross-origin'
        iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin')
    })
}

const SVG_PLAY =
    '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>'
const SVG_PAUSE =
    '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>'
const SVG_VOL_ON =
    '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>'
const SVG_VOL_OFF =
    '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>'

export const syncMuteIcons = () => {
    const root = tvState.tvBox?.body
    if (!root) return
    root.querySelectorAll('#tvMuteIcon, .tv-mute-icon').forEach((icon) => {
        icon.innerHTML = tvState.isTVMuted ? SVG_VOL_OFF : SVG_VOL_ON
    })
    root.querySelectorAll('#tvMuteLabel, .tv-mute-label').forEach((label) => {
        label.textContent = tvState.isTVMuted ? 'Mudo' : 'Som'
    })
}

export const syncPlayPauseIcons = () => {
    const root = tvState.tvBox?.body
    if (!root) return
    root.querySelectorAll('#tvPlayPauseIcon, .tv-playpause-icon').forEach((icon) => {
        icon.innerHTML = tvState.isTVPaused ? SVG_PLAY : SVG_PAUSE
    })
    root.querySelectorAll('#tvPlayPauseLabel, .tv-playpause-label').forEach((label) => {
        label.textContent = tvState.isTVPaused ? 'Play' : 'Pausar'
    })
    tvState.tvBox?.syncRadioPlayingState?.(!tvState.isTVPaused)
    updateDocumentPiPUI({ isPaused: tvState.isTVPaused })
}

const isYouTubeDocPiPActive = () => isDocumentPiPActive() && getDocumentPiPMode() === 'youtube-host'

export const getMainPlayerCurrentTime = () => {
    if (window.tvPlayer && typeof window.tvPlayer.getCurrentTime === 'function') {
        try {
            const t = Number(window.tvPlayer.getCurrentTime())
            if (Number.isFinite(t) && t >= 0) return Math.floor(t)
        } catch {
            // Player ainda não pronto
        }
    }
    return 0
}

export const pauseMainPlayerSilently = () => {
    if (window.tvPlayer && typeof window.tvPlayer.pauseVideo === 'function') {
        try {
            window.tvPlayer.pauseVideo()
        } catch {
            // Ignora
        }
    }
}

export const applyMuteStateToActivePlayer = () => {
    syncMuteIcons()
    if (isYouTubeDocPiPActive()) {
        controlDocumentPiPPlayer(tvState.isTVMuted ? 'mute' : 'unmute')
        return
    }
    if (window.tvPlayer && typeof window.tvPlayer.mute === 'function') {
        try {
            if (tvState.isTVMuted) window.tvPlayer.mute()
            else window.tvPlayer.unMute()
        } catch {
            // Player ainda carregando
        }
    }

    const videoEl = tvState.tvBox?.body?.querySelector('#tvVideoPlayer')
    if (videoEl) {
        videoEl.muted = tvState.isTVMuted
    }
}

export const setPausedState = (shouldPause) => {
    if (!tvState.tvBox || !tvState.tvBox.body) return
    tvState.isTVPaused = Boolean(shouldPause)
    syncPlayPauseIcons()
    syncTVMediaSession({ isPlaying: !tvState.isTVPaused })

    if (isYouTubeDocPiPActive()) {
        controlDocumentPiPPlayer(tvState.isTVPaused ? 'pause' : 'play')
        return
    }

    const galleryStage = tvState.tvBox.body.querySelector('#tvGalleryStage')
    if (galleryStage) {
        galleryStage.classList.toggle('is-paused', tvState.isTVPaused)
    }

    if (window.tvPlayer && typeof window.tvPlayer.pauseVideo === 'function') {
        try {
            if (tvState.isTVPaused) window.tvPlayer.pauseVideo()
            else window.tvPlayer.playVideo()
        } catch {
            // Ignora se ainda não inicializado
        }
    }

    const videoEl = tvState.tvBox.body.querySelector('#tvVideoPlayer')
    if (videoEl) {
        try {
            if (tvState.isTVPaused) videoEl.pause()
            else videoEl.play()
        } catch {
            // Ignora
        }
    }
}

export const handleDocPiPHostStateChange = (stateCode) => {
    if (!tvState.tvBox) return
    const PS = window.YT?.PlayerState || { ENDED: 0, PLAYING: 1, PAUSED: 2 }
    if (stateCode === PS.ENDED) {
        if (isVideoPlaylistActive()) {
            playPlaylistStep(1)
            return
        }
        playNext()
    } else if (stateCode === PS.PAUSED) {
        tvState.isTVPaused = true
        syncPlayPauseIcons()
        syncTVMediaSession({ isPlaying: false })
    } else if (stateCode === PS.PLAYING) {
        tvState.isTVPaused = false
        syncPlayPauseIcons()
        syncTVMediaSession({ isPlaying: true })
    }
}

export const handleDocPiPHostTimeUpdate = (currentTime, durationTime) => {
    if (!tvState.tvBox?.body) return
    const fill = tvState.tvBox.body.querySelector('#tvProgressFill')
    const timeEl = tvState.tvBox.body.querySelector('#tvProgressTime')
    if (fill && durationTime > 0) {
        fill.style.width = `${Math.min(100, Math.max(0, (currentTime / durationTime) * 100))}%`
    }
    if (timeEl && durationTime > 0) {
        timeEl.textContent = `${formatDurationClock(currentTime)} / ${formatDurationClock(durationTime)}`
    }
}

export const handleDocPiPHostError = () => {
    if (!tvState.tvBox) return
    const active = tvState.currentActiveResult
    if (isVideoPlaylistActive() && active?.id) {
        const nextSession = markPlaylistVideoFailed(tvState.videoPlaylist, active.id)
        if (nextSession) {
            setVideoPlaylist(nextSession)
            const nextResult = buildPlaylistResult(nextSession)
            if (nextResult) {
                tvState.currentZapSessionId += 1
                recordHistoryEntry(nextResult)
                renderTVResult(nextResult)
                return
            }
        }
        clearVideoPlaylist()
        showToast('Vídeos desta playlist indisponíveis para incorporação. Voltando ao canal.', 'warning')
        playNext()
        return
    }

    if (
        active &&
        Array.isArray(active.candidateIds) &&
        typeof active.currentCandidateIdx === 'number' &&
        active.currentCandidateIdx + 1 < active.candidateIds.length
    ) {
        active.currentCandidateIdx += 1
        active.id = active.candidateIds[active.currentCandidateIdx]
        const channelMeta = ALL_TV_CHANNELS[tvState.currentTVChannel] || TV_CHANNELS.MIX
        updateDocumentPiPVideo({
            videoId: active.id,
            title: `${channelMeta.num} • ${active.game?.title || 'GameVault TV'}`,
            startSeconds: 0,
            muted: Boolean(tvState.isTVMuted),
            paused: false,
            captions: Boolean(tvState.captionsEnabled),
        })
        return
    }
    playNext()
}

export const resumeMainPlayerAfterDocPiP = (resumeTime = 0, wasPaused = false) => {
    if (!tvState.tvBox) return
    const active = tvState.currentActiveResult
    if (!active || active.type !== 'youtube' || !active.id) return

    const safeTime = Math.max(0, Math.floor(Number(resumeTime) || 0))
    const shouldPause = Boolean(wasPaused)

    // Se o player da aba principal ainda existe para o MESMO vídeo, apenas posiciona e retoma
    if (
        window.tvPlayer &&
        typeof window.tvPlayer.seekTo === 'function' &&
        tvState.mainPlayerVideoId === active.id
    ) {
        try {
            if (safeTime > 0) window.tvPlayer.seekTo(safeTime, true)
            if (shouldPause) window.tvPlayer.pauseVideo?.()
            else window.tvPlayer.playVideo?.()
            tvState.isTVPaused = shouldPause
            syncPlayPauseIcons()
            syncTVMediaSession({ isPlaying: !shouldPause })
            return
        } catch {
            // Fallback para remontagem limpa no segundo exato
        }
    }

    renderTVResult({ ...active, startSeconds: safeTime, startPaused: shouldPause })
}

/**
 * Player de áudio 100% isolado para a Galeria HD:
 * - Prioriza a OST original do jogo; cai para Lo-Fi e depois Web Audio Ambient Synth.
 * - NUNCA dispara playNext() em onError ou ENDED (preservando o slideshow até o fim do tempo).
 */
export const mountArtworkYouTubeAudio = (ostTrackIds = [], onAudioLabelChange = null) => {
    const queue = Array.isArray(ostTrackIds) ? ostTrackIds.filter(Boolean) : []
    const failedTracks = new Set()
    let retries = 0
    let queueIdx = 0
    let activeTrackId = queue.length > 0 ? queue[0] : pickNextLofiTrack()
    let usingOst = queue.length > 0

    const pickNextTrack = () => {
        if (usingOst && queueIdx + 1 < queue.length) {
            queueIdx += 1
            return queue[queueIdx]
        }
        usingOst = false
        onAudioLabelChange?.('Ambient Lo-Fi')
        return pickNextLofiTrack(failedTracks)
    }

    const playerVarsCommon = {
        autoplay: 1,
        controls: 0,
        fs: 0,
        modestbranding: 1,
        enablejsapi: 1,
        disablekb: 1,
        rel: 0,
        iv_load_policy: 3,
        origin: window.location.origin,
    }

    const initYT = () => {
        if (!tvState.tvBox || !tvState.tvBox.body || !tvState.tvBox.body.querySelector('#tvIframePlayer')) return

        if (window.YT && window.YT.Player) {
            window.tvPlayer = new window.YT.Player('tvIframePlayer', {
                width: '200',
                height: '200',
                videoId: activeTrackId,
                playerVars: playerVarsCommon,
                events: {
                    onReady: (event) => {
                        applyIframeFullscreenAttrs()
                        try {
                            event.target.setVolume(50)
                            if (tvState.isTVMuted) event.target.mute()
                            if (!tvState.isTVPaused) event.target.playVideo()
                        } catch {
                            // Ignora bloqueio de autoplay
                        }
                    },
                    onStateChange: (event) => {
                        // Isolamento absoluto: se a música acabar antes da galeria, apenas carrega outra faixa
                        if (event.data === window.YT.PlayerState.ENDED && tvState.tvBox) {
                            activeTrackId = pickNextTrack()
                            try {
                                event.target.loadVideoById(activeTrackId)
                            } catch {
                                playAmbientLofiFallbackChord()
                                onAudioLabelChange?.('Ambient Synth')
                            }
                        }
                    },
                    onError: (event) => {
                        failedTracks.add(activeTrackId)
                        if (retries < Math.min(2, MAX_LOFI_ERROR_RETRIES)) {
                            retries += 1
                            activeTrackId = pickNextTrack()
                            try {
                                event.target.loadVideoById(activeTrackId)
                                return
                            } catch {
                                // Cai no fallback ambiente
                            }
                        }
                        playAmbientLofiFallbackChord()
                        onAudioLabelChange?.('Ambient Synth')
                    },
                },
            })
        } else {
            registerTimeout(initYT, 500, 'ytInitTimeoutArtwork')
        }
    }
    registerTimeout(initYT, 100, 'ytInitTimeoutArtwork')
}

export const applyCaptionsPreferenceToPlayer = (player, enabled, { allowSoftReload = false } = {}) => {
    const wantOn = Boolean(enabled)
    let appliedLive = false

    if (player) {
        try {
            if (wantOn) {
                if (typeof player.loadModule === 'function') player.loadModule('captions')
                if (typeof player.setOption === 'function') {
                    const tracklist =
                        typeof player.getOption === 'function' ? player.getOption('captions', 'tracklist') : null
                    if (Array.isArray(tracklist) && tracklist.length > 0) {
                        const ptBr = tracklist.find((t) =>
                            String(t?.languageCode || '').toLowerCase().startsWith('pt-br'),
                        )
                        const ptAny = tracklist.find((t) =>
                            String(t?.languageCode || '').toLowerCase().startsWith('pt'),
                        )
                        const chosen = ptBr || ptAny
                        if (chosen) {
                            player.setOption('captions', 'track', chosen)
                        } else {
                            player.setOption('captions', 'track', {
                                ...tracklist[0],
                                translationLanguage: { languageCode: 'pt', languageName: 'Português' },
                            })
                        }
                        appliedLive = true
                    } else {
                        player.setOption('captions', 'track', { languageCode: 'pt' })
                    }
                }
            } else {
                if (typeof player.setOption === 'function') {
                    player.setOption('captions', 'track', {})
                    appliedLive = true
                }
                if (typeof player.unloadModule === 'function') player.unloadModule('captions')
            }
        } catch {
            // Fallback suave abaixo
        }
    }

    if (allowSoftReload && !appliedLive && tvState.currentActiveResult?.type === 'youtube' && tvState.currentActiveResult?.id) {
        const active = tvState.currentActiveResult
        const updatedUrl = buildYouTubeEmbedUrlWithPrefs(active.id, wantOn)
        active.url = updatedUrl
        if (window.YT && typeof window.YT.Player === 'function' && tvState.tvBox) {
            const currTime = Math.max(0, Math.floor(getMainPlayerCurrentTime()))
            renderTVResult({ ...active, startSeconds: currTime, startPaused: Boolean(tvState.isTVPaused) })
        }
    } else if (tvState.currentActiveResult?.type === 'youtube' && tvState.currentActiveResult?.id) {
        tvState.currentActiveResult.url = buildYouTubeEmbedUrlWithPrefs(tvState.currentActiveResult.id, wantOn)
    }

    if (isYouTubeDocPiPActive()) {
        controlDocumentPiPPlayer('captions', wantOn)
    }
    return appliedLive
}

export const buildPlaylistResult = (session) => {
    if (!session || !Array.isArray(session.videoIds) || session.videoIds.length === 0) return null
    const videoId = session.videoIds[session.index]
    if (!videoId) return null
    const isDisc = Boolean(session.isDiscovery || session.game?.isDiscovery)
    return {
        game: session.game,
        format: session.format,
        type: 'youtube',
        id: videoId,
        url: buildYouTubeEmbedUrlWithPrefs(videoId, tvState.captionsEnabled),
        candidateIds: [...session.videoIds],
        currentCandidateIdx: session.index,
        isSameGameZap: true,
        ...(isDisc
            ? { isDiscovery: true, discoveryChannel: session.game?.discoveryChannel || tvState.currentTVChannel }
            : {}),
    }
}

export const activatePlaylistFromResult = (result, startIndex = null) => {
    if (!result || result.type !== 'youtube' || !Array.isArray(result.candidateIds) || result.candidateIds.length === 0) {
        return null
    }
    const resolvedIdx =
        typeof startIndex === 'number'
            ? startIndex
            : Math.max(0, result.candidateIds.indexOf(result.id))
    const session = createVideoPlaylistSession({
        game: result.game,
        format: result.format,
        videoIds: result.candidateIds,
        startIndex: resolvedIdx,
        isDiscovery: Boolean(result.isDiscovery || result.game?.isDiscovery),
    })
    return setVideoPlaylist(session)
}

export const playPlaylistStep = (direction = 1) => {
    if (!tvState.tvBox || !isVideoPlaylistActive()) return false
    const nextSession = stepVideoPlaylist(tvState.videoPlaylist, direction)
    if (!nextSession) {
        clearVideoPlaylist()
        showToast('Todos os vídeos desta playlist falharam. Voltando ao canal.', 'warning')
        playNext()
        return true
    }
    setVideoPlaylist(nextSession)
    const nextResult = buildPlaylistResult(nextSession)
    if (!nextResult) {
        clearVideoPlaylist()
        playNext()
        return true
    }
    tvState.currentZapSessionId += 1
    recordHistoryEntry(nextResult)
    renderTVResult(nextResult)
    return true
}

export const mountNormalYouTubePlayer = (result, onEnded) => {
    const captionVars = buildYouTubeCaptionParams(tvState.captionsEnabled)
    const playerVarsCommon = {
        autoplay: result.startPaused ? 0 : 1,
        controls: 0,
        fs: 1,
        loop: 0,
        modestbranding: 1,
        enablejsapi: 1,
        disablekb: 1,
        rel: 0,
        iv_load_policy: 3,
        ...captionVars,
        origin: window.location.origin,
    }
    const safeStart = Math.max(0, Math.floor(Number(result.startSeconds) || 0))
    if (safeStart > 0) playerVarsCommon.start = safeStart

    let playbackStarted = false
    const recoverFromBrokenEmbed = (targetPlayer = null) => {
        clearNamedTimer('startupStallTimeout')
        if (isVideoPlaylistActive()) {
            const nextSession = markPlaylistVideoFailed(tvState.videoPlaylist, result.id)
            if (nextSession) {
                setVideoPlaylist(nextSession)
                const nextResult = buildPlaylistResult(nextSession)
                if (nextResult) {
                    tvState.currentZapSessionId += 1
                    recordHistoryEntry(nextResult)
                    renderTVResult(nextResult)
                    return
                }
            }
            clearVideoPlaylist()
            showToast('Vídeos desta playlist indisponíveis para incorporação. Voltando ao canal.', 'warning')
            if (tvState.tvBox) playNext()
            return
        }

        if (
            targetPlayer &&
            typeof targetPlayer.loadVideoById === 'function' &&
            Array.isArray(result.candidateIds) &&
            typeof result.currentCandidateIdx === 'number' &&
            result.currentCandidateIdx + 1 < result.candidateIds.length
        ) {
            result.currentCandidateIdx += 1
            result.id = result.candidateIds[result.currentCandidateIdx]
            try {
                targetPlayer.loadVideoById(result.id)
                return
            } catch {
                // Se falhar ao trocar ID, avança para o próximo jogo
            }
        }
        if (tvState.tvBox) onEnded()
    }

    const initYT = () => {
        if (!tvState.tvBox || !tvState.tvBox.body || !tvState.tvBox.body.querySelector('#tvIframePlayer')) return

        if (window.YT && window.YT.Player) {
            tvState.mainPlayerVideoId = result.id
            window.tvPlayer = new window.YT.Player('tvIframePlayer', {
                width: '100%',
                height: '100%',
                videoId: result.id,
                playerVars: playerVarsCommon,
                events: {
                    onReady: (event) => {
                        applyIframeFullscreenAttrs()
                        applyMuteStateToActivePlayer()
                        applyCaptionsPreferenceToPlayer(event.target, tvState.captionsEnabled)
                        if (result.startPaused) {
                            tvState.isTVPaused = true
                            syncPlayPauseIcons()
                            syncTVMediaSession({ isPlaying: false })
                            try {
                                event.target.pauseVideo?.()
                            } catch {
                                // Ignora
                            }
                            return
                        }
                        // Watchdog estritamente de arranque inicial (cancelado no 1º PLAYING/PAUSED — NUNCA corta vídeo longo!)
                        if (!playbackStarted) {
                            registerTimeout(
                                () => {
                                    if (!playbackStarted && tvState.tvBox && !tvState.isTVPaused) {
                                        recoverFromBrokenEmbed(event.target)
                                    }
                                },
                                STARTUP_STALL_TIMEOUT_MS,
                                'startupStallTimeout',
                            )
                        }
                    },
                    onStateChange: (event) => {
                        if (isYouTubeDocPiPActive()) return
                        if (event.data === window.YT.PlayerState.ENDED) {
                            playbackStarted = true
                            clearNamedTimer('startupStallTimeout')
                            if (tvState.tvBox) onEnded()
                        } else if (event.data === window.YT.PlayerState.PAUSED) {
                            playbackStarted = true
                            clearNamedTimer('startupStallTimeout')
                            tvState.isTVPaused = true
                            syncPlayPauseIcons()
                            syncTVMediaSession({ isPlaying: false })
                        } else if (event.data === window.YT.PlayerState.PLAYING) {
                            const wasFirstPlay = !playbackStarted
                            playbackStarted = true
                            clearNamedTimer('startupStallTimeout')
                            tvState.isTVPaused = false
                            syncPlayPauseIcons()
                            syncTVMediaSession({ isPlaying: true })
                            if (wasFirstPlay && tvState.captionsEnabled) {
                                applyCaptionsPreferenceToPlayer(event.target, true)
                            }
                        }
                    },
                    onError: (event) => {
                        if (isYouTubeDocPiPActive()) return
                        recoverFromBrokenEmbed(event.target)
                    },
                },
            })
            applyIframeFullscreenAttrs()
        } else {
            registerTimeout(initYT, 500, 'ytInitTimeoutNormal')
        }
    }
    registerTimeout(initYT, 100, 'ytInitTimeoutNormal')
}

const formatDurationClock = (seconds) => {
    if (!seconds || Number.isNaN(seconds)) return '0:00'
    const mins = Math.floor(seconds / 60)
    const secs = Math.floor(seconds % 60)
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`
}

const preloadGalleryImages = (slides, fallbackUrl) => {
    if (typeof window === 'undefined' || typeof window.Image !== 'function') return
    slides.forEach((slide, idx) => {
        if (idx === 0 || !slide?.url) return
        const img = new window.Image()
        img.onerror = () => {
            if (fallbackUrl && slide.url !== fallbackUrl) {
                slide.url = fallbackUrl
            }
        }
        img.src = slide.url
    })
}

export const syncGalleryProgressUI = () => {
    const gs = tvState.galleryState
    const root = tvState.tvBox?.body
    if (!gs || !root) return
    const fill = root.querySelector('#tvProgressFill')
    const timeEl = root.querySelector('#tvProgressTime')
    const pct = gs.totalDurationSec > 0 ? (gs.elapsedSec / gs.totalDurationSec) * 100 : 0
    if (fill) fill.style.width = `${Math.min(100, Math.max(0, pct))}%`
    if (timeEl) {
        timeEl.textContent = `${formatDurationClock(gs.elapsedSec)} / ${formatDurationClock(gs.totalDurationSec)}`
    }
}

export const jumpGallerySlide = (targetIndex) => {
    const gs = tvState.galleryState
    if (!gs || !Array.isArray(gs.slides) || gs.slides.length === 0) return
    const total = gs.slides.length
    const normalizedIdx = ((Number(targetIndex) % total) + total) % total
    gs.activeIndex = normalizedIdx
    gs.elapsedSec = Math.min(gs.totalDurationSec - 1, normalizedIdx * gs.slideDurationSec)
    tvState.tvBox?.setGallerySlide?.(normalizedIdx, gs.slides[normalizedIdx])
    syncGalleryProgressUI()
}

export const stepGallerySlide = (delta) => {
    const gs = tvState.galleryState
    if (!gs || !Array.isArray(gs.slides) || gs.slides.length === 0) return
    jumpGallerySlide(gs.activeIndex + delta)
}

export const attachMediaRuntime = (result, onEnded) => {
    const root = tvState.tvBox?.body
    if (!root || !result) return

    let endedDispatched = false
    const triggerEndedOnce = () => {
        if (endedDispatched || !tvState.tvBox) return
        endedDispatched = true
        onEnded()
    }

    if (result.type === 'artwork') {
        const slides =
            Array.isArray(result.slides) && result.slides.length > 0
                ? result.slides
                : buildGallerySlides(result.urls || [result.game?.image_url], result.game?.title).slides
        const slideDurationSec = Number(result.slideDurationSec) || 8
        const totalDurationSec = Math.max(48, Number(result.totalDurationSec) || slides.length * slideDurationSec)

        tvState.galleryState = {
            slides,
            activeIndex: 0,
            elapsedSec: 0,
            slideDurationSec,
            totalDurationSec,
            audioLabel: result.audioLabel || 'Ambient Lo-Fi',
        }

        preloadGalleryImages(slides, result.game?.image_url || slides[0]?.url || '')
        syncGalleryProgressUI()

        mountArtworkYouTubeAudio(result.ostTrackIds || [], (newLabel) => {
            if (tvState.galleryState) tvState.galleryState.audioLabel = newLabel
            tvState.tvBox?.setGalleryAudioLabel?.(newLabel)
        })

        registerInterval(
            () => {
                const gs = tvState.galleryState
                if (!gs || !tvState.tvBox?.body || tvState.isTVPaused) return
                gs.elapsedSec += 0.5
                syncGalleryProgressUI()

                if (gs.elapsedSec >= gs.totalDurationSec) {
                    if (result.lockedInMoreVideos) {
                        gs.elapsedSec = 0
                        gs.activeIndex = 0
                        tvState.tvBox.setGallerySlide?.(0, gs.slides[0])
                        syncGalleryProgressUI()
                        return
                    }
                    triggerEndedOnce()
                    return
                }

                const nextIdx = resolveGallerySlideAtTime(gs.elapsedSec, gs.slides.length, gs.slideDurationSec)
                if (nextIdx !== gs.activeIndex) {
                    gs.activeIndex = nextIdx
                    tvState.tvBox.setGallerySlide?.(nextIdx, gs.slides[nextIdx])
                }
            },
            500,
            'artworkInterval',
        )
        return
    }

    tvState.galleryState = null

    if (result.type === 'rawg') {
        const videoEl = root.querySelector('#tvVideoPlayer')
        if (videoEl) {
            videoEl.muted = tvState.isTVMuted
            videoEl.addEventListener('ended', triggerEndedOnce)
            videoEl.addEventListener('error', triggerEndedOnce)
            videoEl.addEventListener('pause', () => {
                tvState.isTVPaused = true
                syncPlayPauseIcons()
                syncTVMediaSession({ isPlaying: false })
            })
            videoEl.addEventListener('play', () => {
                tvState.isTVPaused = false
                syncPlayPauseIcons()
                syncTVMediaSession({ isPlaying: true })
            })
        }
    } else if (result.type === 'youtube') {
        mountNormalYouTubePlayer(result, triggerEndedOnce)
    }

    let prevObservedTime = 0
    registerInterval(
        () => {
            if (!tvState.tvBox?.body) return
            const fill = tvState.tvBox.body.querySelector('#tvProgressFill')
            const timeEl = tvState.tvBox.body.querySelector('#tvProgressTime')
            if (!fill) return

            let percentage = 0
            let currentTime = 0
            let durationTime = 0

            if (
                result.type === 'youtube' &&
                window.tvPlayer &&
                typeof window.tvPlayer.getCurrentTime === 'function' &&
                typeof window.tvPlayer.getDuration === 'function'
            ) {
                try {
                    currentTime = window.tvPlayer.getCurrentTime() || 0
                    durationTime = window.tvPlayer.getDuration() || 0
                    if (durationTime > 0) percentage = (currentTime / durationTime) * 100
                } catch {
                    // Player ainda não pronto
                }
            } else if (result.type === 'rawg') {
                const videoEl = tvState.tvBox.body.querySelector('#tvVideoPlayer')
                if (videoEl && videoEl.duration > 0) {
                    currentTime = videoEl.currentTime
                    durationTime = videoEl.duration
                    percentage = (currentTime / videoEl.duration) * 100
                }
            }

            // Quebra qualquer loop silencioso de YouTube Shorts ou embed que não dispara ENDED
            if (
                !tvState.isTVPaused &&
                detectPlaybackLoopWrap({
                    prevTime: prevObservedTime,
                    currentTime,
                    duration: durationTime,
                    manualSeekAt: tvState.lastManualSeekAt,
                    now: Date.now(),
                })
            ) {
                triggerEndedOnce()
                return
            }
            if (currentTime > 0) prevObservedTime = currentTime

            fill.style.width = `${Math.min(100, Math.max(0, percentage))}%`
            if (timeEl && durationTime > 0) {
                timeEl.textContent = `${formatDurationClock(currentTime)} / ${formatDurationClock(durationTime)}`
            }
        },
        500,
        'progressInterval',
    )
}

export const seekActivePlayer = (pct) => {
    const clamped = Math.max(0, Math.min(1, Number(pct) || 0))
    tvState.lastManualSeekAt = Date.now()
    if (tvState.currentActiveResult?.type === 'artwork' && tvState.galleryState) {
        const gs = tvState.galleryState
        gs.elapsedSec = gs.totalDurationSec * clamped
        const nextIdx = resolveGallerySlideAtTime(gs.elapsedSec, gs.slides.length, gs.slideDurationSec)
        gs.activeIndex = nextIdx
        tvState.tvBox?.setGallerySlide?.(nextIdx, gs.slides[nextIdx])
        syncGalleryProgressUI()
        return
    }
    if (window.tvPlayer && window.tvPlayer.getDuration && window.tvPlayer.seekTo) {
        const duration = window.tvPlayer.getDuration()
        if (duration > 0) window.tvPlayer.seekTo(duration * clamped, true)
    } else {
        const videoEl = tvState.tvBox?.body?.querySelector('#tvVideoPlayer')
        if (videoEl && videoEl.duration > 0) videoEl.currentTime = videoEl.duration * clamped
    }
}

export const seekActivePlayerByDelta = (deltaSeconds = 0) => {
    const delta = Number(deltaSeconds) || 0
    if (!delta) return
    tvState.lastManualSeekAt = Date.now()
    if (isYouTubeDocPiPActive()) {
        controlDocumentPiPPlayer('seekBy', delta)
        return
    }
    if (tvState.currentActiveResult?.type === 'artwork' && tvState.galleryState) {
        const gs = tvState.galleryState
        const nextSec = Math.max(0, Math.min(gs.totalDurationSec - 1, gs.elapsedSec + delta))
        seekActivePlayer(gs.totalDurationSec > 0 ? nextSec / gs.totalDurationSec : 0)
        return
    }
    if (window.tvPlayer && window.tvPlayer.getCurrentTime && window.tvPlayer.getDuration && window.tvPlayer.seekTo) {
        try {
            const curr = window.tvPlayer.getCurrentTime() || 0
            const dur = window.tvPlayer.getDuration() || 0
            if (dur > 0) window.tvPlayer.seekTo(Math.max(0, Math.min(dur - 1, curr + delta)), true)
        } catch {
            // Player ainda carregando
        }
    } else {
        const videoEl = tvState.tvBox?.body?.querySelector('#tvVideoPlayer')
        if (videoEl && videoEl.duration > 0) {
            videoEl.currentTime = Math.max(0, Math.min(videoEl.duration - 1, videoEl.currentTime + delta))
        }
    }
}

export const readIsCurrentlyPaused = () => {
    if (tvState.currentActiveResult?.type === 'artwork' || isYouTubeDocPiPActive()) {
        return Boolean(tvState.isTVPaused)
    }
    let paused = tvState.isTVPaused
    if (window.tvPlayer && typeof window.tvPlayer.getPlayerState === 'function' && window.YT?.PlayerState) {
        try {
            const st = window.tvPlayer.getPlayerState()
            if (st === window.YT.PlayerState.PLAYING) paused = false
            else if (st === window.YT.PlayerState.PAUSED) paused = true
        } catch {
            // Fallback para flag booleana
        }
    }
    return paused
}

export const promoteGameToPlaying = async (game) => {
    if (!game || appStore.get().isSharedMode) return false
    await GameService.updateGame(game.id, { status: 'Jogando' })
    game.status = 'Jogando'
    return true
}

export const renderTVResult = (result) => {
    const shell = tvState.tvBox
    if (!shell) return
    destroyYouTubePlayer()
    clearAllTimers()
    tvState.isTVPaused = false
    tvState.currentActiveResult = result

    if (!result) {
        if (!Config.isProxyAvailable()) return shell.renderStaticProxyNotice()
        if (isDiscoveryChannel(tvState.currentTVChannel)) {
            const meta = ALL_TV_CHANNELS[tvState.currentTVChannel] || DISCOVERY_CHANNELS.DISCOVER_DNA
            shell.renderDiscoveryEmpty(meta)
            return
        }
        shell.renderNoSignal()
        if (getFilteredPool().length > 0) {
            registerTimeout(() => tvState.tvBox && playNext(), 5000, 'retrySignalTimeout')
        }
        return
    }

    if (result.type === 'youtube' && result.id) tvState.playedMediaSignatures.add(`yt:${result.id}`)
    else if (result.type === 'rawg' && result.url) tvState.playedMediaSignatures.add(`rawg:${result.url}`)
    if (result.game?.title) {
        const idx = tvState.recentGameTitles.indexOf(result.game.title)
        if (idx !== -1) tvState.recentGameTitles.splice(idx, 1)
        tvState.recentGameTitles.push(result.game.title)
        if (tvState.recentGameTitles.length > MAX_RECENT_GAMES_MEMORY) tvState.recentGameTitles.shift()
    }

    refreshEPGSchedule(result.game)
    shell.renderMediaAndContext(result)

    const channelMeta = ALL_TV_CHANNELS[tvState.currentTVChannel] || TV_CHANNELS.MIX
    const pipTitle = `${channelMeta.num} • ${result.game?.title || 'GameVault TV'}`
    syncTVMediaSession({
        title: result.game?.title || 'GameVault TV',
        channelLabel: `${channelMeta.num} • ${channelMeta.label}`,
        formatLabel: result.format || '',
        coverUrl: result.slides?.[0]?.url || result.game?.image_url || '',
        isPlaying: !result.startPaused,
    })

    // Se a janela flutuante Document PiP (YouTube host) está aberta:
    // troca o vídeo direto no host same-origin sem acordar o player da aba principal!
    if (isYouTubeDocPiPActive()) {
        if (result.type === 'youtube' && result.id) {
            tvState.mainPlayerVideoId = null
            updateDocumentPiPVideo({
                videoId: result.id,
                title: pipTitle,
                startSeconds: Math.max(0, Math.floor(Number(result.startSeconds) || 0)),
                muted: Boolean(tvState.isTVMuted),
                paused: Boolean(result.startPaused),
                captions: Boolean(tvState.captionsEnabled),
            })
            registerTimeout(() => triggerPrefetch(), 2500, 'prefetchTimeout')
            return
        }
        // Novo item é Galeria HD ou MP4 nativo: fecha o host YouTube e devolve ao app
        closeDocumentPiP()
    }

    updateDocumentPiPUI({
        title: pipTitle,
        isPaused: Boolean(result.startPaused),
    })

    attachMediaRuntime(result, () => {
        if (isVideoPlaylistActive()) {
            playPlaylistStep(1)
            return
        }
        playNext()
    })
    registerTimeout(() => triggerPrefetch(), 2500, 'prefetchTimeout')
}

export const playNext = async (preferredGame = null, forceBumper = false, options = {}) => {
    const shell = tvState.tvBox
    if (!shell) return
    const {
        sameGameMode = false,
        forcedFormat = null,
        activatePlaylist = false,
        lockedInMoreVideos = false,
    } = options
    const sessionId = ++tvState.currentZapSessionId

    destroyYouTubePlayer()
    clearAllTimers()
    if (!Config.isProxyAvailable()) return shell.renderStaticProxyNotice()

    tvState.zapCounter += 1
    const channelMeta = ALL_TV_CHANNELS[tvState.currentTVChannel] || TV_CHANNELS.MIX
    shell.setTitle(
        sameGameMode && preferredGame ? `Buscando +Vídeos de ${preferredGame.title}...` : `Sintonizando ${channelMeta.num}...`,
    )
    shell.renderStaticCanvas()
    playStaticNoise()

    const startTime = Date.now()
    const currentDiscFmt = isDiscoveryChannel(tvState.currentTVChannel) ? tvState.discoveryFormat : null
    const canUsePrefetch =
        !preferredGame &&
        !sameGameMode &&
        !forcedFormat &&
        tvState.prefetchedItem?.channel === tvState.currentTVChannel &&
        tvState.prefetchedItem?.scope === tvState.currentTVScope &&
        tvState.prefetchedItem?.discoveryFormat === currentDiscFmt &&
        tvState.prefetchedItem?.result
    const result = canUsePrefetch
        ? tvState.prefetchedItem.result
        : await pickRandomGameWithVideo(sessionId, false, preferredGame, { sameGameMode, forcedFormat })
    tvState.prefetchedItem = null

    if (sessionId !== tvState.currentZapSessionId || !tvState.tvBox) return
    const elapsed = Date.now() - startTime
    if (elapsed < 320) await new Promise((r) => registerTimeout(r, 320 - elapsed, 'staticMinWaitTimeout'))
    if (sessionId !== tvState.currentZapSessionId || !tvState.tvBox) return
    clearNamedTimer('staticInterval')

    if (result && !sameGameMode && (forceBumper || tvState.zapCounter % 4 === 0)) {
        playBumperChord()
        const backlogCount = getFilteredPool().filter((g) => g.status === 'Backlog').length
        const quote =
            backlogCount > 0
                ? `Você possui ${backlogCount} jogos no Backlog esperando por você.`
                : 'Transmissão exclusiva do seu Cofre.'
        shell.renderBumper(channelMeta, result.game?.title || 'sua coleção', quote)
        await new Promise((r) => registerTimeout(r, 1200, 'bumperWaitTimeout'))
        if (sessionId !== tvState.currentZapSessionId || !tvState.tvBox) return
    }

    if (result) {
        result.channelKey = result.channelKey || tvState.currentTVChannel
        if (result.type === 'youtube' && result.id) {
            const meta = resolveVideoMetadataById(result.id, tvState.videoMetaMap, result.game?.title || '', 0)
            if (meta.hasRealTitle) result.videoTitle = meta.title
            if (meta.channel && meta.channel !== 'YouTube') result.videoChannel = meta.channel
            if (meta.duration) result.videoDuration = meta.duration
        }
        if (activatePlaylist && result.type === 'youtube') {
            activatePlaylistFromResult(result)
        } else if (result.type === 'artwork' && lockedInMoreVideos) {
            clearVideoPlaylist()
            result.lockedInMoreVideos = true
        }
        recordHistoryEntry(result, { skipPersist: Boolean(appStore.get().isSharedMode) })
    }
    renderTVResult(result)
}
