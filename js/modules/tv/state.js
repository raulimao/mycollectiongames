/**
 * Estado encapsulado da sessão Game TV, registro centralizado de timers
 * (eliminando leaks/race conditions) e histórico com cursor real.
 */

import {
    MAX_TV_HISTORY_ITEMS,
    MAX_PERSISTED_HISTORY_ITEMS,
    TV_FAVORITES_STORAGE_KEY,
    TV_HISTORY_STORAGE_KEY,
    TV_CAPTIONS_STORAGE_KEY,
    pushHistoryEntry,
    stepHistoryBack,
    stepHistoryForward,
    normalizeDiscoveryFormatFilter,
    normalizeTVFavorites,
    toggleTVFavoriteItem,
    isTVFavorite,
    buildTVFavoriteKey,
} from '../../utils/tvHelpers.js'
import { loadSavedPipCorner } from '../pipManager.js'

const DISCOVERY_FORMAT_STORAGE_KEY = 'gv_tv_discovery_format'
const TICKER_STORAGE_KEY = 'gv_tv_ticker_visible'

const loadSavedFavorites = () => {
    try {
        if (typeof localStorage !== 'undefined') {
            const raw = JSON.parse(localStorage.getItem(TV_FAVORITES_STORAGE_KEY) || '[]')
            return normalizeTVFavorites(raw)
        }
    } catch {
        // Ignora JSON inválido
    }
    return []
}

const persistFavorites = (list) => {
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(TV_FAVORITES_STORAGE_KEY, JSON.stringify(list))
        }
    } catch {
        // Ignora erro de quota/privacidade
    }
}

const loadSavedHistory = () => {
    try {
        if (typeof localStorage !== 'undefined') {
            const raw = JSON.parse(localStorage.getItem(TV_HISTORY_STORAGE_KEY) || '[]')
            if (Array.isArray(raw) && raw.length > 0) {
                const valid = raw
                    .filter((item) => item && typeof item === 'object' && item.game?.title)
                    .slice(-MAX_PERSISTED_HISTORY_ITEMS)
                return { items: valid, cursor: valid.length - 1 }
            }
        }
    } catch {
        // Ignora JSON inválido
    }
    return { items: [], cursor: -1 }
}

const persistHistoryItems = (items = []) => {
    try {
        if (typeof localStorage !== 'undefined') {
            const compact = items.slice(-MAX_PERSISTED_HISTORY_ITEMS).map((entry) => ({
                id: entry.id || '',
                type: entry.type || 'youtube',
                url: entry.url || '',
                format: entry.format || 'TRAILER',
                channelKey: entry.channelKey || 'MIX',
                videoTitle: entry.videoTitle || '',
                videoChannel: entry.videoChannel || '',
                videoDuration: entry.videoDuration || '',
                isDiscovery: Boolean(entry.isDiscovery),
                candidateIds: Array.isArray(entry.candidateIds) ? entry.candidateIds.slice(0, 8) : [],
                game: entry.game
                    ? {
                          id: entry.game.id || '',
                          title: entry.game.title || '',
                          platform: entry.game.platform || 'Vault',
                          status: entry.game.status || 'Coleção',
                          metacritic: entry.game.metacritic || null,
                          image_url: entry.game.image_url || '',
                          isDiscovery: Boolean(entry.game.isDiscovery),
                      }
                    : null,
            }))
            localStorage.setItem(TV_HISTORY_STORAGE_KEY, JSON.stringify(compact))
        }
    } catch {
        // Ignora erro de quota
    }
}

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

const loadSavedCaptionsEnabled = () => {
    try {
        if (typeof localStorage !== 'undefined') {
            return localStorage.getItem(TV_CAPTIONS_STORAGE_KEY) === '1'
        }
    } catch {
        // Ignora ambientes sem localStorage acessível
    }
    return false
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
    channelsMode: 'vault', // 'vault' | 'discover' | 'favorites'
    platformFilter: 'all',
    genreFilter: 'all',
    discoveryHydrating: false,
    captionsEnabled: loadSavedCaptionsEnabled(),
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
    skippedQueueKeys: new Set(),
    customQueueOrder: null,
    favorites: loadSavedFavorites(),
    favoritesMarathonIdx: 0,
    videoMetaMap: {},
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
    history: loadSavedHistory(),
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

export const recordHistoryEntry = (entry, { skipPersist = false } = {}) => {
    tvState.history = pushHistoryEntry(tvState.history, entry, MAX_TV_HISTORY_ITEMS)
    if (!skipPersist) persistHistoryItems(tvState.history.items)
    return tvState.history
}

export const clearHistoryEntries = () => {
    tvState.history = { items: [], cursor: -1 }
    try {
        if (typeof localStorage !== 'undefined') localStorage.removeItem(TV_HISTORY_STORAGE_KEY)
    } catch {
        // Ignora
    }
    return tvState.history
}

export const mergeVideoMetadata = (videos = []) => {
    if (!Array.isArray(videos) || videos.length === 0) return tvState.videoMetaMap
    for (const v of videos) {
        if (!v || !v.id) continue
        const cleanId = String(v.id).trim()
        if (!cleanId) continue
        tvState.videoMetaMap[cleanId] = {
            id: cleanId,
            title: String(v.title || '').trim().slice(0, 140),
            channel: String(v.channel || '').trim().slice(0, 60),
            duration: String(v.duration || '').trim().slice(0, 16),
            views: String(v.views || '').trim().slice(0, 40),
            thumbnail:
                String(v.thumbnail || '').trim() ||
                `https://i.ytimg.com/vi/${encodeURIComponent(cleanId)}/hqdefault.jpg`,
        }
    }
    return tvState.videoMetaMap
}

export const getFavorites = () => (Array.isArray(tvState.favorites) ? tvState.favorites : [])

export const isCurrentFavorite = (item) => {
    const key = buildTVFavoriteKey(item)
    return isTVFavorite(tvState.favorites, key)
}

export const toggleFavorite = (item, isSharedMode = false) => {
    if (isSharedMode) return { ok: false, added: false, favorites: tvState.favorites }
    const key = buildTVFavoriteKey(item)
    if (!key) return { ok: false, added: false, favorites: tvState.favorites }
    const wasFav = isTVFavorite(tvState.favorites, key)
    tvState.favorites = toggleTVFavoriteItem(tvState.favorites, item)
    persistFavorites(tvState.favorites)
    return { ok: true, added: !wasFav, favorites: tvState.favorites }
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

export const setCaptionsEnabledPref = (enabled) => {
    const next = Boolean(enabled)
    tvState.captionsEnabled = next
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(TV_CAPTIONS_STORAGE_KEY, next ? '1' : '0')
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
    tvState.channelsMode = 'vault'
    tvState.discoveryHydrating = false
    tvState.upNextGames = []
    tvState.skippedQueueKeys = new Set()
    tvState.customQueueOrder = null
    tvState.discoveryPools = {}
    tvState.addedDiscoveryKeys = new Set()
    tvState.lastManualSeekAt = 0
    tvState.galleryState = null
    tvState.videoPlaylist = null
    tvState.enteredNativeFullscreen = false
    tvState.wasAutoPausedByMinimize = false
    tvState.tvBox = null
}
