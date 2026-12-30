/**
 * Shell UI Unificado da Game TV — Streaming Hub 2026 (Desktop Theater + Mini-Player PiP + Mobile App-Like)
 * - 100% delegação de eventos via `data-tv-action` (zero handlers inline no HTML)
 * - 100% estilos via `css/tv.css` (zero folhas de estilo injetadas via JS)
 * - Modal nativo: preserva `#tvMediaMount` e `YT.Player` intactos ao alternar PiP, abas da rail ou tela cheia
 */

import { appStore } from '../store.js'
import { escapeHtml, sanitizeUrl } from '../../utils/sanitize.js'
import {
    TV_CHANNELS,
    DISCOVERY_CHANNELS,
    ALL_TV_CHANNELS,
    DISCOVERY_FORMAT_FILTERS,
    computeTickerDurationSeconds,
    buildUpNextQueue,
    normalizeGameTitleKey,
} from '../../utils/tvHelpers.js'
import { parseCardHLTBAndVisibleTags } from '../../utils/hltbStats.js'
import { DEFAULT_GAME_COVER_DATA_URI, createModalFocusManager } from '../../utils/uiHelpers.js'
import { tvState, registerTimeout, registerInterval, clearNamedTimer, getHistoryItems, isVideoPlaylistActive } from './state.js'
import { attachDraggablePip, isDocumentPiPSupported, normalizePipCorner } from '../pipManager.js'

const PIP_BAR_SVG = Object.freeze({
    prev: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="19 20 9 12 19 4 19 20" fill="currentColor" stroke="none"/><line x1="5" y1="19" x2="5" y2="5"/></svg>',
    pause: '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>',
    next: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="5 4 15 12 5 20 5 4" fill="currentColor" stroke="none"/><line x1="19" y1="5" x2="19" y2="19"/></svg>',
    docPip: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><rect x="11" y="11" width="9" height="7" rx="1.2" fill="currentColor" stroke="none"/></svg>',
    expand: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>',
    close: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
})

const tvFocusManager = createModalFocusManager()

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
        // Ignora caso orientation.unlock não seja suportado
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
        // Ignora recusa de orientation lock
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
import {
    getActiveChannelPool,
    isDiscoveryChannel,
    buildLiveTickerMessages,
    syncMuteIcons,
    syncPlayPauseIcons,
} from './playerEngine.js'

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
    { key: 'channels', label: 'Canais', icon: 'fa-tower-broadcast' },
    { key: 'upnext', label: 'A Seguir', icon: 'fa-list-ul' },
    { key: 'videos', label: '+Vídeos', icon: 'fa-film' },
    { key: 'history', label: 'Histórico', icon: 'fa-clock-rotate-left' },
]

const SCOPE_CHIPS = [
    { key: 'ALL', label: 'Tudo' },
    { key: 'BACKLOG', label: 'Backlog' },
    { key: 'WISHLIST', label: 'Desejados' },
    { key: 'ELITE', label: 'Elite 85+' },
]

