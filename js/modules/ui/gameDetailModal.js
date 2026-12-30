/**
 * Modal Editorial de Detalhes do Jogo (`#gameDetailModal`) — Fase 17.1
 *
 * - Editorial Cinema × Precision Tech (zero inline onclick/style, zero !important)
 * - Abertura instantânea em Galeria HD + Lightbox (zero autoplay YouTube no 1º paint)
 * - Abas de vídeo sob demanda (Trailer / Gameplay / Análise / OST) com AbortController + teardown garantido
 * - Cache unificado `showcase_details_v2:` compartilhado com a Vitrine 3D (hit 0ms + tradução PT-BR na mesma chave)
 * - Blindagem absoluta no Modo Visitante (resolve `isShared` defensivamente mesmo sem argumento)
 * - Painel "No Cofre" acionável: troca rápida de status, preço/R$/h, editor HLTB inline (mesmo com tags:[]),
 *   tags separadas (Colecionismo vs Gêneros livres de ruído Steam) e Notas Pessoais (só Dono).
 */

import { appStore } from '../store.js'
import { GameService, CacheService } from '../../services/api.js'
import { postProxy, postProxyJson } from '../../services/proxy.js'
import { HLTBService } from '../../services/hltbService.js'
import { parseTargetPrice } from '../../utils/priceTarget.js'
import { escapeHtml } from '../../utils/sanitize.js'
import { SHOWCASE_STATUS_OPTIONS } from '../../utils/showcaseHelpers.js'
import {
    DEFAULT_GAME_COVER_DATA_URI,
    applySafeImageFallback,
    createLatestRequestGuard,
} from '../../utils/uiHelpers.js'
import {
    resolveDetailVaultModel,
    buildDetailMediaModel,
    buildUnifiedDetailsCacheRecord,
    mergeUpdatedHLTBIntoTags,
    normalizeDetailCacheKey,
} from '../../utils/gameDetailHelpers.js'
import { modalFocusManager, showToast } from './modals.js'
import { launchGlobalVideoPiP } from '../pipManager.js'

const DETAILS_CACHE_TTL_MIN = 1440 // 24h
const SYNOPSIS_COLLAPSE_THRESHOLD = 360

const detailRequestGuard = createLatestRequestGuard()
const videoRequestGuard = createLatestRequestGuard()
const detailMemoryCache = new Map()

const ICON_SVG = Object.freeze({
    close: '<svg class="dm-svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    edit: '<svg class="dm-svg" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>',
    tv: '<svg class="dm-svg" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"/><polygon points="10 9 15 12 10 15 10 9" fill="currentColor" stroke="none"/></svg>',
    expand: '<svg class="dm-svg" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>',
    chevLeft: '<svg class="dm-svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>',
    chevRight: '<svg class="dm-svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>',
    external: '<svg class="dm-svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>',
    search: '<svg class="dm-svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
    play: '<svg class="dm-svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
    clock: '<svg class="dm-svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 15"/></svg>',
    pip: '<svg class="dm-svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><rect x="11" y="11" width="9" height="7" rx="1.2" fill="currentColor" stroke="none"/></svg>',
})

const MEDIA_TABS = [
    { key: 'gallery', label: 'Galeria' },
    { key: 'trailer', label: 'Trailer', queryTerm: 'Trailer' },
    { key: 'gameplay', label: 'Gameplay', queryTerm: 'Gameplay' },
    { key: 'review', label: 'Análise', queryTerm: 'Review Análise' },
    { key: 'ost', label: 'OST', queryTerm: 'Soundtrack OST' },
]

const detailState = {
    activeGame: null,
    isShared: false,
    activeMediaTab: 'gallery',
    galleryImages: [],
    activeGalleryIndex: 0,
    trailerUrl: null,
    activeVideoId: null,
    activeVideoType: null,
    lightboxOpen: false,
    hltbEditorOpen: false,
    synopsisExpanded: false,
    fullSynopsis: '',
    activeDetailAbort: null,
    activeVideoAbort: null,
    delegatedBound: false,
    lightboxKeyBound: false,
}

const getStatusToneClass = (status = '') => {
    const low = String(status).trim().toLowerCase()
    if (low === 'platinado' || low === 'jogo zerado' || low === 'zerado') return 'is-completed'
    if (low === 'jogando') return 'is-playing'
    if (low === 'desejado') return 'is-wishlist'
    if (low === 'à venda' || low === 'vendido') return 'is-trade'
    return 'is-neutral'
}

const findGameInStore = (gameId) => {
    const state = appStore.get()
    const target = String(gameId)
    return (
        (state.allGamesStats || []).find((g) => String(g.id) === target) ||
        (state.games || []).find((g) => String(g.id) === target) ||
        null
    )
}

const patchGameInStore = (gameId, patch) => {
    const state = appStore.get()
    const target = String(gameId)
    const nextAll = (state.allGamesStats || []).map((g) => (String(g.id) === target ? { ...g, ...patch } : g))
    const nextGames = (state.games || []).map((g) => (String(g.id) === target ? { ...g, ...patch } : g))
    appStore.setState({ allGamesStats: nextAll, games: nextGames })
    if (detailState.activeGame && String(detailState.activeGame.id) === target) {
        detailState.activeGame = { ...detailState.activeGame, ...patch }
    }
    return detailState.activeGame || findGameInStore(gameId)
}

// --- TEARDOWN DE VÍDEO & LIGHTBOX (ZERO ÁUDIO FANTASMA) ---

const syncDetailVideoPiPButton = () => {
    const pipBtn = document.getElementById('btnDetailVideoPiP')
    if (!pipBtn) return
    const canShow = detailState.activeMediaTab !== 'gallery' && Boolean(detailState.activeVideoType)
    pipBtn.classList.toggle('hidden', !canShow)
}

const teardownActiveVideo = () => {
    videoRequestGuard.invalidate()
    detailState.activeVideoId = null
    detailState.activeVideoType = null
    syncDetailVideoPiPButton()
    if (detailState.activeVideoAbort) {
        detailState.activeVideoAbort.abort()
        detailState.activeVideoAbort = null
    }
    const videoMount = document.getElementById('detailVideoMount')
    if (videoMount) {
        videoMount.querySelectorAll('iframe').forEach((frame) => {
            try {
                frame.src = 'about:blank'
            } catch {
                /* ignore */
            }
        })
        videoMount.querySelectorAll('video').forEach((vid) => {
            try {
                vid.pause()
                vid.removeAttribute('src')
                vid.load()
            } catch {
                /* ignore */
            }
        })
        videoMount.innerHTML = ''
    }
}

