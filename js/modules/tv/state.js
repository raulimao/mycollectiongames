/**
 * Estado encapsulado da sessão Game TV, registro centralizado de timers
 * (eliminando leaks/race conditions) e histórico com cursor real.
 */

import {
    MAX_TV_HISTORY_ITEMS,
    pushHistoryEntry,
    stepHistoryBack,
    stepHistoryForward,
    normalizeDiscoveryFormatFilter,
} from '../../utils/tvHelpers.js'
import { loadSavedPipCorner } from '../pipManager.js'

const DISCOVERY_FORMAT_STORAGE_KEY = 'gv_tv_discovery_format'
const TICKER_STORAGE_KEY = 'gv_tv_ticker_visible'

const loadSavedTickerVisible = () => {
    try {
        if (typeof localStorage !== 'undefined') {
            return localStorage.getItem(TICKER_STORAGE_KEY) === 'true'
        }
    } catch {
        // Ignora ambientes sem localStorage acessível
    }
    return false
}

const loadSavedDiscoveryFormat = () => {
    try {
        if (typeof localStorage !== 'undefined') {
            return normalizeDiscoveryFormatFilter(localStorage.getItem(DISCOVERY_FORMAT_STORAGE_KEY))
        }
    } catch {
        // Ignora ambientes sem localStorage acessível
    }
    return 'mix'
}

export const MAX_RECENT_GAMES_MEMORY = 8

export const SCOPE_META = {
    ALL: 'COFRE COMPLETO',
    BACKLOG: 'SÓ BACKLOG',
    WISHLIST: 'DESEJADOS',
    ELITE: 'ELITE & ZERADOS',
}

export const tvState = {
    tvBox: null,
    currentTVChannel: 'MIX',
    currentTVScope: 'ALL',
    discoveryFormat: loadSavedDiscoveryFormat(),
    lastDiscoveryChannel: 'DISCOVER_DNA',
    currentZapSessionId: 0,
    isTVMuted: false,
    isTVPaused: false,
    isPlayerMaximized: false,
    isPiPMode: false,
    isDocPiPActive: false,
    mainPlayerVideoId: null,
    pipCorner: loadSavedPipCorner(),
    isDrawerOpen: false,
    isRailCollapsed: true,
    isRadioMode: false,
    isPointerOverControls: false,
    isSearchFocused: false,
    quickSearchQuery: '',
    activeRailTab: 'channels',
    upNextGames: [],
    discoveryPools: {},
    addedDiscoveryKeys: new Set(),
    lastManualSeekAt: 0,
    galleryState: null,
    videoPlaylist: null,
    enteredNativeFullscreen: false,
    wasAutoPausedByMinimize: false,
    isTickerVisible: loadSavedTickerVisible(),
    prefetchedItem: null,
    isPrefetching: false,
    zapCounter: 0,
    currentActiveResult: null,
    epgSchedule: {},
    playedMediaSignatures: new Set(),
    recentGameTitles: [],
    sameGameQueryOffset: {},
    history: { items: [], cursor: -1 },
}

const activeTimeouts = new Set()
const activeIntervals = new Set()
const namedTimers = new Map()

export const registerTimeout = (fn, delayMs, key = null) => {
    if (key) clearNamedTimer(key)
    const id = setTimeout(() => {
        activeTimeouts.delete(id)
        if (key && namedTimers.get(key)?.id === id) {
            namedTimers.delete(key)
        }
        fn()
    }, delayMs)
    activeTimeouts.add(id)
    if (key) namedTimers.set(key, { type: 'timeout', id })
    return id
}

export const registerInterval = (fn, intervalMs, key = null) => {
    if (key) clearNamedTimer(key)
    const id = setInterval(fn, intervalMs)
    activeIntervals.add(id)
    if (key) namedTimers.set(key, { type: 'interval', id })
    return id
}

export const clearNamedTimer = (key) => {
    if (!key || !namedTimers.has(key)) return
    const entry = namedTimers.get(key)
    namedTimers.delete(key)
    if (entry.type === 'timeout') {
        clearTimeout(entry.id)
        activeTimeouts.delete(entry.id)
    } else {
        clearInterval(entry.id)
        activeIntervals.delete(entry.id)
    }
}

export const hasNamedTimer = (key) => Boolean(key && namedTimers.has(key))

export const clearAllTimers = () => {
    activeTimeouts.forEach((id) => clearTimeout(id))
    activeTimeouts.clear()
    activeIntervals.forEach((id) => clearInterval(id))
    activeIntervals.clear()
    namedTimers.clear()
}

export const recordHistoryEntry = (entry) => {
    tvState.history = pushHistoryEntry(tvState.history, entry, MAX_TV_HISTORY_ITEMS)
    return tvState.history
}

export const goHistoryBack = () => {
    const res = stepHistoryBack(tvState.history)
    tvState.history = res.state
    return res.entry
}

export const goHistoryForward = () => {
    const res = stepHistoryForward(tvState.history)
    tvState.history = res.state
    return res.entry
}

export const jumpToHistoryIndex = (index) => {
    const items = tvState.history.items
    if (index < 0 || index >= items.length) return null
    tvState.history = { items: [...items], cursor: index }
    return items[index]
}

export const getHistoryItems = () => tvState.history.items

export const setVideoPlaylist = (session) => {
    tvState.videoPlaylist = session || null
    return tvState.videoPlaylist
}

export const clearVideoPlaylist = () => {
    tvState.videoPlaylist = null
}

export const isVideoPlaylistActive = () =>
    Boolean(tvState.videoPlaylist && Array.isArray(tvState.videoPlaylist.videoIds) && tvState.videoPlaylist.videoIds.length > 0)

export const setDiscoveryFormat = (filterKey) => {
    const normalized = normalizeDiscoveryFormatFilter(filterKey)
    tvState.discoveryFormat = normalized
    tvState.prefetchedItem = null
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(DISCOVERY_FORMAT_STORAGE_KEY, normalized)
        }
    } catch {
        // Ignora erro de quota/privacidade do localStorage
    }
    return normalized
}

export const setTickerVisiblePref = (visible) => {
    const next = Boolean(visible)
    tvState.isTickerVisible = next
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(TICKER_STORAGE_KEY, next ? 'true' : 'false')
        }
    } catch {
        // Ignora erro de quota/privacidade
    }
    return next
}

export const resetSessionOnClose = () => {
    tvState.currentZapSessionId += 1
    tvState.prefetchedItem = null
    tvState.currentActiveResult = null
    tvState.isPlayerMaximized = false
    tvState.isPiPMode = false
    tvState.isDocPiPActive = false
    tvState.mainPlayerVideoId = null
    tvState.isDrawerOpen = false
    tvState.isRailCollapsed = true
    tvState.isRadioMode = false
    tvState.isPointerOverControls = false
    tvState.isSearchFocused = false
    tvState.quickSearchQuery = ''
    tvState.activeRailTab = 'channels'
    tvState.upNextGames = []
    tvState.discoveryPools = {}
    tvState.addedDiscoveryKeys = new Set()
    tvState.lastManualSeekAt = 0
    tvState.galleryState = null
    tvState.videoPlaylist = null
    tvState.enteredNativeFullscreen = false
    tvState.wasAutoPausedByMinimize = false
    tvState.tvBox = null
}
