import { escapeHtml } from '../../utils/sanitize.js'
import { DEFAULT_GAME_COVER_DATA_URI, applySafeImageFallback } from '../../utils/uiHelpers.js'
import { CacheService } from '../../services/api.js'
import { postProxyJson } from '../../services/proxy.js'
import { Config } from '../../config.js'
import {
    SHOWCASE_STATUS_OPTIONS,
    stepInertialValue,
    resolveSpatialWindow,
    computeSpatialCardTransform,
    resolveAtmospherePalette,
    lerpRgb,
    buildShowcaseItemModel,
    formatSpatialCounter,
    extractShowcaseRichDetails,
    shouldUseLandscapeBoxFrame,
    resolveNeighborTitles,
    pickRandomShowcaseIndex,
    resolveIndexFromRailRatio,
} from '../../utils/showcaseHelpers.js'

const PARTICLE_COUNT = 74
const SNAP_DELAY_MS = 170
const IDLE_PAUSE_MS = 2400
const DETAILS_DEBOUNCE_MS = 300
const PREFETCH_DELAY_MS = 450
const DETAILS_CACHE_TTL_MIN = 1440

// SVGs inline nítidos (imunes a falhas de CDN FontAwesome)
const SVG_DETAILS =
    '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="2"/><path d="M5 6h6M5 9.5h4"/></svg>'
const SVG_TV =
    '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1.5" y="3" width="13" height="9" rx="2"/><path d="M6.5 6l3.5 1.75L6.5 9.5V6zM5 14h6"/></svg>'
const SVG_CINEMA =
    '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 5.5V3a1 1 0 0 1 1-1h2.5M10.5 2H13a1 1 0 0 1 1 1v2.5M14 10.5V13a1 1 0 0 1-1 1h-2.5M5.5 14H3a1 1 0 0 1-1-1v-2.5"/></svg>'
const SVG_SHUFFLE =
    '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 2.5h2.5V5M11 13.5h2.5V11M2.5 4.5h2.2l5.8 7h3M2.5 11.5h2.2l1.8-2.2M9.5 6.7l1-1.2h3"/></svg>'
const SVG_UP =
    '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 10L8 5.5L12.5 10"/></svg>'
const SVG_DOWN =
    '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 6L8 10.5L12.5 6"/></svg>'
const SVG_LEFT =
    '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3.5L5.5 8L10 12.5"/></svg>'
const SVG_RIGHT =
    '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.5L10.5 8L6 12.5"/></svg>'
const SVG_CLOSE =
    '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>'

// Cache em memória (L1) sobreposto ao CacheService IndexedDB (L2, TTL 24h)
const showcaseDetailsMemoryCache = new Map()

let activeSession = null

const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

const normalizeDetailsCacheKey = (title) =>
    `showcase_details_v2:${String(title || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '')}`

const prefersReducedMotion = () =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches

const isMobileViewport = () =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(max-width: 767px)').matches

const isTouchContext = () =>
    typeof window !== 'undefined' &&
    (window.innerWidth <= 767 ||
        (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches))

const isAnyOverlayOrInputActive = (eventTarget) => {
    const tag = eventTarget?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || eventTarget?.isContentEditable) {
        return true
    }
    if (typeof document === 'undefined') return false
    const cmdPalette = document.getElementById('commandPaletteModal')
    if (cmdPalette && !cmdPalette.classList.contains('hidden')) return true
    if (document.getElementById('gameTVModal')) return true
    const filterDrawer = document.getElementById('filterDrawer')
    if (filterDrawer && filterDrawer.classList.contains('open')) return true
    if (document.querySelector('.modal-overlay:not(.hidden)')) return true
    return false
}

const createParticles = () => {
    const list = []
    for (let i = 0; i < PARTICLE_COUNT; i += 1) {
        const angle = i * 2.399963229728653
        const radius = 0.14 + Math.sqrt((i + 0.5) / PARTICLE_COUNT) * 0.92
        list.push({
            x: Math.cos(angle) * radius,
            y: Math.sin(angle) * radius * 0.72,
            z: 0.12 + ((i * 0.61803398875) % 1) * 1.48,
            size: 0.9 + (i % 4) * 0.45,
            alpha: 0.25 + (i % 5) * 0.12,
            warm: i % 3 === 0,
        })
    }
    return list
}

const getMetacriticTierClass = (score) => {
    if (score >= 85) return 'is-elite'
    if (score >= 70) return 'is-good'
    return 'is-mid'
}

const buildFallbackSynopsis = (model) => {
    const genreLabel = model.genres.length > 0 ? model.genres.slice(0, 2).join(' · ') : 'Experiência'
    return `${genreLabel} para ${model.platform}, catalogado como ${model.status} no seu acervo.`
}

const fetchShowcaseRichDetails = async (game, signal) => {
    const title = String(game?.title || '').trim()
    if (!title) return null

    const cacheKey = normalizeDetailsCacheKey(title)
    if (showcaseDetailsMemoryCache.has(cacheKey)) {
        return showcaseDetailsMemoryCache.get(cacheKey)
    }

    try {
        const cachedDb = await CacheService.get(cacheKey)
        if (signal?.aborted) return null
        if (cachedDb) {
            showcaseDetailsMemoryCache.set(cacheKey, cachedDb)
            return cachedDb
        }
    } catch {
        /* ignora falha eventual de IndexedDB */
    }

    if (!Config.isProxyAvailable()) return null

    try {
        const payload = await postProxyJson('/proxy/rawg/details', { gameName: title }, 4500, signal)
        if (signal?.aborted) return null
        const rich = extractShowcaseRichDetails(payload)
        const hasUsefulData = Boolean(
            rich.synopsis ||
                rich.releaseYear ||
                rich.developer ||
                rich.publisher ||
                rich.esrbRating ||
                rich.communityRating ||
                rich.screenshots.length > 0 ||
                rich.genres.length > 0,
        )
        const result = hasUsefulData ? rich : null
        showcaseDetailsMemoryCache.set(cacheKey, result)
        if (result) {
            CacheService.set(cacheKey, result, DETAILS_CACHE_TTL_MIN)
        }
        return result
    } catch {
        return null
    }
}

const createSpatialCardNode = (game, index, isSharedMode) => {
    const model = buildShowcaseItemModel(game, index, { isSharedMode })
    const card = document.createElement('article')
    card.className = 'showcase-card-3d'
    card.dataset.gameIndex = String(index)
    card.setAttribute('role', 'button')
    card.setAttribute('tabindex', '-1')
    card.setAttribute('aria-label', `${model.title} (${model.platform})`)

    const frame = document.createElement('div')
    frame.className = 'showcase-card-frame'

    const artBg = document.createElement('img')
    artBg.className = 'showcase-card-art-bg'
    artBg.alt = ''
    artBg.setAttribute('aria-hidden', 'true')
    artBg.decoding = 'async'
    artBg.draggable = false

    const img = document.createElement('img')
    img.className = 'showcase-card-cover'
    img.alt = `Capa de ${model.title}`
    img.decoding = 'async'
    img.loading = 'eager'
    img.draggable = false

    const checkLandscape = () => {
        if (shouldUseLandscapeBoxFrame(img.naturalWidth, img.naturalHeight)) {
            card.classList.add('is-landscape-art')
            const activeSrc = img.currentSrc || img.src
            if (activeSrc && artBg.src !== activeSrc) {
                artBg.src = activeSrc
            }
        } else {
            card.classList.remove('is-landscape-art')
        }
    }
    img.addEventListener('load', checkLandscape)
    applySafeImageFallback(img, model.imageUrl, DEFAULT_GAME_COVER_DATA_URI)
    if (img.complete && img.naturalWidth > 0) {
        checkLandscape()
    }

    const sheen = document.createElement('div')
    sheen.className = 'showcase-foil-sheen'
    sheen.setAttribute('aria-hidden', 'true')

    const rim = document.createElement('div')
    rim.className = 'showcase-card-rim'
    rim.setAttribute('aria-hidden', 'true')

    const caption = document.createElement('div')
    caption.className = 'showcase-card-caption'

    const captionTitle = document.createElement('span')
    captionTitle.className = 'showcase-card-caption-title'
    captionTitle.textContent = model.title

    const captionMeta = document.createElement('div')
    captionMeta.className = 'showcase-card-caption-meta'

    const captionPlat = document.createElement('span')
    captionPlat.className = 'showcase-card-caption-plat'
    captionPlat.textContent = model.platform
    captionMeta.appendChild(captionPlat)

    if (model.metacritic) {
        const captionMc = document.createElement('span')
        captionMc.className = `showcase-card-caption-mc ${getMetacriticTierClass(model.metacritic)}`
        captionMc.textContent = String(model.metacritic)
        captionMeta.appendChild(captionMc)
    }

    caption.appendChild(captionTitle)
    caption.appendChild(captionMeta)

    frame.appendChild(artBg)
    frame.appendChild(img)
    frame.appendChild(sheen)
    frame.appendChild(rim)
    frame.appendChild(caption)
    card.appendChild(frame)
    return card
}

