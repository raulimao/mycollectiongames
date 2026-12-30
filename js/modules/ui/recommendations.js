/**
 * Hub Dedicado `DESCOBERTA DNA` — Editorial Cinema × Precision Tech (Fase 16.1)
 *
 * - Delegação pura via data-dna-action (zero handlers ou estilos inline, sinopses via textContent)
 * - Barra Precision Tech em 1 linha + Popover "Seu Perfil" sob demanda (linguagem editorial humana)
 * - Hero Editorial Full-Bleed 16:9 com screenshots clicáveis + Discovery Queue (←/→, J/K, S, X)
 * - Grade 16:9 viva com preview de screenshot no hover + remoção não-destrutiva + Undo 5s
 * - Dossiê Modal 2 colunas (#recRadarModal) com banner 16:9, sinopse/screenshots /proxy/rawg/details
 *   e barras editoriais de afinidade (buildAffinityBreakdown, zero canvas Chart.js)
 */

import { appStore } from '../store.js'
import { CacheService, GameService } from '../../services/api.js'
import { postProxyJson } from '../../services/proxy.js'
import { HLTBService } from '../../services/hltbService.js'
import { escapeHtml, sanitizeUrl } from '../../utils/sanitize.js'
import { normalizeGameTitleKey } from '../../utils/tvHelpers.js'
import { extractShowcaseRichDetails } from '../../utils/showcaseHelpers.js'
import {
    DEFAULT_GAME_COVER_DATA_URI,
    applySafeImageFallback,
    createLatestRequestGuard,
    runViewTransition,
} from '../../utils/uiHelpers.js'
import {
    formatPlatformBadge,
    clearRecommendationCache,
    clearIgnoredGames,
    getRecommendationTrack,
    loadMoreTrack,
    prefetchNextTrackPage,
    computeAlignedCardSlice,
    getIgnoredGames,
    getIgnoredGamesMeta,
    ignoreGame,
    unignoreGame,
    resolveTargetPlatformForRec,
    buildDNA,
    buildVisualDNASummary,
    buildAffinityBreakdown,
} from '../recommender.js'
import { modalFocusManager, showToast } from './modals.js'
import { invalidateDiscoveryCaches } from '../tv/discovery.js'

const TRACK_CONFIG = [
    { key: 'top', label: 'Para Você' },
    { key: 'discovery', label: 'Explorar' },
    { key: 'essentials', label: 'Aclamados 85+' },
    { key: 'indie', label: 'Indies' },
]

const FALLBACK_PLATFORMS = [
    'PC',
    'PlayStation 5',
    'PlayStation 4',
    'Xbox Series X/S',
    'Xbox One',
    'Nintendo Switch',
    'Nintendo Switch 2',
    'Steam Deck',
    'Mobile',
]

const DETAILS_CACHE_TTL_MIN = 360
const UNDO_TIMEOUT_MS = 5000
const INITIAL_FETCH_COUNT = 16
const LOAD_MORE_FETCH_COUNT = 12
const PREFETCH_IDLE_DELAY_MS = 1200

const ICON_SVG = Object.freeze({
    compass:
        '<svg class="dna-svg-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>',
    sliders:
        '<svg class="dna-svg-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="7" x2="20" y2="7"/><circle cx="9" cy="7" r="2" fill="currentColor"/><line x1="4" y1="17" x2="20" y2="17"/><circle cx="15" cy="17" r="2" fill="currentColor"/></svg>',
    refresh:
        '<svg class="dna-svg-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>',
    bookmark:
        '<svg class="dna-svg-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>',
    check:
        '<svg class="dna-svg-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>',
    library:
        '<svg class="dna-svg-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 12l2.5 2.5L16 9"/></svg>',
    tv:
        '<svg class="dna-svg-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"/><polygon points="10 9 15 12 10 15 10 9" fill="currentColor" stroke="none"/></svg>',
    dismiss:
        '<svg class="dna-svg-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    chevLeft:
        '<svg class="dna-svg-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>',
    chevRight:
        '<svg class="dna-svg-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>',
    arrowRight:
        '<svg class="dna-svg-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>',
    info:
        '<svg class="dna-svg-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>',
    undo:
        '<svg class="dna-svg-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/></svg>',
})

const trackRequestGuard = createLatestRequestGuard()
const modalDetailsGuard = createLatestRequestGuard()
const richDetailsMemoryCache = new Map()

const hubState = {
    activeTrack: 'top',
    platformFilter: 'owned',
    heroIndex: 0,
    profileOpen: false,
    itemsByKey: new Map(),
    itemsMap: new Map(),
    hasMoreByKey: new Map(),
    addedWishlistIds: new Set(),
    activeModalRecId: null,
    activeModalAbort: null,
    lastRenderSignature: null,
    isLoadingTrack: false,
    isLoadingMore: false,
    globalListenersBound: false,
    undoEntry: null,
    undoTimerId: null,
    dismissTarget: null,
    scrollObserver: null,
    scrollFallbackHandler: null,
    resizeObserver: null,
    resizeTimerId: null,
    prefetchTimerId: null,
    lastMeasuredCols: 0,
}

const getTrackStateKey = (track = hubState.activeTrack, pf = hubState.platformFilter) => `${track}::${pf}`

const getMatchTierClass = (score) => {
    const val = Number(score) || 0
    if (val >= 85) return 'is-elite'
    if (val >= 72) return 'is-strong'
    return 'is-medium'
}

const getLibrarySource = () => {
    const state = appStore.get()
    return Array.isArray(state.allGamesStats) && state.allGamesStats.length > 0
        ? state.allGamesStats
        : state.games || []
}

const isRecInWishlist = (rec) => {
    if (!rec) return false
    if (hubState.addedWishlistIds.has(String(rec.id))) return true
    const key = normalizeGameTitleKey(rec.name)
    if (!key) return false
    return getLibrarySource().some(
        (g) => String(g?.status || '').toLowerCase() === 'desejado' && normalizeGameTitleKey(g?.title || '') === key,
    )
}

const buildLibrarySignature = (allGames = []) => {
    const list = Array.isArray(allGames) ? allGames : []
    const ignoredCount = getIgnoredGames().length
    const ignoredMetaCount = getIgnoredGamesMeta().length
    const base = list
        .map((g) => `${g?.id ?? g?.title ?? ''}:${g?.status ?? ''}:${g?.platform ?? ''}:${(g?.tags || []).length}`)
        .join('|')
    return `${base}::ig=${ignoredCount}:${ignoredMetaCount}`
}

const getRecMediaList = (rec, extraShots = []) => {
    const raw = [rec?.image, ...(Array.isArray(rec?.screenshots) ? rec.screenshots : []), ...(extraShots || [])]
    const seen = new Set()
    const out = []
    for (const candidate of raw) {
        const safe = sanitizeUrl(candidate, '')
        if (!safe || seen.has(safe)) continue
        seen.add(safe)
        out.push(safe)
        if (out.length >= 4) break
    }
    if (out.length === 0) out.push(DEFAULT_GAME_COVER_DATA_URI)
    return out
}

const applyCoverFallbacks = (rootEl) => {
    if (!rootEl) return
    rootEl.querySelectorAll('img[data-safe-cover="true"]').forEach((img) => {
        if (!img.getAttribute('src')) {
            applySafeImageFallback(img)
            return
        }
        if (img.complete && img.naturalWidth === 0) {
            applySafeImageFallback(img)
            return
        }
        img.addEventListener('error', () => applySafeImageFallback(img), { once: true })
    })
}

const applyDynamicCssVars = (rootEl) => {
    if (!rootEl) return
    rootEl.querySelectorAll('[data-dna-pct]').forEach((el) => {
        const pct = Math.max(4, Math.min(100, Number(el.dataset.dnaPct) || 0))
        el.style.setProperty('--dna-pct', `${pct}%`)
    })
    rootEl.querySelectorAll('[data-hero-bg]').forEach((el) => {
        const bgUrl = sanitizeUrl(el.dataset.heroBg, '')
        if (bgUrl) {
            el.style.setProperty('--dna-hero-bg', `url("${bgUrl.replace(/"/g, '\\"')}")`)
        }
    })
}

const getAvailablePlatformsForRec = (rec, allGames) => {
    const badge = formatPlatformBadge(rec)
    const list = [...badge.platforms]
    const target = rec.targetPlatform || resolveTargetPlatformForRec(rec, allGames)
    if (target && !list.includes(target)) list.unshift(target)
    FALLBACK_PLATFORMS.forEach((p) => {
        if (!list.includes(p)) list.push(p)
    })
    return { target: target || list[0] || 'PC', options: list }
}

const formatHumanAnchorLine = (titles = []) => {
    const clean = (Array.isArray(titles) ? titles : []).filter(Boolean).slice(0, 3)
    if (clean.length === 0) return 'Adicione gêneros aos seus jogos para refinar a curadoria.'
    if (clean.length === 1) return `Guiada por ${clean[0]}`
    if (clean.length === 2) return `Guiada por ${clean[0]} e ${clean[1]}`
    return `Guiada por ${clean[0]}, ${clean[1]} e ${clean[2]}`
}

const buildProfilePopoverMarkup = (allGames) => {
    const dna = buildDNA(allGames)
    const ignoredIds = getIgnoredGames()
    const ignoredMeta = getIgnoredGamesMeta()
    const summary = buildVisualDNASummary(dna, ignoredMeta, allGames)
    const negativeCount = summary.negativeSignalCount
    const totalHidden = ignoredIds.length

    const barsHtml =
        summary.topGenres.length > 0
            ? summary.topGenres
                  .map(
                      (g) => `
                        <div class="dna-profile-bar-row">
                            <span class="dna-profile-bar-label" title="${escapeHtml(g.name)}">${escapeHtml(g.name)}</span>
                            <div class="dna-profile-bar-track">
                                <div class="dna-profile-bar-fill" data-dna-pct="${g.percent}"></div>
                            </div>
                            <span class="dna-profile-bar-val">${g.percent}%</span>
                        </div>`,
                  )
                  .join('')
            : '<p class="dna-profile-empty">Seus gêneros favoritos aparecerão aqui conforme sua biblioteca crescer.</p>'

    const platHtml =
        summary.topPlatforms.length > 0
            ? summary.topPlatforms
                  .slice(0, 5)
                  .map((p) => `<span class="dna-profile-chip">${escapeHtml(p)}</span>`)
                  .join('')
            : '<span class="dna-profile-chip">Multiplataforma</span>'

    let dismissedText = 'Curadoria adaptada automaticamente aos jogos que você joga e conclui'
    if (negativeCount > 0) {
        dismissedText = `${negativeCount} ${negativeCount === 1 ? 'descarte refinando' : 'descartes refinando'} sua curadoria`
    } else if (totalHidden > 0) {
        dismissedText = `${totalHidden} ${totalHidden === 1 ? 'título ocultado' : 'títulos ocultados'} (perfil intacto)`
    }

    const resetBtnHtml =
        negativeCount > 0 || totalHidden > 0
            ? `<button type="button" class="dna-profile-reset-btn" data-dna-action="clear-ignored">Reajustar</button>`
            : ''

    return `
        <div class="dna-profile-popover-header">
            <div>
                <h3 class="dna-profile-popover-title">Seu Perfil de Gosto</h3>
                <p class="dna-profile-popover-sub">${escapeHtml(formatHumanAnchorLine(summary.anchorTitles))}</p>
            </div>
            <button type="button" class="dna-icon-ghost-btn" data-dna-action="close-profile" aria-label="Fechar perfil">
                ${ICON_SVG.dismiss}
            </button>
        </div>
        <div class="dna-profile-bars">${barsHtml}</div>
        <div class="dna-profile-section">
            <span class="dna-profile-section-label">Plataformas principais</span>
            <div class="dna-profile-chips">${platHtml}</div>
        </div>
        <div class="dna-profile-footer">
            <span class="dna-profile-status" id="dnaProfileStatusText">${escapeHtml(dismissedText)}</span>
            ${resetBtnHtml}
        </div>
    `
}

