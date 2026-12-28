/**
 * Game TV — Facade Público (`window.gameTV`)
 * Orquestra `js/modules/tv/{state,audio,playerEngine,discovery,uiShell}.js`
 * Streaming Hub 2026: Desktop Theater, Mini-Player PiP e Mobile App-Like unificados.
 */

import { TV_CHANNELS } from '../utils/tvHelpers.js'
import { openGameDetails, showToast } from './ui.js'
import {
    tvState,
    clearAllTimers,
    recordHistoryEntry,
    goHistoryBack,
    jumpToHistoryIndex,
    resetSessionOnClose,
} from './tv/state.js'
import { suspendAudio } from './tv/audio.js'
import {
    ensureYouTubeAPI,
    destroyYouTubePlayer,
    refreshEPGSchedule,
    applyMuteStateToActivePlayer,
    setPausedState,
    seekActivePlayer,
    readIsCurrentlyPaused,
    promoteGameToPlaying,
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

const CHANNEL_KEYS = Object.keys(TV_CHANNELS)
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
        k: () => window.gameTV.togglePlayPause(),
        ArrowRight: () => window.gameTV.next(),
        ArrowLeft: () => window.gameTV.prev(),
        ArrowUp: () => cycleChannel(-1),
        ArrowDown: () => cycleChannel(1),
        m: () => window.gameTV.toggleMute(),
        f: () => window.gameTV.togglePlayerFullscreen(),
        g: () => window.gameTV.toggleGuide(),
        v: () => window.gameTV.toggleGameVideosModal(),
        h: () => window.gameTV.showHistory(),
    }
    const handler = keyMap[e.code === 'Space' ? 'Space' : e.key.length === 1 ? e.key.toLowerCase() : e.key]
    if (handler) {
        e.preventDefault()
        handler()
    } else if ((e.key === 'p' || e.key === 'P') && window.innerWidth > 767) {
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
    exitNativeFullscreenSafe()
    destroyYouTubePlayer()
    clearAllTimers()
    suspendAudio()
    tvState.tvBox?.unmount()
    resetSessionOnClose()
}

const handleQuickPlay = async () => {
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
}

window.gameTV = {
    toggle: () => {
        if (tvState.tvBox) return teardownSession()
        ensureYouTubeAPI()
        refreshEPGSchedule()
        setGlobalListeners(true)
        tvState.tvBox = mountTVShell({
            onClose: () => window.gameTV.close(),
            onTogglePiP: () => window.gameTV.togglePiP(),
            onToggleRail: () => window.gameTV.toggleRail(),
            onToggleFullscreen: (force) => window.gameTV.togglePlayerFullscreen(force),
            onPrev: () => window.gameTV.prev(),
            onNext: () => window.gameTV.next(),
            onTogglePlayPause: () => window.gameTV.togglePlayPause(),
            onToggleMute: () => window.gameTV.toggleMute(),
            onOpenDetail: () => {
                const game = tvState.currentActiveResult?.game
                if (!game) return
                if (window.innerWidth > 767 && !tvState.isPiPMode) window.gameTV.togglePiP(true)
                openGameDetails(game)
            },
            onQuickPlay: handleQuickPlay,
            onToggleTicker: () => window.gameTV.toggleTicker(),
            onSwitchTab: (tab) => window.gameTV.switchRailTab(tab),
            onSetChannel: (ch) => window.gameTV.setChannel(ch),
            onSetScope: (scope) => window.gameTV.setScope(scope),
            onPlayUpNext: (idx) => window.gameTV.playUpNextGame(idx),
            onPlayFormat: (fmt) => window.gameTV.playGameInFormat(fmt),
            onPlayCandidate: (vid) => window.gameTV.playSpecificCandidate(vid),
            onPlayHistory: (idx) => window.gameTV.playHistory(idx),
            onFocusChannels: () => {
                window.gameTV.switchRailTab('channels')
                tvState.tvBox?.scrollToRail()
            },
            onSeekProgress: (e) => window.gameTV.seekProgress(e),
        })
        playNext()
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
        const sched = tvState.epgSchedule[tvState.currentTVChannel]
        let nextGame = sched?.nextGame || null
        if (nextGame && nextGame.title === tvState.currentActiveResult?.game?.title) nextGame = null
        tvState.epgSchedule[tvState.currentTVChannel] = null
        playNext(nextGame)
    },
    prev: () => {
        const previous = tvState.tvBox ? goHistoryBack() : null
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
    togglePiP: (forceState) => {
        if (!tvState.tvBox || window.innerWidth <= 767) return
        if (tvState.isPlayerMaximized) window.gameTV.togglePlayerFullscreen(false)
        tvState.isPiPMode = typeof forceState === 'boolean' ? forceState : !tvState.isPiPMode
        tvState.tvBox.syncPiP()
    },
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
        if (!tvState.tvBox || !TV_CHANNELS[channelName]) return
        const sched = tvState.epgSchedule[channelName]
        let scheduledGame = sched?.nowGame || null
        if (scheduledGame && scheduledGame.title === tvState.currentActiveResult?.game?.title) {
            scheduledGame = sched?.nextGame || null
        }
        tvState.epgSchedule[channelName] = null
        tvState.currentTVChannel = channelName
        tvState.prefetchedItem = null
        playNext(scheduledGame, true)
    },
    setScope: (scopeName) => {
        if (!tvState.tvBox) return
        tvState.currentTVScope = scopeName
        tvState.prefetchedItem = null
        tvState.epgSchedule = {}
        refreshEPGSchedule()
        tvState.tvBox.renderRail()
        playNext(null, true)
    },
    playUpNextGame: (index) => tvState.tvBox && tvState.upNextGames?.[index] && playNext(tvState.upNextGames[index], false),
    playGameInFormat: (formatName) =>
        tvState.tvBox &&
        tvState.currentActiveResult?.game &&
        playNext(tvState.currentActiveResult.game, false, { sameGameMode: true, forcedFormat: formatName }),
    playSpecificCandidate: (videoId) => {
        if (!tvState.tvBox || !tvState.currentActiveResult?.game || !videoId) return
        tvState.currentZapSessionId += 1
        const updated = {
            ...tvState.currentActiveResult,
            type: 'youtube',
            id: videoId,
            url: `https://www.youtube.com/embed/${videoId}?autoplay=1&controls=0&fs=1&modestbranding=1&enablejsapi=1&disablekb=1&rel=0&iv_load_policy=3`,
            isSameGameZap: true,
        }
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
    seekProgress: (event) => {
        const container = tvState.tvBox?.body?.querySelector('#tvProgressBarContainer')
        if (!container) return
        const rect = container.getBoundingClientRect()
        seekActivePlayer((event.clientX - rect.left) / rect.width)
    },
}
