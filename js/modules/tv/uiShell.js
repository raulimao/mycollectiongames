/**
 * Shell UI Game TV 2.0 + Guia Visual 2.0 Unificada (Fases 18.2 + 19.1 + Micro-Patch 19.1b)
 * - Palco full-bleed 100vw × 100dvh com HUD flutuante, auto-hide real de 3s, ★ Favoritar e Legendas PT-BR (CC)
 * - Guia Lateral Visual (#tvGuideDrawer): seletor segmentado limpo (Meu Cofre · Descobrir · Favoritos),
 *   filtros compartilhados Plataforma/Gênero conectados a Meu Cofre e Descobrir, capas reais 16:9 hidratadas
 *   nos 10 canais (6 Cofre + 4 Descobrir com shimmer), grade 2 colunas em Ultrawide, Busca Unificada Full-Body,
 *   fila A Seguir interativa, +Vídeos nível YouTube TV com títulos/durações reais e fallback encadeado de thumbs
 * - Fix P0 Mobile Playlist Topbar: 2ª linha dedicada para pílula de Playlist mantendo canal e botão Fechar íntegros
 * - 100% SVGs inline (zero FontAwesome), zero atributo inline de evento ou estilo
 */

import { appStore } from '../store.js'
import { escapeHtml, sanitizeUrl } from '../../utils/sanitize.js'
import {
    TV_CHANNELS,
    DISCOVERY_CHANNELS,
    ALL_TV_CHANNELS,
    DISCOVERY_FORMAT_FILTERS,
    TV_DISCOVERY_PLATFORMS,
    TV_DISCOVERY_GENRES,
    computeTickerDurationSeconds,
    buildUpNextQueue,
    normalizeGameTitleKey,
    shouldAutoHideTVHud,
    buildRadioModeDisplayModel,
    extractTVFilterDimensions,
    searchTVGuide,
    buildTVFavoriteKey,
    isTVFavorite,
    resolveVideoMetadataById,
    buildYouTubeThumbnailFallbackChain,
} from '../../utils/tvHelpers.js'
import { parseCardHLTBAndVisibleTags } from '../../utils/hltbStats.js'
import { DEFAULT_GAME_COVER_DATA_URI, applySafeImageFallback, createModalFocusManager } from '../../utils/uiHelpers.js'
import {
    tvState,
    registerTimeout,
    registerInterval,
    clearNamedTimer,
    getHistoryItems,
    getFavorites,
    isVideoPlaylistActive,
} from './state.js'
import { attachDraggablePip, isDocumentPiPSupported, normalizePipCorner } from '../pipManager.js'
import {
    getActiveChannelPool,
    getFilteredPool,
    isDiscoveryChannel,
    ensureShuffleBagForChannel,
    buildLiveTickerMessages,
    syncMuteIcons,
    syncPlayPauseIcons,
} from './playerEngine.js'

const tvFocusManager = createModalFocusManager()
const HUD_AUTOHIDE_MS = 3000

const TV_SVG = Object.freeze({
    prev: '<svg class="tv-svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="19 20 9 12 19 4 19 20" fill="currentColor" stroke="none"/><line x1="5" y1="19" x2="5" y2="5"/></svg>',
    play: '<svg class="tv-svg" viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
    pause: '<svg class="tv-svg" viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>',
    next: '<svg class="tv-svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="5 4 15 12 5 20 5 4" fill="currentColor" stroke="none"/><line x1="19" y1="5" x2="19" y2="19"/></svg>',
    volOn: '<svg class="tv-svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>',
    volOff: '<svg class="tv-svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>',
    radio: '<svg class="tv-svg" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.1 19.1 19"/></svg>',
    video: '<svg class="tv-svg" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="15" height="14" rx="2"/><polygon points="22 7 17 12 22 17 22 7"/></svg>',
    pip: '<svg class="tv-svg" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><rect x="11" y="11" width="9" height="7" rx="1.2" fill="currentColor" stroke="none"/></svg>',
    guide: '<svg class="tv-svg" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="15" y1="3" x2="15" y2="21"/><line x1="7" y1="8" x2="11" y2="8"/><line x1="7" y1="12" x2="11" y2="12"/><line x1="7" y1="16" x2="10" y2="16"/></svg>',
    fullscreen:
        '<svg class="tv-svg" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>',
    exitFullscreen:
        '<svg class="tv-svg" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>',
    close: '<svg class="tv-svg" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    xSmall: '<svg class="tv-svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    search: '<svg class="tv-svg" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
    info: '<svg class="tv-svg" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>',
    heartPlus:
        '<svg class="tv-svg" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>',
    check: '<svg class="tv-svg" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>',
    eyeOff: '<svg class="tv-svg" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" y1="2" x2="22" y2="22"/></svg>',
    compass: '<svg class="tv-svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>',
    chevLeft: '<svg class="tv-svg" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>',
    chevRight: '<svg class="tv-svg" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>',
    music: '<svg class="tv-svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
    rotateLeft: '<svg class="tv-svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>',
    satellite: '<svg class="tv-svg" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10a7.31 7.31 0 0 0 10 10Z"/><path d="m9 15 3-3"/><path d="M17 13a6 6 0 0 0-6-6"/><path d="M21 13A10 10 0 0 0 11 3"/></svg>',
    starOutline:
        '<svg class="tv-svg" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
    starFilled:
        '<svg class="tv-svg" viewBox="0 0 24 24" width="15" height="15" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
    shuffle:
        '<svg class="tv-svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>',
    trash: '<svg class="tv-svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
    captions:
        '<svg class="tv-svg" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2.5"/><path d="M10.5 10.2a2.2 2.2 0 1 0 0 3.6"/><path d="M17.2 10.2a2.2 2.2 0 1 0 0 3.6"/></svg>',
})

export const syncBottomNavGameTVState = (isOpen) => {
    const btn = document.querySelector('#mobileBottomNav [data-mobile-action="gametv"]')
    if (btn) btn.classList.toggle('active', Boolean(isOpen))
}

export const exitNativeFullscreenSafe = () => {
    try {
        if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
            Promise.resolve(document.exitFullscreen()).catch(() => {})
        } else if (document.webkitFullscreenElement && typeof document.webkitExitFullscreen === 'function') {
            document.webkitExitFullscreen()
        }
    } catch {
        // Ignora caso o navegador bloqueie exitFullscreen
    }
    try {
        window.screen?.orientation?.unlock?.()
    } catch {
        // Ignora
    }
    tvState.enteredNativeFullscreen = false
}

export const requestNativeFullscreenSafe = (targetEl) => {
    if (!targetEl) return
    try {
        if (typeof targetEl.requestFullscreen === 'function') {
            Promise.resolve(targetEl.requestFullscreen()).catch(() => {})
        } else if (typeof targetEl.webkitRequestFullscreen === 'function') {
            targetEl.webkitRequestFullscreen()
        }
    } catch {
        // Fallback CSS .is-player-maximized permanece ativo
    }
    try {
        if (window.screen?.orientation && typeof window.screen.orientation.lock === 'function') {
            Promise.resolve(window.screen.orientation.lock('landscape')).catch(() => {})
        }
    } catch {
        // Ignora
    }
}

export const handleNativeFullscreenChange = () => {
    const nativeEl = document.fullscreenElement || document.webkitFullscreenElement
    if (nativeEl) {
        tvState.enteredNativeFullscreen = true
        return
    }
    if (tvState.enteredNativeFullscreen && tvState.isPlayerMaximized) {
        tvState.enteredNativeFullscreen = false
        tvState.isPlayerMaximized = false
        tvState.tvBox?.syncFullscreen()
        try {
            window.screen?.orientation?.unlock?.()
        } catch {
            // Ignora
        }
    }
}

const CANONICAL_PLATFORMS = [
    'PC',
    'PlayStation 5',
    'PlayStation 4',
    'PlayStation 3',
    'Xbox Series X/S',
    'Xbox One',
    'Xbox 360',
    'Nintendo Switch',
    'Nintendo Switch 2',
    'Steam Deck',
    'Mobile',
    'Outros',
]

const mapRawgPlatformToCanonical = (rawName = '') => {
    const low = String(rawName || '').toLowerCase()
    if (low.includes('playstation 5') || low === 'ps5') return 'PlayStation 5'
    if (low.includes('playstation 4') || low === 'ps4') return 'PlayStation 4'
    if (low.includes('playstation 3') || low === 'ps3') return 'PlayStation 3'
    if (low.includes('xbox series')) return 'Xbox Series X/S'
    if (low.includes('xbox one')) return 'Xbox One'
    if (low.includes('xbox 360')) return 'Xbox 360'
    if (low.includes('switch 2')) return 'Nintendo Switch 2'
    if (low.includes('switch')) return 'Nintendo Switch'
    if (low.includes('steam deck')) return 'Steam Deck'
    if (low.includes('pc') || low.includes('windows') || low.includes('linux') || low.includes('macos')) return 'PC'
    if (low.includes('ios') || low.includes('android')) return 'Mobile'
    return ''
}

const getDiscoveryPlatformOptions = (game) => {
    const preferred = game?.targetPlatform || game?.platform || 'PC'
    const opts = [preferred]
    const rawPlats = Array.isArray(game?.platforms) ? game.platforms : []
    rawPlats.forEach((p) => {
        const mapped = mapRawgPlatformToCanonical(p)
        if (mapped && !opts.includes(mapped)) opts.push(mapped)
    })
    if (opts.length < 3) {
        CANONICAL_PLATFORMS.forEach((p) => {
            if (!opts.includes(p)) opts.push(p)
        })
    }
    return opts
}

const RAIL_TABS = [
    { key: 'channels', label: 'Canais' },
    { key: 'upnext', label: 'A Seguir' },
    { key: 'videos', label: '+Vídeos' },
    { key: 'history', label: 'Histórico' },
]

const SCOPE_CHIPS = [
    { key: 'ALL', label: 'Tudo' },
    { key: 'BACKLOG', label: 'Backlog' },
    { key: 'WISHLIST', label: 'Desejados' },
    { key: 'ELITE', label: 'Elite 85+' },
]

const FORMAT_MODES = [
    { key: 'TRAILER', label: 'Trailer' },
    { key: 'GAMEPLAY', label: 'Gameplay' },
    { key: 'ANÁLISE', label: 'Análise' },
    { key: 'OST', label: 'OST' },
    { key: 'ARTWORK', label: 'Galeria' },
]

const QUICK_SEARCH_FORMATS = [
    { key: 'TRAILER', label: 'Trailer' },
    { key: 'GAMEPLAY', label: 'Gameplay' },
    { key: 'ANÁLISE', label: 'Análise' },
    { key: 'OST', label: 'OST' },
]

const UPNEXT_QUICK_FORMATS = [
    { key: 'GAMEPLAY', label: 'Gameplay' },
    { key: 'ANÁLISE', label: 'Análise' },
    { key: 'OST', label: 'OST' },
]

const FORMAT_LABELS = {
    TRAILER: 'Trailer',
    GAMEPLAY: 'Gameplay',
    ANÁLISE: 'Análise PT-BR',
    OST: 'Trilha OST',
    ARTWORK: 'Galeria HD',
}

const resolveGameHltbDisplay = (game) => {
    if (!Array.isArray(game?.tags)) return '--'
    const { hltb } = parseCardHLTBAndVisibleTags(game.tags)
    if (hltb.main > 0) return `${hltb.main}h`
    const oldTimeTag = game.tags.find((t) => String(t).toLowerCase().startsWith('time:'))
    if (oldTimeTag) {
        const cleanHours = String(oldTimeTag).slice(5).replace(/h$/i, '').trim()
        if (cleanHours && cleanHours !== '0') return `${cleanHours}h`
    }
    return '--'
}

const setSafeImageSrc = (img, rawSrc, fallbackUrls = []) => {
    if (!img) return
    const candidates = []
    const pushIfValid = (u) => {
        const clean = sanitizeUrl(u, '')
        if (clean && !candidates.includes(clean)) candidates.push(clean)
    }
    pushIfValid(rawSrc)
    if (Array.isArray(fallbackUrls)) fallbackUrls.forEach(pushIfValid)

    let idx = 0
    const advance = () => {
        if (idx < candidates.length) {
            const nextUrl = candidates[idx]
            idx += 1
            img.src = nextUrl
            return
        }
        applySafeImageFallback(img, DEFAULT_GAME_COVER_DATA_URI)
    }
    img.onerror = advance
    advance()
}