const buildCommandBarMarkup = (allGames) => {
    const dna = buildDNA(allGames)
    const summary = buildVisualDNASummary(dna, getIgnoredGamesMeta(), allGames)

    const tabsHtml = TRACK_CONFIG.map((t) => {
        const isActive = hubState.activeTrack === t.key
        return `
            <button type="button"
                    class="dna-tab-btn${isActive ? ' is-active' : ''}"
                    data-dna-action="select-track"
                    data-dna-track="${t.key}"
                    aria-pressed="${isActive ? 'true' : 'false'}">
                <span>${escapeHtml(t.label)}</span>
            </button>
        `
    }).join('')

    const platOptions = [
        { value: 'owned', label: 'Minhas Plataformas' },
        ...summary.topPlatforms.slice(0, 6).map((p) => ({ value: p, label: p })),
        { value: 'all', label: 'Todas as Plataformas' },
    ]

    if (
        hubState.platformFilter &&
        !platOptions.some((opt) => opt.value === hubState.platformFilter)
    ) {
        platOptions.splice(1, 0, { value: hubState.platformFilter, label: hubState.platformFilter })
    }

    const selectOptionsHtml = platOptions
        .map(
            (opt) =>
                `<option value="${escapeHtml(opt.value)}"${opt.value === hubState.platformFilter ? ' selected' : ''}>${escapeHtml(opt.label)}</option>`,
        )
        .join('')

    return `
        <header id="dnaCommandBar" class="dna-command-bar" aria-label="Controles de descoberta">
            <nav class="dna-track-tabs" role="tablist" aria-label="Trilhas de descoberta">
                ${tabsHtml}
            </nav>
            <div class="dna-command-controls">
                <label class="dna-platform-select-wrap" aria-label="Filtrar por plataforma">
                    <select id="dnaPlatformSelect" class="dna-platform-select" data-dna-control="platform-select">
                        ${selectOptionsHtml}
                    </select>
                </label>
                <div class="dna-profile-anchor">
                    <button type="button"
                            id="btnToggleDnaProfile"
                            class="dna-cmd-btn${hubState.profileOpen ? ' is-active' : ''}"
                            data-dna-action="toggle-profile"
                            aria-expanded="${hubState.profileOpen ? 'true' : 'false'}"
                            aria-controls="dnaProfilePopover">
                        ${ICON_SVG.sliders}
                        <span>Seu Perfil</span>
                    </button>
                    <div id="dnaProfilePopover"
                         class="dna-profile-popover${hubState.profileOpen ? '' : ' hidden'}"
                         role="region"
                         aria-label="Seu Perfil de Gosto">
                        ${buildProfilePopoverMarkup(allGames)}
                    </div>
                </div>
                <button type="button"
                        id="btnRefreshDiscoverHub"
                        class="dna-cmd-btn"
                        data-dna-action="refresh-track"
                        title="Buscar nova seleção">
                    ${ICON_SVG.refresh}
                    <span class="dna-cmd-label-desktop">Recalibrar</span>
                </button>
            </div>
        </header>
    `
}

const buildSkeletonMarkup = () => {
    const cards = Array.from(
        { length: 4 },
        () => `
            <div class="dna-card-skeleton" aria-hidden="true">
                <div class="dna-skeleton-block dna-card-skeleton-media"></div>
                <div class="dna-card-skeleton-body">
                    <span class="skeleton-bar is-wide"></span>
                    <span class="skeleton-bar is-medium"></span>
                    <span class="skeleton-bar is-short"></span>
                </div>
            </div>
        `,
    ).join('')

    return `
        <div class="dna-hero-skeleton" aria-hidden="true">
            <div class="dna-hero-skeleton-copy">
                <span class="skeleton-bar is-short"></span>
                <span class="skeleton-bar is-wide"></span>
                <span class="skeleton-bar is-full"></span>
                <span class="skeleton-bar is-medium"></span>
            </div>
            <div class="dna-skeleton-block dna-hero-skeleton-media"></div>
        </div>
        <div class="dna-grid">${cards}</div>
    `
}

const buildHeroMarkup = (rec, queueIndex = 0, totalCount = 1) => {
    if (!rec) return ''
    const safeName = escapeHtml(rec.name)
    const safeReason = escapeHtml(rec.reason || 'Selecionado pelo perfil da sua coleção')
    const mediaList = getRecMediaList(rec)
    const primaryImg = escapeHtml(mediaList[0])
    const platBadge = formatPlatformBadge(rec)
    const tierClass = getMatchTierClass(rec.matchScore)
    const year = rec.released ? escapeHtml(String(rec.released).slice(0, 4)) : ''
    const isAdded = isRecInWishlist(rec)

    const metaParts = []
    if (rec.metacritic) metaParts.push(`Metacritic ${escapeHtml(rec.metacritic)}`)
    if (year) metaParts.push(year)
    if (rec.genres?.length) metaParts.push(escapeHtml(rec.genres.slice(0, 2).join(' · ')))

    const shotsHtml =
        mediaList.length > 1
            ? `
                <div class="dna-hero-shots-strip" role="group" aria-label="Galeria de prévia">
                    ${mediaList
                        .map(
                            (url, idx) => `
                                <button type="button"
                                        class="dna-hero-shot-thumb${idx === 0 ? ' is-active' : ''}"
                                        data-dna-action="select-hero-shot"
                                        data-shot-url="${escapeHtml(url)}"
                                        aria-label="Ver imagem ${idx + 1} de ${safeName}"
                                        aria-pressed="${idx === 0 ? 'true' : 'false'}">
                                    <img src="${escapeHtml(url)}" alt="" data-safe-cover="true" loading="lazy" decoding="async" />
                                </button>
                            `,
                        )
                        .join('')}
                </div>
            `
            : ''

    const showQueueControls = totalCount > 1

    return `
        <article class="dna-hero" id="dnaHeroCard" data-dna-id="${escapeHtml(rec.id)}" data-hero-bg="${primaryImg}">
            <div class="dna-hero-backdrop" id="dnaHeroBackdrop" aria-hidden="true"></div>
            <div class="dna-hero-scrim" aria-hidden="true"></div>

            <div class="dna-hero-layout">
                <div class="dna-hero-copy">
                    <div class="dna-hero-eyebrow">
                        <span class="dna-match-badge ${tierClass}">${escapeHtml(rec.matchScore)}% afinidade</span>
                        <span class="rec-platform-badge" title="${platBadge.safeTooltip}">
                            <span class="rec-platform-badge-text">${platBadge.safeLabel}</span>
                        </span>
                        ${metaParts.length ? `<span class="dna-hero-meta-line">${metaParts.join(' · ')}</span>` : ''}
                    </div>

                    <h2 class="dna-hero-title">
                        <button type="button" class="dna-title-trigger" data-dna-action="open-modal" data-dna-id="${escapeHtml(rec.id)}">
                            ${safeName}
                        </button>
                    </h2>

                    <p class="dna-hero-reason">${safeReason}</p>

                    <div class="dna-hero-actions">
                        <button type="button"
                                class="dna-btn dna-btn-primary${isAdded ? ' is-added' : ''}"
                                data-dna-action="add-wishlist"
                                data-dna-id="${escapeHtml(rec.id)}"
                                ${isAdded ? 'disabled' : ''}>
                            ${isAdded ? ICON_SVG.check : ICON_SVG.bookmark}
                            <span>${isAdded ? 'Nos Desejados' : '+ Desejados'}</span>
                        </button>
                        <button type="button"
                                class="dna-btn dna-btn-secondary"
                                data-dna-action="mark-owned"
                                data-dna-id="${escapeHtml(rec.id)}">
                            ${ICON_SVG.library}
                            <span>Já Tenho</span>
                        </button>
                        <button type="button"
                                class="dna-btn dna-btn-secondary"
                                data-dna-action="open-in-tv"
                                data-dna-id="${escapeHtml(rec.id)}">
                            ${ICON_SVG.tv}
                            <span>Ver na Game TV</span>
                        </button>
                        <button type="button"
                                class="dna-btn dna-btn-ghost"
                                data-dna-action="open-modal"
                                data-dna-id="${escapeHtml(rec.id)}">
                            ${ICON_SVG.info}
                            <span>Dossiê</span>
                        </button>
                        <button type="button"
                                class="dna-btn dna-btn-ghost is-dismiss"
                                data-dna-action="ignore-rec"
                                data-dna-id="${escapeHtml(rec.id)}"
                                title="Dispensar recomendação">
                            ${ICON_SVG.dismiss}
                            <span>Dispensar</span>
                        </button>
                    </div>

                    ${
                        showQueueControls
                            ? `
                                <div class="dna-queue-bar" aria-label="Fila de descoberta">
                                    <div class="dna-queue-nav">
                                        <button type="button" class="dna-queue-btn" data-dna-action="queue-prev" aria-label="Destaque anterior">
                                            ${ICON_SVG.chevLeft}
                                        </button>
                                        <span class="dna-queue-counter" id="dnaQueueCounter">${queueIndex + 1} / ${totalCount}</span>
                                        <button type="button" class="dna-queue-btn" data-dna-action="queue-next" aria-label="Próximo destaque">
                                            ${ICON_SVG.chevRight}
                                        </button>
                                    </div>
                                    <span class="dna-queue-kbd-hint">J / K navegar · S salvar · X dispensar</span>
                                </div>
                            `
                            : ''
                    }
                </div>

                <div class="dna-hero-showcase">
                    <button type="button"
                            class="dna-hero-media-frame"
                            data-dna-action="open-modal"
                            data-dna-id="${escapeHtml(rec.id)}"
                            aria-label="Abrir dossiê de ${safeName}">
                        <img id="dnaHeroMainImg"
                             class="dna-hero-cover"
                             src="${primaryImg}"
                             alt="${safeName}"
                             data-safe-cover="true"
                             loading="eager"
                             decoding="async" />
                    </button>
                    ${shotsHtml}
                </div>
            </div>
        </article>
    `
}