const closeLightbox = ({ restoreFocus = false } = {}) => {
    const lb = document.getElementById('detailLightbox')
    if (!lb || lb.classList.contains('hidden')) {
        detailState.lightboxOpen = false
        return false
    }
    lb.classList.add('hidden')
    detailState.lightboxOpen = false
    if (restoreFocus) {
        document.getElementById('detailGalleryMainBtn')?.focus()
    }
    return true
}

const renderLightboxImage = () => {
    const lb = document.getElementById('detailLightbox')
    if (!lb) return
    const total = detailState.galleryImages.length
    if (total === 0) return

    const safeIdx = ((detailState.activeGalleryIndex % total) + total) % total
    detailState.activeGalleryIndex = safeIdx

    const imgEl = lb.querySelector('#detailLightboxImg')
    const counterEl = lb.querySelector('#detailLightboxCounter')
    const prevBtn = lb.querySelector('[data-lightbox-nav="prev"]')
    const nextBtn = lb.querySelector('[data-lightbox-nav="next"]')

    if (imgEl) {
        applySafeImageFallback(imgEl, detailState.galleryImages[safeIdx], DEFAULT_GAME_COVER_DATA_URI)
        imgEl.alt = `${detailState.activeGame?.title || 'Jogo'} — imagem ${safeIdx + 1} de ${total}`
    }
    if (counterEl) {
        counterEl.textContent = `${safeIdx + 1} / ${total}`
    }
    if (prevBtn) prevBtn.classList.toggle('hidden', total <= 1)
    if (nextBtn) nextBtn.classList.toggle('hidden', total <= 1)
}

const openLightbox = (startIndex = detailState.activeGalleryIndex) => {
    if (detailState.galleryImages.length === 0) return
    detailState.activeGalleryIndex = startIndex
    detailState.lightboxOpen = true

    const lb = document.getElementById('detailLightbox')
    if (!lb) return
    renderLightboxImage()
    lb.classList.remove('hidden')
    lb.querySelector('[data-lightbox-action="close"]')?.focus()
}

const stepLightbox = (delta) => {
    if (!detailState.lightboxOpen || detailState.galleryImages.length <= 1) return
    detailState.activeGalleryIndex =
        (detailState.activeGalleryIndex + delta + detailState.galleryImages.length) % detailState.galleryImages.length
    renderLightboxImage()
    selectGalleryImage(detailState.activeGalleryIndex)
}

export const handleDetailModalEscape = () => {
    if (detailState.lightboxOpen) {
        return closeLightbox({ restoreFocus: true })
    }
    if (detailState.hltbEditorOpen) {
        detailState.hltbEditorOpen = false
        renderVaultSidebar()
        return true
    }
    return false
}

export const closeGameDetailModal = () => {
    detailRequestGuard.invalidate()
    if (detailState.activeDetailAbort) {
        detailState.activeDetailAbort.abort()
        detailState.activeDetailAbort = null
    }
    teardownActiveVideo()
    closeLightbox()
    detailState.hltbEditorOpen = false

    const modal = document.getElementById('gameDetailModal')
    if (modal && !modal.classList.contains('hidden')) {
        modal.classList.add('hidden')
        modalFocusManager.restoreFocus(modal)
    }
    detailState.activeGame = null
}

// --- GALERIA HD & PALCO DE MÍDIA SOB DEMANDA ---

const selectGalleryImage = (index) => {
    const total = detailState.galleryImages.length
    if (total === 0) return
    const safeIdx = Math.max(0, Math.min(index, total - 1))
    detailState.activeGalleryIndex = safeIdx

    const mainImg = document.getElementById('detailGalleryMainImg')
    if (mainImg) {
        applySafeImageFallback(mainImg, detailState.galleryImages[safeIdx], DEFAULT_GAME_COVER_DATA_URI)
    }

    const thumbs = document.querySelectorAll('#detailGalleryThumbs .dm-thumb-btn')
    thumbs.forEach((btn, idx) => {
        const active = idx === safeIdx
        btn.classList.toggle('is-active', active)
        btn.setAttribute('aria-pressed', active ? 'true' : 'false')
    })
}

const renderGalleryStage = () => {
    const mainImg = document.getElementById('detailGalleryMainImg')
    const thumbsEl = document.getElementById('detailGalleryThumbs')
    const expandBtn = document.getElementById('btnDetailExpandGallery')

    const images = detailState.galleryImages.length > 0 ? detailState.galleryImages : [DEFAULT_GAME_COVER_DATA_URI]
    const safeIdx = Math.max(0, Math.min(detailState.activeGalleryIndex, images.length - 1))
    detailState.activeGalleryIndex = safeIdx

    if (mainImg) {
        applySafeImageFallback(mainImg, images[safeIdx], DEFAULT_GAME_COVER_DATA_URI)
        mainImg.alt = detailState.activeGame?.title || 'Capa do jogo'
    }

    if (expandBtn) {
        expandBtn.classList.toggle('hidden', detailState.galleryImages.length === 0)
    }

    if (thumbsEl) {
        if (images.length <= 1) {
            thumbsEl.innerHTML = ''
            thumbsEl.classList.add('hidden')
        } else {
            thumbsEl.classList.remove('hidden')
            thumbsEl.innerHTML = images
                .map(
                    (url, idx) => `
                        <button type="button"
                                class="dm-thumb-btn${idx === safeIdx ? ' is-active' : ''}"
                                data-detail-action="select-thumb"
                                data-thumb-index="${idx}"
                                aria-label="Ver imagem ${idx + 1} de ${images.length}"
                                aria-pressed="${idx === safeIdx ? 'true' : 'false'}">
                            <img src="${escapeHtml(url)}" alt="" loading="lazy" decoding="async" />
                        </button>
                    `,
                )
                .join('')

            thumbsEl.querySelectorAll('img').forEach((img, idx) => {
                applySafeImageFallback(img, images[idx], DEFAULT_GAME_COVER_DATA_URI)
            })
        }
    }
}