const hydrateSafeThumbs = (container) => {
    if (!container) return
    container.querySelectorAll('img[data-safe-src]').forEach((img) => {
        const rawChain = img.dataset.fallbackChain
            ? img.dataset.fallbackChain.split('|').filter(Boolean)
            : []
        setSafeImageSrc(img, img.dataset.safeSrc || '', rawChain)
    })
}

const buildShellTemplate = () => `
    <div class="tv-hub-shell">
        <section class="tv-stage-column">
            <div id="tvVideoStage" class="tv-video-stage">
                <div id="tvMediaMount" class="tv-media-mount"></div>
                <div id="tvStageOverlay"></div>
                <div id="tvClickShield" class="tv-click-shield" aria-hidden="true"></div>

                <div id="tvRadioStage" class="tv-radio-stage" aria-hidden="true">
                    <img id="tvRadioBackdropImg" class="tv-radio-backdrop" src="${DEFAULT_GAME_COVER_DATA_URI}" alt="" decoding="async">
                    <div class="tv-radio-scrim" aria-hidden="true"></div>
                    <div class="tv-radio-card">
                        <div class="tv-radio-cover-wrap">
                            <img id="tvRadioCoverImg" class="tv-radio-cover" src="${DEFAULT_GAME_COVER_DATA_URI}" alt="" decoding="async">
                        </div>
                        <div class="tv-radio-info">
                            <div class="tv-radio-kicker-row">
                                <span class="tv-radio-badge">MODO RÁDIO · OUVINDO</span>
                                <span id="tvRadioChannelBadge" class="tv-radio-channel">CH 101 • VAULT MIX</span>
                            </div>
                            <h2 id="tvRadioTitle" class="tv-radio-title">Sintonizando acervo...</h2>
                            <p id="tvRadioSubtitle" class="tv-radio-subtitle"></p>
                            <div id="tvRadioEq" class="tv-radio-eq" aria-hidden="true">
                                <span></span><span></span><span></span><span></span><span></span>
                            </div>
                            <div class="tv-radio-actions">
                                <button type="button" class="tv-radio-btn is-primary" data-tv-action="toggle-radio">
                                    ${TV_SVG.video}<span>Voltar ao Vídeo</span>
                                </button>
                                <button type="button" class="tv-radio-btn" data-tv-action="toggle-pip">
                                    ${TV_SVG.pip}<span>PiP</span>
                                </button>
                                <button type="button" class="tv-radio-btn" data-tv-action="toggle-rail">
                                    ${TV_SVG.guide}<span>Guia</span>
                                </button>
                            </div>
                        </div>
                    </div>
                </div>

                <header id="tvCinemaTopbar" class="tv-cinema-topbar">
                    <div class="tv-topbar-left">
                        <div class="tv-channel-pill">
                            <span class="tv-live-dot" aria-hidden="true"></span>
                            <span id="tvChannelPillText">CH 101 • VAULT MIX</span>
                        </div>
                        <span id="tvDiscoveryPill" class="tv-discovery-pill hidden">
                            ${TV_SVG.compass}<span>DESCOBERTA</span>
                        </span>
                        <span id="tvHubTitle" class="tv-hub-title">GAME TV • VAULT HUB</span>
                    </div>

                    <div id="tvPlaylistPillSlot" class="tv-playlist-pill-slot"></div>

                    <div class="tv-topbar-actions">
                        <button type="button" id="btnTvRadioMode" class="tv-hud-btn" data-tv-action="toggle-radio" title="Modo Rádio / Ouvir (A)" aria-label="Modo Rádio" aria-pressed="false">
                            ${TV_SVG.radio}<span class="tv-hud-btn-label">Rádio</span>
                        </button>
                        <button type="button" id="btnTransportPiP" class="tv-hud-btn" data-tv-action="toggle-pip" title="Mini-Player flutuante (P)" aria-label="Mini-Player">
                            ${TV_SVG.pip}<span class="tv-hud-btn-label">PiP</span>
                        </button>
                        <button type="button" id="btnTvToggleGuide" class="tv-hud-btn" data-tv-action="toggle-rail" title="Guia de Canais & Busca (G)" aria-label="Guia e Busca" aria-expanded="false">
                            ${TV_SVG.guide}<span class="tv-hud-btn-label">Guia</span>
                        </button>
                        <button type="button" id="btnStageFullscreenTV" class="tv-hud-btn tv-hud-icon-only" data-tv-action="toggle-fullscreen" title="Tela Cheia (F)" aria-label="Tela Cheia">
                            ${TV_SVG.fullscreen}
                        </button>
                        <button type="button" id="btnCloseGameTV" class="tv-hud-btn tv-hud-close" data-tv-action="close" title="Fechar Game TV (Esc)" aria-label="Fechar Game TV">
                            ${TV_SVG.close}
                        </button>
                    </div>
                </header>

                <div class="tv-max-topbar">
                    <div class="tv-max-title">
                        <span class="tv-live-dot" aria-hidden="true"></span>
                        <span id="tvMaxGameTitle" class="tv-max-game">GAME TV</span>
                    </div>
                    <button type="button" id="btnExitTvFullscreen" class="tv-max-exit-btn" data-tv-action="exit-fullscreen" aria-label="Sair da tela cheia">
                        ${TV_SVG.exitFullscreen}<span>Sair</span>
                    </button>
                </div>

                <div id="tvGalleryHudSlot"></div>

                <div id="tvActionFeedback" class="tv-action-feedback" aria-hidden="true"></div>

                <div id="tvOstLowerThird" class="tv-ost-lower-third" aria-hidden="true">
                    <img id="tvOstCoverImg" class="tv-ost-cover-img" src="${DEFAULT_GAME_COVER_DATA_URI}" alt="" decoding="async">
                    <div class="tv-ost-meta">
                        <span class="tv-ost-kicker">TRILHA SONORA ORIGINAL</span>
                        <span id="tvOstTitle" class="tv-ost-title"></span>
                    </div>
                </div>

                <div id="tvCinemaOsd" class="tv-cinema-osd">
                    <div id="tvProgressBarContainer" class="tv-progress-bar" title="Clique para avançar ou retroceder">
                        <div id="tvProgressFill" class="tv-progress-fill"></div>
                        <span id="tvProgressTime" class="tv-progress-time"></span>
                    </div>

                    <div class="tv-osd-main">
                        <div class="tv-osd-info">
                            <h3 id="tvContextTitle" class="tv-context-title">Sintonizando acervo...</h3>
                            <div id="tvContextMeta" class="tv-context-meta"></div>
                        </div>

                        <div class="tv-transport-bar">
                            <button type="button" class="tv-ctrl-btn" data-tv-action="prev" title="Anterior (←)" aria-label="Vídeo anterior">
                                ${TV_SVG.prev}
                            </button>
                            <button type="button" class="tv-ctrl-btn is-primary" data-tv-action="play-pause" title="Play/Pausar (Espaço ou K)" aria-label="Play ou Pausar">
                                <span id="tvPlayPauseIcon" class="tv-playpause-icon">${TV_SVG.pause}</span>
                            </button>
                            <button type="button" class="tv-ctrl-btn" data-tv-action="next" title="Próximo (→)" aria-label="Próximo vídeo">
                                ${TV_SVG.next}
                            </button>
                            <button type="button" class="tv-ctrl-btn" data-tv-action="mute" title="Som/Mudo (M)" aria-label="Alternar som">
                                <span id="tvMuteIcon" class="tv-mute-icon">${TV_SVG.volOn}</span>
                            </button>
                        </div>

                        <div class="tv-osd-actions">
                            <div id="tvDiscoverySlot" class="tv-discovery-slot"></div>
                            <button type="button" id="btnMobileMute" class="tv-action-btn tv-mobile-mute-btn" data-tv-action="mute" aria-label="Som ou Mudo">
                                <span class="tv-mute-icon">${TV_SVG.volOn}</span><span class="tv-mute-label">Som</span>
                            </button>
                            <button type="button" id="btnTvCaptions" class="tv-action-btn tv-cc-btn" data-tv-action="toggle-captions" title="Legendas em Português (C)" aria-label="Legendas em Português" aria-pressed="false">
                                ${TV_SVG.captions}<span class="tv-cc-label">CC</span>
                            </button>
                            <button type="button" id="btnTvToggleFavorite" class="tv-action-btn tv-fav-btn" data-tv-action="toggle-favorite-current" title="Favoritar na Game TV" aria-label="Favoritar vídeo atual" aria-pressed="false">
                                ${TV_SVG.starOutline}
                            </button>
                            <button type="button" id="btnTvOpenDetail" class="tv-action-btn" data-tv-action="open-detail">
                                ${TV_SVG.info}<span>Ficha</span>
                            </button>
                            <button type="button" id="btnTvQuickPlay" class="tv-action-btn is-success hidden" data-tv-action="quick-play">
                                ${TV_SVG.play}<span>Jogar Agora</span>
                            </button>
                        </div>
                    </div>

                    <div id="tvTickerBar" class="tv-ticker-bar is-hidden">
                        <span class="tv-ticker-badge">VAULT NEWS</span>
                        <div class="tv-ticker-viewport">
                            <div id="tvTickerTrack" class="tv-ticker-track"></div>
                        </div>
                        <button type="button" class="tv-ticker-close" data-tv-action="toggle-ticker" aria-label="Ocultar faixa de notícias" title="Ocultar faixa">
                            ${TV_SVG.close}
                        </button>
                    </div>
                </div>
            </div>

            <div id="tvPipBar" class="tv-pip-bar" title="Arraste para fixar em qualquer canto">
                <span id="tvPipTitle" class="tv-pip-title">GAME TV</span>
                <div class="tv-pip-controls">
                    <button type="button" id="btnPipPrev" class="tv-pip-btn" data-tv-action="prev" aria-label="Vídeo anterior" title="Anterior">
                        ${TV_SVG.prev}
                    </button>
                    <button type="button" id="btnPipPlayPause" class="tv-pip-btn is-primary" data-tv-action="play-pause" aria-label="Play ou Pausar" title="Play/Pausar">
                        <span class="tv-playpause-icon">${TV_SVG.pause}</span>
                    </button>
                    <button type="button" id="btnPipNext" class="tv-pip-btn" data-tv-action="next" aria-label="Próximo vídeo" title="Próximo">
                        ${TV_SVG.next}
                    </button>
                    ${
                        isDocumentPiPSupported()
                            ? `<button type="button" id="btnPipPopout" class="tv-pip-btn tv-pip-doc-btn" data-tv-action="open-doc-pip" aria-label="Destacar janela PiP" title="Destacar janela flutuante">${TV_SVG.pip}</button>`
                            : ''
                    }
                    <button type="button" id="btnPipExpand" class="tv-pip-btn" data-tv-action="toggle-pip" aria-label="Expandir para Cinema" title="Expandir">
                        ${TV_SVG.fullscreen}
                    </button>
                    <button type="button" id="btnPipClose" class="tv-pip-btn" data-tv-action="close" aria-label="Fechar Game TV" title="Fechar">
                        ${TV_SVG.close}
                    </button>
                </div>
            </div>
        </section>

        <div id="tvDrawerBackdrop" class="tv-drawer-backdrop" data-tv-action="close-drawer" aria-hidden="true"></div>

        <aside id="tvGuideDrawer" class="tv-guide-drawer tv-side-rail" aria-label="Guia de Canais e Busca da Game TV" aria-hidden="true" inert>
            <div class="tv-drawer-handle" aria-hidden="true"><span></span></div>
            <div class="tv-drawer-header">
                <div class="tv-drawer-title-group">
                    <span class="tv-drawer-kicker">VAULT STREAMING HUB</span>
                    <strong class="tv-drawer-title">Guia</strong>
                </div>
                <button type="button" id="btnCloseTvDrawer" class="tv-drawer-close-btn" data-tv-action="close-drawer" aria-label="Fechar Guia">
                    ${TV_SVG.close}
                </button>
            </div>

            <div class="tv-search-box">
                <span class="tv-search-icon" aria-hidden="true">${TV_SVG.search}</span>
                <input type="search" id="tvQuickSearchInput" class="tv-search-input" placeholder="Buscar jogo, canal ou formato..." autocomplete="off" aria-label="Buscar jogo, canal ou formato">
                <button type="button" id="btnClearTvSearch" class="tv-search-clear-btn hidden" data-tv-action="clear-search" aria-label="Limpar busca" title="Limpar busca">
                    ${TV_SVG.xSmall}
                </button>
            </div>
            <div id="tvQuickSearchResults" class="tv-quick-search-results hidden" role="region" aria-label="Resultados da busca rápida"></div>

            <div id="tvRailTabs" class="tv-rail-tabs" role="tablist">
                ${RAIL_TABS.map(
                    (t) => `
                    <button type="button" class="tv-rail-tab ${t.key === 'channels' ? 'is-active' : ''}" role="tab" aria-selected="${t.key === 'channels' ? 'true' : 'false'}" data-tv-action="switch-tab" data-tv-tab="${t.key}">
                        <span>${t.label}</span>
                    </button>
                `,
                ).join('')}
            </div>
            <div id="tvRailBody" class="tv-rail-body" role="tabpanel"></div>

            <footer class="tv-drawer-footer">
                <span class="tv-drawer-footer-hint">Atalhos: G Guia · / Busca · C Legendas · P PiP</span>
                <button type="button" id="btnToggleTickerDrawer" class="tv-drawer-toggle-btn" data-tv-action="toggle-ticker" aria-pressed="false" title="Exibir faixa VAULT NEWS">
                    <span>Ticker</span>
                </button>
            </footer>
        </aside>

        <div class="tv-max-controls">
            <button type="button" class="tv-max-ctrl-btn" data-tv-action="prev" aria-label="Anterior">
                ${TV_SVG.prev}<span>Anterior</span>
            </button>
            <button type="button" class="tv-max-ctrl-btn is-primary" data-tv-action="play-pause" aria-label="Play ou Pausar">
                <span class="tv-playpause-icon">${TV_SVG.pause}</span><span class="tv-playpause-label">Pausar</span>
            </button>
            <button type="button" class="tv-max-ctrl-btn" data-tv-action="next" aria-label="Próximo">
                ${TV_SVG.next}<span>Próximo</span>
            </button>
            <button type="button" class="tv-max-ctrl-btn" data-tv-action="mute" aria-label="Som ou Mudo">
                <span class="tv-mute-icon">${TV_SVG.volOn}</span><span class="tv-mute-label">Som</span>
            </button>
        </div>

        <nav class="tv-mobile-bottom-bar" aria-label="Controles rápidos Game TV">
            <button type="button" class="tv-mobile-ctrl-btn" data-tv-action="prev" aria-label="Anterior">
                ${TV_SVG.prev}<span>Anterior</span>
            </button>
            <button type="button" class="tv-mobile-ctrl-btn is-primary" data-tv-action="play-pause" aria-label="Play ou Pausar">
                <span class="tv-playpause-icon">${TV_SVG.pause}</span><span class="tv-playpause-label">Pausar</span>
            </button>
            <button type="button" class="tv-mobile-ctrl-btn" data-tv-action="next" aria-label="Próximo">
                ${TV_SVG.next}<span>Próximo</span>
            </button>
            <button type="button" id="tvMobileRadioBtn" class="tv-mobile-ctrl-btn" data-tv-action="toggle-radio" aria-label="Modo Rádio">
                ${TV_SVG.radio}<span>Rádio</span>
            </button>
            <button type="button" id="tvMobileChannelsBtn" class="tv-mobile-ctrl-btn" data-tv-action="focus-channels" aria-label="Guia e Canais">
                ${TV_SVG.guide}<span>Guia</span>
            </button>
        </nav>
    </div>
`

