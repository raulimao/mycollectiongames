/**
 * Game TV 2.0 — Facade Público (`window.gameTV`)
 * Orquestra `js/modules/tv/{state,audio,playerEngine,discovery,uiShell,mediaSession}.js`
 * + `js/modules/pipManager.js` (Cinema Imersivo Full-Bleed, Drawer + Busca Rápida, Modo Rádio e PiP Global 2 Camadas).
 */

import {
    TV_CHANNELS,
    DISCOVERY_CHANNELS,
    ALL_TV_CHANNELS,
    normalizeGameTitleKey,
    shuffleQueuePreservingCurrent,
    resolveVideoMetadataById,
    resolveTVChannelsMode,
} from '../utils/tvHelpers.js'
import { sanitizeUrl } from '../utils/sanitize.js'
import { appStore } from './store.js'
import { openGameDetails, showToast } from './ui.js'
import {
    tvState,
    hydrateTVSessionStorage,
    clearAllTimers,
    hasNamedTimer,
    recordHistoryEntry,
    clearHistoryEntries,
    goHistoryBack,
    goHistoryForward,
    jumpToHistoryIndex,
    resetSessionOnClose,
    clearVideoPlaylist,
    isVideoPlaylistActive,
    setDiscoveryFormat as persistDiscoveryFormat,
    setTickerVisiblePref,
    setCaptionsEnabledPref,
    getFavorites,
    toggleFavorite,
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
    applyCaptionsPreferenceToPlayer,
    buildYouTubeEmbedUrlWithPrefs,
    setPausedState,
    seekActivePlayer,
    seekActivePlayerByDelta,
    readIsCurrentlyPaused,
    getMainPlayerCurrentTime,
    pauseMainPlayerSilently,
    resumeMainPlayerAfterDocPiP,
    handleDocPiPHostStateChange,
    handleDocPiPHostTimeUpdate,
    handleDocPiPHostError,
    promoteGameToPlaying,
    removeGameFromDiscoveryPools,
    hydrateDiscoveryChannelPreviews,
    abortDiscoveryPreviewHydration,
    isDiscoveryChannel,
    stepGallerySlide,
    jumpGallerySlide,
    activatePlaylistFromResult,
    playPlaylistStep,
    finalizeActiveWatch,
    renderTVResult,
    playNext,
} from './tv/playerEngine.js'
import {
    fetchDiscoveryPool,
    addDiscoveryGameToWishlist,
    dismissDiscoveryGame,
    clearTVDiscoveryCache,
    invalidateDiscoveryCaches,
} from './tv/discovery.js'
import {
    mountTVShell,
    exitNativeFullscreenSafe,
    requestNativeFullscreenSafe,
    handleNativeFullscreenChange,
} from './tv/uiShell.js'

export {
    fetchDiscoveryPool,
    addDiscoveryGameToWishlist,
    dismissDiscoveryGame,
    clearTVDiscoveryCache,
    invalidateDiscoveryCaches,
}

const CHANNEL_KEYS = Object.keys(ALL_TV_CHANNELS)
let globalListenersAttached = false

const cycleChannel = (delta) => {
    const idx = CHANNEL_KEYS.indexOf(tvState.currentTVChannel)
    window.gameTV.setChannel(CHANNEL_KEYS[(idx + delta + CHANNEL_KEYS.length) % CHANNEL_KEYS.length])
}

const BLOCKING_MODAL_SELECTOR =
    '.modal-overlay:not(.hidden), #gameDetailModal:not(.hidden), #gameModal:not(.hidden), #targetPricePromptModal:not(.hidden), #commandPaletteModal:not(.hidden), .dm-lightbox:not(.hidden)'

const hasBlockingOverlayModalOpen = () => Boolean(document.querySelector(BLOCKING_MODAL_SELECTOR))

