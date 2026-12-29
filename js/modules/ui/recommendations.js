/**
 * Hub Dedicado `DESCOBERTA DNA 2026` — Frontend Moderno (Zero Inline Legacy)
 *
 * - Delegação limpa via `data-dna-action`, 100% CSS em `css/discover.css` (tokens oklch)
 * - Painel Visual do DNA + Sintonizador (4 trilhas Lazy + Filtro de Plataforma)
 * - Hero Editorial Match #1 + Grade Fluida + 4 ações (+ Desejados, Já Tenho, Não é pra mim, Ver na Game TV)
 * - #recRadarModal 2026 acessível com seletor de plataforma e navegação por teclado (ArrowLeft/ArrowRight/Esc)
 */

import { appStore } from '../store.js'
import { GameService } from '../../services/api.js'
import { HLTBService } from '../../services/hltbService.js'
import { escapeHtml, sanitizeUrl } from '../../utils/sanitize.js'
import { normalizeGameTitleKey } from '../../utils/tvHelpers.js'
import {
    DEFAULT_GAME_COVER_DATA_URI,
    applySafeImageFallback,
    runViewTransition,
} from '../../utils/uiHelpers.js'
import {
    formatPlatformBadge,
    clearRecommendationCache,
    clearIgnoredGames,
    getRecommendationTrack,
    loadMoreTrack,
    getIgnoredGamesMeta,
    ignoreGame,
    resolveTargetPlatformForRec,
    buildDNA,
    buildVisualDNASummary,
} from '../recommender.js'
import { modalFocusManager, showToast } from './modals.js'