const buildCardMarkup = (rec) => {
    const safeName = escapeHtml(rec.name)
    const safeReason = escapeHtml(rec.reason || 'Alinhado ao seu histórico')
    const mediaList = getRecMediaList(rec)
    const safeImg = escapeHtml(mediaList[0])
    const hoverShot = mediaList.length > 1 ? escapeHtml(mediaList[1]) : ''
    const platBadge = formatPlatformBadge(rec)
    const tierClass = getMatchTierClass(rec.matchScore)
    const isAdded = isRecInWishlist(rec)

    const metaBits = []
    if (rec.genres?.length) metaBits.push(escapeHtml(rec.genres.slice(0, 2).join(' · ')))
    if (rec.metacritic) metaBits.push(`Meta ${escapeHtml(rec.metacritic)}`)
    const metaLine = metaBits.join(' · ')

    return `
        <article class="dna-card" id="dna-card-${escapeHtml(rec.id)}" data-dna-id="${escapeHtml(rec.id)}">
            <button type="button"
                    class="dna-card-media"
                    data-dna-action="open-modal"
                    data-dna-id="${escapeHtml(rec.id)}"
                    aria-label="Abrir dossiê de ${safeName}">
                <img class="dna-card-img is-primary" src="${safeImg}" alt="${safeName}" data-safe-cover="true" loading="lazy" decoding="async" />
                ${
                    hoverShot
                        ? `<img class="dna-card-img is-hover-shot" src="${hoverShot}" alt="" data-safe-cover="true" loading="lazy" decoding="async" aria-hidden="true" />`
                        : ''
                }
                <div class="dna-card-scrim" aria-hidden="true"></div>
                <div class="dna-card-badges">
                    <span class="rec-platform-badge" title="${platBadge.safeTooltip}">
                        <span class="rec-platform-badge-text">${platBadge.safeLabel}</span>
                    </span>
                    <span class="dna-match-badge ${tierClass}">${escapeHtml(rec.matchScore)}%</span>
                </div>
            </button>

            <div class="dna-card-body">
                <h3 class="dna-card-title" title="${safeName}">
                    <button type="button" class="dna-title-trigger" data-dna-action="open-modal" data-dna-id="${escapeHtml(rec.id)}">
                        ${safeName}
                    </button>
                </h3>
                ${metaLine ? `<div class="dna-card-meta">${metaLine}</div>` : ''}
                <p class="dna-card-reason">${safeReason}</p>

                <div class="dna-card-footer">
                    <button type="button"
                            class="dna-card-cta${isAdded ? ' is-added' : ''}"
                            data-dna-action="add-wishlist"
                            data-dna-id="${escapeHtml(rec.id)}"
                            ${isAdded ? 'disabled' : ''}>
                        ${isAdded ? ICON_SVG.check : ICON_SVG.bookmark}
                        <span>${isAdded ? 'Desejado' : '+ Desejados'}</span>
                    </button>

                    <div class="dna-card-icon-actions">
                        <button type="button"
                                class="dna-icon-action-btn"
                                data-dna-action="mark-owned"
                                data-dna-id="${escapeHtml(rec.id)}"
                                title="Já tenho na coleção"
                                aria-label="Marcar ${safeName} como Já Tenho">
                            ${ICON_SVG.library}
                        </button>
                        <button type="button"
                                class="dna-icon-action-btn"
                                data-dna-action="open-in-tv"
                                data-dna-id="${escapeHtml(rec.id)}"
                                title="Ver na Game TV"
                                aria-label="Ver ${safeName} na Game TV">
                            ${ICON_SVG.tv}
                        </button>
                        <button type="button"
                                class="dna-icon-action-btn is-dismiss"
                                data-dna-action="ignore-rec"
                                data-dna-id="${escapeHtml(rec.id)}"
                                title="Dispensar"
                                aria-label="Dispensar ${safeName}">
                            ${ICON_SVG.dismiss}
                        </button>
                    </div>
                </div>
            </div>
        </article>
    `
}

const buildEmptyStateMarkup = () => `
    <div class="dna-empty-state">
        <div class="dna-empty-icon">${ICON_SVG.compass}</div>
        <h3>Nenhum título inédito neste filtro</h3>
        <p>Tente trocar a plataforma ou explorar outra trilha editorial para descobrir novos jogos.</p>
        <div class="dna-empty-actions">
            <button type="button" class="dna-btn dna-btn-primary" data-dna-action="refresh-track">
                ${ICON_SVG.refresh}
                <span>Buscar novamente</span>
            </button>
            <button type="button" class="dna-btn dna-btn-secondary" data-dna-action="select-platform-all">
                <span>Ver todas as plataformas</span>
            </button>
        </div>
    </div>
`

const renderHeroOnly = (hubEl, list) => {
    const heroSlot = hubEl?.querySelector('#dnaHeroStage')
    if (!heroSlot) return
    if (!Array.isArray(list) || list.length === 0) {
        const stageEl = hubEl.querySelector('#dnaTrackStage')
        if (stageEl) stageEl.innerHTML = buildEmptyStateMarkup()
        return
    }
    const safeIdx = Math.max(0, Math.min(hubState.heroIndex, list.length - 1))
    hubState.heroIndex = safeIdx
    heroSlot.innerHTML = buildHeroMarkup(list[safeIdx], safeIdx, list.length)
    applyCoverFallbacks(heroSlot)
    applyDynamicCssVars(heroSlot)
}

const disconnectDiscoverObservers = () => {
    if (hubState.scrollObserver) {
        hubState.scrollObserver.disconnect()
        hubState.scrollObserver = null
    }
    if (hubState.scrollFallbackHandler && typeof window !== 'undefined') {
        window.removeEventListener('scroll', hubState.scrollFallbackHandler)
        hubState.scrollFallbackHandler = null
    }
    if (hubState.resizeObserver) {
        hubState.resizeObserver.disconnect()
        hubState.resizeObserver = null
    }
    if (hubState.resizeTimerId) {
        clearTimeout(hubState.resizeTimerId)
        hubState.resizeTimerId = null
    }
    if (hubState.prefetchTimerId) {
        clearTimeout(hubState.prefetchTimerId)
        hubState.prefetchTimerId = null
    }
}

const measureGridColumns = (gridEl) => {
    if (gridEl && typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        const tpl = window.getComputedStyle(gridEl).gridTemplateColumns || ''
        const parts = tpl.split(' ').filter((token) => token && token !== 'none')
        if (parts.length >= 1) return parts.length
    }
    const w = typeof window !== 'undefined' ? window.innerWidth : 1440
    if (w >= 1800) return 4
    if (w >= 1024) return 3
    if (w >= 768) return 2
    return 1
}

const buildCardFragment = (recs = []) => {
    const frag = document.createDocumentFragment()
    if (!Array.isArray(recs) || recs.length === 0) return frag
    const wrapper = document.createElement('div')
    wrapper.innerHTML = recs.map((rec) => buildCardMarkup(rec)).join('')
    while (wrapper.firstElementChild) {
        frag.appendChild(wrapper.firstElementChild)
    }
    return frag
}

const buildInlineSkeletonCards = (count = 3) =>
    Array.from(
        { length: Math.max(1, count) },
        () => `
            <div class="dna-card-skeleton is-inline-load" aria-hidden="true">
                <div class="dna-skeleton-block dna-card-skeleton-media"></div>
                <div class="dna-card-skeleton-body">
                    <span class="skeleton-bar is-wide"></span>
                    <span class="skeleton-bar is-medium"></span>
                    <span class="skeleton-bar is-short"></span>
                </div>
            </div>
        `,
    ).join('')

const updatePaginationFooter = (hubEl, { hasError = false } = {}) => {
    const footerEl = hubEl?.querySelector('#dnaPaginationFooter')
    const gridEl = hubEl?.querySelector('#dnaCardsGrid')
    if (!footerEl || !gridEl) return

    const key = getTrackStateKey()
    const hasMore = hubState.hasMoreByKey.get(key) !== false
    const totalVisible = gridEl.querySelectorAll('.dna-card').length + (hubEl.querySelector('#dnaHeroCard') ? 1 : 0)

    const metaEl = footerEl.querySelector('#dnaPaginationMeta')
    const fallbackBtn = footerEl.querySelector('#btnLoadMoreDna')
    const endEl = footerEl.querySelector('#dnaPaginationEnd')

    if (hasMore) {
        if (metaEl) {
            metaEl.textContent = `Exibindo ${totalVisible} sugestões`
            metaEl.classList.remove('hidden')
        }
        if (endEl) endEl.classList.add('hidden')
        if (fallbackBtn) {
            fallbackBtn.classList.remove('hidden')
            fallbackBtn.disabled = hubState.isLoadingMore
            fallbackBtn.textContent = hasError
                ? 'Tentar novamente'
                : hubState.isLoadingMore
                  ? 'Carregando mais...'
                  : 'Carregar mais'
        }
    } else {
        if (metaEl) metaEl.classList.add('hidden')
        if (fallbackBtn) fallbackBtn.classList.add('hidden')
        if (endEl) {
            endEl.textContent = `Fim das sugestões nesta trilha · ${totalVisible} ${totalVisible === 1 ? 'título' : 'títulos'}`
            endEl.classList.remove('hidden')
        }
    }
}

const schedulePredictivePrefetch = (expectedKey) => {
    if (hubState.prefetchTimerId) {
        clearTimeout(hubState.prefetchTimerId)
        hubState.prefetchTimerId = null
    }
    if (hubState.hasMoreByKey.get(expectedKey) === false) return

    hubState.prefetchTimerId = setTimeout(() => {
        hubState.prefetchTimerId = null
        const hubEl = document.getElementById('discoverHubSection')
        if (!hubEl || hubEl.classList.contains('hidden')) return
        if (getTrackStateKey() !== expectedKey) return
        if (hubState.isLoadingTrack || hubState.isLoadingMore) return

        prefetchNextTrackPage(hubState.activeTrack, getLibrarySource(), LOAD_MORE_FETCH_COUNT, {
            platformFilter: hubState.platformFilter,
        }).catch(() => {
            /* best-effort silent background prefetch */
        })
    }, PREFETCH_IDLE_DELAY_MS)
}

const syncGridAlignmentForKey = (hubEl) => {
    const gridEl = hubEl?.querySelector('#dnaCardsGrid')
    if (!gridEl) return

    const key = getTrackStateKey()
    const list = hubState.itemsByKey.get(key) || []
    if (list.length <= 1) return

    const heroRec = list[hubState.heroIndex]
    const gridCandidates = list.filter((item) => !heroRec || String(item.id) !== String(heroRec.id))
    const hasMore = hubState.hasMoreByKey.get(key) !== false
    const cols = measureGridColumns(gridEl)
    hubState.lastMeasuredCols = cols

    const { visibleCount } = computeAlignedCardSlice(gridCandidates.length, cols, { hasMore })
    const currentCards = Array.from(gridEl.querySelectorAll('.dna-card'))

    if (currentCards.length < visibleCount) {
        const renderedSet = new Set(currentCards.map((el) => el.dataset.dnaId))
        const toAppend = gridCandidates
            .slice(0, visibleCount)
            .filter((item) => !renderedSet.has(String(item.id)))
        if (toAppend.length > 0) {
            gridEl.appendChild(buildCardFragment(toAppend))
            applyCoverFallbacks(gridEl)
        }
    } else if (hasMore && currentCards.length > visibleCount) {
        // Trim apenas do excedente da cauda quando redimensiona para outra largura (preserva cards anteriores no DOM)
        for (let i = currentCards.length - 1; i >= visibleCount; i -= 1) {
            currentCards[i].remove()
        }
    }

    updatePaginationFooter(hubEl)
}

