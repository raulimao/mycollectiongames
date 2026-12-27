import { appStore } from './store.js'
import { escapeHtml, sanitizeUrl } from '../utils/sanitize.js'
import { applyChartSliceFilter } from '../utils/chartHelpers.js'
import { computeHLTBTimeStats, parseCardHLTBAndVisibleTags } from '../utils/hltbStats.js'
import { DEFAULT_GAME_COVER_DATA_URI, activateButtonOnKey } from '../utils/uiHelpers.js'
import { PINNED_CDN_URLS, loadScriptOnce } from '../utils/lazyLoader.js'
import { calculateInvestment, formatMoney, renderKPIs, renderChart, switchChart, clearChartFilter } from './ui/charts.js'
import {
    modalFocusManager,
    showToast,
    toggleModal,
    getBadgeClass,
    openGameDetails,
    openFeedbackModal,
    editTargetPrice,
    editHLTBForGame,
    selectHLTBCandidate,
} from './ui/modals.js'
import { renderRecommendations } from './ui/recommendations.js'
import { initCommandPalette, openCommandPalette, closeCommandPalette } from './ui/commandPalette.js'

// Re-exports públicos da Facade ui.js (retrocompatibilidade total)
export {
    modalFocusManager,
    calculateInvestment,
    formatMoney,
    showToast,
    toggleModal,
    openGameDetails,
    openFeedbackModal,
    editTargetPrice,
    editHLTBForGame,
    selectHLTBCandidate,
    renderRecommendations,
    renderKPIs,
    renderChart,
    switchChart,
    clearChartFilter,
    initCommandPalette,
    openCommandPalette,
    closeCommandPalette,
}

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

export const renderGridSkeleton = (count = 8) => {
    const DOM = getDOM()
    if (!DOM.grid) return
    const safeCount = Math.max(1, Math.min(16, Number(count) || 8))
    const cards = Array.from({ length: safeCount }, () => `
        <div class="game-card game-card-skeleton" aria-hidden="true">
            <div class="skeleton-cover"></div>
            <div class="skeleton-body">
                <span class="skeleton-bar is-short"></span>
                <span class="skeleton-bar is-wide"></span>
                <div class="skeleton-footer">
                    <span class="skeleton-pill"></span>
                    <span class="skeleton-pill"></span>
                </div>
            </div>
        </div>
    `).join('')
    DOM.grid.innerHTML = cards
}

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