const loadVideoForTab = async (tabKey) => {
    const videoMount = document.getElementById('detailVideoMount')
    if (!videoMount || !detailState.activeGame) return

    teardownActiveVideo()
    const videoToken = videoRequestGuard.next()
    const controller = new AbortController()
    detailState.activeVideoAbort = controller

    if (tabKey === 'trailer' && detailState.trailerUrl) {
        detailState.activeVideoType = 'rawg'
        detailState.activeVideoId = null
        syncDetailVideoPiPButton()
        videoMount.innerHTML = `
            <div class="dm-video-frame">
                <video controls autoplay playsinline class="dm-native-video">
                    <source src="${escapeHtml(detailState.trailerUrl)}" type="video/mp4" />
                </video>
            </div>
        `
        return
    }

    const tabCfg = MEDIA_TABS.find((t) => t.key === tabKey) || MEDIA_TABS[1]
    const cleanTitle = String(detailState.activeGame.title || '').replace(/[^a-zA-Z0-9À-ÿ\s]/g, ' ').trim()
    const platform = String(detailState.activeGame.platform || '').trim()
    const query = `${cleanTitle} ${platform} ${tabCfg.queryTerm || tabCfg.label}`.trim()

    videoMount.innerHTML = `
        <div class="dm-video-loading" aria-busy="true" aria-label="Carregando vídeo">
            <div class="dm-skeleton-box"></div>
            <span class="dm-video-loading-label">Buscando ${escapeHtml(tabCfg.label.toLowerCase())}...</span>
        </div>
    `

    try {
        const res = await postProxy('/proxy/youtube', { query }, 6500, controller.signal)
        if (!videoRequestGuard.isLatest(videoToken) || controller.signal.aborted || detailState.activeMediaTab !== tabKey) {
            return
        }
        const data = await res.json()
        if (!videoRequestGuard.isLatest(videoToken) || controller.signal.aborted || detailState.activeMediaTab !== tabKey) {
            return
        }

        const cleanVideoId = String(data?.videoId || '').replace(/[^a-zA-Z0-9_-]/g, '')
        if (!cleanVideoId) throw new Error('Video not found')

        detailState.activeVideoType = 'youtube'
        detailState.activeVideoId = cleanVideoId
        syncDetailVideoPiPButton()

        const originParam =
            typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
                ? `&origin=${encodeURIComponent(window.location.origin)}`
                : ''
        const embedUrl = `https://www.youtube.com/embed/${encodeURIComponent(cleanVideoId)}?autoplay=1&controls=1&modestbranding=1&rel=0${originParam}`
        videoMount.innerHTML = `
            <div class="dm-video-frame">
                <iframe
                    class="dm-youtube-iframe"
                    src="${embedUrl}"
                    title="${escapeHtml(`${detailState.activeGame.title} — ${tabCfg.label}`)}"
                    referrerpolicy="strict-origin-when-cross-origin"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowfullscreen
                ></iframe>
            </div>
        `
    } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted || !videoRequestGuard.isLatest(videoToken)) {
            return
        }
        const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`
        videoMount.innerHTML = `
            <div class="dm-video-fallback">
                <div class="dm-video-fallback-icon">${ICON_SVG.play}</div>
                <strong>Vídeo indisponível no player interno</strong>
                <p>Abra a busca de ${escapeHtml(tabCfg.label.toLowerCase())} diretamente no YouTube.</p>
                <a class="dm-btn dm-btn-secondary" href="${searchUrl}" target="_blank" rel="noopener noreferrer">
                    <span>Abrir no YouTube</span>
                    ${ICON_SVG.external}
                </a>
            </div>
        `
    }
}

const switchMediaTab = (tabKey) => {
    const validKey = MEDIA_TABS.some((t) => t.key === tabKey) ? tabKey : 'gallery'
    detailState.activeMediaTab = validKey

    document.querySelectorAll('#detailMediaTabs .dm-media-tab').forEach((btn) => {
        const active = btn.dataset.mediaTab === validKey
        btn.classList.toggle('is-active', active)
        btn.setAttribute('aria-selected', active ? 'true' : 'false')
    })

    const galleryPanel = document.getElementById('detailGalleryPanel')
    const videoPanel = document.getElementById('detailVideoPanel')

    if (validKey === 'gallery') {
        teardownActiveVideo()
        galleryPanel?.classList.remove('hidden')
        videoPanel?.classList.add('hidden')
    } else {
        galleryPanel?.classList.add('hidden')
        videoPanel?.classList.remove('hidden')
        loadVideoForTab(validKey)
    }
}

// --- SINOPSE EDITORIAL ---

const renderSynopsisText = (text = '') => {
    detailState.fullSynopsis = String(text || '').trim()
    const descEl = document.getElementById('detailDesc')
    const toggleBtn = document.getElementById('btnToggleDetailSynopsis')
    if (!descEl) return

    const content = detailState.fullSynopsis || 'Sem sinopse cadastrada para este título.'
    const isLong = content.length > SYNOPSIS_COLLAPSE_THRESHOLD

    descEl.classList.remove('is-loading')
    if (isLong && !detailState.synopsisExpanded) {
        const slice = content.slice(0, SYNOPSIS_COLLAPSE_THRESHOLD)
        const cut = slice.lastIndexOf(' ')
        descEl.textContent = `${(cut > 240 ? slice.slice(0, cut) : slice).trim()}…`
    } else {
        descEl.textContent = content
    }

    if (toggleBtn) {
        toggleBtn.classList.toggle('hidden', !isLong)
        toggleBtn.textContent = detailState.synopsisExpanded ? 'Ler menos' : 'Ler mais'
    }
}

// --- PAINEL LATERAL "NO COFRE" ---

const buildHltbInlineEditorMarkup = (hltb) => `
    <div id="detailHltbEditor" class="dm-hltb-editor">
        <div class="dm-hltb-editor-head">
            <span class="dm-field-label">Editar duração (horas)</span>
            <button type="button" id="btnDetailHltbLookup" class="dm-link-btn" data-detail-action="lookup-hltb">
                ${ICON_SVG.search}
                <span>Buscar no HLTB</span>
            </button>
        </div>
        <div id="detailHltbCandidates" class="dm-hltb-candidates hidden"></div>
        <div class="dm-hltb-inputs-grid">
            <label class="dm-hltb-input-field">
                <span>História</span>
                <input type="number" id="detailHltbMain" min="0" max="999" value="${hltb.main || 0}" />
            </label>
            <label class="dm-hltb-input-field">
                <span>+Extras</span>
                <input type="number" id="detailHltbExtras" min="0" max="999" value="${hltb.extras || 0}" />
            </label>
            <label class="dm-hltb-input-field">
                <span>100%</span>
                <input type="number" id="detailHltbComp" min="0" max="999" value="${hltb.comp || 0}" />
            </label>
        </div>
        <div class="dm-hltb-editor-actions">
            <button type="button" class="dm-btn dm-btn-ghost" data-detail-action="cancel-hltb">Cancelar</button>
            <button type="button" id="btnDetailHltbSave" class="dm-btn dm-btn-primary" data-detail-action="save-hltb">Salvar HLTB</button>
        </div>
    </div>