const setupDiscoverObservers = (hubEl) => {
    disconnectDiscoverObservers()

    const sentinel = hubEl?.querySelector('#dnaLoadSentinel')
    const gridEl = hubEl?.querySelector('#dnaCardsGrid')
    const key = getTrackStateKey()

    if (sentinel && hubState.hasMoreByKey.get(key) !== false) {
        if (typeof IntersectionObserver !== 'undefined') {
            hubState.scrollObserver = new IntersectionObserver(
                (entries) => {
                    // Evita disparo involuntário no cold start antes da rolagem do usuário (scrollY === 0)
                    if (typeof window !== 'undefined' && window.scrollY < 24) return
                    if (entries.some((entry) => entry.isIntersecting)) {
                        handleLoadMoreAction(hubEl)
                    }
                },
                { rootMargin: '500px 0px' },
            )
            hubState.scrollObserver.observe(sentinel)
        }

        if (typeof window !== 'undefined') {
            hubState.scrollFallbackHandler = () => {
                if (window.scrollY < 24) return
                const curSentinel = hubEl?.querySelector('#dnaLoadSentinel')
                if (!curSentinel) return
                const rect = curSentinel.getBoundingClientRect()
                if (rect.top <= window.innerHeight + 500) {
                    handleLoadMoreAction(hubEl)
                }
            }
            window.addEventListener('scroll', hubState.scrollFallbackHandler, { passive: true })
        }
    }

    if (gridEl && typeof window !== 'undefined' && typeof window.ResizeObserver === 'function') {
        hubState.resizeObserver = new window.ResizeObserver(() => {
            if (hubState.resizeTimerId) clearTimeout(hubState.resizeTimerId)
            hubState.resizeTimerId = setTimeout(() => {
                hubState.resizeTimerId = null
                const nextCols = measureGridColumns(gridEl)
                if (nextCols !== hubState.lastMeasuredCols) {
                    syncGridAlignmentForKey(hubEl)
                }
            }, 180)
        })
        hubState.resizeObserver.observe(gridEl)
    }
}

const renderTrackContent = (hubEl, items = []) => {
    const stageEl = hubEl.querySelector('#dnaTrackStage')
    if (!stageEl) return

    disconnectDiscoverObservers()

    const list = Array.isArray(items) ? items : []
    list.forEach((rec) => hubState.itemsMap.set(String(rec.id), rec))

    if (list.length === 0) {
        stageEl.innerHTML = buildEmptyStateMarkup()
        return
    }

    const key = getTrackStateKey()
    if (!hubState.hasMoreByKey.has(key)) {
        hubState.hasMoreByKey.set(key, true)
    }

    hubState.heroIndex = Math.max(0, Math.min(hubState.heroIndex, list.length - 1))
    const heroRec = list[hubState.heroIndex]
    const gridCandidates = list.filter((item) => String(item.id) !== String(heroRec.id))
    const hasMore = hubState.hasMoreByKey.get(key) !== false

    const heroHtml = buildHeroMarkup(heroRec, hubState.heroIndex, list.length)

    stageEl.innerHTML = `
        <div id="dnaHeroStage" class="dna-hero-stage">${heroHtml}</div>
        <div class="dna-grid-section">
            <div class="dna-grid" id="dnaCardsGrid"></div>
            <footer class="dna-pagination-footer" id="dnaPaginationFooter" aria-live="polite">
                <div id="dnaLoadSentinel" class="dna-load-sentinel" aria-hidden="true"></div>
                <span id="dnaPaginationMeta" class="dna-pagination-meta"></span>
                <button type="button" id="btnLoadMoreDna" class="btn-load-more-subtle" data-dna-action="load-more">
                    Carregar mais
                </button>
                <div id="dnaPaginationEnd" class="dna-pagination-end hidden"></div>
            </footer>
        </div>
    `

    const gridEl = stageEl.querySelector('#dnaCardsGrid')
    if (gridEl) {
        const cols = measureGridColumns(gridEl)
        hubState.lastMeasuredCols = cols
        const { visibleCount } = computeAlignedCardSlice(gridCandidates.length, cols, { hasMore })
        const initialSlice = gridCandidates.slice(0, visibleCount)
        gridEl.appendChild(buildCardFragment(initialSlice))
    }

    applyCoverFallbacks(stageEl)
    applyDynamicCssVars(stageEl)
    updatePaginationFooter(hubEl)
    setupDiscoverObservers(hubEl)
    schedulePredictivePrefetch(key)
}

const refreshProfilePopover = (hubEl) => {
    const popover = hubEl?.querySelector('#dnaProfilePopover')
    if (!popover) return
    popover.innerHTML = buildProfilePopoverMarkup(getLibrarySource())
    applyDynamicCssVars(popover)
}

const setProfileOpen = (hubEl, open) => {
    hubState.profileOpen = Boolean(open)
    const popover = hubEl?.querySelector('#dnaProfilePopover')
    const btn = hubEl?.querySelector('#btnToggleDnaProfile')
    if (popover) popover.classList.toggle('hidden', !hubState.profileOpen)
    if (btn) {
        btn.classList.toggle('is-active', hubState.profileOpen)
        btn.setAttribute('aria-expanded', hubState.profileOpen ? 'true' : 'false')
    }
    if (hubState.profileOpen) refreshProfilePopover(hubEl)
}

const loadActiveTrack = async (hubEl, { forceReload = false } = {}) => {
    const allGames = getLibrarySource()
    const requestKey = getTrackStateKey()
    const stageEl = hubEl.querySelector('#dnaTrackStage')
    if (!stageEl) return

    const reqId = trackRequestGuard.next()

    if (!forceReload && hubState.itemsByKey.has(requestKey)) {
        hubState.heroIndex = 0
        renderTrackContent(hubEl, hubState.itemsByKey.get(requestKey))
        return
    }

    hubState.isLoadingTrack = true
    hubState.isLoadingMore = false
    hubState.heroIndex = 0
    disconnectDiscoverObservers()
    if (forceReload) {
        hubState.hasMoreByKey.set(requestKey, true)
    }
    stageEl.innerHTML = buildSkeletonMarkup()

    try {
        const items = await getRecommendationTrack(hubState.activeTrack, allGames, {
            count: INITIAL_FETCH_COUNT,
            platformFilter: hubState.platformFilter,
            skipCache: forceReload,
        })

        // Bug #1 fix: descarta resposta atrasada se o usuário já trocou de trilha/plataforma
        if (!trackRequestGuard.isLatest(reqId) || getTrackStateKey() !== requestKey) {
            return
        }

        hubState.itemsByKey.set(requestKey, items)
        hubState.hasMoreByKey.set(requestKey, items.length > 0)
        renderTrackContent(hubEl, items)
    } catch (err) {
        if (!trackRequestGuard.isLatest(reqId) || getTrackStateKey() !== requestKey) {
            return
        }
        console.error('[DiscoverHub] Erro ao carregar trilha:', err)
        stageEl.innerHTML = `
            <div class="dna-empty-state">
                <div class="dna-empty-icon">${ICON_SVG.compass}</div>
                <h3>Não foi possível carregar agora</h3>
                <p>Verifique sua conexão e tente novamente em instantes.</p>
                <button type="button" class="dna-btn dna-btn-primary" data-dna-action="refresh-track">
                    ${ICON_SVG.refresh}
                    <span>Tentar novamente</span>
                </button>
            </div>
        `
    } finally {
        if (trackRequestGuard.isLatest(reqId)) {
            hubState.isLoadingTrack = false
        }
    }
}

const syncWishlistButtonsForId = (recId) => {
    const idStr = String(recId)
    document.querySelectorAll('[data-dna-action="add-wishlist"]').forEach((btn) => {
        if (btn.dataset.dnaId !== idStr) return
        btn.disabled = true
        btn.classList.add('is-added')
        const isCompactCard = btn.classList.contains('dna-card-cta')
        btn.innerHTML = `${ICON_SVG.check}<span>${isCompactCard ? 'Desejado' : 'Nos Desejados'}</span>`
    })

    if (String(hubState.activeModalRecId) === idStr) {
        const modalAddBtn = document.getElementById('recRadarAddBtn')
        if (modalAddBtn) {
            modalAddBtn.disabled = true
            modalAddBtn.classList.add('is-added')
            modalAddBtn.innerHTML = `${ICON_SVG.check}<span>Nos Desejados</span>`
        }
    }
}

const purgeRecAcrossTracks = (recId) => {
    const idStr = String(recId)
    const snapshots = []
    for (const [key, list] of hubState.itemsByKey.entries()) {
        if (!Array.isArray(list)) continue
        const idx = list.findIndex((item) => String(item.id) === idStr)
        if (idx !== -1) {
            snapshots.push({ key, index: idx })
            hubState.itemsByKey.set(
                key,
                list.filter((item) => String(item.id) !== idStr),
            )
        }
    }
    return snapshots
}

const findCardNodeById = (gridEl, id) => {
    if (!gridEl) return null
    const target = String(id)
    return Array.from(gridEl.querySelectorAll('.dna-card')).find((el) => el.dataset.dnaId === target) || null
}

const removeRecNonDestructively = (hubEl, recId) => {
    const idStr = String(recId)
    const activeKey = getTrackStateKey()
    const prevList = hubState.itemsByKey.get(activeKey) || []
    const prevHero = prevList[hubState.heroIndex]
    const wasHero = prevHero && String(prevHero.id) === idStr

    const snapshots = purgeRecAcrossTracks(recId)
    const nextList = hubState.itemsByKey.get(activeKey) || []

    if (!hubEl) return snapshots

    if (nextList.length === 0) {
        const stageEl = hubEl.querySelector('#dnaTrackStage')
        if (stageEl) stageEl.innerHTML = buildEmptyStateMarkup()
        refreshProfilePopover(hubEl)
        return snapshots
    }

    const gridEl = hubEl.querySelector('#dnaCardsGrid')
    if (wasHero) {
        // Avança suavemente para o próximo destaque sem destruir #dnaCardsGrid!
        hubState.heroIndex = Math.min(hubState.heroIndex, nextList.length - 1)
        const nextHero = nextList[hubState.heroIndex]
        renderHeroOnly(hubEl, nextList)
        // Se o novo Hero estava na grade, remove apenas o nó duplicado dele na grade
        const promotedCard = findCardNodeById(gridEl, nextHero.id)
        if (promotedCard) promotedCard.remove()
    } else {
        // Remove somente o card afetado (zero rebuild do stage, zero salto de scroll)
        const cardEl = findCardNodeById(gridEl, idStr)
        if (cardEl) cardEl.remove()
        // Atualiza índice/contador do Hero caso o item removido estivesse antes dele na lista
        const heroId = prevHero ? String(prevHero.id) : null
        const nextHeroIdx = heroId ? nextList.findIndex((i) => String(i.id) === heroId) : 0
        hubState.heroIndex = nextHeroIdx >= 0 ? nextHeroIdx : 0
        const counterEl = hubEl.querySelector('#dnaQueueCounter')
        if (counterEl) counterEl.textContent = `${hubState.heroIndex + 1} / ${nextList.length}`
    }

    refreshProfilePopover(hubEl)
    updatePaginationFooter(hubEl)
    return snapshots
}

const hideUndoBar = () => {
    if (hubState.undoTimerId) {
        clearTimeout(hubState.undoTimerId)
        hubState.undoTimerId = null
    }
    hubState.undoEntry = null
    document.getElementById('dnaUndoToast')?.remove()
}

