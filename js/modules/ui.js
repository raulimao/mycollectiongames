import { appStore } from './store.js'
import { GameService, CacheService, FeedbackService } from '../services/api.js'
import { postProxy } from '../services/proxy.js'
import { parseTargetPrice } from '../utils/priceTarget.js'
import { escapeHtml, sanitizeUrl } from '../utils/sanitize.js'
import { DISTINCT_COLORS, getStatusChartColors, applyChartSliceFilter } from '../utils/chartHelpers.js'
import {
    FEEDBACK_MAX_LENGTH,
    validateFeedbackInput,
    buildFeedbackPayload,
    getFeedbackCooldownRemaining,
} from '../utils/feedback.js'
import { computeHLTBTimeStats, parseCardHLTBAndVisibleTags } from '../utils/hltbStats.js'
import {
    DEFAULT_GAME_COVER_DATA_URI,
    createLatestRequestGuard,
    activateButtonOnKey,
    createModalFocusManager,
} from '../utils/uiHelpers.js'
import { PINNED_CDN_URLS, loadScriptOnce } from '../utils/lazyLoader.js'
import { formatPlatformBadge } from './recommender.js'

const detailRequestGuard = createLatestRequestGuard()
export const modalFocusManager = createModalFocusManager()

// Cache DOM Helper
const getDOM = () => ({
    grid: document.getElementById('gamesContainer'),
    kpi: document.getElementById('kpi-container'),
    toast: document.getElementById('toastContainer'),
    modal: document.getElementById('gameModal'),
    filterBadge: document.getElementById('chartFilterBadge'),
    filterName: document.getElementById('filterName'),
    headerActions: document.getElementById('headerActions'),
    authActions: document.getElementById('authActions'),
    userAvatar: document.getElementById('userAvatar'),
    networkList: document.getElementById('networkList')
})

// --- FUNÇÕES EXPOSTAS AO WINDOW ---

window.switchChart = (mode) => {
    document.querySelectorAll('.chart-tab').forEach(b => b.classList.remove('active'))
    const tabs = document.querySelectorAll('.chart-tab')

    if (mode === 'platform' && tabs[0]) tabs[0].classList.add('active')
    if (mode === 'status' && tabs[1]) tabs[1].classList.add('active')
    if (mode === 'dna' && tabs[2]) tabs[2].classList.add('active')
    if (mode === 'cost' && tabs[3]) tabs[3].classList.add('active')

    appStore.setState({ chartMode: mode })
}

window.clearChartFilter = () => {
    appStore.setState({ activePlatform: null, activeStatus: null })
}

window.updateVideoContext = async (type, btn, videoUrl = null) => {
    const parent = btn.parentElement
    parent.querySelectorAll('.video-chip').forEach(b => b.classList.remove('active'))
    btn.classList.add('active')

    const container = document.getElementById('videoPlayerContainer')

    if (type === 'TRAILER' && videoUrl && videoUrl !== 'null' && videoUrl !== 'undefined') {
        const safeVideoUrl = escapeHtml(sanitizeUrl(videoUrl))
        if (!safeVideoUrl) {
            container.innerHTML = '<div style="padding:20px; text-align:center; color:#888;">URL de vídeo inválida.</div>'
            return
        }
        container.innerHTML = `
            <div class="video-wrapper">
                <video controls autoplay name="media" style="width:100%; height:100%; border-radius:12px;">
                    <source src="${safeVideoUrl}" type="video/mp4">
                    Seu navegador não suporta a tag de vídeo.
                </video>
            </div>`
    } else {
        const gameName = document.getElementById('detailTitle').innerText
        const platformName = document.getElementById('detailPlatform').innerText
        const cleanName = gameName.replace(/[^a-zA-Z0-9\s]/g, '')
        const query = `${cleanName} ${platformName} ${type}`

        // Loading state
        container.innerHTML = `
            <div style="width:100%; height:100%; display:flex; justify-content:center; align-items:center;">
                <i class="fa-solid fa-circle-notch fa-spin fa-3x" style="color:#aaa;"></i>
            </div>
        `

        try {
            const response = await postProxy('/proxy/youtube', { query: query })
            if (!response.ok) throw new Error('Proxy error')
            const data = await response.json()

            const cleanVideoId = String(data?.videoId || '').replace(/[^a-zA-Z0-9_-]/g, '')
            if (cleanVideoId) {
                container.innerHTML = `
                    <div style="aspect-ratio: 16/9; width: 100%; border-radius: 12px; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,0.5);">
                        <iframe 
                            width="100%" 
                            height="100%" 
                            src="https://www.youtube.com/embed/${encodeURIComponent(cleanVideoId)}?autoplay=1&controls=1&modestbranding=1" 
                            title="YouTube video player" 
                            frameborder="0" 
                            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" 
                            allowfullscreen
                            style="background: #000;"
                        ></iframe>
                    </div>
                `
            } else {
                throw new Error('Video not found')
            }
        } catch (e) {
            console.error('Youtube Proxy Error:', e)
            const encodedQuery = encodeURIComponent(query)
            const safeTypeUpper = escapeHtml(String(type || '').toUpperCase())
            container.innerHTML = `
                <div class="video-placeholder" id="ytFallbackPlaceholder">
                    <div class="placeholder-content">
                        <i class="fa-brands fa-youtube fa-4x" style="color: #ff0000; margin-bottom: 15px; filter: drop-shadow(0 0 20px rgba(255,0,0,0.4));"></i>
                        <h3 style="color:white; font-family:var(--font-num); margin-bottom:5px">ASSISTIR ${safeTypeUpper}</h3>
                        <p style="color:#aaa; font-size:0.9rem; text-transform:uppercase;">Falha na API. Clique para abrir no Youtube.</p>
                        <span class="btn-small" style="margin-top:15px; display:inline-block; pointer-events:none; border-color:rgba(255,255,255,0.2);">ABRIR NO YOUTUBE <i class="fa-solid fa-external-link-alt"></i></span>
                    </div>
                </div>`
            const placeholderEl = container.querySelector('#ytFallbackPlaceholder')
            if (placeholderEl) {
                placeholderEl.addEventListener('click', () => {
                    window.open(`https://www.youtube.com/results?search_query=${encodedQuery}`, '_blank', 'noopener,noreferrer')
                })
            }
        }
    }
}

window.closeGameDetailModal = () => {
    detailRequestGuard.invalidate()
    const modal = document.getElementById('gameDetailModal')
    if (modal) {
        modal.classList.add('hidden')
        modalFocusManager.restoreFocus(modal)
    }

    // Stop Video Playback
    const container = document.getElementById('videoPlayerContainer')
    if (container) container.innerHTML = ''

    // Also clear the main area in case it wasn't wrapped yet (defensive)
    const area = document.getElementById('detailVideoArea')
    if (area) area.innerHTML = ''
}

// Helper for Investment Calculation
export const calculateInvestment = (games) => {
    return games.filter(g => g.status !== 'Desejado').reduce((acc, g) => acc + (Number(g.price_paid) || 0), 0)
}

export const formatMoney = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

const VIEW_TITLES = {
    collection: 'Coleção',
    wishlist: 'Desejados',
    backlog: 'Backlog',
    store: 'À Venda',
    sold: 'Vendidos',
    feed: 'Feed Social',
}

const updateDesktopSidebarState = (state) => {
    const activeFilter = state.filter || 'collection'
    const isShared = Boolean(state.isSharedMode)
    const isOwner = Boolean(!isShared && state.user)
    const statsSource = state.allGamesStats || state.games || []

    const titleEl = document.getElementById('desktopViewTitle')
    if (titleEl) {
        titleEl.textContent = VIEW_TITLES[activeFilter] || 'Coleção'
    }

    const sidebar = document.getElementById('desktopSidebar')
    if (!sidebar) return

    sidebar.querySelectorAll('[data-owner-only="true"]').forEach((el) => {
        el.classList.toggle('hidden', !isOwner)
    })

    sidebar.querySelectorAll('.tab-btn[data-tab]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.tab === activeFilter)
    })

    const counts = {
        collection: statsSource.filter((g) => !['Vendido', 'Backlog', 'Desejado'].includes(g.status)).length,
        wishlist: statsSource.filter((g) => g.status === 'Desejado').length,
        backlog: statsSource.filter((g) => ['Backlog', 'Jogando'].includes(g.status)).length,
        store: statsSource.filter((g) => g.status === 'À venda').length,
        sold: statsSource.filter((g) => g.status === 'Vendido').length,
    }

    Object.entries(counts).forEach(([tabKey, count]) => {
        const badge = sidebar.querySelector(`[data-count-tab="${tabKey}"]`)
        if (badge) badge.textContent = String(count)
    })
}

// --- RENDER MAIN ---
export const renderApp = (state) => {
    const DOM = getDOM()
    const isShared = state.isSharedMode
    const currentUser = state.user

    renderHeader(state, DOM, currentUser, isShared)
    updateDesktopSidebarState(state)

    const controlsPanel = document.querySelector('.controls-panel')
    const costTab = document.querySelectorAll('.chart-tab')[3]
    const btnAddGame = document.getElementById('btnOpenAddModal')
    const btnExport = document.getElementById('btnExport')

    if (controlsPanel) {
        controlsPanel.classList.remove('hidden')
        controlsPanel.classList.toggle('is-feed-mode', state.filter === 'feed')
    }

    if (isShared) {
        if (btnAddGame) btnAddGame.classList.add('hidden')
        if (btnExport) btnExport.classList.add('hidden')
        if (costTab) costTab.style.display = 'none'
    } else {
        if (btnAddGame) btnAddGame.classList.remove('hidden')
        if (btnExport) btnExport.classList.remove('hidden')
        if (costTab) costTab.style.display = 'block'
    }

    const dashboardGrid = document.getElementById('dashboardGrid')
    const summaryStrip = document.getElementById('summaryStrip')
    const mobileSummaryBar = document.getElementById('mobileSummaryBar')

    if (state.filter === 'feed') {
        if (DOM.kpi) DOM.kpi.style.display = 'none'
        const chartContainer = document.querySelector('.chart-container')
        if (chartContainer) chartContainer.style.display = 'none'
        const timeStatsContainer = document.getElementById('timeStatsContainer')
        if (timeStatsContainer) timeStatsContainer.style.display = 'none'
        const recSection = document.getElementById('recommendationsSection')
        if (recSection) recSection.style.display = 'none'
        if (summaryStrip) summaryStrip.classList.add('hidden')
        if (dashboardGrid) dashboardGrid.classList.add('hidden')
        if (mobileSummaryBar) mobileSummaryBar.classList.add('hidden')
        renderMobileBottomNav(state)
        renderFeed(state.feedData || [], state.userLikes || [])
        return
    }

    if (summaryStrip) summaryStrip.classList.remove('hidden')
    if (dashboardGrid) dashboardGrid.classList.remove('hidden')
    if (mobileSummaryBar) mobileSummaryBar.classList.remove('hidden')
    if (DOM.kpi) DOM.kpi.style.display = ''
    const chartContainer = document.querySelector('.chart-container')
    if (chartContainer) chartContainer.style.display = ''

    // BLOCKCHAIN REMOVED - functionality disabled

    // Attach Listeners if not already attached (Idempotent check could be improved, but cheap here)

    // Use allGamesStats for calculations if available (Total Collection), otherwise fallback to loaded games
    const statsSource = state.allGamesStats || state.games || []

    // SOURCE OF TRUTH STRATEGY
    // We now use 'statsSource' (allGamesStats) for EVERYTHING, but we slice it for the grid.

    const term = state.searchTerm?.toLowerCase() || ''
    const activeFilter = state.filter || 'collection'

    let sourceData = statsSource

    // Apply Basic Filters (Tab-based)
    let filteredGames = sourceData

    if (activeFilter === 'sold') filteredGames = filteredGames.filter(g => g.status === 'Vendido')
    else if (activeFilter === 'wishlist') filteredGames = filteredGames.filter(g => g.status === 'Desejado')
    else if (activeFilter === 'store') filteredGames = filteredGames.filter(g => g.status === 'À venda')
    else if (activeFilter === 'backlog') filteredGames = filteredGames.filter(g => ['Backlog', 'Jogando'].includes(g.status))
    else filteredGames = filteredGames.filter(g => !['Vendido', 'Backlog', 'Desejado'].includes(g.status))

    // Search Term (Inteligente - Pesquisa em tudo)
    if (term) {
        filteredGames = filteredGames.filter(g => {
            const titleMatch = g.title && g.title.toLowerCase().includes(term)
            const genreMatch = g.genre && g.genre.toLowerCase().includes(term)
            const tagsMatch = g.tags && Array.isArray(g.tags) && g.tags.some(t => t.toLowerCase().includes(term))
            const platformMatch = g.platform && g.platform.toLowerCase().includes(term)
            const statusMatch = g.status && g.status.toLowerCase().includes(term)
            return titleMatch || genreMatch || tagsMatch || platformMatch || statusMatch
        })
    }

    // Chart Platform / Status Filter
    if (state.activePlatform || state.activeStatus) {
        filteredGames = applyChartSliceFilter(filteredGames, state)
        if (DOM.filterBadge) {
            DOM.filterBadge.classList.remove('hidden')
            if (DOM.filterName) DOM.filterName.innerText = state.activePlatform || state.activeStatus
        }
    } else {
        if (DOM.filterBadge) DOM.filterBadge.classList.add('hidden')
    }

    // ADVANCED FILTERS
    filteredGames = applyAdvancedFilters(filteredGames, state.advancedFilters)

    // SORTING
    filteredGames = applySorting(filteredGames, state.advancedFilters.sortBy)

    // Client-Side Pagination Slicing
    const limit = state.paginationLimit || 16
    const visibleGames = filteredGames.slice(0, limit)

    // Se estiver pesquisando ativamente, os KPIs refletem a pesquisa (dinâmico). Senão, mostram o global.
    const kpiSource = term ? filteredGames : statsSource
    renderKPIs(kpiSource, isShared, activeFilter, filteredGames)
    renderMobileSummaryBar(kpiSource, isShared, activeFilter, filteredGames)
    renderMobileBottomNav(state)

    // Pass Visible Games AND Total Available for this filter to Grid
    renderGrid(visibleGames, isShared, filteredGames.length)

    // Call Recommendation logic if we are on the Wishlist tab
    if (activeFilter === 'wishlist' && !isShared) {
        renderRecommendations(statsSource)
    } else {
        const recSection = document.getElementById('recommendationsSection')
        if (recSection) recSection.style.display = 'none'
    }

    // CHART DATA SOURCE FIX:
    // ALWAYS use filteredGames (which represents the active Tab + Filters) for the chart.
    // This ensures that "Collection" tab shows only Collection items, excluding Wishlist/Sold.
    const chartData = filteredGames
    renderChart(chartData, state.chartMode, activeFilter, statsSource) // 1st arg: data to visualize, 4th arg: global context (for DNA)
}

// --- ADVANCED FILTERS HELPER ---
export const applyAdvancedFilters = (games, filters) => {
    if (!filters) return games

    let filtered = [...games]

    // Platform Filter (multi-select)
    if (filters.platforms && filters.platforms.length > 0) {
        filtered = filtered.filter(g => filters.platforms.includes(g.platform))
    }

    // Status Filter (multi-select)
    if (filters.statuses && filters.statuses.length > 0) {
        filtered = filtered.filter(g => filters.statuses.includes(g.status))
    }

    // Genre Filter (multi-select OR)
    if (filters.genres && filters.genres.length > 0) {
        filtered = filtered.filter(g => {
            const hasTag = g.tags && Array.isArray(g.tags) && filters.genres.some(genre => g.tags.includes(`Genre:${genre}`))
            const hasField = g.genre && filters.genres.some(genre => String(g.genre).toLowerCase() === String(genre).toLowerCase())
            return hasTag || hasField
        })
    }

    // Subgenre Filter (multi-select OR)
    if (filters.subgenres && filters.subgenres.length > 0) {
        filtered = filtered.filter(g => {
            if (!g.tags || !Array.isArray(g.tags)) return false
            return filters.subgenres.some(sub => g.tags.includes(`Sub:${sub}`))
        })
    }

    // Tags Filter
    if (filters.tags && filters.tags.length > 0) {
        filtered = filtered.filter(g => {
            if (!g.tags || !Array.isArray(g.tags)) return false
            return filters.tags.some(tag => g.tags.includes(tag))
        })
    }
    // Price Range â€” only filter if user changed from defaults (0-10000)
    if (filters.priceRange) {
        const [min, max] = filters.priceRange
        if (min > 0 || max < 10000) {
            filtered = filtered.filter(g => {
                const price = g.price_paid || 0
                return price >= min && price <= max
            })
        }
    }

    // Metacritic Range - Only filter if user changed from defaults
    if (filters.metacriticRange) {
        const [min, max] = filters.metacriticRange
        // Only apply if user actually changed the range from default (0-100)
        if (min > 0 || max < 100) {
            filtered = filtered.filter(g => {
                if (!g.metacritic) return false // Exclude games without rating
                return g.metacritic >= min && g.metacritic <= max
            })
        }
    }

    // Playtime Range - supports both hltb:main:Xh and Time:Xh (0-500)

    if (filters.timeRange) {

        const [min, max] = filters.timeRange

        if (min > 0 || max < 500) {

            filtered = filtered.filter(g => {

                if (!g.tags || !Array.isArray(g.tags)) return false

                const hltbTag = g.tags.find(t => t.startsWith('hltb:main:'))

                const timeTag = g.tags.find(t => t.startsWith('Time:'))

                let hours = 0

                if (hltbTag) {

                    hours = parseInt(hltbTag.replace('hltb:main:', '').replace('h', '')) || 0

                } else if (timeTag) {

                    hours = parseInt(timeTag.replace('Time:', '').replace('h', '')) || 0

                }

                return hours >= min && hours <= max

            })

        }

    }

    return filtered
}

