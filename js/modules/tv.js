/**
 * Game TV — Facade Público (`window.gameTV`)
 * Orquestra `js/modules/tv/{state,audio,playerEngine,discovery,uiShell}.js`
 * Streaming Hub 2026: Desktop Theater, Mini-Player PiP e Mobile App-Like unificados.
 */

import { TV_CHANNELS, ALL_TV_CHANNELS, normalizeGameTitleKey } from '../utils/tvHelpers.js'
import { sanitizeUrl } from '../utils/sanitize.js'
import { appStore } from './store.js'
import { openGameDetails, showToast } from './ui.js'
import {
    tvState,
    clearAllTimers,
    hasNamedTimer,
    recordHistoryEntry,
    goHistoryBack,
    goHistoryForward,
    jumpToHistoryIndex,
    resetSessionOnClose,
    clearVideoPlaylist,
    isVideoPlaylistActive,
    setDiscoveryFormat as persistDiscoveryFormat,
} from './tv/state.js'
import { suspendAudio } from './tv/audio.js'
import { initTVMediaSession, clearTVMediaSession } from './tv/mediaSession.js'
import {
    openDocumentPiP,
    closeDocumentPiP,
    isDocumentPiPActive,
    isDocumentPiPSupported,
    normalizePipCorner,
    savePipCorner,
} from './pipManager.js'
import {
    ensureYouTubeAPI,
    destroyYouTubePlayer,
    refreshEPGSchedule,
    applyMuteStateToActivePlayer,
    setPausedState,
    seekActivePlayer,
    seekActivePlayerByDelta,
    readIsCurrentlyPaused,
    promoteGameToPlaying,
    removeGameFromDiscoveryPools,
    isDiscoveryChannel,
    stepGallerySlide,
    jumpGallerySlide,
    activatePlaylistFromResult,
    playPlaylistStep,
    renderTVResult,
    playNext,
} from './tv/playerEngine.js'
import {
    fetchDiscoveryPool,
    addDiscoveryGameToWishlist,
    dismissDiscoveryGame,
    clearTVDiscoveryCache,
} from './tv/discovery.js'
import {
    mountTVShell,
    exitNativeFullscreenSafe,
    requestNativeFullscreenSafe,
    handleNativeFullscreenChange,
} from './tv/uiShell.js'

export { fetchDiscoveryPool, addDiscoveryGameToWishlist, dismissDiscoveryGame, clearTVDiscoveryCache }

const CHANNEL_KEYS = Object.keys(ALL_TV_CHANNELS)
let globalListenersAttached = false

const cycleChannel = (delta) => {
    const idx = CHANNEL_KEYS.indexOf(tvState.currentTVChannel)
    window.gameTV.setChannel(CHANNEL_KEYS[(idx + delta + CHANNEL_KEYS.length) % CHANNEL_KEYS.length])
}

const handleTVKeydown = (e) => {
    if (!tvState.tvBox || e.ctrlKey || e.metaKey || e.altKey) return
    const activeTag = document.activeElement ? document.activeElement.tagName.toLowerCase() : ''
    if (['input', 'textarea', 'select'].includes(activeTag) || document.activeElement?.isContentEditable) return
    if (document.querySelectorAll('.modal-overlay:not(.hidden)').length > 0) return

    const keyMap = {
        Space: () => window.gameTV.togglePlayPause(),
        MediaPlayPause: () => window.gameTV.togglePlayPause(),
        k: () => window.gameTV.togglePlayPause(),
        ArrowRight: () => window.gameTV.next(),
        MediaTrackNext: () => window.gameTV.next(),
        ArrowLeft: () => window.gameTV.prev(),
        MediaTrackPrevious: () => window.gameTV.prev(),
        ArrowUp: () => cycleChannel(-1),
        ArrowDown: () => cycleChannel(1),
        m: () => window.gameTV.toggleMute(),
        f: () => window.gameTV.togglePlayerFullscreen(),
        g: () => window.gameTV.toggleGuide(),
        v: () => window.gameTV.toggleGameVideosModal(),
        h: () => window.gameTV.showHistory(),
        w: () => tvState.currentActiveResult?.isDiscovery && window.gameTV.addCurrentToWishlist(),
    }
    const handler = keyMap[e.code === 'Space' ? 'Space' : e.key.length === 1 ? e.key.toLowerCase() : e.key]
    if (handler) {
        e.preventDefault()
        handler()
    } else if (e.key === 'p' || e.key === 'P') {
        e.preventDefault()
        window.gameTV.togglePiP()
    }
}