const performUndoDismiss = (hubEl) => {
    const entry = hubState.undoEntry
    if (!entry || !entry.rec) return

    const { rec, snapshots, activeKey: originKey, wasHero, prevHeroIndex } = entry
    hideUndoBar()

    unignoreGame(rec.id)
    invalidateDiscoveryCaches({ clearAll: true })
    hubState.itemsMap.set(String(rec.id), rec)
    hubState.lastRenderSignature = buildLibrarySignature(getLibrarySource())

    snapshots.forEach(({ key, index }) => {
        const list = [...(hubState.itemsByKey.get(key) || [])]
        if (!list.some((item) => String(item.id) === String(rec.id))) {
            const safePos = Math.max(0, Math.min(index, list.length))
            list.splice(safePos, 0, rec)
            hubState.itemsByKey.set(key, list)
        }
    })

    if (hubEl && getTrackStateKey() === originKey) {
        const restoredList = hubState.itemsByKey.get(originKey) || []
        const gridEl = hubEl.querySelector('#dnaCardsGrid')
        if (!gridEl) {
            hubState.heroIndex = Math.max(0, Math.min(prevHeroIndex, restoredList.length - 1))
            renderTrackContent(hubEl, restoredList)
        } else if (wasHero) {
            const currentHero = restoredList[hubState.heroIndex]
            hubState.heroIndex = Math.max(0, Math.min(prevHeroIndex, restoredList.length - 1))
            renderHeroOnly(hubEl, restoredList)
            if (currentHero && String(currentHero.id) !== String(rec.id)) {
                const existsInGrid = findCardNodeById(gridEl, currentHero.id)
                if (!existsInGrid) {
                    gridEl.insertAdjacentHTML('afterbegin', buildCardMarkup(currentHero))
                    applyCoverFallbacks(gridEl)
                }
            }
        } else {
            const gridRecs = restoredList.filter((item, idx) => idx !== hubState.heroIndex)
            const gridPos = gridRecs.findIndex((item) => String(item.id) === String(rec.id))
            const wrapper = document.createElement('div')
            wrapper.innerHTML = buildCardMarkup(rec).trim()
            const newNode = wrapper.firstElementChild
            if (newNode) {
                const children = Array.from(gridEl.children)
                if (gridPos >= 0 && gridPos < children.length) {
                    gridEl.insertBefore(newNode, children[gridPos])
                } else {
                    gridEl.appendChild(newNode)
                }
                applyCoverFallbacks(newNode)
            }
            const counterEl = hubEl.querySelector('#dnaQueueCounter')
            if (counterEl) counterEl.textContent = `${hubState.heroIndex + 1} / ${restoredList.length}`
        }
        refreshProfilePopover(hubEl)
    }

    showToast(`${rec.name} restaurado na sua curadoria.`, 'info')
}

const showUndoBar = (hubEl, entry) => {
    hideUndoBar()
    hubState.undoEntry = entry

    const bar = document.createElement('div')
    bar.id = 'dnaUndoToast'
    bar.className = 'dna-undo-toast'
    bar.setAttribute('role', 'status')
    bar.setAttribute('aria-live', 'polite')
    const actionLabel = entry.mode === 'neutral' ? 'ocultado (perfil mantido)' : 'dispensado'
    bar.innerHTML = `
        <span class="dna-undo-text"><strong>${escapeHtml(entry.rec.name)}</strong> ${actionLabel}</span>
        <button type="button" id="btnDnaUndoDismiss" class="dna-undo-btn">
            ${ICON_SVG.undo}
            <span>Desfazer</span>
        </button>
    `
    document.body.appendChild(bar)

    bar.querySelector('#btnDnaUndoDismiss')?.addEventListener('click', () => {
        performUndoDismiss(hubEl)
    })

    hubState.undoTimerId = setTimeout(() => {
        hideUndoBar()
    }, UNDO_TIMEOUT_MS)
}

const saveRecommendationToLibrary = async (rec, targetStatus, chosenPlatform = null) => {
    const state = appStore.get()
    if (state.isSharedMode || !state.user) {
        showToast('Faça login para salvar jogos na sua conta.', 'warning')
        return { ok: false, reason: 'auth_required' }
    }

    const currentGames = getLibrarySource()
    const titleKey = normalizeGameTitleKey(rec.name)
    const alreadyExists = currentGames.some((g) => normalizeGameTitleKey(g?.title || '') === titleKey)
    if (alreadyExists) {
        showToast(`${rec.name} já está na sua biblioteca.`, 'info')
        return { ok: false, reason: 'duplicate' }
    }

    const newTags = []
    const hasCyrillic = (str) => /[А-Яа-яЁё]/.test(str)
    ;(rec.genres || []).forEach((g) => {
        if (g && !hasCyrillic(g)) newTags.push(`Genre:${g}`)
    })
    ;(rec.tags || []).forEach((t) => {
        if (t && !hasCyrillic(t)) newTags.push(`Sub:${t}`)
    })

    try {
        if (typeof HLTBService !== 'undefined') {
            const hltbData = await HLTBService.search(rec.name)
            if (hltbData && hltbData.mainStory > 0) {
                newTags.push(`hltb:main:${hltbData.mainStory}h`)
                newTags.push(`hltb:extras:${hltbData.mainExtras}h`)
                newTags.push(`hltb:100:${hltbData.completionist}h`)
            }
        }
    } catch {
        /* best-effort HLTB enrichment */
    }

    const platform = chosenPlatform || rec.targetPlatform || resolveTargetPlatformForRec(rec, currentGames)
    const payload = {
        title: rec.name,
        platform,
        status: targetStatus,
        image_url: sanitizeUrl(rec.image),
        metacritic: rec.metacritic || null,
        tags: newTags,
    }

    const created = await GameService.addGame(payload)
    const savedRow = Array.isArray(created) ? created[0] : created || { id: `local-${Date.now()}`, ...payload }

    const nextAllStats = [...currentGames, savedRow]
    hubState.lastRenderSignature = buildLibrarySignature(nextAllStats)
    appStore.setState({ allGamesStats: nextAllStats })
    clearRecommendationCache()
    invalidateDiscoveryCaches({ removedTitleKey: rec.name, removedRawgId: rec.id })

    return { ok: true, platform, row: savedRow }
}

const handleWishlistAction = async (recId, triggerBtn, chosenPlatform = null) => {
    const rec = hubState.itemsMap.get(String(recId))
    if (!rec) return false

    if (triggerBtn) triggerBtn.disabled = true
    try {
        const res = await saveRecommendationToLibrary(rec, 'Desejado', chosenPlatform)
        if (res.ok || res.reason === 'duplicate') {
            hubState.addedWishlistIds.add(String(rec.id))
            syncWishlistButtonsForId(rec.id)
            if (res.ok) {
                showToast(`${rec.name} adicionado aos Desejados (${res.platform})!`, 'success')
            }
            return true
        }
        if (triggerBtn) triggerBtn.disabled = false
        return false
    } catch (err) {
        console.error('[DiscoverHub] Erro ao adicionar aos Desejados:', err)
        showToast(`Não foi possível salvar: ${err.message}`, 'error')
        if (triggerBtn) triggerBtn.disabled = false
        return false
    }
}

const handleMarkOwnedAction = async (recId, triggerBtn, hubEl, chosenPlatform = null) => {
    const rec = hubState.itemsMap.get(String(recId))
    if (!rec) return false

    if (triggerBtn) triggerBtn.disabled = true
    try {
        const res = await saveRecommendationToLibrary(rec, 'Coleção', chosenPlatform)
        if (res.ok) {
            showToast(`${rec.name} adicionado à sua Coleção (${res.platform})!`, 'success')
            removeRecNonDestructively(hubEl, rec.id)
            return true
        }
        if (res.reason === 'duplicate') {
            removeRecNonDestructively(hubEl, rec.id)
            return true
        }
        if (triggerBtn) triggerBtn.disabled = false
        return false
    } catch (err) {
        console.error('[DiscoverHub] Erro ao marcar como Já Tenho:', err)
        showToast(`Não foi possível salvar na Coleção: ${err.message}`, 'error')
        if (triggerBtn) triggerBtn.disabled = false
        return false
    }
}

const closeDismissPopover = ({ restoreFocus = false } = {}) => {
    const prevTrigger = hubState.dismissTarget?.triggerBtn || null
    document.getElementById('dnaDismissPopover')?.remove()
    if (prevTrigger) {
        prevTrigger.setAttribute('aria-expanded', 'false')
        if (restoreFocus && document.contains(prevTrigger)) {
            prevTrigger.focus()
        }
    }
    hubState.dismissTarget = null
}

const handleIgnoreAction = (recId, hubEl, { mode = 'negative' } = {}) => {
    const rec = hubState.itemsMap.get(String(recId))
    if (!rec) return

    const activeKey = getTrackStateKey()
    const currentList = hubState.itemsByKey.get(activeKey) || []
    const prevHero = currentList[hubState.heroIndex]
    const wasHero = Boolean(prevHero && String(prevHero.id) === String(rec.id))
    const prevHeroIndex = hubState.heroIndex
    const penalize = mode !== 'neutral'

    ignoreGame(rec.id, penalize ? { genres: rec.genres, tags: rec.tags } : null, { penalize })
    invalidateDiscoveryCaches({ removedTitleKey: rec.name, removedRawgId: rec.id })
    hubState.lastRenderSignature = buildLibrarySignature(getLibrarySource())
    const snapshots = removeRecNonDestructively(hubEl, rec.id)

    showUndoBar(hubEl, { rec, snapshots, activeKey, wasHero, prevHeroIndex, mode })
}

const openDismissPopover = (recId, triggerBtn, { fromModal = false } = {}) => {
    const rec = hubState.itemsMap.get(String(recId))
    if (!rec || !triggerBtn) return

    const alreadySame =
        hubState.dismissTarget &&
        String(hubState.dismissTarget.recId) === String(recId) &&
        hubState.dismissTarget.triggerBtn === triggerBtn
    closeDismissPopover()
    if (alreadySame) return

    hubState.dismissTarget = { recId: String(rec.id), triggerBtn, fromModal }
    triggerBtn.setAttribute('aria-expanded', 'true')

    const popover = document.createElement('div')
    popover.id = 'dnaDismissPopover'
    popover.className = 'dna-dismiss-popover'
    popover.setAttribute('role', 'menu')
    popover.setAttribute('aria-label', `Opções ao dispensar ${rec.name}`)
    popover.innerHTML = `
        <button type="button" class="dna-dismiss-option" role="menuitem" data-dna-dismiss-mode="neutral">
            <span class="dna-dismiss-option-title">Já joguei / Outra versão</span>
            <span class="dna-dismiss-option-sub">Só ocultar · mantém seu perfil intacto</span>
        </button>
        <button type="button" class="dna-dismiss-option is-negative" role="menuitem" data-dna-dismiss-mode="negative">
            <span class="dna-dismiss-option-title">Não faz meu estilo</span>
            <span class="dna-dismiss-option-sub">Ocultar e evitar jogos parecidos</span>
        </button>
    `
    document.body.appendChild(popover)

    const rect = triggerBtn.getBoundingClientRect()
    const popRect = popover.getBoundingClientRect()
    const margin = 12
    const popW = popRect.width || 256
    const popH = popRect.height || 112

    let left = rect.right - popW
    if (left < margin) left = Math.max(margin, rect.left)
    if (left + popW > window.innerWidth - margin) {
        left = Math.max(margin, window.innerWidth - popW - margin)
    }

    let top = rect.bottom + 8
    if (top + popH > window.innerHeight - margin) {
        top = Math.max(margin, rect.top - popH - 8)
    }

    popover.style.setProperty('--dismiss-top', `${Math.round(top)}px`)
    popover.style.setProperty('--dismiss-left', `${Math.round(left)}px`)

    popover.addEventListener('click', (e) => {
        const optBtn = e.target.closest('[data-dna-dismiss-mode]')
        if (!optBtn) return
        e.stopPropagation()
        const mode = optBtn.dataset.dnaDismissMode === 'neutral' ? 'neutral' : 'negative'
        const hubEl = document.getElementById('discoverHubSection')
        const listBefore = hubState.itemsByKey.get(getTrackStateKey()) || []
        const idxBefore = listBefore.findIndex((i) => String(i.id) === String(rec.id))

        closeDismissPopover()
        handleIgnoreAction(rec.id, hubEl, { mode })

        if (fromModal) {
            const remaining = hubState.itemsByKey.get(getTrackStateKey()) || []
            if (remaining.length > 0) {
                const targetIdx = idxBefore >= 0 ? Math.min(idxBefore, remaining.length - 1) : 0
                openRecRadarModal(remaining[targetIdx].id, { preserveFocusOrigin: true })
            } else {
                closeRecRadarModal()
            }
        }
    })

    popover.querySelector('[data-dna-dismiss-mode="neutral"]')?.focus()
}