`

const renderVaultSidebar = () => {
    const sidebar = document.getElementById('detailSidebar')
    const game = detailState.activeGame
    if (!sidebar || !game) return

    const state = appStore.get()
    const vault = resolveDetailVaultModel(game, {
        isShared: detailState.isShared,
        currentUser: state.user || null,
    })

    const statusControlHtml = vault.canEdit
        ? `
            <label class="dm-status-select-wrap" aria-label="Alterar status">
                <select id="detailStatusSelect" class="dm-status-select ${getStatusToneClass(vault.status)}" data-detail-control="status-select">
                    ${SHOWCASE_STATUS_OPTIONS.map((opt) => {
                        const sel =
                            opt.toLowerCase() === vault.status.toLowerCase() ||
                            (opt === 'Jogo Zerado' && vault.status.toLowerCase() === 'zerado')
                        return `<option value="${escapeHtml(opt)}"${sel ? ' selected' : ''}>${escapeHtml(opt)}</option>`
                    }).join('')}
                </select>
            </label>
        `
        : `<span id="detailStatusBadge" class="dm-status-badge ${getStatusToneClass(vault.status)}">${escapeHtml(vault.status)}</span>`

    const financialHtml = vault.showFinancials
        ? `
            <div id="detailFinancialBlock" class="dm-vault-section dm-financial-grid">
                <div class="dm-metric-box">
                    <span id="detailPriceLabel" class="dm-field-label">${escapeHtml(vault.priceLabel)}</span>
                    <div class="dm-price-row">
                        <strong id="detailPrice" class="dm-metric-value">${escapeHtml(vault.displayPrice || 'R$ 0,00')}</strong>
                        ${
                            vault.canEditTargetPrice
                                ? `<button type="button" id="btnEditTargetPrice" class="dm-icon-inline-btn" data-detail-action="edit-target-price" title="Editar Preço Alvo" aria-label="Editar Preço Alvo">${ICON_SVG.edit}</button>`
                                : ''
                        }
                    </div>
                    ${vault.dealPrice ? `<span class="dm-deal-note">Oferta ativa: ${escapeHtml(vault.dealPrice)}</span>` : ''}
                </div>
                ${
                    vault.costPerHour
                        ? `
                            <div class="dm-metric-box">
                                <span class="dm-field-label">Custo / Hora</span>
                                <strong id="detailCostPerHour" class="dm-metric-value">${escapeHtml(vault.costPerHour)}</strong>
                            </div>
                        `
                        : ''
                }
            </div>
        `
        : ''

    const progressHtml = vault.playProgress
        ? `
            <div class="dm-progress-block">
                <div class="dm-progress-row">
                    <span>${escapeHtml(vault.playProgress.label)}</span>
                    <strong>${vault.playProgress.percent}%</strong>
                </div>
                <div class="dm-progress-track">
                    <div class="dm-progress-fill" data-dm-pct="${vault.playProgress.percent}"></div>
                </div>
                ${vault.remainingHoursLabel ? `<div class="dm-remaining-note">${escapeHtml(vault.remainingHoursLabel)}</div>` : ''}
            </div>
        `
        : ''

    const hltbDisplayHtml = `
        <div class="dm-hltb-grid">
            <div class="dm-hltb-cell">
                <span class="dm-field-label">História</span>
                <strong>${vault.hltb.main > 0 ? `${vault.hltb.main}h` : '—'}</strong>
            </div>
            <div class="dm-hltb-cell">
                <span class="dm-field-label">+Extras</span>
                <strong>${vault.hltb.extras > 0 ? `${vault.hltb.extras}h` : '—'}</strong>
            </div>
            <div class="dm-hltb-cell">
                <span class="dm-field-label">100%</span>
                <strong>${vault.hltb.comp > 0 ? `${vault.hltb.comp}h` : '—'}</strong>
            </div>
        </div>
    `

    const collectiblesHtml =
        vault.collectibles.length > 0
            ? `
                <div class="dm-tags-group" data-tag-group="collectibles">
                    <span class="dm-field-label">Colecionismo</span>
                    <div class="dm-tags-wrap">
                        ${vault.collectibles.map((tag) => `<span class="dm-chip is-collectible">${escapeHtml(tag)}</span>`).join('')}
                    </div>
                </div>
            `
            : ''

    const genreList = [...vault.genres, ...vault.subgenres.slice(0, 6)]
    const genresHtml =
        genreList.length > 0
            ? `
                <div class="dm-tags-group" data-tag-group="genres">
                    <span class="dm-field-label">Gêneros &amp; Temas</span>
                    <div class="dm-tags-wrap">
                        ${genreList
                            .map(
                                (tag, idx) =>
                                    `<span class="dm-chip${idx < vault.genres.length ? ' is-genre' : ''}">${escapeHtml(tag)}</span>`,
                            )
                            .join('')}
                    </div>
                </div>
            `
            : ''

    sidebar.innerHTML = `
        <div class="dm-vault-header">
            <span class="dm-vault-kicker">No Cofre</span>
            <strong id="detailPlatform" class="dm-vault-platform">${escapeHtml(vault.platform)}</strong>
        </div>

        <div class="dm-vault-section">
            <span class="dm-field-label">Status</span>
            <div class="dm-status-slot">${statusControlHtml}</div>
        </div>

        ${financialHtml}

        <div id="detailHltbSection" class="dm-vault-section">
            <div class="dm-section-head-row">
                <span class="dm-field-label">${ICON_SVG.clock} Duração (HLTB)</span>
                ${
                    vault.canEdit && !detailState.hltbEditorOpen
                        ? `<button type="button" id="btnEditHLTBInline" class="dm-link-btn" data-detail-action="open-hltb-editor">${ICON_SVG.edit}<span>Editar HLTB</span></button>`
                        : ''
                }
            </div>
            ${detailState.hltbEditorOpen && vault.canEdit ? buildHltbInlineEditorMarkup(vault.hltb) : hltbDisplayHtml}
            ${progressHtml}
        </div>

        <div id="detailTagsContainer" class="dm-vault-section${!collectiblesHtml && !genresHtml ? ' hidden' : ''}">
            ${collectiblesHtml}
            ${genresHtml}
        </div>

        <div id="detailNotesBlock" class="dm-vault-section dm-notes-block${vault.personalNote ? '' : ' hidden'}">
            <span class="dm-field-label">Notas Pessoais</span>
            <p id="detailNotesText" class="dm-notes-text"></p>
        </div>
    `

    // Notas pessoais sempre inseridas via textContent puro (zero innerHTML com texto de usuário)
    if (vault.personalNote) {
        const notesTextEl = sidebar.querySelector('#detailNotesText')
        if (notesTextEl) notesTextEl.textContent = vault.personalNote
    }

    sidebar.querySelectorAll('[data-dm-pct]').forEach((el) => {
        const pct = Math.max(0, Math.min(100, Number(el.dataset.dmPct) || 0))
        el.style.setProperty('--dm-pct', `${pct}%`)
    })
}

// --- AÇÕES INTERNAS DO PAINEL "NO COFRE" ---

const handleInlineStatusChange = async (selectEl) => {
    const game = detailState.activeGame
    if (!game || detailState.isShared) return

    const prevStatus = game.status
    const nextStatus = selectEl.value
    if (!nextStatus || nextStatus === prevStatus) return

    selectEl.disabled = true
    try {
        await GameService.updateGame(game.id, { status: nextStatus })
        patchGameInStore(game.id, { status: nextStatus })
        renderVaultSidebar()
        showToast(`Status atualizado para "${nextStatus}".`, 'success')
    } catch (err) {
        console.error('[DetailModal] Erro ao atualizar status:', err)
        selectEl.value = prevStatus
        selectEl.disabled = false
        showToast('Não foi possível atualizar o status.', 'error')
    }
}

const handleInlineHltbLookup = async (triggerBtn) => {
    const game = detailState.activeGame
    const listEl = document.getElementById('detailHltbCandidates')
    if (!game || !listEl) return

    if (triggerBtn) triggerBtn.disabled = true
    listEl.classList.remove('hidden')
    listEl.innerHTML = '<div class="dm-hltb-lookup-msg">Buscando no HowLongToBeat...</div>'

    try {
        const candidates = await HLTBService.searchRaw(game.title)
        if (!Array.isArray(candidates) || candidates.length === 0) {
            listEl.innerHTML = '<div class="dm-hltb-lookup-msg">Nenhum resultado encontrado. Preencha manualmente abaixo.</div>'
            return
        }

        listEl.innerHTML = candidates
            .slice(0, 4)
            .map((cand) => {
                const mainH = Math.round((Number(cand.comp_main) || 0) / 3600) || 0
                const extraH = Math.round((Number(cand.comp_plus) || 0) / 3600) || 0
                const compH = Math.round((Number(cand.comp_100) || 0) / 3600) || 0
                return `
                    <button type="button"
                            class="dm-hltb-cand-btn"
                            data-detail-action="apply-hltb-cand"
                            data-main="${mainH}"
                            data-extras="${extraH}"
                            data-comp="${compH}">
                        <span class="dm-hltb-cand-name">${escapeHtml(cand.game_name || game.title)}</span>
                        <span class="dm-hltb-cand-times">${mainH}h · ${extraH}h · ${compH}h</span>
                    </button>
                `
            })
            .join('')
    } catch (err) {
        console.error('[DetailModal] Erro na busca HLTB:', err)
        listEl.innerHTML = '<div class="dm-hltb-lookup-msg">Erro ao consultar HLTB. Preencha os campos manualmente.</div>'
    } finally {
        if (triggerBtn) triggerBtn.disabled = false
    }
}

export const selectHLTBCandidate = async (gameId, main, extras, comp) => {
    const game = findGameInStore(gameId) || detailState.activeGame
    if (!game) {
        showToast('Jogo não encontrado na coleção.', 'error')
        return false
    }

    const newTags = mergeUpdatedHLTBIntoTags(game.tags, { main, extras, comp })
    try {
        await GameService.updateGame(game.id, { tags: newTags })
        patchGameInStore(game.id, { tags: newTags })
        detailState.hltbEditorOpen = false
        renderVaultSidebar()
        showToast('Tempos HLTB atualizados!', 'success')
        return true
    } catch (err) {
        console.error('[DetailModal] Erro ao salvar HLTB:', err)
        showToast('Erro ao salvar tempos HLTB.', 'error')
        return false
    }
}

export const editHLTBForGame = (game) => {
    if (!game) return
    if (!detailState.activeGame || String(detailState.activeGame.id) !== String(game.id)) {
        openGameDetails(game, false)
    }
    detailState.hltbEditorOpen = true
    renderVaultSidebar()
    document.getElementById('detailHltbMain')?.focus()
}

export const editTargetPrice = async (gameId, currentPrice) => {
    let promptModal = document.getElementById('targetPricePromptModal')
    if (!promptModal) {
        promptModal = document.createElement('div')
        promptModal.id = 'targetPricePromptModal'
        promptModal.className = 'modal-overlay modal-bottom-sheet hidden'
        promptModal.setAttribute('role', 'dialog')
        promptModal.setAttribute('aria-modal', 'true')
        promptModal.setAttribute('aria-label', 'Editar Preço Alvo')
        document.body.appendChild(promptModal)
    }

    const initialVal = Number(currentPrice) > 0 ? String(currentPrice) : ''

    promptModal.innerHTML = `
        <div class="modal-content glass-panel dm-target-price-dialog">
            <h3 class="dm-target-price-title">Editar Preço Alvo</h3>
            <p class="dm-target-price-sub">Qual o valor alvo desejado (R$)?</p>
            <input type="text" inputmode="decimal" id="targetPriceInput" value="${escapeHtml(initialVal)}" placeholder="Ex: 189,90" class="search-input dm-target-price-input" />
            <div class="dm-target-price-actions">
                <button type="button" class="dm-btn dm-btn-ghost" id="btnTargetPriceCancel">Cancelar</button>
                <button type="button" class="dm-btn dm-btn-primary" id="btnTargetPriceSave">Salvar</button>
            </div>
        </div>
    `

    promptModal.classList.remove('hidden')
    const inputEl = promptModal.querySelector('#targetPriceInput')
    const btnCancel = promptModal.querySelector('#btnTargetPriceCancel')
    const btnSave = promptModal.querySelector('#btnTargetPriceSave')
    inputEl?.focus()
    inputEl?.select()

    const closePrompt = () => {
        promptModal.classList.add('hidden')
    }

    const savePrice = async () => {
        const parsed = parseTargetPrice(inputEl?.value || '')
        if (!parsed.valid) {
            showToast(parsed.error, 'error')
            inputEl?.focus()
            return
        }

        if (btnSave) {
            btnSave.disabled = true
            btnSave.textContent = 'Salvando...'
        }

        try {
            await GameService.updateGame(gameId, { price_paid: parsed.value })
            patchGameInStore(gameId, { price_paid: parsed.value })
            closePrompt()
            // Atualiza o painel "No Cofre" in-place sem recarregar o modal inteiro!
            renderVaultSidebar()
            showToast('Preço alvo atualizado!', 'success')
        } catch (err) {
            console.error('[DetailModal] Erro ao atualizar preço alvo:', err)
            showToast('Erro ao atualizar preço alvo.', 'error')
            if (btnSave) {
                btnSave.disabled = false
                btnSave.textContent = 'Salvar'
            }
        }
    }

    btnCancel?.addEventListener('click', closePrompt)
    btnSave?.addEventListener('click', savePrice)
    promptModal.addEventListener(
        'click',
        (e) => {
            if (e.target === promptModal) closePrompt()
        },
        { once: true },
    )
    inputEl?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') savePrice()
        if (e.key === 'Escape') {
            e.stopPropagation()
            closePrompt()
        }
    })
}

// --- CACHE UNIFICADO (COMPARTILHADO COM A VITRINE 3D) ---

const fetchUnifiedGameDetails = async (game, signal) => {
    const title = String(game?.title || '').trim()
    if (!title) return null

    const cacheKey = normalizeDetailCacheKey(title)
    if (detailMemoryCache.has(cacheKey)) {
        return detailMemoryCache.get(cacheKey)
    }

    try {
        if (typeof indexedDB !== 'undefined') {
            const cachedDb = await CacheService.get(cacheKey)
            if (signal?.aborted) return null
            if (cachedDb && typeof cachedDb === 'object') {
                detailMemoryCache.set(cacheKey, cachedDb)
                return cachedDb
            }
        }
    } catch {
        /* fallback to proxy */
    }

    try {
        const json = await postProxyJson('/proxy/rawg/details', { gameName: title }, 5000, signal)
        if (signal?.aborted) return null
        const unifiedRecord = buildUnifiedDetailsCacheRecord(game, json)
        if (!unifiedRecord) return null

        detailMemoryCache.set(cacheKey, unifiedRecord)
        if (typeof indexedDB !== 'undefined') {
            CacheService.set(cacheKey, unifiedRecord, DETAILS_CACHE_TTL_MIN).catch(() => {})
        }
        return unifiedRecord
    } catch (err) {
        if (err?.name === 'AbortError' || signal?.aborted) return null
        console.warn('[DetailModal] Falha ao buscar detalhes via proxy:', err?.message || err)
        return null
    }
}

// --- DELEGAÇÃO DE EVENTOS DO MODAL ---

const ensureModalDelegation = (modal) => {
    if (detailState.delegatedBound) return
    detailState.delegatedBound = true

    // Clique no backdrop fecha o modal (sem fechar ao clicar dentro de .modal-content)
    modal.addEventListener('click', (event) => {
        if (event.target === modal) {
            closeGameDetailModal()
            return
        }

        const lbNav = event.target.closest('[data-lightbox-nav]')
        if (lbNav) {
            event.stopPropagation()
            stepLightbox(lbNav.dataset.lightboxNav === 'prev' ? -1 : 1)
            return
        }

        const lbAction = event.target.closest('[data-lightbox-action]')
        if (lbAction) {
            event.stopPropagation()
            if (lbAction.dataset.lightboxAction === 'close') {
                closeLightbox({ restoreFocus: true })
            }
            return
        }

        if (event.target.id === 'detailLightbox') {
            closeLightbox({ restoreFocus: true })
            return
        }

        const tabBtn = event.target.closest('[data-media-tab]')
        if (tabBtn) {
            switchMediaTab(tabBtn.dataset.mediaTab)
            return
        }

        const actionEl = event.target.closest('[data-detail-action]')
        if (!actionEl) return
        const action = actionEl.dataset.detailAction
        const game = detailState.activeGame

        if (action === 'close') {
            closeGameDetailModal()
        } else if (action === 'edit-game' && game && !detailState.isShared) {
            window.editGame?.(game.id)
        } else if (action === 'open-tv' && game) {
            closeGameDetailModal()
            if (window.gameTV && typeof window.gameTV.playCollectionGame === 'function') {
                window.gameTV.playCollectionGame(game)
            } else {
                window.gameTV?.toggle?.()
            }
        } else if (action === 'open-video-pip' && game && detailState.activeVideoType) {
            const payload = {
                game,
                format: detailState.activeMediaTab,
                videoId: detailState.activeVideoType === 'youtube' ? detailState.activeVideoId : null,
                trailerUrl: detailState.activeVideoType === 'rawg' ? detailState.trailerUrl : null,
                isShared: detailState.isShared,
            }
            closeGameDetailModal()
            launchGlobalVideoPiP(payload)
        } else if (action === 'open-lightbox') {
            openLightbox(detailState.activeGalleryIndex)
        } else if (action === 'select-thumb') {
            const idx = Number(actionEl.dataset.thumbIndex)
            if (Number.isFinite(idx)) selectGalleryImage(idx)
        } else if (action === 'toggle-synopsis') {
            detailState.synopsisExpanded = !detailState.synopsisExpanded
            renderSynopsisText(detailState.fullSynopsis)
        } else if (action === 'edit-target-price' && game && !detailState.isShared) {
            editTargetPrice(game.id, Number(game.price_paid) || 0)
        } else if (action === 'open-hltb-editor' && game && !detailState.isShared) {
            detailState.hltbEditorOpen = true
            renderVaultSidebar()
            document.getElementById('detailHltbMain')?.focus()
        } else if (action === 'cancel-hltb') {
            detailState.hltbEditorOpen = false
            renderVaultSidebar()
        } else if (action === 'lookup-hltb') {
            handleInlineHltbLookup(actionEl)
        } else if (action === 'apply-hltb-cand') {
            const m = document.getElementById('detailHltbMain')
            const e = document.getElementById('detailHltbExtras')
            const c = document.getElementById('detailHltbComp')
            if (m) m.value = actionEl.dataset.main || '0'
            if (e) e.value = actionEl.dataset.extras || '0'
            if (c) c.value = actionEl.dataset.comp || '0'
            document.getElementById('detailHltbCandidates')?.classList.add('hidden')
        } else if (action === 'save-hltb' && game && !detailState.isShared) {
            const main = Number(document.getElementById('detailHltbMain')?.value) || 0
            const extras = Number(document.getElementById('detailHltbExtras')?.value) || 0
            const comp = Number(document.getElementById('detailHltbComp')?.value) || 0
            actionEl.disabled = true
            selectHLTBCandidate(game.id, main, extras, comp).finally(() => {
                actionEl.disabled = false
            })
        }
    })

    modal.addEventListener('change', (event) => {
        const selectEl = event.target.closest('[data-detail-control="status-select"]')
        if (selectEl) {
            handleInlineStatusChange(selectEl)
        }
    })

    if (!detailState.lightboxKeyBound) {
        detailState.lightboxKeyBound = true
        document.addEventListener('keydown', (e) => {
            if (!detailState.lightboxOpen) return
            if (e.key === 'ArrowRight') {
                e.preventDefault()
                stepLightbox(1)
            } else if (e.key === 'ArrowLeft') {
                e.preventDefault()
                stepLightbox(-1)
            }
        })
    }
}

// --- ABERTURA PRINCIPAL DO MODAL ---

const buildDetailShellMarkup = (game, canEdit) => {
    const safeTitle = escapeHtml(game.title || 'Sem título')
    const tabsHtml = MEDIA_TABS.map(
        (t, idx) => `
            <button type="button"
                    class="dm-media-tab${idx === 0 ? ' is-active' : ''}"
                    role="tab"
                    data-media-tab="${t.key}"
                    aria-selected="${idx === 0 ? 'true' : 'false'}">
                ${escapeHtml(t.label)}
            </button>
        `,
    ).join('')

    return `
        <div class="modal-content glass-panel modal-game-detail dm-shell">
            <header id="detailHero" class="dm-hero">
                <img id="detailBackdropImg" class="dm-hero-backdrop" src="${DEFAULT_GAME_COVER_DATA_URI}" alt="" decoding="async" />
                <div class="dm-hero-scrim" aria-hidden="true"></div>

                <div class="dm-hero-top-actions">
                    <button type="button" id="btnDetailOpenTV" class="dm-top-btn" data-detail-action="open-tv" title="Ver na Game TV">
                        ${ICON_SVG.tv}
                        <span class="dm-top-btn-label">Game TV</span>
                    </button>
                    <button type="button"
                            id="btnEditFromDetail"
                            class="dm-top-btn${canEdit ? '' : ' hidden'}"
                            data-detail-action="edit-game"
                            title="Editar Jogo"
                            aria-label="Editar Jogo">
                        ${ICON_SVG.edit}
                        <span class="dm-top-btn-label">Editar</span>
                    </button>
                    <button type="button"
                            class="close-btn modal-floating-close dm-close-btn"
                            data-detail-action="close"
                            title="Fechar"
                            aria-label="Fechar">
                        ${ICON_SVG.close}
                    </button>
                </div>

                <div class="dm-hero-copy">
                    <div id="detailEyebrowLine" class="dm-eyebrow-line">${escapeHtml(game.platform || '')}</div>
                    <h2 id="detailTitle" class="dm-title">${safeTitle}</h2>
                    <div class="dm-hero-badges">
                        <span id="detailMetacritic" class="dm-score-pill hidden"></span>
                        <span id="detailCommunityRating" class="dm-score-pill is-rating hidden"></span>
                    </div>
                </div>
            </header>

            <div class="dm-body">
                <div id="detailMain" class="dm-main-col">
                    <section class="dm-media-section" aria-label="Galeria e Vídeos">
                        <div class="dm-media-tabs-row">
                            <div id="detailMediaTabs" class="dm-media-tabs" role="tablist">
                                ${tabsHtml}
                            </div>
                            <button type="button"
                                    id="btnDetailVideoPiP"
                                    class="dm-media-pip-btn hidden"
                                    data-detail-action="open-video-pip"
                                    title="Continuar vídeo em Mini-Player (PiP)"
                                    aria-label="Continuar vídeo em Mini-Player">
                                ${ICON_SVG.pip}
                                <span>PiP</span>
                            </button>
                        </div>

                        <div id="detailGalleryPanel" class="dm-gallery-panel">
                            <div class="dm-gallery-stage">
                                <button type="button"
                                        id="detailGalleryMainBtn"
                                        class="dm-gallery-main-btn"
                                        data-detail-action="open-lightbox"
                                        aria-label="Ampliar imagem em tela cheia">
                                    <img id="detailGalleryMainImg" class="dm-gallery-main-img" src="${DEFAULT_GAME_COVER_DATA_URI}" alt="${safeTitle}" decoding="async" />
                                </button>
                                <button type="button"
                                        id="btnDetailExpandGallery"
                                        class="dm-expand-btn"
                                        data-detail-action="open-lightbox"
                                        aria-label="Tela cheia">
                                    ${ICON_SVG.expand}
                                    <span>Tela cheia</span>
                                </button>
                            </div>
                            <div id="detailGalleryThumbs" class="dm-gallery-thumbs hidden" role="group" aria-label="Screenshots do jogo"></div>
                        </div>

                        <div id="detailVideoPanel" class="dm-video-panel hidden">
                            <div id="detailVideoMount" class="dm-video-mount"></div>
                        </div>
                    </section>

                    <section class="dm-synopsis-section" aria-label="Sobre o jogo">
                        <h3 class="dm-section-title">Sobre o jogo</h3>
                        <p id="detailDesc" class="dm-synopsis-text is-loading">Carregando sinopse editorial...</p>
                        <div class="dm-synopsis-footer">
                            <button type="button" id="btnToggleDetailSynopsis" class="dm-link-btn hidden" data-detail-action="toggle-synopsis">Ler mais</button>
                            <a id="detailLink" href="#" target="_blank" rel="noopener noreferrer" class="dm-btn dm-btn-secondary hidden">
                                <span>Site Oficial</span>
                                ${ICON_SVG.external}
                            </a>
                        </div>
                    </section>
                </div>

                <aside id="detailSidebar" class="dm-vault-col" aria-label="Informações no Cofre"></aside>
            </div>
        </div>

        <div id="detailLightbox" class="dm-lightbox hidden" role="dialog" aria-modal="true" aria-label="Galeria em tela cheia">
            <button type="button" class="dm-lightbox-close" data-lightbox-action="close" aria-label="Fechar tela cheia">
                ${ICON_SVG.close}
            </button>
            <button type="button" class="dm-lightbox-nav is-prev" data-lightbox-nav="prev" aria-label="Imagem anterior">
                ${ICON_SVG.chevLeft}
            </button>
            <figure class="dm-lightbox-figure">
                <img id="detailLightboxImg" class="dm-lightbox-img" src="${DEFAULT_GAME_COVER_DATA_URI}" alt="" />
                <figcaption id="detailLightboxCounter" class="dm-lightbox-counter">1 / 1</figcaption>
            </figure>
            <button type="button" class="dm-lightbox-nav is-next" data-lightbox-nav="next" aria-label="Próxima imagem">
                ${ICON_SVG.chevRight}
            </button>
        </div>
    `
}

export const openGameDetails = async (game, isSharedParam) => {
    const modal = document.getElementById('gameDetailModal')
    if (!modal || !game) return

    // P0 Privacy Fix: nunca assume dono se `isSharedParam` for omitido (ex.: Game TV no Modo Visitante)
    const state = appStore.get()
    const resolvedShared =
        isSharedParam !== undefined ? Boolean(isSharedParam) : Boolean(state.isSharedMode || !state.user)
    const canEdit = Boolean(!resolvedShared && state.user)

    // Cancela qualquer requisição anterior e destrói iframe/vídeo ativo
    if (detailState.activeDetailAbort) {
        detailState.activeDetailAbort.abort()
    }
    teardownActiveVideo()
    closeLightbox()

    const reqToken = detailRequestGuard.next()
    const controller = new AbortController()
    detailState.activeDetailAbort = controller
    detailState.activeGame = game
    detailState.isShared = resolvedShared
    detailState.activeMediaTab = 'gallery'
    detailState.activeGalleryIndex = 0
    detailState.hltbEditorOpen = false
    detailState.synopsisExpanded = false
    detailState.fullSynopsis = ''

    const initialMedia = buildDetailMediaModel(game, null)
    detailState.galleryImages = initialMedia.images
    detailState.trailerUrl = initialMedia.trailerUrl

    modal.innerHTML = buildDetailShellMarkup(game, canEdit)
    ensureModalDelegation(modal)

    const backdropImg = modal.querySelector('#detailBackdropImg')
    if (backdropImg) {
        applySafeImageFallback(backdropImg, initialMedia.images[0] || game.image_url, DEFAULT_GAME_COVER_DATA_URI)
    }

    const mcEl = modal.querySelector('#detailMetacritic')
    if (mcEl && initialMedia.metacritic) {
        mcEl.textContent = `Metacritic ${initialMedia.metacritic}`
        mcEl.classList.remove('hidden')
    }

    renderGalleryStage()
    renderVaultSidebar()

    modal.classList.remove('hidden')
    modalFocusManager.rememberAndFocus(modal, '#gameDetailModal .modal-floating-close, .close-btn')

    // Enriquecimento assíncrono via cache unificado `showcase_details_v2:` (hit 0ms da Vitrine 3D!)
    const rich = await fetchUnifiedGameDetails(game, controller.signal)
    if (!detailRequestGuard.isLatest(reqToken) || controller.signal.aborted || modal.classList.contains('hidden')) {
        return
    }

    if (rich) {
        const mergedMedia = buildDetailMediaModel(game, rich)
        detailState.galleryImages = mergedMedia.images.length > 0 ? mergedMedia.images : initialMedia.images
        detailState.trailerUrl = mergedMedia.trailerUrl

        renderGalleryStage()
        if (backdropImg && detailState.galleryImages[0]) {
            applySafeImageFallback(backdropImg, detailState.galleryImages[0], DEFAULT_GAME_COVER_DATA_URI)
        }

        const eyebrowParts = [game.platform]
        if (mergedMedia.releaseYear) eyebrowParts.push(mergedMedia.releaseYear)
        if (mergedMedia.developer) eyebrowParts.push(mergedMedia.developer)
        if (
            mergedMedia.publisher &&
            mergedMedia.publisher.toLowerCase() !== String(mergedMedia.developer || '').toLowerCase()
        ) {
            eyebrowParts.push(mergedMedia.publisher)
        }
        if (mergedMedia.esrbRating) eyebrowParts.push(mergedMedia.esrbRating)
        const eyebrowEl = modal.querySelector('#detailEyebrowLine')
        if (eyebrowEl) eyebrowEl.textContent = eyebrowParts.filter(Boolean).join(' · ')

        if (mcEl && mergedMedia.metacritic) {
            mcEl.textContent = `Metacritic ${mergedMedia.metacritic}`
            mcEl.classList.remove('hidden')
        }

        const ratingEl = modal.querySelector('#detailCommunityRating')
        if (ratingEl && mergedMedia.communityRating) {
            ratingEl.textContent = `★ ${mergedMedia.communityRating.toFixed(1)}`
            ratingEl.classList.remove('hidden')
        }

        const linkEl = modal.querySelector('#detailLink')
        if (linkEl) {
            if (mergedMedia.website) {
                linkEl.href = mergedMedia.website
                linkEl.classList.remove('hidden')
            } else {
                linkEl.classList.add('hidden')
            }
        }

        const initialText = rich.description_ptbr || mergedMedia.synopsis || ''
        renderSynopsisText(initialText)

        // Tradução PT-BR opcional salva na MESMA chave unificada `showcase_details_v2:` (fim do desync v17/v18!)
        if (!rich.description_ptbr && rich.description_raw) {
            GameService.translateText(rich.description_raw)
                .then((translated) => {
                    if (
                        !detailRequestGuard.isLatest(reqToken) ||
                        controller.signal.aborted ||
                        modal.classList.contains('hidden')
                    ) {
                        return
                    }
                    const cleanPt = String(translated || '').trim()
                    if (!cleanPt || cleanPt === rich.description_raw) return
                    rich.description_ptbr = cleanPt
                    rich.synopsis = cleanPt
                    const cacheKey = normalizeDetailCacheKey(game.title)
                    detailMemoryCache.set(cacheKey, rich)
                    if (typeof indexedDB !== 'undefined') {
                        CacheService.set(cacheKey, rich, DETAILS_CACHE_TTL_MIN).catch(() => {})
                    }
                    renderSynopsisText(cleanPt)
                })
                .catch(() => {
                    /* mantém sinopse original */
                })
        }
    } else {
        renderSynopsisText(
            'Detalhes extras temporariamente indisponíveis. As informações da sua coleção permanecem intactas no painel ao lado.',
        )
    }
}

window.closeGameDetailModal = closeGameDetailModal
window.handleDetailModalEscape = handleDetailModalEscape
window.editTargetPrice = editTargetPrice
window.editHLTBForGame = editHLTBForGame
window.selectHLTBCandidate = selectHLTBCandidate