// --- SORTING HELPER ---
const applySorting = (games, sortBy) => {
    if (!sortBy || sortBy === 'title') {
        return [...games].sort((a, b) => a.title.localeCompare(b.title))
    }

    const sorted = [...games]

    switch (sortBy) {
        case 'title-desc':
            return sorted.sort((a, b) => b.title.localeCompare(a.title))

        case 'date':
            return sorted.sort((a, b) => new Date(b.created_at) - new Date(a.created_at))

        case 'date-desc':
            return sorted.sort((a, b) => new Date(a.created_at) - new Date(b.created_at))

        case 'price':
            return sorted.sort((a, b) => (a.price_paid || 0) - (b.price_paid || 0))

        case 'price-desc':
            return sorted.sort((a, b) => (b.price_paid || 0) - (a.price_paid || 0))

        case 'metacritic':
            return sorted.sort((a, b) => (b.metacritic || 0) - (a.metacritic || 0))

        case 'metacritic-desc':
            return sorted.sort((a, b) => (a.metacritic || 0) - (b.metacritic || 0))

        default:
            return sorted
    }
}

// --- RENDER HEADER (NEW UX OVERHAUL) ---
const renderHeader = (state, DOM, currentUser, isShared) => {
    const { followers_count, following_count } = state.profileStats || { followers_count: 0, following_count: 0 }

    // 1. CENTER SECTION (headerActions)
    let centerHtml = ''

    if (isShared) {
        // VISITOR MODE: Identity Badge + Stats + Games Count
        const visitorStats = state.allGamesStats || []
        const totalGames = visitorStats.length

        centerHtml = `
            <div class="header-center-wrap is-visitor">
                <div class="header-visitor-badge-col">
                    <span class="header-visitor-label">Visitando</span>
                    <div class="badge bg-playing header-visitor-pill">
                        <i class="fa-solid fa-eye"></i> ${escapeHtml(state.sharedProfileName ? state.sharedProfileName.toUpperCase() : 'GAMER')}
                    </div>
                </div>

                <div class="header-social-stats">
                    <div class="header-stat-btn" role="button" tabindex="0" data-network-tab="followers" title="Seguidores" onclick="window.openNetwork('followers')">
                        <strong>${followers_count}</strong>
                        <span>Seguidores</span>
                    </div>
                    <div class="header-stat-btn" role="button" tabindex="0" data-network-tab="following" title="Seguindo" onclick="window.openNetwork('following')">
                        <strong>${following_count}</strong>
                        <span>Seguindo</span>
                    </div>
                </div>
                <div class="header-visitor-games-pill" title="Total de jogos na coleção">
                    <i class="fa-solid fa-gamepad"></i> <span>${totalGames}</span> JOGOS
                </div>
            </div>
        `
    } else if (currentUser) {
        // OWNER MODE: Stats
        centerHtml = `
            <div class="header-center-wrap">
                <div class="header-social-stats">
                    <div class="header-stat-btn" role="button" tabindex="0" data-network-tab="followers" title="Seguidores" onclick="window.openNetwork('followers')">
                        <strong>${followers_count}</strong>
                        <span>Seguidores</span>
                    </div>
                    <div class="header-stat-btn" role="button" tabindex="0" data-network-tab="following" title="Seguindo" onclick="window.openNetwork('following')">
                        <strong>${following_count}</strong>
                        <span>Seguindo</span>
                    </div>
                </div>
            </div>
        `
    }

    if (DOM.headerActions) {
        DOM.headerActions.innerHTML = centerHtml
        DOM.headerActions.querySelectorAll('.header-stat-btn').forEach((statBtn) => {
            statBtn.addEventListener('keydown', (e) => {
                activateButtonOnKey(e, () => window.openNetwork?.(statBtn.dataset.networkTab || 'followers'))
            })
        })
    }

    // Root-level portal for floating panels (#mobileMenu & #notifPanel) so they never get trapped inside .glass-header stacking context
    let floatingRoot = document.getElementById('floatingPanelsRoot')
    if (!floatingRoot) {
        floatingRoot = document.createElement('div')
        floatingRoot.id = 'floatingPanelsRoot'
        floatingRoot.className = 'floating-panels-root'
        document.body.appendChild(floatingRoot)
    }
    const wasMobileMenuOpen = Boolean(
        document.getElementById('mobileMenu') && !document.getElementById('mobileMenu').classList.contains('hidden')
    )
    floatingRoot.innerHTML = ''

    // 2. RIGHT SECTION (User Profile & Actions)
    let rightHtml

    // Identity
    const displayNick = isShared ? (state.sharedProfileName || 'Gamer') : (currentUser?.user_metadata?.nickname || 'Gamer')
    const safeDisplayNick = escapeHtml(displayNick)
    const safeDisplayNickUpper = escapeHtml(displayNick.toUpperCase())
    const defaultAvatarUrl = `https://ui-avatars.com/api/?name=${encodeURIComponent(displayNick)}&background=0ea5e9&color=fff`
    const avatarSource = isShared ? state.userProfile?.avatar_url : currentUser?.user_metadata?.avatar_url
    const finalAvatar = escapeHtml(sanitizeUrl(avatarSource, defaultAvatarUrl))

    if (currentUser || isShared) {
        if (DOM.userAvatar) {
            DOM.userAvatar.style.display = 'none'
        }

        if (isShared) {
            if (currentUser) {
                const isFollowing = state.isFollowingCurrent
                const btnIcon = isFollowing ? 'fa-user-check' : 'fa-user-plus'
                const btnColor = isFollowing ? 'var(--success)' : '#fff'
                const btnBorder = isFollowing ? 'var(--success)' : 'rgba(255,255,255,0.3)'

                rightHtml = `
                    <div class="header-visitor-actions">
                        <button type="button" onclick="window.handleFollow()" class="btn-small header-follow-btn" style="background:transparent; border:1px solid ${btnBorder}; color:${btnColor};">
                            <i class="fa-solid ${btnIcon}"></i> ${isFollowing ? 'SEGUINDO' : 'SEGUIR'}
                        </button>
                        <img src="${finalAvatar}" class="header-avatar-img" alt="${safeDisplayNick}">
                        <div class="header-desktop-only" style="text-align:right; line-height:1.2">
                            <span class="user-name" style="display:block; font-size:0.9rem; color:#fff">${safeDisplayNickUpper}</span>
                            <small style="color:#666; font-size:0.65rem;">PERFIL</small>
                        </div>
                    </div>
                `
            } else {
                rightHtml = `
                    <div class="header-visitor-actions">
                        <img src="${finalAvatar}" class="header-avatar-img" alt="${safeDisplayNick}">
                        <div class="header-desktop-only" style="text-align:right; line-height:1.2; margin-right:6px">
                            <span class="user-name" style="display:block; font-size:0.9rem">${safeDisplayNickUpper}</span>
                        </div>
                        <button type="button" onclick="window.handleLoginRequest()" class="btn-primary header-login-btn">ENTRAR</button>
                    </div>
                `
            }
        } else {
            // OWNER ACTIONS — single CSS-driven responsive header + root-level floating panels
            const unreadCount = state.notifications ? state.notifications.filter(n => !n.read).length : 0
            const notifBadge = unreadCount > 0 ? '<span class="notif-dot-badge"></span>' : ''
            const panelClass = state.isNotificationsOpen ? 'glass-panel notif-panel' : 'glass-panel notif-panel hidden'
            const mobileMenuClass = wasMobileMenuOpen ? 'glass-panel mobile-menu-panel' : 'glass-panel mobile-menu-panel hidden'

            let notifList = '<div style="padding:20px; text-align:center; color:#666; font-size:0.8rem">Sem novidades por enquanto.</div>'
            if (state.notifications && state.notifications.length > 0) {
                notifList = state.notifications.map(n => {
                    const isUnread = !n.read
                    const bg = isUnread ? 'rgba(217, 70, 239, 0.05)' : 'transparent'
                    const safeActorNick = escapeHtml(n.actor?.nickname || '')
                    const safeDisplayActor = escapeHtml(n.actor?.nickname || 'Sistema')
                    return `
                        <div class="notif-item"
                             data-notif-id="${escapeHtml(n.id)}"
                             data-action-type="${escapeHtml(n.action_type || '')}"
                             data-actor-nickname="${safeActorNick}"
                             data-related-id="${escapeHtml(n.related_id ?? '')}"
                             style="padding:12px; border-bottom:1px solid rgba(255,255,255,0.05); background:${bg}; cursor:pointer; display:flex; gap:10px;">
                            <div style="width:5px; height:5px; background:${isUnread ? 'var(--primary)' : '#444'}; border-radius:50%; margin-top:5px"></div>
                            <div>
                                <strong style="color:#fff; font-size:0.8rem">@${safeDisplayActor}</strong>
                                <p style="margin:0; font-size:0.75rem; color:#aaa">${n.action_type === 'FOLLOW' ? 'novo seguidor!' : 'atividade recente.'}</p>
                            </div>
                        </div>
                     `
                }).join('')
            }

            rightHtml = `
                <div class="action-bar header-owner-actions">
                    <button type="button" id="btnShareProfile" class="icon-btn header-desktop-only" title="Copiar Link Público" aria-label="Copiar Link Público">
                        <i class="fa-solid fa-link"></i>
                    </button>

                    <button type="button" data-notif-trigger="true" title="Notificações" aria-label="Notificações" class="icon-btn notif-bell-btn">
                        <i class="fa-solid fa-bell"></i>
                        ${notifBadge}
                    </button>
                </div>

                <img src="${finalAvatar}" class="header-avatar-img" alt="${safeDisplayNick}">

                <div class="header-desktop-only user-dropdown-wrap">
                    <span class="user-name" id="userDropdownTrigger">${safeDisplayNickUpper} <i class="fa-solid fa-caret-down" style="font-size:0.7rem; color:#666; margin-left:3px"></i></span>
                    <div id="userDropdown" class="hidden glass-panel user-dropdown-menu">
                        <div class="user-dropdown-item" data-action="edit-profile">
                            <i class="fa-solid fa-user-pen" style="width:16px"></i> Editar Perfil
                        </div>
                        <div class="user-dropdown-item menu-item-feedback" data-action="open-feedback">
                            <i class="fa-solid fa-comment-dots" style="width:16px; color:var(--primary)"></i> Enviar Feedback
                        </div>
                        <div class="user-dropdown-item is-danger" data-action="logout">
                            <i class="fa-solid fa-power-off" style="width:16px"></i> Sair
                        </div>
                    </div>
                </div>

                <button type="button" id="btnMobileMenuToggle" class="icon-btn header-mobile-only mobile-menu-toggle-btn" aria-label="Menu do usuário">
                    <i class="fa-solid fa-bars"></i>
                </button>
            `

            floatingRoot.innerHTML = `
                <div id="mobileMenu" class="${mobileMenuClass}">
                    <div class="mobile-menu-item" data-action="share-profile">
                        <i class="fa-solid fa-link" style="width:18px; color:var(--secondary)"></i> Link Público
                    </div>
                    <div class="mobile-menu-item" data-notif-trigger="true" title="Notificações">
                        <i class="fa-solid fa-bell" style="width:18px; color:var(--warning)"></i> Notificações
                        ${unreadCount > 0 ? `<span class="mobile-menu-badge">${unreadCount}</span>` : ''}
                    </div>
                    <div class="mobile-menu-divider"></div>
                    <div class="mobile-menu-item" data-action="edit-profile">
                        <i class="fa-solid fa-user-pen" style="width:18px"></i> Editar Perfil
                    </div>
                    <div class="mobile-menu-item menu-item-feedback" data-action="open-feedback">
                        <i class="fa-solid fa-comment-dots" style="width:18px; color:var(--primary)"></i> Enviar Feedback
                    </div>
                    <div class="mobile-menu-item is-danger" data-action="logout">
                        <i class="fa-solid fa-power-off" style="width:18px"></i> Sair
                    </div>
                </div>

                <div id="notifPanel" class="${panelClass}">
                    <div class="notif-panel-header">
                        <span>NOTIFICAÇÕES</span>
                        <button type="button" id="btnCloseNotifPanel" class="notif-close-btn" aria-label="Fechar notificações">
                            <i class="fa-solid fa-xmark"></i>
                        </button>
                    </div>
                    <div class="notif-panel-body">
                        ${notifList}
                    </div>
                </div>
            `
        }
    } else {
        // GUEST
        if (DOM.userAvatar) DOM.userAvatar.style.display = 'none'
        rightHtml = '<button type="button" onclick="window.handleLoginRequest()" class="btn-primary header-login-btn"><i class="fa-brands fa-google"></i> ENTRAR</button>'
    }

    if (DOM.authActions) DOM.authActions.innerHTML = rightHtml

    // Attach Listeners for Header & Floating Panels
    if (!isShared && currentUser) {
        const copyShareLink = () => {
            const url = `${window.location.origin}${window.location.pathname}?u=${encodeURIComponent(state.sharedProfileName || '')}`
            navigator.clipboard.writeText(url).then(() => showToast('Link do perfil copiado!', 'success'))
        }

        const btnLink = document.getElementById('btnShareProfile')
        if (btnLink) btnLink.addEventListener('click', copyShareLink)

        const notifBellBtn = DOM.authActions?.querySelector('button[data-notif-trigger="true"]')
        if (notifBellBtn) {
            notifBellBtn.addEventListener('click', (event) => {
                event.stopPropagation()
                document.getElementById('mobileMenu')?.classList.add('hidden')
                document.getElementById('userDropdown')?.classList.add('hidden')
                window.openNotifications?.()
            })
        }

        const userDropdownTrigger = document.getElementById('userDropdownTrigger')
        if (userDropdownTrigger) {
            userDropdownTrigger.addEventListener('click', (event) => {
                event.stopPropagation()
                document.getElementById('userDropdown')?.classList.toggle('hidden')
            })
        }

        const mobileMenuToggleBtn = document.getElementById('btnMobileMenuToggle')
        if (mobileMenuToggleBtn) {
            mobileMenuToggleBtn.addEventListener('click', (event) => {
                event.stopPropagation()
                if (appStore.get().isNotificationsOpen) {
                    appStore.setState({ isNotificationsOpen: false })
                }
                const menu = document.getElementById('mobileMenu')
                if (menu) menu.classList.toggle('hidden')
            })
        }

        const wireMenuActions = (container) => {
            if (!container) return
            container.querySelectorAll('[data-action="share-profile"]').forEach(el => {
                el.addEventListener('click', (event) => {
                    event.stopPropagation()
                    document.getElementById('mobileMenu')?.classList.add('hidden')
                    copyShareLink()
                })
            })
            container.querySelectorAll('[data-action="edit-profile"]').forEach(el => {
                el.addEventListener('click', (event) => {
                    event.stopPropagation()
                    document.getElementById('mobileMenu')?.classList.add('hidden')
                    document.getElementById('userDropdown')?.classList.add('hidden')
                    window.handleEditProfile?.()
                })
            })
            container.querySelectorAll('[data-action="open-feedback"]').forEach(el => {
                el.addEventListener('click', (event) => {
                    event.stopPropagation()
                    document.getElementById('mobileMenu')?.classList.add('hidden')
                    document.getElementById('userDropdown')?.classList.add('hidden')
                    openFeedbackModal()
                })
            })
            container.querySelectorAll('[data-action="logout"]').forEach(el => {
                el.addEventListener('click', (event) => {
                    event.stopPropagation()
                    document.getElementById('mobileMenu')?.classList.add('hidden')
                    document.getElementById('userDropdown')?.classList.add('hidden')
                    window.handleLogout?.()
                })
            })
        }

        wireMenuActions(DOM.authActions)
        wireMenuActions(floatingRoot)

        const mobileNotifTrigger = floatingRoot.querySelector('#mobileMenu [data-notif-trigger="true"]')
        if (mobileNotifTrigger) {
            mobileNotifTrigger.addEventListener('click', (event) => {
                event.stopPropagation()
                document.getElementById('mobileMenu')?.classList.add('hidden')
                window.openNotifications?.()
            })
        }

        const closeNotifBtn = document.getElementById('btnCloseNotifPanel')
        if (closeNotifBtn) {
            closeNotifBtn.addEventListener('click', (event) => {
                event.stopPropagation()
                window.openNotifications?.()
            })
        }

        const notifPanel = document.getElementById('notifPanel')
        if (notifPanel) {
            notifPanel.querySelectorAll('.notif-item').forEach(item => {
                item.addEventListener('click', (event) => {
                    event.stopPropagation()
                    window.handleNotificationClick(
                        item.dataset.notifId,
                        item.dataset.actionType,
                        item.dataset.actorNickname || '',
                        item.dataset.relatedId || null
                    )
                })
            })
        }
    }
}