const handleOpenInTVAction = (recId) => {
    const rec = hubState.itemsMap.get(String(recId))
    if (!rec) return

    closeRecRadarModal()
    if (window.gameTV && typeof window.gameTV.playDiscoveryGame === 'function') {
        window.gameTV.playDiscoveryGame(rec)
    } else if (window.gameTV && typeof window.gameTV.toggle === 'function') {
        window.gameTV.toggle()
    }
}

const stepHeroQueue = (hubEl, delta) => {
    const list = hubState.itemsByKey.get(getTrackStateKey()) || []
    if (list.length <= 1) return

    const prevHero = list[hubState.heroIndex]
    const nextIdx = (hubState.heroIndex + delta + list.length) % list.length
    const nextHero = list[nextIdx]
    hubState.heroIndex = nextIdx

    renderHeroOnly(hubEl, list)

    // Troca suave sem reconstruir toda a grade: troca o nó do novo Hero pelo antigo na grade
    const gridEl = hubEl?.querySelector('#dnaCardsGrid')
    if (gridEl && prevHero && nextHero && String(prevHero.id) !== String(nextHero.id)) {
        const nextCardNode = findCardNodeById(gridEl, nextHero.id)
        const prevAlreadyInGrid = findCardNodeById(gridEl, prevHero.id)
        if (nextCardNode && !prevAlreadyInGrid) {
            const temp = document.createElement('div')
            temp.innerHTML = buildCardMarkup(prevHero).trim()
            const replacement = temp.firstElementChild
            if (replacement) {
                nextCardNode.replaceWith(replacement)
                applyCoverFallbacks(replacement)
            }
        } else if (nextCardNode) {
            nextCardNode.remove()
        }
    }
}

const handleLoadMoreAction = async (hubEl) => {
    const requestKey = getTrackStateKey()
    if (hubState.isLoadingTrack || hubState.isLoadingMore) return
    if (hubState.hasMoreByKey.get(requestKey) === false) return

    const gridEl = hubEl?.querySelector('#dnaCardsGrid')
    if (!gridEl) return

    const cols = measureGridColumns(gridEl)
    const currentList = hubState.itemsByKey.get(requestKey) || []
    const heroRec = currentList[hubState.heroIndex]
    const currentGridCandidates = currentList.filter((item) => !heroRec || String(item.id) !== String(heroRec.id))
    const currentlyRendered = gridEl.querySelectorAll('.dna-card').length

    // Caminho 0ms: se o overflowBuffer já completa pelo menos 1 nova fileira inteira, anexa sem tocar na rede!
    const availableBuffered = currentGridCandidates.length - currentlyRendered
    if (availableBuffered >= cols && cols > 0) {
        const rowsToAdd = Math.floor(availableBuffered / cols) * cols
        const toAppend = currentGridCandidates.slice(currentlyRendered, currentlyRendered + rowsToAdd)
        gridEl.appendChild(buildCardFragment(toAppend))
        applyCoverFallbacks(gridEl)
        updatePaginationFooter(hubEl)
        schedulePredictivePrefetch(requestKey)
        return
    }

    const allGames = getLibrarySource()
    const reqId = trackRequestGuard.next()
    hubState.isLoadingMore = true
    updatePaginationFooter(hubEl)

    // Shimmer inline discreto apenas se a busca não resolver instantaneamente
    const skeletonTimer = setTimeout(() => {
        if (!hubState.isLoadingMore || getTrackStateKey() !== requestKey) return
        if (!gridEl.querySelector('.dna-card-skeleton.is-inline-load')) {
            gridEl.insertAdjacentHTML('beforeend', buildInlineSkeletonCards(cols))
        }
    }, 80)

    const clearInlineSkeletons = () => {
        clearTimeout(skeletonTimer)
        gridEl.querySelectorAll('.dna-card-skeleton.is-inline-load').forEach((el) => el.remove())
    }

    try {
        const moreItems = await loadMoreTrack(hubState.activeTrack, allGames, LOAD_MORE_FETCH_COUNT, {
            platformFilter: hubState.platformFilter,
        })

        clearInlineSkeletons()

        // Bug #4 fix: não injeta cards se usuário trocou de trilha/plataforma durante o fetch
        if (!trackRequestGuard.isLatest(reqId) || getTrackStateKey() !== requestKey) {
            return
        }

        const latestList = hubState.itemsByKey.get(requestKey) || []
        const seenIds = new Set(latestList.map((i) => String(i.id)))
        const uniqueNew = (Array.isArray(moreItems) ? moreItems : []).filter((i) => !seenIds.has(String(i.id)))

        const merged = uniqueNew.length > 0 ? [...latestList, ...uniqueNew] : latestList
        if (uniqueNew.length > 0) {
            hubState.itemsByKey.set(requestKey, merged)
            uniqueNew.forEach((rec) => hubState.itemsMap.set(String(rec.id), rec))
        }

        const nextHasMore = uniqueNew.length > 0
        hubState.hasMoreByKey.set(requestKey, nextHasMore)

        const activeHero = merged[hubState.heroIndex]
        const nextGridCandidates = merged.filter((item) => !activeHero || String(item.id) !== String(activeHero.id))
        const { visibleCount } = computeAlignedCardSlice(nextGridCandidates.length, cols, { hasMore: nextHasMore })

        const renderedIds = new Set(Array.from(gridEl.querySelectorAll('.dna-card')).map((el) => el.dataset.dnaId))
        const toAppend = nextGridCandidates
            .slice(0, visibleCount)
            .filter((item) => !renderedIds.has(String(item.id)))

        if (toAppend.length > 0) {
            gridEl.appendChild(buildCardFragment(toAppend))
            applyCoverFallbacks(gridEl)
        }

        const counterEl = hubEl.querySelector('#dnaQueueCounter')
        if (counterEl) counterEl.textContent = `${hubState.heroIndex + 1} / ${merged.length}`

        if (!nextHasMore && hubState.scrollObserver) {
            hubState.scrollObserver.disconnect()
            hubState.scrollObserver = null
        } else if (nextHasMore) {
            schedulePredictivePrefetch(requestKey)
        }

        hubState.isLoadingMore = false
        updatePaginationFooter(hubEl)
    } catch (err) {
        clearInlineSkeletons()
        if (!trackRequestGuard.isLatest(reqId) || getTrackStateKey() !== requestKey) {
            return
        }
        console.error('[DiscoverHub] Erro ao carregar mais:', err)
        hubState.isLoadingMore = false
        updatePaginationFooter(hubEl, { hasError: true })
    }
}

const applyHeroShotSelection = (hubEl, shotBtn) => {
    const url = sanitizeUrl(shotBtn?.dataset?.shotUrl, '')
    if (!url || !hubEl) return

    const mainImg = hubEl.querySelector('#dnaHeroMainImg')
    const heroCard = hubEl.querySelector('#dnaHeroCard')
    if (mainImg) mainImg.src = url
    if (heroCard) heroCard.style.setProperty('--dna-hero-bg', `url("${url.replace(/"/g, '\\"')}")`)

    hubEl.querySelectorAll('.dna-hero-shot-thumb').forEach((btn) => {
        const active = btn === shotBtn
        btn.classList.toggle('is-active', active)
        btn.setAttribute('aria-pressed', active ? 'true' : 'false')
    })
}

const attachHubDelegation = (hubEl) => {
    if (hubEl.dataset.delegated === 'true') return
    hubEl.dataset.delegated = 'true'

    hubEl.addEventListener('change', async (event) => {
        const selectEl = event.target.closest('[data-dna-control="platform-select"]')
        if (!selectEl || !hubEl.contains(selectEl)) return
        const nextPlat = selectEl.value || 'owned'
        if (nextPlat === hubState.platformFilter) return
        hubState.platformFilter = nextPlat
        setProfileOpen(hubEl, false)
        await loadActiveTrack(hubEl)
    })

    hubEl.addEventListener('pointerover', (event) => {
        if (event.pointerType === 'touch') return
        const shotBtn = event.target.closest('[data-dna-action="select-hero-shot"]')
        if (shotBtn && hubEl.contains(shotBtn)) {
            applyHeroShotSelection(hubEl, shotBtn)
        }
    })

    hubEl.addEventListener('click', async (event) => {
        const actionEl = event.target.closest('[data-dna-action]')
        if (!actionEl || !hubEl.contains(actionEl)) return

        const action = actionEl.dataset.dnaAction
        const recId = actionEl.dataset.dnaId

        if (action === 'select-track') {
            const nextTrack = actionEl.dataset.dnaTrack
            if (!nextTrack || nextTrack === hubState.activeTrack) return
            hubState.activeTrack = nextTrack
            setProfileOpen(hubEl, false)
            runViewTransition(() => {
                hubEl.querySelectorAll('[data-dna-action="select-track"]').forEach((btn) => {
                    const active = btn.dataset.dnaTrack === nextTrack
                    btn.classList.toggle('is-active', active)
                    btn.setAttribute('aria-pressed', active ? 'true' : 'false')
                })
            })
            await loadActiveTrack(hubEl)
            return
        }

        if (action === 'select-platform-all') {
            hubState.platformFilter = 'all'
            const selectEl = hubEl.querySelector('#dnaPlatformSelect')
            if (selectEl) selectEl.value = 'all'
            await loadActiveTrack(hubEl)
            return
        }

        if (action === 'toggle-profile') {
            event.stopPropagation()
            setProfileOpen(hubEl, !hubState.profileOpen)
            return
        }

        if (action === 'close-profile') {
            setProfileOpen(hubEl, false)
            return
        }

        if (action === 'refresh-track') {
            clearRecommendationCache()
            hubState.itemsByKey.delete(getTrackStateKey())
            await loadActiveTrack(hubEl, { forceReload: true })
            return
        }

        if (action === 'clear-ignored') {
            hideUndoBar()
            clearIgnoredGames()
            invalidateDiscoveryCaches({ clearAll: true })
            hubState.itemsByKey.clear()
            hubState.hasMoreByKey.clear()
            hubState.lastRenderSignature = buildLibrarySignature(getLibrarySource())
            refreshProfilePopover(hubEl)
            showToast('Descartes limpos — curadoria reajustada.', 'info')
            await loadActiveTrack(hubEl, { forceReload: true })
            return
        }

        if (action === 'select-hero-shot') {
            event.stopPropagation()
            applyHeroShotSelection(hubEl, actionEl)
            return
        }

        if (action === 'queue-prev') {
            event.stopPropagation()
            stepHeroQueue(hubEl, -1)
            return
        }

        if (action === 'queue-next') {
            event.stopPropagation()
            stepHeroQueue(hubEl, 1)
            return
        }

        if (action === 'load-more') {
            await handleLoadMoreAction(hubEl, actionEl)
            return
        }

        if (action === 'add-wishlist' && recId) {
            event.stopPropagation()
            await handleWishlistAction(recId, actionEl)
            return
        }

        if (action === 'mark-owned' && recId) {
            event.stopPropagation()
            await handleMarkOwnedAction(recId, actionEl, hubEl)
            return
        }

        if (action === 'ignore-rec' && recId) {
            event.stopPropagation()
            openDismissPopover(recId, actionEl, { fromModal: false })
            return
        }

        if (action === 'open-in-tv' && recId) {
            event.stopPropagation()
            handleOpenInTVAction(recId)
            return
        }

        if (action === 'open-modal' && recId) {
            setProfileOpen(hubEl, false)
            openRecRadarModal(recId)
        }
    })
}