export const isShowcaseMounted = () => Boolean(activeSession)

export const handleShowcaseEscape = () => {
    if (!activeSession || !activeSession.isCinemaMode) return false
    activeSession.setCinemaMode?.(false)
    return true
}

export const destroyShowcaseView = () => {
    if (!activeSession) return
    const session = activeSession
    activeSession = null

    if (session.rafId !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(session.rafId)
    }
    if (session.snapTimer) clearTimeout(session.snapTimer)
    if (session.idleTimer) clearTimeout(session.idleTimer)
    if (session.detailsDebounceTimer) clearTimeout(session.detailsDebounceTimer)
    if (session.prefetchTimer) clearTimeout(session.prefetchTimer)
    if (session.detailsAbortController) {
        try {
            session.detailsAbortController.abort()
        } catch {
            /* ignore abort error */
        }
    }
    if (session.prefetchAbortController) {
        try {
            session.prefetchAbortController.abort()
        } catch {
            /* ignore abort error */
        }
    }

    session.cleanups.forEach((fn) => {
        try {
            fn()
        } catch {
            /* ignore teardown error */
        }
    })
    session.cleanups = []
    session.cardPool.clear()

    if (session.ctx && session.canvas) {
        session.ctx.clearRect(0, 0, session.canvas.width, session.canvas.height)
    }
    if (session.stageEl && session.stageEl.parentNode) {
        session.stageEl.remove()
    }
}