// --- RENDER MODAL DE SEGUIDORES ---
export const renderUserList = (profiles, followingIds, currentUserId) => {
    const DOM = getDOM()
    if (!DOM.networkList) return
    DOM.networkList.innerHTML = ''

    if (!profiles || profiles.length === 0) {
        DOM.networkList.innerHTML = '<div style="text-align:center; padding:20px; color:#666;">Ninguém aqui ainda.</div>'
        return
    }

    profiles.forEach(p => {
        const isMe = p.id === currentUserId
        const isFollowing = followingIds.includes(p.id)
        const rawNick = p.nickname || 'usuario'
        const safeNick = escapeHtml(rawNick)
        const fallbackAvatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(rawNick)}&background=random`
        const safeAvatar = escapeHtml(sanitizeUrl(p.avatar_url, fallbackAvatar))

        const item = document.createElement('div')
        item.style.cssText = 'display:flex; justify-content:space-between; align-items:center; padding:10px 0; border-bottom:1px solid rgba(255,255,255,0.05)'

        const profileBox = document.createElement('div')
        profileBox.style.cssText = 'display:flex; gap:10px; align-items:center; cursor:pointer;'
        profileBox.dataset.nickname = rawNick
        profileBox.innerHTML = `
            <img src="${safeAvatar}" style="width:35px; height:35px; border-radius:50%; object-fit:cover;">
            <span style="color:white; font-weight:bold; font-size:0.9rem;">@${safeNick}</span>
        `
        profileBox.addEventListener('click', () => {
            window.location.href = `?u=${encodeURIComponent(profileBox.dataset.nickname || '')}`
        })

        const actionBox = document.createElement('div')
        if (!isMe && currentUserId) {
            const followBtn = document.createElement('button')
            followBtn.className = 'btn-small'
            followBtn.style.cssText = isFollowing
                ? 'border-color:var(--danger); color:var(--danger); font-size:0.65rem;'
                : 'border-color:var(--primary); color:var(--primary); font-size:0.65rem;'
            followBtn.textContent = isFollowing ? 'Deixar de Seguir' : 'Seguir'
            followBtn.addEventListener('click', () => window.handleListFollow(p.id, followBtn))
            actionBox.appendChild(followBtn)
        }

        item.appendChild(profileBox)
        item.appendChild(actionBox)
        DOM.networkList.appendChild(item)
    })
}

const renderFeed = (feedItems, userLikes = []) => {
    const DOM = getDOM()
    DOM.grid.innerHTML = ''

    if (!feedItems || feedItems.length === 0) {
        DOM.grid.innerHTML = '<div class="empty-state" style="grid-column: 1/-1; text-align: center; padding: 60px; color: var(--text-muted);"><i class="fa-solid fa-satellite-dish fa-3x" style="margin-bottom: 20px; opacity: 0.3;"></i><p>O silêncio reina no éter...</p></div>'
        return
    }

    const feedContainer = document.createElement('div')
    feedContainer.className = 'feed-container'
    feedContainer.style.gridColumn = '1 / -1'

    feedItems.forEach(item => {
        const date = new Date(item.created_at).toLocaleDateString('pt-BR')
        let icon = 'fa-gamepad'; let color = 'var(--text-muted)'; let text = 'interagiu com'
        switch (item.action_type) {
            case 'PLATINUM': icon = 'fa-trophy'; color = 'var(--gold)'; text = 'PLATINOU'; break
            case 'COMPLETED': icon = 'fa-check-circle'; color = 'var(--success)'; text = 'ZEROU'; break
            case 'ADDED': icon = 'fa-plus-circle'; color = 'var(--primary)'; text = 'ADICIONOU'; break
            case 'WISHLIST': icon = 'fa-star'; color = 'var(--warning)'; text = 'DESEJA'; break
        }

        const isLiked = userLikes.includes(item.id)
        const heartClass = isLiked ? 'fa-solid fa-heart' : 'fa-regular fa-heart'
        const likeBtnColor = isLiked ? 'var(--danger)' : '#666'
        const likeBtnClass = isLiked ? 'liked' : ''

        const card = document.createElement('div')
        card.className = 'feed-card glass-panel'

        // Header
        const header = document.createElement('div')
        header.className = 'feed-header'

        const userDiv = document.createElement('div')
        userDiv.className = 'feed-user'

        const rawFeedNick = String(item.user_nickname || 'Gamer')
        const avatar = document.createElement('img')
        avatar.className = 'feed-avatar'
        avatar.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(rawFeedNick)}&background=random`
        avatar.style.cursor = 'pointer'
        avatar.onclick = () => window.location.href = `?u=${encodeURIComponent(rawFeedNick)}`
        avatar.title = 'Ver Perfil'

        const infoDiv = document.createElement('div')
        const nickSpan = document.createElement('span')
        nickSpan.className = 'feed-nick'
        nickSpan.textContent = `@${rawFeedNick}`
        nickSpan.onclick = () => window.location.href = `?u=${encodeURIComponent(rawFeedNick)}`

        const dateSpan = document.createElement('span')
        dateSpan.className = 'feed-date'
        dateSpan.textContent = date

        infoDiv.appendChild(nickSpan)
        infoDiv.appendChild(dateSpan)
        userDiv.appendChild(avatar)
        userDiv.appendChild(infoDiv)

        const badge = document.createElement('div')
        badge.className = 'feed-badge'
        badge.style.color = color
        badge.style.borderColor = color

        const badgeIcon = document.createElement('i')
        badgeIcon.className = `fa-solid ${icon}`
        badge.appendChild(badgeIcon)
        badge.appendChild(document.createTextNode(' ' + text))

        header.appendChild(userDiv)
        header.appendChild(badge)

        // Content
        const content = document.createElement('div')
        content.className = 'feed-content'

        const feedImg = document.createElement('div')
        feedImg.className = 'feed-img'
        const safeFeedImg = sanitizeUrl(item.game_image)
        feedImg.style.backgroundImage = safeFeedImg ? `url('${safeFeedImg.replace(/'/g, '\\\'')}')` : 'none'

        const feedInfo = document.createElement('div')
        feedInfo.className = 'feed-info'
        feedInfo.style.flex = '1'

        // Defensive parsing for game_title (sometimes comes as JSON from DB trigger)
        let gameTitle = item.game_title || 'Jogo sem título'
        if (typeof gameTitle === 'string' && gameTitle.trim().startsWith('{')) {
            try {
                const parsed = JSON.parse(gameTitle)
                gameTitle = parsed.title || parsed.name || 'Jogo sem título'
            } catch {
                console.warn('Failed to parse game_title JSON:', gameTitle)
                // Keep original if parse fails
            }
        }

        const h3 = document.createElement('h3')
        h3.textContent = gameTitle

        const platformBadge = document.createElement('span')
        platformBadge.className = 'badge'
        platformBadge.style.marginTop = '5px'
        platformBadge.style.display = 'inline-block'
        platformBadge.textContent = item.platform || 'Game'

        feedInfo.appendChild(h3)
        feedInfo.appendChild(platformBadge)

        const actions = document.createElement('div')
        actions.className = 'feed-actions'
        actions.style.cssText = 'display:flex; align-items:flex-end; gap:10px;'

        const likeBtn = document.createElement('button')
        likeBtn.className = `btn-like ${likeBtnClass}`
        likeBtn.onclick = () => window.handleLike(likeBtn, item.id)
        likeBtn.style.cssText = `background:none; border:none; color:${likeBtnColor}; cursor:pointer; font-size:1.2rem; display:flex; align-items:center; gap:5px; transition:0.2s`

        const likeIcon = document.createElement('i')
        likeIcon.className = heartClass

        const likeCount = document.createElement('span')
        likeCount.style.fontSize = '0.9rem'
        likeCount.textContent = item.likes_count || 0

        likeBtn.appendChild(likeIcon)
        likeBtn.appendChild(likeCount)
        actions.appendChild(likeBtn)

        content.appendChild(feedImg)
        content.appendChild(feedInfo)
        content.appendChild(actions)

        card.appendChild(header)
        card.appendChild(content)
        feedContainer.appendChild(card)
    })
    DOM.grid.appendChild(feedContainer)
}



const renderGrid = (visibleGames, isShared, totalCount = 0) => {
    const DOM = getDOM()
    if (!DOM.grid) return
    DOM.grid.innerHTML = ''

    if (visibleGames.length === 0) {
        DOM.grid.innerHTML = '<div style="grid-column:1/-1; text-align:center; padding:60px; color:var(--text-muted);"><i class="fa-solid fa-ghost fa-3x" style="margin-bottom:20px; opacity:0.3;"></i><p>Nenhum jogo encontrado nesta seção.</p></div>'
        return
    }

    const fragment = document.createDocumentFragment()

    visibleGames.forEach(game => {
        const card = document.createElement('div')
        card.className = 'game-card'
        card.onclick = () => openGameDetails(game, isShared)
        card.onmouseenter = () => {
            const bgLayer = document.getElementById('dynamic-bg-layer')
            if (bgLayer && game.image_url) {
                bgLayer.style.backgroundImage = `url('${game.image_url}')`
                bgLayer.classList.add('active')
            }
        }
        card.onmouseleave = () => {
            const bgLayer = document.getElementById('dynamic-bg-layer')
            if (bgLayer) bgLayer.classList.remove('active')
        }

        const badgeClass = getBadgeClass(game.status)
        const bgImage = game.image_url || DEFAULT_GAME_COVER_DATA_URI

        // Image Wrapper
        const imgWrapper = document.createElement('div')
        imgWrapper.className = 'card-img-wrapper'

        const img = document.createElement('div')
        img.className = 'card-img'
        img.style.backgroundImage = `url('${bgImage}')`

        const overlay = document.createElement('div')
        overlay.className = 'card-overlay'

        imgWrapper.appendChild(img)
        imgWrapper.appendChild(overlay)

        if (game.tags && Array.isArray(game.tags) && game.tags.length > 0) {
            // 1. EXTRACT HLTB DATA & FILTER TAGS (Parser Unificado Case-Insensitive)
            const { hltb, visibleTags } = parseCardHLTBAndVisibleTags(game.tags)

            // 2. RENDER HLTB RIBBON (Bottom of image)
            if (hltb.main > 0 || hltb.extras > 0 || hltb.comp > 0) {
                const hltbOverlay = document.createElement('div')
                hltbOverlay.className = 'hltb-info-overlay'

                let hltbHtml = ''
                if (hltb.main > 0) hltbHtml += `<div class="hltb-metric" title="Main Story"><i class="fa-solid fa-clock"></i> ${escapeHtml(hltb.main)}h</div>`
                if (hltb.extras > 0) hltbHtml += `<div class="hltb-metric" title="Main + Extras"><i class="fa-solid fa-plus"></i> ${escapeHtml(hltb.extras)}h</div>`
                if (hltb.comp > 0) hltbHtml += `<div class="hltb-metric" title="Completionist"><i class="fa-solid fa-trophy"></i> ${escapeHtml(hltb.comp)}h</div>`

                hltbOverlay.innerHTML = hltbHtml
                imgWrapper.appendChild(hltbOverlay)
            }

            // 3. RENDER REMAINING TAGS (Now horizontal in CSS)
            if (visibleTags.length > 0) {
                const tagsDiv = document.createElement('div')
                tagsDiv.className = 'card-tags'
                visibleTags.forEach(tag => {
                    const tagSpan = document.createElement('span')
                    tagSpan.className = `mini-tag ${tag.toLowerCase()}`
                    tagSpan.textContent = tag
                    tagsDiv.appendChild(tagSpan)
                })
                imgWrapper.appendChild(tagsDiv)
            }
        }

        // Metacritic Badge (Top Left)
        if (game.metacritic && game.metacritic > 0) {
            const mcBadge = document.createElement('div')
            mcBadge.className = 'metacritic-badge'

            // Color coding
            let mcColor = '#ef4444' // red for < 50
            if (game.metacritic >= 75) mcColor = '#22c55e' // green
            else if (game.metacritic >= 50) mcColor = '#eab308' // yellow

            mcBadge.style.cssText = `
                position: absolute;
                top: 10px;
                left: 10px;
                background: ${mcColor};
                color: #000;
                font-weight: bold;
                font-size: 0.7rem;
                padding: 4px 8px;
                border-radius: 4px;
                font-family: var(--font-num);
                box-shadow: 0 2px 8px rgba(0,0,0,0.4);
                z-index: 2;
            `
            mcBadge.textContent = game.metacritic
            mcBadge.title = `Metacritic: ${game.metacritic}/100`
            imgWrapper.appendChild(mcBadge)
        }

        // --- DEAL BADGE (New) ---
        if (game.status === 'Desejado' && game.latest_deal) {
            const dealBadge = document.createElement('div')
            dealBadge.className = 'deal-badge'
            dealBadge.innerHTML = `<i class="fa-solid fa-tags"></i> ${escapeHtml(game.latest_deal.savings)}% OFF`
            dealBadge.style.cssText = `
                position: absolute; top: 10px; right: 10px;
                background: var(--primary); color: white;
                font-weight: bold; font-size: 0.7rem;
                padding: 4px 8px; border-radius: 4px;
                font-family: var(--font-num);
                box-shadow: 0 0 10px var(--primary-glow);
                z-index: 2; animation: pulse 2s infinite;
            `
            imgWrapper.appendChild(dealBadge)
        }

        // Card Body
        const body = document.createElement('div')
        body.className = 'card-body'

        const platform = document.createElement('span')
        platform.className = 'card-platform'
        platform.textContent = game.platform || 'Outros'

        const title = document.createElement('h3')
        title.className = 'card-title'
        if (game.status === 'Desejado') {
            const icon = document.createElement('i')
            icon.className = 'fa-solid fa-star'
            icon.style.color = 'var(--warning)'
            icon.style.marginRight = '5px'
            title.appendChild(icon)
        }
        title.appendChild(document.createTextNode(game.title))

        const footer = document.createElement('div')
        footer.className = 'card-footer'

        const priceTag = document.createElement('div')
        priceTag.className = 'price-tag'

        let priceDisplay = null
        if (!isShared) {
            if (game.status === 'Vendido') {
                const profit = (game.price_sold || 0) - (game.price_paid || 0)
                const colorClass = profit >= 0 ? 'text-green' : 'text-danger'
                const span = document.createElement('span')
                span.className = colorClass
                span.style.fontWeight = 'bold'
                span.textContent = `${profit >= 0 ? '+' : ''} ${formatMoney(profit).replace('R$', '').trim()}`
                priceTag.appendChild(span)
                priceDisplay = true
            } else if (game.status === 'À venda') {
                const span = document.createElement('span')
                span.className = 'text-green'
                span.textContent = formatMoney(game.price_sold)
                priceTag.appendChild(span)
                priceDisplay = true
            } else if (game.status === 'Desejado' && game.latest_deal) {
                // Wishlist with Deal Found
                const span = document.createElement('span')
                span.className = 'text-green'
                span.style.fontWeight = 'bold'
                span.innerHTML = `${formatMoney(game.latest_deal.price)} <small style='text-decoration:line-through; color:#666; font-size:0.7em'>${formatMoney(game.latest_deal.retailPrice)}</small>`
                priceTag.appendChild(span)
                priceDisplay = true
            } else if (game.status === 'Desejado') {
                // Wishlist Target Price
                const span = document.createElement('span')
                span.style.color = '#666'
                span.style.fontSize = '0.8em'
                span.innerHTML = `Alvo: ${formatMoney(game.price_paid)}`
                priceTag.appendChild(span)
                priceDisplay = true
            } else {
                priceTag.textContent = formatMoney(game.price_paid)
                priceDisplay = true
            }
        } else {
            if (game.status === 'À venda') {
                const span = document.createElement('span')
                span.className = 'text-green'
                span.style.fontWeight = 'bold'
                span.textContent = formatMoney(game.price_sold)
                priceTag.appendChild(span)
                priceDisplay = true
            }
        }

        if (!priceDisplay) priceTag.style.display = 'none'

        const badge = document.createElement('span')
        badge.className = `badge ${badgeClass}`
        badge.textContent = game.status

        footer.appendChild(priceTag)
        footer.appendChild(badge)

        body.appendChild(platform)
        body.appendChild(title)
        body.appendChild(footer)

        card.appendChild(imgWrapper)
        card.appendChild(body)
        fragment.appendChild(card)
    })

    DOM.grid.appendChild(fragment)

    // Manual Load More Button Logic (Client-Side)
    // We rely on the totalCount passed from renderApp
    const currentItems = visibleGames.length

    // Only show "Load More" if we are viewing less than what is available
    if (currentItems < totalCount) {
        const btnDiv = document.createElement('div')
        btnDiv.style.gridColumn = '1 / -1'
        btnDiv.style.textAlign = 'center'
        btnDiv.style.padding = '30px'
        // Cleaned up styles - should be in CSS but at least less inline noise
        btnDiv.innerHTML = `<button id="btnLoadMore" class="btn-primary" style="padding:10px 40px; border-radius:30px; font-weight:bold;" onclick="window.loadMoreGames()">CARREGAR MAIS JOGOS (${currentItems} / ${totalCount})</button>`
        DOM.grid.appendChild(btnDiv)
    } else if (currentItems > 0 && totalCount > 0) {
        const endMsg = document.createElement('div')
        endMsg.style.gridColumn = '1 / -1'
        endMsg.style.padding = '40px'
        endMsg.style.textAlign = 'center'
        endMsg.style.color = '#666'
        endMsg.style.fontStyle = 'italic'
        endMsg.textContent = 'Coleção Completa.'
        DOM.grid.appendChild(endMsg)
    }
}