const resolveChannelCoverUrl = (sched) => {
    const rawGameImg = sched?.nowGame?.image_url || sched?.nextGame?.image_url || ''
    if (rawGameImg) return sanitizeUrl(rawGameImg, DEFAULT_GAME_COVER_DATA_URI)
    return DEFAULT_GAME_COVER_DATA_URI
}

const renderChannelRow = ([chKey, meta]) => {
    const isActive = tvState.currentTVChannel === chKey
    const sched = tvState.epgSchedule[chKey] || {}
    const isDisc = Boolean(meta.isDiscovery)
    const isHydrating = isDisc && !sched.nowGame && Boolean(tvState.discoveryHydrating)
    const cover = escapeHtml(resolveChannelCoverUrl(sched))
    const nowTitle = sched.nowGame
        ? escapeHtml(sched.nowGame.title)
        : isHydrating
          ? 'Buscando recomendações...'
          : isDisc
            ? escapeHtml(meta.desc)
            : 'Sintonização Automática'
    const nextTitle = sched.nextGame
        ? escapeHtml(sched.nextGame.title)
        : isHydrating
          ? 'Carregando fila...'
          : isDisc
            ? 'Clique para sintonizar'
            : 'Sorteio do Cofre'
    const badgeHtml = isActive
        ? '<span class="epg-tag-live">● NO AR</span>'
        : isDisc
          ? '<span class="epg-tag-discovery">DESCOBERTA</span>'
          : ''
    const thumbContentHtml = isHydrating
        ? '<div class="epg-thumb-skeleton" aria-hidden="true"></div>'
        : `<img class="epg-card-thumb" src="${DEFAULT_GAME_COVER_DATA_URI}" data-safe-src="${cover}" alt="" loading="lazy" decoding="async">`

    return `
        <button type="button" class="epg-channel-row ${isActive ? 'active' : ''} ${isDisc ? 'is-discovery' : ''} ${isHydrating ? 'is-hydrating' : ''}" data-tv-action="set-channel" data-tv-channel="${chKey}">
            <div class="epg-thumb-wrap">
                ${thumbContentHtml}
                ${isActive ? '<span class="epg-thumb-live-dot" aria-hidden="true"></span>' : ''}
            </div>
            <div class="epg-card-content">
                <div class="epg-row-top">
                    <span class="epg-ch-name">
                        <span class="epg-ch-num">${meta.num}</span>
                        ${escapeHtml(meta.label)}
                    </span>
                    ${badgeHtml}
                </div>
                <div class="epg-now ${isHydrating ? 'is-skeleton-text' : ''}" title="${nowTitle}">${nowTitle}</div>
                <div class="epg-next">A seguir: ${nextTitle}</div>
            </div>
        </button>
    `
}

const renderFavoritesModeHtml = (favs) => {
    const headerHtml = `
        <div class="tv-favorites-head-cta">
            <div class="tv-section-label"><span>Favoritos salvos</span><span>${favs.length}</span></div>
            <button type="button" id="btnTvMarathonFavorites" class="tv-favorites-cta-btn" data-tv-action="marathon-favorites" ${favs.length === 0 ? 'disabled' : ''}>
                ${TV_SVG.play}<span>Maratonar Favoritos</span>
            </button>
        </div>
    `
    if (favs.length === 0) {
        return `
            ${headerHtml}
            <div class="tv-rail-empty">Nenhum favorito salvo ainda. Toque em ★ durante qualquer vídeo para montar sua maratona.</div>
        `
    }

    const cardsHtml = favs
        .map((fav, fIdx) => {
            const chain = fav.videoId
                ? buildYouTubeThumbnailFallbackChain(fav.videoId, fav.coverUrl, '')
                : fav.coverUrl
                  ? [fav.coverUrl]
                  : []
            const primaryThumb = escapeHtml(sanitizeUrl(chain[0] || fav.coverUrl, DEFAULT_GAME_COVER_DATA_URI))
            const fallbackAttr = escapeHtml(chain.slice(1).join('|'))
            const label = fav.videoTitle || fav.gameTitle || 'Favorito'
            const sub = [
                fav.channel || (fav.gameTitle !== label ? fav.gameTitle : fav.platform),
                fav.format,
                fav.duration,
            ]
                .filter(Boolean)
                .join(' • ')
            return `
            <div class="tv-queue-item tv-fav-card">
                <button type="button" class="tv-queue-main" data-tv-action="play-favorite" data-tv-fav-index="${fIdx}">
                    <div class="tv-video-thumb-wrap is-compact">
                        <img class="tv-queue-thumb is-wide" src="${DEFAULT_GAME_COVER_DATA_URI}" data-safe-src="${primaryThumb}" data-fallback-chain="${fallbackAttr}" alt="" loading="lazy" decoding="async">
                        ${fav.duration ? `<span class="tv-video-duration">${escapeHtml(fav.duration)}</span>` : ''}
                    </div>
                    <div class="tv-queue-body">
                        <span class="tv-queue-title">${escapeHtml(label)}</span>
                        <span class="tv-queue-sub">${escapeHtml(sub)}</span>
                    </div>
                </button>
                <button type="button" class="tv-mini-icon-btn is-active" data-tv-action="unfav-favorite" data-tv-fav-index="${fIdx}" aria-label="Remover favorito" aria-pressed="true" title="Remover dos favoritos">${TV_SVG.starFilled}</button>
            </div>
        `
        })
        .join('')

    return `
        ${headerHtml}
        <div id="tvFavoritesList" class="tv-upnext-list tv-favorites-list">${cardsHtml}</div>
    `
}

const renderChannelsTabHtml = () => {
    const state = appStore.get()
    const isShared = Boolean(state.isSharedMode)
    const allUserGames =
        Array.isArray(state.allGamesStats) && state.allGamesStats.length > 0 ? state.allGamesStats : state.games || []
    const dims = extractTVFilterDimensions(allUserGames)
    const favs = getFavorites()
    const activeMode =
        isShared && tvState.channelsMode === 'favorites' ? 'vault' : tvState.channelsMode || 'vault'

    const modeButtons = [
        { key: 'vault', label: `Meu Cofre (${Object.keys(TV_CHANNELS).length})` },
        { key: 'discover', label: `Descobrir (${Object.keys(DISCOVERY_CHANNELS).length})` },
        ...(!isShared ? [{ key: 'favorites', label: `★ Favoritos (${favs.length})` }] : []),
    ]

    const modeSwitchHtml = `
        <div id="tvChannelsModeSwitch" class="tv-channels-mode-switch" role="tablist" aria-label="Seção de canais">
            ${modeButtons
                .map(
                    (m) => `
                <button type="button" class="tv-mode-seg-btn ${activeMode === m.key ? 'is-active' : ''}" role="tab" aria-selected="${activeMode === m.key ? 'true' : 'false'}" data-tv-action="set-channels-mode" data-tv-channel-mode="${m.key}">
                    ${escapeHtml(m.label)}
                </button>
            `,
                )
                .join('')}
        </div>
    `

    if (activeMode === 'favorites') {
        return `${modeSwitchHtml}${renderFavoritesModeHtml(favs)}`
    }

    const isDiscoverMode = activeMode === 'discover'
    const platformList = isDiscoverMode
        ? Array.from(new Set([...TV_DISCOVERY_PLATFORMS, ...dims.platforms])).sort((a, b) =>
              a.localeCompare(b, 'pt-BR'),
          )
        : dims.platforms
    const genreList = isDiscoverMode
        ? Array.from(new Set([...TV_DISCOVERY_GENRES, ...dims.genres])).sort((a, b) =>
              a.localeCompare(b, 'pt-BR'),
          )
        : dims.genres
    const defaultPlatformLabel = isDiscoverMode ? 'Minhas Plataformas' : 'Todas Plataformas'

    const hasDimFilter = tvState.platformFilter !== 'all' || tvState.genreFilter !== 'all'
    const platformOptions = [
        `<option value="all"${tvState.platformFilter === 'all' ? ' selected' : ''}>${defaultPlatformLabel}</option>`,
        ...platformList.map(
            (p) =>
                `<option value="${escapeHtml(p)}"${tvState.platformFilter === p ? ' selected' : ''}>${escapeHtml(p)}</option>`,
        ),
    ].join('')
    const genreOptions = [
        `<option value="all"${tvState.genreFilter === 'all' ? ' selected' : ''}>Todos Gêneros</option>`,
        ...genreList.map(
            (g) =>
                `<option value="${escapeHtml(g)}"${tvState.genreFilter === g ? ' selected' : ''}>${escapeHtml(g)}</option>`,
        ),
    ].join('')

    const sharedFilterBarHtml = `
        <div class="tv-zapping-bar">
            <select id="tvFilterPlatform" class="tv-zapping-select" data-tv-filter="platform" aria-label="Filtrar por plataforma">${platformOptions}</select>
            <select id="tvFilterGenre" class="tv-zapping-select" data-tv-filter="genre" aria-label="Filtrar por gênero">${genreOptions}</select>
            ${
                hasDimFilter
                    ? `<button type="button" id="btnClearTvDimensions" class="tv-zapping-clear" data-tv-action="clear-dimensions" aria-label="Limpar filtros" title="Limpar filtros">${TV_SVG.xSmall}</button>`
                    : ''
            }
        </div>
    `

    if (isDiscoverMode) {
        const discoveryFormatHtml = DISCOVERY_FORMAT_FILTERS.map((f) => {
            const isActive = (tvState.discoveryFormat || 'mix') === f.key
            return `
            <button type="button" class="tv-discovery-format-chip ${isActive ? 'is-active' : ''}" data-tv-action="set-discovery-format" data-discovery-format="${f.key}" aria-pressed="${isActive ? 'true' : 'false'}">
                ${escapeHtml(f.label)}
            </button>
        `
        }).join('')
        const discoveryRowsHtml = Object.entries(DISCOVERY_CHANNELS).map(renderChannelRow).join('')
        return `
            ${modeSwitchHtml}
            ${sharedFilterBarHtml}
            <div id="tvDiscoveryFormatChips" class="tv-discovery-format-row" role="group" aria-label="Formato dos canais de descoberta">${discoveryFormatHtml}</div>
            <div id="tvEPGDiscoveryList" class="tv-epg-list">${discoveryRowsHtml}</div>
        `
    }

    const scopeHtml = SCOPE_CHIPS.map(
        (s) => `
        <button type="button" class="tv-scope-chip ${tvState.currentTVScope === s.key ? 'active' : ''}" data-tv-action="set-scope" data-tv-scope="${s.key}">
            ${s.label}
        </button>
    `,
    ).join('')
    const vaultRowsHtml = Object.entries(TV_CHANNELS).map(renderChannelRow).join('')

    return `
        ${modeSwitchHtml}
        ${sharedFilterBarHtml}
        <div class="tv-scope-row">${scopeHtml}</div>
        <div id="tvEPGChannelList" class="tv-epg-list">${vaultRowsHtml}</div>
    `
}