const isAnyOverlayOpen = () => {
    const overlays = [
        '#recRadarModal',
        '#commandPaletteModal',
        '#gameModal',
        '#gameDetailModal',
        '#compareModal',
        '#feedbackModal',
        '#gameTVModal',
    ]
    return overlays.some((sel) => {
        const el = document.querySelector(sel)
        return el && !el.classList.contains('hidden')
    })
}

const ensureGlobalListeners = () => {
    if (hubState.globalListenersBound) return
    hubState.globalListenersBound = true

    document.addEventListener('click', (event) => {
        if (hubState.dismissTarget) {
            const pop = document.getElementById('dnaDismissPopover')
            const trig = hubState.dismissTarget.triggerBtn
            if (pop && !pop.contains(event.target) && (!trig || !trig.contains(event.target))) {
                closeDismissPopover()
            }
        }
        if (!hubState.profileOpen) return
        const hubEl = document.getElementById('discoverHubSection')
        const anchor = hubEl?.querySelector('.dna-profile-anchor')
        if (anchor && !anchor.contains(event.target)) {
            setProfileOpen(hubEl, false)
        }
    })

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && hubState.dismissTarget) {
            e.preventDefault()
            e.stopPropagation()
            closeDismissPopover({ restoreFocus: true })
            return
        }

        const tag = document.activeElement?.tagName?.toLowerCase() || ''
        if (['input', 'textarea', 'select'].includes(tag) || document.activeElement?.isContentEditable) return

        // 1. Navegação no Modal Dossiê (#recRadarModal)
        const modal = document.getElementById('recRadarModal')
        if (modal && !modal.classList.contains('hidden')) {
            if (e.key === 'ArrowRight') {
                e.preventDefault()
                stepRecRadarModal(1)
            } else if (e.key === 'ArrowLeft') {
                e.preventDefault()
                stepRecRadarModal(-1)
            }
            return
        }

        // 2. Popover "Seu Perfil" fecha com Escape
        const hubEl = document.getElementById('discoverHubSection')
        if (!hubEl || hubEl.classList.contains('hidden')) return

        if (e.key === 'Escape' && hubState.profileOpen) {
            e.preventDefault()
            setProfileOpen(hubEl, false)
            return
        }

        // 3. Discovery Queue no Hero (sem interferir em Ctrl/Meta/Alt ou outros modais)
        if (e.ctrlKey || e.metaKey || e.altKey || isAnyOverlayOpen()) return

        const key = e.key.toLowerCase()
        const list = hubState.itemsByKey.get(getTrackStateKey()) || []
        const activeRec = list[hubState.heroIndex]
        if (!activeRec) return

        if (key === 'j' || e.key === ']') {
            e.preventDefault()
            stepHeroQueue(hubEl, 1)
        } else if (key === 'k' || e.key === '[') {
            e.preventDefault()
            stepHeroQueue(hubEl, -1)
        } else if (key === 's') {
            e.preventDefault()
            const wishBtn = hubEl.querySelector('#dnaHeroCard [data-dna-action="add-wishlist"]')
            if (wishBtn && !wishBtn.disabled) handleWishlistAction(activeRec.id, wishBtn)
        } else if (key === 'x') {
            e.preventDefault()
            handleIgnoreAction(activeRec.id, hubEl)
        }
    })
}

export const hideDiscoverHub = () => {
    closeDismissPopover()
    disconnectDiscoverObservers()
    const hubEl = document.getElementById('discoverHubSection')
    if (hubEl) {
        setProfileOpen(hubEl, false)
        hubEl.classList.add('hidden')
    }
    hideUndoBar()
}

export const renderWishlistDiscoverTeaser = (show = false) => {
    let teaser = document.getElementById('wishlistDiscoverTeaser')

    if (!show) {
        if (teaser) teaser.classList.add('hidden')
        return
    }

    if (!teaser) {
        teaser = document.createElement('section')
        teaser.id = 'wishlistDiscoverTeaser'
        teaser.className = 'wishlist-discover-teaser'
        teaser.setAttribute('aria-label', 'Atalho para Descoberta DNA')
        teaser.innerHTML = `
            <div class="wishlist-discover-teaser-copy">
                <span class="wishlist-discover-teaser-icon" aria-hidden="true">
                    ${ICON_SVG.compass}
                </span>
                <span>Descubra novos títulos selecionados a partir do que você mais joga.</span>
            </div>
            <button type="button" id="btnOpenDiscoverFromWishlist" class="wishlist-discover-teaser-btn">
                <span>Abrir Descoberta DNA</span>
                ${ICON_SVG.arrowRight}
            </button>
        `

        const gamesContainer = document.getElementById('gamesContainer')
        if (gamesContainer && gamesContainer.parentNode) {
            gamesContainer.parentNode.insertBefore(teaser, gamesContainer)
        }

        teaser.querySelector('#btnOpenDiscoverFromWishlist')?.addEventListener('click', () => {
            const tabBtn = document.querySelector('#desktopSidebar .tab-btn[data-tab="discover"]')
            if (tabBtn) tabBtn.click()
            else appStore.setState({ filter: 'discover' })
        })
    }

    teaser.classList.remove('hidden')
}

export const renderDiscoverHub = async (allGames = [], { forceReload = false } = {}) => {
    let hubEl = document.getElementById('discoverHubSection')
    if (!hubEl) {
        hubEl = document.createElement('section')
        hubEl.id = 'discoverHubSection'
        hubEl.className = 'discover-hub'
        hubEl.setAttribute('aria-label', 'Hub Descoberta DNA')

        const gamesContainer = document.getElementById('gamesContainer')
        if (gamesContainer && gamesContainer.parentNode) {
            gamesContainer.parentNode.insertBefore(hubEl, gamesContainer)
        }
    }

    hubEl.classList.remove('hidden')
    attachHubDelegation(hubEl)
    ensureGlobalListeners()

    const currentSig = buildLibrarySignature(allGames)
    const alreadyMounted = Boolean(hubEl.querySelector('#dnaTrackStage'))
    if (!forceReload && alreadyMounted && currentSig === hubState.lastRenderSignature) {
        return
    }

    if (currentSig !== hubState.lastRenderSignature) {
        hubState.itemsByKey.clear()
        hubState.lastRenderSignature = currentSig
    }

    hubEl.innerHTML = `
        ${buildCommandBarMarkup(allGames)}
        <div id="dnaTrackStage">${buildSkeletonMarkup()}</div>
    `

    applyDynamicCssVars(hubEl)
    await loadActiveTrack(hubEl, { forceReload })
}

// Retrocompatibilidade da Facade ui.js
export const renderRecommendations = renderDiscoverHub

// --- MODAL DOSSIÊ EDITORIAL (#recRadarModal — 2 Colunas, Banner 16:9, Screenshots, Sinopse & Afinidade) ---

const fetchRichDetailsForRec = async (rec, signal) => {
    const cacheKey = `dna_details::${rec.slug || normalizeGameTitleKey(rec.name)}`
    if (richDetailsMemoryCache.has(cacheKey)) {
        return richDetailsMemoryCache.get(cacheKey)
    }

    try {
        if (typeof indexedDB !== 'undefined') {
            const cached = await CacheService.get(cacheKey)
            if (cached && typeof cached === 'object') {
                richDetailsMemoryCache.set(cacheKey, cached)
                return cached
            }
        }
    } catch {
        /* fallback to proxy */
    }

    try {
        const raw = await postProxyJson('/proxy/rawg/details', { gameName: rec.name }, 6500, signal)
        const extracted = extractShowcaseRichDetails(raw)
        richDetailsMemoryCache.set(cacheKey, extracted)
        if (typeof indexedDB !== 'undefined') {
            CacheService.set(cacheKey, extracted, DETAILS_CACHE_TTL_MIN).catch(() => {})
        }
        return extracted
    } catch (err) {
        if (err?.name === 'AbortError' || signal?.aborted) return null
        return null
    }
}

const closeRecRadarModal = () => {
    closeDismissPopover()
    const modal = document.getElementById('recRadarModal')
    if (hubState.activeModalAbort) {
        hubState.activeModalAbort.abort()
        hubState.activeModalAbort = null
    }
    if (window.recRadarChartInstance) {
        try {
            window.recRadarChartInstance.destroy()
        } catch {
            /* ignore */
        }
        window.recRadarChartInstance = null
    }
    if (!modal || modal.classList.contains('hidden')) return
    modal.classList.add('hidden')
    hubState.activeModalRecId = null
    modalFocusManager.restoreFocus(modal)
}

const stepRecRadarModal = (delta) => {
    const key = getTrackStateKey()
    const list = hubState.itemsByKey.get(key) || []
    if (list.length <= 1 || !hubState.activeModalRecId) return
    const idx = list.findIndex((item) => String(item.id) === String(hubState.activeModalRecId))
    if (idx === -1) return
    const nextIdx = (idx + delta + list.length) % list.length
    openRecRadarModal(list[nextIdx].id, { preserveFocusOrigin: true })
}

const renderModalShots = (modal, mediaList, gameName) => {
    const stripEl = modal.querySelector('#recRadarShotsStrip')
    const bannerImg = modal.querySelector('#recRadarBannerImg')
    if (!stripEl || !bannerImg) return

    if (mediaList.length <= 1) {
        stripEl.innerHTML = ''
        stripEl.classList.add('hidden')
        return
    }

    stripEl.classList.remove('hidden')
    stripEl.innerHTML = mediaList
        .map(
            (url, idx) => `
                <button type="button"
                        class="rec-dossier-shot-btn${idx === 0 ? ' is-active' : ''}"
                        data-modal-shot="${escapeHtml(url)}"
                        aria-label="Screenshot ${idx + 1} de ${escapeHtml(gameName)}"
                        aria-pressed="${idx === 0 ? 'true' : 'false'}">
                    <img src="${escapeHtml(url)}" alt="" data-safe-cover="true" loading="lazy" decoding="async" />
                </button>
            `,
        )
        .join('')
    applyCoverFallbacks(stripEl)
}

const renderAffinityBars = (modal, rec, allGames) => {
    const barsEl = modal.querySelector('#recRadarAffinityBars')
    const subEl = modal.querySelector('#recRadarSubtitle')
    if (!barsEl) return

    const dna = buildDNA(allGames)
    const breakdown = buildAffinityBreakdown(rec, dna)

    if (subEl) {
        subEl.textContent = rec.reason || breakdown.headline
    }

    if (breakdown.bars.length === 0) {
        barsEl.innerHTML = ''
        return
    }

    barsEl.innerHTML = breakdown.bars
        .map(
            (bar) => `
                <div class="rec-affinity-row${bar.matched ? ' is-matched' : ''}">
                    <span class="rec-affinity-label">${escapeHtml(bar.label)}</span>
                    <div class="rec-affinity-track">
                        <div class="rec-affinity-fill" data-dna-pct="${bar.percent}"></div>
                    </div>
                    <span class="rec-affinity-val">${bar.percent}%</span>
                </div>
            `,
        )
        .join('')

    applyDynamicCssVars(barsEl)
}