const setGlobalListeners = (attach) => {
    if (attach === globalListenersAttached) return
    const method = attach ? 'addEventListener' : 'removeEventListener'
    document[method]('fullscreenchange', handleNativeFullscreenChange)
    document[method]('webkitfullscreenchange', handleNativeFullscreenChange)
    document[method]('keydown', handleTVKeydown)
    globalListenersAttached = attach
}

const teardownSession = () => {
    setGlobalListeners(false)
    clearTVMediaSession()
    closeDocumentPiP()
    exitNativeFullscreenSafe()
    destroyYouTubePlayer()
    clearAllTimers()
    suspendAudio()
    tvState.tvBox?.unmount()
    resetSessionOnClose()
}

const mountTVSession = () => {
    ensureYouTubeAPI()
    refreshEPGSchedule()
    setGlobalListeners(true)
    const api = window.gameTV
    initTVMediaSession({
        onPlay: () => setPausedState(false),
        onPause: () => setPausedState(true),
        onNext: () => api.next(),
        onPrev: () => api.prev(),
        onSeekBy: (deltaSec) => seekActivePlayerByDelta(deltaSec),
    })
    tvState.tvBox = mountTVShell({
        onClose: () => api.close(),
        onTogglePiP: (force, opts) => api.togglePiP(force, opts),
        onOpenDocPiP: () => api.openFloatingPiPWindow(),
        onToggleRail: () => api.toggleRail(),
        onToggleFullscreen: (force) => api.togglePlayerFullscreen(force),
        onPrev: () => api.prev(),
        onNext: () => api.next(),
        onTogglePlayPause: () => api.togglePlayPause(),
        onToggleMute: () => api.toggleMute(),
        onOpenDetail: () => {
            const game = tvState.currentActiveResult?.game
            if (!game) return
            if (window.innerWidth > 767 && !tvState.isPiPMode) api.togglePiP(true)
            openGameDetails(game, Boolean(appStore.get().isSharedMode))
        },
        onQuickPlay: async () => {
            const game = tvState.currentActiveResult?.game
            if (!game) return
            try {
                if (await promoteGameToPlaying(game)) {
                    showToast(`${game.title} movido para Jogando!`, 'success')
                    tvState.tvBox?.renderMediaAndContext(tvState.currentActiveResult)
                }
            } catch (err) {
                console.error('Erro ao atualizar status na Game TV:', err)
                showToast('Erro ao atualizar status do jogo.', 'error')
            }
        },
        onToggleTicker: () => api.toggleTicker(),
        onSwitchTab: (tab) => api.switchRailTab(tab),
        onSetChannel: (ch) => api.setChannel(ch),
        onSetScope: (scope) => api.setScope(scope),
        onPlayUpNext: (idx) => api.playUpNextGame(idx),
        onPlayFormat: (fmt) => api.playGameInFormat(fmt),
        onPlayCandidate: (vid) => api.playSpecificCandidate(vid),
        onPlayHistory: (idx) => api.playHistory(idx),
        onFocusChannels: () => {
            api.switchRailTab('channels')
            tvState.tvBox?.scrollToRail()
        },
        onAddWishlist: () => api.addCurrentToWishlist(),
        onDismissDiscovery: () => api.dismissCurrentDiscovery(),
        onRetryChannel: () => {
            clearTVDiscoveryCache(tvState.currentTVChannel)
            tvState.discoveryPools[tvState.currentTVChannel] = null
            tvState.epgSchedule[tvState.currentTVChannel] = null
            playNext()
        },
        onGalleryPrev: () => stepGallerySlide(-1),
        onGalleryNext: () => stepGallerySlide(1),
        onGalleryJump: (idx) => jumpGallerySlide(idx),
        onExitPlaylist: () => api.exitPlaylist(),
        onSetDiscoveryFormat: (fmtKey) => api.setDiscoveryFormat(fmtKey),
        onSeekProgress: (e) => api.seekProgress(e),
    })
}

