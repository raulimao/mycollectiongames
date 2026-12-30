/**
 * Game TV 2.0 — Facade Público (`window.gameTV`)
 * Orquestra `js/modules/tv/{state,audio,playerEngine,discovery,uiShell,mediaSession}.js`
 * + `js/modules/pipManager.js` (Cinema Imersivo Full-Bleed, Drawer + Busca Rápida, Modo Rádio e PiP Global 2 Camadas).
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
    setTickerVisiblePref,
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
    getMainPlayerCurrentTime,
    pauseMainPlayerSilently,
    resumeMainPlayerAfterDocPiP,
    handleDocPiPHostStateChange,
    handleDocPiPHostTimeUpdate,
    handleDocPiPHostError,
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
        onToggleDrawer: (force) => api.toggleDrawer(force),
        onToggleRadioMode: (force) => api.toggleRadioMode(force),
        onToggleFullscreen: (force) => api.togglePlayerFullscreen(force),
        onPrev: () => api.prev(),
        onNext: () => api.next(),
        onTogglePlayPause: () => api.togglePlayPause(),
        onToggleMute: () => api.toggleMute(),
        onOpenDetail: () => {
            const game = tvState.currentActiveResult?.game
            if (!game) return
            if (tvState.isDrawerOpen) api.toggleDrawer(false)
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
            api.toggleDrawer(true)
        },
        onQuickSearchPlay: (game, fmt) => api.playCollectionGameInFormat(game, fmt),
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
    playCollectionGameInFormat: (game, format = null) => {
        if (!game) return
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
        if (!tvState.tvBox) return false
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
        tvState.tvBox.flashFeedback(nextPaused ? 'pause' : 'play')
    },
    toggleMute: () => {
        if (!tvState.tvBox) return
        tvState.isTVMuted = !tvState.isTVMuted
        applyMuteStateToActivePlayer()
        tvState.tvBox.flashFeedback(tvState.isTVMuted ? 'mute' : 'unmute')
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
    toggleDrawer: (forceOpen) => {
        if (!tvState.tvBox) return
        const nextOpen = typeof forceOpen === 'boolean' ? forceOpen : !tvState.isDrawerOpen
        tvState.isDrawerOpen = nextOpen
        tvState.isRailCollapsed = !nextOpen
        tvState.tvBox.syncDrawer()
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