const ensureRecRadarModalDom = () => {
    let modal = document.getElementById('recRadarModal')
    if (modal) return modal

    modal = document.createElement('div')
    modal.id = 'recRadarModal'
    modal.className = 'modal-overlay modal-fullscreen-mobile hidden'
    modal.setAttribute('role', 'dialog')
    modal.setAttribute('aria-modal', 'true')
    modal.setAttribute('aria-labelledby', 'recRadarTitle')
    modal.innerHTML = `
        <button type="button" class="modal-nav-btn prev" id="recRadarPrevBtnOuter" aria-label="Sugestão anterior">${ICON_SVG.chevLeft}</button>
        <button type="button" class="modal-nav-btn next" id="recRadarNextBtnOuter" aria-label="Próxima sugestão">${ICON_SVG.chevRight}</button>

        <div id="recRadarContent" class="modal-content glass-panel rec-dossier-content">
            <button type="button" class="close-btn rec-radar-close-btn" id="btnRecRadarClose" title="Fechar" aria-label="Fechar">
                ${ICON_SVG.dismiss}
            </button>

            <div class="rec-dossier-grid">
                <div class="rec-dossier-media-col">
                    <div class="rec-dossier-banner-wrap">
                        <img id="recRadarBannerImg"
                             src="${DEFAULT_GAME_COVER_DATA_URI}"
                             class="rec-dossier-banner"
                             alt="Arte do jogo"
                             data-safe-cover="true"
                             loading="eager"
                             decoding="async" />
                    </div>
                    <div id="recRadarShotsStrip" class="rec-dossier-shots-strip hidden" role="group" aria-label="Screenshots do jogo"></div>
                </div>

                <div class="rec-dossier-info-col">
                    <div class="rec-dossier-eyebrow">
                        <span id="recRadarMatchBadge" class="dna-match-badge"></span>
                        <span id="recRadarMetaScore" class="rec-dossier-meta-text"></span>
                    </div>

                    <h3 id="recRadarTitle" class="rec-dossier-title"></h3>
                    <div id="recRadarMeta" class="rec-dossier-meta"></div>

                    <p id="recRadarSubtitle" class="rec-dossier-reason"></p>
                    <p id="recRadarSynopsis" class="rec-dossier-synopsis"></p>

                    <div class="rec-dossier-affinity-block">
                        <div class="rec-dossier-block-label">Afinidade com seu gosto</div>
                        <div id="recRadarAffinityBars" class="rec-affinity-list"></div>
                    </div>

                    <div class="rec-dossier-platform-row">
                        <label for="recRadarPlatformSelect" class="rec-dossier-block-label">Salvar em</label>
                        <select id="recRadarPlatformSelect" class="rec-radar-platform-select"></select>
                    </div>

                    <div class="rec-dossier-actions">
                        <button type="button" class="dna-btn dna-btn-primary" id="recRadarAddBtn" data-modal-action="wishlist">
                            ${ICON_SVG.bookmark}<span>+ Desejados</span>
                        </button>
                        <button type="button" class="dna-btn dna-btn-secondary" id="recRadarOwnedBtn" data-modal-action="owned">
                            ${ICON_SVG.library}<span>Já Tenho</span>
                        </button>
                        <button type="button" class="dna-btn dna-btn-secondary" id="recRadarTvBtn" data-modal-action="tv">
                            ${ICON_SVG.tv}<span>Ver na Game TV</span>
                        </button>
                        <button type="button" class="dna-btn dna-btn-ghost is-dismiss" id="recRadarIgnoreBtn" data-modal-action="ignore">
                            ${ICON_SVG.dismiss}<span>Dispensar</span>
                        </button>
                    </div>

                    <div class="rec-radar-kbd-hint">Use ← e → para explorar a seleção · Esc para fechar</div>
                </div>
            </div>
        </div>
    `
    document.body.appendChild(modal)

    modal.querySelector('#btnRecRadarClose')?.addEventListener('click', closeRecRadarModal)
    modal.querySelector('#recRadarPrevBtnOuter')?.addEventListener('click', () => stepRecRadarModal(-1))
    modal.querySelector('#recRadarNextBtnOuter')?.addEventListener('click', () => stepRecRadarModal(1))
    modal.addEventListener('click', (e) => {
        if (e.target === modal) {
            closeRecRadarModal()
            return
        }

        const shotBtn = e.target.closest('[data-modal-shot]')
        if (shotBtn) {
            const url = sanitizeUrl(shotBtn.dataset.modalShot, '')
            const bannerImg = modal.querySelector('#recRadarBannerImg')
            if (url && bannerImg) bannerImg.src = url
            modal.querySelectorAll('[data-modal-shot]').forEach((b) => {
                const active = b === shotBtn
                b.classList.toggle('is-active', active)
                b.setAttribute('aria-pressed', active ? 'true' : 'false')
            })
            return
        }

        const actionBtn = e.target.closest('[data-modal-action]')
        if (!actionBtn || !hubState.activeModalRecId) return

        const recId = hubState.activeModalRecId
        const hubEl = document.getElementById('discoverHubSection')
        const selectEl = modal.querySelector('#recRadarPlatformSelect')
        const selectedPlat = selectEl?.value || null
        const action = actionBtn.dataset.modalAction

        if (action === 'wishlist') {
            handleWishlistAction(recId, actionBtn, selectedPlat)
        } else if (action === 'owned') {
            handleMarkOwnedAction(recId, actionBtn, hubEl, selectedPlat).then((ok) => {
                // Bug #9 fix: só fecha/avança o modal se salvou com sucesso
                if (ok) closeRecRadarModal()
            })
        } else if (action === 'tv') {
            handleOpenInTVAction(recId)
        } else if (action === 'ignore') {
            e.stopPropagation()
            openDismissPopover(recId, actionBtn, { fromModal: true })
        }
    })

    const bannerImg = modal.querySelector('#recRadarBannerImg')
    if (bannerImg) {
        bannerImg.addEventListener('error', () => applySafeImageFallback(bannerImg))
    }

    return modal
}

export const openRecRadarModal = (recId, { preserveFocusOrigin = false } = {}) => {
    const rec = hubState.itemsMap.get(String(recId))
    if (!rec) return

    ensureGlobalListeners()
    const modal = ensureRecRadarModalDom()
    const wasAlreadyOpen = !modal.classList.contains('hidden')

    if (hubState.activeModalAbort) {
        hubState.activeModalAbort.abort()
    }
    const controller = new AbortController()
    hubState.activeModalAbort = controller
    const reqId = modalDetailsGuard.next()
    hubState.activeModalRecId = String(rec.id)

    const allGames = getLibrarySource()
    const initialMedia = getRecMediaList(rec)
    const bannerImg = modal.querySelector('#recRadarBannerImg')
    if (bannerImg) {
        bannerImg.src = initialMedia[0]
        bannerImg.alt = rec.name || 'Arte do jogo'
    }
    renderModalShots(modal, initialMedia, rec.name)

    const matchBadge = modal.querySelector('#recRadarMatchBadge')
    if (matchBadge) {
        matchBadge.className = `dna-match-badge ${getMatchTierClass(rec.matchScore)}`
        matchBadge.textContent = `${rec.matchScore}% afinidade`
    }

    const metaParts = []
    if (rec.metacritic) metaParts.push(`Metacritic ${rec.metacritic}`)
    if (rec.rating) metaParts.push(`★ ${Number(rec.rating).toFixed(1)}`)
    if (rec.released) metaParts.push(String(rec.released).slice(0, 4))
    const metaScoreEl = modal.querySelector('#recRadarMetaScore')
    if (metaScoreEl) metaScoreEl.textContent = metaParts.join(' · ')

    modal.querySelector('#recRadarTitle').textContent = rec.name

    const modalPlatBadge = formatPlatformBadge(rec)
    const modalPlatChips = modalPlatBadge.platforms
        .map((plat, idx) => {
            const isTarget = plat === modalPlatBadge.targetPlatform
            return `<span class="rec-modal-platform-chip${isTarget ? ' is-target' : ''}">${modalPlatBadge.safePlatforms[idx]}</span>`
        })
        .join('')
    const genresStr = (rec.genres || []).slice(0, 3).map(escapeHtml).join(' · ') || 'Gênero Misto'
    modal.querySelector('#recRadarMeta').innerHTML = `
        <div class="rec-dossier-genres">${genresStr}</div>
        <div class="rec-modal-platforms" aria-label="Plataformas compatíveis">${modalPlatChips}</div>
    `

    renderAffinityBars(modal, rec, allGames)

    const synopsisEl = modal.querySelector('#recRadarSynopsis')
    if (synopsisEl) {
        synopsisEl.textContent = 'Carregando sinopse editorial...'
        synopsisEl.classList.add('is-loading')
    }

    const { target, options } = getAvailablePlatformsForRec(rec, allGames)
    const selectEl = modal.querySelector('#recRadarPlatformSelect')
    if (selectEl) {
        selectEl.innerHTML = options
            .map((p) => `<option value="${escapeHtml(p)}"${p === target ? ' selected' : ''}>${escapeHtml(p)}</option>`)
            .join('')
    }

    const isAdded = isRecInWishlist(rec)
    const addBtn = modal.querySelector('#recRadarAddBtn')
    if (addBtn) {
        addBtn.disabled = isAdded
        addBtn.classList.toggle('is-added', isAdded)
        addBtn.innerHTML = `${isAdded ? ICON_SVG.check : ICON_SVG.bookmark}<span>${isAdded ? 'Nos Desejados' : '+ Desejados'}</span>`
    }

    const ownedBtn = modal.querySelector('#recRadarOwnedBtn')
    if (ownedBtn) ownedBtn.disabled = false

    const currentList = hubState.itemsByKey.get(getTrackStateKey()) || []
    const canNav = currentList.length > 1
    modal.querySelector('#recRadarPrevBtnOuter')?.classList.toggle('is-available', canNav)
    modal.querySelector('#recRadarNextBtnOuter')?.classList.toggle('is-available', canNav)

    modal.classList.remove('hidden')

    // Bug #9 fix: só salva origem do foco na abertura inicial (não sobrescreve ao navegar ←/→)
    if (!preserveFocusOrigin && !wasAlreadyOpen) {
        modalFocusManager.rememberAndFocus(modal, '#btnRecRadarClose, .close-btn')
    }

    // Enriquecimento assíncrono cacheado via /proxy/rawg/details (sinopse 100% textContent + screenshots HD)
    fetchRichDetailsForRec(rec, controller.signal).then((rich) => {
        if (!modalDetailsGuard.isLatest(reqId) || String(hubState.activeModalRecId) !== String(rec.id)) {
            return
        }
        if (synopsisEl) {
            synopsisEl.classList.remove('is-loading')
            synopsisEl.textContent =
                rich?.synopsis ||
                `${rec.name} combina ${(rec.genres || []).slice(0, 2).join(' e ') || 'exploração e ação'} com alto destaque editorial.`
        }
        if (rich?.developer && metaScoreEl) {
            const enrichedParts = [...metaParts, rich.developer]
            metaScoreEl.textContent = enrichedParts.join(' · ')
        }
        if (rich?.screenshots?.length) {
            const mergedMedia = getRecMediaList(rec, rich.screenshots)
            renderModalShots(modal, mergedMedia, rec.name)
        }
    })
}