window.gameTV = {
    toggle: () => {
        if (tvState.tvBox) return teardownSession()
        mountTVSession()
        playNext()
    },
    playDiscoveryGame: (candidate) => {
        if (!candidate) return
        const title = String(candidate.name || candidate.title || '').trim()
        if (!title) return
        const rawId = candidate.rawgId ?? candidate.id ?? Date.now()
        const platforms = Array.isArray(candidate.platforms) ? candidate.platforms : []
        const genres = Array.isArray(candidate.genres) ? candidate.genres : []
        const tags = Array.isArray(candidate.tags) ? candidate.tags : []
        const discoveryGame = {
            id: `disc_${rawId}`,
            rawgId: rawId,
            title,
            name: title,
            platform: candidate.targetPlatform || platforms[0] || 'PC',
            targetPlatform: candidate.targetPlatform || platforms[0] || 'PC',
            platforms,
            status: 'Descoberta',
            metacritic: candidate.metacritic || null,
            rating: candidate.rating || 0,
            released: candidate.released || '',
            image_url: sanitizeUrl(candidate.image || candidate.image_url || ''),
            genres,
            rawTags: tags,
            tags: genres.map((g) => `Genre:${g}`),
            isDiscovery: true,
            discoveryChannel: 'DISCOVER_DNA',
        }

        clearVideoPlaylist()
        tvState.currentTVChannel = 'DISCOVER_DNA'
        tvState.lastDiscoveryChannel = 'DISCOVER_DNA'
        tvState.prefetchedItem = null

        if (!tvState.tvBox) {
            mountTVSession()
        } else if (tvState.isPiPMode) {
            tvState.isPiPMode = false
            tvState.tvBox.syncPiP()
        }

        playNext(discoveryGame, false)
    },
    playCollectionGame: (game) => {
        if (!game) return
        const title = String(game.title || game.name || '').trim()
        if (!title) return

        clearVideoPlaylist()
        tvState.currentTVChannel = 'MIX'
        tvState.prefetchedItem = null

        if (!tvState.tvBox) {
            mountTVSession()
        } else if (tvState.isPiPMode) {
            tvState.isPiPMode = false
            tvState.tvBox.syncPiP()
        }

        playNext(game, false)
    },
    close: () => tvState.tvBox && teardownSession(),
    handleEscape: () => {
        if (!tvState.tvBox) return false
        if (tvState.isPlayerMaximized) {
            window.gameTV.togglePlayerFullscreen(false)
            return true
        }
        if (!tvState.isPiPMode) {
            teardownSession()
            return true
        }
        return false
    },
    next: () => {
        if (!tvState.tvBox) return
        if (isVideoPlaylistActive()) return playPlaylistStep(1)
        const forward = goHistoryForward()
        if (forward) {
            tvState.currentZapSessionId += 1
            renderTVResult(forward)
            return
        }
        const sched = tvState.epgSchedule[tvState.currentTVChannel]
        let nextGame = sched?.nextGame || null
        if (nextGame && nextGame.title === tvState.currentActiveResult?.game?.title) nextGame = null
        tvState.epgSchedule[tvState.currentTVChannel] = null
        playNext(nextGame)
    },
    prev: () => {
        if (!tvState.tvBox) return
        if (isVideoPlaylistActive()) return playPlaylistStep(-1)
        const previous = goHistoryBack()
        if (!previous) return
        tvState.currentZapSessionId += 1
        renderTVResult(previous)
    },
    togglePlayPause: () => {
        if (!tvState.tvBox) return
        const nextPaused = !readIsCurrentlyPaused()
        setPausedState(nextPaused)
        tvState.tvBox.flashFeedback(nextPaused ? 'fa-solid fa-pause' : 'fa-solid fa-play')
    },
    toggleMute: () => {
        if (!tvState.tvBox) return
        tvState.isTVMuted = !tvState.isTVMuted
        applyMuteStateToActivePlayer()
        tvState.tvBox.flashFeedback(tvState.isTVMuted ? 'fa-solid fa-volume-xmark' : 'fa-solid fa-volume-high')
    },
    openFloatingPiPWindow: async () => {
        if (!tvState.tvBox || window.innerWidth <= 767 || !isDocumentPiPSupported()) {
            return { ok: false, reason: 'unsupported' }
        }
        const mediaMount = tvState.tvBox.body?.querySelector('#tvMediaMount')
        if (!mediaMount) return { ok: false, reason: 'missing-mount' }

        const active = tvState.currentActiveResult
        const channelMeta = ALL_TV_CHANNELS[tvState.currentTVChannel] || TV_CHANNELS.MIX
        const pipTitle = active?.game?.title
            ? `${channelMeta.num} • ${active.game.title}`
            : 'GameVault TV'

        const res = await openDocumentPiP({
            contentEl: mediaMount,
            title: pipTitle,
            isPaused: readIsCurrentlyPaused(),
            onPrev: () => window.gameTV.prev(),
            onPlayPause: () => window.gameTV.togglePlayPause(),
            onNext: () => window.gameTV.next(),
            onReturn: () => {
                tvState.isDocPiPActive = false
                tvState.isPiPMode = false
                tvState.tvBox?.syncPiP()
            },
            onClose: () => {
                tvState.isDocPiPActive = false
                tvState.tvBox?.syncPiP()
            },
        })

        if (res.ok) {
            tvState.isDocPiPActive = true
            tvState.isPiPMode = true
            tvState.tvBox?.syncPiP()
        }
        return res
    },
    togglePiP: (forceState, options = {}) => {
        if (!tvState.tvBox) return
        if (tvState.isPlayerMaximized) window.gameTV.togglePlayerFullscreen(false)
        const nextPiP = typeof forceState === 'boolean' ? forceState : !tvState.isPiPMode

        if (!nextPiP) {
            if (isDocumentPiPActive()) closeDocumentPiP()
            tvState.isDocPiPActive = false
            tvState.isPiPMode = false
            tvState.tvBox.syncPiP()
            return
        }

        // Camada 2 imediata (Desktop + Mobile arrastável) com opção de promoção para Camada 1 (Document PiP)
        tvState.isPiPMode = true
        tvState.tvBox.syncPiP()
        if (options.preferDocumentPiP && window.innerWidth > 767 && isDocumentPiPSupported()) {
            window.gameTV.openFloatingPiPWindow().catch(() => {})
        }
    },
    setPipCorner: (corner) => {
        const normalized = savePipCorner(normalizePipCorner(corner))
        tvState.pipCorner = normalized
        tvState.tvBox?.syncPiP()
        return normalized
    },
    openVideoInPiP: async ({ game, format = 'GAMEPLAY', videoId = null, trailerUrl = null, preferDocumentPiP = false } = {}) => {
        if (!game) return { ok: false, reason: 'missing-game' }
        clearVideoPlaylist()
        tvState.currentTVChannel = ALL_TV_CHANNELS[format] ? format : 'MIX'
        tvState.prefetchedItem = null

        if (!tvState.tvBox) {
            mountTVSession()
        }

        if (trailerUrl) {
            const directResult = {
                game,
                format: 'TRAILER',
                type: 'rawg',
                url: trailerUrl,
                isSameGameZap: true,
            }
            tvState.currentZapSessionId += 1
            recordHistoryEntry(directResult)
            renderTVResult(directResult)
        } else if (videoId) {
            const cleanId = String(videoId).replace(/[^a-zA-Z0-9_-]/g, '')
            const directResult = {
                game,
                format,
                type: 'youtube',
                id: cleanId,
                url: `https://www.youtube.com/embed/${cleanId}?autoplay=1&controls=0&fs=1&modestbranding=1&enablejsapi=1&disablekb=1&rel=0&iv_load_policy=3`,
                candidateIds: [cleanId],
                currentCandidateIdx: 0,
                isSameGameZap: true,
            }
            tvState.currentZapSessionId += 1
            recordHistoryEntry(directResult)
            renderTVResult(directResult)
        } else {
            await playNext(game, false, { sameGameMode: true, forcedFormat: format })
        }

        window.gameTV.togglePiP(true, { preferDocumentPiP })
        return { ok: true, mode: tvState.isDocPiPActive ? 'document-pip' : 'mini-player' }
    },
    hasActiveTimer: (key) => hasNamedTimer(key),
    toggleRail: (forceCollapsed) => {
        if (!tvState.tvBox) return
        tvState.isRailCollapsed = typeof forceCollapsed === 'boolean' ? forceCollapsed : !tvState.isRailCollapsed
        tvState.tvBox.syncRailCollapsed()
    },
    switchRailTab: (tabKey) => {
        if (!tvState.tvBox || !tabKey) return
        tvState.activeRailTab = tabKey
        if (tvState.isRailCollapsed && window.innerWidth > 767) {
            tvState.isRailCollapsed = false
            tvState.tvBox.syncRailCollapsed()
        }
        tvState.tvBox.renderRail()
    },
    toggleGuide: () => {
        if (!tvState.tvBox) return
        if (window.innerWidth > 767 && !tvState.isRailCollapsed && tvState.activeRailTab === 'channels') {
            return window.gameTV.toggleRail(true)
        }
        window.gameTV.switchRailTab('channels')
    },
    toggleGameVideosModal: () => window.gameTV.switchRailTab('videos'),
    showHistory: () => window.gameTV.switchRailTab('history'),
    toggleTicker: () => {
        if (!tvState.tvBox) return
        tvState.isTickerVisible = !tvState.isTickerVisible
        tvState.tvBox.renderTicker()
    },
    togglePlayerFullscreen: (forceState) => {
        const shell = tvState.tvBox
        if (!shell) return
        const nextState = typeof forceState === 'boolean' ? forceState : !tvState.isPlayerMaximized
        if (nextState && tvState.isPiPMode) {
            tvState.isPiPMode = false
            shell.syncPiP()
        }
        tvState.isPlayerMaximized = nextState
        shell.syncFullscreen()
        if (nextState) requestNativeFullscreenSafe(shell.overlay)
        else exitNativeFullscreenSafe()
    },
    setChannel: (channelName) => {
        if (!tvState.tvBox || !ALL_TV_CHANNELS[channelName]) return
        clearVideoPlaylist()
        const sched = tvState.epgSchedule[channelName]
        let scheduledGame = sched?.nowGame || null
        if (scheduledGame && scheduledGame.title === tvState.currentActiveResult?.game?.title) {
            scheduledGame = sched?.nextGame || null
        }
        tvState.epgSchedule[channelName] = null
        tvState.currentTVChannel = channelName
        if (isDiscoveryChannel(channelName)) {
            tvState.lastDiscoveryChannel = channelName
        }
        tvState.prefetchedItem = null
        if (window.innerWidth <= 767) tvState.tvBox.scrollToStage?.()
        playNext(scheduledGame, true)
    },
    setDiscoveryFormat: (filterKey) => {
        if (!tvState.tvBox) return
        persistDiscoveryFormat(filterKey)
        clearVideoPlaylist()
        tvState.tvBox.syncPlaylistUI?.()
        tvState.tvBox.renderRail()
        if (isDiscoveryChannel(tvState.currentTVChannel)) {
            playNext(null, false)
        } else {
            const targetChannel = tvState.lastDiscoveryChannel || 'DISCOVER_DNA'
            window.gameTV.setChannel(targetChannel)
        }
    },
    exitPlaylist: () => {
        if (!tvState.tvBox) return
        clearVideoPlaylist()
        tvState.tvBox.syncPlaylistUI?.()
        tvState.tvBox.renderRail()
        showToast('Modo playlist encerrado — voltando ao canal.', 'info')
    },
    addCurrentToWishlist: async () => {
        const active = tvState.currentActiveResult
        if (!tvState.tvBox || !active?.isDiscovery || !active?.game) return
        const platform = tvState.tvBox.getSelectedDiscoveryPlatform?.() || active.game.targetPlatform
        tvState.tvBox.setDiscoveryWishlistState({ loading: true })
        const res = await addDiscoveryGameToWishlist(active.game, platform)
        if (res?.ok || res?.reason === 'duplicate') {
            tvState.addedDiscoveryKeys.add(normalizeGameTitleKey(active.game.title))
            removeGameFromDiscoveryPools(active.game)
            tvState.tvBox?.setDiscoveryWishlistState({ added: true })
            tvState.tvBox?.renderRail()
            return res
        }
        tvState.tvBox?.setDiscoveryWishlistState({ loading: false, added: false })
        return res
    },
    dismissCurrentDiscovery: () => {
        const active = tvState.currentActiveResult
        if (!tvState.tvBox || !active?.isDiscovery || !active?.game) return
        dismissDiscoveryGame(active.game)
        removeGameFromDiscoveryPools(active.game)
        showToast(`${active.game.title} ocultado das descobertas.`, 'info')
        tvState.tvBox.renderRail()
        playNext()
    },
    setScope: (scopeName) => {
        if (!tvState.tvBox) return
        clearVideoPlaylist()
        tvState.currentTVScope = scopeName
        tvState.prefetchedItem = null
        tvState.epgSchedule = {}
        refreshEPGSchedule()
        tvState.tvBox.renderRail()
        playNext(null, true)
    },
    playUpNextGame: (index) => {
        if (!tvState.tvBox || !tvState.upNextGames?.[index]) return
        clearVideoPlaylist()
        playNext(tvState.upNextGames[index], false)
    },
    playGameInFormat: (formatName) =>
        tvState.tvBox &&
        tvState.currentActiveResult?.game &&
        playNext(tvState.currentActiveResult.game, false, {
            sameGameMode: true,
            forcedFormat: formatName,
            activatePlaylist: formatName !== 'ARTWORK',
            lockedInMoreVideos: formatName === 'ARTWORK',
        }),
    playSpecificCandidate: (videoId) => {
        if (!tvState.tvBox || !tvState.currentActiveResult?.game || !videoId) return
        tvState.currentZapSessionId += 1
        const candidates = Array.isArray(tvState.currentActiveResult.candidateIds)
            ? tvState.currentActiveResult.candidateIds
            : [videoId]
        const idx = Math.max(0, candidates.indexOf(videoId))
        const updated = {
            ...tvState.currentActiveResult,
            type: 'youtube',
            id: videoId,
            url: `https://www.youtube.com/embed/${videoId}?autoplay=1&controls=0&fs=1&modestbranding=1&enablejsapi=1&disablekb=1&rel=0&iv_load_policy=3`,
            candidateIds: candidates,
            currentCandidateIdx: idx,
            isSameGameZap: true,
        }
        activatePlaylistFromResult(updated, idx)
        recordHistoryEntry(updated)
        renderTVResult(updated)
    },
    moreOfCurrentGame: () =>
        tvState.tvBox &&
        (tvState.currentActiveResult?.game
            ? playNext(tvState.currentActiveResult.game, false, { sameGameMode: true })
            : playNext()),
    playHistory: (index) => {
        const chosen = jumpToHistoryIndex(index)
        if (!chosen) return
        tvState.currentZapSessionId += 1
        renderTVResult(chosen)
    },
    stepGallerySlide: (delta) => stepGallerySlide(delta),
    jumpGallerySlide: (index) => jumpGallerySlide(index),
    seekProgress: (event) => {
        const container = tvState.tvBox?.body?.querySelector('#tvProgressBarContainer')
        if (!container) return
        const rect = container.getBoundingClientRect()
        seekActivePlayer((event.clientX - rect.left) / rect.width)
    },
}