const renderUpNextTabHtml = () => {
    const isShared = Boolean(appStore.get().isSharedMode)
    const isDisc = isDiscoveryChannel(tvState.currentTVChannel)
    const rawPool = getActiveChannelPool(tvState.currentTVChannel)
    const pool = rawPool.filter(
        (g) => !tvState.skippedQueueKeys.has(normalizeGameTitleKey(g?.title || g?.name || '')),
    )
    const effectivePool = pool.length > 0 ? pool : rawPool
    const currentGame = tvState.currentActiveResult?.game || null

    let queue
    const activeBag = ensureShuffleBagForChannel(tvState.currentTVChannel, effectivePool)
    if (Array.isArray(tvState.customQueueOrder) && tvState.customQueueOrder.length > 0) {
        const currentKey = currentGame?.title ? normalizeGameTitleKey(currentGame.title) : ''
        queue = tvState.customQueueOrder.filter(
            (g) =>
                g?.title &&
                normalizeGameTitleKey(g.title) !== currentKey &&
                !tvState.skippedQueueKeys.has(normalizeGameTitleKey(g.title)),
        )
        if (queue.length === 0) {
            queue = buildUpNextQueue(effectivePool, currentGame, {
                recentTitles: tvState.recentGameTitles,
                cooldownStore: tvState.cooldown,
                shuffleBag: activeBag,
                limit: 6,
            })
        }
    } else {
        queue = buildUpNextQueue(effectivePool, currentGame, {
            recentTitles: tvState.recentGameTitles,
            cooldownStore: tvState.cooldown,
            shuffleBag: activeBag,
            limit: 6,
        })
    }
    tvState.upNextGames = queue

    if (queue.length === 0) {
        return isDisc
            ? '<div class="tv-rail-empty">Sintonizando descobertas inéditas fora das suas listas...</div>'
            : '<div class="tv-rail-empty">Adicione mais jogos à coleção para montar a fila A Seguir.</div>'
    }

    const favs = getFavorites()
    const itemsHtml = queue
        .map((game, idx) => {
            const safeTitle = escapeHtml(game.title || 'Sem título')
            const safePlat = escapeHtml(game.targetPlatform || game.platform || 'Vault')
            const safeStatus = escapeHtml(isDisc ? 'Descoberta' : game.status || 'Coleção')
            const metaText = game.metacritic ? ` • META ${escapeHtml(game.metacritic)}` : ''
            const cover = escapeHtml(sanitizeUrl(game.image_url, DEFAULT_GAME_COVER_DATA_URI))
            const favKey = buildTVFavoriteKey({ gameTitle: game.title })
            const favored = isTVFavorite(favs, favKey)
            const fmtChips = UPNEXT_QUICK_FORMATS.map(
                (f) => `
                <button type="button" class="tv-queue-fmt-chip" data-tv-action="play-upnext-format" data-tv-game-index="${idx}" data-tv-format="${f.key}">
                    ${f.label}
                </button>
            `,
            ).join('')

            return `
            <div class="tv-queue-item tv-upnext-card">
                <button type="button" class="tv-queue-main" data-tv-action="play-upnext" data-tv-game-index="${idx}">
                    <img class="tv-queue-thumb is-wide" src="${DEFAULT_GAME_COVER_DATA_URI}" data-safe-src="${cover}" alt="" loading="lazy" decoding="async">
                    <div class="tv-queue-body">
                        <span class="tv-queue-title">${safeTitle}</span>
                        <span class="tv-queue-sub">${safePlat} • ${safeStatus}${metaText}</span>
                    </div>
                </button>
                <div class="tv-queue-actions-bar">
                    <div class="tv-queue-fmt-group">${fmtChips}</div>
                    <div class="tv-queue-icon-group">
                        ${
                            !isShared
                                ? `<button type="button" class="tv-mini-icon-btn ${favored ? 'is-active' : ''}" data-tv-action="fav-upnext" data-tv-game-index="${idx}" aria-label="Favoritar ${safeTitle}" aria-pressed="${favored ? 'true' : 'false'}" title="Favoritar">${favored ? TV_SVG.starFilled : TV_SVG.starOutline}</button>`
                                : ''
                        }
                        <button type="button" class="tv-mini-icon-btn" data-tv-action="skip-upnext" data-tv-game-index="${idx}" aria-label="Pular ${safeTitle}" title="Remover da fila">
                            ${TV_SVG.xSmall}
                        </button>
                    </div>
                </div>
            </div>
        `
        })
        .join('')

    return `
        <div class="tv-section-head-row">
            <div class="tv-section-label"><span>${isDisc ? 'Próximas Descobertas' : 'Próximos do Acervo'}</span><span>${queue.length}</span></div>
            <button type="button" id="btnTvShuffleQueue" class="tv-inline-tool-btn" data-tv-action="shuffle-queue" title="Embaralhar fila A Seguir">
                ${TV_SVG.shuffle}<span>Embaralhar</span>
            </button>
        </div>
        <div id="tvUpNextList" class="tv-upnext-list">${itemsHtml}</div>
    `
}

const renderVideosTabHtml = () => {
    const isShared = Boolean(appStore.get().isSharedMode)
    const activeResult = tvState.currentActiveResult
    const game = activeResult?.game
    if (!game) {
        return '<div class="tv-rail-empty">Aguardando sintonização de um jogo para listar vídeos.</div>'
    }

    const activeFmt = activeResult.format
    const playlist = isVideoPlaylistActive() ? tvState.videoPlaylist : null
    const playlistBannerHtml = playlist
        ? `
        <div id="tvPlaylistBanner" class="tv-playlist-banner">
            <div class="tv-playlist-banner-info">
                <span class="tv-playlist-kicker">Tocando Playlist</span>
                <span class="tv-playlist-sub">${escapeHtml(FORMAT_LABELS[playlist.format] || playlist.format)} (${playlist.index + 1} / ${playlist.videoIds.length})</span>
            </div>
            <button type="button" id="btnExitPlaylistRail" class="tv-playlist-exit-btn" data-tv-action="exit-playlist">
                ${TV_SVG.rotateLeft}<span>Voltar ao Canal</span>
            </button>
        </div>
    `
        : ''

    const formatBtns = FORMAT_MODES.map(
        (m) => `
        <button type="button" class="tv-format-pill ${activeFmt === m.key ? 'active' : ''}" data-tv-action="play-format" data-tv-format="${m.key}">
            ${m.label}
        </button>
    `,
    ).join('')

    const candidateIds = playlist
        ? playlist.videoIds
        : Array.isArray(activeResult.candidateIds)
          ? activeResult.candidateIds
          : []
    const failedSet = new Set(Array.isArray(playlist?.failedIds) ? playlist.failedIds : [])
    const favs = getFavorites()

    const candidatesHtml =
        candidateIds.length > 0
            ? candidateIds
                  .slice(0, 10)
                  .map((vid, idx) => {
                      const isPlaying = activeResult.id === vid
                      const isFailed = failedSet.has(vid)
                      const isSeen = tvState.playedMediaSignatures.has(`yt:${vid}`)
                      const stateLabel = isPlaying
                          ? '● No Ar'
                          : isFailed
                            ? '× Indisponível'
                            : isSeen
                              ? '✓ Visto'
                              : 'Novo'
                      const meta = resolveVideoMetadataById(vid, tvState.videoMetaMap, game.title, idx)
                      const thumbChain = buildYouTubeThumbnailFallbackChain(vid, game.image_url, '')
                      const primaryThumb = escapeHtml(thumbChain[0] || meta.thumbnail)
                      const fallbackAttr = escapeHtml(thumbChain.slice(1).join('|'))
                      const favKey = buildTVFavoriteKey({ videoId: vid })
                      const favored = isTVFavorite(favs, favKey)
                      return `
                      <div class="tv-queue-item tv-video-card ${isPlaying ? 'is-active' : ''}" aria-current="${isPlaying ? 'true' : 'false'}">
                          <button type="button" class="tv-video-card-main" data-tv-action="play-candidate" data-tv-video-id="${escapeHtml(vid)}">
                              <div class="tv-video-thumb-wrap">
                                  <img class="tv-video-thumb" src="${DEFAULT_GAME_COVER_DATA_URI}" data-safe-src="${primaryThumb}" data-fallback-chain="${fallbackAttr}" alt="" loading="lazy" decoding="async">
                                  ${meta.duration ? `<span class="tv-video-duration">${escapeHtml(meta.duration)}</span>` : ''}
                              </div>
                              <div class="tv-queue-body">
                                  <span class="tv-video-title">${escapeHtml(meta.title)}</span>
                                  <span class="tv-video-meta">${escapeHtml(meta.channel)} • ${stateLabel}</span>
                              </div>
                          </button>
                          ${
                              !isShared
                                  ? `<button type="button" class="tv-mini-icon-btn tv-video-fav-btn ${favored ? 'is-active' : ''}" data-tv-action="fav-candidate" data-tv-video-id="${escapeHtml(vid)}" aria-label="Favoritar vídeo" aria-pressed="${favored ? 'true' : 'false'}" title="Favoritar vídeo">${favored ? TV_SVG.starFilled : TV_SVG.starOutline}</button>`
                                  : ''
                          }
                      </div>
                  `
                  })
                  .join('')
            : '<div class="tv-rail-empty">Escolha um formato acima para buscar vídeos deste jogo.</div>'

    return `
        ${playlistBannerHtml}
        <div class="tv-section-label"><span>Formato para ${escapeHtml(game.title)}</span></div>
        <div class="tv-format-strip">${formatBtns}</div>
        <div class="tv-section-label"><span>Opções disponíveis</span><span>${candidateIds.length}</span></div>
        <div id="tvVideosCandidateList" class="tv-videos-list">${candidatesHtml}</div>
    `
}