const TRACK_CONFIG = [
    { key: 'top', label: 'Top Match', icon: 'fa-fire' },
    { key: 'discovery', label: 'Novos Horizontes', icon: 'fa-compass' },
    { key: 'essentials', label: 'Clássicos 85+', icon: 'fa-crown' },
    { key: 'indie', label: 'Pérolas Indie', icon: 'fa-gem' },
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

const hubState = {
    activeTrack: 'top',
    platformFilter: 'owned',
    itemsByKey: new Map(),
    itemsMap: new Map(),
    addedWishlistIds: new Set(),
    activeModalRecId: null,
    lastRenderSignature: null,
    isLoadingTrack: false,
    modalKeyListenerBound: false,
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

const buildLibrarySignature = (allGames = []) => {
    const list = Array.isArray(allGames) ? allGames : []
    const ignoredLen = getIgnoredGamesMeta().length
    const base = list
        .map((g) => `${g?.id ?? g?.title ?? ''}:${g?.status ?? ''}:${g?.platform ?? ''}:${(g?.tags || []).length}`)
        .join('|')
    return `${base}::ig=${ignoredLen}`
}

const applyCoverFallbacks = (rootEl) => {
    if (!rootEl) return
    rootEl.querySelectorAll('img[data-safe-cover="true"]').forEach((img) => {
        img.addEventListener('error', () => applySafeImageFallback(img), { once: true })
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

const buildProfilePanelMarkup = (allGames) => {
    const dna = buildDNA(allGames)
    const ignoredMeta = getIgnoredGamesMeta()
    const summary = buildVisualDNASummary(dna, ignoredMeta, allGames)

    const barsHtml =
        summary.topGenres.length > 0
            ? summary.topGenres
                  .map(
                      (g) => `
                        <div class="dna-genre-bar-row">
                            <span class="dna-genre-bar-label" title="${escapeHtml(g.name)}">${escapeHtml(g.name)}</span>
                            <div class="dna-genre-bar-track">
                                <div class="dna-genre-bar-fill" data-dna-pct="${g.percent}"></div>
                            </div>
                            <span class="dna-genre-bar-val">${g.percent}%</span>
                        </div>`,
                  )
                  .join('')
            : '<div class="dna-rocchio-status">Cadastre jogos com gêneros para calibrar suas afinidades.</div>'

    const platChipsHtml =
        summary.topPlatforms.length > 0
            ? summary.topPlatforms
                  .map(
                      (p) =>
                          `<span class="dna-meta-chip"><i class="fa-solid fa-gamepad"></i> ${escapeHtml(p)}</span>`,
                  )
                  .join('')
            : '<span class="dna-meta-chip"><i class="fa-solid fa-globe"></i> Multiplataforma</span>'

    const rocchioText =
        summary.negativeSignalCount > 0
            ? `${summary.negativeSignalCount} ${summary.negativeSignalCount === 1 ? 'sinal Rocchio aprendido' : 'sinais Rocchio aprendidos'}`
            : 'Aprendizado negativo Rocchio ativo'

    const clearBtnHtml =
        summary.negativeSignalCount > 0
            ? '<button type="button" class="dna-clear-ignored-btn" data-dna-action="clear-ignored">Limpar ignorados</button>'
            : ''

    return `
        <section class="dna-profile-panel" aria-label="Resumo do seu DNA Gamer">
            <div class="dna-profile-col">
                <div class="dna-section-kicker">
                    <i class="fa-solid fa-dna"></i>
                    <span>Seu DNA Gamer</span>
                </div>
                <div class="dna-genre-bars">${barsHtml}</div>
            </div>
            <div class="dna-profile-col">
                <div class="dna-section-kicker">
                    <i class="fa-solid fa-sliders"></i>
                    <span>Base de Calibração (${summary.anchorCount} ${summary.anchorCount === 1 ? 'jogo-âncora' : 'jogos-âncora'})</span>
                </div>
                <div class="dna-profile-meta-chips">${platChipsHtml}</div>
                <div class="dna-rocchio-row">
                    <span class="dna-rocchio-status" id="dnaRocchioStatus">
                        <i class="fa-solid fa-brain"></i>
                        <span>${escapeHtml(rocchioText)}</span>
                    </span>
                    ${clearBtnHtml}
                </div>
            </div>
        </section>
    `
}

const buildTuningBarMarkup = (allGames) => {
    const dna = buildDNA(allGames)
    const summary = buildVisualDNASummary(dna, getIgnoredGamesMeta(), allGames)

    const trackButtons = TRACK_CONFIG.map((t) => {
        const isActive = hubState.activeTrack === t.key
        return `
            <button type="button"
                    class="dna-pill-btn${isActive ? ' is-active' : ''}"
                    data-dna-action="select-track"
                    data-dna-track="${t.key}"
                    aria-pressed="${isActive ? 'true' : 'false'}">
                <i class="fa-solid ${t.icon}"></i>
                <span>${escapeHtml(t.label)}</span>
            </button>
        `
    }).join('')

    const platOptions = [
        { value: 'owned', label: 'Minhas Plataformas' },
        ...summary.topPlatforms.slice(0, 4).map((p) => ({ value: p, label: p })),
        { value: 'all', label: 'Todas' },
    ]

    const platButtons = platOptions
        .map((opt) => {
            const isActive = hubState.platformFilter === opt.value
            return `
                <button type="button"
                        class="dna-pill-btn dna-platform-pill${isActive ? ' is-active' : ''}"
                        data-dna-action="select-platform"
                        data-dna-platform="${escapeHtml(opt.value)}"
                        aria-pressed="${isActive ? 'true' : 'false'}">
                    <span>${escapeHtml(opt.label)}</span>
                </button>
            `
        })
        .join('')

    return `
        <section class="dna-tuning-bar" aria-label="Sintonizador de descobertas">
            <div class="dna-tuning-row">
                <div class="dna-track-pills" role="group" aria-label="Trilhas de recomendação">
                    ${trackButtons}
                </div>
                <button type="button" id="btnRefreshDiscoverHub" class="dna-refresh-btn" data-dna-action="refresh-track">
                    <i class="fa-solid fa-arrows-rotate"></i>
                    <span>Atualizar</span>
                </button>
            </div>
            <div class="dna-tuning-row">
                <div class="dna-platform-pills" role="group" aria-label="Filtro de plataforma">
                    <span class="dna-tuning-label">Plataforma:</span>
                    ${platButtons}
                </div>
            </div>
        </section>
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
            <div class="dna-skeleton-block dna-hero-skeleton-media"></div>
            <div class="dna-hero-skeleton-body">
                <span class="skeleton-bar is-short"></span>
                <span class="skeleton-bar is-wide"></span>
                <span class="skeleton-bar is-full"></span>
                <span class="skeleton-bar is-medium"></span>
            </div>
        </div>
        <div class="dna-grid">${cards}</div>
    `
}

const buildHeroMarkup = (rec) => {
    const safeName = escapeHtml(rec.name)
    const safeReason = escapeHtml(rec.reason || 'Selecionado pelo seu DNA Gamer')
    const safeImg = escapeHtml(sanitizeUrl(rec.image, DEFAULT_GAME_COVER_DATA_URI))
    const platBadge = formatPlatformBadge(rec)
    const tierClass = getMatchTierClass(rec.matchScore)
    const year = rec.released ? escapeHtml(String(rec.released).slice(0, 4)) : ''
    const isAdded = hubState.addedWishlistIds.has(String(rec.id))
    const genresHtml = (rec.genres || [])
        .slice(0, 3)
        .map((g) => `<span class="dna-meta-pill">${escapeHtml(g)}</span>`)
        .join('')

    return `
        <article class="dna-hero" id="dnaHeroCard" data-dna-action="open-modal" data-dna-id="${escapeHtml(rec.id)}" data-hero-bg="${safeImg}">
            <div class="dna-hero-glow" aria-hidden="true"></div>
            <div class="dna-hero-media">
                <img class="dna-hero-cover" src="${safeImg}" alt="${safeName}" data-safe-cover="true" loading="eager" decoding="async" />
            </div>
            <div class="dna-hero-content">
                <div class="dna-hero-eyebrow">
                    <span class="dna-hero-rank-pill"><i class="fa-solid fa-crown"></i> Match #1 do Dia</span>
                    <span class="dna-match-badge ${tierClass}">${escapeHtml(rec.matchScore)}% Match</span>
                    <span class="rec-platform-badge" title="${platBadge.safeTooltip}">
                        <i class="fa-solid fa-gamepad"></i>
                        <span class="rec-platform-badge-text">${platBadge.safeLabel}</span>
                    </span>
                </div>
                <h2 class="dna-hero-title">${safeName}</h2>
                <p class="dna-hero-reason">${safeReason}</p>
                <div class="dna-meta-row">
                    ${rec.metacritic ? `<span class="dna-meta-pill is-meta">Metacritic ${escapeHtml(rec.metacritic)}</span>` : ''}
                    ${rec.rating ? `<span class="dna-meta-pill is-rating"><i class="fa-solid fa-star"></i> ${escapeHtml(rec.rating)}</span>` : ''}
                    ${year ? `<span class="dna-meta-pill">${year}</span>` : ''}
                    ${genresHtml}
                </div>
                <div class="dna-actions-row">
                    <button type="button"
                            class="dna-action-btn ${isAdded ? 'is-added' : 'is-wishlist'}"
                            data-dna-action="add-wishlist"
                            data-dna-id="${escapeHtml(rec.id)}"
                            ${isAdded ? 'disabled' : ''}>
                        <i class="fa-solid ${isAdded ? 'fa-check' : 'fa-star'}"></i>
                        <span>${isAdded ? 'Nos Desejados' : '+ Desejados'}</span>
                    </button>
                    <button type="button"
                            class="dna-action-btn is-owned"
                            data-dna-action="mark-owned"
                            data-dna-id="${escapeHtml(rec.id)}">
                        <i class="fa-solid fa-box-archive"></i>
                        <span>Já Tenho</span>
                    </button>
                    <button type="button"
                            class="dna-action-btn is-tv"
                            data-dna-action="open-in-tv"
                            data-dna-id="${escapeHtml(rec.id)}">
                        <i class="fa-solid fa-tv"></i>
                        <span>Ver na Game TV</span>
                    </button>
                    <button type="button"
                            class="dna-action-btn is-ignore"
                            data-dna-action="ignore-rec"
                            data-dna-id="${escapeHtml(rec.id)}">
                        <i class="fa-solid fa-ban"></i>
                        <span>Não é pra mim</span>
                    </button>
                </div>
            </div>
        </article>
    `
}

const buildCardMarkup = (rec) => {
    const safeName = escapeHtml(rec.name)
    const safeReason = escapeHtml(rec.reason || 'Baseado no seu DNA')
    const safeImg = escapeHtml(sanitizeUrl(rec.image, DEFAULT_GAME_COVER_DATA_URI))
    const platBadge = formatPlatformBadge(rec)
    const tierClass = getMatchTierClass(rec.matchScore)
    const isAdded = hubState.addedWishlistIds.has(String(rec.id))
    const tagsHtml = (rec.genres || [])
        .slice(0, 2)
        .map((g) => `<span class="dna-card-tag">${escapeHtml(g)}</span>`)
        .join('')

    return `
        <article class="dna-card" id="dna-card-${escapeHtml(rec.id)}" data-dna-action="open-modal" data-dna-id="${escapeHtml(rec.id)}">
            <div class="dna-card-media">
                <img class="dna-card-img" src="${safeImg}" alt="${safeName}" data-safe-cover="true" loading="lazy" decoding="async" />
                <div class="dna-card-overlay-top">
                    <span class="rec-platform-badge" title="${platBadge.safeTooltip}">
                        <i class="fa-solid fa-gamepad"></i>
                        <span class="rec-platform-badge-text">${platBadge.safeLabel}</span>
                    </span>
                    <span class="dna-match-badge ${tierClass}">${escapeHtml(rec.matchScore)}%</span>
                </div>
            </div>
            <div class="dna-card-body">
                <h3 class="dna-card-title" title="${safeName}">${safeName}</h3>
                <p class="dna-card-reason">${safeReason}</p>
                <div class="dna-card-tags">
                    ${tagsHtml}
                    ${rec.metacritic ? `<span class="dna-card-tag">Meta ${escapeHtml(rec.metacritic)}</span>` : ''}
                </div>
                <div class="dna-card-actions">
                    <button type="button"
                            class="dna-action-btn ${isAdded ? 'is-added' : 'is-wishlist'}"
                            data-dna-action="add-wishlist"
                            data-dna-id="${escapeHtml(rec.id)}"
                            title="Adicionar aos Desejados"
                            ${isAdded ? 'disabled' : ''}>
                        <i class="fa-solid ${isAdded ? 'fa-check' : 'fa-star'}"></i>
                        <span>${isAdded ? 'Desejado' : '+ Desejo'}</span>
                    </button>
                    <button type="button"
                            class="dna-action-btn is-owned"
                            data-dna-action="mark-owned"
                            data-dna-id="${escapeHtml(rec.id)}"
                            title="Adicionar à minha Coleção">
                        <i class="fa-solid fa-check-double"></i>
                        <span>Já Tenho</span>
                    </button>
                    <button type="button"
                            class="dna-action-btn is-tv is-icon-only"
                            data-dna-action="open-in-tv"
                            data-dna-id="${escapeHtml(rec.id)}"
                            title="Ver na Game TV"
                            aria-label="Ver ${safeName} na Game TV">
                        <i class="fa-solid fa-tv"></i>
                    </button>
                    <button type="button"
                            class="dna-action-btn is-ignore is-icon-only"
                            data-dna-action="ignore-rec"
                            data-dna-id="${escapeHtml(rec.id)}"
                            title="Não é pra mim"
                            aria-label="Ignorar ${safeName}">
                        <i class="fa-solid fa-xmark"></i>
                    </button>
                </div>
            </div>
        </article>
    `
}

const applyDynamicCssVars = (rootEl) => {
    if (!rootEl) return
    rootEl.querySelectorAll('.dna-genre-bar-fill[data-dna-pct]').forEach((el) => {
        const pct = Number(el.dataset.dnaPct) || 0
        el.style.setProperty('--dna-pct', `${pct}%`)
    })
    const hero = rootEl.querySelector('#dnaHeroCard[data-hero-bg]')
    if (hero) {
        const bgUrl = hero.dataset.heroBg || ''
        if (bgUrl) hero.style.setProperty('--hero-bg', `url("${bgUrl.replace(/"/g, '\\"')}")`)
    }
}

const renderTrackContent = (hubEl, items) => {
    const stageEl = hubEl.querySelector('#dnaTrackStage')
    if (!stageEl) return

    items.forEach((rec) => {
        hubState.itemsMap.set(String(rec.id), rec)
    })

    if (!items || items.length === 0) {
        stageEl.innerHTML = `
            <div class="dna-empty-state">
                <i class="fa-solid fa-compass fa-2x"></i>
                <p>Nenhuma recomendação inédita encontrada para esta combinação.</p>
                <button type="button" class="dna-action-btn" data-dna-action="select-platform" data-dna-platform="all">
                    <i class="fa-solid fa-globe"></i>
                    <span>Explorar todas as plataformas</span>
                </button>
            </div>
        `
        return
    }

    const [heroRec, ...gridRecs] = items
    const heroHtml = buildHeroMarkup(heroRec)
    const gridHtml = gridRecs.map((rec) => buildCardMarkup(rec)).join('')

    stageEl.innerHTML = `
        ${heroHtml}
        <div class="dna-grid" id="dnaCardsGrid">${gridHtml}</div>
        <div class="dna-hub-footer">
            <button type="button" id="btnLoadMoreDna" class="btn-load-more-subtle" data-dna-action="load-more">
                Carregar mais recomendações
            </button>
        </div>
    `

    applyCoverFallbacks(stageEl)
    applyDynamicCssVars(stageEl)
}

const refreshProfilePanel = (hubEl) => {
    const slot = hubEl.querySelector('#dnaProfileSlot')
    if (!slot) return
    slot.innerHTML = buildProfilePanelMarkup(getLibrarySource())
    applyDynamicCssVars(slot)
}

const loadActiveTrack = async (hubEl, { forceReload = false } = {}) => {
    const allGames = getLibrarySource()
    const key = getTrackStateKey()
    const stageEl = hubEl.querySelector('#dnaTrackStage')
    if (!stageEl) return

    if (!forceReload && hubState.itemsByKey.has(key)) {
        renderTrackContent(hubEl, hubState.itemsByKey.get(key))
        return
    }

    hubState.isLoadingTrack = true
    stageEl.innerHTML = buildSkeletonMarkup()

    try {
        const items = await getRecommendationTrack(hubState.activeTrack, allGames, {
            count: 10,
            platformFilter: hubState.platformFilter,
            skipCache: forceReload,
        })
        hubState.itemsByKey.set(key, items)
        renderTrackContent(hubEl, items)
    } catch (err) {
        console.error('[DiscoverHub] Erro ao carregar trilha:', err)
        stageEl.innerHTML = `
            <div class="dna-empty-state">
                <i class="fa-solid fa-triangle-exclamation fa-2x"></i>
                <p>Não foi possível carregar as recomendações agora.</p>
                <button type="button" class="dna-action-btn" data-dna-action="refresh-track">Tentar novamente</button>
            </div>
        `
    } finally {
        hubState.isLoadingTrack = false
    }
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

    return { ok: true, platform, row: savedRow }
}

const removeRecFromCurrentTrack = (hubEl, recId) => {
    const key = getTrackStateKey()
    const current = hubState.itemsByKey.get(key) || []
    const filtered = current.filter((item) => String(item.id) !== String(recId))
    hubState.itemsByKey.set(key, filtered)
    if (hubEl) {
        renderTrackContent(hubEl, filtered)
        refreshProfilePanel(hubEl)
    }
}

const handleWishlistAction = async (recId, triggerBtn, chosenPlatform = null) => {
    const rec = hubState.itemsMap.get(String(recId))
    if (!rec) return

    if (triggerBtn) triggerBtn.disabled = true
    try {
        const res = await saveRecommendationToLibrary(rec, 'Desejado', chosenPlatform)
        if (res.ok || res.reason === 'duplicate') {
            hubState.addedWishlistIds.add(String(rec.id))
            Array.from(document.querySelectorAll('[data-dna-action="add-wishlist"]'))
                .filter((btn) => btn.dataset.dnaId === String(rec.id))
                .forEach((btn) => {
                    btn.disabled = true
                    btn.classList.remove('is-wishlist')
                    btn.classList.add('is-added')
                    btn.innerHTML = '<i class="fa-solid fa-check"></i> <span>Nos Desejados</span>'
                })
            if (res.ok) {
                showToast(`${rec.name} adicionado aos Desejados (${res.platform})!`, 'success')
            }
        } else if (triggerBtn) {
            triggerBtn.disabled = false
        }
    } catch (err) {
        console.error('[DiscoverHub] Erro ao adicionar aos Desejados:', err)
        showToast(`Não foi possível salvar: ${err.message}`, 'error')
        if (triggerBtn) triggerBtn.disabled = false
    }
}

const handleMarkOwnedAction = async (recId, triggerBtn, hubEl, chosenPlatform = null) => {
    const rec = hubState.itemsMap.get(String(recId))
    if (!rec) return

    if (triggerBtn) triggerBtn.disabled = true
    try {
        const res = await saveRecommendationToLibrary(rec, 'Coleção', chosenPlatform)
        if (res.ok) {
            showToast(`${rec.name} adicionado à sua Coleção (${res.platform})!`, 'success')
            removeRecFromCurrentTrack(hubEl, rec.id)
        } else if (res.reason === 'duplicate') {
            removeRecFromCurrentTrack(hubEl, rec.id)
        } else if (triggerBtn) {
            triggerBtn.disabled = false
        }
    } catch (err) {
        console.error('[DiscoverHub] Erro ao marcar como Já Tenho:', err)
        showToast(`Não foi possível salvar na Coleção: ${err.message}`, 'error')
        if (triggerBtn) triggerBtn.disabled = false
    }
}

const handleIgnoreAction = (recId, hubEl) => {
    const rec = hubState.itemsMap.get(String(recId))
    if (!rec) return

    ignoreGame(rec.id, { genres: rec.genres, tags: rec.tags })
    removeRecFromCurrentTrack(hubEl, rec.id)
    showToast(`${rec.name} removido — seu DNA aprendeu sua preferência.`, 'info')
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

const handleLoadMoreAction = async (hubEl, triggerBtn) => {
    const allGames = getLibrarySource()
    const key = getTrackStateKey()
    if (triggerBtn) {
        triggerBtn.disabled = true
        triggerBtn.textContent = 'Buscando mais recomendações...'
    }
    try {
        const moreItems = await loadMoreTrack(hubState.activeTrack, allGames, 10, {
            platformFilter: hubState.platformFilter,
        })
        const current = hubState.itemsByKey.get(key) || []
        const seen = new Set(current.map((i) => String(i.id)))
        const uniqueNew = moreItems.filter((i) => !seen.has(String(i.id)))

        if (uniqueNew.length > 0) {
            const merged = [...current, ...uniqueNew]
            hubState.itemsByKey.set(key, merged)
            uniqueNew.forEach((rec) => hubState.itemsMap.set(String(rec.id), rec))

            const gridEl = hubEl.querySelector('#dnaCardsGrid')
            if (gridEl) {
                gridEl.insertAdjacentHTML('beforeend', uniqueNew.map((rec) => buildCardMarkup(rec)).join(''))
                applyCoverFallbacks(gridEl)
            }
            if (triggerBtn) {
                triggerBtn.disabled = false
                triggerBtn.textContent = 'Carregar mais recomendações'
            }
        } else if (triggerBtn) {
            triggerBtn.textContent = 'Sem mais recomendações nesta trilha'
            triggerBtn.disabled = true
        }
    } catch (err) {
        console.error('[DiscoverHub] Erro ao carregar mais:', err)
        if (triggerBtn) {
            triggerBtn.disabled = false
            triggerBtn.textContent = 'Tentar novamente'
        }
    }
}

const attachHubDelegation = (hubEl) => {
    if (hubEl.dataset.delegated === 'true') return
    hubEl.dataset.delegated = 'true'

    hubEl.addEventListener('click', async (event) => {
        const actionEl = event.target.closest('[data-dna-action]')
        if (!actionEl || !hubEl.contains(actionEl)) return

        const action = actionEl.dataset.dnaAction
        const recId = actionEl.dataset.dnaId

        if (action === 'select-track') {
            const nextTrack = actionEl.dataset.dnaTrack
            if (!nextTrack || nextTrack === hubState.activeTrack) return
            hubState.activeTrack = nextTrack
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

        if (action === 'select-platform') {
            const nextPlat = actionEl.dataset.dnaPlatform || 'owned'
            if (nextPlat === hubState.platformFilter) return
            hubState.platformFilter = nextPlat
            runViewTransition(() => {
                hubEl.querySelectorAll('[data-dna-action="select-platform"]').forEach((btn) => {
                    const active = btn.dataset.dnaPlatform === nextPlat
                    btn.classList.toggle('is-active', active)
                    btn.setAttribute('aria-pressed', active ? 'true' : 'false')
                })
            })
            await loadActiveTrack(hubEl)
            return
        }

        if (action === 'refresh-track') {
            clearRecommendationCache()
            hubState.itemsByKey.delete(getTrackStateKey())
            await loadActiveTrack(hubEl, { forceReload: true })
            return
        }

        if (action === 'clear-ignored') {
            clearIgnoredGames()
            hubState.itemsByKey.clear()
            refreshProfilePanel(hubEl)
            showToast('Lista de jogos ignorados limpa — DNA recalibrado.', 'info')
            await loadActiveTrack(hubEl, { forceReload: true })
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
            handleIgnoreAction(recId, hubEl)
            return
        }

        if (action === 'open-in-tv' && recId) {
            event.stopPropagation()
            handleOpenInTVAction(recId)
            return
        }

        if (action === 'open-modal' && recId) {
            openRecRadarModal(recId)
        }
    })
}

export const hideDiscoverHub = () => {
    const hubEl = document.getElementById('discoverHubSection')
    if (hubEl) hubEl.classList.add('hidden')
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
                    <i class="fa-solid fa-dna"></i>
                </span>
                <span>Quer novas recomendações calibradas pelo seu DNA Gamer?</span>
            </div>
            <button type="button" id="btnOpenDiscoverFromWishlist" class="wishlist-discover-teaser-btn">
                <i class="fa-solid fa-wand-magic-sparkles"></i>
                <span>Abrir Descoberta DNA</span>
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
        <div id="dnaProfileSlot">${buildProfilePanelMarkup(allGames)}</div>
        <div id="dnaTuningSlot">${buildTuningBarMarkup(allGames)}</div>
        <div id="dnaTrackStage">${buildSkeletonMarkup()}</div>
    `

    applyDynamicCssVars(hubEl)
    await loadActiveTrack(hubEl, { forceReload })
}

// Retrocompatibilidade da Facade ui.js
export const renderRecommendations = renderDiscoverHub

// --- MODAL RADAR DNA 2026 (#recRadarModal) ---

const closeRecRadarModal = () => {
    const modal = document.getElementById('recRadarModal')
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
    openRecRadarModal(list[nextIdx].id)
}

const ensureModalKeyListener = () => {
    if (hubState.modalKeyListenerBound) return
    hubState.modalKeyListenerBound = true
    document.addEventListener('keydown', (e) => {
        const modal = document.getElementById('recRadarModal')
        if (!modal || modal.classList.contains('hidden')) return
        const tag = document.activeElement?.tagName?.toLowerCase() || ''
        if (['input', 'textarea', 'select'].includes(tag)) return
        if (e.key === 'ArrowRight') {
            e.preventDefault()
            stepRecRadarModal(1)
        } else if (e.key === 'ArrowLeft') {
            e.preventDefault()
            stepRecRadarModal(-1)
        }
    })
}

const renderRadarChart = (rec, allGames) => {
    const canvas = document.getElementById('recRadarCanvas')
    if (!canvas || typeof Chart === 'undefined') return

    const dna = buildDNA(allGames)
    const allLabels = Array.from(new Set([...(dna.topGenres || []).slice(0, 5), ...(rec.genres || []).slice(0, 3)]))
    if (allLabels.length === 0) return

    const norm = (t) =>
        String(t || '')
            .toLowerCase()
            .replace(/role-playing \(rpg\)|role-playing/g, 'rpg')
            .replace(/[^a-z]/g, '')

    const getUserScore = (label) => {
        const s = norm(label)
        for (const [k, v] of Object.entries(dna.genres || {})) {
            if (norm(k) === s) return Math.round(v * 100)
        }
        return 0
    }

    const userValues = allLabels.map(getUserScore)
    const gameValues = allLabels.map((l) => ((rec.genres || []).some((g) => norm(g) === norm(l)) ? 100 : 0))

    const ctx = canvas.getContext('2d')
    if (window.recRadarChartInstance) window.recRadarChartInstance.destroy()

    window.recRadarChartInstance = new Chart(ctx, {
        type: 'radar',
        data: {
            labels: allLabels,
            datasets: [
                {
                    label: 'Seu DNA',
                    data: userValues,
                    backgroundColor: 'rgba(139, 92, 246, 0.35)',
                    borderColor: '#a78bfa',
                    pointBackgroundColor: '#a78bfa',
                    borderWidth: 2,
                },
                {
                    label: 'O Jogo',
                    data: gameValues,
                    backgroundColor: 'rgba(16, 185, 129, 0.32)',
                    borderColor: '#34d399',
                    pointBackgroundColor: '#34d399',
                    borderWidth: 2,
                },
            ],
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                r: {
                    angleLines: { color: 'rgba(255, 255, 255, 0.1)' },
                    grid: { color: 'rgba(255, 255, 255, 0.1)' },
                    pointLabels: { color: '#d1d5db', font: { size: 11 } },
                    ticks: { display: false, min: 0, max: 100 },
                },
            },
            plugins: {
                legend: { labels: { color: '#f3f4f6' } },
            },
        },
    })
}

export const openRecRadarModal = (recId) => {
    const rec = hubState.itemsMap.get(String(recId))
    if (!rec) return

    hubState.activeModalRecId = String(rec.id)
    ensureModalKeyListener()

    let modal = document.getElementById('recRadarModal')
    if (!modal) {
        modal = document.createElement('div')
        modal.id = 'recRadarModal'
        modal.className = 'modal-overlay modal-fullscreen-mobile hidden'
        modal.setAttribute('role', 'dialog')
        modal.setAttribute('aria-modal', 'true')
        modal.setAttribute('aria-labelledby', 'recRadarTitle')
        modal.innerHTML = `
            <button type="button" class="modal-nav-btn prev" id="recRadarPrevBtnOuter" aria-label="Sugestão anterior"><i class="fa-solid fa-chevron-left"></i></button>
            <button type="button" class="modal-nav-btn next" id="recRadarNextBtnOuter" aria-label="Próxima sugestão"><i class="fa-solid fa-chevron-right"></i></button>

            <div id="recRadarContent" class="modal-content glass-panel rec-radar-content">
                <div id="recRadarBg" class="rec-radar-bg"></div>
                <div class="rec-radar-shell">
                    <button type="button" class="close-btn rec-radar-close-btn" id="btnRecRadarClose" title="Fechar" aria-label="Fechar">
                        <i class="fa-solid fa-xmark"></i>
                    </button>

                    <div class="rec-radar-header-row">
                        <img id="recRadarCover" src="${DEFAULT_GAME_COVER_DATA_URI}" class="rec-radar-cover" alt="Capa do jogo" data-safe-cover="true" loading="lazy" decoding="async" />
                        <div class="rec-radar-title-col">
                            <div class="dna-hero-eyebrow">
                                <span id="recRadarMatchBadge" class="dna-match-badge"></span>
                                <span id="recRadarMetaScore" class="dna-meta-pill is-meta"></span>
                            </div>
                            <h3 id="recRadarTitle" class="rec-radar-title"></h3>
                            <div id="recRadarMeta" class="rec-radar-meta"></div>
                        </div>
                    </div>

                    <p id="recRadarSubtitle" class="rec-radar-subtitle"></p>

                    <div class="rec-radar-body-grid">
                        <div class="rec-radar-chart-wrap">
                            <canvas id="recRadarCanvas"></canvas>
                        </div>

                        <div class="rec-radar-controls-panel">
                            <label for="recRadarPlatformSelect" class="rec-radar-platform-label">Plataforma alvo</label>
                            <select id="recRadarPlatformSelect" class="rec-radar-platform-select"></select>

                            <div class="rec-radar-actions">
                                <button type="button" class="dna-action-btn is-wishlist" id="recRadarAddBtn">
                                    <i class="fa-solid fa-star"></i> <span>+ Desejados</span>
                                </button>
                                <button type="button" class="dna-action-btn is-owned" id="recRadarOwnedBtn">
                                    <i class="fa-solid fa-box-archive"></i> <span>Já Tenho</span>
                                </button>
                                <button type="button" class="dna-action-btn is-tv" id="recRadarTvBtn">
                                    <i class="fa-solid fa-tv"></i> <span>Ver na Game TV</span>
                                </button>
                                <button type="button" class="dna-action-btn is-ignore" id="recRadarIgnoreBtn">
                                    <i class="fa-solid fa-ban"></i> <span>Não é pra mim</span>
                                </button>
                            </div>
                            <div class="rec-radar-kbd-hint">Use ← e → para navegar pelas recomendações</div>
                        </div>
                    </div>
                </div>
            </div>
        `
        document.body.appendChild(modal)

        modal.querySelector('#btnRecRadarClose')?.addEventListener('click', closeRecRadarModal)
        modal.querySelector('#recRadarPrevBtnOuter')?.addEventListener('click', () => stepRecRadarModal(-1))
        modal.querySelector('#recRadarNextBtnOuter')?.addEventListener('click', () => stepRecRadarModal(1))
        modal.addEventListener('click', (e) => {
            if (e.target === modal) closeRecRadarModal()
        })

        const coverEl = modal.querySelector('#recRadarCover')
        if (coverEl) {
            coverEl.addEventListener('error', () => applySafeImageFallback(coverEl))
        }
    }

    const allGames = getLibrarySource()
    const safeCover = sanitizeUrl(rec.image, DEFAULT_GAME_COVER_DATA_URI)
    const coverImg = modal.querySelector('#recRadarCover')
    if (coverImg) {
        coverImg.src = safeCover
        coverImg.alt = rec.name || 'Capa do jogo'
    }

    const bgEl = modal.querySelector('#recRadarBg')
    if (bgEl) bgEl.style.setProperty('--radar-bg', `url("${safeCover.replace(/"/g, '\\"')}")`)

    const matchBadge = modal.querySelector('#recRadarMatchBadge')
    if (matchBadge) {
        matchBadge.className = `dna-match-badge ${getMatchTierClass(rec.matchScore)}`
        matchBadge.textContent = `${rec.matchScore}% Match`
    }

    const metaBadge = modal.querySelector('#recRadarMetaScore')
    if (metaBadge) {
        metaBadge.textContent = rec.metacritic ? `Metacritic ${rec.metacritic}` : `Nota ${rec.rating || 'N/A'}`
    }

    modal.querySelector('#recRadarTitle').textContent = rec.name
    modal.querySelector('#recRadarSubtitle').textContent = rec.reason || 'Selecionado pelo seu DNA Gamer'

    const modalPlatBadge = formatPlatformBadge(rec)
    const modalPlatChips = modalPlatBadge.platforms
        .map((plat, idx) => {
            const isTarget = plat === modalPlatBadge.targetPlatform
            return `<span class="rec-modal-platform-chip${isTarget ? ' is-target' : ''}">${modalPlatBadge.safePlatforms[idx]}</span>`
        })
        .join('')
    const genresStr = (rec.genres || []).slice(0, 3).map(escapeHtml).join(', ') || 'Gênero Misto'
    modal.querySelector('#recRadarMeta').innerHTML = `
        <div>${genresStr}${rec.released ? ` · ${escapeHtml(String(rec.released).slice(0, 4))}` : ''}</div>
        <div class="rec-modal-platforms" aria-label="Plataformas compatíveis">${modalPlatChips}</div>
    `

    const { target, options } = getAvailablePlatformsForRec(rec, allGames)
    const selectEl = modal.querySelector('#recRadarPlatformSelect')
    if (selectEl) {
        selectEl.innerHTML = options
            .map((p) => `<option value="${escapeHtml(p)}"${p === target ? ' selected' : ''}>${escapeHtml(p)}</option>`)
            .join('')
    }

    const hubEl = document.getElementById('discoverHubSection')
    const isAdded = hubState.addedWishlistIds.has(String(rec.id))
    const addBtn = modal.querySelector('#recRadarAddBtn')
    if (addBtn) {
        addBtn.disabled = isAdded
        addBtn.className = `dna-action-btn ${isAdded ? 'is-added' : 'is-wishlist'}`
        addBtn.innerHTML = `<i class="fa-solid ${isAdded ? 'fa-check' : 'fa-star'}"></i> <span>${isAdded ? 'Nos Desejados' : '+ Desejados'}</span>`
        addBtn.onclick = async () => {
            const selectedPlat = selectEl?.value || target
            await handleWishlistAction(rec.id, addBtn, selectedPlat)
        }
    }

    const ownedBtn = modal.querySelector('#recRadarOwnedBtn')
    if (ownedBtn) {
        ownedBtn.disabled = false
        ownedBtn.onclick = async () => {
            const selectedPlat = selectEl?.value || target
            await handleMarkOwnedAction(rec.id, ownedBtn, hubEl, selectedPlat)
            closeRecRadarModal()
        }
    }

    const tvBtn = modal.querySelector('#recRadarTvBtn')
    if (tvBtn) {
        tvBtn.onclick = () => handleOpenInTVAction(rec.id)
    }

    const ignoreBtn = modal.querySelector('#recRadarIgnoreBtn')
    if (ignoreBtn) {
        ignoreBtn.onclick = () => {
            handleIgnoreAction(rec.id, hubEl)
            const remaining = hubState.itemsByKey.get(getTrackStateKey()) || []
            if (remaining.length > 0) openRecRadarModal(remaining[0].id)
            else closeRecRadarModal()
        }
    }

    const currentList = hubState.itemsByKey.get(getTrackStateKey()) || []
    const canNav = currentList.length > 1
    modal.querySelector('#recRadarPrevBtnOuter')?.classList.toggle('is-available', canNav)
    modal.querySelector('#recRadarNextBtnOuter')?.classList.toggle('is-available', canNav)

    modal.classList.remove('hidden')
    modalFocusManager.rememberAndFocus(modal, '#btnRecRadarClose, .close-btn')
    renderRadarChart(rec, allGames)
}