export const openGameDetails = async (game, isShared) => {
    const modal = document.getElementById('gameDetailModal')
    if (!modal) return
    const reqToken = detailRequestGuard.next()
    document.getElementById('detailTitle').innerText = game.title.toUpperCase()
    document.getElementById('detailHero').style.backgroundImage = `url('${game.image_url || DEFAULT_GAME_COVER_DATA_URI}')`
    document.getElementById('detailPlatform').innerText = game.platform
    const badge = document.getElementById('detailStatusBadge')
    badge.innerText = game.status
    badge.className = `badge ${getBadgeClass(game.status)}`

    const priceEl = document.getElementById('detailPrice')
    const priceLabel = document.getElementById('detailPriceLabel')
    if (game.status === 'Desejado') {
        priceLabel.innerText = 'PREÇO ALVO'
        priceEl.style.color = 'var(--text-muted)'
        if (isShared) {
            priceEl.innerText = '---'
        } else {
            const targetPrice = Number(game.price_paid) || 0
            const displayPrice = formatMoney(targetPrice)
            priceEl.innerHTML = `<span id="btnEditTargetPrice" data-game-id="${escapeHtml(game.id)}" style="cursor:pointer; display:inline-flex; align-items:center; gap:8px;" title="Editar Preço Alvo">
                ${escapeHtml(displayPrice)} <i class="fa-solid fa-pen" style="font-size:0.8rem; color:var(--primary); opacity:0.7;"></i>
            </span>`
            const editPriceBtn = priceEl.querySelector('#btnEditTargetPrice')
            if (editPriceBtn) {
                editPriceBtn.addEventListener('click', () => window.editTargetPrice(game.id, targetPrice))
            }
            if (game.latest_deal) {
                const dealInfo = document.createElement('div')
                dealInfo.innerHTML = `<br><span style="color:var(--primary); font-weight:bold; font-size:1.2rem">OFERTA: ${formatMoney(game.latest_deal.price)}</span>`
                priceEl.appendChild(dealInfo)
            }
        }
    } else {
        if (game.status === 'À venda') {
            priceLabel.innerText = 'VALOR DE VENDA'
            priceEl.style.color = 'var(--success)'
        } else {
            priceLabel.innerText = 'VALOR PAGO'
            priceEl.style.color = 'var(--success)'
        }

        if (isShared && game.status !== 'À venda') {
            priceEl.innerText = '---'
        } else {
            const valor = (game.status === 'À venda' || game.status === 'Vendido') ? game.price_sold : game.price_paid
            priceEl.innerText = formatMoney(valor || 0)
        }
    }

    const statsContainer = modal.querySelector('.modal-content > div > div:nth-child(2)')
    let tagsContainer = document.getElementById('detailTagsContainer')
    if (!tagsContainer) {
        tagsContainer = document.createElement('div')
        tagsContainer.id = 'detailTagsContainer'
        tagsContainer.style.marginTop = '15px'
        statsContainer.appendChild(tagsContainer)
    }
    tagsContainer.innerHTML = ''
    if (game.tags && Array.isArray(game.tags) && game.tags.length > 0) {
        const headerDiv = document.createElement('div')
        headerDiv.style.cssText = 'display:flex; justify-content:space-between; align-items:center; margin-bottom:5px'

        const label = document.createElement('span')
        label.style.cssText = 'display:block; font-size:0.75rem; color:#888;'
        label.textContent = 'DETALHES'

        tagsContainer.appendChild(headerDiv)

        const list = document.createElement('div')
        list.className = 'detail-tags-list'
        list.style.display = 'flex'
        list.style.flexWrap = 'wrap'
        list.style.gap = '8px'

        const hltbList = document.createElement('div')
        hltbList.style.display = 'flex'
        hltbList.style.flexWrap = 'wrap'
        hltbList.style.gap = '8px'
        hltbList.style.marginTop = '15px'
        hltbList.style.borderTop = '1px solid rgba(255,255,255,0.05)'
        hltbList.style.paddingTop = '15px'

        game.tags.forEach(tag => {
            if (tag.startsWith('Time:')) return // Filtra a tag duplicada legada

            const tagSpan = document.createElement('span')
            tagSpan.className = 'detail-tag'
            tagSpan.style.cssText = 'padding: 4px 10px; border-radius: 6px; font-size: 0.8rem; border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.03); display: flex; align-items: center;'

            const lowTag = tag.toLowerCase()
            if (lowTag.startsWith('hltb:main:')) {
                const hours = escapeHtml(`${tag.slice('hltb:main:'.length).replace(/h$/i, '').trim()}h`)
                tagSpan.innerHTML = `<i class="fa-solid fa-clock" style="color:#a78bfa; margin-right:6px;"></i> História: <strong>${hours}</strong>`
                tagSpan.style.background = 'rgba(167, 139, 250, 0.1)'
                tagSpan.style.borderColor = 'rgba(167, 139, 250, 0.3)'
                hltbList.appendChild(tagSpan)
            } else if (lowTag.startsWith('hltb:extras:') || lowTag.startsWith('hltb:extra:')) {
                const prefixLen = lowTag.startsWith('hltb:extras:') ? 'hltb:extras:'.length : 'hltb:extra:'.length
                const hours = escapeHtml(`${tag.slice(prefixLen).replace(/h$/i, '').trim()}h`)
                tagSpan.innerHTML = `<i class="fa-solid fa-layer-group" style="color:#0ea5e9; margin-right:6px;"></i> +Extras: <strong>${hours}</strong>`
                tagSpan.style.background = 'rgba(14, 165, 233, 0.1)'
                tagSpan.style.borderColor = 'rgba(14, 165, 233, 0.3)'
                hltbList.appendChild(tagSpan)
            } else if (lowTag.startsWith('hltb:100:') || lowTag.startsWith('hltb:comp:')) {
                const prefixLen = lowTag.startsWith('hltb:100:') ? 'hltb:100:'.length : 'hltb:comp:'.length
                const hours = escapeHtml(`${tag.slice(prefixLen).replace(/h$/i, '').trim()}h`)
                tagSpan.innerHTML = `<i class="fa-solid fa-trophy" style="color:#eab308; margin-right:6px;"></i> 100%: <strong>${hours}</strong>`
                tagSpan.style.background = 'rgba(234, 179, 8, 0.1)'
                tagSpan.style.borderColor = 'rgba(234, 179, 8, 0.3)'
                hltbList.appendChild(tagSpan)
            } else if (lowTag.startsWith('hltb:')) {
                return
            } else if (tag.startsWith('Genre:')) {
                tagSpan.textContent = tag.replace('Genre:', '')
                tagSpan.style.background = 'rgba(255,255,255,0.08)'
                tagSpan.style.color = '#fff'
                list.appendChild(tagSpan)
            } else if (tag.startsWith('Sub:')) {
                tagSpan.textContent = tag.replace('Sub:', '')
                tagSpan.style.color = '#999'
                tagSpan.style.borderStyle = 'dashed'
                list.appendChild(tagSpan)
            } else {
                tagSpan.textContent = tag
                list.appendChild(tagSpan)
            }
        })

        tagsContainer.appendChild(list)
        if (hltbList.children.length > 0) {
            tagsContainer.appendChild(hltbList)
        }

        const btnEditHLTB = document.createElement('button')
        btnEditHLTB.innerHTML = '<i class="fa-solid fa-pen"></i> Editar HLTB'
        btnEditHLTB.className = 'btn-small'
        btnEditHLTB.style.cssText = 'width: 100%; margin-top: 20px; font-size: 0.85rem; padding: 10px; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); color: #fff; cursor: pointer; border-radius: 8px; transition: 0.2s; font-weight: bold;'
        btnEditHLTB.onmouseover = () => btnEditHLTB.style.background = 'rgba(255,255,255,0.1)'
        btnEditHLTB.onmouseout = () => btnEditHLTB.style.background = 'rgba(255,255,255,0.05)'
        if (isShared) btnEditHLTB.style.display = 'none'
        btnEditHLTB.onclick = () => {
            if (typeof window.editHLTBForGame === 'function') {
                window.editHLTBForGame(game)
            } else {
                console.error('window.editHLTBForGame is NOT a function!', window.editHLTBForGame)
            }
        }

        tagsContainer.appendChild(btnEditHLTB)
    }

    const videoArea = document.getElementById('detailVideoArea')
    if (videoArea) videoArea.innerHTML = '<div style="padding:20px; text-align:center; color:#666">Carregando Media Center...</div>'

    const btnEdit = document.getElementById('btnEditFromDetail')
    if (isShared) { btnEdit.classList.add('hidden') }
    else { 
        btnEdit.classList.remove('hidden') 
        btnEdit.onclick = () => { 
            // Não fecha o modal principal para o vídeo continuar tocando
            window.editGame(game.id) 
            // Garante que o modal de edição fique por cima do modal principal (que tem z-index 3500)
            const editModal = document.getElementById('gameModal')
            if (editModal) editModal.style.zIndex = '3600'
        } 
    }

    modal.classList.remove('hidden')
    modalFocusManager.rememberAndFocus(modal, '#gameDetailModal .close-btn, .close-btn')

    const descEl = document.getElementById('detailDesc')
    const mcEl = document.getElementById('detailMetacritic')
    const linkEl = document.getElementById('detailLink')
    descEl.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> Buscando informações...'

    const details = await GameService.getGameDetails(game.title)
    if (!detailRequestGuard.isLatest(reqToken) || modal.classList.contains('hidden')) return

    if (details) {
        descEl.innerText = details.description_ptbr || details.description_raw || 'Sem descrição.'
        
        // OTIMIZAÇÃO: Tradução Assíncrona
        if (!details.description_ptbr && details.description_raw) {
            GameService.translateText(details.description_raw).then(txt => {
                if (!detailRequestGuard.isLatest(reqToken)) return
                if (descEl.innerText === details.description_raw) descEl.innerText = txt
                details.description_ptbr = txt
                const cacheKey = `details_v17_${game.title.toLowerCase().replace(/\s/g, '')}`
                CacheService.set(cacheKey, details, 1440)
            })
        }
        mcEl.innerText = details.metacritic ? `MC: ${details.metacritic}` : 'MC: N/A'
        mcEl.style.display = 'inline-block'
        const safeWebsite = sanitizeUrl(details.website)
        if (safeWebsite) { linkEl.href = safeWebsite; linkEl.classList.remove('hidden') } else { linkEl.classList.add('hidden') }

        if (videoArea) {
            const rawTrailerUrl = details.trailers && details.trailers.length > 0 ? details.trailers[0]?.data?.['480'] : null
            const safeTrailerUrl = sanitizeUrl(rawTrailerUrl)
            const hasTrailer = Boolean(safeTrailerUrl)
            videoArea.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:15px;">
                    <h4 style="color: white; font-family: var(--font-num); font-size: 0.9rem; margin:0;"><i class="fa-brands fa-youtube" style="color: #ff0000; margin-right: 8px;"></i> MEDIA CENTER</h4>
                </div>
                <div class="video-controls">
                    <button class="video-chip ${hasTrailer ? 'active' : ''}" data-video-type="TRAILER">TRAILER</button>
                    <button class="video-chip ${!hasTrailer ? 'active' : ''}" data-video-type="Gameplay">GAMEPLAY</button>
                    <button class="video-chip" data-video-type="Review">ANÁLISE</button>
                    <button class="video-chip" data-video-type="Soundtrack">SOUNDTRACK</button>
                </div>
                <div id="videoPlayerContainer">
                    <div class="video-wrapper">
                        <iframe id="videoFrame" src="${hasTrailer ? escapeHtml(safeTrailerUrl) : 'about:blank'}" frameborder="0" allowfullscreen></iframe>
                    </div>
                </div>
            `

            videoArea.querySelectorAll('.video-chip').forEach((chipBtn) => {
                chipBtn.addEventListener('click', () => {
                    const vType = chipBtn.dataset.videoType
                    window.updateVideoContext(vType, chipBtn, vType === 'TRAILER' ? safeTrailerUrl : 'QUERY')
                })
            })

            if (!hasTrailer) {
                // Trigger gameplay search if no trailer
                window.updateVideoContext('Gameplay', videoArea.querySelector('button:nth-child(2)'), null)
            }
        }
    } else {
        // Handle Error / Null Case — estado offline elegante com tokens Dark Gaming Premium
        descEl.innerHTML = '<span>Detalhes extras temporariamente indisponíveis. Os dados da sua coleção permanecem intactos no painel ao lado.</span>'
        if (videoArea) {
            videoArea.innerHTML = `
                <div class="detail-offline-card">
                    <i class="fa-solid fa-film"></i>
                    <strong>Media Center indisponível no momento</strong>
                    <p>Trailers e sinopse estendida dependem do proxy RAWG/YouTube ativo.</p>
                </div>
            `
        }
        mcEl.style.display = 'none'
        linkEl.classList.add('hidden')
    }
}

const getBadgeClass = (status) => {
    const map = { 'Vendido': 'bg-sold', 'Jogando': 'bg-playing', 'Platinado': 'bg-plat', 'Jogo Zerado': 'bg-plat', 'Backlog': 'bg-backlog', 'Desejado': 'bg-wishlist', 'À venda': 'bg-sold' }
    return map[status] || 'bg-backlog'
}

const renderKPIs = (allGames = [], isShared = false, currentFilter = 'collection', filteredGamesForTime = null) => {
    const DOM = getDOM()

    // --- TIME STATS RE-INTEGRATION (Público: Dono e Modo Visitante) ---
    const timeStatsContainer = document.getElementById('timeStatsContainer')
    if (timeStatsContainer) {
        const sourceForTime = filteredGamesForTime || allGames
        const { gamesWithData, mainHours, extraHours, compHours, playedHours } = computeHLTBTimeStats(sourceForTime)

        if (gamesWithData === 0) {
            timeStatsContainer.style.display = 'none'
            timeStatsContainer.innerHTML = ''
        } else {
            timeStatsContainer.style.display = ''
            timeStatsContainer.innerHTML = `
                <div class="time-stats-grid">
                    <div class="time-stat-item is-purple" title="Tempo estimado para finalizar apenas a campanha principal de todos os jogos na base">
                        <div class="time-stat-icon is-purple">
                            <i class="fa-solid fa-clock"></i>
                        </div>
                        <div class="time-stat-text">
                            <span class="time-stat-label is-purple">História Principal</span>
                            <strong class="time-stat-value">${mainHours}<span>h</span></strong>
                        </div>
                    </div>

                    <div class="time-stat-item is-blue" title="Tempo estimado com extras para todos os jogos">
                        <div class="time-stat-icon is-blue">
                            <i class="fa-solid fa-layer-group"></i>
                        </div>
                        <div class="time-stat-text">
                            <span class="time-stat-label is-blue">História + Extras</span>
                            <strong class="time-stat-value">${extraHours}<span>h</span></strong>
                        </div>
                    </div>

                    <div class="time-stat-item is-gold" title="Tempo estimado para completar 100% de todos os jogos">
                        <div class="time-stat-icon is-gold">
                            <i class="fa-solid fa-trophy"></i>
                        </div>
                        <div class="time-stat-text">
                            <span class="time-stat-label is-gold">Completista (100%)</span>
                            <strong class="time-stat-value">${compHours}<span>h</span></strong>
                        </div>
                    </div>

                    <div class="time-stat-item is-green" title="Estimativa de horas dos jogos já zerados ou jogando">
                        <div class="time-stat-icon is-green">
                            <i class="fa-solid fa-gamepad"></i>
                        </div>
                        <div class="time-stat-text">
                            <span class="time-stat-label is-green">Horas Jogadas</span>
                            <strong class="time-stat-value">${playedHours}<span>h</span></strong>
                        </div>
                    </div>
                </div>
            `
        }
    }

    if (!DOM.kpi) return
    const jogosNaBase = allGames.filter(g => g.status !== 'Desejado' && g.status !== 'Vendido')
    const jogosDesejados = allGames.filter(g => g.status === 'Desejado')
    const jogosAVenda = allGames.filter(g => g.status === 'À venda')
    const finalizados = jogosNaBase.filter(g => ['Jogo Zerado', 'Platinado'].includes(g.status)).length
    const totalBaseCount = jogosNaBase.length
    const taxaConclusao = totalBaseCount > 0 ? Math.round((finalizados / totalBaseCount) * 100) : 0

    const totalInvestido = calculateInvestment(jogosNaBase)

    // Calcula Retorno e Custo dos Vendidos para Lucro/Prejuízo
    const jogosVendidos = allGames.filter(g => g.status === 'Vendido')
    const totalRecuperado = jogosVendidos.reduce((acc, g) => acc + (Number(g.price_sold) || 0), 0)
    const custoVendidos = jogosVendidos.reduce((acc, g) => acc + (Number(g.price_paid) || 0), 0)
    const lucroReal = totalRecuperado - custoVendidos

    if (isShared) {
        const visibleTabCount = Array.isArray(filteredGamesForTime) ? filteredGamesForTime.length : totalBaseCount
        DOM.kpi.innerHTML = generateVisitorKPI(totalBaseCount, taxaConclusao, visibleTabCount)
    } else {
        if (currentFilter === 'wishlist') {
            const estimativa = jogosDesejados.reduce((acc, g) => acc + (Number(g.price_paid) || 0), 0)
            DOM.kpi.innerHTML = `<div class="kpi-card"><div><span class="kpi-label">Na Lista</span><div class="kpi-value" style="color:var(--warning)">${jogosDesejados.length}</div></div><i class="fa-solid fa-star fa-2x" style="opacity:0.2; color:var(--warning)"></i></div><div class="kpi-card"><div><span class="kpi-label">Custo Estimado</span><div class="kpi-value">${formatMoney(estimativa)}</div></div><i class="fa-solid fa-tag fa-2x" style="opacity:0.2;"></i></div><div class="kpi-card" style="opacity: 0.5"><div><span class="kpi-label">Saldo Atual</span><div class="kpi-value">${formatMoney(totalInvestido - totalRecuperado)}</div></div></div>`
        } else if (currentFilter === 'store') {
            const potencial = jogosAVenda.reduce((acc, g) => acc + (Number(g.price_sold) || 0), 0)
            DOM.kpi.innerHTML = `<div class="kpi-card"><div><span class="kpi-label">Itens à Venda</span><div class="kpi-value" style="color:var(--success)">${jogosAVenda.length}</div></div><i class="fa-solid fa-shop fa-2x" style="opacity:0.2; color:var(--success)"></i></div><div class="kpi-card"><div><span class="kpi-label">Receita Estimada</span><div class="kpi-value" style="color:var(--success)">${formatMoney(potencial)}</div></div><i class="fa-solid fa-sack-dollar fa-2x" style="opacity:0.2;"></i></div><div class="kpi-card" style="opacity: 0.5"><div><span class="kpi-label">Ticket Médio</span><div class="kpi-value">${jogosAVenda.length ? formatMoney(potencial / jogosAVenda.length) : 'R$ 0'}</div></div></div>`
        } else {
            DOM.kpi.innerHTML = generateOwnerKPI(formatMoney(totalInvestido - totalRecuperado), taxaConclusao, formatMoney(totalRecuperado), lucroReal)
        }
    }
}

const generateVisitorKPI = (total, taxa, visibleTabCount = total) => {
    const scopeNote = visibleTabCount !== total
        ? `<div style="font-size: 0.72rem; color: var(--text-muted); margin-top: 4px;">${visibleTabCount} exibidos nesta aba</div>`
        : ''
    return `
    <div class="kpi-card"><div><span class="kpi-label">Jogos na Base</span><div class="kpi-value">${total}</div>${scopeNote}</div><i class="fa-solid fa-layer-group fa-2x" style="opacity:0.2;"></i></div>
    <div class="kpi-card"><div style="width:100%"><span class="kpi-label">Conclusão da Base</span><div style="display:flex; justify-content:space-between; align-items:center"><div class="kpi-value" style="color:var(--success)">${taxa}%</div><i class="fa-solid fa-trophy fa-2x" style="opacity:0.2;"></i></div><div class="progress-container"><div class="progress-bar" style="width: ${taxa}%; background:var(--success)"></div></div></div></div>`
}

const generateOwnerKPI = (investLiq, taxa, recuperado, lucroReal) => {
    const lucroStr = lucroReal >= 0 ? `+${formatMoney(lucroReal)}` : `${formatMoney(lucroReal)}`
    const lucroColor = lucroReal >= 0 ? '#10b981' : '#ef4444'
    const lucroTitle = lucroReal >= 0 ? 'Lucro em Vendas' : 'Prejuízo em Vendas'

    return `
    <div class="kpi-card"><div><span class="kpi-label">Investimento Líquido</span><div class="kpi-value">${investLiq}</div></div><i class="fa-solid fa-wallet fa-2x" style="opacity:0.2; color:#FFD700"></i></div>
    <div class="kpi-card"><div style="width: 100%"><span class="kpi-label">Taxa de Conclusão</span><div style="display:flex; justify-content:space-between; align-items:baseline"><span class="kpi-value" style="color:var(--primary)">${taxa}%</span></div><div class="progress-container"><div class="progress-bar" style="width: ${taxa}%"></div></div></div></div>
    <div class="kpi-card">
        <div>
            <span class="kpi-label">Retorno Vendas</span>
            <div class="kpi-value" style="color:var(--success)">${recuperado}</div>
            <div style="font-size: 0.75rem; color: ${lucroColor}; margin-top: 4px; font-weight: bold;">
                <i class="fa-solid ${lucroReal >= 0 ? 'fa-arrow-trend-up' : 'fa-arrow-trend-down'}"></i> ${lucroStr} (${lucroTitle})
            </div>
        </div>
        <i class="fa-solid fa-hand-holding-dollar fa-2x" style="opacity:0.2; color:var(--success)"></i>
    </div>`
}

let chartInstance = null
let currentChartMode = null
const renderChart = (games, mode = 'platform', context = 'collection', allGames = []) => {
    const ctx = document.getElementById('collectionChart')
    if (!ctx) return
    if (!games || games.length === 0) {
        if (chartInstance) { chartInstance.destroy(); chartInstance = null; currentChartMode = null }
        return
    }
    if (chartInstance && currentChartMode !== mode) {
        chartInstance.destroy()
        chartInstance = null
    }

    // SIMPLE & DISTINCT - Maximum visual separation between all platforms
    const distinctColors = DISTINCT_COLORS

    // Center text plugin
    const centerTextPlugin = {
        id: 'centerText',
        beforeDraw: (chart) => {
            if (chart.config.type !== 'doughnut') return
            const { ctx, chartArea } = chart
            if (!chartArea) return

            const total = chart.data.datasets[0].data.reduce((a, b) => a + b, 0)

            // Calculate TRUE center of the doughnut (excluding legend)
            const centerX = (chartArea.left + chartArea.right) / 2
            const centerY = (chartArea.top + chartArea.bottom) / 2

            ctx.save()
            ctx.shadowColor = '#8b5cf6'
            ctx.shadowBlur = 15

            ctx.font = 'bold 2rem Orbitron'
            ctx.fillStyle = '#ffffff'
            ctx.textAlign = 'center'
            ctx.textBaseline = 'middle'
            ctx.fillText(total, centerX, centerY - 8)

            ctx.shadowBlur = 0
            ctx.font = '600 0.65rem Inter'
            ctx.fillStyle = '#8b5cf6'
            ctx.fillText('JOGOS', centerX, centerY + 18)

            ctx.restore()
        }
    }

    const config = {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 600, easing: 'easeOutQuart' },
        plugins: {
            legend: {
                position: 'right',
                labels: {
                    color: '#ccc',
                    usePointStyle: true,
                    pointStyle: 'circle',
                    font: { family: 'Inter', size: 11 },
                    padding: 10
                }
            },
            tooltip: {
                backgroundColor: 'rgba(10,10,15,0.95)',
                titleColor: '#fff',
                bodyColor: '#aaa',
                borderColor: 'rgba(139,92,246,0.5)',
                borderWidth: 1,
                padding: 12,
                cornerRadius: 6,
                callbacks: {
                    label: (ctx) => ` ${ctx.raw} jogos (${((ctx.raw / games.length) * 100).toFixed(1)}%)`
                }
            }
        }
    }

    if (mode === 'platform') {
        const platforms = {}
        games.forEach(g => platforms[g.platform] = (platforms[g.platform] || 0) + 1)

        const sorted = Object.entries(platforms).sort((a, b) => b[1] - a[1])
        const labels = sorted.map(([n]) => n)
        const data = sorted.map(([, c]) => c)
        const colors = labels.map((_, i) => distinctColors[i % distinctColors.length])

        if (chartInstance && currentChartMode === 'platform') {
            chartInstance.data.labels = labels
            chartInstance.data.datasets[0].data = data
            chartInstance.data.datasets[0].backgroundColor = colors
            chartInstance.update('none')
            return
        }

        currentChartMode = 'platform'
        chartInstance = new Chart(ctx, {
            type: 'doughnut',
            plugins: [centerTextPlugin],
            data: {
                labels,
                datasets: [{
                    data,
                    backgroundColor: colors,
                    borderColor: '#0a0a0f',
                    borderWidth: 2,
                    hoverOffset: 10
                }]
            },
            options: {
                ...config,
                cutout: '60%',
                onClick: (evt, el) => {
                    if (el.length > 0) appStore.setState({ activePlatform: labels[el[0].index], activeStatus: null, chartMode: 'platform' })
                }
            }
        })
    } else if (mode === 'status') {
        const statuses = {}
        games.forEach(g => statuses[g.status] = (statuses[g.status] || 0) + 1)

        // Sort by count
        const sortedStatuses = Object.entries(statuses).sort((a, b) => b[1] - a[1])
        const labels = sortedStatuses.map(([name]) => name)
        const data = sortedStatuses.map(([, count]) => count)
        const chartColors = getStatusChartColors(labels)

        if (chartInstance && currentChartMode === 'status') {
            chartInstance.data.labels = labels
            chartInstance.data.datasets[0].data = data
            chartInstance.data.datasets[0].backgroundColor = chartColors.map(c => c + 'cc')
            chartInstance.data.datasets[0].borderColor = chartColors
            chartInstance.update('none')
            return
        }

        currentChartMode = 'status'
        chartInstance = new Chart(ctx, {
            type: 'polarArea',
            data: {
                labels,
                datasets: [{
                    data,
                    backgroundColor: chartColors.map(c => c + 'cc'),
                    borderColor: chartColors,
                    borderWidth: 2
                }]
            },
            options: {
                ...config,
                scales: { r: { grid: { color: 'rgba(255,255,255,0.1)' }, ticks: { display: false } } },
                onClick: (evt, elements) => {
                    if (elements.length > 0) {
                        const index = elements[0].index
                        appStore.setState({ activeStatus: labels[index], activePlatform: null, chartMode: 'status' })
                    }
                }
            }
        })
    } else if (mode === 'dna') {
        const stats = { 'Acumulador': Math.min(allGames.length * 2, 100), 'Completista': 0, 'Investidor': 0, 'Diversificado': 0, 'Focado': 0 }
        const total = allGames.length || 1
        stats['Completista'] = Math.round((allGames.filter(g => ['Platinado', 'Jogo Zerado'].includes(g.status)).length / total) * 100)
        stats['Focado'] = Math.round((1 - (allGames.filter(g => g.status === 'Backlog').length / total)) * 100)
        stats['Investidor'] = Math.min((allGames.reduce((acc, g) => acc + (g.price_paid || 0), 0) / 2000) * 100, 100)
        stats['Diversificado'] = Math.min((new Set(allGames.map(g => g.platform)).size / 5) * 100, 100)

        if (chartInstance && currentChartMode === 'dna') {
            chartInstance.data.labels = Object.keys(stats)
            chartInstance.data.datasets[0].data = Object.values(stats)
            chartInstance.update('none')
            return
        }

        currentChartMode = 'dna'
        chartInstance = new Chart(ctx, {
            type: 'radar',
            data: {
                labels: Object.keys(stats),
                datasets: [{
                    label: 'Gamer DNA',
                    data: Object.values(stats),
                    backgroundColor: 'rgba(217, 70, 239, 0.2)',
                    borderColor: '#d946ef',
                    pointBackgroundColor: '#0ea5e9',
                    borderWidth: 2
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: {
                    r: {
                        angleLines: { color: 'rgba(255,255,255,0.1)' },
                        grid: { color: 'rgba(255,255,255,0.1)' },
                        pointLabels: { color: '#fff', font: { family: 'Orbitron', size: 10 } },
                        ticks: { display: false, backdropColor: 'transparent' },
                        suggestedMin: 0,
                        suggestedMax: 100
                    }
                },
                plugins: { legend: { display: false } }
            }
        })
    } else if (mode === 'cost') {
        if (appStore.get().isSharedMode) return
        const sorted = [...games].sort((a, b) => (context === 'store' ? b.price_sold - a.price_sold : b.price_paid - a.price_paid)).slice(0, 5)

        if (chartInstance && currentChartMode === 'cost') {
            chartInstance.data.labels = sorted.map(g => g.title.substring(0, 12) + '...')
            chartInstance.data.datasets[0].data = sorted.map(g => context === 'store' ? g.price_sold : g.price_paid)
            chartInstance.update('none')
            return
        }

        currentChartMode = 'cost'
        chartInstance = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: sorted.map(g => g.title.substring(0, 12) + '...'),
                datasets: [{
                    label: 'R$',
                    data: sorted.map(g => context === 'store' ? g.price_sold : g.price_paid),
                    backgroundColor: '#0ea5e9',
                    borderRadius: 4
                }]
            },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                scales: {
                    x: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#aaa' } },
                    y: { grid: { display: false }, ticks: { color: 'white' } }
                },
                plugins: { legend: { display: false } }
            }
        })
    }
}

export const showToast = (msg, type = 'success') => {
    const DOM = getDOM()
    if (!DOM.toast) return
    const safeType = ['success', 'info', 'error', 'warning'].includes(type) ? type : 'info'
    const iconName = safeType === 'success' ? 'circle-check' : (safeType === 'info' ? 'circle-info' : 'triangle-exclamation')
    const el = document.createElement('div')
    el.className = `toast ${safeType}`
    el.innerHTML = `<i class="fa-solid fa-${iconName}"></i> ${escapeHtml(msg)}`
    DOM.toast.appendChild(el)
    setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 300) }, 3000)
}

export const toggleModal = (show) => {
    const DOM = getDOM()
    if (!DOM.modal) return
    if (show) {
        DOM.modal.classList.remove('hidden')
        modalFocusManager.rememberAndFocus(DOM.modal, '#inputGameName, .close-btn')
    } else {
        DOM.modal.classList.add('hidden')
        modalFocusManager.restoreFocus(DOM.modal)
    }
}



export const exportData = async () => {
    const { games, allGamesStats, sharedProfileName } = appStore.get()
    const source = (allGamesStats && allGamesStats.length > 0) ? allGamesStats : (games || [])

    if (!source || source.length === 0) { showToast('Nada para exportar!', 'error'); return }

    showToast('Preparando exportação Excel...', 'info')

    try {
        await loadScriptOnce(PINNED_CDN_URLS.SHEETJS, () => typeof window.XLSX !== 'undefined')
        const XLSXLib = window.XLSX
        if (!XLSXLib?.utils) throw new Error('Biblioteca SheetJS indisponível.')

        // 1. Prepare Data Buckets
        const tabs = {
            'Coleção': [],
            'Desejados': [],
            'Loja': [],
            'Vendidos': []
        }

        // 2. Map Status to Tabs
        source.forEach(game => {
            // Flatten object for Excel
            const row = {
                Nome: game.title,
                Plataforma: game.platform,
                Status: game.status,
                'Preço Pago': game.price_paid || 0,
                'Preço Venda': game.price_sold || 0,
                'Imagem': game.image_url || ''
            }

            const s = game.status
            // Merged Backlog into Coleção as requested
            if (['Coleção', 'Jogando', 'Platinado', 'Jogo Zerado', 'Backlog'].includes(s)) {
                tabs['Coleção'].push(row)
            } else if (s === 'Desejado') {
                tabs['Desejados'].push(row)
            } else if (s === 'À venda') {
                tabs['Loja'].push(row)
            } else if (s === 'Vendido') {
                tabs['Vendidos'].push(row)
            } else {
                // Fallback
                tabs['Coleção'].push(row)
            }
        })

        // 3. Create Workbook
        const wb = XLSXLib.utils.book_new()

        Object.keys(tabs).forEach(tabName => {
            const data = tabs[tabName]
            // Sort by Name
            data.sort((a, b) => a.Nome.localeCompare(b.Nome))
            const ws = XLSXLib.utils.json_to_sheet(data)
            XLSXLib.utils.book_append_sheet(wb, ws, tabName)
        })

        // 4. Download
        XLSXLib.writeFile(wb, `GameVault_Colecao_${sharedProfileName || 'MyGames'}_${new Date().toISOString().slice(0, 10)}.xlsx`)
        showToast('Excel exportado com sucesso!')

    } catch (err) {
        console.error('Export Error:', err)
        showToast('Erro ao exportar Excel (verifique sua conexão).', 'error')
    }
}

// --- BLOCKCHAIN REMOVED ---



// --- MODIFIED GENERATE CARD ---





// --- INITIALIZATION ---
// Ensure Wallet updates on load if not called by renderApp
document.addEventListener('DOMContentLoaded', () => {
    setTimeout(() => {
        if (typeof updateWalletUI === 'function') updateWalletUI()
    }, 500)
})

// Helper for close button which might be outside React-like flow
const closeBtn = document.getElementById('closeExplorer')
if (closeBtn) {
    closeBtn.onclick = () => {
        document.getElementById('explorerModal').classList.add('hidden')
    }
}


// --- RECOMMENDATIONS ENGINE UI ---
export const renderRecommendations = async (allGames) => {
    let recSection = document.getElementById('recommendationsSection')

    if (!recSection) {
        recSection = document.createElement('div')
        recSection.id = 'recommendationsSection'
        recSection.className = 'recommendations-section glass-panel'
        recSection.style.marginTop = '4px'
        recSection.style.marginBottom = '16px'
        recSection.style.padding = '18px 20px'

        const gamesContainer = document.getElementById('gamesContainer')
        if (gamesContainer && gamesContainer.parentNode) {
            gamesContainer.parentNode.insertBefore(recSection, gamesContainer)
        }
    }

    recSection.style.display = 'block'
    const isRecCollapsed = recSection.classList.contains('is-collapsed')
    recSection.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; margin-bottom: ${isRecCollapsed ? '0' : '15px'};">
            <h3 style="margin:0; font-family: var(--font-display); color: var(--accent-violet); font-size: 1rem;">
                <i class="fa-solid fa-dna"></i> DESCOBERTA DNA
            </h3>
            <div style="display:flex; align-items:center; gap:8px;">
                <button type="button" id="btnToggleRecsSection" class="rec-toggle-btn" aria-expanded="${isRecCollapsed ? 'false' : 'true'}">
                    <i class="fa-solid fa-chevron-${isRecCollapsed ? 'down' : 'up'}"></i>
                    <span>${isRecCollapsed ? 'Expandir' : 'Recolher'}</span>
                </button>
                <button type="button" id="btnRefreshRecs" class="btn-small" style="background: var(--surface-2); border-color: var(--border-default); color: var(--text-secondary);">
                    <i class="fa-solid fa-arrows-rotate"></i> ATUALIZAR
                </button>
            </div>
        </div>
        <div class="recs-filters">
            <div class="rec-pill active" data-filter="top">Top Match</div>
            <div class="rec-pill" data-filter="discovery">Novos Horizontes</div>
            <div class="rec-pill" data-filter="essentials">Clássicos</div>
        </div>
        <div id="recsLoading" style="text-align:center; padding: 20px; color: var(--text-muted);">
            <i class="fa-solid fa-spinner fa-spin"></i> Analisando seu DNA Gamer e buscando no RAWG...
        </div>
        <div id="recsContent" class="hidden"></div>
    `

    const toggleRecBtn = recSection.querySelector('#btnToggleRecsSection')
    if (toggleRecBtn) {
        toggleRecBtn.addEventListener('click', () => {
            const collapsed = recSection.classList.toggle('is-collapsed')
            toggleRecBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true')
            toggleRecBtn.innerHTML = `
                <i class="fa-solid fa-chevron-${collapsed ? 'down' : 'up'}"></i>
                <span>${collapsed ? 'Expandir' : 'Recolher'}</span>
            `
        })
    }

    document.getElementById('btnRefreshRecs').onclick = async () => {
        const module = await import('./recommender.js')
        module.clearRecommendationCache()
        await renderRecommendations(allGames)
    }

    // Filter pills logic
    document.querySelectorAll('.recs-filters .rec-pill').forEach(pill => {
        pill.onclick = (e) => {
            document.querySelectorAll('.recs-filters .rec-pill').forEach(p => p.classList.remove('active'))
            e.target.classList.add('active')
            const filter = e.target.dataset.filter

            document.querySelectorAll('.recs-carousel-container').forEach(c => {
                if (c.dataset.track === filter) {
                    c.style.display = 'block'
                } else {
                    c.style.display = 'none'
                }
            })
        }
    })

    try {
        const { getRecommendations } = await import('./recommender.js')
        const recommendations = await getRecommendations(allGames, 10)

        const loading = document.getElementById('recsLoading')
        const content = document.getElementById('recsContent')

        if (loading) loading.classList.add('hidden')
        if (content) {
            content.classList.remove('hidden')

            if (!recommendations.topMatch?.length && !recommendations.discovery?.length && !recommendations.essentials?.length) {
                content.innerHTML = '<div style="text-align:center; color:#888;">Não foi possível carregar recomendações. Cadastre mais jogos com gênero.</div>'
                return
            }

            let activeSet = false
            let firstActiveFilter = '';
            ['top', 'discovery', 'essentials'].forEach(track => {
                const pill = document.querySelector(`.rec-pill[data-filter="${track}"]`)
                const hasData = track === 'top' ? recommendations.topMatch?.length : 
                                track === 'discovery' ? recommendations.discovery?.length : 
                                recommendations.essentials?.length
                if (!hasData) {
                    if (pill) pill.style.display = 'none'
                } else {
                    if (!activeSet) {
                        if (pill) {
                            pill.classList.add('active')
                            pill.style.display = ''
                        }
                        firstActiveFilter = track
                        activeSet = true
                    } else {
                        if (pill) {
                            pill.classList.remove('active')
                            pill.style.display = ''
                        }
                    }
                }
            })

            window.currentRecommendations = {}
            
            const buildRecCardHTML = (rec, i) => {
                window.currentRecommendations[rec.id] = rec
                const safeName = escapeHtml(rec.name)
                const safeReason = escapeHtml(rec.reason)
                const safeImg = escapeHtml(sanitizeUrl(rec.image, 'https://placehold.co/300x140/0f0f14/a78bfa?text=Sem+Capa'))
                const safeImgJs = sanitizeUrl(rec.image, 'https://placehold.co/300x140/0f0f14/a78bfa?text=Sem+Capa').replace(/'/g, '\\\'')

                let ringColor = '#ef4444' // red
                if (rec.matchScore >= 90) ringColor = '#fbbf24' // gold
                else if (rec.matchScore >= 75) ringColor = '#94a3b8' // silver
                else if (rec.matchScore >= 50) ringColor = '#3b82f6' // blue

                const ringStyle = `background: conic-gradient(${ringColor} ${rec.matchScore}%, #222 ${rec.matchScore}%);`
                const safeShots = (rec.screenshots || []).map((s) => sanitizeUrl(s)).filter(Boolean)
                const screenshotsObj = JSON.stringify(safeShots).replace(/"/g, '&quot;')
                const platBadge = formatPlatformBadge(rec)

                return `
                <div class="rec-card" style="animation-delay: ${(i % 10) * 0.05}s" 
                     id="rec-card-${escapeHtml(rec.id)}"
                     onclick="window.openRecModal(${Number(rec.id)})"
                     onmouseenter="window.playRecHover(this, '${safeImgJs}', ${screenshotsObj})"
                     onmouseleave="window.stopRecHover(this, '${safeImgJs}')">
                     
                    <button class="rec-btn-ignore" onclick="event.stopPropagation(); window.ignoreRec(${Number(rec.id)}, this)" title="Ignorar esta recomendação">
                        <i class="fa-solid fa-xmark"></i>
                    </button>
                    
                    <div class="rec-image">
                        <img class="rec-img-tag" src="${safeImg}" loading="lazy" onerror="this.onerror=null; this.src='https://placehold.co/300x140/0f0f14/a78bfa?text=Sem+Capa';" style="width: 100%; height: 100%; object-fit: cover; position: absolute; top: 0; left: 0;" />
                        <span class="rec-platform-badge" title="${platBadge.safeTooltip}">
                            <i class="fa-solid fa-gamepad"></i>
                            <span class="rec-platform-badge-text">${platBadge.safeLabel}</span>
                        </span>
                        <div class="rec-score-ring" style="${ringStyle}">
                            <div class="rec-score-inner">${escapeHtml(rec.matchScore)}</div>
                        </div>
                    </div>
                    <div class="rec-info">
                        <div class="rec-title" title="${safeName}">${safeName}</div>
                        <div class="rec-reason">${safeReason}</div>
                        <div class="rec-tags">
                            ${(rec.genres || []).slice(0, 2).map(g => `<span class="rec-tag">${escapeHtml(g)}</span>`).join('')}
                        </div>
                        <div style="font-size: 0.75rem; color: #aaa; margin-top: auto; display: flex; justify-content: space-between; align-items: center;">
                            <div>
                                <i class="fa-solid fa-star" style="color: #facc15;"></i> ${escapeHtml(rec.rating)} 
                                ${rec.metacritic ? `<span style="margin-left:8px; color:#10b981;">Meta: ${escapeHtml(rec.metacritic)}</span>` : ''}
                            </div>
                            <button onclick="event.stopPropagation(); window.addRecToWishlist(${Number(rec.id)})" 
                                    style="background: rgba(139, 92, 246, 0.2); border: 1px solid var(--primary); color: #fff; padding: 4px 8px; border-radius: 4px; cursor: pointer; font-size: 0.7rem; transition: background 0.2s;">
                                <i class="fa-solid fa-plus"></i> Desejo
                            </button>
                        </div>
                    </div>
                </div>`
            }

            const buildCarousel = (title, icon, data, trackId) => {
                if (!data || data.length === 0) return ''
                const cards = data.map((rec, i) => buildRecCardHTML(rec, i)).join('')
                return `
                    <div class="recs-carousel-container" data-track="${trackId}">
                        <div class="recs-carousel-title header-desktop-only"><i class="fa-solid ${icon}"></i> ${title}</div>
                        <div class="recs-carousel-wrapper">
                            <div class="recs-btn-scroll left" onclick="window.scrollRecs(this, -600)"><i class="fa-solid fa-chevron-left"></i></div>
                            <div class="recs-carousel" id="carousel-${trackId}">
                                ${cards}
                                <div class="rec-card rec-load-more" data-track="${trackId}" style="display:flex; justify-content:center; align-items:center; background: rgba(255,255,255,0.02); min-width: 150px; max-width: 150px; opacity: 0.5;">
                                    <i class="fa-solid fa-circle-notch fa-spin fa-2x"></i>
                                </div>
                            </div>
                            <div class="recs-btn-scroll right" onclick="window.scrollRecs(this, 600)"><i class="fa-solid fa-chevron-right"></i></div>
                        </div>
                    </div>
                `
            }

            content.innerHTML =
                buildCarousel('Top Match', 'fa-fire', recommendations.topMatch, 'top') +
                buildCarousel('Novos Horizontes', 'fa-compass', recommendations.discovery, 'discovery') +
                buildCarousel('Clássicos Essenciais', 'fa-crown', recommendations.essentials, 'essentials')

            // Apply default filter to hide others
            document.querySelectorAll('.recs-carousel-container').forEach(c => {
                if (c.dataset.track !== firstActiveFilter) {
                    c.style.display = 'none'
                }
            })

            // Implement Auto-Scroll for Carousels
            document.querySelectorAll('.recs-carousel-wrapper').forEach(wrapper => {
                const track = wrapper.querySelector('.recs-carousel')
                if (!track) return
                
                let scrollInterval
                const startScroll = () => {
                    scrollInterval = setInterval(() => {
                        if (!track.isConnected) { clearInterval(scrollInterval); return }
                        if (document.hidden) return
                        track.scrollBy({ left: 1, behavior: 'auto' })
                    }, 30) // ~33fps smooth scroll
                }
                const stopScroll = () => clearInterval(scrollInterval)

                startScroll()
                wrapper.addEventListener('mouseenter', stopScroll)
                wrapper.addEventListener('mouseleave', startScroll)
                // Also stop on touch/wheel to not fight the user
                wrapper.addEventListener('touchstart', stopScroll, {passive: true})
                wrapper.addEventListener('wheel', stopScroll, {passive: true})
            })

            const { loadMoreTrack } = await import('./recommender.js')
            
            if (window.IntersectionObserver) {
                // Previne memory leak e múltiplas instâncias
                if (window._recsLoadMoreObserver) {
                    window._recsLoadMoreObserver.disconnect()
                }

                // Infinite Scroll Observer
                window._recsLoadMoreObserver = new IntersectionObserver((entries, obs) => {
                    entries.forEach(async entry => {
                        if (entry.isIntersecting) {
                            const el = entry.target
                            const trackId = el.getAttribute('data-track')
                            obs.unobserve(el) // Pause observing while loading
                            
                            const newRecs = await loadMoreTrack(trackId, allGames)
                            if (newRecs && newRecs.length > 0) {
                                const newCardsHtml = newRecs.map((rec, i) => buildRecCardHTML(rec, i)).join('')
                                el.insertAdjacentHTML('beforebegin', newCardsHtml)
                                
                                // Re-observe load more spinner
                                obs.observe(el)
                            } else {
                                el.style.display = 'none' // Reached the end or error
                            }
                        }
                    })
                }, { root: null, rootMargin: '300px', threshold: 0.1 })

                // Observe initial items
                document.querySelectorAll('.rec-load-more').forEach(el => window._recsLoadMoreObserver.observe(el))
            }
        }
    } catch (e) {
        console.error('Error rendering recommendations:', e)
        const loading = document.getElementById('recsLoading')
        if (loading) loading.innerHTML = '<div style="color:#ef4444;">Erro ao carregar recomendações.</div>'
    }
}

window.scrollRecs = (btn, amount) => {
    const carousel = btn.parentElement.querySelector('.recs-carousel')
    if (carousel) {
        carousel.scrollBy({ left: amount, behavior: 'smooth' })
    }
}

window.playRecHover = (card, originalImg, screenshots) => {
    if (!screenshots || screenshots.length === 0) return
    const imgEl = card.querySelector('.rec-img-tag')
    let i = 0
    card.hoverInterval = setInterval(() => {
        imgEl.src = screenshots[i]
        i = (i + 1) % screenshots.length
    }, 1200)
}

window.stopRecHover = (card, originalImg) => {
    if (card.hoverInterval) clearInterval(card.hoverInterval)
    const imgEl = card.querySelector('.rec-img-tag')
    imgEl.src = originalImg
}

window.ignoreRec = async (id, btn) => {
    const { ignoreGame } = await import('./recommender.js')
    ignoreGame(id)
    const card = btn.closest('.rec-card')
    card.style.transform = 'scale(0.8)'
    card.style.opacity = '0'
    setTimeout(() => card.remove(), 300)
    showToast('Jogo ignorado nas recomendações', 'info')
}

window.addRecToWishlist = async (recId) => {
    try {
        const rec = window.currentRecommendations?.[recId]
        if (!rec) throw new Error('Recomendação não encontrada no cache.')

        const { GameService } = await import('../services/api.js')
        const { showToast } = await import('./ui.js')
        showToast(`Buscando informações avançadas para ${rec.name}...`, 'info')

        let newTags = []
        const hasCyrillic = (str) => /[А-Яа-яЁё]/.test(str)
        if (rec.genres) rec.genres.forEach(g => { if (!hasCyrillic(g)) newTags.push(`Genre:${g}`) })
        if (rec.tags) rec.tags.forEach(t => { if (!hasCyrillic(t)) newTags.push(`Sub:${t}`) })

        // Fetch HLTB explicitamente
        const { HLTBService } = await import('../services/hltbService.js')
        if (typeof HLTBService !== 'undefined') {
            const hltbData = await HLTBService.search(rec.name)
            if (hltbData && hltbData.mainStory > 0) {
                newTags.push(`hltb:main:${hltbData.mainStory}h`)
                newTags.push(`hltb:extras:${hltbData.mainExtras}h`)
                newTags.push(`hltb:100:${hltbData.completionist}h`)
            }
        }

        const { clearRecommendationCache, resolveTargetPlatformForRec } = await import('./recommender.js')
        const { appStore } = await import('./store.js')
        const currentGames = appStore.get().allGamesStats || appStore.get().games || []
        const targetPlatform = rec.targetPlatform || resolveTargetPlatformForRec(rec, currentGames)

        const data = {
            title: rec.name,
            platform: targetPlatform,
            status: 'Desejado',
            image_url: sanitizeUrl(rec.image),
            tags: newTags,
        }

        showToast(`Salvando ${rec.name}...`, 'info')
        await GameService.addGame(data)
        showToast(`${rec.name} adicionado aos Desejados (${targetPlatform}) com todos os detalhes!`, 'success')

        clearRecommendationCache()

        if (typeof window.loadData === 'function' && appStore.get().user) {
            window.loadData(appStore.get().user.id)
        } else {
            setTimeout(() => window.location.reload(), 1500)
        }

    } catch (e) {
        console.error(e)
        showToast('Não foi possível adicionar o jogo: ' + e.message, 'error')
    }
}

window.openRecModal = async (recId) => {
    const rec = window.currentRecommendations?.[recId]
    if (!rec) return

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

                <div class="rec-radar-left">
                    <button type="button" class="close-btn rec-radar-close-btn" id="btnRecRadarClose" title="Fechar" aria-label="Fechar">
                        <i class="fa-solid fa-xmark"></i>
                    </button>

                    <div>
                        <div class="rec-radar-header-row">
                            <img id="recRadarCover" src="" class="rec-radar-cover" alt="Capa do jogo" loading="lazy" decoding="async" />
                            <div class="rec-radar-title-col">
                                <h3 id="recRadarTitle" class="rec-radar-title"></h3>
                                <div id="recRadarMeta" class="rec-radar-meta"></div>
                                <p id="recRadarSubtitle" class="rec-radar-subtitle"></p>
                            </div>
                        </div>

                        <div class="rec-radar-chart-wrap">
                            <canvas id="recRadarCanvas"></canvas>
                        </div>
                    </div>

                    <div class="rec-radar-actions">
                        <button type="button" class="btn-primary" id="recRadarAddBtn" title="Adicionar aos Desejados"><i class="fa-solid fa-heart"></i> <span>Desejar</span></button>
                        <button type="button" class="btn-danger" id="recRadarIgnoreBtn" title="Rejeitar Sugestão"><i class="fa-solid fa-xmark"></i> <span>Ignorar</span></button>
                    </div>
                </div>

                <div class="rec-radar-right is-empty" id="recRadarVideoContainer"></div>
            </div>
        `
        document.body.appendChild(modal)

        const closeBtn = modal.querySelector('#btnRecRadarClose')
        if (closeBtn) {
            closeBtn.addEventListener('click', () => {
                modal.classList.add('hidden')
                const videoEl = document.getElementById('recRadarVideoContainer')
                if (videoEl) videoEl.innerHTML = ''
                modalFocusManager.restoreFocus(modal)
            })
        }
    }

    const safeRecImage = sanitizeUrl(rec.image)
    document.getElementById('recRadarTitle').innerText = rec.name
    document.getElementById('recRadarSubtitle').innerText = rec.reason || ''
    document.getElementById('recRadarBg').style.backgroundImage = safeRecImage ? `url('${safeRecImage}')` : 'none'
    document.getElementById('recRadarCover').src = safeRecImage
    const safeGenresText = rec.genres ? escapeHtml(rec.genres.slice(0, 3).join(', ')) : 'Gênero Misto'
    const modalPlatBadge = formatPlatformBadge(rec)
    const modalPlatChips = modalPlatBadge.platforms
        .map((plat, idx) => {
            const isTarget = plat === modalPlatBadge.targetPlatform
            return `<span class="rec-modal-platform-chip${isTarget ? ' is-target' : ''}">${modalPlatBadge.safePlatforms[idx]}</span>`
        })
        .join('')
    document.getElementById('recRadarMeta').innerHTML = `
        <div>
            <i class="fa-solid fa-star" style="color: #facc15;"></i> ${escapeHtml(rec.rating)} 
            <span style="margin: 0 8px;">|</span> 
            ${safeGenresText}
        </div>
        <div class="rec-modal-platforms" aria-label="Plataformas compatíveis">${modalPlatChips}</div>
    `

    const addBtn = document.getElementById('recRadarAddBtn')
    addBtn.innerHTML = '<i class="fa-solid fa-heart"></i> <span>Desejar</span>'
    addBtn.title = `Adicionar aos Desejados (${modalPlatBadge.targetPlatform})`
    addBtn.style.background = ''
    addBtn.style.color = ''
    addBtn.style.pointerEvents = 'auto'

    addBtn.onclick = async () => {
        addBtn.innerHTML = '<i class="fa-solid fa-check"></i> <span>Salvo</span>'
        addBtn.style.background = '#10b981'
        addBtn.style.color = '#fff'
        addBtn.style.pointerEvents = 'none'
        
        await window.addRecToWishlist(rec.id)
        
        // Auto-advance to next if available, with a tiny delay to see the green feedback
        setTimeout(() => {
            if (nextBtn && nextBtn.classList.contains('is-available')) {
                nextBtn.click()
            } else {
                modal.classList.add('hidden')
                document.getElementById('recRadarVideoContainer').innerHTML = ''
            }
        }, 400) // 400ms delay gives enough time to see the checkmark
    }

    const ignoreBtn = document.getElementById('recRadarIgnoreBtn')
    ignoreBtn.onclick = async () => {
        const { ignoreGame } = await import('./recommender.js')
        ignoreGame(rec.id)
        const card = document.getElementById(`rec-card-${rec.id}`)
        if (card) {
            card.style.transform = 'scale(0.8)'
            card.style.opacity = '0'
            setTimeout(() => card.style.display = 'none', 300)
        }
        // Auto-advance to next if available
        if (nextBtn && nextBtn.classList.contains('is-available')) {
            nextBtn.click()
        } else {
            modal.classList.add('hidden')
            document.getElementById('recRadarVideoContainer').innerHTML = ''
        }
    }

    // Next & Prev Button Logic (CSS class controlada para mobile manter display:none)
    const nextBtn = document.getElementById('recRadarNextBtnOuter')
    const prevBtn = document.getElementById('recRadarPrevBtnOuter')
    const currentCard = document.getElementById(`rec-card-${rec.id}`)
    
    // Find Next
    let nextCard = currentCard ? currentCard.nextElementSibling : null
    while (nextCard && !nextCard.classList.contains('rec-card')) {
        nextCard = nextCard.nextElementSibling
    }
    if (nextCard && nextCard.id && nextCard.id.startsWith('rec-card-') && nextCard.hasAttribute('onclick')) {
        nextBtn.classList.add('is-available')
        nextBtn.onclick = () => {
            const nextId = nextCard.id.replace('rec-card-', '')
            document.getElementById('recRadarVideoContainer').innerHTML = ''
            window.openRecModal(nextId)
        }
    } else {
        nextBtn.classList.remove('is-available')
    }

    // Find Prev
    let prevCard = currentCard ? currentCard.previousElementSibling : null
    while (prevCard && !prevCard.classList.contains('rec-card')) {
        prevCard = prevCard.previousElementSibling
    }
    if (prevCard && prevCard.id && prevCard.id.startsWith('rec-card-') && prevCard.hasAttribute('onclick')) {
        prevBtn.classList.add('is-available')
        prevBtn.onclick = () => {
            const prevId = prevCard.id.replace('rec-card-', '')
            document.getElementById('recRadarVideoContainer').innerHTML = ''
            window.openRecModal(prevId)
        }
    } else {
        prevBtn.classList.remove('is-available')
    }

    modal.classList.remove('hidden')

    const { buildDNA } = await import('./recommender.js')
    const { appStore } = await import('./store.js')
    const dna = buildDNA(appStore.get().allGamesStats || [])
    const allLabels = Array.from(new Set([...dna.topGenres.slice(0, 5), ...(rec.genres || []).slice(0, 3)]))

    const normalizeTag = (t) => t.toLowerCase().replace(/role-playing \(rpg\)|role-playing/g, 'rpg').replace(/[^a-z]/g, '')
    const getDNAScore = (name) => {
        const search = normalizeTag(name)
        for (const key in dna.genres) {
            const dk = normalizeTag(key)
            if (dk.includes(search) || search.includes(dk)) return dna.genres[key]
        }
        return 0
    }

    const userValues = allLabels.map(l => Math.round(getDNAScore(l) * 100))
    const gameValues = allLabels.map(l => {
        const has = (rec.genres || []).some(g => {
            const ng = normalizeTag(g)
            const nl = normalizeTag(l)
            return ng.includes(nl) || nl.includes(ng)
        })
        return has ? 100 : 0
    })

    const ctx = document.getElementById('recRadarCanvas').getContext('2d')
    if (window.recRadarChartInstance) window.recRadarChartInstance.destroy()

    window.recRadarChartInstance = new Chart(ctx, {
        type: 'radar',
        data: {
            labels: allLabels,
            datasets: [{
                label: 'Seu DNA',
                data: userValues,
                backgroundColor: 'rgba(139, 92, 246, 0.4)',
                borderColor: '#8b5cf6',
                pointBackgroundColor: '#8b5cf6',
                borderWidth: 2
            }, {
                label: 'O Jogo',
                data: gameValues,
                backgroundColor: 'rgba(16, 185, 129, 0.4)',
                borderColor: '#10b981',
                pointBackgroundColor: '#10b981',
                borderWidth: 2
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                r: {
                    angleLines: { color: 'rgba(255, 255, 255, 0.1)' },
                    grid: { color: 'rgba(255, 255, 255, 0.1)' },
                    pointLabels: { color: '#ccc', font: { size: 11 } },
                    ticks: { display: false, min: 0, max: 100 }
                }
            },
            plugins: {
                legend: { labels: { color: '#fff' } }
            }
        }
    })

    // Handle Youtube Gameplay Fetch
    const videoContainer = document.getElementById('recRadarVideoContainer')
    videoContainer.classList.add('is-empty')
    videoContainer.innerHTML = `
        <i class="fa-solid fa-circle-notch fa-spin fa-2x" style="color: var(--primary);"></i>
        <span style="margin-top: 10px; color: #aaa; font-size: 0.8rem;">Buscando Gameplay...</span>
    `;

    (async () => {
        try {
            const query = `${rec.name} gameplay no commentary`
            const response = await postProxy('/proxy/youtube', { query: query })
            if (response.ok) {
                const data = await response.json()
                const cleanVideoId = String(data?.videoId || '').replace(/[^a-zA-Z0-9_-]/g, '')
                if (cleanVideoId) {
                    videoContainer.classList.remove('is-empty')
                    videoContainer.innerHTML = `
                        <iframe width="100%" height="100%" style="border:none;" 
                                src="https://www.youtube.com/embed/${encodeURIComponent(cleanVideoId)}?autoplay=1&mute=1&start=600&controls=0&modestbranding=1" 
                                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen>
                        </iframe>
                    `
                } else {
                    throw new Error('No video ID')
                }
            } else {
                throw new Error('API failed')
            }
        } catch (e) {
            console.error('Youtube Proxy Error:', e)
            videoContainer.classList.add('is-empty')
            videoContainer.innerHTML = `
                <i class="fa-brands fa-youtube fa-3x" style="color: #444;"></i>
                <span style="margin-top: 10px; color: #666; font-size: 0.8rem;">Gameplay indisponível</span>
            `
        }
    })()
}

window.editHLTBForGame = async (game) => {
    // Check if prompt modal already exists
    let promptModal = document.getElementById('hltbPromptModal')
    if (!promptModal) {
        promptModal = document.createElement('div')
        promptModal.id = 'hltbPromptModal'
        promptModal.className = 'modal-overlay modal-bottom-sheet hidden'
        promptModal.setAttribute('role', 'dialog')
        promptModal.setAttribute('aria-modal', 'true')
        promptModal.setAttribute('aria-label', 'Editar HLTB')
        promptModal.style.zIndex = '4005'
        document.body.appendChild(promptModal)
    }

    const defaultName = game.title || game.name || ''

    promptModal.innerHTML = `
        <div class="modal-content glass-panel" style="max-width: 400px; padding: 25px; text-align: center;">
            <h3 style="margin-top:0; color:var(--primary); font-family:var(--font-display);">Editar HLTB</h3>
            <p style="color:#aaa; font-size:0.9rem; margin-bottom: 20px;">Digite o nome exato do jogo para buscar os tempos no HowLongToBeat:</p>
            <input type="text" id="hltbSearchInput" class="search-input" style="width: 100%; margin-bottom: 20px; box-sizing: border-box;" />
            <div style="display: flex; gap: 10px; justify-content: center;">
                <button class="btn-secondary" onclick="document.getElementById('hltbPromptModal').classList.add('hidden')">CANCELAR</button>
                <button class="btn-primary" id="btnHltbSearchSubmit">BUSCAR</button>
            </div>
        </div>
    `

    promptModal.classList.remove('hidden')
    const inputEl = document.getElementById('hltbSearchInput')
    inputEl.value = defaultName
    inputEl.focus()
    inputEl.select()

    const doSearch = async () => {
        const userInput = inputEl.value
        promptModal.classList.add('hidden')
        if (!userInput || userInput.trim() === '') return

        showToast(`Buscando alternativas para "${userInput}"...`, 'info')

    try {
        const { HLTBService } = await import('../services/hltbService.js')
        const candidates = await HLTBService.searchRaw(userInput)

        if (!candidates || candidates.length === 0) {
            promptModal.innerHTML = `
                <div class="modal-content glass-panel" style="max-width: 450px; padding: 25px; text-align: center;">
                    <h3 style="margin-top:0; color:#eab308; font-family:var(--font-display);">Busca Não Encontrou Resultados</h3>
                    <p style="color:#aaa; font-size:0.9rem; margin-bottom: 20px;">
                        Não encontramos "${escapeHtml(userInput)}" no HLTB.<br>A API pode estar instável ou o nome é diferente.
                    </p>
                    <div style="background: rgba(255,255,255,0.05); padding: 15px; border-radius: 8px; text-align: left; margin-bottom: 20px;">
                        <h4 style="margin-top:0; color:#fff; font-size: 0.95rem;">Inserir Manualmente (Horas)</h4>
                        <div style="display:flex; gap:10px; margin-top: 10px;">
                            <div style="flex:1;">
                                <label style="font-size:0.75rem; color:#888;">História</label>
                                <input type="number" id="hltbManMain" class="search-input" style="width:100%; padding:8px; box-sizing: border-box;" min="0" value="0">
                            </div>
                            <div style="flex:1;">
                                <label style="font-size:0.75rem; color:#888;">+ Extras</label>
                                <input type="number" id="hltbManExtra" class="search-input" style="width:100%; padding:8px; box-sizing: border-box;" min="0" value="0">
                            </div>
                            <div style="flex:1;">
                                <label style="font-size:0.75rem; color:#888;">100%</label>
                                <input type="number" id="hltbManComp" class="search-input" style="width:100%; padding:8px; box-sizing: border-box;" min="0" value="0">
                            </div>
                        </div>
                    </div>
                    <div style="display: flex; gap: 10px; justify-content: center;">
                        <button class="btn-secondary" onclick="document.getElementById('hltbPromptModal').classList.add('hidden')">CANCELAR</button>
                        <button class="btn-primary" id="btnHltbManualSubmit">SALVAR HORAS</button>
                    </div>
                </div>
            `
            promptModal.classList.remove('hidden')

            document.getElementById('btnHltbManualSubmit').onclick = () => {
                const m = parseInt(document.getElementById('hltbManMain').value) || 0
                const e = parseInt(document.getElementById('hltbManExtra').value) || 0
                const c = parseInt(document.getElementById('hltbManComp').value) || 0
                window.selectHLTBCandidate(game.id, m, e, c)
                promptModal.classList.add('hidden')
            }
            return
        }

        let selectionModal = document.getElementById('hltbSelectionModal')
        if (!selectionModal) {
            selectionModal = document.createElement('div')
            selectionModal.id = 'hltbSelectionModal'
            selectionModal.className = 'modal-overlay hidden'
            selectionModal.style.zIndex = '4000'
            document.body.appendChild(selectionModal)
        }

        let html = `
            <div class="modal-content glass-panel" style="max-width: 800px; padding: 25px; max-height: 80vh; overflow-y: auto;">
                <h3 style="margin-top:0; color:var(--primary); font-family:var(--font-display);">Resultados da Busca (HLTB)</h3>
                <p style="color:#aaa; font-size:0.9rem; margin-bottom: 20px;">Clique no jogo correto para aplicar as horas à sua coleção.</p>
                <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 15px;">
        `

        candidates.forEach((cand) => {
            const mainH = Math.round(cand.comp_main / 3600) || 0
            const extraH = Math.round(cand.comp_plus / 3600) || 0
            const compH = Math.round(cand.comp_100 / 3600) || 0

            let imageUrl = cand.game_image || ''
            if (imageUrl && !imageUrl.startsWith('http')) imageUrl = `https://howlongtobeat.com/games/${imageUrl}`
            const safeCandImg = escapeHtml(sanitizeUrl(imageUrl))
            const safeCandName = escapeHtml(cand.game_name || '')

            html += `
                <div class="hltb-candidate-card" style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.1); border-radius: 8px; padding: 10px; cursor: pointer; transition: 0.2s;" 
                     data-game-id="${escapeHtml(game.id)}" data-main-h="${mainH}" data-extra-h="${extraH}" data-comp-h="${compH}"
                     onmouseover="this.style.background='rgba(255,255,255,0.1)'; this.style.borderColor='var(--primary)';"
                     onmouseout="this.style.background='rgba(255,255,255,0.03)'; this.style.borderColor='rgba(255,255,255,0.1)';">
                    
                    <div style="height: 120px; background: ${safeCandImg ? `url('${safeCandImg}') center/cover` : '#111'}; border-radius: 6px; margin-bottom: 10px;"></div>
                    <strong style="font-size:0.9rem; display:block; margin-bottom:10px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" title="${safeCandName}">${safeCandName}</strong>
                    
                    <div style="display:flex; flex-direction:column; gap:4px;">
                        <span style="font-size:0.75rem; color:#a78bfa;"><i class="fa-solid fa-clock"></i> Hist: ${mainH}h</span>
                        <span style="font-size:0.75rem; color:#0ea5e9;"><i class="fa-solid fa-layer-group"></i> +Ext: ${extraH}h</span>
                        <span style="font-size:0.75rem; color:#eab308;"><i class="fa-solid fa-trophy"></i> 100%: ${compH}h</span>
                    </div>
                </div>
            `
        })

        html += `
                </div>
                <div style="margin-top: 20px; text-align: right;">
                    <button class="btn-secondary" onclick="document.getElementById('hltbSelectionModal').classList.add('hidden')">CANCELAR</button>
                </div>
            </div>
        `

        selectionModal.innerHTML = html
        selectionModal.querySelectorAll('.hltb-candidate-card').forEach((card) => {
            card.addEventListener('click', () => {
                window.selectHLTBCandidate(
                    card.dataset.gameId,
                    Number(card.dataset.mainH) || 0,
                    Number(card.dataset.extraH) || 0,
                    Number(card.dataset.compH) || 0
                )
            })
        })
        selectionModal.classList.remove('hidden')

    } catch (e) {
        console.error('HLTB Search Error:', e)
        const { showToast } = await import('./ui.js')
        showToast('Erro ao buscar alternativas no HLTB', 'error')
    }
    } // End of doSearch

    document.getElementById('btnHltbSearchSubmit').onclick = doSearch
    inputEl.onkeydown = (e) => {
        if (e.key === 'Enter') doSearch()
    }
}