const handleTVKeydown = (e) => {
    if (!tvState.tvBox || e.ctrlKey || e.metaKey || e.altKey) return
    if (hasBlockingOverlayModalOpen()) return
    const activeTag = document.activeElement ? document.activeElement.tagName.toLowerCase() : ''
    if (['input', 'textarea', 'select'].includes(activeTag) || document.activeElement?.isContentEditable) return

    tvState.tvBox.wakeHud?.()

    if (e.key === '/') {
        e.preventDefault()
        window.gameTV.focusSearch()
        return
    }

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
        c: () => window.gameTV.toggleCaptions(),
        f: () => window.gameTV.togglePlayerFullscreen(),
        g: () => window.gameTV.toggleGuide(),
        a: () => window.gameTV.toggleRadioMode(),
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
    finalizeActiveWatch({ reason: 'close' })
    setGlobalListeners(false)
    abortDiscoveryPreviewHydration()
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
    hydrateTVSessionStorage({ isSharedMode: Boolean(appStore.get().isSharedMode) })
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
        onToggleDrawer: (force) => api.toggleDrawer(force),
        onToggleRadioMode: (force) => api.toggleRadioMode(force),
        onToggleFullscreen: (force) => api.togglePlayerFullscreen(force),
        onPrev: () => api.prev(),
        onNext: () => api.next(),
        onTogglePlayPause: () => api.togglePlayPause(),
        onToggleMute: () => api.toggleMute(),
        onToggleCaptions: () => api.toggleCaptions(),
        onOpenDetail: () => {
            const game = tvState.currentActiveResult?.game
            if (!game) return
            if (tvState.isDrawerOpen) api.toggleDrawer(false)
            // Sai apenas do top-layer de Fullscreen nativo ou modo maximizado para que #gameDetailModal apareça por cima
            // sem colocar a Game TV em PiP e sem pausar/recarregar o player.
            const nativeFsEl = document.fullscreenElement || document.webkitFullscreenElement
            if (nativeFsEl && tvState.tvBox?.overlay?.contains(nativeFsEl)) {
                exitNativeFullscreenSafe()
            }
            if (tvState.isPlayerMaximized) {
                tvState.isPlayerMaximized = false
                tvState.tvBox?.syncFullscreen()
            }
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
            api.toggleDrawer(true)
        },
        onQuickSearchPlay: (game, fmt) => api.playCollectionGameInFormat(game, fmt),
        onAddWishlist: () => api.addCurrentToWishlist(),
        onDismissDiscovery: (opts) => api.dismissCurrentDiscovery(opts),
        onRetryChannel: () => {
            tvState.consecutiveFailures = 0
            clearTVDiscoveryCache(tvState.currentTVChannel)
            tvState.discoveryPools[tvState.currentTVChannel] = null
            tvState.epgSchedule[tvState.currentTVChannel] = null
            tvState.shuffleBags = {}
            playNext()
        },
        onGalleryPrev: () => stepGallerySlide(-1),
        onGalleryNext: () => stepGallerySlide(1),
        onGalleryJump: (idx) => jumpGallerySlide(idx),
        onExitPlaylist: () => api.exitPlaylist(),
        onSetDiscoveryFormat: (fmtKey) => api.setDiscoveryFormat(fmtKey),
        onSetChannelsMode: (mode) => api.setChannelsMode(mode),
        onPlayFavoritesMarathon: () => api.playFavoritesMarathon(),
        onSetPlatformFilter: (plat) => api.setPlatformFilter(plat),
        onSetGenreFilter: (genre) => api.setGenreFilter(genre),
        onClearDimensionFilters: () => api.clearDimensionFilters(),
        onShuffleQueue: () => api.shuffleUpNext(),
        onSkipUpNext: (idx) => api.skipUpNextGame(idx),
        onPlayUpNextFormat: (idx, fmt) => api.playUpNextInFormat(idx, fmt),
        onToggleFavoriteCurrent: () => api.toggleFavoriteCurrent(),
        onToggleFavoriteItem: (item) => api.toggleFavoriteItem(item),
        onPlayFavorite: (idx) => api.playFavoriteAt(idx),
        onClearHistory: () => api.clearHistory(),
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

        finalizeActiveWatch({ reason: 'switch' })
        clearVideoPlaylist()
        tvState.customQueueOrder = null
        tvState.skippedQueueKeys.clear()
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

        finalizeActiveWatch({ reason: 'switch' })
        clearVideoPlaylist()
        tvState.customQueueOrder = null
        tvState.skippedQueueKeys.clear()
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
    playCollectionGameInFormat: (game, format = null) => {
        if (!game) return
        finalizeActiveWatch({ reason: 'switch' })
        clearVideoPlaylist()
        tvState.prefetchedItem = null
        if (!tvState.tvBox) mountTVSession()
        tvState.isDrawerOpen = false
        tvState.isRailCollapsed = true
        tvState.tvBox?.syncDrawer()
        if (format) {
            playNext(game, false, { sameGameMode: true, forcedFormat: format, activatePlaylist: true })
        } else {
            playNext(game, false)
        }
    },
    close: () => tvState.tvBox && teardownSession(),
    handleEscape: () => {
        if (!tvState.tvBox || hasBlockingOverlayModalOpen()) return false
        if (tvState.tvBox.closeDismissPopover?.()) return true
        if (tvState.isPlayerMaximized) {
            window.gameTV.togglePlayerFullscreen(false)
            return true
        }
        if (tvState.isDrawerOpen) {
            window.gameTV.toggleDrawer(false)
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
            finalizeActiveWatch({ reason: 'switch' })
            tvState.currentZapSessionId += 1
            renderTVResult(forward)
            return
        }
        finalizeActiveWatch({ reason: 'next' })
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
        finalizeActiveWatch({ reason: 'switch' })
        tvState.currentZapSessionId += 1
        renderTVResult(previous)
    },
    isPaused: () => readIsCurrentlyPaused(),
    togglePlayPause: () => {
        if (!tvState.tvBox) return
        const nextPaused = !readIsCurrentlyPaused()
        setPausedState(nextPaused)
        tvState.tvBox.flashFeedback(nextPaused ? 'pause' : 'play')
    },
    toggleMute: () => {
        if (!tvState.tvBox) return
        tvState.isTVMuted = !tvState.isTVMuted
        applyMuteStateToActivePlayer()
        tvState.tvBox.flashFeedback(tvState.isTVMuted ? 'mute' : 'unmute')
    },
    toggleCaptions: (forceState) => {
        if (!tvState.tvBox) return
        const next = typeof forceState === 'boolean' ? forceState : !tvState.captionsEnabled
        setCaptionsEnabledPref(next)
        applyCaptionsPreferenceToPlayer(window.tvPlayer, next, { allowSoftReload: true })
        tvState.tvBox.syncCaptionsUI?.()
        showToast(next ? 'Legendas PT-BR ativadas' : 'Legendas desativadas', 'info')
    },
    toggleRadioMode: (forceState) => {
        if (!tvState.tvBox) return
        tvState.isRadioMode = typeof forceState === 'boolean' ? forceState : !tvState.isRadioMode
        tvState.tvBox.syncRadioMode()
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
        const isYouTubeActive = Boolean(active?.type === 'youtube' && active?.id)
        const wasPaused = readIsCurrentlyPaused()
        const startSeconds = isYouTubeActive ? getMainPlayerCurrentTime() : 0

        if (isYouTubeActive) {
            pauseMainPlayerSilently()
        }

        let returnedToCinema = false
        const res = await openDocumentPiP({
            contentEl: mediaMount,
            youtube: isYouTubeActive
                ? {
                      videoId: active.id,
                      startSeconds,
                      muted: Boolean(tvState.isTVMuted),
                      paused: wasPaused,
                      captions: Boolean(tvState.captionsEnabled),
                  }
                : null,
            title: pipTitle,
            isPaused: wasPaused,
            onPrev: () => window.gameTV.prev(),
            onPlayPause: () => window.gameTV.togglePlayPause(),
            onNext: () => window.gameTV.next(),
            onHostStateChange: (stateCode) => handleDocPiPHostStateChange(stateCode),
            onHostTimeUpdate: (curr, dur) => handleDocPiPHostTimeUpdate(curr, dur),
            onHostError: () => handleDocPiPHostError(),
            onReturn: () => {
                returnedToCinema = true
                tvState.isDocPiPActive = false
                tvState.isPiPMode = false
                tvState.tvBox?.syncPiP()
            },
            onClose: (closeInfo = {}) => {
                tvState.isDocPiPActive = false
                if (returnedToCinema) tvState.isPiPMode = false
                tvState.tvBox?.syncPiP()
                if (closeInfo?.mode === 'youtube-host') {
                    resumeMainPlayerAfterDocPiP(closeInfo.resumeTime, closeInfo.wasPaused)
                }
            },
        })

        if (res.ok) {
            tvState.isDocPiPActive = true
            tvState.isPiPMode = true
            tvState.isDrawerOpen = false
            tvState.isRailCollapsed = true
            tvState.tvBox?.syncDrawer()
            tvState.tvBox?.syncPiP()
        } else if (isYouTubeActive && !wasPaused) {
            resumeMainPlayerAfterDocPiP(startSeconds, false)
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

        tvState.isDrawerOpen = false
        tvState.isRailCollapsed = true
        tvState.tvBox.syncDrawer()
        tvState.isPiPMode = true
        tvState.tvBox.syncPiP()
        if (options.preferDocumentPiP && window.innerWidth > 767 && isDocumentPiPSupported()) {
            window.gameTV.openFloatingPiPWindow().catch(() => {})
        }
    },
    setPipCorner: (corner) => {
        const normalized = savePipCorner(normalizePipCorner(corner), {
            skipPersist: Boolean(appStore.get().isSharedMode),
        })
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
            recordHistoryEntry(directResult, { skipPersist: Boolean(appStore.get().isSharedMode) })
            renderTVResult(directResult)
        } else if (videoId) {
            const cleanId = String(videoId).replace(/[^a-zA-Z0-9_-]/g, '')
            const directResult = {
                game,
                format,
                type: 'youtube',
                id: cleanId,
                url: buildYouTubeEmbedUrlWithPrefs(cleanId, tvState.captionsEnabled),
                candidateIds: [cleanId],
                currentCandidateIdx: 0,
                isSameGameZap: true,
            }
            tvState.currentZapSessionId += 1
            recordHistoryEntry(directResult, { skipPersist: Boolean(appStore.get().isSharedMode) })
            renderTVResult(directResult)
        } else {
            await playNext(game, false, { sameGameMode: true, forcedFormat: format })
        }

        window.gameTV.togglePiP(true, { preferDocumentPiP })
        return { ok: true, mode: tvState.isDocPiPActive ? 'document-pip' : 'mini-player' }
    },
    hasActiveTimer: (key) => hasNamedTimer(key),
    toggleDrawer: (forceOpen) => {
        if (!tvState.tvBox) return
        const nextOpen = typeof forceOpen === 'boolean' ? forceOpen : !tvState.isDrawerOpen
        tvState.isDrawerOpen = nextOpen
        tvState.isRailCollapsed = !nextOpen
        if (nextOpen) {
            if (tvState.channelsMode !== 'favorites') {
                tvState.channelsMode = resolveTVChannelsMode(tvState.currentTVChannel)
            }
            tvState.tvBox.renderRail()
            hydrateDiscoveryChannelPreviews({ onUpdate: () => tvState.tvBox?.renderRail() }).catch(() => {})
        }
        tvState.tvBox.syncDrawer()
    },
    setChannelsMode: (mode) => {
        if (!tvState.tvBox) return
        const allowed = ['vault', 'discover', 'favorites']
        const clean = allowed.includes(mode) ? mode : 'vault'
        if (clean === 'favorites' && appStore.get().isSharedMode) return
        tvState.channelsMode = clean
        tvState.activeRailTab = 'channels'
        tvState.tvBox.renderRail()
        if (clean === 'discover') {
            hydrateDiscoveryChannelPreviews({ onUpdate: () => tvState.tvBox?.renderRail() }).catch(() => {})
        }
    },
    toggleRail: (forceCollapsed) => {
        if (typeof forceCollapsed === 'boolean') {
            window.gameTV.toggleDrawer(!forceCollapsed)
        } else {
            window.gameTV.toggleDrawer()
        }
    },
    focusSearch: () => {
        if (!tvState.tvBox) return
        window.gameTV.toggleDrawer(true)
        tvState.tvBox.focusSearchInput?.()
    },
    switchRailTab: (tabKey) => {
        if (!tvState.tvBox || !tabKey) return
        tvState.activeRailTab = tabKey
        tvState.tvBox.renderRail()
        if (!tvState.isDrawerOpen) {
            window.gameTV.toggleDrawer(true)
        }
    },
    toggleGuide: () => {
        if (!tvState.tvBox) return
        if (tvState.isDrawerOpen && tvState.activeRailTab === 'channels') {
            return window.gameTV.toggleDrawer(false)
        }
        window.gameTV.switchRailTab('channels')
    },
    toggleGameVideosModal: () => window.gameTV.switchRailTab('videos'),
    showHistory: () => window.gameTV.switchRailTab('history'),
    toggleTicker: () => {
        if (!tvState.tvBox) return
        setTickerVisiblePref(!tvState.isTickerVisible)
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
        if (nextState && tvState.isDrawerOpen) {
            tvState.isDrawerOpen = false
            tvState.isRailCollapsed = true
            shell.syncDrawer()
        }
        tvState.isPlayerMaximized = nextState
        shell.syncFullscreen()
        if (nextState) requestNativeFullscreenSafe(shell.overlay)
        else exitNativeFullscreenSafe()
    },
    setChannel: (channelName) => {
        if (!tvState.tvBox || !ALL_TV_CHANNELS[channelName]) return
        finalizeActiveWatch({ reason: 'switch' })
        clearVideoPlaylist()
        tvState.customQueueOrder = null
        tvState.skippedQueueKeys.clear()
        tvState.consecutiveFailures = 0
        const sched = tvState.epgSchedule[channelName]
        let scheduledGame = sched?.nowGame || null
        if (scheduledGame && scheduledGame.title === tvState.currentActiveResult?.game?.title) {
            scheduledGame = sched?.nextGame || null
        }
        tvState.epgSchedule[channelName] = null
        tvState.currentTVChannel = channelName
        if (isDiscoveryChannel(channelName)) {
            tvState.lastDiscoveryChannel = channelName
            tvState.channelsMode = 'discover'
        } else {
            tvState.channelsMode = 'vault'
        }
        if (window.innerWidth <= 767 && tvState.isDrawerOpen) {
            tvState.isDrawerOpen = false
            tvState.isRailCollapsed = true
            tvState.tvBox.syncDrawer()
        }
        tvState.prefetchedItem = null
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
    dismissCurrentDiscovery: (options = {}) => {
        const active = tvState.currentActiveResult
        if (!tvState.tvBox || !active?.isDiscovery || !active?.game) return
        const penalize = options?.penalize !== false
        tvState.tvBox.closeDismissPopover?.()
        dismissDiscoveryGame(active.game, { penalize })
        removeGameFromDiscoveryPools(active.game)
        showToast(
            penalize
                ? `${active.game.title} ocultado das descobertas.`
                : `${active.game.title} ocultado (perfil mantido).`,
            'info',
        )
        tvState.tvBox.renderRail()
        playNext()
    },
    setScope: (scopeName) => {
        if (!tvState.tvBox) return
        finalizeActiveWatch({ reason: 'switch' })
        clearVideoPlaylist()
        tvState.currentTVScope = scopeName
        tvState.customQueueOrder = null
        tvState.skippedQueueKeys.clear()
        tvState.prefetchedItem = null
        tvState.epgSchedule = {}
        tvState.shuffleBags = {}
        refreshEPGSchedule()
        tvState.tvBox.renderRail()
        playNext(null, true)
    },
    setPlatformFilter: (platform = 'all') => {
        if (!tvState.tvBox) return
        finalizeActiveWatch({ reason: 'switch' })
        tvState.platformFilter = String(platform || 'all')
        tvState.customQueueOrder = null
        tvState.skippedQueueKeys.clear()
        tvState.prefetchedItem = null
        tvState.shuffleBags = {}
        Object.keys(DISCOVERY_CHANNELS).forEach((k) => {
            tvState.discoveryPools[k] = null
            tvState.epgSchedule[k] = null
        })
        refreshEPGSchedule()
        tvState.tvBox.renderRail()
        if (tvState.channelsMode === 'discover' || isDiscoveryChannel(tvState.currentTVChannel)) {
            hydrateDiscoveryChannelPreviews({ force: true, onUpdate: () => tvState.tvBox?.renderRail() }).catch(
                () => {},
            )
        }
        playNext(null, false)
    },
    setGenreFilter: (genre = 'all') => {
        if (!tvState.tvBox) return
        finalizeActiveWatch({ reason: 'switch' })
        tvState.genreFilter = String(genre || 'all')
        tvState.customQueueOrder = null
        tvState.skippedQueueKeys.clear()
        tvState.prefetchedItem = null
        tvState.shuffleBags = {}
        Object.keys(DISCOVERY_CHANNELS).forEach((k) => {
            tvState.discoveryPools[k] = null
            tvState.epgSchedule[k] = null
        })
        refreshEPGSchedule()
        tvState.tvBox.renderRail()
        if (tvState.channelsMode === 'discover' || isDiscoveryChannel(tvState.currentTVChannel)) {
            hydrateDiscoveryChannelPreviews({ force: true, onUpdate: () => tvState.tvBox?.renderRail() }).catch(
                () => {},
            )
        }
        playNext(null, false)
    },
    clearDimensionFilters: () => {
        if (!tvState.tvBox) return
        finalizeActiveWatch({ reason: 'switch' })
        tvState.platformFilter = 'all'
        tvState.genreFilter = 'all'
        tvState.customQueueOrder = null
        tvState.skippedQueueKeys.clear()
        tvState.prefetchedItem = null
        tvState.shuffleBags = {}
        Object.keys(DISCOVERY_CHANNELS).forEach((k) => {
            tvState.discoveryPools[k] = null
            tvState.epgSchedule[k] = null
        })
        refreshEPGSchedule()
        tvState.tvBox.renderRail()
        if (tvState.channelsMode === 'discover' || isDiscoveryChannel(tvState.currentTVChannel)) {
            hydrateDiscoveryChannelPreviews({ force: true, onUpdate: () => tvState.tvBox?.renderRail() }).catch(
                () => {},
            )
        }
        playNext(null, false)
    },
    playFavoriteAt: (index = 0) => {
        if (!tvState.tvBox) return
        const favs = getFavorites()
        if (favs.length === 0) {
            showToast('Favorite vídeos com ★ para iniciar sua maratona.', 'info')
            return
        }
        const safeIdx = ((Number(index) || 0) + favs.length) % favs.length
        const fav = favs[safeIdx]
        tvState.favoritesMarathonIdx = (safeIdx + 1) % favs.length
        clearVideoPlaylist()

        const gameObj = {
            id: fav.key,
            title: fav.gameTitle,
            platform: fav.platform || 'Vault',
            status: 'Coleção',
            image_url: fav.coverUrl || '',
        }

        if (fav.videoId) {
            const cleanId = String(fav.videoId).replace(/[^a-zA-Z0-9_-]/g, '')
            const directResult = {
                game: gameObj,
                format: fav.format || 'TRAILER',
                type: 'youtube',
                id: cleanId,
                url: buildYouTubeEmbedUrlWithPrefs(cleanId, tvState.captionsEnabled),
                candidateIds: [cleanId],
                currentCandidateIdx: 0,
                channelKey: tvState.currentTVChannel,
                videoTitle: fav.videoTitle || '',
                videoChannel: fav.channel || '',
                videoDuration: fav.duration || '',
                isSameGameZap: true,
            }
            tvState.currentZapSessionId += 1
            recordHistoryEntry(directResult, { skipPersist: Boolean(appStore.get().isSharedMode) })
            renderTVResult(directResult)
            return
        }

        playNext(gameObj, false, { sameGameMode: true, forcedFormat: fav.format || null })
    },
    playFavoritesMarathon: () => {
        if (appStore.get().isSharedMode) {
            showToast('Favoritos da TV disponíveis apenas no seu cofre.', 'info')
            return
        }
        const favs = getFavorites()
        if (favs.length === 0) {
            showToast('Favorite vídeos com ★ para iniciar sua maratona.', 'info')
            return
        }
        window.gameTV.playFavoriteAt(tvState.favoritesMarathonIdx || 0)
    },
    toggleFavoriteCurrent: () => {
        if (!tvState.tvBox || !tvState.currentActiveResult?.game) return
        const active = tvState.currentActiveResult
        const meta =
            active.type === 'youtube' && active.id
                ? resolveVideoMetadataById(active.id, tvState.videoMetaMap, active.game.title, 0)
                : null
        const item = {
            videoId: active.type === 'youtube' ? active.id || '' : '',
            gameTitle: active.game.title || 'GameVault',
            videoTitle: active.videoTitle || (meta?.hasRealTitle ? meta.title : ''),
            channel: active.videoChannel || (meta?.channel && meta.channel !== 'YouTube' ? meta.channel : ''),
            duration: active.videoDuration || meta?.duration || '',
            format: active.format || 'TRAILER',
            platform: active.game.targetPlatform || active.game.platform || 'Vault',
            coverUrl: meta?.thumbnail || active.game.image_url || '',
        }
        window.gameTV.toggleFavoriteItem(item)
    },
    toggleFavoriteItem: (item) => {
        if (!tvState.tvBox || !item) return
        const res = toggleFavorite(item, Boolean(appStore.get().isSharedMode))
        if (!res.ok) return
        showToast(res.added ? 'Salvo nos Favoritos da Game TV ★' : 'Removido dos Favoritos da Game TV.', 'info')
        tvState.tvBox.syncFavoriteUI?.()
        tvState.tvBox.renderRail()
    },
    shuffleUpNext: () => {
        if (!tvState.tvBox || !Array.isArray(tvState.upNextGames) || tvState.upNextGames.length < 2) return
        tvState.customQueueOrder = shuffleQueuePreservingCurrent(tvState.upNextGames)
        tvState.tvBox.renderRail()
        showToast('Fila A Seguir embaralhada.', 'info')
    },
    skipUpNextGame: (index) => {
        if (!tvState.tvBox || !tvState.upNextGames?.[index]) return
        const target = tvState.upNextGames[index]
        const key = normalizeGameTitleKey(target.title || target.name || '')
        if (key) tvState.skippedQueueKeys.add(key)
        if (Array.isArray(tvState.customQueueOrder)) {
            tvState.customQueueOrder = tvState.customQueueOrder.filter(
                (g) => normalizeGameTitleKey(g?.title || g?.name || '') !== key,
            )
        }
        tvState.tvBox.renderRail()
    },
    playUpNextInFormat: (index, format) => {
        if (!tvState.tvBox || !tvState.upNextGames?.[index]) return
        const target = tvState.upNextGames[index]
        clearVideoPlaylist()
        tvState.isDrawerOpen = false
        tvState.isRailCollapsed = true
        tvState.tvBox.syncDrawer()
        playNext(target, false, { sameGameMode: true, forcedFormat: format || null, activatePlaylist: Boolean(format) })
    },
    clearHistory: () => {
        if (!tvState.tvBox) return
        clearHistoryEntries()
        tvState.tvBox.renderRail()
        showToast('Histórico da sessão limpo.', 'info')
    },
    playUpNextGame: (index) => {
        if (!tvState.tvBox || !tvState.upNextGames?.[index]) return
        clearVideoPlaylist()
        tvState.isDrawerOpen = false
        tvState.isRailCollapsed = true
        tvState.tvBox.syncDrawer()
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
        const meta = resolveVideoMetadataById(
            videoId,
            tvState.videoMetaMap,
            tvState.currentActiveResult.game.title,
            idx,
        )
        const updated = {
            ...tvState.currentActiveResult,
            type: 'youtube',
            id: videoId,
            url: buildYouTubeEmbedUrlWithPrefs(videoId, tvState.captionsEnabled),
            candidateIds: candidates,
            currentCandidateIdx: idx,
            videoTitle: meta.hasRealTitle ? meta.title : '',
            videoChannel: meta.channel !== 'YouTube' ? meta.channel : '',
            videoDuration: meta.duration || '',
            isSameGameZap: true,
        }
        activatePlaylistFromResult(updated, idx)
        recordHistoryEntry(updated, { skipPersist: Boolean(appStore.get().isSharedMode) })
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