const renderHistoryTabHtml = () => {
    const isShared = Boolean(appStore.get().isSharedMode)
    const items = getHistoryItems()
    if (items.length === 0) {
        return '<div class="tv-rail-empty">Nenhum vídeo reproduzido nesta sessão ainda.</div>'
    }

    const activeCursor = tvState.history.cursor
    const favs = getFavorites()
    const listHtml = [...items]
        .reverse()
        .map((item, revIdx) => {
            const realIdx = items.length - 1 - revIdx
            const isCurrent = realIdx === activeCursor
            const chMeta = ALL_TV_CHANNELS[item.channelKey] || null
            const meta =
                item.type === 'youtube' && item.id
                    ? resolveVideoMetadataById(item.id, tvState.videoMetaMap, item.game?.title || '', 0)
                    : null
            const thumbChain =
                item.type === 'youtube' && item.id
                    ? buildYouTubeThumbnailFallbackChain(item.id, item.game?.image_url, '')
                    : item.game?.image_url
                      ? [item.game.image_url]
                      : []
            const thumb = escapeHtml(
                sanitizeUrl(thumbChain[0] || meta?.thumbnail || item.game?.image_url, DEFAULT_GAME_COVER_DATA_URI),
            )
            const fallbackAttr = escapeHtml(thumbChain.slice(1).join('|'))
            const displayTitle = item.videoTitle || (meta?.hasRealTitle ? meta.title : '') || item.game?.title || 'Sem título'
            const subParts = [
                chMeta?.num || '',
                item.game?.title && item.game.title !== displayTitle ? item.game.title : item.format || 'TRAILER',
                item.videoDuration || meta?.duration || '',
                isCurrent ? '● ATUAL' : '',
            ].filter(Boolean)
            const favKey = buildTVFavoriteKey({ videoId: item.type === 'youtube' ? item.id : '', gameTitle: item.game?.title })
            const favored = isTVFavorite(favs, favKey)

            return `
            <div class="tv-queue-item tv-history-card ${isCurrent ? 'is-active' : ''}">
                <button type="button" class="tv-queue-main" data-tv-action="play-history" data-tv-history-index="${realIdx}">
                    <div class="tv-video-thumb-wrap is-compact">
                        <img class="tv-queue-thumb is-wide" src="${DEFAULT_GAME_COVER_DATA_URI}" data-safe-src="${thumb}" data-fallback-chain="${fallbackAttr}" alt="" loading="lazy" decoding="async">
                        ${item.videoDuration || meta?.duration ? `<span class="tv-video-duration">${escapeHtml(item.videoDuration || meta.duration)}</span>` : ''}
                    </div>
                    <div class="tv-queue-body">
                        <span class="tv-queue-title">${escapeHtml(displayTitle)}</span>
                        <span class="tv-queue-sub">${escapeHtml(subParts.join(' • '))}</span>
                    </div>
                </button>
                ${
                    !isShared
                        ? `<button type="button" class="tv-mini-icon-btn ${favored ? 'is-active' : ''}" data-tv-action="fav-history" data-tv-history-index="${realIdx}" aria-label="Favoritar item" aria-pressed="${favored ? 'true' : 'false'}" title="Favoritar">${favored ? TV_SVG.starFilled : TV_SVG.starOutline}</button>`
                        : ''
                }
            </div>
        `
        })
        .join('')

    return `
        <div class="tv-section-head-row">
            <div class="tv-section-label"><span>Histórico</span><span>${items.length}</span></div>
            <button type="button" id="btnClearTvHistory" class="tv-inline-tool-btn" data-tv-action="clear-history" title="Limpar histórico da TV">
                ${TV_SVG.trash}<span>Limpar</span>
            </button>
        </div>
        <div id="tvHistoryList" class="tv-history-list">${listHtml}</div>
    `
}