window.selectHLTBCandidate = async (gameId, main, extras, comp) => {
    document.getElementById('hltbSelectionModal').classList.add('hidden')

    try {
        const { showToast } = await import('./ui.js')
        const { GameService } = await import('../services/api.js')
        const { appStore } = await import('./store.js')
        const { openGameDetails } = await import('./ui.js')

        showToast('Salvando novos tempos...', 'info')

        const state = appStore.get()
        let game = state.games.find(g => g.id === gameId)
        if (!game) game = state.allGamesStats.find(g => g.id === gameId)

        if (!game) {
            showToast('Erro: Jogo não encontrado na memória.', 'error')
            return
        }

        const hltbTags = [
            `hltb:main:${main}h`,
            `hltb:extras:${extras}h`,
            `hltb:100:${comp}h`
        ]

        // Remove old hltb tags and add new ones
        const oldTags = (game.tags || []).filter(t => !t.startsWith('hltb:') && !t.startsWith('Time:'))
        const newTags = [...oldTags, ...hltbTags]

        await GameService.updateGame(gameId, { tags: newTags })

        showToast('HLTB Atualizado com sucesso!', 'success')

        game.tags = newTags
        const sIdx = state.allGamesStats.findIndex(g => g.id === gameId)
        if (sIdx !== -1) state.allGamesStats[sIdx].tags = newTags

        appStore.setState({ games: state.games, allGamesStats: state.allGamesStats })

        // Refresh modal seamlessly
        openGameDetails(game, false)

    } catch (e) {
        console.error('HLTB Update Error:', e)
        const { showToast } = await import('./ui.js')
        showToast('Erro ao salvar novos tempos', 'error')
    }
}
window.editTargetPrice = async (gameId, currentPrice) => {
    let promptModal = document.getElementById('targetPricePromptModal')
    if (!promptModal) {
        promptModal = document.createElement('div')
        promptModal.id = 'targetPricePromptModal'
        promptModal.className = 'modal-overlay modal-bottom-sheet hidden'
        promptModal.setAttribute('role', 'dialog')
        promptModal.setAttribute('aria-modal', 'true')
        promptModal.setAttribute('aria-label', 'Editar Preço Alvo')
        promptModal.style.zIndex = '4010'
        document.body.appendChild(promptModal)
    }

    const initialVal = Number(currentPrice) > 0 ? String(currentPrice) : ''

    promptModal.innerHTML = `
        <div class="modal-content glass-panel" style="max-width: 400px; padding: 25px; text-align: center;">
            <h3 style="margin-top:0; color:var(--primary); font-family:var(--font-display);">Editar Preço Alvo</h3>
            <p style="color:#aaa; font-size:0.9rem; margin-bottom: 20px;">Qual o valor alvo desejado (R$)?</p>
            <input type="text" inputmode="decimal" id="targetPriceInput" value="${initialVal}" placeholder="Ex: 189,90" class="search-input" style="width: 100%; margin-bottom: 20px; box-sizing: border-box;" />
            <div style="display: flex; gap: 10px; justify-content: center;">
                <button type="button" class="btn-secondary" id="btnTargetPriceCancel">CANCELAR</button>
                <button type="button" class="btn-primary" id="btnTargetPriceSave">SALVAR</button>
            </div>
        </div>
    `

    promptModal.classList.remove('hidden')
    const inputEl = document.getElementById('targetPriceInput')
    const btnCancel = document.getElementById('btnTargetPriceCancel')
    const btnSave = document.getElementById('btnTargetPriceSave')
    inputEl.focus()
    inputEl.select()

    const closePrompt = () => {
        promptModal.classList.add('hidden')
    }

    const savePrice = async () => {
        const parsed = parseTargetPrice(inputEl.value)
        if (!parsed.valid) {
            showToast(parsed.error, 'error')
            inputEl.focus()
            return
        }

        btnSave.disabled = true
        btnSave.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>'

        try {
            await GameService.updateGame(gameId, { price_paid: parsed.value })

            const state = appStore.get()
            const targetId = String(gameId)
            const gIdx = (state.games || []).findIndex((g) => String(g.id) === targetId)
            const sIdx = (state.allGamesStats || []).findIndex((g) => String(g.id) === targetId)
            if (gIdx !== -1) state.games[gIdx].price_paid = parsed.value
            if (sIdx !== -1) state.allGamesStats[sIdx].price_paid = parsed.value

            const updatedGame =
                (gIdx !== -1 ? state.games[gIdx] : null) ||
                (sIdx !== -1 ? state.allGamesStats[sIdx] : null)

            appStore.setState({ games: state.games, allGamesStats: state.allGamesStats })
            closePrompt()

            if (updatedGame) {
                openGameDetails(updatedGame, false)
            }
            showToast('Preço alvo atualizado!', 'success')
        } catch (e) {
            console.error(e)
            showToast('Erro ao atualizar preço alvo.', 'error')
            btnSave.disabled = false
            btnSave.textContent = 'SALVAR'
        }
    }

    btnCancel.onclick = closePrompt
    btnSave.onclick = savePrice
    inputEl.onkeydown = (e) => {
        if (e.key === 'Enter') savePrice()
        if (e.key === 'Escape') closePrompt()
    }
}