const FORMAT_MODES = [
    { key: 'TRAILER', label: 'Trailer', icon: 'fa-film' },
    { key: 'GAMEPLAY', label: 'Gameplay', icon: 'fa-gamepad' },
    { key: 'ANÁLISE', label: 'Análise', icon: 'fa-brain' },
    { key: 'OST', label: 'Trilha OST', icon: 'fa-music' },
    { key: 'ARTWORK', label: 'Galeria HD', icon: 'fa-palette' },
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

const buildShellTemplate = () => `
    <div class="tv-hub-shell">
        <div id="tvAmbientGlow" class="tv-ambient-glow" aria-hidden="true"></div>

        <header class="tv-hub-header">
            <div class="tv-hub-brand">
                <span class="tv-hub-brand-icon" aria-hidden="true"><i class="fa-solid fa-tv"></i></span>
                <span id="tvHubTitle" class="tv-hub-title">GAME TV • VAULT HUB</span>
            </div>
            <div class="tv-hub-header-actions">
                <button type="button" id="btnToggleTickerHeader" class="tv-icon-btn tv-desktop-only-btn is-active" data-tv-action="toggle-ticker" title="Mostrar/Ocultar faixa VAULT NEWS" aria-label="Alternar faixa VAULT NEWS">
                    <i class="fa-solid fa-newspaper"></i><span>Ticker</span>
                </button>
                <button type="button" id="btnCloseGameTV" class="tv-close-btn" data-tv-action="close" aria-label="Fechar Game TV" title="Fechar (Esc)">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>
        </header>

        <div class="tv-max-topbar">
            <div class="tv-max-title">
                <span class="tv-live-dot" aria-hidden="true"></span>
                <span id="tvMaxGameTitle" class="tv-max-game">GAME TV</span>
            </div>
            <button type="button" id="btnExitTvFullscreen" class="tv-max-exit-btn" data-tv-action="exit-fullscreen" aria-label="Sair da tela cheia">
                <i class="fa-solid fa-compress"></i><span>Sair</span>
            </button>
        </div>

        <div class="tv-hub-main">
            <section class="tv-stage-column">
                <div id="tvVideoStage" class="tv-video-stage">
                    <div id="tvMediaMount" class="tv-media-mount"></div>
                    <div id="tvStageOverlay"></div>
                    <div id="tvClickShield" class="tv-click-shield" aria-hidden="true"></div>

                    <div id="tvStageHud" class="tv-stage-hud">
                        <div class="tv-channel-pill">
                            <span class="tv-live-dot" aria-hidden="true"></span>
                            <span id="tvChannelPillText">CH 101 • VAULT MIX</span>
                        </div>
                        <span id="tvDiscoveryPill" class="tv-discovery-pill hidden">
                            <i class="fa-solid fa-compass" aria-hidden="true"></i> DESCOBERTA
                        </span>
                    </div>

                    <button type="button" id="btnStageFullscreenTV" class="tv-stage-fs-btn" data-tv-action="toggle-fullscreen" aria-label="Tela cheia" title="Tela cheia">
                        <i class="fa-solid fa-expand"></i>
                    </button>

                    <div id="tvGalleryHudSlot"></div>

                    <div id="tvActionFeedback" class="tv-action-feedback" aria-hidden="true"></div>

                    <div id="tvOstLowerThird" class="tv-ost-lower-third" aria-hidden="true">
                        <div id="tvOstCover" class="tv-ost-cover"></div>
                        <div class="tv-ost-meta">
                            <span class="tv-ost-kicker">TRILHA SONORA ORIGINAL</span>
                            <span id="tvOstTitle" class="tv-ost-title"></span>
                        </div>
                    </div>
                </div>

                <div id="tvProgressBarContainer" class="tv-progress-bar" title="Clique para avançar ou retroceder">
                    <div id="tvProgressFill" class="tv-progress-fill"></div>
                    <span id="tvProgressTime" class="tv-progress-time"></span>
                </div>

                <div class="tv-transport-bar">
                    <div class="tv-transport-group">
                        <button type="button" class="tv-ctrl-btn" data-tv-action="prev" title="Anterior (←)" aria-label="Vídeo anterior">
                            <i class="fa-solid fa-backward-step"></i>
                        </button>
                        <button type="button" class="tv-ctrl-btn is-primary" data-tv-action="play-pause" title="Play/Pausar (Espaço ou K)" aria-label="Play ou Pausar">
                            <i id="tvPlayPauseIcon" class="fa-solid fa-pause tv-playpause-icon"></i>
                            <span id="tvPlayPauseLabel" class="tv-playpause-label">Pausar</span>
                        </button>
                        <button type="button" class="tv-ctrl-btn" data-tv-action="next" title="Próximo (→)" aria-label="Próximo vídeo">
                            <i class="fa-solid fa-forward-step"></i>
                        </button>
                        <button type="button" class="tv-ctrl-btn" data-tv-action="mute" title="Som/Mudo (M)" aria-label="Alternar som">
                            <i id="tvMuteIcon" class="fa-solid fa-volume-high tv-mute-icon"></i>
                            <span id="tvMuteLabel" class="tv-mute-label">Som</span>
                        </button>
                    </div>
                    <div class="tv-transport-group">
                        <button type="button" id="btnTransportPiP" class="tv-ctrl-btn" data-tv-action="toggle-pip" title="Mini-Player flutuante (P)" aria-label="Mini-Player">
                            <i class="fa-solid fa-window-restore"></i><span>Mini-Player</span>
                        </button>
                        <button type="button" id="btnTransportRail" class="tv-ctrl-btn is-active" data-tv-action="toggle-rail" title="Guia Lateral (G)" aria-label="Alternar Guia Lateral">
                            <i class="fa-solid fa-table-columns"></i><span>Guia</span>
                        </button>
                        <button type="button" id="btnTransportFullscreen" class="tv-ctrl-btn" data-tv-action="toggle-fullscreen" title="Tela Cheia (F)" aria-label="Tela Cheia">
                            <i class="fa-solid fa-expand"></i>
                        </button>
                    </div>
                </div>

                <div class="tv-context-bar">
                    <div class="tv-context-info">
                        <div class="tv-context-title-row">
                            <h3 id="tvContextTitle" class="tv-context-title">Sintonizando acervo...</h3>
                            <div id="tvPlaylistPillSlot" class="tv-playlist-pill-slot"></div>
                        </div>
                        <div id="tvContextMeta" class="tv-context-meta"></div>
                    </div>
                    <div class="tv-context-actions">
                        <div id="tvDiscoverySlot" class="tv-discovery-slot"></div>
                        <button type="button" id="btnTvOpenDetail" class="tv-action-btn" data-tv-action="open-detail">
                            <i class="fa-solid fa-circle-info"></i><span>Ficha</span>
                        </button>
                        <button type="button" id="btnTvQuickPlay" class="tv-action-btn is-success hidden" data-tv-action="quick-play">
                            <i class="fa-solid fa-play"></i><span>Jogar Agora</span>
                        </button>
                    </div>
                </div>

                <div id="tvTickerBar" class="tv-ticker-bar">
                    <span class="tv-ticker-badge">VAULT NEWS</span>
                    <div class="tv-ticker-viewport">
                        <div id="tvTickerTrack" class="tv-ticker-track"></div>
                    </div>
                    <button type="button" class="tv-ticker-close" data-tv-action="toggle-ticker" aria-label="Ocultar faixa de notícias" title="Ocultar faixa">
                        <i class="fa-solid fa-xmark"></i>
                    </button>
                </div>

                <div id="tvPipBar" class="tv-pip-bar" title="Arraste para fixar em qualquer canto">
                    <span id="tvPipTitle" class="tv-pip-title">GAME TV</span>
                    <div class="tv-pip-controls">
                        <button type="button" id="btnPipPrev" class="tv-pip-btn" data-tv-action="prev" aria-label="Vídeo anterior" title="Anterior">
                            ${PIP_BAR_SVG.prev}
                        </button>
                        <button type="button" id="btnPipPlayPause" class="tv-pip-btn is-primary" data-tv-action="play-pause" aria-label="Play ou Pausar" title="Play/Pausar">
                            <span class="tv-playpause-icon" data-tv-svg-toggle="playpause">${PIP_BAR_SVG.pause}</span>
                        </button>
                        <button type="button" id="btnPipNext" class="tv-pip-btn" data-tv-action="next" aria-label="Próximo vídeo" title="Próximo">
                            ${PIP_BAR_SVG.next}
                        </button>
                        ${
                            isDocumentPiPSupported()
                                ? `<button type="button" id="btnPipPopout" class="tv-pip-btn tv-pip-doc-btn" data-tv-action="open-doc-pip" aria-label="Destacar janela PiP" title="Destacar janela flutuante">${PIP_BAR_SVG.docPip}</button>`
                                : ''
                        }
                        <button type="button" id="btnPipExpand" class="tv-pip-btn" data-tv-action="toggle-pip" aria-label="Expandir para Theater" title="Expandir">
                            ${PIP_BAR_SVG.expand}
                        </button>
                        <button type="button" id="btnPipClose" class="tv-pip-btn" data-tv-action="close" aria-label="Fechar Game TV" title="Fechar">
                            ${PIP_BAR_SVG.close}
                        </button>
                    </div>
                </div>
            </section>

            <aside id="tvSideRail" class="tv-side-rail" aria-label="Programação e controles da Game TV">
                <div id="tvRailTabs" class="tv-rail-tabs" role="tablist">
                    ${RAIL_TABS.map(
                        (t) => `
                        <button type="button" class="tv-rail-tab ${t.key === 'channels' ? 'is-active' : ''}" role="tab" aria-selected="${t.key === 'channels' ? 'true' : 'false'}" data-tv-action="switch-tab" data-tv-tab="${t.key}">
                            <i class="fa-solid ${t.icon}" aria-hidden="true"></i><span>${t.label}</span>
                        </button>
                    `,
                    ).join('')}
                </div>
                <div id="tvRailBody" class="tv-rail-body" role="tabpanel"></div>
            </aside>
        </div>

        <div class="tv-max-controls">
            <button type="button" class="tv-max-ctrl-btn" data-tv-action="prev" aria-label="Anterior">
                <i class="fa-solid fa-backward-step"></i><span>Anterior</span>
            </button>
            <button type="button" class="tv-max-ctrl-btn is-primary" data-tv-action="play-pause" aria-label="Play ou Pausar">
                <i class="fa-solid fa-pause tv-playpause-icon"></i><span class="tv-playpause-label">Pausar</span>
            </button>
            <button type="button" class="tv-max-ctrl-btn" data-tv-action="next" aria-label="Próximo">
                <i class="fa-solid fa-forward-step"></i><span>Próximo</span>
            </button>
            <button type="button" class="tv-max-ctrl-btn" data-tv-action="mute" aria-label="Som ou Mudo">
                <i class="fa-solid fa-volume-high tv-mute-icon"></i><span class="tv-mute-label">Som</span>
            </button>
            <button type="button" class="tv-max-ctrl-btn" data-tv-action="exit-fullscreen" aria-label="Sair da tela cheia">
                <i class="fa-solid fa-compress"></i><span>Sair</span>
            </button>
        </div>

        <nav class="tv-mobile-bottom-bar" aria-label="Controles rápidos Game TV">
            <button type="button" class="tv-mobile-ctrl-btn" data-tv-action="prev" aria-label="Anterior">
                <i class="fa-solid fa-backward-step"></i><span>Anterior</span>
            </button>
            <button type="button" class="tv-mobile-ctrl-btn is-primary" data-tv-action="play-pause" aria-label="Play ou Pausar">
                <i class="fa-solid fa-pause tv-playpause-icon"></i><span class="tv-playpause-label">Pausar</span>
            </button>
            <button type="button" class="tv-mobile-ctrl-btn" data-tv-action="next" aria-label="Próximo">
                <i class="fa-solid fa-forward-step"></i><span>Próximo</span>
            </button>
            <button type="button" class="tv-mobile-ctrl-btn" data-tv-action="mute" aria-label="Som ou Mudo">
                <i class="fa-solid fa-volume-high tv-mute-icon"></i><span class="tv-mute-label">Som</span>
            </button>
            <button type="button" id="tvMobileChannelsBtn" class="tv-mobile-ctrl-btn" data-tv-action="focus-channels" aria-label="Canais">
                <i class="fa-solid fa-tower-broadcast"></i><span>Canais</span>
            </button>
        </nav>
    </div>
`

const renderChannelRow = ([chKey, meta]) => {
    const isActive = tvState.currentTVChannel === chKey
    const sched = tvState.epgSchedule[chKey] || {}
    const isDisc = Boolean(meta.isDiscovery)
    const nowTitle = sched.nowGame
        ? escapeHtml(sched.nowGame.title)
        : isDisc
            ? escapeHtml(meta.desc)
            : 'Sintonização Automática'
    const nextTitle = sched.nextGame
        ? escapeHtml(sched.nextGame.title)
        : isDisc
            ? 'Jogos fora da sua coleção'
            : 'Sorteio do Cofre'
    const badgeHtml = isActive
        ? '<span class="epg-tag-live">● NO AR</span>'
        : isDisc
            ? '<span class="epg-tag-discovery">DESCOBERTA</span>'
            : ''
    return `
        <button type="button" class="epg-channel-row ${isActive ? 'active' : ''} ${isDisc ? 'is-discovery' : ''}" data-tv-action="set-channel" data-tv-channel="${chKey}">
            <div class="epg-row-top">
                <span class="epg-ch-name">
                    <span class="epg-ch-num">${meta.num}</span>
                    <i class="fa-solid ${meta.icon}" aria-hidden="true"></i>
                    ${escapeHtml(meta.label)}
                </span>
                ${badgeHtml}
            </div>
            <div class="epg-now" title="${nowTitle}">${nowTitle}</div>
            <div class="epg-next">A seguir: ${nextTitle}</div>
        </button>
    `
}

const renderChannelsTabHtml = () => {
    const scopeHtml = SCOPE_CHIPS.map(
        (s) => `
        <button type="button" class="tv-scope-chip ${tvState.currentTVScope === s.key ? 'active' : ''}" data-tv-action="set-scope" data-tv-scope="${s.key}">
            ${s.label}
        </button>
    `,
    ).join('')

    const vaultRowsHtml = Object.entries(TV_CHANNELS).map(renderChannelRow).join('')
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
        <div class="tv-section-label"><span>MEU COFRE</span><span>6 CANAIS</span></div>
        <div class="tv-scope-row">${scopeHtml}</div>
        <div id="tvEPGChannelList" class="tv-epg-list">${vaultRowsHtml}</div>
        <div class="tv-section-label tv-section-label-discovery"><span>DESCOBRIR NOVOS JOGOS</span><span>4 CANAIS</span></div>
        <div id="tvDiscoveryFormatChips" class="tv-discovery-format-row" role="group" aria-label="Formato dos canais de descoberta">${discoveryFormatHtml}</div>
        <div id="tvEPGDiscoveryList" class="tv-epg-list">${discoveryRowsHtml}</div>
    `
}

const renderUpNextTabHtml = () => {
    const isDisc = isDiscoveryChannel(tvState.currentTVChannel)
    const pool = getActiveChannelPool(tvState.currentTVChannel)
    const currentGame = tvState.currentActiveResult?.game || null
    const queue = buildUpNextQueue(pool, currentGame, {
        recentTitles: tvState.recentGameTitles,
        limit: 6,
    })
    tvState.upNextGames = queue

    if (queue.length === 0) {
        return isDisc
            ? '<div class="tv-rail-empty">Sintonizando descobertas inéditas fora das suas listas...</div>'
            : '<div class="tv-rail-empty">Adicione mais jogos à coleção para montar a fila A Seguir.</div>'
    }

    const itemsHtml = queue
        .map((game, idx) => {
            const safeTitle = escapeHtml(game.title || 'Sem título')
            const safePlat = escapeHtml(game.platform || 'Vault')
            const safeStatus = escapeHtml(isDisc ? 'Descoberta' : game.status || 'Coleção')
            const metaText = game.metacritic ? ` • META ${escapeHtml(game.metacritic)}` : ''
            const cover = escapeHtml(sanitizeUrl(game.image_url, DEFAULT_GAME_COVER_DATA_URI))
            return `
            <button type="button" class="tv-queue-item" data-tv-action="play-upnext" data-tv-game-index="${idx}">
                <div class="tv-queue-thumb" style="background-image:url('${cover}')"></div>
                <div class="tv-queue-body">
                    <span class="tv-queue-title">${safeTitle}</span>
                    <span class="tv-queue-sub">${safePlat} • ${safeStatus}${metaText}</span>
                </div>
                <i class="fa-solid fa-play" aria-hidden="true"></i>
            </button>
        `
        })
        .join('')

    return `
        <div class="tv-section-label"><span>${isDisc ? 'Próximas Descobertas' : 'Próximos do Acervo'}</span><span>${queue.length} JOGOS</span></div>
        <div id="tvUpNextList" class="tv-upnext-list">${itemsHtml}</div>
    `
}

const renderVideosTabHtml = () => {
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
                <span class="tv-playlist-kicker"><i class="fa-solid fa-list-ol" aria-hidden="true"></i> Tocando Playlist</span>
                <span class="tv-playlist-sub">${escapeHtml(FORMAT_LABELS[playlist.format] || playlist.format)} (${playlist.index + 1} / ${playlist.videoIds.length})</span>
            </div>
            <button type="button" id="btnExitPlaylistRail" class="tv-playlist-exit-btn" data-tv-action="exit-playlist">
                <i class="fa-solid fa-arrow-rotate-left" aria-hidden="true"></i><span>Voltar ao Canal</span>
            </button>
        </div>
    `
        : ''

    const formatBtns = FORMAT_MODES.map(
        (m) => `
        <button type="button" class="tv-scope-chip ${activeFmt === m.key ? 'active' : ''}" data-tv-action="play-format" data-tv-format="${m.key}">
            <i class="fa-solid ${m.icon}" aria-hidden="true"></i> ${m.label}
        </button>
    `,
    ).join('')

    const candidateIds = playlist
        ? playlist.videoIds
        : Array.isArray(activeResult.candidateIds)
            ? activeResult.candidateIds
            : []
    const failedSet = new Set(Array.isArray(playlist?.failedIds) ? playlist.failedIds : [])
    const candidatesHtml =
        candidateIds.length > 0
            ? candidateIds
                  .slice(0, 10)
                  .map((vid, idx) => {
                      const isPlaying = activeResult.id === vid
                      const isFailed = failedSet.has(vid)
                      const isSeen = tvState.playedMediaSignatures.has(`yt:${vid}`)
                      const stateLabel = isPlaying
                          ? '● Tocando'
                          : isFailed
                              ? '× Indisponível'
                              : isSeen
                                  ? '✓ Visto'
                                  : 'Novo'
                      const thumbUrl = `https://i.ytimg.com/vi/${encodeURIComponent(vid)}/mqdefault.jpg`
                      return `
                      <button type="button" class="tv-queue-item ${isPlaying ? 'is-active' : ''}" data-tv-action="play-candidate" data-tv-video-id="${escapeHtml(vid)}" aria-current="${isPlaying ? 'true' : 'false'}">
                          <div class="tv-queue-thumb" style="background-image:url('${thumbUrl}')"></div>
                          <div class="tv-queue-body">
                              <span class="tv-queue-title">${escapeHtml(game.title)} #${idx + 1}</span>
                              <span class="tv-queue-sub">${escapeHtml(activeFmt)} • ${stateLabel}</span>
                          </div>
                      </button>
                  `
                  })
                  .join('')
            : '<div class="tv-rail-empty">Escolha um formato acima para buscar vídeos deste jogo.</div>'

    return `
        ${playlistBannerHtml}
        <div class="tv-section-label"><span>Formato para ${escapeHtml(game.title)}</span></div>
        <div class="tv-format-grid">${formatBtns}</div>
        <div class="tv-section-label"><span>Opções disponíveis</span><span>${candidateIds.length}</span></div>
        <div id="tvVideosCandidateList" class="tv-videos-list">${candidatesHtml}</div>
    `
}

const renderHistoryTabHtml = () => {
    const items = getHistoryItems()
    if (items.length === 0) {
        return '<div class="tv-rail-empty">Nenhum vídeo reproduzido nesta sessão ainda.</div>'
    }

    const activeCursor = tvState.history.cursor
    const listHtml = [...items]
        .reverse()
        .map((item, revIdx) => {
            const realIdx = items.length - 1 - revIdx
            const isCurrent = realIdx === activeCursor
            const cover = escapeHtml(sanitizeUrl(item.game?.image_url, DEFAULT_GAME_COVER_DATA_URI))
            return `
            <button type="button" class="tv-queue-item ${isCurrent ? 'is-active' : ''}" data-tv-action="play-history" data-tv-history-index="${realIdx}">
                <div class="tv-queue-thumb" style="background-image:url('${cover}')"></div>
                <div class="tv-queue-body">
                    <span class="tv-queue-title">${escapeHtml(item.game?.title || 'Sem título')}</span>
                    <span class="tv-queue-sub">${escapeHtml(item.format || 'TRAILER')}${isCurrent ? ' • ● ATUAL' : ''}</span>
                </div>
            </button>
        `
        })
        .join('')

    return `
        <div class="tv-section-label"><span>Histórico da Sessão</span><span>${items.length}</span></div>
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

    const pipBarEl = overlay.querySelector('#tvPipBar')
    const detachDrag = attachDraggablePip({
        containerEl: overlay,
        handleEl: pipBarEl,
        onCornerChange: (corner) => {
            tvState.pipCorner = corner
        },
    })

    const stageEl = overlay.querySelector('#tvVideoStage')

    const wakeHud = () => {
        if (!stageEl) return
        stageEl.classList.remove('is-hud-idle')
        clearNamedTimer('hudIdleTimeout')
        registerTimeout(
            () => {
                if (!tvState.isTVPaused && stageEl && !tvState.isPiPMode) {
                    stageEl.classList.add('is-hud-idle')
                }
            },
            3500,
            'hudIdleTimeout',
        )
    }

    if (stageEl) {
        stageEl.addEventListener('mousemove', wakeHud)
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

    // Delegação única de cliques para 100% dos controles da Game TV (zero onclick inline)
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay && !tvState.isPiPMode && !tvState.isPlayerMaximized) {
            callbacks.onClose()
            return
        }

        const btn = e.target.closest('[data-tv-action]')
        if (!btn || !overlay.contains(btn)) return

        const action = btn.dataset.tvAction
        if (action === 'close') callbacks.onClose()
        else if (action === 'toggle-pip') callbacks.onTogglePiP(undefined, { fromUserGesture: true })
        else if (action === 'open-doc-pip') callbacks.onOpenDocPiP?.()
        else if (action === 'toggle-rail') callbacks.onToggleRail()
        else if (action === 'toggle-fullscreen') callbacks.onToggleFullscreen()
        else if (action === 'exit-fullscreen') callbacks.onToggleFullscreen(false)
        else if (action === 'prev') callbacks.onPrev()
        else if (action === 'next') callbacks.onNext()
        else if (action === 'play-pause') callbacks.onTogglePlayPause()
        else if (action === 'mute') callbacks.onToggleMute()
        else if (action === 'open-detail') callbacks.onOpenDetail()
        else if (action === 'quick-play') callbacks.onQuickPlay()
        else if (action === 'toggle-ticker') callbacks.onToggleTicker()
        else if (action === 'switch-tab') callbacks.onSwitchTab(btn.dataset.tvTab)
        else if (action === 'set-channel') callbacks.onSetChannel(btn.dataset.tvChannel)
        else if (action === 'set-scope') callbacks.onSetScope(btn.dataset.tvScope)
        else if (action === 'play-upnext') callbacks.onPlayUpNext(Number(btn.dataset.tvGameIndex))
        else if (action === 'play-format') callbacks.onPlayFormat(btn.dataset.tvFormat)
        else if (action === 'play-candidate') callbacks.onPlayCandidate(btn.dataset.tvVideoId)
        else if (action === 'play-history') callbacks.onPlayHistory(Number(btn.dataset.tvHistoryIndex))
        else if (action === 'focus-channels') callbacks.onFocusChannels()
        else if (action === 'add-wishlist') callbacks.onAddWishlist?.()
        else if (action === 'dismiss-discovery') callbacks.onDismissDiscovery?.()
        else if (action === 'back-to-vault') callbacks.onSetChannel('MIX')
        else if (action === 'retry-channel') callbacks.onRetryChannel?.()
        else if (action === 'gallery-prev') callbacks.onGalleryPrev?.()
        else if (action === 'gallery-next') callbacks.onGalleryNext?.()
        else if (action === 'gallery-jump') callbacks.onGalleryJump?.(Number(btn.dataset.tvSlideIndex))
        else if (action === 'exit-playlist') callbacks.onExitPlaylist?.()
        else if (action === 'set-discovery-format') callbacks.onSetDiscoveryFormat?.(btn.dataset.discoveryFormat)
    })

    const renderTicker = () => {
        const tickerBar = overlay.querySelector('#tvTickerBar')
        const track = overlay.querySelector('#tvTickerTrack')
        if (!tickerBar || !track) return

        tickerBar.classList.toggle('is-hidden', !tvState.isTickerVisible)
        const tickerBtn = overlay.querySelector('#btnToggleTickerHeader')
        if (tickerBtn) tickerBtn.classList.toggle('is-active', tvState.isTickerVisible)

        const msgs = buildLiveTickerMessages()
        const singleChunk = msgs.map((m) => `<span class="tv-ticker-item">${escapeHtml(m)}</span>`).join('')
        track.innerHTML = singleChunk + singleChunk
        const durSec = computeTickerDurationSeconds(msgs.join(' • ').length)
        track.style.animationDuration = `${durSec}s`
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
    }

    const syncRailCollapsed = () => {
        const collapsed = Boolean(tvState.isRailCollapsed)
        overlay.classList.toggle('is-rail-collapsed', collapsed)
        overlay.querySelector('#btnTransportRail')?.classList.toggle('is-active', !collapsed)
    }

    const syncFullscreen = () => {
        const isMax = Boolean(tvState.isPlayerMaximized)
        overlay.classList.toggle('is-player-maximized', isMax)
        const stageBtn = overlay.querySelector('#btnStageFullscreenTV')
        if (stageBtn) {
            stageBtn.innerHTML = isMax
                ? '<i class="fa-solid fa-compress"></i>'
                : '<i class="fa-solid fa-expand"></i>'
            stageBtn.setAttribute('aria-label', isMax ? 'Sair da tela cheia' : 'Tela cheia')
        }
        const transportBtn = overlay.querySelector('#btnTransportFullscreen')
        if (transportBtn) {
            transportBtn.innerHTML = isMax
                ? '<i class="fa-solid fa-compress"></i>'
                : '<i class="fa-solid fa-expand"></i>'
            transportBtn.classList.toggle('is-active', isMax)
        }
    }

    const setTitle = (text) => {
        const clean = String(text || 'GAME TV')
        const headerTitle = overlay.querySelector('#tvHubTitle')
        const maxTitle = overlay.querySelector('#tvMaxGameTitle')
        const pipTitle = overlay.querySelector('#tvPipTitle')
        if (headerTitle) headerTitle.textContent = clean
        if (maxTitle) maxTitle.textContent = clean
        if (pipTitle) pipTitle.textContent = clean
    }

    const clearStageOverlay = () => {
        const slot = overlay.querySelector('#tvStageOverlay')
        if (slot) slot.innerHTML = ''
    }

    const renderStaticCanvas = () => {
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
                <div class="tv-bumper-logo">[ VAULT NETWORK ]</div>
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
            titleEl.textContent = statusTitle || (channelMeta ? `${channelMeta.num} • ${channelMeta.label}` : 'Game TV')
        }

        const metaEl = overlay.querySelector('#tvContextMeta')
        if (metaEl) metaEl.innerHTML = ''

        const fill = overlay.querySelector('#tvProgressFill')
        if (fill) fill.style.width = '0%'

        const timeEl = overlay.querySelector('#tvProgressTime')
        if (timeEl) timeEl.textContent = '0:00 / 0:00'

        const glow = overlay.querySelector('#tvAmbientGlow')
        if (glow) glow.style.backgroundImage = 'none'
    }

    const renderStaticProxyNotice = () => {
        resetContextForEmptyState(null, 'Game TV — Modo Estático')
        setTitle('Game TV — Modo Estático')
        const slot = overlay.querySelector('#tvStageOverlay')
        if (slot) {
            slot.innerHTML = `
                <div class="tv-state-screen">
                    <i class="fa-solid fa-satellite-dish" style="font-size:2rem; color:var(--accent-violet);"></i>
                    <strong>SMART PROXY OFFLINE NO GITHUB PAGES</strong>
                    <p class="tv-bumper-quote">A Game TV requer o backend Python (<code>server.py</code>) ativo. Execute localmente via <code>start.bat</code> ou configure o backend remoto em <code>PROXY_BASE</code>.</p>
                </div>
            `
        }
    }

    const renderNoSignal = () => {
        const channelMeta = ALL_TV_CHANNELS[tvState.currentTVChannel] || TV_CHANNELS.MIX
        resetContextForEmptyState(channelMeta, `${channelMeta.num} • Sem Sinal`)
        setTitle('Sem Sinal')
        const slot = overlay.querySelector('#tvStageOverlay')
        if (slot) {
            slot.innerHTML = `
                <div class="tv-state-screen">
                    <span>Sinal Perdido (Sem vídeos encontrados)</span>
                    <button type="button" class="tv-action-btn is-primary" data-tv-action="retry-channel">Tentar Novamente</button>
                </div>
            `
        }
    }

    const renderDiscoveryEmpty = (channelMeta) => {
        resetContextForEmptyState(channelMeta, `${channelMeta?.num || 'CH 201'} • ${channelMeta?.label || 'Descoberta'}`)
        setTitle(`${channelMeta?.num || 'CH 201'} — Sem Descobertas no Momento`)
        const slot = overlay.querySelector('#tvStageOverlay')
        if (slot) {
            slot.innerHTML = `
                <div class="tv-state-screen">
                    <i class="fa-solid fa-compass" style="font-size:2rem; color:var(--accent-cyan);"></i>
                    <strong>Nenhuma descoberta inédita disponível agora</strong>
                    <p class="tv-bumper-quote">Todos os candidatos deste canal já estão no seu acervo ou o serviço de descoberta está temporariamente indisponível.</p>
                    <div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:center;">
                        <button type="button" class="tv-action-btn is-primary" data-tv-action="retry-channel">Tentar Novamente</button>
                        <button type="button" class="tv-action-btn" data-tv-action="back-to-vault">Voltar ao Meu Cofre</button>
                    </div>
                </div>
            `
        }
        renderRail()
    }

    const renderDiscoverySlot = (result) => {
        const slot = overlay.querySelector('#tvDiscoverySlot')
        if (!slot) return

        const state = appStore.get()
        const isDisc = Boolean(result?.isDiscovery || result?.game?.isDiscovery)
        const canMutateWishlist = isDisc && !state.isSharedMode && Boolean(state.user)

        if (!canMutateWishlist) {
            slot.innerHTML = ''
            return
        }

        const game = result.game
        const titleKey = normalizeGameTitleKey(game.title)
        const userGames = state.allGamesStats || state.games || []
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
                <i class="fa-solid ${alreadyInWishlist ? 'fa-check' : 'fa-heart-circle-plus'}"></i>
                <span>${alreadyInWishlist ? '✓ Nos Desejados' : '+ Desejados'}</span>
            </button>
            <button type="button" id="btnTvDismissDiscovery" class="tv-action-btn is-ghost" data-tv-action="dismiss-discovery" title="Ocultar este jogo das descobertas">
                <i class="fa-solid fa-eye-slash"></i>
                <span>Não Tenho Interesse</span>
            </button>
        `
    }

    const setDiscoveryWishlistState = ({ loading = false, added = false } = {}) => {
        const btn = overlay.querySelector('#btnTvAddWishlist')
        const select = overlay.querySelector('#tvDiscoveryPlatformSelect')
        if (!btn) return
        if (loading) {
            btn.disabled = true
            btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i><span>Salvando...</span>'
            return
        }
        if (added) {
            btn.disabled = true
            btn.classList.remove('is-primary')
            btn.classList.add('is-added')
            btn.innerHTML = '<i class="fa-solid fa-check"></i><span>✓ Nos Desejados</span>'
            if (select) select.disabled = true
            return
        }
        btn.disabled = false
        btn.classList.add('is-primary')
        btn.classList.remove('is-added')
        btn.innerHTML = '<i class="fa-solid fa-heart-circle-plus"></i><span>+ Desejados</span>'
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

        const glow = overlay.querySelector('#tvAmbientGlow')
        if (glow) {
            const safeGlow = sanitizeUrl(slide.url, '')
            glow.style.backgroundImage = safeGlow ? `url('${encodeURI(safeGlow).replace(/'/g, '%27')}')` : 'none'
        }
    }

    const setGalleryAudioLabel = (labelText) => {
        const badge = overlay.querySelector('#tvGalleryAudioBadge')
        if (badge) {
            badge.innerHTML = `<i class="fa-solid fa-music" aria-hidden="true"></i> <span>${escapeHtml(labelText || 'Ambient Lo-Fi')}</span>`
        }
    }

    const syncPlaylistUI = () => {
        const slot = overlay.querySelector('#tvPlaylistPillSlot')
        if (!slot) return
        if (!isVideoPlaylistActive()) {
            slot.innerHTML = ''
            return
        }
        const pl = tvState.videoPlaylist
        slot.innerHTML = `
            <span id="tvPlaylistPill" class="tv-playlist-pill">PLAYLIST ${pl.index + 1}/${pl.videoIds.length}</span>
            <button type="button" id="btnExitPlaylistContext" class="tv-playlist-pill-exit" data-tv-action="exit-playlist" title="Voltar à programação do canal">
                <i class="fa-solid fa-xmark" aria-hidden="true"></i><span>Voltar ao Canal</span>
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

        const glow = overlay.querySelector('#tvAmbientGlow')
        if (glow) {
            const safeCover = sanitizeUrl(result.slides?.[0]?.url || result.game.image_url, '')
            glow.style.backgroundImage = safeCover ? `url('${encodeURI(safeCover).replace(/'/g, '%27')}')` : 'none'
        }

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
                                    <i class="fa-solid fa-music" aria-hidden="true"></i>
                                    <span>${escapeHtml(result.audioLabel || 'Ambient Lo-Fi')}</span>
                                </span>
                            </div>
                            <div class="tv-gallery-controls">
                                <button type="button" id="btnGalleryPrev" class="tv-gallery-nav-btn" data-tv-action="gallery-prev" aria-label="Foto anterior" title="Foto anterior">
                                    <i class="fa-solid fa-chevron-left"></i>
                                </button>
                                <div id="tvGalleryDots" class="tv-gallery-dots">${dotsHtml}</div>
                                <button type="button" id="btnGalleryNext" class="tv-gallery-nav-btn" data-tv-action="gallery-next" aria-label="Próxima foto" title="Próxima foto">
                                    <i class="fa-solid fa-chevron-right"></i>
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
            const chips = isDisc
                ? [
                      '<span class="tv-meta-chip is-discovery"><i class="fa-solid fa-compass"></i> DESCOBERTA</span>',
                      `<span class="tv-meta-chip"><i class="fa-solid fa-gamepad"></i> ${escapeHtml(result.game.targetPlatform || result.game.platform || 'Multiplataforma')}</span>`,
                      `<span class="tv-meta-chip is-format">${escapeHtml(result.format)}</span>`,
                  ]
                : [
                      `<span class="tv-meta-chip"><i class="fa-solid fa-gamepad"></i> ${escapeHtml(result.game.platform || 'Vault')}</span>`,
                      `<span class="tv-meta-chip is-format">${escapeHtml(result.format)}</span>`,
                      `<span class="tv-meta-chip">${escapeHtml(result.game.status || 'Coleção')}</span>`,
                  ]

            if (isDisc && result.game.released) {
                chips.push(`<span class="tv-meta-chip">${escapeHtml(String(result.game.released).slice(0, 4))}</span>`)
            }
            if (isDisc && Array.isArray(result.game.genres) && result.game.genres.length > 0) {
                chips.push(
                    `<span class="tv-meta-chip">${escapeHtml(result.game.genres.slice(0, 2).join(' • '))}</span>`,
                )
            }
            if (result.game.metacritic) {
                chips.push(`<span class="tv-meta-chip is-meta">META ${escapeHtml(result.game.metacritic)}</span>`)
            }
            if (!isDisc && hltbDisplay !== '--') {
                chips.push(`<span class="tv-meta-chip"><i class="fa-regular fa-clock"></i> ${escapeHtml(hltbDisplay)}</span>`)
            }
            // Privacidade: nunca exibe price_paid em Modo Visitante (?u=...) nem em descobertas
            if (!isDisc && !isShared && Number(result.game.price_paid) > 0) {
                const price = Number(result.game.price_paid).toLocaleString('pt-BR', {
                    style: 'currency',
                    currency: 'BRL',
                })
                chips.push(`<span class="tv-meta-chip"><i class="fa-solid fa-coins"></i> ${escapeHtml(price)}</span>`)
            }
            metaEl.innerHTML = chips.join('')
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
                const coverEl = overlay.querySelector('#tvOstCover')
                const ostTitleEl = overlay.querySelector('#tvOstTitle')
                const safeCover = sanitizeUrl(result.game.image_url, DEFAULT_GAME_COVER_DATA_URI)
                if (coverEl) coverEl.style.backgroundImage = `url('${encodeURI(safeCover).replace(/'/g, '%27')}')`
                if (ostTitleEl) ostTitleEl.textContent = result.game.title
                ostCard.classList.add('is-visible')
                registerTimeout(() => ostCard.classList.remove('is-visible'), 7500, 'ostCardHideTimeout')
            } else {
                ostCard.classList.remove('is-visible')
            }
        }

        syncMuteIcons()
        syncPlayPauseIcons()
        syncPlaylistUI()
        renderTicker()
        renderRail()
        wakeHud()
    }

    const flashFeedback = (iconClass) => {
        const badge = overlay.querySelector('#tvActionFeedback')
        if (!badge) return
        badge.innerHTML = `<i class="${escapeHtml(iconClass)}"></i>`
        badge.classList.add('is-visible')
        registerTimeout(() => badge.classList.remove('is-visible'), 450, 'actionFeedbackTimeout')
    }

    const scrollToRail = () => {
        overlay.querySelector('#tvSideRail')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }

    const scrollToStage = () => {
        const main = overlay.querySelector('.tv-hub-main')
        if (main) main.scrollTop = 0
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
        syncPiP,
        syncRailCollapsed,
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
        flashFeedback,
        scrollToRail,
        scrollToStage,
        unmount,
    }
}
