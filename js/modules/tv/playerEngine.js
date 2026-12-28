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
import { TV_CHANNELS } from '../../utils/tvHelpers.js'
import { loadScriptOnce } from '../../utils/lazyLoader.js'
import { tvState, registerTimeout } from './state.js'
import { pickNextLofiTrack, playAmbientLofiFallbackChord } from './audio.js'

const YT_IFRAME_API_URL = 'https://www.youtube.com/iframe_api'
const MAX_LOFI_ERROR_RETRIES = 3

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
}

export const sanitizeQueryTitle = (title = '') =>
    String(title)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()

export const fetchYoutubeVideoIds = async (query) => {
    if (!query || !Config.isProxyAvailable()) return []
    const cacheKey = `yt_v3_${query.toLowerCase().replace(/\s+/g, '_')}`
    const cachedIds = await CacheService.get(cacheKey)
    if (Array.isArray(cachedIds) && cachedIds.length > 0) return cachedIds

    try {
        const data = await postProxyJson('/proxy/youtube', { query }, 6000)
        const ids = Array.isArray(data?.videoIds)
            ? data.videoIds
            : data?.videoId
                ? [data.videoId]
                : []
        if (ids.length > 0) {
            await CacheService.set(cacheKey, ids, 1440)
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
    const notSold = source.filter((g) => g.status !== 'Vendido')
    const basePool = notSold.length > 0 ? notSold : source
    if (basePool.length === 0) return []

    let scoped = basePool
    if (tvState.currentTVScope === 'BACKLOG') {
        scoped = basePool.filter((g) => ['Backlog', 'Jogando', 'Coleção'].includes(g.status))
    } else if (tvState.currentTVScope === 'WISHLIST') {
        scoped = source.filter((g) => g.status === 'Desejado')
    } else if (tvState.currentTVScope === 'ELITE') {
        scoped = basePool.filter(
            (g) => ['Platinado', 'Jogo Zerado'].includes(g.status) || Number(g.metacritic) >= 85,
        )
    }

    return scoped.length > 0 ? scoped : basePool
}

export const refreshEPGSchedule = (activeGame = null) => {
    const pool = getFilteredPool()
    if (pool.length === 0) return

    const pickRandom = (excludeTitles = []) => {
        const excludeSet = new Set(excludeTitles.filter(Boolean))
        const candidates = pool.length > excludeSet.size ? pool.filter((g) => !excludeSet.has(g.title)) : pool
        return candidates[Math.floor(Math.random() * candidates.length)] || pool[0]
    }

    const usedNowTitles = []
    if (activeGame?.title) usedNowTitles.push(activeGame.title)

    Object.keys(TV_CHANNELS).forEach((chKey) => {
        const existing = tvState.epgSchedule[chKey]
        if (chKey === tvState.currentTVChannel && activeGame) {
            const nextG =
                existing && existing.nextGame && existing.nextGame.title !== activeGame.title
                    ? existing.nextGame
                    : pickRandom([activeGame.title, ...tvState.recentGameTitles])
            tvState.epgSchedule[chKey] = { nowGame: activeGame, nextGame: nextG }
        } else if (!existing || !existing.nowGame || !existing.nextGame) {
            const nowG = pickRandom([...usedNowTitles, ...tvState.recentGameTitles.slice(-3)])
            if (nowG?.title) usedNowTitles.push(nowG.title)
            const nextG = pickRandom([nowG?.title, ...usedNowTitles])
            tvState.epgSchedule[chKey] = { nowGame: nowG, nextGame: nextG }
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
    return [
        `${cleanName} review analise pt br vale a pena`.trim(),
        `${cleanName} analise completa review portugues`.trim(),
        `${cleanName} ${platform} video review`.trim(),
    ]
}

export const selectFreshVideoCandidate = (videoIds, format, sameGameMode = false) => {
    if (!Array.isArray(videoIds) || videoIds.length === 0) return null

    const currentVideoId = tvState.currentActiveResult?.id || null
    const unseen = videoIds.filter(
        (id) => id && id !== currentVideoId && !tvState.playedMediaSignatures.has(`yt:${id}`),
    )

    if (unseen.length > 0) {
        const windowSize =
            sameGameMode || format !== 'TRAILER' ? Math.min(4, unseen.length) : Math.min(2, unseen.length)
        const chosenIdx = Math.floor(Math.random() * windowSize)
        const chosenId = unseen[chosenIdx]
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
        const details = await GameService.getGameDetails(game.title)
        if (details) {
            let urls = []
            if (details.short_screenshots && details.short_screenshots.length > 0) {
                urls = details.short_screenshots
                    .map((s) => s.image)
                    .filter((img) => img && img !== details.background_image)
                if (urls.length === 0) {
                    urls = details.short_screenshots.map((s) => s.image).filter(Boolean)
                }
            } else if (details.background_image_additional) {
                urls = [details.background_image_additional]
            } else if (details.background_image) {
                urls = [details.background_image]
            }

            if (urls.length > 0) {
                return { game, format, type: 'artwork', urls }
            }
        }
        return null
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

    for (let qIdx = 0; qIdx < queries.length; qIdx++) {
        const query = queries[(startVariant + qIdx) % queries.length]
        const videoIds = await fetchYoutubeVideoIds(query)
        if (videoIds.length === 0) continue

        const hasUnseenInBatch = videoIds.some(
            (id) => id && id !== tvState.currentActiveResult?.id && !tvState.playedMediaSignatures.has(`yt:${id}`),
        )
        if (!hasUnseenInBatch && qIdx + 1 < queries.length) {
            continue
        }

        const picked = selectFreshVideoCandidate(videoIds, format, sameGameMode)
        if (picked && picked.videoId) {
            const embedUrl = `https://www.youtube.com/embed/${picked.videoId}?autoplay=1&controls=0&fs=1&modestbranding=1&enablejsapi=1&disablekb=1&rel=0&iv_load_policy=3`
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
    const pool = getFilteredPool()
    if (pool.length === 0) return null

    if (sameGameMode && preferredGame) {
        let formatOrder
        if (forcedFormat) {
            const otherFormats = ['GAMEPLAY', 'TRAILER', 'ANÁLISE', 'OST', 'ARTWORK'].filter((f) => f !== forcedFormat)
            formatOrder = [forcedFormat, ...otherFormats]
        } else if (tvState.currentTVChannel === 'MIX') {
            const allVideoFormats = ['GAMEPLAY', 'TRAILER', 'ANÁLISE', 'OST']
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
            if (resolved) return resolved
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

    let allowedFormats = ['TRAILER', 'GAMEPLAY', 'ANÁLISE', 'ARTWORK', 'OST']
    if (tvState.currentTVChannel !== 'MIX') {
        allowedFormats = [tvState.currentTVChannel]
    } else if (tvState.currentActiveResult?.format) {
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
        if (resolved) return resolved
    }
    return null
}

export const triggerPrefetch = () => {
    if (!tvState.tvBox || tvState.isPrefetching) return
    const targetChannel = tvState.currentTVChannel
    const targetScope = tvState.currentTVScope

    if (
        tvState.prefetchedItem &&
        tvState.prefetchedItem.channel === targetChannel &&
        tvState.prefetchedItem.scope === targetScope &&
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
                tvState.currentTVScope === targetScope
            ) {
                tvState.prefetchedItem = {
                    channel: targetChannel,
                    scope: targetScope,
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
    })
}

export const syncMuteIcons = () => {
    if (!tvState.tvBox || !tvState.tvBox.body) return
    tvState.tvBox.body.querySelectorAll('#tvMuteIcon, .tv-mute-icon').forEach((icon) => {
        icon.className = tvState.isTVMuted
            ? 'fa-solid fa-volume-xmark tv-mute-icon'
            : 'fa-solid fa-volume-high tv-mute-icon'
    })
    const muteLabel = tvState.tvBox.body.querySelector('#tvMuteLabel')
    if (muteLabel) {
        muteLabel.textContent = tvState.isTVMuted ? 'Mudo' : 'Som'
    }
}

export const syncPlayPauseIcons = () => {
    if (!tvState.tvBox || !tvState.tvBox.body) return
    tvState.tvBox.body.querySelectorAll('#tvPlayPauseIcon, .tv-playpause-icon').forEach((icon) => {
        icon.className = tvState.isTVPaused
            ? 'fa-solid fa-play tv-playpause-icon'
            : 'fa-solid fa-pause tv-playpause-icon'
    })
    const playLabel = tvState.tvBox.body.querySelector('#tvPlayPauseLabel')
    if (playLabel) {
        playLabel.textContent = tvState.isTVPaused ? 'Play' : 'Pausar'
    }
    const maxCtrlBtn = tvState.tvBox.body.querySelector('.mobile-tv-max-controls .is-primary span')
    if (maxCtrlBtn) {
        maxCtrlBtn.textContent = tvState.isTVPaused ? 'Play' : 'Pausar'
    }
}

export const applyMuteStateToActivePlayer = () => {
    syncMuteIcons()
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

export const mountArtworkYouTubeAudio = (initialTrackId, onEnded) => {
    const failedTracks = new Set()
    let retries = 0
    let activeTrackId = initialTrackId || pickNextLofiTrack()

    const playerVarsCommon = {
        autoplay: 1,
        controls: 0,
        fs: 1,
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
                        try {
                            event.target.setVolume(50)
                            if (tvState.isTVMuted) event.target.mute()
                            if (!tvState.isTVPaused) event.target.playVideo()
                        } catch {
                            // Ignora bloqueio de autoplay
                        }
                    },
                    onStateChange: (event) => {
                        if (event.data === window.YT.PlayerState.ENDED && tvState.tvBox) {
                            onEnded()
                        }
                    },
                    onError: (event) => {
                        failedTracks.add(activeTrackId)
                        if (retries < MAX_LOFI_ERROR_RETRIES) {
                            retries += 1
                            activeTrackId = pickNextLofiTrack(failedTracks)
                            try {
                                event.target.loadVideoById(activeTrackId)
                                return
                            } catch {
                                // Cai no fallback ambiente
                            }
                        }
                        playAmbientLofiFallbackChord()
                    },
                },
            })
        } else {
            registerTimeout(initYT, 500, 'ytInitTimeoutArtwork')
        }
    }
    registerTimeout(initYT, 100, 'ytInitTimeoutArtwork')
}

export const mountNormalYouTubePlayer = (result, onEnded) => {
    const playerVarsCommon = {
        autoplay: 1,
        controls: 0,
        fs: 1,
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
                width: '100%',
                height: '100%',
                videoId: result.id,
                playerVars: playerVarsCommon,
                events: {
                    onReady: (event) => {
                        applyIframeFullscreenAttrs()
                        applyMuteStateToActivePlayer()
                        const duration = event.target.getDuration()
                        if (duration > 900 && result.format === 'GAMEPLAY') {
                            const randomStart = Math.floor(duration * 0.05 + Math.random() * (duration * 0.75))
                            try {
                                event.target.seekTo(randomStart, true)
                            } catch {
                                // Ignora erro de seek inicial
                            }
                        }

                        registerTimeout(
                            () => {
                                if (tvState.tvBox && !tvState.isTVPaused) onEnded()
                            },
                            300000,
                            'autoZapTimeout',
                        )
                    },
                    onStateChange: (event) => {
                        if (event.data === window.YT.PlayerState.ENDED) {
                            if (tvState.tvBox) onEnded()
                        } else if (event.data === window.YT.PlayerState.PAUSED) {
                            tvState.isTVPaused = true
                            syncPlayPauseIcons()
                        } else if (event.data === window.YT.PlayerState.PLAYING) {
                            tvState.isTVPaused = false
                            syncPlayPauseIcons()
                        }
                    },
                    onError: (event) => {
                        if (
                            Array.isArray(result.candidateIds) &&
                            typeof result.currentCandidateIdx === 'number' &&
                            result.currentCandidateIdx + 1 < result.candidateIds.length
                        ) {
                            result.currentCandidateIdx += 1
                            result.id = result.candidateIds[result.currentCandidateIdx]
                            try {
                                event.target.loadVideoById(result.id)
                                return
                            } catch {
                                // Se falhar ao trocar ID, avança para o próximo jogo
                            }
                        }
                        if (tvState.tvBox) onEnded()
                    },
                },
            })
        } else {
            registerTimeout(initYT, 500, 'ytInitTimeoutNormal')
        }
    }
    registerTimeout(initYT, 100, 'ytInitTimeoutNormal')
}