let lastFeedbackSentAt = 0

export const openFeedbackModal = () => {
    const state = appStore.get()
    if (!state.user) {
        showToast('Faça login para enviar feedback.', 'error')
        return
    }

    let modal = document.getElementById('feedbackModal')
    if (!modal) {
        modal = document.createElement('div')
        modal.id = 'feedbackModal'
        modal.className = 'modal-overlay modal-bottom-sheet hidden'
        modal.setAttribute('role', 'dialog')
        modal.setAttribute('aria-modal', 'true')
        modal.setAttribute('aria-label', 'Enviar Feedback')
        modal.style.zIndex = '4020'
        modal.innerHTML = `
            <div class="modal-content glass-panel feedback-modal-content">
                <div class="feedback-modal-header">
                    <h3><i class="fa-solid fa-comment-dots"></i> Enviar Feedback</h3>
                    <button type="button" id="btnFeedbackClose" class="close-btn" aria-label="Fechar">&times;</button>
                </div>
                <p class="feedback-modal-subtitle">Encontrou um bug ou tem uma ideia para o GameVault? Conte para nós.</p>
                <div class="feedback-field">
                    <label for="feedbackCategory">Categoria</label>
                    <select id="feedbackCategory" class="search-input">
                        <option value="bug">Bug / Erro</option>
                        <option value="sugestao">Sugestão de Melhoria</option>
                        <option value="outro">Outro</option>
                    </select>
                </div>
                <div class="feedback-field">
                    <div class="feedback-label-row">
                        <label for="feedbackMessage">Mensagem</label>
                        <span id="feedbackCharCount" class="feedback-counter">0 / ${FEEDBACK_MAX_LENGTH}</span>
                    </div>
                    <textarea id="feedbackMessage" class="search-input feedback-textarea" maxlength="${FEEDBACK_MAX_LENGTH}" rows="5" placeholder="Descreva o problema ou sugestão com detalhes..."></textarea>
                </div>
                <div class="feedback-actions">
                    <button type="button" class="btn-secondary" id="btnFeedbackCancel">CANCELAR</button>
                    <button type="button" class="btn-primary" id="btnFeedbackSubmit">ENVIAR</button>
                </div>
            </div>
        `
        document.body.appendChild(modal)

        const categoryEl = modal.querySelector('#feedbackCategory')
        const messageEl = modal.querySelector('#feedbackMessage')
        const counterEl = modal.querySelector('#feedbackCharCount')
        const btnClose = modal.querySelector('#btnFeedbackClose')
        const btnCancel = modal.querySelector('#btnFeedbackCancel')
        const btnSubmit = modal.querySelector('#btnFeedbackSubmit')

        const closeModal = () => {
            modal.classList.add('hidden')
            modalFocusManager.restoreFocus(modal)
        }

        const updateCounter = () => {
            const len = (messageEl.value || '').length
            counterEl.textContent = `${len} / ${FEEDBACK_MAX_LENGTH}`
        }

        messageEl.addEventListener('input', updateCounter)
        btnClose.addEventListener('click', closeModal)
        btnCancel.addEventListener('click', closeModal)
        modal.addEventListener('click', (event) => {
            if (event.target === modal) closeModal()
        })

        btnSubmit.addEventListener('click', async () => {
            const current = appStore.get()
            if (!current.user) {
                showToast('Faça login para enviar feedback.', 'error')
                return
            }

            const remainingMs = getFeedbackCooldownRemaining(lastFeedbackSentAt)
            if (remainingMs > 0) {
                const secs = Math.ceil(remainingMs / 1000)
                showToast(`Aguarde ${secs}s antes de enviar outro feedback.`, 'warning')
                return
            }

            const validation = validateFeedbackInput({
                category: categoryEl.value,
                message: messageEl.value,
            })
            if (!validation.valid) {
                showToast(validation.error, 'error')
                messageEl.focus()
                return
            }

            btnSubmit.disabled = true
            btnSubmit.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>'

            try {
                const nickname =
                    current.userProfile?.nickname ||
                    current.sharedProfileName ||
                    current.user?.user_metadata?.nickname ||
                    ''
                const payload = buildFeedbackPayload({
                    userId: current.user.id,
                    userNickname: nickname,
                    category: validation.category,
                    message: validation.message,
                    pageContext: `${window.location.pathname || '/'}?tab=${current.filter || 'collection'}`,
                    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
                })

                await FeedbackService.submitFeedback(payload)
                lastFeedbackSentAt = Date.now()
                messageEl.value = ''
                categoryEl.value = 'bug'
                updateCounter()
                closeModal()
                showToast('Obrigado! Seu feedback foi enviado com sucesso.', 'success')
            } catch (err) {
                console.error('Erro ao submeter feedback:', err)
                showToast('Não foi possível enviar o feedback agora. Tente novamente.', 'error')
            } finally {
                btnSubmit.disabled = false
                btnSubmit.textContent = 'ENVIAR'
            }
        })
    }

    const messageEl = modal.querySelector('#feedbackMessage')
    const counterEl = modal.querySelector('#feedbackCharCount')
    if (messageEl && counterEl) {
        counterEl.textContent = `${(messageEl.value || '').length} / ${FEEDBACK_MAX_LENGTH}`
    }

    modal.classList.remove('hidden')
    if (messageEl) messageEl.focus()
}