export const mountTVShell = (callbacks) => {
    const existing = document.getElementById('gameTVModal')
    if (existing) existing.remove()

    const overlay = document.createElement('div')
    overlay.id = 'gameTVModal'
    overlay.className = 'tv-hub-overlay'
    overlay.dataset.pipCorner = normalizePipCorner(tvState.pipCorner)
    overlay.setAttribute('role', 'dialog')
    overlay.setAttribute('aria-modal', 'true')
    overlay.setAttribute('aria-label', 'Game TV')
    overlay.innerHTML = buildShellTemplate()
    document.body.appendChild(overlay)
    document.body.style.overflow = 'hidden'

    const stageEl = overlay.querySelector('#tvVideoStage')
    const topbarEl = overlay.querySelector('#tvCinemaTopbar')
    const osdEl = overlay.querySelector('#tvCinemaOsd')
    const pipBarEl = overlay.querySelector('#tvPipBar')
    const drawerEl = overlay.querySelector('#tvGuideDrawer')
    const searchInput = overlay.querySelector('#tvQuickSearchInput')
    const clearSearchBtn = overlay.querySelector('#btnClearTvSearch')
    const searchResultsEl = overlay.querySelector('#tvQuickSearchResults')

    let currentSearchGames = []

    const detachDrag = attachDraggablePip({
        containerEl: overlay,
        handleEl: pipBarEl,
        isSharedMode: () => Boolean(appStore.get().isSharedMode),
        onCornerChange: (corner) => {
            tvState.pipCorner = corner
        },
    })

    const closeDismissPopover = () => {
        const pop = overlay.querySelector('#tvDismissPopover')
        if (!pop || pop.classList.contains('hidden')) return false
        pop.classList.add('hidden')
        const trigger = overlay.querySelector('#btnTvDismissDiscovery')
        trigger?.setAttribute('aria-expanded', 'false')
        return true
    }

    const toggleDismissPopover = () => {
        const pop = overlay.querySelector('#tvDismissPopover')
        const trigger = overlay.querySelector('#btnTvDismissDiscovery')
        if (!pop) return
        const nextOpen = pop.classList.contains('hidden')
        pop.classList.toggle('hidden', !nextOpen)
        trigger?.setAttribute('aria-expanded', nextOpen ? 'true' : 'false')
    }

    const scheduleHudAutoHide = () => {
        clearNamedTimer('hudIdleTimeout')
        const canHide = shouldAutoHideTVHud({
            isPlaying: Boolean(tvState.currentActiveResult),
            isPaused: Boolean(tvState.isTVPaused),
            isDrawerOpen: Boolean(tvState.isDrawerOpen),
            isRadioMode: Boolean(tvState.isRadioMode),
            isPipMode: Boolean(tvState.isPiPMode),
            isPointerOverControls: Boolean(tvState.isPointerOverControls),
            isSearchFocused: Boolean(tvState.isSearchFocused),
        })
        if (!canHide) {
            overlay.classList.remove('is-hud-idle')
            return
        }
        registerTimeout(
            () => {
                const stillCanHide = shouldAutoHideTVHud({
                    isPlaying: Boolean(tvState.currentActiveResult),
                    isPaused: Boolean(tvState.isTVPaused),
                    isDrawerOpen: Boolean(tvState.isDrawerOpen),
                    isRadioMode: Boolean(tvState.isRadioMode),
                    isPipMode: Boolean(tvState.isPiPMode),
                    isPointerOverControls: Boolean(tvState.isPointerOverControls),
                    isSearchFocused: Boolean(tvState.isSearchFocused),
                })
                if (stillCanHide) overlay.classList.add('is-hud-idle')
            },
            HUD_AUTOHIDE_MS,
            'hudIdleTimeout',
        )
    }

    const wakeHud = () => {
        overlay.classList.remove('is-hud-idle')
        scheduleHudAutoHide()
    }

    ;[topbarEl, osdEl].forEach((bar) => {
        if (!bar) return
        bar.addEventListener('pointerenter', () => {
            tvState.isPointerOverControls = true
            overlay.classList.remove('is-hud-idle')
            clearNamedTimer('hudIdleTimeout')
        })
        bar.addEventListener('pointerleave', () => {
            tvState.isPointerOverControls = false
            scheduleHudAutoHide()
        })
    })

    if (stageEl) {
        stageEl.addEventListener('pointermove', wakeHud)
        stageEl.addEventListener('pointerdown', wakeHud)
        stageEl.addEventListener('focusin', wakeHud)
    }

    const clickShield = overlay.querySelector('#tvClickShield')
    if (clickShield) {
        clickShield.addEventListener('click', () => {
            wakeHud()
            callbacks.onTogglePlayPause()
        })
        clickShield.addEventListener('dblclick', () => {
            callbacks.onToggleFullscreen()
        })
    }

    const progressBar = overlay.querySelector('#tvProgressBarContainer')
    if (progressBar) {
        progressBar.addEventListener('click', (e) => callbacks.onSeekProgress(e))
    }

    const renderQuickSearch = (rawQuery) => {
        if (!searchResultsEl) return
        tvState.quickSearchQuery = String(rawQuery || '')
        const clean = tvState.quickSearchQuery.trim()
        clearSearchBtn?.classList.toggle('hidden', !clean)

        if (!clean) {
            currentSearchGames = []
            searchResultsEl.innerHTML = ''
            searchResultsEl.classList.add('hidden')
            drawerEl?.classList.remove('is-search-active')
            return
        }

        drawerEl?.classList.add('is-search-active')
        const pool = getFilteredPool()
        const { channels, games } = searchTVGuide(clean, {
            games: pool,
            channels: TV_CHANNELS,
            discoveryChannels: DISCOVERY_CHANNELS,
            maxGames: 12,
        })
        currentSearchGames = games
        searchResultsEl.classList.remove('hidden')

        if (channels.length === 0 && games.length === 0) {
            searchResultsEl.innerHTML =
                '<div class="tv-search-empty">Nenhum canal ou jogo encontrado para essa busca.</div>'
            return
        }

        const channelsSectionHtml =
            channels.length > 0
                ? `
                <div class="tv-section-label"><span>Canais</span><span>${channels.length}</span></div>
                <div class="tv-search-channels-list">
                    ${channels
                        .map((ch) => {
                            const sched = tvState.epgSchedule[ch.key] || {}
                            const cover = escapeHtml(resolveChannelCoverUrl(sched))
                            return `
                            <button type="button" class="tv-search-channel-row" data-tv-action="quick-search-channel" data-tv-channel="${escapeHtml(ch.key)}">
                                <img class="tv-queue-thumb is-wide" src="${DEFAULT_GAME_COVER_DATA_URI}" data-safe-src="${cover}" alt="" loading="lazy" decoding="async">
                                <div class="tv-queue-body">
                                    <span class="tv-queue-title">${escapeHtml(ch.num)} • ${escapeHtml(ch.label)}</span>
                                    <span class="tv-queue-sub">${escapeHtml(ch.desc)}</span>
                                </div>
                                <span class="tv-queue-play-icon" aria-hidden="true">${TV_SVG.play}</span>
                            </button>
                        `
                        })
                        .join('')}
                </div>
            `
                : ''

        const gamesSectionHtml =
            games.length > 0
                ? `
                <div class="tv-section-label"><span>Na sua coleção</span><span>${games.length}</span></div>
                <div class="tv-search-games-list">
                    ${games
                        .map((game, idx) => {
                            const safeTitle = escapeHtml(game.title || 'Sem título')
                            const safePlat = escapeHtml(game.platform || 'Vault')
                            const cover = escapeHtml(sanitizeUrl(game.image_url, DEFAULT_GAME_COVER_DATA_URI))
                            const fmtChips = QUICK_SEARCH_FORMATS.map(
                                (f) => `
                                <button type="button" class="tv-search-fmt-btn" data-tv-action="quick-search-format" data-search-index="${idx}" data-tv-format="${f.key}">
                                    ${f.label}
                                </button>
                            `,
                            ).join('')
                            return `
                            <div class="tv-search-result-row">
                                <button type="button" class="tv-search-result-main" data-tv-action="quick-search-play" data-search-index="${idx}">
                                    <img class="tv-queue-thumb is-wide" src="${DEFAULT_GAME_COVER_DATA_URI}" data-safe-src="${cover}" alt="" loading="lazy" decoding="async">
                                    <div class="tv-queue-body">
                                        <span class="tv-queue-title">${safeTitle}</span>
                                        <span class="tv-queue-sub">${safePlat}</span>
                                    </div>
                                    <span class="tv-queue-play-icon" aria-hidden="true">${TV_SVG.play}</span>
                                </button>
                                <div class="tv-search-fmt-row">${fmtChips}</div>
                            </div>
                        `
                        })
                        .join('')}
                </div>
            `
                : ''

        searchResultsEl.innerHTML = `${channelsSectionHtml}${gamesSectionHtml}`
        hydrateSafeThumbs(searchResultsEl)
    }

    if (searchInput) {
        searchInput.addEventListener('input', (e) => renderQuickSearch(e.target.value))
        searchInput.addEventListener('focus', () => {
            tvState.isSearchFocused = true
            overlay.classList.remove('is-hud-idle')
            clearNamedTimer('hudIdleTimeout')
        })
        searchInput.addEventListener('blur', () => {
            tvState.isSearchFocused = false
            scheduleHudAutoHide()
        })
    }

    // Delegação para selects de Zapping Plataforma/Gênero
    overlay.addEventListener('change', (e) => {
        const sel = e.target.closest('[data-tv-filter]')
        if (!sel || !overlay.contains(sel)) return
        wakeHud()
        if (sel.dataset.tvFilter === 'platform') callbacks.onSetPlatformFilter?.(sel.value)
        else if (sel.dataset.tvFilter === 'genre') callbacks.onSetGenreFilter?.(sel.value)
    })

    // Delegação única de cliques para 100% dos controles da Game TV
    overlay.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-tv-action]')
        if (!btn || !overlay.contains(btn)) {
            if (!e.target.closest('#tvDismissPopover')) closeDismissPopover()
            return
        }

        wakeHud()
        const action = btn.dataset.tvAction
        if (action !== 'dismiss-discovery' && action !== 'dismiss-discovery-mode') {
            closeDismissPopover()
        }
        if (action === 'close') callbacks.onClose()
        else if (action === 'toggle-pip') callbacks.onTogglePiP(undefined, { fromUserGesture: true })
        else if (action === 'open-doc-pip') callbacks.onOpenDocPiP?.()
        else if (action === 'toggle-rail') callbacks.onToggleDrawer()
        else if (action === 'close-drawer') callbacks.onToggleDrawer(false)
        else if (action === 'toggle-radio') callbacks.onToggleRadioMode()
        else if (action === 'toggle-fullscreen') callbacks.onToggleFullscreen()
        else if (action === 'exit-fullscreen') callbacks.onToggleFullscreen(false)
        else if (action === 'prev') callbacks.onPrev()
        else if (action === 'next') callbacks.onNext()
        else if (action === 'play-pause') callbacks.onTogglePlayPause()
        else if (action === 'mute') callbacks.onToggleMute()
        else if (action === 'toggle-captions') callbacks.onToggleCaptions?.()
        else if (action === 'open-detail') callbacks.onOpenDetail()
        else if (action === 'quick-play') callbacks.onQuickPlay()
        else if (action === 'toggle-ticker') callbacks.onToggleTicker()
        else if (action === 'switch-tab') callbacks.onSwitchTab(btn.dataset.tvTab)
        else if (action === 'set-channel') callbacks.onSetChannel(btn.dataset.tvChannel)
        else if (action === 'set-scope') callbacks.onSetScope(btn.dataset.tvScope)
        else if (action === 'set-channels-mode') callbacks.onSetChannelsMode?.(btn.dataset.tvChannelMode)
        else if (action === 'marathon-favorites') callbacks.onPlayFavoritesMarathon?.()
        else if (action === 'clear-dimensions') callbacks.onClearDimensionFilters?.()
        else if (action === 'shuffle-queue') callbacks.onShuffleQueue?.()
        else if (action === 'skip-upnext') callbacks.onSkipUpNext?.(Number(btn.dataset.tvGameIndex))
        else if (action === 'play-upnext') callbacks.onPlayUpNext(Number(btn.dataset.tvGameIndex))
        else if (action === 'play-upnext-format') {
            callbacks.onPlayUpNextFormat?.(Number(btn.dataset.tvGameIndex), btn.dataset.tvFormat)
        } else if (action === 'fav-upnext') {
            const game = tvState.upNextGames?.[Number(btn.dataset.tvGameIndex)]
            if (game) {
                callbacks.onToggleFavoriteItem?.({
                    gameTitle: game.title,
                    format: 'MIX',
                    platform: game.targetPlatform || game.platform || 'Vault',
                    coverUrl: game.image_url || '',
                })
            }
        } else if (action === 'play-format') callbacks.onPlayFormat(btn.dataset.tvFormat)
        else if (action === 'play-candidate') callbacks.onPlayCandidate(btn.dataset.tvVideoId)
        else if (action === 'fav-candidate') {
            const vid = btn.dataset.tvVideoId
            const active = tvState.currentActiveResult
            if (vid && active?.game) {
                const meta = resolveVideoMetadataById(vid, tvState.videoMetaMap, active.game.title, 0)
                callbacks.onToggleFavoriteItem?.({
                    videoId: vid,
                    gameTitle: active.game.title,
                    videoTitle: meta.hasRealTitle ? meta.title : '',
                    channel: meta.channel !== 'YouTube' ? meta.channel : '',
                    duration: meta.duration || '',
                    format: active.format || 'TRAILER',
                    platform: active.game.targetPlatform || active.game.platform || 'Vault',
                    coverUrl: meta.thumbnail || active.game.image_url || '',
                })
            }
        } else if (action === 'play-history') callbacks.onPlayHistory(Number(btn.dataset.tvHistoryIndex))
        else if (action === 'fav-history') {
            const entry = getHistoryItems()[Number(btn.dataset.tvHistoryIndex)]
            if (entry?.game) {
                callbacks.onToggleFavoriteItem?.({
                    videoId: entry.type === 'youtube' ? entry.id || '' : '',
                    gameTitle: entry.game.title,
                    videoTitle: entry.videoTitle || '',
                    channel: entry.videoChannel || '',
                    duration: entry.videoDuration || '',
                    format: entry.format || 'TRAILER',
                    platform: entry.game.platform || 'Vault',
                    coverUrl: entry.game.image_url || '',
                })
            }
        } else if (action === 'clear-history') callbacks.onClearHistory?.()
        else if (action === 'toggle-favorite-current') callbacks.onToggleFavoriteCurrent?.()
        else if (action === 'play-favorite') callbacks.onPlayFavorite?.(Number(btn.dataset.tvFavIndex))
        else if (action === 'unfav-favorite') {
            const fav = getFavorites()[Number(btn.dataset.tvFavIndex)]
            if (fav) callbacks.onToggleFavoriteItem?.(fav)
        } else if (action === 'focus-channels') callbacks.onFocusChannels()
        else if (action === 'add-wishlist') callbacks.onAddWishlist?.()
        else if (action === 'dismiss-discovery') toggleDismissPopover()
        else if (action === 'dismiss-discovery-mode') {
            const penalize = btn.dataset.tvDismissMode !== 'neutral'
            closeDismissPopover()
            callbacks.onDismissDiscovery?.({ penalize })
        } else if (action === 'back-to-vault') callbacks.onSetChannel('MIX')
        else if (action === 'retry-channel') callbacks.onRetryChannel?.()
        else if (action === 'gallery-prev') callbacks.onGalleryPrev?.()
        else if (action === 'gallery-next') callbacks.onGalleryNext?.()
        else if (action === 'gallery-jump') callbacks.onGalleryJump?.(Number(btn.dataset.tvSlideIndex))
        else if (action === 'exit-playlist') callbacks.onExitPlaylist?.()
        else if (action === 'set-discovery-format') callbacks.onSetDiscoveryFormat?.(btn.dataset.discoveryFormat)
        else if (action === 'clear-search') {
            if (searchInput) {
                searchInput.value = ''
                searchInput.focus()
            }
            renderQuickSearch('')
        } else if (action === 'quick-search-channel') {
            if (searchInput) searchInput.value = ''
            renderQuickSearch('')
            callbacks.onSetChannel(btn.dataset.tvChannel)
        } else if (action === 'quick-search-play') {
            const game = currentSearchGames[Number(btn.dataset.searchIndex)]
            if (game) {
                if (searchInput) searchInput.value = ''
                renderQuickSearch('')
                callbacks.onQuickSearchPlay?.(game, null)
            }
        } else if (action === 'quick-search-format') {
            const game = currentSearchGames[Number(btn.dataset.searchIndex)]
            if (game) {
                if (searchInput) searchInput.value = ''
                renderQuickSearch('')
                callbacks.onQuickSearchPlay?.(game, btn.dataset.tvFormat)
            }
        }
    })

    const renderTicker = () => {
        const tickerBar = overlay.querySelector('#tvTickerBar')
        const track = overlay.querySelector('#tvTickerTrack')
        if (!tickerBar || !track) return

        tickerBar.classList.toggle('is-hidden', !tvState.isTickerVisible)
        const drawerToggle = overlay.querySelector('#btnToggleTickerDrawer')
        if (drawerToggle) {
            drawerToggle.classList.toggle('is-active', Boolean(tvState.isTickerVisible))
            drawerToggle.setAttribute('aria-pressed', tvState.isTickerVisible ? 'true' : 'false')
        }

        const msgs = buildLiveTickerMessages()
        const singleChunk = msgs.map((m) => `<span class="tv-ticker-item">${escapeHtml(m)}</span>`).join('')
        track.innerHTML = singleChunk + singleChunk
        const durSec = computeTickerDurationSeconds(msgs)
        track.style.animationDuration = `${durSec}s`
    }

    const syncFavoriteUI = () => {
        const favBtn = overlay.querySelector('#btnTvToggleFavorite')
        if (!favBtn) return
        const isShared = Boolean(appStore.get().isSharedMode)
        favBtn.classList.toggle('hidden', isShared)
        if (isShared) return

        const active = tvState.currentActiveResult
        const key = buildTVFavoriteKey({
            videoId: active?.type === 'youtube' ? active.id || '' : '',
            gameTitle: active?.game?.title || '',
        })
        const activeFav = Boolean(key && isTVFavorite(getFavorites(), key))
        favBtn.classList.toggle('is-active', activeFav)
        favBtn.setAttribute('aria-pressed', activeFav ? 'true' : 'false')
        favBtn.innerHTML = activeFav ? TV_SVG.starFilled : TV_SVG.starOutline
    }

    const syncCaptionsUI = () => {
        const ccBtn = overlay.querySelector('#btnTvCaptions')
        if (!ccBtn) return
        const enabled = Boolean(tvState.captionsEnabled)
        ccBtn.classList.toggle('is-active', enabled)
        ccBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false')
        ccBtn.title = enabled ? 'Desativar Legendas PT-BR (C)' : 'Legendas em Português (C)'
    }

    const renderRail = () => {
        const activeTab = tvState.activeRailTab || 'channels'
        overlay.querySelectorAll('#tvRailTabs [data-tv-tab]').forEach((tabBtn) => {
            const isSelected = tabBtn.dataset.tvTab === activeTab
            tabBtn.classList.toggle('is-active', isSelected)
            tabBtn.setAttribute('aria-selected', isSelected ? 'true' : 'false')
        })

        const railBody = overlay.querySelector('#tvRailBody')
        if (!railBody) return

        if (activeTab === 'upnext') railBody.innerHTML = renderUpNextTabHtml()
        else if (activeTab === 'videos') railBody.innerHTML = renderVideosTabHtml()
        else if (activeTab === 'history') railBody.innerHTML = renderHistoryTabHtml()
        else railBody.innerHTML = renderChannelsTabHtml()

        hydrateSafeThumbs(railBody)
    }

    const syncDrawer = () => {
        const open = Boolean(tvState.isDrawerOpen)
        overlay.classList.toggle('is-drawer-open', open)
        overlay.classList.toggle('is-rail-collapsed', !open)
        if (drawerEl) {
            drawerEl.setAttribute('aria-hidden', open ? 'false' : 'true')
            drawerEl.inert = !open
        }
        const guideBtn = overlay.querySelector('#btnTvToggleGuide')
        if (guideBtn) {
            guideBtn.classList.toggle('is-active', open)
            guideBtn.setAttribute('aria-expanded', open ? 'true' : 'false')
        }
        overlay.querySelector('#tvMobileChannelsBtn')?.classList.toggle('is-active', open)
        scheduleHudAutoHide()
    }

    const syncRadioDisplay = () => {
        const channelMeta = ALL_TV_CHANNELS[tvState.currentTVChannel] || TV_CHANNELS.MIX
        const model = buildRadioModeDisplayModel(tvState.currentActiveResult, channelMeta)

        const titleEl = overlay.querySelector('#tvRadioTitle')
        const subEl = overlay.querySelector('#tvRadioSubtitle')
        const chEl = overlay.querySelector('#tvRadioChannelBadge')
        const coverImg = overlay.querySelector('#tvRadioCoverImg')
        const bgImg = overlay.querySelector('#tvRadioBackdropImg')

        if (titleEl) titleEl.textContent = model.title
        if (subEl) subEl.textContent = model.subtitle
        if (chEl) chEl.textContent = model.channelLabel
        if (coverImg) setSafeImageSrc(coverImg, model.coverUrl)
        if (bgImg) setSafeImageSrc(bgImg, model.coverUrl)
    }

    const syncRadioPlayingState = (isPlaying) => {
        const eq = overlay.querySelector('#tvRadioEq')
        if (eq) eq.classList.toggle('is-paused', !isPlaying)
        scheduleHudAutoHide()
    }

    const syncRadioMode = () => {
        const isRadio = Boolean(tvState.isRadioMode)
        overlay.classList.toggle('is-radio-mode', isRadio)
        const stage = overlay.querySelector('#tvRadioStage')
        if (stage) stage.setAttribute('aria-hidden', isRadio ? 'false' : 'true')
        const btn = overlay.querySelector('#btnTvRadioMode')
        if (btn) {
            btn.classList.toggle('is-active', isRadio)
            btn.setAttribute('aria-pressed', isRadio ? 'true' : 'false')
        }
        overlay.querySelector('#tvMobileRadioBtn')?.classList.toggle('is-active', isRadio)
        if (isRadio) syncRadioDisplay()
        syncRadioPlayingState(!tvState.isTVPaused)
        scheduleHudAutoHide()
    }

    const syncPiP = () => {
        const isPiP = Boolean(tvState.isPiPMode)
        const isDocPiP = Boolean(tvState.isDocPiPActive)
        overlay.dataset.pipCorner = normalizePipCorner(tvState.pipCorner)
        overlay.classList.toggle('is-pip-mode', isPiP)
        overlay.classList.toggle('is-doc-pip-active', isDocPiP)
        overlay.setAttribute('aria-modal', isPiP ? 'false' : 'true')
        document.body.style.overflow = isPiP ? '' : 'hidden'
        overlay.querySelector('#btnTransportPiP')?.classList.toggle('is-active', isPiP)
        scheduleHudAutoHide()
    }

    const syncFullscreen = () => {
        const isMax = Boolean(tvState.isPlayerMaximized)
        overlay.classList.toggle('is-player-maximized', isMax)
        const stageBtn = overlay.querySelector('#btnStageFullscreenTV')
        if (stageBtn) {
            stageBtn.innerHTML = isMax ? TV_SVG.exitFullscreen : TV_SVG.fullscreen
            stageBtn.setAttribute('aria-label', isMax ? 'Sair da tela cheia' : 'Tela cheia')
            stageBtn.classList.toggle('is-active', isMax)
        }
    }

    const setTitle = (txt) => {
        const clean = String(txt || 'GAME TV • VAULT HUB')
        const hubTitle = overlay.querySelector('#tvHubTitle')
        const pipTitle = overlay.querySelector('#tvPipTitle')
        const maxTitle = overlay.querySelector('#tvMaxGameTitle')
        if (hubTitle) hubTitle.textContent = clean
        if (pipTitle) pipTitle.textContent = clean
        if (maxTitle) maxTitle.textContent = clean
    }

    const clearStageOverlay = () => {
        const slot = overlay.querySelector('#tvStageOverlay')
        if (slot) slot.innerHTML = ''
    }

    const renderStaticCanvas = () => {
        const mount = overlay.querySelector('#tvMediaMount')
        if (mount) mount.innerHTML = ''
        const galleryHudSlot = overlay.querySelector('#tvGalleryHudSlot')
        if (galleryHudSlot) galleryHudSlot.innerHTML = ''
        const slot = overlay.querySelector('#tvStageOverlay')
        if (!slot) return
        slot.innerHTML = '<canvas id="tvStaticCanvas" class="tv-static-canvas"></canvas>'
        const canvas = slot.querySelector('#tvStaticCanvas')
        if (!canvas) return
        const ctx = canvas.getContext('2d', { alpha: false })
        if (!ctx) return
        canvas.width = canvas.offsetWidth || 640
        canvas.height = canvas.offsetHeight || 360
        const imgData = ctx.createImageData(canvas.width, canvas.height)
        const data = imgData.data
        registerInterval(
            () => {
                for (let i = 0; i < data.length; i += 4) {
                    const color = Math.random() * 255
                    data[i] = color
                    data[i + 1] = color
                    data[i + 2] = color
                    data[i + 3] = 255
                }
                ctx.putImageData(imgData, 0, 0)
            },
            40,
            'staticInterval',
        )
    }

    const renderBumper = (channelMeta, nextTitle, quote) => {
        const slot = overlay.querySelector('#tvStageOverlay')
        if (!slot) return
        slot.innerHTML = `
            <div class="tv-state-screen">
                <div class="tv-bumper-logo">VAULT NETWORK</div>
                <div class="tv-bumper-quote">"${escapeHtml(quote)}"</div>
                <div class="tv-bumper-next">A SEGUIR NO ${escapeHtml(channelMeta.num)}: ${escapeHtml(nextTitle)}</div>
            </div>
        `
    }

    const resetContextForEmptyState = (channelMeta = null, statusTitle = '') => {
        const mount = overlay.querySelector('#tvMediaMount')
        if (mount) mount.innerHTML = ''

        const galleryHudSlot = overlay.querySelector('#tvGalleryHudSlot')
        if (galleryHudSlot) galleryHudSlot.innerHTML = ''

        const discSlot = overlay.querySelector('#tvDiscoverySlot')
        if (discSlot) discSlot.innerHTML = ''

        const playlistSlot = overlay.querySelector('#tvPlaylistPillSlot')
        if (playlistSlot) playlistSlot.innerHTML = ''

        overlay.classList.remove('is-playlist-mode')
        overlay.querySelector('#tvDiscoveryPill')?.classList.add('hidden')
        overlay.querySelector('#btnTvOpenDetail')?.classList.add('hidden')
        overlay.querySelector('#btnTvQuickPlay')?.classList.add('hidden')
        overlay.querySelector('#tvOstLowerThird')?.classList.remove('is-visible')

        const pillText = overlay.querySelector('#tvChannelPillText')
        if (pillText && channelMeta) {
            pillText.textContent = `${channelMeta.num} • ${channelMeta.label}`
        }

        const titleEl = overlay.querySelector('#tvContextTitle')
        if (titleEl) {
            titleEl.textContent =
                statusTitle || (channelMeta ? `${channelMeta.num} • ${channelMeta.label}` : 'Sem transmissão ativa')
        }

        const metaEl = overlay.querySelector('#tvContextMeta')
        if (metaEl) {
            metaEl.textContent = channelMeta?.desc || ''
        }

        const fill = overlay.querySelector('#tvProgressFill')
        if (fill) fill.style.width = '0%'
        const timeEl = overlay.querySelector('#tvProgressTime')
        if (timeEl) timeEl.textContent = '0:00 / 0:00'

        setTitle(channelMeta ? `${channelMeta.num} • ${channelMeta.label}` : 'GAME TV • VAULT HUB')
    }

    const renderStaticProxyNotice = () => {
        resetContextForEmptyState(null, 'Modo Offline — Proxy indisponível')
        const slot = overlay.querySelector('#tvStageOverlay')
        if (!slot) return
        slot.innerHTML = `
            <div class="tv-state-screen">
                <div class="tv-state-icon is-cyan">${TV_SVG.satellite}</div>
                <h3>Game TV requer servidor local ou container</h3>
                <p>A hospedagem estática não suporta o proxy de mídia. Inicie o servidor local com <code>npm start</code> ou acesse o ambiente oficial completo.</p>
            </div>
        `
    }

    const renderNoSignal = ({ circuitOpen = false } = {}) => {
        resetContextForEmptyState(ALL_TV_CHANNELS[tvState.currentTVChannel] || TV_CHANNELS.MIX, 'Sinal indisponível')
        const slot = overlay.querySelector('#tvStageOverlay')
        if (!slot) return
        const desc = circuitOpen
            ? 'Várias tentativas seguidas falharam. Pausamos a reconexão automática para proteger o servidor.'
            : 'Não encontramos vídeos ou jogos compatíveis neste filtro. Tente outro canal ou escopo no Guia.'
        slot.innerHTML = `
            <div class="tv-state-screen">
                <div class="tv-state-icon is-violet">${TV_SVG.satellite}</div>
                <h3>Sinal temporariamente indisponível</h3>
                <p>${escapeHtml(desc)}</p>
                <div class="tv-state-actions">
                    <button type="button" id="btnTvRetrySignal" class="tv-action-btn is-primary" data-tv-action="retry-channel">Tentar novamente</button>
                    <button type="button" class="tv-action-btn" data-tv-action="back-to-vault">Voltar ao Meu Cofre</button>
                </div>
            </div>
        `
    }

    const renderDiscoveryEmpty = (channelMeta) => {
        resetContextForEmptyState(channelMeta, `${channelMeta.num} • ${channelMeta.label} — Sem novidades`)
        const slot = overlay.querySelector('#tvStageOverlay')
        if (!slot) return
        slot.innerHTML = `
            <div class="tv-state-screen">
                <div class="tv-state-icon is-cyan">${TV_SVG.compass}</div>
                <h3>Nenhuma descoberta inédita no ${escapeHtml(channelMeta.num)}</h3>
                <p>Todos os destaques retornados já estão no seu cofre ou foram ocultados. Troque o canal ou tente atualizar novamente.</p>
                <div class="tv-state-actions">
                    <button type="button" class="tv-action-btn is-primary" data-tv-action="retry-channel">Tentar novamente</button>
                    <button type="button" class="tv-action-btn" data-tv-action="back-to-vault">Voltar ao Meu Cofre</button>
                </div>
            </div>
        `
    }

    const renderDiscoverySlot = (result) => {
        const slot = overlay.querySelector('#tvDiscoverySlot')
        if (!slot) return

        const isShared = Boolean(appStore.get().isSharedMode)
        const isDisc = Boolean(result?.isDiscovery || result?.game?.isDiscovery)
        if (!isDisc || isShared) {
            slot.innerHTML = ''
            return
        }

        const game = result.game || {}
        const state = appStore.get()
        const userGames =
            Array.isArray(state.allGamesStats) && state.allGamesStats.length > 0 ? state.allGamesStats : state.games || []
        const titleKey = normalizeGameTitleKey(game.title || game.name || '')
        const alreadyInWishlist =
            tvState.addedDiscoveryKeys.has(titleKey) ||
            userGames.some((g) => normalizeGameTitleKey(g?.title) === titleKey)

        const platforms = getDiscoveryPlatformOptions(game)
        const optionsHtml = platforms
            .map((p) => {
                const selected = p === (game.targetPlatform || game.platform) ? 'selected' : ''
                return `<option value="${escapeHtml(p)}" ${selected}>${escapeHtml(p)}</option>`
            })
            .join('')

        slot.innerHTML = `
            <select id="tvDiscoveryPlatformSelect" class="tv-discovery-select" aria-label="Plataforma para Desejados" ${alreadyInWishlist ? 'disabled' : ''}>
                ${optionsHtml}
            </select>
            <button type="button" id="btnTvAddWishlist" class="tv-action-btn ${alreadyInWishlist ? 'is-added' : 'is-primary'}" data-tv-action="add-wishlist" title="Adicionar aos Desejados (W)" ${alreadyInWishlist ? 'disabled' : ''}>
                ${alreadyInWishlist ? TV_SVG.check : TV_SVG.heartPlus}
                <span>${alreadyInWishlist ? 'Nos Desejados' : '+ Desejados'}</span>
            </button>
            <div class="tv-dismiss-wrap">
                <button type="button" id="btnTvDismissDiscovery" class="tv-action-btn is-ghost" data-tv-action="dismiss-discovery" title="Ocultar este jogo das descobertas" aria-label="Não Tenho Interesse" aria-haspopup="menu" aria-expanded="false">
                    ${TV_SVG.eyeOff}
                    <span class="tv-dismiss-label">Dispensar</span>
                </button>
                <div id="tvDismissPopover" class="tv-dismiss-popover hidden" role="menu" aria-label="Opções ao dispensar">
                    <button type="button" class="tv-dismiss-option" role="menuitem" data-tv-action="dismiss-discovery-mode" data-tv-dismiss-mode="neutral">
                        <span class="tv-dismiss-option-title">Já joguei / Outra versão</span>
                        <span class="tv-dismiss-option-sub">Só ocultar · mantém seu perfil intacto</span>
                    </button>
                    <button type="button" class="tv-dismiss-option is-negative" role="menuitem" data-tv-action="dismiss-discovery-mode" data-tv-dismiss-mode="negative">
                        <span class="tv-dismiss-option-title">Não faz meu estilo</span>
                        <span class="tv-dismiss-option-sub">Ocultar e evitar jogos parecidos</span>
                    </button>
                </div>
            </div>
        `
    }

    const setDiscoveryWishlistState = ({ loading = false, added = false } = {}) => {
        const btn = overlay.querySelector('#btnTvAddWishlist')
        const select = overlay.querySelector('#tvDiscoveryPlatformSelect')
        if (!btn) return
        if (loading) {
            btn.disabled = true
            btn.innerHTML = '<span>Salvando...</span>'
            return
        }
        if (added) {
            btn.disabled = true
            btn.classList.remove('is-primary')
            btn.classList.add('is-added')
            btn.innerHTML = `${TV_SVG.check}<span>Nos Desejados</span>`
            if (select) select.disabled = true
            return
        }
        btn.disabled = false
        btn.classList.add('is-primary')
        btn.classList.remove('is-added')
        btn.innerHTML = `${TV_SVG.heartPlus}<span>+ Desejados</span>`
    }

    const getSelectedDiscoveryPlatform = () => {
        const select = overlay.querySelector('#tvDiscoveryPlatformSelect')
        return select ? select.value : null
    }

    let galleryActiveLayer = 'A'

    const setGallerySlide = (slideIndex, slide) => {
        const stage = overlay.querySelector('#tvGalleryStage')
        if (!stage || !slide) return
        const layerA = stage.querySelector('#tvGalleryLayerA')
        const layerB = stage.querySelector('#tvGalleryLayerB')
        if (!layerA || !layerB) return

        const nextLayerKey = galleryActiveLayer === 'A' ? 'B' : 'A'
        const incoming = nextLayerKey === 'A' ? layerA : layerB
        const outgoing = nextLayerKey === 'A' ? layerB : layerA

        incoming.className = `tv-gallery-layer ${slide.preset || 'ken-zoom-in'}`
        incoming.src = sanitizeUrl(slide.url, DEFAULT_GAME_COVER_DATA_URI)
        incoming.alt = slide.alt || 'Screenshot do jogo'
        void incoming.offsetWidth
        incoming.classList.add('is-active')
        outgoing.classList.remove('is-active')
        galleryActiveLayer = nextLayerKey

        const counterEl = overlay.querySelector('#tvGalleryCounter')
        const total = tvState.galleryState?.slides?.length || 1
        if (counterEl) counterEl.textContent = `Foto ${slideIndex + 1} / ${total}`

        overlay.querySelectorAll('#tvGalleryDots .tv-gallery-dot').forEach((dot, idx) => {
            dot.classList.toggle('is-active', idx === slideIndex)
            dot.setAttribute('aria-current', idx === slideIndex ? 'true' : 'false')
        })
    }

    const setGalleryAudioLabel = (labelText) => {
        const badge = overlay.querySelector('#tvGalleryAudioBadge')
        if (badge) {
            badge.innerHTML = `${TV_SVG.music}<span>${escapeHtml(labelText || 'Ambient Lo-Fi')}</span>`
        }
    }

    const syncPlaylistUI = () => {
        const slot = overlay.querySelector('#tvPlaylistPillSlot')
        if (!slot) return
        const active = isVideoPlaylistActive()
        overlay.classList.toggle('is-playlist-mode', active)
        if (!active) {
            slot.innerHTML = ''
            return
        }
        const pl = tvState.videoPlaylist
        slot.innerHTML = `
            <span id="tvPlaylistPill" class="tv-playlist-pill">PLAYLIST ${pl.index + 1}/${pl.videoIds.length}</span>
            <button type="button" id="btnExitPlaylistContext" class="tv-playlist-pill-exit" data-tv-action="exit-playlist" title="Voltar à programação do canal">
                ${TV_SVG.close}<span>Voltar ao Canal</span>
            </button>
        `
    }

    const renderMediaAndContext = (result) => {
        clearStageOverlay()
        const mount = overlay.querySelector('#tvMediaMount')
        const channelMeta = ALL_TV_CHANNELS[tvState.currentTVChannel] || TV_CHANNELS.MIX
        const isDisc = Boolean(result.isDiscovery || result.game?.isDiscovery)

        const pillText = overlay.querySelector('#tvChannelPillText')
        if (pillText) pillText.textContent = `${channelMeta.num} • ${channelMeta.label}`

        const discPill = overlay.querySelector('#tvDiscoveryPill')
        if (discPill) discPill.classList.toggle('hidden', !isDisc)

        setTitle(`${channelMeta.num} • ${result.game.title} (${result.format})`)

        const galleryHudSlot = overlay.querySelector('#tvGalleryHudSlot')
        if (galleryHudSlot) galleryHudSlot.innerHTML = ''

        if (mount) {
            if (result.type === 'artwork') {
                galleryActiveLayer = 'A'
                const slides =
                    Array.isArray(result.slides) && result.slides.length > 0
                        ? result.slides
                        : [{ url: result.urls?.[0] || result.game.image_url, preset: 'ken-zoom-in', alt: result.game.title }]
                const firstSlide = slides[0]
                const safeFirst = escapeHtml(sanitizeUrl(firstSlide.url, DEFAULT_GAME_COVER_DATA_URI))
                const dotsHtml = slides
                    .map(
                        (_, idx) =>
                            `<button type="button" class="tv-gallery-dot ${idx === 0 ? 'is-active' : ''}" data-tv-action="gallery-jump" data-tv-slide-index="${idx}" aria-label="Ir para foto ${idx + 1}" aria-current="${idx === 0 ? 'true' : 'false'}"></button>`,
                    )
                    .join('')

                mount.innerHTML = `
                    <div id="tvGalleryStage" class="tv-gallery-stage">
                        <img id="tvGalleryLayerA" class="tv-gallery-layer is-active ${escapeHtml(firstSlide.preset || 'ken-zoom-in')}" src="${safeFirst}" alt="${escapeHtml(firstSlide.alt || result.game.title)}">
                        <img id="tvGalleryLayerB" class="tv-gallery-layer" src="${safeFirst}" alt="" aria-hidden="true">
                    </div>
                    <div class="tv-hidden-audio-host"><div id="tvIframePlayer"></div></div>
                `
                if (galleryHudSlot) {
                    galleryHudSlot.innerHTML = `
                        <div class="tv-gallery-hud">
                            <div class="tv-gallery-badges">
                                <span id="tvGalleryCounter" class="tv-gallery-badge">Foto 1 / ${slides.length}</span>
                                <span id="tvGalleryAudioBadge" class="tv-gallery-badge is-audio">
                                    ${TV_SVG.music}
                                    <span>${escapeHtml(result.audioLabel || 'Ambient Lo-Fi')}</span>
                                </span>
                            </div>
                            <div class="tv-gallery-controls">
                                <button type="button" id="btnGalleryPrev" class="tv-gallery-nav-btn" data-tv-action="gallery-prev" aria-label="Foto anterior" title="Foto anterior">
                                    ${TV_SVG.chevLeft}
                                </button>
                                <div id="tvGalleryDots" class="tv-gallery-dots">${dotsHtml}</div>
                                <button type="button" id="btnGalleryNext" class="tv-gallery-nav-btn" data-tv-action="gallery-next" aria-label="Próxima foto" title="Próxima foto">
                                    ${TV_SVG.chevRight}
                                </button>
                            </div>
                        </div>
                    `
                }
            } else if (result.type === 'rawg') {
                mount.innerHTML = `
                    <video id="tvVideoPlayer" autoplay ${tvState.isTVMuted ? 'muted' : ''} playsinline>
                        <source src="${escapeHtml(result.url)}" type="video/mp4">
                    </video>
                `
            } else {
                mount.innerHTML = '<div id="tvIframePlayer"></div>'
            }
        }

        const titleEl = overlay.querySelector('#tvContextTitle')
        if (titleEl) titleEl.textContent = result.game.title

        const metaEl = overlay.querySelector('#tvContextMeta')
        const isShared = Boolean(appStore.get().isSharedMode)
        if (metaEl) {
            const hltbDisplay = resolveGameHltbDisplay(result.game)
            const parts = isDisc
                ? [
                      escapeHtml(result.game.targetPlatform || result.game.platform || 'Multiplataforma'),
                      escapeHtml(result.format),
                      result.game.released ? escapeHtml(String(result.game.released).slice(0, 4)) : '',
                      Array.isArray(result.game.genres) && result.game.genres.length > 0
                          ? escapeHtml(result.game.genres.slice(0, 2).join(' · '))
                          : '',
                  ]
                : [
                      escapeHtml(result.game.platform || 'Vault'),
                      escapeHtml(result.format),
                      escapeHtml(result.game.status || 'Coleção'),
                      hltbDisplay !== '--' ? escapeHtml(hltbDisplay) : '',
                  ]

            const textParts = parts.filter(Boolean)
            if (result.game.metacritic) {
                textParts.push(`META ${escapeHtml(result.game.metacritic)}`)
            }
            if (!isDisc && !isShared && Number(result.game.price_paid) > 0) {
                const price = Number(result.game.price_paid).toLocaleString('pt-BR', {
                    style: 'currency',
                    currency: 'BRL',
                })
                textParts.push(escapeHtml(price))
            }

            metaEl.innerHTML = textParts
                .map((txt) => `<span class="tv-meta-item">${txt}</span>`)
                .join('<span class="tv-meta-sep" aria-hidden="true">·</span>')
        }

        const detailBtn = overlay.querySelector('#btnTvOpenDetail')
        if (detailBtn) detailBtn.classList.toggle('hidden', isDisc)

        const quickPlayBtn = overlay.querySelector('#btnTvQuickPlay')
        if (quickPlayBtn) {
            const canQuickPlay = !isDisc && !isShared && ['Backlog', 'Coleção'].includes(result.game.status)
            quickPlayBtn.classList.toggle('hidden', !canQuickPlay)
        }

        renderDiscoverySlot(result)

        const ostCard = overlay.querySelector('#tvOstLowerThird')
        if (ostCard) {
            if (result.format === 'OST') {
                const coverImg = overlay.querySelector('#tvOstCoverImg')
                const ostTitleEl = overlay.querySelector('#tvOstTitle')
                if (coverImg) setSafeImageSrc(coverImg, result.game.image_url)
                if (ostTitleEl) ostTitleEl.textContent = result.game.title
                ostCard.classList.add('is-visible')
                registerTimeout(() => ostCard.classList.remove('is-visible'), 6500, 'ostCardHideTimeout')
            } else {
                ostCard.classList.remove('is-visible')
            }
        }

        syncMuteIcons()
        syncPlayPauseIcons()
        syncFavoriteUI()
        syncCaptionsUI()
        syncPlaylistUI()
        syncRadioDisplay()
        renderTicker()
        renderRail()
        wakeHud()
    }

    const flashFeedback = (type) => {
        const badge = overlay.querySelector('#tvActionFeedback')
        if (!badge) return
        const svgMap = {
            play: TV_SVG.play,
            pause: TV_SVG.pause,
            mute: TV_SVG.volOff,
            unmute: TV_SVG.volOn,
            radio: TV_SVG.radio,
        }
        badge.innerHTML = svgMap[type] || TV_SVG.play
        badge.classList.add('is-visible')
        registerTimeout(() => badge.classList.remove('is-visible'), 420, 'actionFeedbackTimeout')
    }

    const focusSearchInput = () => {
        searchInput?.focus()
        searchInput?.select?.()
    }

    const unmount = () => {
        detachDrag()
        overlay.remove()
        document.body.style.overflow = ''
        tvFocusManager.restoreFocus(overlay)
        syncBottomNavGameTVState(false)
    }

    renderTicker()
    renderRail()
    syncFavoriteUI()
    syncCaptionsUI()
    syncDrawer()
    syncRadioMode()
    tvFocusManager.rememberAndFocus(overlay, '#btnCloseGameTV')
    syncBottomNavGameTVState(true)

    return {
        overlay,
        body: overlay,
        min: false,
        setTitle,
        renderMediaAndContext,
        renderRail,
        renderTicker,
        syncFavoriteUI,
        syncCaptionsUI,
        syncPiP,
        syncDrawer,
        syncRailCollapsed: syncDrawer,
        syncRadioMode,
        syncRadioPlayingState,
        syncFullscreen,
        renderStaticCanvas,
        renderBumper,
        renderStaticProxyNotice,
        renderNoSignal,
        renderDiscoveryEmpty,
        setDiscoveryWishlistState,
        getSelectedDiscoveryPlatform,
        setGallerySlide,
        setGalleryAudioLabel,
        syncPlaylistUI,
        closeDismissPopover,
        flashFeedback,
        focusSearchInput,
        wakeHud,
        scrollToRail: () => {},
        scrollToStage: () => {},
        unmount,
    }
}