export const mountShowcaseView = (
    container,
    games,
    { isSharedMode = false, isOwner = false, onOpenDetails, onOpenTV, onChangeStatus } = {},
) => {
    if (!container) return null

    const safeGames = Array.isArray(games) ? games : []
    const prevIndex = activeSession ? Math.round(activeSession.currentProgress) : 0
    const prevHadHintDismissed = Boolean(activeSession?.hintDismissed)
    destroyShowcaseView()

    const maxIndex = Math.max(0, safeGames.length - 1)
    const initialIndex = clamp(prevIndex, 0, maxIndex)
    const initialPalette = resolveAtmospherePalette(safeGames[initialIndex])
    const canEditStatus = Boolean(!isSharedMode && isOwner && typeof onChangeStatus === 'function')

    const stage = document.createElement('section')
    stage.id = 'showcaseStage'
    stage.className = 'showcase-stage'
    stage.setAttribute('aria-label', 'Vitrine 3D Espacial')
    stage.setAttribute('tabindex', '0')

    // Camada 0: Backdrop Cinemático Dinâmico com Parallax + Modo Cinema
    const backdropLayer = document.createElement('div')
    backdropLayer.className = 'showcase-backdrop-layer'
    backdropLayer.setAttribute('aria-hidden', 'true')

    const backdropImg = document.createElement('img')
    backdropImg.id = 'showcaseBackdropImg'
    backdropImg.className = 'showcase-backdrop-img'
    backdropImg.alt = ''
    backdropImg.decoding = 'async'
    backdropLayer.appendChild(backdropImg)

    // Camada 1: Canvas Atmosférico + Partículas 3D
    const canvas = document.createElement('canvas')
    canvas.id = 'showcaseBgCanvas'
    canvas.className = 'showcase-bg-canvas'
    canvas.setAttribute('aria-hidden', 'true')

    const vignette = document.createElement('div')
    vignette.className = 'showcase-vignette'
    vignette.setAttribute('aria-hidden', 'true')

    // Camada 2: Mundo 3D Virtualizado
    const world = document.createElement('div')
    world.id = 'showcaseWorld'
    world.className = 'showcase-world'

    stage.appendChild(backdropLayer)
    stage.appendChild(canvas)
    stage.appendChild(vignette)
    stage.appendChild(world)

    if (safeGames.length === 0) {
        const emptyEl = document.createElement('div')
        emptyEl.className = 'showcase-empty'
        emptyEl.innerHTML = `
            <p class="showcase-empty-title">Nenhum jogo encontrado neste filtro.</p>
            <p class="showcase-empty-sub">Ajuste a busca ou os filtros para voar pela sua coleção em 3D.</p>
        `
        stage.appendChild(emptyEl)
        container.innerHTML = ''
        container.appendChild(stage)

        const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null
        activeSession = {
            stageEl: stage,
            canvas,
            ctx,
            games: [],
            currentProgress: 0,
            isCinemaMode: false,
            rafId: null,
            snapTimer: null,
            idleTimer: null,
            detailsDebounceTimer: null,
            prefetchTimer: null,
            detailsAbortController: null,
            prefetchAbortController: null,
            hintDismissed: prevHadHintDismissed,
            cardPool: new Map(),
            cleanups: [],
        }
        return stage
    }

    // Camada 3: Dossiê Editorial PS5 Hub × Lusion (Sem Caixa Fechada no Desktop)
    const dossier = document.createElement('aside')
    dossier.id = 'showcaseDossier'
    dossier.className = 'showcase-dossier showcase-hud'
    dossier.setAttribute('aria-label', 'Dossiê do jogo em foco')
    dossier.innerHTML = `
        <div id="showcaseHud" class="showcase-dossier-inner">
            <div class="showcase-block is-step-1">
                <div id="showcaseEyebrowLine" class="showcase-eyebrow-line"></div>
                <div id="showcaseHudEyebrow" class="showcase-hud-eyebrow"></div>
            </div>
            <div class="showcase-block is-step-2">
                <h2 id="showcaseHudTitle" class="showcase-hud-title"></h2>
                <div id="showcaseGenres" class="showcase-genres"></div>
            </div>
            <div class="showcase-block is-step-3">
                <div id="showcaseSynopsisWrap" class="showcase-synopsis-wrap">
                    <p id="showcaseSynopsis" class="showcase-synopsis"></p>
                    <div id="showcaseSynopsisSkeleton" class="showcase-synopsis-skeleton hidden" aria-hidden="true">
                        <span class="showcase-skel-line"></span>
                        <span class="showcase-skel-line is-short"></span>
                    </div>
                </div>
                <div id="showcaseHudMetrics" class="showcase-metrics-grid"></div>
                <div id="showcaseProgressBlock" class="showcase-progress-block hidden">
                    <div class="showcase-progress-head">
                        <span id="showcaseProgressLabel" class="showcase-progress-label"></span>
                        <span id="showcaseProgressPct" class="showcase-progress-pct"></span>
                    </div>
                    <div class="showcase-progress-track">
                        <div id="showcaseProgressFill" class="showcase-progress-fill"></div>
                    </div>
                    <span id="showcaseRemainingLabel" class="showcase-remaining-label hidden"></span>
                </div>
                <div id="showcaseCollectiblesLine" class="showcase-collectibles-line hidden"></div>
                <p id="showcaseNoteBlock" class="showcase-personal-note hidden"></p>
            </div>
            <div class="showcase-block is-step-4">
                <div id="showcaseMediaStrip" class="showcase-media-strip hidden" aria-label="Galeria de screenshots"></div>
                <div class="showcase-hud-actions">
                    <button type="button" class="showcase-hud-btn is-primary" data-showcase-action="open-details">
                        ${SVG_DETAILS}
                        <span>Abrir Ficha</span>
                    </button>
                    <button type="button" class="showcase-hud-btn is-tv" data-showcase-action="open-tv">
                        ${SVG_TV}
                        <span>Ver na Game TV</span>
                    </button>
                    <button type="button" id="btnShowcaseCinema" class="showcase-hud-btn is-ghost" data-showcase-action="toggle-cinema" title="Modo Cinema (Atalho H)" aria-label="Modo Cinema">
                        ${SVG_CINEMA}
                        <span>Cinema</span>
                    </button>
                    <button type="button" id="btnShowcaseRandom" class="showcase-hud-btn is-ghost" data-showcase-action="random-warp" title="Surpreenda-me (Atalho R)" aria-label="Jogo aleatório">
                        ${SVG_SHUFFLE}
                        <span>Aleatório</span>
                    </button>
                </div>
            </div>
        </div>
    `

    // Trilho de Profundidade Aprimorado (Setas + Preview Tooltip + Anterior/Próximo)
    const rail = document.createElement('aside')
    rail.className = 'showcase-rail'
    rail.setAttribute('aria-label', 'Navegação de profundidade')
    rail.innerHTML = `
        <button type="button" id="showcasePrevHint" class="showcase-neighbor-hint hidden" data-showcase-nav="prev"></button>
        <button type="button" class="showcase-rail-arrow" data-showcase-nav="prev" aria-label="Jogo anterior" title="Jogo anterior">${SVG_UP}</button>
        <div id="showcaseRailTrack" class="showcase-rail-track" role="slider" aria-label="Posição na vitrine 3D" aria-valuemin="1" aria-valuemax="${safeGames.length}" aria-valuenow="${initialIndex + 1}" tabindex="0">
            <div id="showcaseRailFill" class="showcase-rail-fill"></div>
            <div id="showcaseRailThumb" class="showcase-rail-thumb"></div>
            <div id="showcaseRailPreview" class="showcase-rail-preview hidden" aria-hidden="true"></div>
        </div>
        <button type="button" class="showcase-rail-arrow" data-showcase-nav="next" aria-label="Próximo jogo" title="Próximo jogo">${SVG_DOWN}</button>
        <div id="showcaseCounter" class="showcase-counter">${escapeHtml(formatSpatialCounter(initialIndex, safeGames.length))}</div>
        <button type="button" id="showcaseNextHint" class="showcase-neighbor-hint hidden" data-showcase-nav="next"></button>
    `

    // Overlay Mínimo do Modo Cinema (Atalho H)
    const cinemaBar = document.createElement('div')
    cinemaBar.id = 'showcaseCinemaBar'
    cinemaBar.className = 'showcase-cinema-bar'
    cinemaBar.setAttribute('aria-hidden', 'true')
    cinemaBar.innerHTML = `
        <span id="showcaseCinemaCaption" class="showcase-cinema-caption"></span>
        <div class="showcase-cinema-controls">
            <button type="button" class="showcase-cinema-btn" data-cinema-nav="prev" aria-label="Foto anterior">${SVG_LEFT}</button>
            <button type="button" class="showcase-cinema-btn" data-cinema-nav="next" aria-label="Próxima foto">${SVG_RIGHT}</button>
            <button type="button" class="showcase-cinema-btn is-exit" data-cinema-nav="exit" aria-label="Sair do Modo Cinema">
                ${SVG_CLOSE}
                <span>Sair (H / Esc)</span>
            </button>
        </div>
    `

    const hint = document.createElement('div')
    hint.id = 'showcaseHint'
    hint.className = prevHadHintDismissed ? 'showcase-hint is-hidden' : 'showcase-hint'
    hint.textContent = isTouchContext()
        ? 'Arraste para navegar · Toque na capa'
        : 'Role para voar · H Cinema · R Aleatório'

    stage.appendChild(dossier)
    stage.appendChild(rail)
    stage.appendChild(cinemaBar)
    stage.appendChild(hint)

    container.innerHTML = ''
    container.appendChild(stage)

    const dossierInnerEl = dossier.querySelector('#showcaseHud')
    const eyebrowLineEl = dossier.querySelector('#showcaseEyebrowLine')
    const hudEyebrowEl = dossier.querySelector('#showcaseHudEyebrow')
    const hudTitleEl = dossier.querySelector('#showcaseHudTitle')
    const genresEl = dossier.querySelector('#showcaseGenres')
    const synopsisEl = dossier.querySelector('#showcaseSynopsis')
    const synopsisSkeletonEl = dossier.querySelector('#showcaseSynopsisSkeleton')
    const hudMetricsEl = dossier.querySelector('#showcaseHudMetrics')
    const progressBlockEl = dossier.querySelector('#showcaseProgressBlock')
    const progressLabelEl = dossier.querySelector('#showcaseProgressLabel')
    const progressPctEl = dossier.querySelector('#showcaseProgressPct')
    const progressFillEl = dossier.querySelector('#showcaseProgressFill')
    const remainingLabelEl = dossier.querySelector('#showcaseRemainingLabel')
    const collectiblesLineEl = dossier.querySelector('#showcaseCollectiblesLine')
    const noteBlockEl = dossier.querySelector('#showcaseNoteBlock')
    const mediaStripEl = dossier.querySelector('#showcaseMediaStrip')
    const railTrackEl = rail.querySelector('#showcaseRailTrack')
    const railFillEl = rail.querySelector('#showcaseRailFill')
    const railThumbEl = rail.querySelector('#showcaseRailThumb')
    const railPreviewEl = rail.querySelector('#showcaseRailPreview')
    const counterEl = rail.querySelector('#showcaseCounter')
    const prevHintEl = rail.querySelector('#showcasePrevHint')
    const nextHintEl = rail.querySelector('#showcaseNextHint')
    const cinemaCaptionEl = cinemaBar.querySelector('#showcaseCinemaCaption')
    const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null

    const session = {
        stageEl: stage,
        canvas,
        ctx,
        games: safeGames,
        isSharedMode: Boolean(isSharedMode),
        canEditStatus,
        currentProgress: initialIndex,
        targetProgress: initialIndex,
        velocity: 0,
        pointerX: 0,
        pointerY: 0,
        targetPointerX: 0,
        targetPointerY: 0,
        renderedHudIndex: -1,
        currentPrimaryRgb: [...initialPalette.primaryRgb],
        currentSecondaryRgb: [...initialPalette.secondaryRgb],
        targetPrimaryRgb: [...initialPalette.primaryRgb],
        targetSecondaryRgb: [...initialPalette.secondaryRgb],
        particles: createParticles(),
        stageWidth: 1440,
        stageHeight: 820,
        dpr: 1,
        rafId: null,
        snapTimer: null,
        idleTimer: null,
        detailsDebounceTimer: null,
        prefetchTimer: null,
        detailsAbortController: null,
        prefetchAbortController: null,
        detailsRequestSeq: 0,
        activeBackdropUrl: '',
        activeScreenshots: [],
        activeShotIndex: 0,
        isCinemaMode: false,
        isWarpBoost: false,
        hintDismissed: prevHadHintDismissed,
        reducedMotion: prefersReducedMotion(),
        mobile: isMobileViewport(),
        cardPool: new Map(),
        cleanups: [],
        lastFrameTs: 0,
        setCinemaMode: null,
    }
    activeSession = session

    const dismissHint = () => {
        if (session.hintDismissed) return
        session.hintDismissed = true
        hint.classList.add('is-hidden')
    }

    const cancelPendingPrefetch = () => {
        if (session.prefetchTimer) {
            clearTimeout(session.prefetchTimer)
            session.prefetchTimer = null
        }
        if (session.prefetchAbortController) {
            try {
                session.prefetchAbortController.abort()
            } catch {
                /* ignore */
            }
            session.prefetchAbortController = null
        }
    }

    const setBackdropImage = (url) => {
        const target = typeof url === 'string' && url.trim() ? url.trim() : DEFAULT_GAME_COVER_DATA_URI
        if (session.activeBackdropUrl === target) return
        session.activeBackdropUrl = target
        backdropImg.classList.remove('is-ready')
        backdropImg.onload = () => {
            backdropImg.classList.add('is-ready')
        }
        applySafeImageFallback(backdropImg, target, DEFAULT_GAME_COVER_DATA_URI)
        if (backdropImg.complete) {
            backdropImg.classList.add('is-ready')
        }
    }

    const updateCinemaCaption = () => {
        if (!cinemaCaptionEl) return
        const activeIdx = clamp(Math.round(session.currentProgress), 0, maxIndex)
        const gameTitle = safeGames[activeIdx]?.title || 'Vitrine 3D'
        const totalShots = Math.max(1, session.activeScreenshots.length)
        const currentShot = clamp(session.activeShotIndex, 0, totalShots - 1) + 1
        cinemaCaptionEl.textContent = `${gameTitle} · Foto ${currentShot} / ${totalShots}`
    }

    const selectShotByIndex = (shotIdx) => {
        const shots = session.activeScreenshots
        if (!shots || shots.length === 0) return
        const wrapped = ((shotIdx % shots.length) + shots.length) % shots.length
        session.activeShotIndex = wrapped
        const url = shots[wrapped]
        if (mediaStripEl) {
            mediaStripEl.querySelectorAll('.showcase-media-thumb').forEach((btn, idx) => {
                const active = idx === wrapped
                btn.classList.toggle('is-active', active)
                btn.setAttribute('aria-pressed', active ? 'true' : 'false')
            })
        }
        setBackdropImage(url)
        updateCinemaCaption()
    }

    const setCinemaMode = (enabled) => {
        const next = Boolean(enabled)
        if (session.isCinemaMode === next) return
        session.isCinemaMode = next
        stage.classList.toggle('is-cinema-mode', next)
        cinemaBar.setAttribute('aria-hidden', next ? 'false' : 'true')
        if (next) {
            dismissHint()
            if (session.activeScreenshots.length === 0) {
                const activeIdx = clamp(Math.round(session.currentProgress), 0, maxIndex)
                const fallbackUrl = safeGames[activeIdx]?.image_url || DEFAULT_GAME_COVER_DATA_URI
                session.activeScreenshots = [fallbackUrl]
                session.activeShotIndex = 0
                setBackdropImage(fallbackUrl)
            }
            updateCinemaCaption()
        }
    }
    session.setCinemaMode = setCinemaMode

    const renderDossierIdentity = (game, model, rich = null) => {
        if (eyebrowLineEl) {
            const metaParts = [model.platform]
            if (rich?.releaseYear) metaParts.push(rich.releaseYear)
            if (rich?.developer) metaParts.push(rich.developer)
            if (rich?.publisher && rich.publisher.toLowerCase() !== String(rich.developer || '').toLowerCase()) {
                metaParts.push(rich.publisher)
            }
            if (rich?.esrbRating) metaParts.push(rich.esrbRating)
            eyebrowLineEl.textContent = metaParts.join(' · ')
        }

        if (hudEyebrowEl) {
            const statusControl = session.canEditStatus
                ? `<label class="showcase-status-select-wrap">
                        <select id="showcaseStatusSelect" class="showcase-status-select" aria-label="Alterar status do jogo">
                            ${SHOWCASE_STATUS_OPTIONS.map((opt) => {
                                const isSel =
                                    opt.toLowerCase() === model.status.toLowerCase() ||
                                    (opt === 'Jogo Zerado' && model.status.toLowerCase() === 'zerado')
                                return `<option value="${escapeHtml(opt)}"${isSel ? ' selected' : ''}>${escapeHtml(opt)}</option>`
                            }).join('')}
                        </select>
                   </label>`
                : `<span class="showcase-status-badge">${escapeHtml(model.status)}</span>`

            const highlightHtml =
                model.highlightBadge && model.highlightBadge.toLowerCase() !== model.status.toLowerCase()
                    ? `<span class="showcase-highlight-badge">${escapeHtml(model.highlightBadge)}</span>`
                    : ''

            hudEyebrowEl.innerHTML = `${statusControl}${highlightHtml}`
        }

        if (collectiblesLineEl) {
            if (model.visibleTags.length > 0) {
                collectiblesLineEl.textContent = model.visibleTags.join(' · ')
                collectiblesLineEl.classList.remove('hidden')
            } else {
                collectiblesLineEl.textContent = ''
                collectiblesLineEl.classList.add('hidden')
            }
        }
    }

    const renderDossierGenres = (model, rich = null) => {
        if (!genresEl) return
        const combined = []
        const seen = new Set()
        ;[...(model.genres || []), ...(rich?.genres || []), ...(rich?.subTags || [])].forEach((g) => {
            if (combined.length >= 5) return
            const key = String(g).toLowerCase()
            if (seen.has(key)) return
            seen.add(key)
            combined.push(g)
        })
        genresEl.textContent = combined.join(' · ')
        genresEl.classList.toggle('hidden', combined.length === 0)
    }

    const renderDossierMetrics = (model, rich = null) => {
        if (!hudMetricsEl) return
        const cols = []
        if (model.metacritic) {
            cols.push(`
                <div class="showcase-metric-col is-mc ${getMetacriticTierClass(model.metacritic)}">
                    <span class="showcase-metric-label">Metacritic</span>
                    <strong class="showcase-metric-value">${escapeHtml(model.metacritic)}</strong>
                </div>
            `)
        }
        if (rich?.communityRating) {
            cols.push(`
                <div class="showcase-metric-col is-rating">
                    <span class="showcase-metric-label">Comunidade</span>
                    <strong class="showcase-metric-value">★ ${escapeHtml(rich.communityRating.toFixed(1))}</strong>
                </div>
            `)
        }
        if (model.hltb.main > 0) {
            cols.push(`
                <div class="showcase-metric-col">
                    <span class="showcase-metric-label">História</span>
                    <strong class="showcase-metric-value">${escapeHtml(model.hltb.main)}h</strong>
                </div>
            `)
        }
        if (model.hltb.extras > 0) {
            cols.push(`
                <div class="showcase-metric-col">
                    <span class="showcase-metric-label">Extras</span>
                    <strong class="showcase-metric-value">${escapeHtml(model.hltb.extras)}h</strong>
                </div>
            `)
        }
        if (model.hltb.comp > 0) {
            cols.push(`
                <div class="showcase-metric-col">
                    <span class="showcase-metric-label">100%</span>
                    <strong class="showcase-metric-value">${escapeHtml(model.hltb.comp)}h</strong>
                </div>
            `)
        }
        if (!session.isSharedMode && model.displayPrice) {
            cols.push(`
                <div class="showcase-metric-col is-price">
                    <span class="showcase-metric-label">Investimento</span>
                    <strong class="showcase-metric-value">${escapeHtml(model.displayPrice)}</strong>
                </div>
            `)
        }
        if (!session.isSharedMode && model.costPerHour) {
            cols.push(`
                <div class="showcase-metric-col is-cph">
                    <span class="showcase-metric-label">Custo/h</span>
                    <strong class="showcase-metric-value">${escapeHtml(model.costPerHour)}</strong>
                </div>
            `)
        }
        hudMetricsEl.innerHTML = cols.join('')
        hudMetricsEl.classList.toggle('hidden', cols.length === 0)
    }

    const renderMediaStrip = (screenshots, fallbackCoverUrl) => {
        if (!mediaStripEl) return
        mediaStripEl.innerHTML = ''
        if (!Array.isArray(screenshots) || screenshots.length === 0) {
            session.activeScreenshots = fallbackCoverUrl ? [fallbackCoverUrl] : []
            session.activeShotIndex = 0
            mediaStripEl.classList.add('hidden')
            return
        }

        session.activeScreenshots = [...screenshots]
        session.activeShotIndex = 0

        const frag = document.createDocumentFragment()
        screenshots.forEach((shotUrl, shotIdx) => {
            const btn = document.createElement('button')
            btn.type = 'button'
            btn.className = shotIdx === 0 ? 'showcase-media-thumb is-active' : 'showcase-media-thumb'
            btn.dataset.shotIndex = String(shotIdx)
            btn.dataset.shotUrl = shotUrl
            btn.setAttribute('aria-pressed', shotIdx === 0 ? 'true' : 'false')
            btn.setAttribute('aria-label', `Visualizar screenshot ${shotIdx + 1} (duplo clique para Modo Cinema)`)
            btn.title = 'Clique para trocar fundo · Duplo clique para Modo Cinema'

            const thumbImg = document.createElement('img')
            thumbImg.alt = `Screenshot ${shotIdx + 1}`
            thumbImg.loading = 'lazy'
            thumbImg.decoding = 'async'
            applySafeImageFallback(thumbImg, shotUrl, fallbackCoverUrl || DEFAULT_GAME_COVER_DATA_URI)

            btn.appendChild(thumbImg)
            frag.appendChild(btn)
        })

        mediaStripEl.appendChild(frag)
        mediaStripEl.classList.remove('hidden')
        setBackdropImage(screenshots[0])
        if (session.isCinemaMode) updateCinemaCaption()
    }

    const scheduleNextGamePrefetch = (currentIdx) => {
        cancelPendingPrefetch()
        const nextIdx = currentIdx + 1
        if (nextIdx >= safeGames.length) return
        const nextGame = safeGames[nextIdx]
        if (!nextGame?.title) return

        const nextKey = normalizeDetailsCacheKey(nextGame.title)
        if (showcaseDetailsMemoryCache.has(nextKey)) return

        const runPrefetch = () => {
            if (activeSession !== session) return
            if (Math.round(session.targetProgress) !== currentIdx) return
            const ctrl = new AbortController()
            session.prefetchAbortController = ctrl
            fetchShowcaseRichDetails(nextGame, ctrl.signal).catch(() => {})
        }

        session.prefetchTimer = setTimeout(() => {
            session.prefetchTimer = null
            if (typeof window.requestIdleCallback === 'function') {
                window.requestIdleCallback(runPrefetch, { timeout: 900 })
            } else {
                runPrefetch()
            }
        }, PREFETCH_DELAY_MS)
    }

    const hydrateRichDetailsIntoDom = (game, model, rich, gameIndex) => {
        renderDossierIdentity(game, model, rich)
        renderDossierGenres(model, rich)
        renderDossierMetrics(model, rich)

        if (synopsisSkeletonEl) synopsisSkeletonEl.classList.add('hidden')
        if (synopsisEl) {
            synopsisEl.classList.remove('hidden')
            synopsisEl.textContent = rich?.synopsis || buildFallbackSynopsis(model)
        }
        renderMediaStrip(rich?.screenshots || [], model.imageUrl)
        scheduleNextGamePrefetch(gameIndex)
    }

    const scheduleRichDetailsFetch = (game, model, gameIndex) => {
        if (session.detailsDebounceTimer) {
            clearTimeout(session.detailsDebounceTimer)
            session.detailsDebounceTimer = null
        }
        cancelPendingPrefetch()
        if (session.detailsAbortController) {
            try {
                session.detailsAbortController.abort()
            } catch {
                /* ignore */
            }
            session.detailsAbortController = null
        }

        session.detailsRequestSeq += 1
        const currentSeq = session.detailsRequestSeq
        const cacheKey = normalizeDetailsCacheKey(game?.title)

        // Hit L1 em memória -> hidratação instantânea (0ms)
        if (showcaseDetailsMemoryCache.has(cacheKey)) {
            hydrateRichDetailsIntoDom(game, model, showcaseDetailsMemoryCache.get(cacheKey), gameIndex)
            return
        }

        if (synopsisEl) synopsisEl.classList.add('hidden')
        if (synopsisSkeletonEl) synopsisSkeletonEl.classList.remove('hidden')
        if (mediaStripEl) {
            mediaStripEl.innerHTML = ''
            mediaStripEl.classList.add('hidden')
        }

        session.detailsDebounceTimer = setTimeout(async () => {
            session.detailsDebounceTimer = null
            if (activeSession !== session || currentSeq !== session.detailsRequestSeq) return

            const ctrl = new AbortController()
            session.detailsAbortController = ctrl

            const rich = await fetchShowcaseRichDetails(game, ctrl.signal)
            if (activeSession !== session || currentSeq !== session.detailsRequestSeq || ctrl.signal.aborted) {
                return
            }
            hydrateRichDetailsIntoDom(game, model, rich, gameIndex)
        }, DETAILS_DEBOUNCE_MS)
    }

    const updateRailUI = () => {
        const activeIdx = clamp(Math.round(session.currentProgress), 0, maxIndex)
        const ratio = maxIndex > 0 ? clamp(session.currentProgress / maxIndex, 0, 1) : 0
        const pct = (ratio * 100).toFixed(2)
        if (railFillEl) railFillEl.style.height = `${pct}%`
        if (railThumbEl) railThumbEl.style.top = `${pct}%`
        if (railTrackEl) railTrackEl.setAttribute('aria-valuenow', String(activeIdx + 1))
        if (counterEl) counterEl.textContent = formatSpatialCounter(activeIdx, safeGames.length)

        const { prevTitle, nextTitle } = resolveNeighborTitles(safeGames, activeIdx)
        if (prevHintEl) {
            if (prevTitle) {
                prevHintEl.textContent = `Anterior: ${prevTitle}`
                prevHintEl.title = `Voltar para ${prevTitle}`
                prevHintEl.classList.remove('hidden')
            } else {
                prevHintEl.textContent = ''
                prevHintEl.classList.add('hidden')
            }
        }
        if (nextHintEl) {
            if (nextTitle) {
                nextHintEl.textContent = `A seguir: ${nextTitle}`
                nextHintEl.title = `Voar para ${nextTitle}`
                nextHintEl.classList.remove('hidden')
            } else {
                nextHintEl.textContent = ''
                nextHintEl.classList.add('hidden')
            }
        }
    }

    const triggerDossierChoreography = () => {
        if (session.reducedMotion || !dossierInnerEl) return
        dossierInnerEl.classList.remove('is-stagger-enter')
        window.requestAnimationFrame(() => {
            if (activeSession === session && dossierInnerEl) {
                dossierInnerEl.classList.add('is-stagger-enter')
            }
        })
    }

    const updateHudForIndex = (index, forceRefresh = false) => {
        const safeIdx = clamp(index, 0, maxIndex)
        if (!forceRefresh && session.renderedHudIndex === safeIdx) return
        session.renderedHudIndex = safeIdx

        const game = safeGames[safeIdx]
        const model = buildShowcaseItemModel(game, safeIdx, { isSharedMode: session.isSharedMode })
        const palette = resolveAtmospherePalette(game)
        session.targetPrimaryRgb = [...palette.primaryRgb]
        session.targetSecondaryRgb = [...palette.secondaryRgb]
        stage.style.setProperty('--showcase-accent', palette.accentOklch)

        setBackdropImage(model.imageUrl || DEFAULT_GAME_COVER_DATA_URI)
        renderDossierIdentity(game, model, null)
        renderDossierGenres(model, null)
        renderDossierMetrics(model, null)

        if (hudTitleEl) {
            hudTitleEl.textContent = model.title
        }

        if (progressBlockEl) {
            if (model.playProgress) {
                progressBlockEl.classList.remove('hidden')
                if (progressLabelEl) progressLabelEl.textContent = model.playProgress.label
                if (progressPctEl) progressPctEl.textContent = `${model.playProgress.percent}%`
                if (progressFillEl) {
                    progressFillEl.style.setProperty('--progress-pct', `${model.playProgress.percent}%`)
                }
                if (remainingLabelEl) {
                    if (model.remainingHoursLabel) {
                        remainingLabelEl.textContent = model.remainingHoursLabel
                        remainingLabelEl.classList.remove('hidden')
                    } else {
                        remainingLabelEl.textContent = ''
                        remainingLabelEl.classList.add('hidden')
                    }
                }
            } else {
                progressBlockEl.classList.add('hidden')
                if (progressLabelEl) progressLabelEl.textContent = ''
                if (progressPctEl) progressPctEl.textContent = ''
                if (progressFillEl) progressFillEl.style.setProperty('--progress-pct', '0%')
                if (remainingLabelEl) {
                    remainingLabelEl.textContent = ''
                    remainingLabelEl.classList.add('hidden')
                }
            }
        }

        if (noteBlockEl) {
            if (!session.isSharedMode && model.personalNote) {
                noteBlockEl.textContent = model.personalNote
                noteBlockEl.classList.remove('hidden')
            } else {
                noteBlockEl.textContent = ''
                noteBlockEl.classList.add('hidden')
            }
        }

        if (!forceRefresh) {
            triggerDossierChoreography()
        }
        scheduleRichDetailsFetch(game, model, safeIdx)
    }

    const computeTunnelCenterOffsetX = () => {
        if (session.mobile) return 0
        // Ultrawide: reduz o vão central de ~750px para composição balanceada sem sobreposição
        if (session.stageWidth >= 1900) return Math.round(session.stageWidth * 0.06)
        if (session.stageWidth >= 1400) return Math.round(session.stageWidth * 0.135)
        if (session.stageWidth >= 1024) return Math.round(session.stageWidth * 0.17)
        return Math.round(session.stageWidth * 0.13)
    }

    const syncCanvasSize = () => {
        const rect = stage.getBoundingClientRect()
        const width = Math.max(320, Math.round(rect.width || window.innerWidth || 1280))
        const height = Math.max(320, Math.round(rect.height || window.innerHeight - 64 || 720))
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
        session.stageWidth = width
        session.stageHeight = height
        session.dpr = dpr
        session.mobile = isMobileViewport()

        const targetW = Math.round(width * dpr)
        const targetH = Math.round(height * dpr)
        if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW
            canvas.height = targetH
        }
    }

    const drawAtmosphereCanvas = (nowMs, dtSec) => {
        if (!session.ctx) return
        const { ctx: c, stageWidth: w, stageHeight: h, dpr } = session
        c.save()
        c.setTransform(dpr, 0, 0, dpr, 0, 0)
        c.clearRect(0, 0, w, h)

        const [r1, g1, b1] = session.currentPrimaryRgb
        const [r2, g2, b2] = session.currentSecondaryRgb
        const t = nowMs * 0.00032
        const maxDim = Math.max(w, h)
        const centerOffset = computeTunnelCenterOffsetX()

        const b1x = w * 0.5 + centerOffset * 0.85 + Math.sin(t * 0.9) * w * 0.06 + session.pointerX * 30
        const b1y = h * (0.45 + Math.cos(t * 0.7) * 0.07) + session.pointerY * 22
        const grad1 = c.createRadialGradient(b1x, b1y, 12, b1x, b1y, maxDim * 0.52)
        grad1.addColorStop(0, `rgba(${Math.round(r1)}, ${Math.round(g1)}, ${Math.round(b1)}, 0.30)`)
        grad1.addColorStop(0.45, `rgba(${Math.round(r1)}, ${Math.round(g1)}, ${Math.round(b1)}, 0.10)`)
        grad1.addColorStop(1, 'rgba(7, 8, 15, 0)')
        c.fillStyle = grad1
        c.fillRect(0, 0, w, h)

        const b2x = w * (0.24 + Math.cos(t * 0.8) * 0.07) - session.pointerX * 24
        const b2y = h * (0.64 + Math.sin(t * 0.65) * 0.07) - session.pointerY * 18
        const grad2 = c.createRadialGradient(b2x, b2y, 10, b2x, b2y, maxDim * 0.44)
        grad2.addColorStop(0, `rgba(${Math.round(r2)}, ${Math.round(g2)}, ${Math.round(b2)}, 0.22)`)
        grad2.addColorStop(0.5, `rgba(${Math.round(r2)}, ${Math.round(g2)}, ${Math.round(b2)}, 0.06)`)
        grad2.addColorStop(1, 'rgba(7, 8, 15, 0)')
        c.fillStyle = grad2
        c.fillRect(0, 0, w, h)

        const cx = w * 0.5 + centerOffset + session.pointerX * 24
        const cy = h * 0.47 + session.pointerY * 18
        const warpMultiplier = session.isWarpBoost ? 2.4 : 1.45
        const zStep = session.reducedMotion
            ? 0
            : (0.045 + session.velocity * warpMultiplier) * clamp(dtSec, 0.008, 0.05)
        const fov = Math.min(w, h) * 0.68

        for (let i = 0; i < session.particles.length; i += 1) {
            const p = session.particles[i]
            const prevZ = p.z
            p.z -= zStep
            if (p.z <= 0.06) {
                p.z = 1.58
            } else if (p.z > 1.62) {
                p.z = 0.09
            }

            const sx = cx + (p.x * fov) / p.z
            const sy = cy + (p.y * fov) / p.z
            if (sx < -24 || sx > w + 24 || sy < -24 || sy > h + 24) continue

            const depthFactor = clamp(1 - p.z / 1.62, 0.08, 1)
            const radius = clamp(p.size * (0.45 + depthFactor * 1.6), 0.55, 3.0)
            const alpha = clamp(p.alpha * (0.25 + depthFactor * 0.9), 0.05, 0.8)
            const color = p.warm
                ? `rgba(${Math.round(r1 * 0.45 + 145)}, ${Math.round(g1 * 0.45 + 145)}, ${Math.round(b1 * 0.45 + 145)}, ${alpha.toFixed(2)})`
                : `rgba(${Math.round(r2 * 0.35 + 165)}, ${Math.round(g2 * 0.35 + 165)}, ${Math.round(b2 * 0.35 + 165)}, ${alpha.toFixed(2)})`

            if (!session.reducedMotion && Math.abs(session.velocity) > 0.035) {
                const trailZ = clamp(prevZ + Math.sign(session.velocity) * 0.045, 0.06, 1.65)
                const tx = cx + (p.x * fov) / trailZ
                const ty = cy + (p.y * fov) / trailZ
                c.strokeStyle = color
                c.lineWidth = Math.max(0.8, radius * 0.8)
                c.beginPath()
                c.moveTo(tx, ty)
                c.lineTo(sx, sy)
                c.stroke()
            } else {
                c.fillStyle = color
                c.beginPath()
                c.arc(sx, sy, radius, 0, Math.PI * 2)
                c.fill()
            }
        }

        c.restore()
    }

    const syncSpatialCards = () => {
        const activeIdx = clamp(Math.round(session.currentProgress), 0, maxIndex)
        const win = resolveSpatialWindow(activeIdx, safeGames.length, { behind: 2, ahead: 6 })
        const keepSet = new Set(win.indices)
        const centerOffsetX = computeTunnelCenterOffsetX()

        session.cardPool.forEach((node, idx) => {
            if (!keepSet.has(idx)) {
                node.remove()
                session.cardPool.delete(idx)
            }
        })

        win.indices.forEach((idx) => {
            if (!session.cardPool.has(idx)) {
                const node = createSpatialCardNode(safeGames[idx], idx, session.isSharedMode)
                session.cardPool.set(idx, node)
                world.appendChild(node)
            }
        })

        // Parallax suave no backdrop reagindo ao cursor (desativado no Modo Cinema e reduced-motion)
        if (!session.reducedMotion && !session.isCinemaMode) {
            const bpx = Math.round(session.pointerX * -14 * 10) / 10
            const bpy = Math.round(session.pointerY * -10 * 10) / 10
            backdropImg.style.setProperty('--backdrop-px', `${bpx}px`)
            backdropImg.style.setProperty('--backdrop-py', `${bpy}px`)
        } else {
            backdropImg.style.setProperty('--backdrop-px', '0px')
            backdropImg.style.setProperty('--backdrop-py', '0px')
        }

        const mxPct = `${clamp(50 + session.pointerX * 42, 6, 94).toFixed(1)}%`
        const myPct = `${clamp(50 + session.pointerY * 42, 6, 94).toFixed(1)}%`

        session.cardPool.forEach((node, idx) => {
            const delta = idx - session.currentProgress
            const tr = computeSpatialCardTransform({
                delta,
                index: idx,
                velocity: session.reducedMotion ? 0 : session.velocity,
                pointerX: session.reducedMotion ? 0 : session.pointerX,
                pointerY: session.reducedMotion ? 0 : session.pointerY,
                isMobile: session.mobile,
                stageWidth: session.stageWidth,
                centerOffsetX,
            })

            const isFocused = Math.abs(delta) < 0.35
            node.style.transform = `translate3d(${tr.x}px, ${tr.y}px, ${tr.z}px) rotateY(${tr.rotateY}deg) rotateX(${tr.rotateX}deg) scale(${tr.scale})`
            node.style.opacity = String(tr.opacity)
            node.style.zIndex = String(tr.zIndex)
            node.style.filter = tr.blur > 0.15 ? `blur(${tr.blur}px)` : ''
            node.style.pointerEvents = tr.opacity > 0.12 ? 'auto' : 'none'
            node.style.setProperty('--sheen-x', `${tr.sheenX}%`)
            node.style.setProperty('--sheen-y', `${tr.sheenY}%`)
            if (isFocused && !session.reducedMotion) {
                node.style.setProperty('--mx', mxPct)
                node.style.setProperty('--my', myPct)
            }
            node.classList.toggle('is-focused', isFocused)
        })

        updateHudForIndex(activeIdx)
        updateRailUI()
    }

    const scheduleIdlePause = () => {
        if (session.idleTimer) return
        session.idleTimer = setTimeout(() => {
            session.idleTimer = null
            if (activeSession !== session) return
            const isProgressSettled = Math.abs(session.targetProgress - session.currentProgress) <= 0.0005
            const isPointerSettled =
                Math.abs(session.targetPointerX - session.pointerX) <= 0.002 &&
                Math.abs(session.targetPointerY - session.pointerY) <= 0.002
            if (isProgressSettled && isPointerSettled && session.rafId !== null) {
                window.cancelAnimationFrame(session.rafId)
                session.rafId = null
            }
        }, IDLE_PAUSE_MS)
    }

    const renderSingleFrame = (nowMs = performance.now()) => {
        const dtSec = session.lastFrameTs ? (nowMs - session.lastFrameTs) / 1000 : 0.016
        session.lastFrameTs = nowMs

        if (session.reducedMotion) {
            session.currentProgress = session.targetProgress
            session.velocity = 0
            session.isWarpBoost = false
            session.pointerX = 0
            session.pointerY = 0
            session.currentPrimaryRgb = [...session.targetPrimaryRgb]
            session.currentSecondaryRgb = [...session.targetSecondaryRgb]
            syncSpatialCards()
            drawAtmosphereCanvas(nowMs, 0.016)
            return true
        }

        const lerpFactor = session.isWarpBoost ? 0.14 : 0.11
        const progStep = stepInertialValue(session.currentProgress, session.targetProgress, lerpFactor, 0.0005)
        session.currentProgress = progStep.value
        session.velocity = progStep.velocity
        if (progStep.settled) session.isWarpBoost = false

        const pxStep = stepInertialValue(session.pointerX, session.targetPointerX, 0.09, 0.001)
        const pyStep = stepInertialValue(session.pointerY, session.targetPointerY, 0.09, 0.001)
        session.pointerX = pxStep.value
        session.pointerY = pyStep.value

        session.currentPrimaryRgb = lerpRgb(session.currentPrimaryRgb, session.targetPrimaryRgb, 0.065)
        session.currentSecondaryRgb = lerpRgb(session.currentSecondaryRgb, session.targetSecondaryRgb, 0.065)

        syncSpatialCards()
        drawAtmosphereCanvas(nowMs, dtSec)

        const colorDelta =
            Math.abs(session.currentPrimaryRgb[0] - session.targetPrimaryRgb[0]) +
            Math.abs(session.currentPrimaryRgb[1] - session.targetPrimaryRgb[1]) +
            Math.abs(session.currentPrimaryRgb[2] - session.targetPrimaryRgb[2])

        return progStep.settled && pxStep.settled && pyStep.settled && colorDelta < 0.8
    }

    const ensureLoopRunning = () => {
        if (activeSession !== session) return
        if (session.reducedMotion) {
            renderSingleFrame(performance.now())
            return
        }
        if (session.rafId !== null) return
        session.lastFrameTs = performance.now()
        const tick = (nowMs) => {
            if (activeSession !== session) return
            if (document.hidden) {
                session.rafId = null
                return
            }
            const settled = renderSingleFrame(nowMs)
            if (settled) {
                scheduleIdlePause()
            } else if (session.idleTimer) {
                clearTimeout(session.idleTimer)
                session.idleTimer = null
            }
            if (activeSession === session) {
                session.rafId = window.requestAnimationFrame(tick)
            }
        }
        session.rafId = window.requestAnimationFrame(tick)
    }

    const scheduleMagneticSnap = () => {
        if (session.snapTimer) clearTimeout(session.snapTimer)
        session.snapTimer = setTimeout(() => {
            if (activeSession !== session) return
            session.targetProgress = clamp(Math.round(session.targetProgress), 0, maxIndex)
            ensureLoopRunning()
        }, SNAP_DELAY_MS)
    }

    const flyToIndex = (targetIdx, { warp = false } = {}) => {
        dismissHint()
        cancelPendingPrefetch()
        if (session.snapTimer) {
            clearTimeout(session.snapTimer)
            session.snapTimer = null
        }
        session.isWarpBoost = Boolean(warp)
        session.targetProgress = clamp(targetIdx, 0, maxIndex)
        ensureLoopRunning()
    }

    const triggerRandomWarp = () => {
        if (safeGames.length <= 1) return
        const curIdx = clamp(Math.round(session.targetProgress), 0, maxIndex)
        const nextIdx = pickRandomShowcaseIndex(curIdx, safeGames.length)
        flyToIndex(nextIdx, { warp: true })
    }

    // --- EVENT LISTENERS (100% delegados, zero inline onclick, cleanup garantido) ---
    const addListener = (target, event, handler, options) => {
        target.addEventListener(event, handler, options)
        session.cleanups.push(() => target.removeEventListener(event, handler, options))
    }

    // 1. Wheel
    addListener(
        window,
        'wheel',
        (e) => {
            if (session.isCinemaMode) return
            if (isAnyOverlayOrInputActive(e.target)) return
            if (e.target?.closest?.('#desktopSidebar, .glass-header, #mobileBottomNav')) return
            e.preventDefault()
            dismissHint()
            cancelPendingPrefetch()
            const scale = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 400 : 1
            const delta = e.deltaY * scale * 0.0026
            session.targetProgress = clamp(session.targetProgress + delta, 0, maxIndex)
            ensureLoopRunning()
            scheduleMagneticSnap()
        },
        { passive: false },
    )

    // 2. Pointer Parallax & Foil Tracking
    addListener(stage, 'pointermove', (e) => {
        if (session.reducedMotion || e.pointerType === 'touch') return
        const rect = stage.getBoundingClientRect()
        if (!rect.width || !rect.height) return
        const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1
        const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1
        session.targetPointerX = clamp(nx, -1, 1)
        session.targetPointerY = clamp(ny, -1, 1)
        ensureLoopRunning()
    })

    addListener(stage, 'pointerleave', () => {
        session.targetPointerX = 0
        session.targetPointerY = 0
        ensureLoopRunning()
    })

    // 3. Touch drag com inércia (Mobile)
    let touchStartY = 0
    let touchLastY = 0
    let touchVelocity = 0
    let isTouchDragging = false

    addListener(
        stage,
        'touchstart',
        (e) => {
            if (session.isCinemaMode || e.touches.length !== 1) return
            if (e.target.closest('button, select, .showcase-rail, .showcase-media-strip')) return
            isTouchDragging = true
            touchStartY = e.touches[0].clientY
            touchLastY = touchStartY
            touchVelocity = 0
            if (session.snapTimer) {
                clearTimeout(session.snapTimer)
                session.snapTimer = null
            }
        },
        { passive: true },
    )

    addListener(
        stage,
        'touchmove',
        (e) => {
            if (!isTouchDragging || e.touches.length !== 1) return
            const curY = e.touches[0].clientY
            const dy = touchLastY - curY
            touchLastY = curY
            if (Math.abs(curY - touchStartY) > 6) {
                e.preventDefault()
                dismissHint()
                cancelPendingPrefetch()
            }
            const step = dy / 190
            touchVelocity = step
            session.targetProgress = clamp(session.targetProgress + step, 0, maxIndex)
            ensureLoopRunning()
        },
        { passive: false },
    )

    addListener(stage, 'touchend', () => {
        if (!isTouchDragging) return
        isTouchDragging = false
        const momentum = clamp(touchVelocity * 3.2, -2.5, 2.5)
        session.targetProgress = clamp(Math.round(session.targetProgress + momentum), 0, maxIndex)
        ensureLoopRunning()
    })

    // 4. Clique inteligente nas capas
    addListener(world, 'click', (e) => {
        if (session.isCinemaMode) return
        const card = e.target.closest('.showcase-card-3d[data-game-index]')
        if (!card) return
        const idx = Number(card.dataset.gameIndex)
        if (!Number.isFinite(idx) || idx < 0 || idx >= safeGames.length) return
        dismissHint()
        if (Math.abs(idx - session.currentProgress) < 0.35) {
            onOpenDetails?.(safeGames[idx])
        } else {
            flyToIndex(idx)
        }
    })

    // 5. Ações do Dossiê (Abrir Ficha / Game TV / Modo Cinema / Aleatório / Screenshots / Troca Rápida de Status)
    addListener(dossier, 'click', (e) => {
        const thumbBtn = e.target.closest('.showcase-media-thumb')
        if (thumbBtn) {
            const shotIdx = Number(thumbBtn.dataset.shotIndex)
            if (Number.isFinite(shotIdx)) selectShotByIndex(shotIdx)
            return
        }
        const btn = e.target.closest('[data-showcase-action]')
        if (!btn) return
        const activeIdx = clamp(Math.round(session.currentProgress), 0, maxIndex)
        const game = safeGames[activeIdx]
        if (!game) return

        const action = btn.dataset.showcaseAction
        if (action === 'open-details') {
            onOpenDetails?.(game)
        } else if (action === 'open-tv') {
            onOpenTV?.(game)
        } else if (action === 'toggle-cinema') {
            setCinemaMode(!session.isCinemaMode)
        } else if (action === 'random-warp') {
            triggerRandomWarp()
        }
    })

    addListener(dossier, 'dblclick', (e) => {
        const thumbBtn = e.target.closest('.showcase-media-thumb')
        if (!thumbBtn) return
        const shotIdx = Number(thumbBtn.dataset.shotIndex)
        if (Number.isFinite(shotIdx)) selectShotByIndex(shotIdx)
        setCinemaMode(true)
    })

    addListener(dossier, 'change', async (e) => {
        const selectEl = e.target.closest('#showcaseStatusSelect')
        if (!selectEl || !session.canEditStatus) return
        const activeIdx = clamp(Math.round(session.currentProgress), 0, maxIndex)
        const game = safeGames[activeIdx]
        if (!game) return

        const prevStatus = game.status
        const nextStatus = selectEl.value
        if (!nextStatus || nextStatus === prevStatus) return

        selectEl.disabled = true
        try {
            const ok = await onChangeStatus(game, nextStatus)
            if (activeSession !== session) return
            if (ok !== false) {
                game.status = nextStatus
                const palette = resolveAtmospherePalette(game)
                session.targetPrimaryRgb = [...palette.primaryRgb]
                session.targetSecondaryRgb = [...palette.secondaryRgb]
                stage.style.setProperty('--showcase-accent', palette.accentOklch)
                updateHudForIndex(activeIdx, true)
                ensureLoopRunning()
            } else {
                selectEl.value = prevStatus
            }
        } catch {
            if (selectEl) selectEl.value = prevStatus
        } finally {
            if (selectEl) selectEl.disabled = false
        }
    })

    if (mediaStripEl) {
        addListener(mediaStripEl, 'pointerover', (e) => {
            if (e.pointerType === 'touch') return
            const thumbBtn = e.target.closest('.showcase-media-thumb')
            if (!thumbBtn) return
            const shotIdx = Number(thumbBtn.dataset.shotIndex)
            if (Number.isFinite(shotIdx)) selectShotByIndex(shotIdx)
        })
    }

    // 5b. Controles do Modo Cinema
    addListener(cinemaBar, 'click', (e) => {
        const btn = e.target.closest('[data-cinema-nav]')
        if (!btn) return
        const nav = btn.dataset.cinemaNav
        if (nav === 'prev') selectShotByIndex(session.activeShotIndex - 1)
        else if (nav === 'next') selectShotByIndex(session.activeShotIndex + 1)
        else if (nav === 'exit') setCinemaMode(false)
    })

    // 6. Trilho de Profundidade (setas ↑/↓, Anterior/Próximo, Scrubber + Tooltip Preview)
    addListener(rail, 'click', (e) => {
        const navBtn = e.target.closest('[data-showcase-nav]')
        if (!navBtn) return
        const dir = navBtn.dataset.showcaseNav === 'prev' ? -1 : 1
        flyToIndex(Math.round(session.targetProgress) + dir)
    })

    let isRailScrubbing = false
    const updateRailPreviewAtClientY = (clientY) => {
        if (!railTrackEl || !railPreviewEl) return
        const rect = railTrackEl.getBoundingClientRect()
        if (!rect.height) return
        const ratio = clamp((clientY - rect.top) / rect.height, 0, 1)
        const previewIdx = resolveIndexFromRailRatio(ratio, safeGames.length)
        const previewGame = safeGames[previewIdx]
        if (!previewGame) return
        const labelNum = String(previewIdx + 1).padStart(2, '0')
        railPreviewEl.textContent = `#${labelNum} · ${previewGame.title}`
        railPreviewEl.style.top = `${(ratio * 100).toFixed(1)}%`
        railPreviewEl.classList.remove('hidden')
    }

    const scrubToClientY = (clientY) => {
        if (!railTrackEl) return
        const rect = railTrackEl.getBoundingClientRect()
        if (!rect.height) return
        const ratio = clamp((clientY - rect.top) / rect.height, 0, 1)
        dismissHint()
        cancelPendingPrefetch()
        session.targetProgress = ratio * maxIndex
        updateRailPreviewAtClientY(clientY)
        ensureLoopRunning()
    }

    if (railTrackEl) {
        addListener(railTrackEl, 'pointerdown', (e) => {
            isRailScrubbing = true
            railTrackEl.setPointerCapture?.(e.pointerId)
            scrubToClientY(e.clientY)
        })
        addListener(railTrackEl, 'pointermove', (e) => {
            if (isRailScrubbing) {
                scrubToClientY(e.clientY)
            } else if (e.pointerType !== 'touch') {
                updateRailPreviewAtClientY(e.clientY)
            }
        })
        addListener(railTrackEl, 'pointerup', (e) => {
            if (!isRailScrubbing) return
            isRailScrubbing = false
            railTrackEl.releasePointerCapture?.(e.pointerId)
            scheduleMagneticSnap()
        })
        addListener(railTrackEl, 'pointerleave', () => {
            if (!isRailScrubbing && railPreviewEl) {
                railPreviewEl.classList.add('hidden')
            }
        })
    }

    // 7. Teclado (incluindo H Modo Cinema, R Aleatório e setas no Modo Cinema)
    addListener(window, 'keydown', (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return
        if (isAnyOverlayOrInputActive(e.target)) return

        const lowerKey = String(e.key || '').toLowerCase()

        if (session.isCinemaMode) {
            if (e.key === 'Escape' || lowerKey === 'h') {
                e.preventDefault()
                setCinemaMode(false)
            } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                e.preventDefault()
                selectShotByIndex(session.activeShotIndex + 1)
            } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                e.preventDefault()
                selectShotByIndex(session.activeShotIndex - 1)
            }
            return
        }

        if (lowerKey === 'h') {
            e.preventDefault()
            setCinemaMode(true)
        } else if (lowerKey === 'r') {
            e.preventDefault()
            triggerRandomWarp()
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight' || e.key === 'PageDown') {
            e.preventDefault()
            flyToIndex(Math.round(session.targetProgress) + 1)
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft' || e.key === 'PageUp') {
            e.preventDefault()
            flyToIndex(Math.round(session.targetProgress) - 1)
        } else if (e.key === 'Home') {
            e.preventDefault()
            flyToIndex(0)
        } else if (e.key === 'End') {
            e.preventDefault()
            flyToIndex(maxIndex)
        } else if (e.key === 'Enter' && !e.target?.closest('button, a, select')) {
            e.preventDefault()
            const activeIdx = clamp(Math.round(session.currentProgress), 0, maxIndex)
            if (safeGames[activeIdx]) onOpenDetails?.(safeGames[activeIdx])
        }
    })

    // 8. Resize & Visibility
    addListener(window, 'resize', () => {
        syncCanvasSize()
        ensureLoopRunning()
    })

    addListener(document, 'visibilitychange', () => {
        if (!document.hidden) ensureLoopRunning()
    })

    // Boot inicial sincronizado
    syncCanvasSize()
    syncSpatialCards()
    drawAtmosphereCanvas(performance.now(), 0.016)
    ensureLoopRunning()

    return stage
}