window.openFeedbackModal = openFeedbackModal

// =====================================================
// MOBILE APP-LIKE SUMMARY BAR, BOTTOM NAV & MORE SHEET
// =====================================================
let mobileDashboardExpanded = false

const renderMobileSummaryBar = (allGames = [], isShared = false, currentFilter = 'collection', filteredGamesForTime = null) => {
    const bar = document.getElementById('mobileSummaryBar')
    const dashboardGrid = document.getElementById('dashboardGrid')
    if (!bar) return

    const jogosNaBase = allGames.filter(g => g.status !== 'Desejado' && g.status !== 'Vendido')
    const count = Array.isArray(filteredGamesForTime)
        ? filteredGamesForTime.length
        : currentFilter === 'wishlist'
            ? allGames.filter(g => g.status === 'Desejado').length
            : currentFilter === 'sold'
                ? allGames.filter(g => g.status === 'Vendido').length
                : currentFilter === 'store'
                    ? allGames.filter(g => g.status === 'À venda').length
                    : jogosNaBase.length

    const { gamesWithData, mainHours } = computeHLTBTimeStats(filteredGamesForTime || allGames)
    const secondaryChip = !isShared && currentFilter !== 'wishlist' && gamesWithData === 0
        ? `<span class="mobile-summary-chip"><i class="fa-solid fa-coins"></i> ${escapeHtml(formatMoney(calculateInvestment(jogosNaBase)))}</span>`
        : gamesWithData > 0
            ? `<span class="mobile-summary-chip is-accent"><i class="fa-solid fa-clock"></i> ${mainHours}h</span>`
            : ''

    const summaryStrip = document.getElementById('summaryStrip')
    if (dashboardGrid) {
        dashboardGrid.classList.toggle('mobile-expanded', mobileDashboardExpanded)
    }
    if (summaryStrip) {
        summaryStrip.classList.toggle('mobile-expanded', mobileDashboardExpanded)
    }

    bar.innerHTML = `
        <div class="mobile-summary-chips">
            <span class="mobile-summary-chip"><i class="fa-solid fa-gamepad"></i> <strong>${count}</strong> jogos</span>
            ${secondaryChip}
        </div>
        <button type="button" id="btnToggleMobileDashboard" class="mobile-summary-toggle" aria-label="Resumo e Gráficos" aria-expanded="${mobileDashboardExpanded ? 'true' : 'false'}">
            <i class="fa-solid fa-chart-pie"></i>
            <span>${mobileDashboardExpanded ? 'Ocultar' : 'Gráficos'}</span>
            <i class="fa-solid fa-chevron-${mobileDashboardExpanded ? 'up' : 'down'}"></i>
        </button>
    `

    const toggleBtn = bar.querySelector('#btnToggleMobileDashboard')
    if (toggleBtn) {
        toggleBtn.addEventListener('click', () => {
            mobileDashboardExpanded = !mobileDashboardExpanded
            if (dashboardGrid) {
                dashboardGrid.classList.toggle('mobile-expanded', mobileDashboardExpanded)
            }
            if (summaryStrip) {
                summaryStrip.classList.toggle('mobile-expanded', mobileDashboardExpanded)
            }
            toggleBtn.setAttribute('aria-expanded', mobileDashboardExpanded ? 'true' : 'false')
            toggleBtn.innerHTML = `
                <i class="fa-solid fa-chart-pie"></i>
                <span>${mobileDashboardExpanded ? 'Ocultar' : 'Gráficos'}</span>
                <i class="fa-solid fa-chevron-${mobileDashboardExpanded ? 'up' : 'down'}"></i>
            `
            if (mobileDashboardExpanded && typeof window.Chart !== 'undefined') {
                window.requestAnimationFrame(() => {
                    const canvas = document.getElementById('collectionChart')
                    const chart = canvas ? window.Chart.getChart(canvas) : null
                    if (chart) chart.resize()
                })
            }
        })
    }
}

export const closeMobileMoreSheet = () => {
    document.getElementById('mobileMoreSheet')?.classList.add('hidden')
    document.getElementById('mobileSheetBackdrop')?.classList.add('hidden')
}

window.closeMobileMoreSheet = closeMobileMoreSheet

const openMobileMoreSheet = () => {
    const sheet = document.getElementById('mobileMoreSheet')
    const backdrop = document.getElementById('mobileSheetBackdrop')
    if (!sheet || !backdrop) return

    const state = appStore.get()
    const isShared = state.isSharedMode
    const currentUser = state.user
    const activeTab = state.filter || 'collection'

    const ownerToolsHtml = !isShared && currentUser
        ? `
            <div class="mobile-sheet-section-label">Ferramentas & Social</div>
            <div class="mobile-sheet-grid">
                <button type="button" class="mobile-sheet-item${activeTab === 'feed' ? ' is-active' : ''}" data-sheet-tab="feed">
                    <i class="fa-solid fa-rss" style="color:#38bdf8"></i><span>Feed Social</span>
                </button>
                <button type="button" class="mobile-sheet-item" data-sheet-action="compare">
                    <i class="fa-solid fa-code-compare" style="color:#8b5cf6"></i><span>Comparar</span>
                </button>
                <button type="button" class="mobile-sheet-item" data-sheet-action="export">
                    <i class="fa-solid fa-download" style="color:var(--secondary)"></i><span>Backup JSON</span>
                </button>
                <button type="button" class="mobile-sheet-item" data-sheet-action="followers">
                    <i class="fa-solid fa-users" style="color:#a78bfa"></i><span>Seguidores</span>
                </button>
                <button type="button" class="mobile-sheet-item" data-sheet-action="following">
                    <i class="fa-solid fa-user-group" style="color:#38bdf8"></i><span>Seguindo</span>
                </button>
                <button type="button" class="mobile-sheet-item" data-sheet-action="share">
                    <i class="fa-solid fa-link" style="color:var(--secondary)"></i><span>Link Público</span>
                </button>
            </div>
            <div class="mobile-sheet-section-label">Conta</div>
            <div class="mobile-sheet-grid">
                <button type="button" class="mobile-sheet-item" data-sheet-action="edit-profile">
                    <i class="fa-solid fa-user-pen"></i><span>Editar Perfil</span>
                </button>
                <button type="button" class="mobile-sheet-item" data-sheet-action="feedback">
                    <i class="fa-solid fa-comment-dots" style="color:var(--primary)"></i><span>Feedback</span>
                </button>
                <button type="button" class="mobile-sheet-item is-danger" data-sheet-action="logout">
                    <i class="fa-solid fa-power-off"></i><span>Sair</span>
                </button>
            </div>
        `
        : `
            <div class="mobile-sheet-section-label">Social & Conta</div>
            <div class="mobile-sheet-grid">
                <button type="button" class="mobile-sheet-item${activeTab === 'feed' ? ' is-active' : ''}" data-sheet-tab="feed">
                    <i class="fa-solid fa-rss" style="color:#38bdf8"></i><span>Feed Social</span>
                </button>
                <button type="button" class="mobile-sheet-item" data-sheet-action="followers">
                    <i class="fa-solid fa-users" style="color:#a78bfa"></i><span>Seguidores</span>
                </button>
                <button type="button" class="mobile-sheet-item" data-sheet-action="following">
                    <i class="fa-solid fa-user-group" style="color:#38bdf8"></i><span>Seguindo</span>
                </button>
                <button type="button" class="mobile-sheet-item" data-sheet-action="home">
                    <i class="fa-solid fa-house" style="color:var(--primary)"></i><span>${currentUser ? 'Minha Coleção' : 'Entrar'}</span>
                </button>
            </div>
        `

    sheet.innerHTML = `
        <div class="mobile-sheet-handle" aria-hidden="true"></div>
        <div class="mobile-sheet-header">
            <h3>MAIS OPÇÕES</h3>
            <button type="button" id="btnCloseMoreSheet" class="close-btn mobile-sheet-close" aria-label="Fechar menu">&times;</button>
        </div>
        <div class="mobile-sheet-body">
            <div class="mobile-sheet-section-label">Listas</div>
            <div class="mobile-sheet-grid">
                <button type="button" class="mobile-sheet-item${activeTab === 'backlog' ? ' is-active' : ''}" data-sheet-tab="backlog">
                    <i class="fa-solid fa-layer-group" style="color:#a78bfa"></i><span>Backlog</span>
                </button>
                <button type="button" class="mobile-sheet-item${activeTab === 'store' ? ' is-active' : ''}" data-sheet-tab="store">
                    <i class="fa-solid fa-shop" style="color:var(--warning)"></i><span>À Venda</span>
                </button>
                <button type="button" class="mobile-sheet-item${activeTab === 'sold' ? ' is-active' : ''}" data-sheet-tab="sold">
                    <i class="fa-solid fa-handshake" style="color:var(--success)"></i><span>Vendidos</span>
                </button>
            </div>
            ${ownerToolsHtml}
        </div>
    `

    sheet.querySelector('#btnCloseMoreSheet')?.addEventListener('click', closeMobileMoreSheet)
    backdrop.onclick = closeMobileMoreSheet

    sheet.querySelectorAll('[data-sheet-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const tab = btn.dataset.sheetTab
            closeMobileMoreSheet()
            document.querySelector(`.tab-btn[data-tab="${tab}"]`)?.click()
        })
    })

    sheet.querySelectorAll('[data-sheet-action]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const action = btn.dataset.sheetAction
            closeMobileMoreSheet()
            if (action === 'gametv') window.gameTV?.toggle()
            else if (action === 'compare') document.getElementById('btnCompare')?.click()
            else if (action === 'export') document.getElementById('btnExport')?.click()
            else if (action === 'followers') window.openNetwork?.('followers')
            else if (action === 'following') window.openNetwork?.('following')
            else if (action === 'share') {
                const url = `${window.location.origin}${window.location.pathname}?u=${encodeURIComponent(state.sharedProfileName || '')}`
                navigator.clipboard.writeText(url).then(() => showToast('Link do perfil copiado!', 'success'))
            } else if (action === 'edit-profile') window.handleEditProfile?.()
            else if (action === 'feedback') openFeedbackModal()
            else if (action === 'logout') window.handleLogout?.()
            else if (action === 'home') window.handleLogoClick?.()
        })
    })

    backdrop.classList.remove('hidden')
    sheet.classList.remove('hidden')
}

const renderMobileBottomNav = (state) => {
    const nav = document.getElementById('mobileBottomNav')
    if (!nav) return

    const isShared = state.isSharedMode
    const currentUser = state.user
    const activeTab = state.filter || 'collection'
    const isMoreActive = ['backlog', 'store', 'sold', 'feed'].includes(activeTab)
    const isGameTvOpen = Boolean(document.getElementById('mobileGameTVModal'))

    nav.classList.remove('hidden')

    const addButtonHtml = !isShared && currentUser
        ? `
            <button type="button" class="mobile-nav-btn is-cta" data-mobile-action="add-game" aria-label="Adicionar novo jogo">
                <span class="mobile-nav-cta-pill"><i class="fa-solid fa-plus"></i></span>
                <span>Novo</span>
            </button>
        `
        : ''

    nav.innerHTML = `
        <button type="button" class="mobile-nav-btn${activeTab === 'collection' ? ' active' : ''}" data-mobile-tab="collection">
            <i class="fa-solid fa-gamepad"></i>
            <span>Coleção</span>
        </button>
        <button type="button" class="mobile-nav-btn${activeTab === 'wishlist' ? ' active' : ''}" data-mobile-tab="wishlist">
            <i class="fa-solid fa-star"></i>
            <span>Desejados</span>
        </button>
        ${addButtonHtml}
        <button type="button" class="mobile-nav-btn${isGameTvOpen ? ' active' : ''}" data-mobile-action="gametv" aria-label="Abrir Game TV">
            <i class="fa-solid fa-tv"></i>
            <span>Game TV</span>
        </button>
        <button type="button" class="mobile-nav-btn${isMoreActive ? ' active' : ''}" data-mobile-action="open-more">
            <i class="fa-solid fa-ellipsis"></i>
            <span>Mais</span>
        </button>
    `

    nav.querySelectorAll('[data-mobile-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
            closeMobileMoreSheet()
            const tab = btn.dataset.mobileTab
            document.querySelector(`.tab-btn[data-tab="${tab}"]`)?.click()
            window.scrollTo({ top: 0, behavior: 'smooth' })
        })
    })

    nav.querySelector('[data-mobile-action="add-game"]')?.addEventListener('click', () => {
        closeMobileMoreSheet()
        document.getElementById('btnOpenAddModal')?.click()
    })

    nav.querySelector('[data-mobile-action="gametv"]')?.addEventListener('click', () => {
        closeMobileMoreSheet()
        window.gameTV?.toggle()
    })

    nav.querySelector('[data-mobile-action="open-more"]')?.addEventListener('click', () => {
        const sheet = document.getElementById('mobileMoreSheet')
        if (sheet && !sheet.classList.contains('hidden')) {
            closeMobileMoreSheet()
        } else {
            openMobileMoreSheet()
        }
    })
}
