import { supabase, AuthService } from './services/supabase.js'
import { GameService, SocialService, PriceService } from './services/api.js'
import { HLTBService } from './services/hltbService.js'
import { appStore } from './modules/store.js'
import { escapeHtml, sanitizeUrl } from './utils/sanitize.js'
import {
    DEFAULT_GAME_COVER_DATA_URI,
    applySafeImageFallback,
    getDefaultStatusForFilter,
    createLatestRequestGuard,
    activateButtonOnKey,
    runViewTransition,
} from './utils/uiHelpers.js'
import { computeNextAlignedLimit, FEED_PAGE_SIZE } from './utils/paginationHelpers.js'
import { VIEW_MODE_STORAGE_KEY, normalizeViewMode } from './utils/showcaseHelpers.js'
import {
    toggleFormCollectibleTag,
    splitPreservedAndCollectibleTags,
    mergeFormTagsForSave,
    resolvePriceFieldMeta,
    sanitizeGameFormPayload,
} from './utils/gameFormHelpers.js'

import { Diagnostics } from './modules/diagnostics.js'

// Force global exposure
window.GameVaultDebug = Diagnostics
import {
    renderApp,
    renderGridSkeleton,
    showToast,
    toggleModal,
    exportData,
    renderUserList,
    applyAdvancedFilters,
    modalFocusManager,
    openFeedbackModal,
    initCommandPalette,
    closeCommandPalette,
    handleShowcaseEscape,
    getActiveGridColumnCount,
    getInitialPaginationLimit,
    getLastFilteredTotal,
    getLastRenderedCount,
} from './modules/ui.js'
import { initMobileTouchHandlers, handleOrientationChange, initNetworkDetection } from './modules/mobile.js'
import { invalidateDiscoveryCaches } from './modules/tv.js'

let editingId = null
let formCollectibleTags = []
let formPreservedTags = []
let authEventsInitialized = false
let isInitializing = false

const DEFAULT_PLATFORMS = [
    'PC',
    'PlayStation 5',
    'PlayStation 4',
    'PlayStation 3',
    'Xbox Series X/S',
    'Xbox Series X',
    'Xbox One',
    'Xbox 360',
    'Nintendo Switch',
    'Nintendo Switch 2',
    'Steam Deck',
    'Mobile',
    'Outros',
]

const syncFormTagChips = () => {
    const activeSet = new Set(formCollectibleTags.map((t) => t.toLowerCase()))
    document.querySelectorAll('#tagsContainer .form-tag-chip').forEach((chip) => {
        const val = String(chip.dataset.tag || '').trim().toLowerCase()
        const active = activeSet.has(val)
        chip.classList.toggle('is-active', active)
        chip.setAttribute('aria-pressed', active ? 'true' : 'false')
    })
    const inputTags = document.getElementById('inputTags')
    if (inputTags) inputTags.value = JSON.stringify(formCollectibleTags)
}

const updateFormCoverPreview = (rawUrl) => {
    const safeCover = sanitizeUrl(String(rawUrl || '').trim(), '')
    const previewImg = document.getElementById('formCoverPreviewImg')
    const placeholder = document.getElementById('formCoverPlaceholder')
    const heroBackdrop = document.getElementById('editModalHeroBackdrop')

    if (safeCover) {
        if (previewImg) {
            previewImg.classList.remove('hidden')
            applySafeImageFallback(previewImg, safeCover, DEFAULT_GAME_COVER_DATA_URI)
        }
        if (placeholder) placeholder.classList.add('hidden')
        if (heroBackdrop) {
            heroBackdrop.classList.remove('hidden')
            applySafeImageFallback(heroBackdrop, safeCover, DEFAULT_GAME_COVER_DATA_URI)
        }
    } else {
        if (previewImg) {
            previewImg.classList.add('hidden')
            previewImg.removeAttribute('src')
        }
        if (placeholder) placeholder.classList.remove('hidden')
        if (heroBackdrop) {
            heroBackdrop.classList.add('hidden')
            heroBackdrop.removeAttribute('src')
        }
    }
}

const renderFormHltbSummary = (hltb) => {
    const box = document.getElementById('formHltbSummary')
    if (!box) return
    const main = Number(hltb?.main) || 0
    const extras = Number(hltb?.extras) || 0
    const comp = Number(hltb?.comp) || 0
    if (main <= 0 && extras <= 0 && comp <= 0) {
        box.classList.add('hidden')
        box.innerHTML = ''
        return
    }
    const pills = []
    if (main > 0) pills.push(`<span class="gm-hltb-pill">História ${main}h</span>`)
    if (extras > 0) pills.push(`<span class="gm-hltb-pill">+Extras ${extras}h</span>`)
    if (comp > 0) pills.push(`<span class="gm-hltb-pill">100% ${comp}h</span>`)
    box.innerHTML = `<span>Duração HLTB sincronizada:</span> ${pills.join('')}`
    box.classList.remove('hidden')
}

const syncFormPriceFields = (status) => {
    const meta = resolvePriceFieldMeta(status)
    const soldGroup = document.getElementById('soldGroup')
    const priceLabel = document.getElementById('formPriceLabel') || document.querySelector('label[for="inputPrice"]')
    const soldLabel = document.getElementById('formSoldLabel') || document.querySelector('label[for="inputSoldPrice"]')
    const inputPrice = document.getElementById('inputPrice')

    if (soldGroup) soldGroup.classList.toggle('hidden', !meta.showSoldPrice)
    if (priceLabel) {
        priceLabel.textContent = meta.label
        priceLabel.classList.toggle('is-target', meta.isTargetPrice)
    }
    if (soldLabel) soldLabel.textContent = meta.soldLabel
    if (inputPrice) inputPrice.placeholder = meta.placeholder
}

// GLOBAL STATE FOR PAGINATION (Alinhada a colunas + append incremental)
let isLoadingMore = false

window.loadMoreGames = () => {
    if (isLoadingMore) return

    const { filter, viewMode, paginationLimit } = appStore.get()
    if (filter === 'feed' || filter === 'discover' || normalizeViewMode(viewMode) === 'showcase') return

    const totalFiltered = getLastFilteredTotal()
    const currentVisible = Math.max(getLastRenderedCount(), Number(paginationLimit) || 0)

    if (totalFiltered <= 0 || currentVisible >= totalFiltered) return

    const nextLimit = computeNextAlignedLimit(currentVisible, getActiveGridColumnCount(), totalFiltered)
    if (nextLimit <= currentVisible) return

    isLoadingMore = true
    try {
        appStore.setState({ paginationLimit: nextLimit })
    } finally {
        isLoadingMore = false
    }
}

window.setViewMode = (mode) => {
    const nextMode = normalizeViewMode(mode)
    const { viewMode, filter } = appStore.get()
    if (nextMode === normalizeViewMode(viewMode) && filter !== 'feed' && filter !== 'discover') return

    try {
        localStorage.setItem(VIEW_MODE_STORAGE_KEY, nextMode)
    } catch {
        /* ignore storage quota/privacy */
    }

    const patch = { viewMode: nextMode }
    if (nextMode === 'grid') {
        patch.paginationLimit = getInitialPaginationLimit('grid')
    }
    if (filter === 'feed' || filter === 'discover') {
        patch.filter = 'collection'
    }

    runViewTransition(() => appStore.setState(patch))

    if (nextMode === 'showcase' || window.scrollY > 240) {
        const prefersReduced =
            typeof window.matchMedia === 'function' &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches
        window.scrollTo({ top: 0, behavior: prefersReduced ? 'auto' : 'smooth' })
    }
}

window.toggleViewMode = () => {
    const current = normalizeViewMode(appStore.get().viewMode)
    window.setViewMode(current === 'showcase' ? 'grid' : 'showcase')
}

let isLoadingMoreFeed = false

window.loadMoreFeed = async () => {
    if (isLoadingMoreFeed) return

    const { filter, feedData, feedOffset, feedHasMore, feedLoading, feedError } = appStore.get()
    if (filter !== 'feed' || feedLoading) return
    if (!feedHasMore && !feedError) return

    isLoadingMoreFeed = true
    appStore.setState({ feedLoading: true, feedError: null })

    try {
        const nextOffset = Number(feedOffset) || (feedData || []).length
        const page = await SocialService.getGlobalFeed({ offset: nextOffset, limit: FEED_PAGE_SIZE })
        const existing = feedData || []
        const seenIds = new Set(existing.map((item) => item.id))
        const uniqueNew = page.filter((item) => !seenIds.has(item.id))

        appStore.setState({
            feedData: [...existing, ...uniqueNew],
            feedOffset: Number(page.nextOffset) || nextOffset + page.length,
            feedHasMore: Boolean(page.hasMore),
            feedLoading: false,
            feedError: null,
        })
    } catch (err) {
        console.error('Erro ao carregar mais itens do feed:', err)
        appStore.setState({
            feedLoading: false,
            feedError: 'Não foi possível carregar mais atividades.',
        })
    } finally {
        isLoadingMoreFeed = false
    }
}

window.handleLogoClick = () => {
    const { user, isSharedMode } = appStore.get()
    if (isSharedMode) {
        window.location.href = window.location.pathname
    } else {
        if (!user) document.getElementById('loginOverlay').classList.remove('hidden')
        else {
            showToast('Atualizando...', 'info')
            loadData(user.id)
        }
    }
}

window.handleLoginRequest = () => document.getElementById('loginOverlay').classList.remove('hidden')

// Initialize Scroll logic on load
let isPullRefreshing = false
document.addEventListener('DOMContentLoaded', () => {
    if (window.setupInfiniteScroll) window.setupInfiniteScroll()

    // Initialize mobile touch interactions
    initMobileTouchHandlers()
    handleOrientationChange()
    initNetworkDetection()

    document.addEventListener('pull-to-refresh', async () => {
        if (isPullRefreshing) return
        const { user, isSharedMode, visitedUserId } = appStore.get()
        const targetId = isSharedMode ? visitedUserId : user?.id
        if (!targetId) return

        isPullRefreshing = true
        try {
            showToast('Atualizando coleção...', 'info')
            await loadData(targetId)
        } finally {
            isPullRefreshing = false
        }
    })
})
window.handleLogout = () => {
    if (confirm('Sair?')) AuthService.signOut()
}

window.handleFollow = async () => {
    const { user, games, sharedProfileName, visitedUserId } = appStore.get()
    if (!user) {
        showToast('Faça login para seguir!', 'error')
        return
    }

    // Fix: Use visitedUserId in shared mode, fallback to games array
    const ownerId = visitedUserId || (games && games.length > 0 ? games[0].user_id : null)
    if (!ownerId) {
        showToast('Erro ao identificar usuário.', 'error')
        return
    }
    if (ownerId === user.id) {
        showToast('Você não pode seguir a si mesmo.', 'warning')
        return
    }

    try {
        const btn = document.getElementById('btnFollow')
        if (btn) btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>'

        const isNowFollowing = await SocialService.toggleFollow(user.id, ownerId)
        appStore.setState({ isFollowingCurrent: isNowFollowing })
        loadData(ownerId, true)

        if (isNowFollowing) {
            showToast(`Seguindo ${sharedProfileName}!`, 'success')
        } else {
            showToast(`Deixou de seguir ${sharedProfileName}.`, 'info')
        }
    } catch (e) {
        console.error(e)
        showToast('Erro ao seguir.', 'error')
        appStore.notify()
    }
}

window.handleLike = async (btn, feedId) => {
    const { user, feedData } = appStore.get()
    if (!user) {
        showToast('Faça login para curtir!', 'error')
        return
    }

    const isLiked = btn.classList.contains('liked')

    btn.classList.toggle('liked')
    const span = btn.querySelector('span')
    let count = parseInt(span.innerText)
    span.innerText = isLiked ? count - 1 : count + 1

    try {
        const result = await SocialService.toggleLike(feedId, user.id)
        const newFeedData = feedData.map((post) => {
            if (post.id === feedId) {
                return {
                    ...post,
                    likes_count: result === 'added' ? post.likes_count + 1 : Math.max(0, post.likes_count - 1),
                }
            }
            return post
        })
        const userLikes = await SocialService.getUserLikes(user.id)
        appStore.setState({ feedData: newFeedData, userLikes })
    } catch (e) {
        console.error(e)
        showToast('Erro ao curtir.', 'error')
        btn.classList.toggle('liked')
        span.innerText = count
    }
}

window.runFeedCleanup = async () => {
    const { user } = appStore.get()
    if (!user) {
        showToast('Faça login primeiro.', 'error')
        return
    }

    if (!confirm('Isso irá verificar seu feed e remover postagens de jogos que você já deletou. Deseja continuar?'))
        return

    try {
        showToast('Verificando consistência do feed...', 'info')
        const count = await SocialService.cleanupOrphanedFeed(user.id)
        if (count > 0) {
            showToast(`Limpeza concluída! ${count} itens órfãos removidos.`, 'success')
            // Refresh feed if active
            const btn = document.querySelector('button[data-tab="feed"]')
            if (btn && btn.classList.contains('active')) btn.click()
        } else {
            showToast('Seu feed já está sincronizado.', 'success')
        }
    } catch (e) {
        console.error(e)
        showToast('Erro na limpeza.', 'error')
    }
}

window.openNotifications = () => {
    const { isNotificationsOpen, user, notifications } = appStore.get()

    if (isNotificationsOpen) {
        appStore.setState({ isNotificationsOpen: false })
    } else {
        if (user) SocialService.markAllNotificationsRead(user.id)
        const readNotifs = notifications.map((n) => ({ ...n, read: true }))
        appStore.setState({
            isNotificationsOpen: true,
            notifications: readNotifs,
        })
    }
}

window.handleNotificationClick = async (notifId, type, actorNick) => {
    await SocialService.markNotificationRead(notifId)
    const { notifications } = appStore.get()
    const newNotifs = notifications.map((n) => (String(n.id) === String(notifId) ? { ...n, read: true } : n))
    const safeNick = String(actorNick || '').trim()

    if (type === 'FOLLOW' && safeNick) {
        window.location.href = `?u=${encodeURIComponent(safeNick)}`
    } else if (type === 'LIKE') {
        appStore.setState({ notifications: newNotifs, isNotificationsOpen: false })
        const feedBtn = document.querySelector('button[data-tab="feed"]')
        if (feedBtn) feedBtn.click()
        showToast(safeNick ? `Atividade curtida por @${safeNick}` : 'Atividade curtida!', 'info')
    } else {
        appStore.setState({ notifications: newNotifs })
    }
}

window.handleEditProfile = () => {
    const { userProfile } = appStore.get()
    document.getElementById('editNick').value = userProfile?.nickname || ''
    document.getElementById('editAvatar').value = userProfile?.avatar_url || ''
    document.getElementById('profileEditModal').classList.remove('hidden')
}

window.openNetwork = async (type) => {
    const { user, games, visitedUserId, isSharedMode } = appStore.get()

    // Fix: In shared mode, use visitedUserId; otherwise use games[0] or current user
    const targetUserId =
        isSharedMode && visitedUserId ? visitedUserId : games && games.length > 0 ? games[0].user_id : user?.id

    if (!targetUserId) return

    document.getElementById('networkModal').classList.remove('hidden')
    document.getElementById('networkTitle').innerText = type === 'followers' ? 'SEGUIDORES' : 'SEGUINDO'
    document.getElementById('networkList').innerHTML =
        '<div style="text-align:center; padding:20px;">Carregando...</div>'

    try {
        const profiles = await SocialService.getNetwork(targetUserId, type)
        let myFollowingIds = []
        if (user) myFollowingIds = await SocialService.getUserFollowingIds(user.id)
        renderUserList(profiles, myFollowingIds, user?.id)
    } catch {
        document.getElementById('networkList').innerHTML = '<div style="text-align:center;">Erro ao carregar.</div>'
    }
}

window.handleListFollow = async (targetId, btn) => {
    const { user } = appStore.get()
    if (!user) return
    const originalText = btn.innerText
    btn.innerText = '...'
    btn.disabled = true

    try {
        const isNowFollowing = await SocialService.toggleFollow(user.id, targetId)
        if (isNowFollowing) {
            btn.innerText = 'Deixar de Seguir'
            btn.style.borderColor = 'var(--danger)'
            btn.style.color = 'var(--danger)'
        } else {
            btn.innerText = 'Seguir'
            btn.style.borderColor = 'var(--primary)'
            btn.style.color = 'var(--primary)'
        }
        await loadData(user.id, true)
    } catch {
        showToast('Erro.', 'error')
        btn.innerText = originalText
    } finally {
        btn.disabled = false
    }
}

const init = async () => {
    try {
        appStore.subscribe((state) => renderApp(state))

        // Init Diagnostics
        Diagnostics.audit()

        setupGlobalEvents()

        // Infinite Scroll Removed
        // setupInfiniteScroll();

        const urlParams = new URLSearchParams(window.location.search)
        const sharedNick = urlParams.get('u')

        if (sharedNick) {
            await handleVisitorMode(sharedNick)
            checkAuthForVisitor()
        } else {
            checkAuthStatus()
        }
    } catch (e) {
        console.error('🔥 CRITICAL INIT ERROR:', e)
        if (window.Diagnostics) window.Diagnostics.logError('INIT', e)
        alert('Erro na inicialização: ' + e.message)
    }
}

let activeRealtimeChannel = null
const setupRealtime = (userId) => {
    if (activeRealtimeChannel) {
        supabase.removeChannel(activeRealtimeChannel)
    }

    activeRealtimeChannel = supabase
        .channel(`notifications_${userId}`)
        .on(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` },
            async () => {
                showToast('Você tem uma nova notificação!', 'info')
                const notifs = await SocialService.getNotifications(userId)
                appStore.setState({ notifications: notifs })
            },
        )
        .subscribe()
}

const checkAuthForVisitor = async () => {
    const {
        data: { session },
    } = await supabase.auth.getSession()
    if (session?.user) {
        appStore.setState({ user: session.user })
        const likes = await SocialService.getUserLikes(session.user.id)
        appStore.setState({ userLikes: likes })
        setupRealtime(session.user.id)
    }
}

const checkAuthStatus = () => {
    const safetyTimer = setTimeout(() => {
        const loader = document.getElementById('globalLoader')
        if (loader && !loader.classList.contains('hidden')) {
            loader.classList.add('hidden')
            if (document.getElementById('appContainer').classList.contains('hidden'))
                document.getElementById('loginOverlay').classList.remove('hidden')
        }
    }, 5000)

    supabase.auth.onAuthStateChange(async (event, session) => {
        if (isInitializing && event === 'SIGNED_IN') return
        clearTimeout(safetyTimer)

        if (session?.user) {
            isInitializing = true
            document.getElementById('loginOverlay').classList.add('hidden')
            document.getElementById('globalLoader').classList.add('hidden')
            document.getElementById('appContainer').classList.remove('hidden')

            appStore.setState({ user: session.user, isSharedMode: false })
            setupRealtime(session.user.id)

            handleUserLoggedIn(session.user).finally(() => (isInitializing = false))
        } else {
            if (activeRealtimeChannel) {
                supabase.removeChannel(activeRealtimeChannel)
                activeRealtimeChannel = null
            }
            const { isSharedMode } = appStore.get()
            if (!isSharedMode) {
                appStore.reset()
                document.getElementById('appContainer').classList.add('hidden')
                document.getElementById('loginOverlay').classList.remove('hidden')
                document.getElementById('globalLoader').classList.add('hidden')
            }
        }
    })
}

const handleUserLoggedIn = async (user) => {
    try {
        const profile = await GameService.getMyProfile(user.id)
        if (!profile) {
            setTimeout(() => document.getElementById('nicknameModal').classList.remove('hidden'), 500)
            setupNicknameForm(user)
        } else {
            appStore.setState({ sharedProfileName: profile.nickname, userProfile: profile })
        }
        setupAuthEvents()
        await loadData(user.id)
    } catch (error) {
        console.error('Login error:', error)
    }
}

const loadData = async (userId, isPartial = false) => {
    window.loadData = loadData
    try {
        if (isPartial) {
            const stats = await SocialService.getProfileStats(userId)
            appStore.setState({ profileStats: stats })
            return
        }

        if ((appStore.get().allGamesStats || []).length === 0) {
            renderGridSkeleton(8)
        }

        // Parallel Fetch: Stats (All), Notifications, Likes
        // We removed 'fetchGames' (paginated) in favor of Client-Side Pagination using 'allStats'
        const [userProfile, stats, notifications, userLikes, allStats] = await Promise.all([
            GameService.getMyProfile(userId),
            SocialService.getProfileStats(userId),
            SocialService.getNotifications(userId),
            SocialService.getUserLikes(userId),
            GameService.fetchStatsOnly(userId), // This returns ALL games (lightweight fields)
        ])

        appStore.setState({
            games: [], // Deprecated for grid source, but kept for compatibility. UI uses sliced allGamesStats.
            allGamesStats: allStats || [],
            profileStats: stats,
            notifications,
            userLikes,
            userProfile,
            paginationLimit: getInitialPaginationLimit(),
        })
    } catch (e) {
        console.error('LoadData error:', e)
    }
}

const handleVisitorMode = async (nickname) => {
    const userId = await GameService.getUserIdByNickname(nickname)
    document.getElementById('globalLoader').classList.add('hidden')
    document.getElementById('loginOverlay').classList.add('hidden')

    if (userId) {
        document.getElementById('appContainer').classList.remove('hidden')
        renderGridSkeleton(8)
        // Fetch stats for visitor profile (blockchain removed)
        const [stats, allStats] = await Promise.all([
            SocialService.getProfileStats(userId),
            GameService.fetchStatsOnly(userId),
        ])

        const {
            data: { session },
        } = await supabase.auth.getSession()
        let isFollowing = false
        if (session?.user && session.user.id !== userId) {
            try {
                isFollowing = await SocialService.checkIsFollowing(session.user.id, userId)
            } catch (e) {
                console.warn('[Follow] checkIsFollowing falhou:', e)
            }
        }

        appStore.setState({
            games: [], // Deprecated
            allGamesStats: allStats || [], // Full dataset
            paginationLimit: getInitialPaginationLimit(),
            profileStats: stats,
            isSharedMode: true,
            sharedProfileName: nickname,
            visitedUserId: userId, // Store for Follow button
            isFollowingCurrent: isFollowing,
        })
    } else {
        alert('Perfil não encontrado!')
        window.location.href = window.location.pathname
    }
}

// CORREÇÃO: Listener global para a tecla ESC
const setupGlobalEvents = () => {
    const safeClick = (id, fn) => {
        const el = document.getElementById(id)
        if (el) el.onclick = fn
    }
    safeClick('btnGoogle', () => AuthService.signInGoogle())
    safeClick('btnCloseModal', () => toggleModal(false))

    document.querySelectorAll('[data-sidebar-action="gametv"]').forEach((btn) => {
        btn.addEventListener('click', () => {
            if (window.gameTV && typeof window.gameTV.toggle === 'function') {
                window.gameTV.toggle()
            }
        })
    })
    safeClick('btnExport', () => exportData())
    safeClick('btnCompare', () => handleCompareClick())
    safeClick('btnSidebarFeedback', () => openFeedbackModal())
    initCommandPalette()

    const viewToggle = document.getElementById('viewModeToggle')
    if (viewToggle) {
        viewToggle.querySelectorAll('.view-mode-btn[data-view-mode]').forEach((btn) => {
            btn.addEventListener('click', () => {
                window.setViewMode?.(btn.dataset.viewMode)
            })
        })
    }

    // --- RESPONSIVE SLOT: Mantém .glass-header em 1 linha (<= 56px) no Mobile ---
    const syncControlsPanelPlacement = () => {
        const controlsPanel = document.querySelector('.controls-panel')
        const header = document.querySelector('.glass-header')
        const userProfile = header?.querySelector('.user-profile')
        const workspaceContent = document.querySelector('.workspace-content')
        if (!controlsPanel || !header || !workspaceContent) return

        const isMobileViewport = window.matchMedia('(max-width: 767px)').matches
        if (isMobileViewport) {
            if (controlsPanel.parentElement !== workspaceContent) {
                workspaceContent.insertBefore(controlsPanel, workspaceContent.firstChild)
            }
        } else if (controlsPanel.parentElement !== header) {
            if (userProfile) {
                header.insertBefore(controlsPanel, userProfile)
            } else {
                header.appendChild(controlsPanel)
            }
        }
    }
    syncControlsPanelPlacement()
    if (typeof window.matchMedia === 'function') {
        const mobileMq = window.matchMedia('(max-width: 767px)')
        if (typeof mobileMq.addEventListener === 'function') {
            mobileMq.addEventListener('change', syncControlsPanelPlacement)
        }
    }

    // --- SIDEBAR DESKTOP RECOLHÍVEL (248px <-> 72px com persistência localStorage) ---
    const appContainerEl = document.getElementById('appContainer')
    const btnToggleSidebar = document.getElementById('btnToggleSidebar')
    const applySidebarCollapsed = (collapsed) => {
        if (appContainerEl) appContainerEl.classList.toggle('is-sidebar-collapsed', collapsed)
        if (btnToggleSidebar) {
            btnToggleSidebar.setAttribute('aria-expanded', collapsed ? 'false' : 'true')
            btnToggleSidebar.setAttribute('aria-label', collapsed ? 'Expandir menu lateral' : 'Recolher menu lateral')
            btnToggleSidebar.title = collapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'
        }
        try {
            localStorage.setItem('gv_sidebar_collapsed', collapsed ? '1' : '0')
        } catch {
            // Ignora restrição de storage
        }
        if (typeof window.Chart !== 'undefined') {
            window.requestAnimationFrame(() => {
                const canvas = document.getElementById('collectionChart')
                const chart = canvas ? window.Chart.getChart(canvas) : null
                if (chart) chart.resize()
            })
        }
    }
    try {
        if (localStorage.getItem('gv_sidebar_collapsed') === '1') {
            applySidebarCollapsed(true)
        }
    } catch {
        // Ignora
    }
    if (btnToggleSidebar) {
        btnToggleSidebar.addEventListener('click', () => {
            const nextCollapsed = !appContainerEl?.classList.contains('is-sidebar-collapsed')
            applySidebarCollapsed(nextCollapsed)
        })
    }

    // --- ANALYTICS & GRÁFICOS RETRÁTIL NO DESKTOP ---
    const toggleDesktopAnalytics = (forceState) => {
        const dash = document.getElementById('dashboardGrid')
        if (!dash) return
        const nextExpanded =
            typeof forceState === 'boolean' ? forceState : !dash.classList.contains('is-desktop-expanded')
        runViewTransition(() => {
            dash.classList.toggle('is-desktop-expanded', nextExpanded)

            const triggers = [
                document.getElementById('btnToggleDesktopAnalytics'),
                document.getElementById('btnSidebarAnalytics'),
            ].filter(Boolean)
            triggers.forEach((btn) => {
                btn.setAttribute('aria-expanded', nextExpanded ? 'true' : 'false')
                btn.classList.toggle('is-active', nextExpanded)
            })
        })

        if (nextExpanded && typeof window.Chart !== 'undefined') {
            window.requestAnimationFrame(() => {
                const canvas = document.getElementById('collectionChart')
                const chart = canvas ? window.Chart.getChart(canvas) : null
                if (chart) chart.resize()
            })
        }
    }
    safeClick('btnToggleDesktopAnalytics', () => toggleDesktopAnalytics())
    safeClick('btnSidebarAnalytics', () => {
        if (appStore.get().filter === 'feed') {
            document.querySelector('#desktopSidebar .tab-btn[data-tab="collection"]')?.click()
        }
        toggleDesktopAnalytics()
    })

    // --- FILTROS AVANÇADOS (A11y: inert quando fechado + retorno de foco) ---
    const filterDrawerEl = document.getElementById('filterDrawer')
    const filterOverlayEl = document.getElementById('filterOverlay')
    if (filterDrawerEl && !filterDrawerEl.classList.contains('open')) {
        filterDrawerEl.setAttribute('inert', '')
        filterDrawerEl.setAttribute('aria-hidden', 'true')
    }

    const openFilters = () => {
        if (filterDrawerEl) {
            filterDrawerEl.removeAttribute('inert')
            filterDrawerEl.setAttribute('aria-hidden', 'false')
            filterDrawerEl.classList.add('open')
            modalFocusManager.rememberAndFocus(filterDrawerEl, '#fdCloseBtn, input, button')
        }
        if (filterOverlayEl) filterOverlayEl.classList.add('open')
    }

    const closeFilters = () => {
        if (filterDrawerEl) {
            filterDrawerEl.classList.remove('open')
            filterDrawerEl.setAttribute('inert', '')
            filterDrawerEl.setAttribute('aria-hidden', 'true')
            modalFocusManager.restoreFocus(filterDrawerEl)
        }
        if (filterOverlayEl) filterOverlayEl.classList.remove('open')
    }

    safeClick('btnOpenFilters', openFilters)
    safeClick('fdCloseBtn', closeFilters)
    safeClick('filterOverlay', closeFilters)

    // A11y teclado em elementos clicáveis do header/sidebar/gráfico
    document.querySelectorAll('.glass-header .logo, .sidebar-logo').forEach((logoEl) => {
        logoEl.addEventListener('keydown', (e) => activateButtonOnKey(e, () => window.handleLogoClick?.()))
    })
    const chartBadgeEl = document.getElementById('chartFilterBadge')
    if (chartBadgeEl) {
        chartBadgeEl.addEventListener('keydown', (e) => activateButtonOnKey(e, () => window.clearChartFilter?.()))
    }

    document.addEventListener('click', (e) => {
        const { isNotificationsOpen } = appStore.get()
        const panel = document.getElementById('notifPanel')
        const triggers = Array.from(document.querySelectorAll('[data-notif-trigger], button[title="Notificações"]'))
        const clickedTrigger = triggers.some((el) => el.contains(e.target))

        if (isNotificationsOpen && panel && !panel.contains(e.target) && !clickedTrigger) {
            appStore.setState({ isNotificationsOpen: false })
        }

        const mobileMenu = document.getElementById('mobileMenu')
        const mobileToggle = document.getElementById('btnMobileMenuToggle')
        if (
            mobileMenu &&
            !mobileMenu.classList.contains('hidden') &&
            !mobileMenu.contains(e.target) &&
            !(mobileToggle && mobileToggle.contains(e.target))
        ) {
            mobileMenu.classList.add('hidden')
        }

        const userDropdown = document.getElementById('userDropdown')
        const dropdownTrigger = document.getElementById('userDropdownTrigger')
        if (
            userDropdown &&
            !userDropdown.classList.contains('hidden') &&
            !userDropdown.contains(e.target) &&
            !(dropdownTrigger && dropdownTrigger.contains(e.target))
        ) {
            userDropdown.classList.add('hidden')
        }
    })

    // --- FECHAR COM ESC (HIERÁRQUICO & CENTRALIZADO) ---
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            const cmdPalette = document.getElementById('commandPaletteModal')
            if (cmdPalette && !cmdPalette.classList.contains('hidden')) {
                closeCommandPalette()
                return
            }

            if (filterDrawerEl && filterDrawerEl.classList.contains('open')) {
                closeFilters()
                return
            }

            const moreSheet = document.getElementById('mobileMoreSheet')
            if (moreSheet && !moreSheet.classList.contains('hidden')) {
                window.closeMobileMoreSheet?.()
                return
            }

            const visibleModals = Array.from(document.querySelectorAll('.modal-overlay:not(.hidden)'))

            if (visibleModals.length > 0) {
                // Ordena pelo z-index decrescente para encontrar o modal do topo
                visibleModals.sort((a, b) => {
                    const zA = parseInt(window.getComputedStyle(a).zIndex) || 0
                    const zB = parseInt(window.getComputedStyle(b).zIndex) || 0
                    return zB - zA
                })

                const topModal = visibleModals[0]

                // Fechamento Específico (2 níveis no #gameDetailModal: Lightbox/HLTB -> Modal)
                if (topModal.id === 'gameDetailModal') {
                    if (window.handleDetailModalEscape && window.handleDetailModalEscape()) return
                    if (window.closeGameDetailModal) window.closeGameDetailModal()
                } else if (topModal.id === 'recRadarModal') {
                    topModal.classList.add('hidden')
                    const videoContainer = document.getElementById('recRadarVideoContainer')
                    if (videoContainer) videoContainer.innerHTML = ''
                    modalFocusManager.restoreFocus(topModal)
                } else {
                    topModal.classList.add('hidden')
                    modalFocusManager.restoreFocus(topModal)
                }

                return // INTERROMPE! Fecha apenas 1 modal por aperto de ESC
            }

            if (document.getElementById('gameTVModal') && window.gameTV?.handleEscape) {
                if (window.gameTV.handleEscape()) return
            }

            if (handleShowcaseEscape()) return

            // Se nenhum modal estiver aberto, tenta fechar notificações
            const { isNotificationsOpen } = appStore.get()
            if (isNotificationsOpen) {
                appStore.setState({ isNotificationsOpen: false })
            }
        }
    })

    const feedTabGuard = createLatestRequestGuard()

    document.querySelectorAll('.tab-btn').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
            const clickedBtn = e.target.closest('.tab-btn')
            if (!clickedBtn) return
            const tab = clickedBtn.dataset.tab
            document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'))
            clickedBtn.classList.add('active')

            if (tab === 'feed') {
                const reqId = feedTabGuard.next()
                appStore.setState({
                    filter: 'feed',
                    feedData: [],
                    feedOffset: 0,
                    feedHasMore: false,
                    feedLoading: true,
                    feedError: null,
                })
                try {
                    const feed = await SocialService.getGlobalFeed({ offset: 0, limit: FEED_PAGE_SIZE })
                    if (!feedTabGuard.isLatest(reqId) || appStore.get().filter !== 'feed') return
                    const { user } = appStore.get()
                    const baseState = {
                        filter: 'feed',
                        feedData: feed,
                        feedOffset: Number(feed.nextOffset) || feed.length,
                        feedHasMore: Boolean(feed.hasMore),
                        feedLoading: false,
                        feedError: null,
                    }
                    if (user) {
                        const likes = await SocialService.getUserLikes(user.id)
                        if (!feedTabGuard.isLatest(reqId) || appStore.get().filter !== 'feed') return
                        runViewTransition(() => appStore.setState({ ...baseState, userLikes: likes }))
                    } else {
                        runViewTransition(() => appStore.setState(baseState))
                    }
                } catch (err) {
                    if (!feedTabGuard.isLatest(reqId)) return
                    console.error('Erro ao carregar feed:', err)
                    appStore.setState({
                        feedLoading: false,
                        feedHasMore: false,
                        feedError: 'Não foi possível carregar o Feed Social.',
                    })
                    showToast('Erro no feed.', 'error')
                }
            } else {
                feedTabGuard.next()
                runViewTransition(() =>
                    appStore.setState({
                        filter: tab,
                        paginationLimit: getInitialPaginationLimit(),
                    }),
                )
            }
        })
    })

    const searchInput = document.getElementById('searchInput')
    if (searchInput) {
        let debounceTimer
        searchInput.addEventListener('input', (e) => {
            clearTimeout(debounceTimer)
            debounceTimer = setTimeout(() => {
                appStore.setState({
                    searchTerm: e.target.value,
                    paginationLimit: getInitialPaginationLimit(),
                })
            }, 300) // 300ms debounce
        })
    }

    setupAdvancedFilters()
}

// --- ADVANCED FILTERS SETUP ---
const setupAdvancedFilters = () => {
    // 1. Initial Render & Listener for Data Changes
    let lastGamesLength = -1
    appStore.subscribe((state) => {
        if (state.allGamesStats && state.allGamesStats.length > 0 && state.allGamesStats.length !== lastGamesLength) {
            lastGamesLength = state.allGamesStats.length
            renderFacetButtons(state.allGamesStats, 'platformFilters', 'platform')
            renderFacetButtons(state.allGamesStats, 'statusFilters', 'status')
            renderFacetButtons(state.allGamesStats, 'genreFilters', 'genre')
            renderFacetButtons(state.allGamesStats, 'subgenreFilters', 'subgenre')
            updateFacets()
        }
    })

    // 1b. Static Tag Buttons
    document.querySelectorAll('#tagFilters .tag-filter-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            btn.classList.toggle('active')
            updateFacets()
        })
    })

    // 2. Dual Range Sliders Controller (Tracks, Fills, Displays & Clamping)
    const setupDualSlider = (minId, maxId, fillId, minDispId, maxDispId, limit) => {
        const sMin = document.getElementById(minId)
        const sMax = document.getElementById(maxId)
        const fill = document.getElementById(fillId)
        const dMin = document.getElementById(minDispId)
        const dMax = document.getElementById(maxDispId)

        if (!sMin || !sMax) return

        const updateVisuals = () => {
            let vMin = parseFloat(sMin.value) || 0
            let vMax = parseFloat(sMax.value) || limit

            if (vMin > vMax) {
                // Clamping: impede inversão
                if (document.activeElement === sMin) {
                    sMax.value = vMin
                    vMax = vMin
                } else {
                    sMin.value = vMax
                    vMin = vMax
                }
            }

            if (dMin) dMin.textContent = Math.round(vMin)
            if (dMax) dMax.textContent = Math.round(vMax)

            if (fill) {
                const leftPct = (vMin / limit) * 100
                const widthPct = Math.max(0, ((vMax - vMin) / limit) * 100)
                fill.style.left = `${leftPct}%`
                fill.style.width = `${widthPct}%`
            }
        }

        sMin.addEventListener('input', () => {
            updateVisuals()
            updateFacets()
        })
        sMax.addEventListener('input', () => {
            updateVisuals()
            updateFacets()
        })

        // Inicialização dos visuais
        updateVisuals()
    }

    setupDualSlider('filterMcMin', 'filterMcMax', 'mcRangeFill', 'mcMinDisplay', 'mcMaxDisplay', 100)
    setupDualSlider(
        'filterPriceMin',
        'filterPriceMax',
        'priceRangeFill',
        'priceMinDisplay',
        'priceMaxDisplay',
        10000,
        10,
    )
    setupDualSlider('filterTimeMin', 'filterTimeMax', 'timeRangeFill', 'timeMinDisplay', 'timeMaxDisplay', 500)

    // 3. Render Active Filter Chips (Barra Principal + Header do Drawer)
    let lastRenderedFiltersJson = ''
    appStore.subscribe((state) => {
        const filters = state.advancedFilters
        const filtersJson = JSON.stringify(filters || {})
        if (filtersJson === lastRenderedFiltersJson) return
        lastRenderedFiltersJson = filtersJson

        const containers = [
            document.getElementById('activeFiltersContainer'),
            document.getElementById('fdActiveChips'),
        ].filter(Boolean)

        if (containers.length === 0) return

        if (!filters) {
            containers.forEach((c) => {
                c.innerHTML = ''
                c.classList.add('hidden')
            })
            return
        }

        containers.forEach((container) => {
            container.innerHTML = ''
            let hasChips = false

            const createChip = (text, removeCallback) => {
                hasChips = true
                const chip = document.createElement('div')
                chip.className = 'filter-chip badge'
                chip.style.display = 'inline-flex'
                chip.style.alignItems = 'center'
                chip.style.gap = '8px'
                chip.style.background = 'rgba(255, 255, 255, 0.1)'
                chip.style.border = '1px solid rgba(255, 255, 255, 0.2)'
                chip.style.borderRadius = '16px'
                chip.style.padding = '4px 10px'
                chip.style.fontSize = '0.8rem'
                chip.style.cursor = 'pointer'
                chip.innerHTML = `<span>${escapeHtml(text)}</span> <i class="fa-solid fa-xmark" style="font-size:0.8em; opacity:0.7"></i>`
                chip.addEventListener('click', (e) => {
                    e.stopPropagation()
                    removeCallback()
                })
                container.appendChild(chip)
            }

            // Arrays com desestruturação defensiva
            ;(filters.platforms || []).forEach((p) =>
                createChip(`Plataforma: ${p}`, () => removeFilter('platforms', p)),
            )
            ;(filters.statuses || []).forEach((s) => createChip(`Status: ${s}`, () => removeFilter('statuses', s)))
            ;(filters.genres || []).forEach((g) => createChip(`Gênero: ${g}`, () => removeFilter('genres', g)))
            ;(filters.subgenres || []).forEach((s) => createChip(`Sub: ${s}`, () => removeFilter('subgenres', s)))
            ;(filters.tags || []).forEach((t) => createChip(`${t}`, () => removeFilter('tags', t)))

            // Ranges
            const isRangeChanged = (arr, def) => Array.isArray(arr) && (arr[0] !== def[0] || arr[1] !== def[1])

            if (isRangeChanged(filters.priceRange, [0, 10000])) {
                createChip(`Preço: R$${filters.priceRange[0]} - R$${filters.priceRange[1]}`, () =>
                    resetRange('priceRange', [0, 10000]),
                )
            }
            if (isRangeChanged(filters.metacriticRange, [0, 100])) {
                createChip(`Metacritic: ${filters.metacriticRange[0]} - ${filters.metacriticRange[1]}`, () =>
                    resetRange('metacriticRange', [0, 100]),
                )
            }
            if (isRangeChanged(filters.timeRange, [0, 500])) {
                createChip(`Tempo: ${filters.timeRange[0]}h - ${filters.timeRange[1]}h`, () =>
                    resetRange('timeRange', [0, 500]),
                )
            }

            if (hasChips) {
                container.classList.remove('hidden')
                container.style.display = 'flex'
            } else {
                container.classList.add('hidden')
                container.style.display = 'none'
            }
        })
    })

    // 4. Helpers de Remoção e Reset
    const removeFilter = (category, value) => {
        const current = appStore.get().advancedFilters || {}
        const currentArr = Array.isArray(current[category]) ? current[category] : []
        const newArr = currentArr.filter((v) => v !== value)
        const newFilters = { ...current, [category]: newArr }

        // Sincroniza classes no DOM
        if (category === 'tags') {
            document
                .querySelectorAll(`#tagFilters .tag-filter-btn[data-tag="${value}"]`)
                .forEach((b) => b.classList.remove('active'))
        } else {
            const classMap = {
                platforms: 'platform-filter-btn',
                statuses: 'status-filter-btn',
                genres: 'genre-filter-btn',
                subgenres: 'subgenre-filter-btn',
            }
            const cls = classMap[category]
            if (cls) {
                document.querySelectorAll(`.${cls}[data-value="${value}"]`).forEach((b) => b.classList.remove('active'))
            }
        }

        appStore.setState({ advancedFilters: newFilters, paginationLimit: getInitialPaginationLimit() })
        updateFilterBadge(newFilters)
        updateFacets()
    }

    const resetRange = (category, defaultVal) => {
        const current = appStore.get().advancedFilters || {}
        const newFilters = { ...current, [category]: defaultVal }

        if (category === 'priceRange') {
            setSliderVal('filterPriceMin', defaultVal[0])
            setSliderVal('filterPriceMax', defaultVal[1])
        } else if (category === 'metacriticRange') {
            setSliderVal('filterMcMin', defaultVal[0])
            setSliderVal('filterMcMax', defaultVal[1])
        } else if (category === 'timeRange') {
            setSliderVal('filterTimeMin', defaultVal[0])
            setSliderVal('filterTimeMax', defaultVal[1])
        }

        appStore.setState({ advancedFilters: newFilters, paginationLimit: getInitialPaginationLimit() })
        updateFilterBadge(newFilters)
        updateFacets()
    }

    const setSliderVal = (id, val) => {
        const el = document.getElementById(id)
        if (el) {
            el.value = val
            el.dispatchEvent(new Event('input'))
        }
    }

    // 5. Busca Interna em Gêneros e Subgêneros
    const setupFilterSearch = (inputId, containerId) => {
        const input = document.getElementById(inputId)
        const container = document.getElementById(containerId)
        if (!input || !container) return

        input.addEventListener('input', (e) => {
            const query = e.target.value.toLowerCase().trim()
            Array.from(container.children).forEach((btn) => {
                const val = (btn.dataset.value || '').toLowerCase()
                const matches = !query || val.includes(query)
                btn.classList.toggle('hidden-by-search', !matches)
            })
            updateFacets()
        })
    }
    setupFilterSearch('genreSearch', 'genreFilters')
    setupFilterSearch('subgenreSearch', 'subgenreFilters')

    // 6. Botão Limpar Filtros
    const btnClear = document.getElementById('btnClearFilters')
    if (btnClear) {
        btnClear.addEventListener('click', () => {
            document.querySelectorAll('.tag-filter-btn.active').forEach((b) => b.classList.remove('active'))

            const sMcMin = document.getElementById('filterMcMin')
            const sMcMax = document.getElementById('filterMcMax')
            const sPrMin = document.getElementById('filterPriceMin')
            const sPrMax = document.getElementById('filterPriceMax')
            const sTmMin = document.getElementById('filterTimeMin')
            const sTmMax = document.getElementById('filterTimeMax')

            if (sMcMin) sMcMin.value = 0
            if (sMcMax) sMcMax.value = 100
            if (sPrMin) sPrMin.value = 0
            if (sPrMax) sPrMax.value = 10000
            if (sTmMin) sTmMin.value = 0
            if (sTmMax) sTmMax.value = 500

            // Dispara input para atualizar visuais
            ;[sMcMin, sPrMin, sTmMin].forEach((el) => el && el.dispatchEvent(new Event('input')))

            // Limpa buscas de texto
            const gSearch = document.getElementById('genreSearch')
            const sgSearch = document.getElementById('subgenreSearch')
            if (gSearch) {
                gSearch.value = ''
                gSearch.dispatchEvent(new Event('input'))
            }
            if (sgSearch) {
                sgSearch.value = ''
                sgSearch.dispatchEvent(new Event('input'))
            }

            const sortSelect = document.getElementById('filterSortBy')
            if (sortSelect) sortSelect.value = 'title'

            const cleanFilters = {
                platforms: [],
                statuses: [],
                genres: [],
                subgenres: [],
                tags: [],
                priceRange: [0, 10000],
                metacriticRange: [0, 100],
                timeRange: [0, 500],
                sortBy: 'title',
            }

            appStore.setState({
                advancedFilters: cleanFilters,
                paginationLimit: getInitialPaginationLimit(),
            })

            updateFilterBadge(cleanFilters)
            updateFacets()
            showToast('Filtros limpos', 'info')
        })
    }

    // 7. Dropdown de Ordenação
    const sortSelect = document.getElementById('filterSortBy')
    if (sortSelect) {
        sortSelect.addEventListener('change', (e) => {
            const current = appStore.get().advancedFilters || {}
            appStore.setState({
                advancedFilters: { ...current, sortBy: e.target.value },
                paginationLimit: getInitialPaginationLimit(),
            })
        })
    }
}

// --- FACET LOGIC ---
const renderFacetButtons = (allGames, containerId, type) => {
    const container = document.getElementById(containerId)
    if (!container) return

    const counts = new Map()
    allGames.forEach((g) => {
        if (type === 'platform') {
            if (g.platform) counts.set(g.platform, (counts.get(g.platform) || 0) + 1)
        } else if (type === 'status') {
            if (g.status) counts.set(g.status, (counts.get(g.status) || 0) + 1)
        } else if (type === 'genre' || type === 'subgenre') {
            const prefix = type === 'genre' ? 'Genre:' : 'Sub:'
            g.tags?.forEach((t) => {
                if (t.startsWith(prefix)) {
                    const val = t.substring(prefix.length)
                    counts.set(val, (counts.get(val) || 0) + 1)
                }
            })
            if (type === 'genre' && g.genre && !counts.has(g.genre)) {
                counts.set(g.genre, (counts.get(g.genre) || 0) + 1)
            }
        }
    })

    if (type === 'subgenre') {
        const subSection = document.getElementById('subgenreSection')
        if (subSection) {
            subSection.style.display = counts.size > 0 ? 'block' : 'none'
        }
    }

    const sorted = [...counts.keys()].sort((a, b) => {
        const countDiff = (counts.get(b) || 0) - (counts.get(a) || 0)
        if (countDiff !== 0) return countDiff
        return a.localeCompare(b)
    })

    if (container.children.length === 0) {
        sorted.forEach((val) => {
            const btn = document.createElement('button')
            btn.type = 'button'
            btn.className = `tag-filter-btn ${type}-filter-btn`
            btn.dataset.value = val
            btn.innerHTML = `${escapeHtml(val)} <span class="facet-count" style="font-size:0.85em; opacity:0.6; margin-left:4px;">(${counts.get(val)})</span>`
            btn.addEventListener('click', () => {
                btn.classList.toggle('active')
                updateFacets()
            })
            container.appendChild(btn)
        })
    }
}

const FACET_GROUP_IDS = {
    platforms: 'platformFilters',
    statuses: 'statusFilters',
    genres: 'genreFilters',
    subgenres: 'subgenreFilters',
}

let commitFiltersTimer = null
const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// Debounce + dedupe: so dispara re-render completo (grid/KPIs/grafico) se os filtros realmente mudaram
const commitFilters = (filters) => {
    clearTimeout(commitFiltersTimer)
    commitFiltersTimer = setTimeout(() => {
        const current = appStore.get().advancedFilters || {}
        if (Object.keys(filters).every((key) => sameValue(current[key], filters[key]))) return
        appStore.setState({ advancedFilters: { ...current, ...filters }, paginationLimit: getInitialPaginationLimit() })
    }, 120)
}

const updateFacets = () => {
    const state = appStore.get()
    const allGames = state.allGamesStats || []
    const stored = state.advancedFilters || {}
    const currentDOMFilters = getFiltersFromDOM()

    // Store e a fonte da verdade enquanto os botoes do grupo ainda nao existem no DOM
    for (const [key, containerId] of Object.entries(FACET_GROUP_IDS)) {
        const container = document.getElementById(containerId)
        if (!container || container.children.length === 0) {
            currentDOMFilters[key] = Array.isArray(stored[key]) ? stored[key] : []
        }
    }

    const subset = applyAdvancedFilters(allGames, currentDOMFilters)

    commitFilters(currentDOMFilters)
    updateFilterBadge(currentDOMFilters)

    const resultCountEl = document.getElementById('fdResultCount')
    if (resultCountEl) {
        resultCountEl.innerHTML = `${subset.length} jogos <small>correspondentes</small>`
    }

    const getCounts = (games, type) => {
        const counts = new Map()
        games.forEach((g) => {
            if (type === 'platform') {
                if (g.platform) counts.set(g.platform, (counts.get(g.platform) || 0) + 1)
            } else if (type === 'status') {
                if (g.status) counts.set(g.status, (counts.get(g.status) || 0) + 1)
            } else {
                const prefix = type === 'genre' ? 'Genre:' : 'Sub:'
                g.tags?.forEach((t) => {
                    if (t.startsWith(prefix)) {
                        const val = t.substring(prefix.length)
                        counts.set(val, (counts.get(val) || 0) + 1)
                    }
                })
                if (type === 'genre' && g.genre && !counts.has(g.genre)) {
                    counts.set(g.genre, (counts.get(g.genre) || 0) + 1)
                }
            }
        })
        return counts
    }

    const updateGroup = (containerId, countsMap) => {
        const container = document.getElementById(containerId)
        if (!container) return

        Array.from(container.children).forEach((btn) => {
            if (btn.classList.contains('hidden-by-search')) {
                btn.style.display = 'none'
                return
            }

            const val = btn.dataset.value
            const isActive = btn.classList.contains('active')
            const count = countsMap.get(val) || 0

            if (isActive || count > 0) {
                btn.style.display = 'inline-block'
                const countSpan = btn.querySelector('.facet-count')
                if (countSpan) countSpan.textContent = `(${count})`
                btn.style.opacity = count === 0 && !isActive ? '0.45' : '1'
            } else {
                btn.style.display = 'none'
            }
        })
    }

    updateGroup('platformFilters', getCounts(subset, 'platform'))
    updateGroup('statusFilters', getCounts(subset, 'status'))
    updateGroup('genreFilters', getCounts(subset, 'genre'))
    updateGroup('subgenreFilters', getCounts(subset, 'subgenre'))
}

const getFiltersFromDOM = () => {
    const getActive = (cls) => Array.from(document.querySelectorAll(`.${cls}.active`)).map((b) => b.dataset.value)

    const sMcMin = document.getElementById('filterMcMin')
    const sMcMax = document.getElementById('filterMcMax')
    const sPrMin = document.getElementById('filterPriceMin')
    const sPrMax = document.getElementById('filterPriceMax')
    const sTmMin = document.getElementById('filterTimeMin')
    const sTmMax = document.getElementById('filterTimeMax')

    return {
        platforms: getActive('platform-filter-btn'),
        statuses: getActive('status-filter-btn'),
        genres: getActive('genre-filter-btn'),
        subgenres: getActive('subgenre-filter-btn'),
        tags: Array.from(document.querySelectorAll('#tagFilters .tag-filter-btn.active')).map((b) => b.dataset.tag),
        priceRange: [parseFloat(sPrMin?.value || 0), parseFloat(sPrMax?.value || 10000)],
        metacriticRange: [parseInt(sMcMin?.value || 0), parseInt(sMcMax?.value || 100)],
        timeRange: [parseInt(sTmMin?.value || 0), parseInt(sTmMax?.value || 500)],
        sortBy: document.getElementById('filterSortBy')?.value || 'title',
    }
}

const updateFilterBadge = (filters) => {
    const badge = document.getElementById('filterCountBadge')
    if (!badge) return

    if (!filters) {
        badge.style.display = 'none'
        return
    }

    let count =
        (filters.platforms?.length || 0) +
        (filters.statuses?.length || 0) +
        (filters.genres?.length || 0) +
        (filters.subgenres?.length || 0) +
        (filters.tags?.length || 0)

    if (Array.isArray(filters.priceRange) && (filters.priceRange[0] > 0 || filters.priceRange[1] < 10000)) {
        count++
    }
    if (
        Array.isArray(filters.metacriticRange) &&
        (filters.metacriticRange[0] > 0 || filters.metacriticRange[1] < 100)
    ) {
        count++
    }
    if (Array.isArray(filters.timeRange) && (filters.timeRange[0] > 0 || filters.timeRange[1] < 500)) {
        count++
    }

    if (count > 0) {
        badge.textContent = `${count}`
        badge.style.display = 'inline-block'
    } else {
        badge.style.display = 'none'
    }
}

const setupAuthEvents = () => {
    if (authEventsInitialized) return
    authEventsInitialized = true

    document.getElementById('btnOpenAddModal').onclick = () => openGameModal()
    document.getElementById('gameForm').onsubmit = handleFormSubmit
    document.getElementById('btnDeleteGame').onclick = handleDelete

    const profileForm = document.getElementById('profileEditForm')
    if (profileForm) {
        profileForm.onsubmit = async (e) => {
            e.preventDefault()
            const { user } = appStore.get()
            const avatarUrl = document.getElementById('editAvatar').value
            const btn = profileForm.querySelector('button')
            btn.innerText = 'SALVANDO...'
            btn.disabled = true
            try {
                await GameService.updateProfile(user.id, { avatar_url: avatarUrl })
                showToast('Perfil atualizado!')
                document.getElementById('profileEditModal').classList.add('hidden')
                loadData(user.id)
            } catch {
                showToast('Erro ao salvar.', 'error')
            } finally {
                btn.innerText = 'SALVAR ALTERAÇÕES'
                btn.disabled = false
            }
        }
    }

    setupRawgSearch()

    const tagsContainer = document.getElementById('tagsContainer')
    if (tagsContainer) {
        tagsContainer.addEventListener('click', (event) => {
            const chip = event.target.closest('.form-tag-chip[data-tag]')
            if (!chip) return
            formCollectibleTags = toggleFormCollectibleTag(formCollectibleTags, chip.dataset.tag)
            syncFormTagChips()
        })
    }

    const btnCancelForm = document.getElementById('btnCancelGameForm')
    if (btnCancelForm) {
        btnCancelForm.addEventListener('click', () => toggleModal(false))
    }

    const gameModalEl = document.getElementById('gameModal')
    if (gameModalEl) {
        gameModalEl.addEventListener('click', (event) => {
            if (event.target === gameModalEl) toggleModal(false)
        })
    }

    const inputStatus = document.getElementById('inputStatus')
    if (inputStatus) {
        inputStatus.onchange = (e) => syncFormPriceFields(e.target.value)
    }
}

const setupNicknameForm = () => {
    document.getElementById('nicknameForm').onsubmit = async (e) => {
        e.preventDefault()
        const nick = document.getElementById('inputNickname').value
        try {
            await GameService.createProfile(nick)
            document.getElementById('nicknameModal').classList.add('hidden')
            appStore.setState({ sharedProfileName: nick })
        } catch (err) {
            alert('Erro: ' + err.message)
        }
    }
}

window.editGame = (gameOrId) => openGameModal(gameOrId)

const openGameModal = (gameOrId = null) => {
    const resolvedId = gameOrId && typeof gameOrId === 'object' ? gameOrId.id : gameOrId
    const form = document.getElementById('gameForm')
    form.reset()
    document.getElementById('apiResults').classList.add('hidden')
    document.getElementById('soldGroup').classList.add('hidden')

    formCollectibleTags = []
    formPreservedTags = []
    syncFormTagChips()
    updateFormCoverPreview('')
    renderFormHltbSummary(null)

    const autoTagsInput = document.getElementById('inputAutoTags')
    if (autoTagsInput) autoTagsInput.value = '[]'
    const metacriticInput = document.getElementById('inputMetacritic')
    if (metacriticInput) metacriticInput.value = ''

    editingId = resolvedId || null
    const kickerEl = document.getElementById('modalKicker')

    if (editingId) {
        document.getElementById('modalTitle').textContent = 'Editar Jogo'
        if (kickerEl) kickerEl.textContent = 'Editar cadastro no cofre'
        document.getElementById('btnDeleteGame').classList.remove('hidden')

        // Busca em allGamesStats pois 'games' pode estar filtrado/parcial
        const { allGamesStats } = appStore.get()
        const game =
            (allGamesStats ? allGamesStats.find((g) => String(g.id) === String(editingId)) : null) ||
            (gameOrId && typeof gameOrId === 'object' ? gameOrId : null)

        if (game) {
            updateFormCoverPreview(game.image_url)
            document.getElementById('inputGameName').value = game.title || ''
            const select = document.getElementById('inputPlatform')
            if (game.platform && ![...select.options].some((o) => o.value === game.platform)) {
                const opt = document.createElement('option')
                opt.value = game.platform
                opt.textContent = game.platform
                select.appendChild(opt)
            }
            select.value = game.platform || ''
            document.getElementById('inputStatus').value = game.status || 'Coleção'
            document.getElementById('inputPrice').value = game.price_paid ?? ''
            document.getElementById('inputSoldPrice').value = game.price_sold ?? ''
            document.getElementById('inputImage').value = game.image_url || ''
            if (metacriticInput) metacriticInput.value = game.metacritic ? String(game.metacritic) : ''

            const split = splitPreservedAndCollectibleTags(game.tags)
            formCollectibleTags = split.collectibleTags
            formPreservedTags = split.preservedTags
            syncFormTagChips()
            document.getElementById('inputPlaytime').value = split.playtimeHours
            renderFormHltbSummary(split.hltbSummary)

            syncFormPriceFields(game.status)
        }
    } else {
        document.getElementById('modalTitle').textContent = 'Adicionar Jogo'
        if (kickerEl) kickerEl.textContent = 'Novo no cofre'
        document.getElementById('btnDeleteGame').classList.add('hidden')
        const select = document.getElementById('inputPlatform')
        select.innerHTML = '<option value="" disabled selected>Selecione a plataforma...</option>'
        DEFAULT_PLATFORMS.forEach((p) => {
            const opt = document.createElement('option')
            opt.value = p
            opt.textContent = p
            select.appendChild(opt)
        })

        const defaultStatus = getDefaultStatusForFilter(appStore.get().filter)
        const statusSelect = document.getElementById('inputStatus')
        if (statusSelect) statusSelect.value = defaultStatus
        syncFormPriceFields(defaultStatus)
    }
    toggleModal(true)
}

const handleFormSubmit = async (e) => {
    e.preventDefault()
    const btn = e.target.querySelector('button[type="submit"]')
    const oldText = btn.textContent

    const rawPricePaid = document.getElementById('inputPrice').value
    const rawPriceSold = document.getElementById('inputSoldPrice').value
    const rawTitle = document.getElementById('inputGameName').value
    const rawPlatform = document.getElementById('inputPlatform').value || 'Outros'
    const rawStatus = document.getElementById('inputStatus').value
    const rawImage = document.getElementById('inputImage').value
    const rawMetacritic = document.getElementById('inputMetacritic')?.value ?? ''

    const preCheck = sanitizeGameFormPayload({
        title: rawTitle,
        platform: rawPlatform,
        status: rawStatus,
        pricePaid: rawPricePaid,
        priceSold: rawPriceSold,
        imageUrl: rawImage,
        metacritic: rawMetacritic,
        tags: [],
    })
    if (!preCheck.valid) {
        showToast(preCheck.error, 'error')
        return
    }

    const { title, platform } = preCheck.payload

    btn.textContent = 'Verificando...'
    btn.disabled = true

    try {
        const currentUser = appStore.get().user
        if (!currentUser) throw new Error('Usuário não autenticado.')

        if (!editingId) {
            const { allGamesStats } = appStore.get()
            const normalize = (s) => s.toLowerCase().trim()
            const isDup =
                allGamesStats &&
                allGamesStats.some((g) => normalize(g.title) === normalize(title) && g.platform === platform)

            if (isDup) {
                showToast(`Você já tem "${title}" para ${platform}.`, 'warning')
                return
            }
        }

        btn.textContent = 'Salvando...'

        const autoTags = JSON.parse(document.getElementById('inputAutoTags')?.value || '[]')
        const playtimeHours = document.getElementById('inputPlaytime').value
        let finalTags = mergeFormTagsForSave({
            collectibleTags: formCollectibleTags,
            preservedTags: formPreservedTags,
            autoTags,
            playtimeHours,
        })

        // Garante injeção de HLTB se ausente
        const hasHltb = finalTags.some((t) => t.toLowerCase().startsWith('hltb:'))
        if (!hasHltb && typeof HLTBService !== 'undefined') {
            btn.textContent = 'Buscando horas...'
            let hltbSuccess = false
            try {
                const hltbData = await HLTBService.search(title)
                if (hltbData && (hltbData.mainStory > 0 || hltbData.mainExtras > 0)) {
                    if (hltbData.mainStory > 0) finalTags.push(`hltb:main:${hltbData.mainStory}h`)
                    if (hltbData.mainExtras > 0) finalTags.push(`hltb:extras:${hltbData.mainExtras}h`)
                    if (hltbData.completionist > 0) finalTags.push(`hltb:100:${hltbData.completionist}h`)
                    hltbSuccess = true
                }
            } catch (hltbErr) {
                console.warn('HLTB form fallback:', hltbErr)
            }

            if (!hltbSuccess && typeof GameService !== 'undefined') {
                try {
                    const rawgData = await GameService.getGameDetails(title)
                    if (rawgData && rawgData.playtime && rawgData.playtime > 0) {
                        finalTags.push(`hltb:main:${rawgData.playtime}h`)
                    }
                } catch (fallbackError) {
                    console.error('Erro no fallback do RAWG', fallbackError)
                }
            }

            btn.textContent = 'Salvando...'
        }

        const sanitized = sanitizeGameFormPayload({
            title: rawTitle,
            platform: rawPlatform,
            status: rawStatus,
            pricePaid: rawPricePaid,
            priceSold: rawPriceSold,
            imageUrl: rawImage,
            metacritic: rawMetacritic,
            tags: finalTags,
        })

        if (editingId) await GameService.updateGame(editingId, sanitized.payload)
        else await GameService.addGame(sanitized.payload)
        invalidateDiscoveryCaches({ removedTitleKey: sanitized.payload.title })
        showToast('Jogo salvo com sucesso!')
        toggleModal(false)
        if (currentUser) loadData(currentUser.id)
    } catch (error) {
        console.error(error)
        showToast('Erro: ' + error.message, 'error')
    } finally {
        btn.textContent = oldText
        btn.disabled = false
    }
}

let deleteConfirmTimeout = null
const handleDelete = async (e) => {
    const btn = e.target

    // Primeiro clique: Pede confirmação visual no próprio botão
    if (btn.innerText.trim() !== 'CERTEZA?') {
        const originalText = btn.innerHTML
        btn.innerText = 'CERTEZA?'

        clearTimeout(deleteConfirmTimeout)
        deleteConfirmTimeout = setTimeout(() => {
            btn.innerHTML = originalText
        }, 3000)
        return
    }

    // Segundo clique: Executa a exclusão
    clearTimeout(deleteConfirmTimeout)
    btn.innerText = 'EXCLUINDO...'

    try {
        await GameService.deleteGame(editingId)
        invalidateDiscoveryCaches({ clearAll: true })
        toggleModal(false)
        const { user } = appStore.get()
        if (user) loadData(user.id)
        showToast('Excluído com sucesso!')
    } catch (error) {
        console.error('Erro ao excluir jogo:', error)
        showToast('Erro ao excluir: ' + (error.message || 'Desconhecido'), 'error')
    } finally {
        btn.innerText = 'Excluir'
    }
}

// --- DEAL HUNTER ENGINE ---
window.runDealHunter = async () => {
    const { allGamesStats } = appStore.get()
    if (!allGamesStats) return

    // Filter Wishlist items
    const wishlist = allGamesStats.filter((g) => g.status === 'Desejado')
    if (wishlist.length === 0) {
        showToast('Sua Wishlist está vazia.', 'info')
        return
    }

    const btn = document.getElementById('btnDealHunter')
    if (btn) {
        btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> 0%'
        btn.disabled = true
    }

    showToast(`Iniciando busca para ${wishlist.length} jogos...`, 'info')

    let dealsFound = 0

    // Process sequentially with delay to respect API Rate Limits (CheapShark is sensitive)
    for (let i = 0; i < wishlist.length; i++) {
        const game = wishlist[i]

        // Update UI Progress
        const percent = Math.floor(((i + 1) / wishlist.length) * 100)
        if (btn) btn.innerHTML = `<i class="fa-solid fa-circle-notch fa-spin"></i> ${percent}%`

        try {
            const deal = await PriceService.getLowestPrice(game.title)

            if (deal) {
                // If Target (price_paid) is 0 or null, we assume any deal is interesting,
                // OR we could require a target. Let's assume target is required for "DEAL" badge.
                const target = game.price_paid || 0

                // Logic: If price < target OR (no target & savings > 50%)
                if ((target > 0 && deal.price < target) || (target === 0 && deal.savings >= 50)) {
                    dealsFound++
                    game.latest_deal = deal
                }
            }
        } catch (e) {
            console.warn(`Erro ao buscar oferta para ${game.title}`, e)
        }

        // DELAY: 1.2 seconds between requests to avoid 429 Errors
        await new Promise((r) => setTimeout(r, 1200))
    }

    // Force Reactivity
    appStore.setState({ allGamesStats: [...allGamesStats] })

    if (btn) {
        btn.innerHTML = '<i class="fa-solid fa-tags"></i> Buscar Ofertas'
        btn.disabled = false
    }

    if (dealsFound > 0) {
        showToast(`Sucesso! ${dealsFound} ofertas encontradas.`, 'success')
    } else {
        showToast('Busca finalizada. Nenhuma oferta nova.', 'info')
    }
}

// ===== COMPARE COLLECTIONS HANDLERS =====

let compareData = { myGames: [], friendGames: [], friendProfile: null }

const handleCompareClick = async () => {
    const { user } = appStore.get()
    if (!user) {
        showToast('Faça login para comparar coleções!', 'error')
        return
    }

    // Reset modal state
    document.getElementById('compareFriendSelector').classList.remove('hidden')
    document.getElementById('compareResults').classList.add('hidden')
    document.getElementById('compareBackBtn').classList.add('hidden')

    // Show modal
    document.getElementById('compareModal').classList.remove('hidden')

    // Load friends
    await loadCompareFriends(user.id)
}

const loadCompareFriends = async (userId) => {
    const container = document.getElementById('compareFriendsList')
    container.innerHTML =
        '<div style="color: #888; text-align: center; padding: 20px; grid-column: 1/-1;"><i class="fa-solid fa-spinner fa-spin"></i> Carregando amigos...</div>'

    try {
        const friends = await SocialService.getNetwork(userId, 'following')

        if (!friends || friends.length === 0) {
            container.innerHTML = `
                <div style="color: #888; text-align: center; padding: 30px; grid-column: 1/-1;">
                    <i class="fa-solid fa-user-plus" style="font-size: 2rem; margin-bottom: 10px; display: block; opacity: 0.5;"></i>
                    Você ainda não segue ninguém.<br>
                    <span style="font-size: 0.8rem;">Siga outros usuários para comparar coleções!</span>
                </div>`
            return
        }

        container.innerHTML = friends
            .map((friend) => {
                const safeNick = escapeHtml(friend.nickname || 'usuario')
                const safeInitial = escapeHtml(friend.nickname ? friend.nickname[0].toUpperCase() : '?')
                return `
            <div class="compare-friend-card"
                 data-friend-id="${escapeHtml(friend.id)}"
                 data-friend-nickname="${safeNick}"
                 style="background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); border-radius: 12px; padding: 15px; text-align: center; cursor: pointer; transition: all 0.2s;"
                 onmouseover="this.style.background='rgba(139,92,246,0.2)'; this.style.borderColor='rgba(139,92,246,0.5)'"
                 onmouseout="this.style.background='rgba(255,255,255,0.05)'; this.style.borderColor='rgba(255,255,255,0.1)'">
                <div style="width: 50px; height: 50px; border-radius: 50%; background: linear-gradient(135deg, #8b5cf6, #3b82f6); margin: 0 auto 8px; display: flex; align-items: center; justify-content: center; font-size: 1.2rem; font-weight: bold; color: white;">
                    ${safeInitial}
                </div>
                <div style="color: white; font-size: 0.85rem; font-weight: 500;">@${safeNick}</div>
            </div>
        `
            })
            .join('')

        container.querySelectorAll('.compare-friend-card').forEach((card) => {
            card.addEventListener('click', () => {
                window.startComparison(card.dataset.friendId, card.dataset.friendNickname)
            })
        })
    } catch (error) {
        console.error('Error loading friends:', error)
        container.innerHTML =
            '<div style="color: #ef4444; text-align: center; padding: 20px; grid-column: 1/-1;"><i class="fa-solid fa-exclamation-triangle"></i> Erro ao carregar amigos</div>'
    }
}

window.startComparison = async (friendId, friendNickname) => {
    const { user, userProfile, allGamesStats } = appStore.get()
    if (!user) return

    // Use allGamesStats instead of games to get the FULL collection
    const myGames = allGamesStats || []

    // Show loading in results area
    document.getElementById('compareFriendSelector').classList.add('hidden')
    document.getElementById('compareResults').classList.remove('hidden')
    document.getElementById('compareBackBtn').classList.remove('hidden')
    document.getElementById('compareGamesList').innerHTML =
        '<div style="color: #888; text-align: center; padding: 30px;"><i class="fa-solid fa-spinner fa-spin"></i> Comparando coleções...</div>'

    try {
        // Fetch friend's games
        const friendGames = await GameService.fetchStatsOnly(friendId)

        // Store for tab switching
        compareData = {
            myGames: myGames,
            friendGames: friendGames || [],
            friendProfile: { id: friendId, nickname: friendNickname },
        }

        // Calculate comparison
        const myTitles = new Set(compareData.myGames.map((g) => g.title.toLowerCase()))
        const friendTitles = new Set(compareData.friendGames.map((g) => g.title.toLowerCase()))

        const commonGames = compareData.myGames.filter((g) => friendTitles.has(g.title.toLowerCase()))
        const myExclusive = compareData.myGames.filter((g) => !friendTitles.has(g.title.toLowerCase()))
        const friendExclusive = compareData.friendGames.filter((g) => !myTitles.has(g.title.toLowerCase()))

        // Store for tab switching
        compareData.common = commonGames
        compareData.myExclusive = myExclusive
        compareData.friendExclusive = friendExclusive

        // Update UI
        document.getElementById('compareMyName').textContent = '@' + (userProfile?.nickname || 'você')
        document.getElementById('compareMyCount').textContent = compareData.myGames.length
        document.getElementById('compareFriendName').textContent = '@' + friendNickname
        document.getElementById('compareFriendCount').textContent = compareData.friendGames.length

        document.getElementById('compareCommonCount').textContent = commonGames.length
        document.getElementById('compareMyExclusiveCount').textContent = myExclusive.length
        document.getElementById('compareFriendExclusiveCount').textContent = friendExclusive.length

        // Show common games by default
        switchCompareTab('common')
    } catch (error) {
        console.error('Comparison error:', error)
        document.getElementById('compareGamesList').innerHTML =
            '<div style="color: #ef4444; text-align: center; padding: 20px;"><i class="fa-solid fa-exclamation-triangle"></i> Erro ao comparar coleções</div>'
    }
}

window.switchCompareTab = (tab) => {
    // Update card highlights
    ;['compareCommonCard', 'compareMyExclusiveCard', 'compareFriendExclusiveCard'].forEach((id) => {
        document.getElementById(id).style.transform = 'scale(1)'
        document.getElementById(id).style.boxShadow = 'none'
    })

    const activeCard =
        tab === 'common'
            ? 'compareCommonCard'
            : tab === 'mine'
              ? 'compareMyExclusiveCard'
              : 'compareFriendExclusiveCard'
    document.getElementById(activeCard).style.transform = 'scale(1.05)'
    document.getElementById(activeCard).style.boxShadow = '0 0 20px rgba(139,92,246,0.3)'

    // Get games for this tab
    let games, title, emptyMsg
    if (tab === 'common') {
        games = compareData.common
        title = 'Jogos em Comum'
        emptyMsg = 'Vocês não têm jogos em comum'
    } else if (tab === 'mine') {
        games = compareData.myExclusive
        title = 'Jogos que só você tem'
        emptyMsg = 'Todos os seus jogos estão na coleção do amigo'
    } else {
        games = compareData.friendExclusive
        title = 'Jogos que só o amigo tem'
        emptyMsg = 'O amigo não tem jogos exclusivos'
    }

    // Render games
    const container = document.getElementById('compareGamesList')

    if (!games || games.length === 0) {
        container.innerHTML = `<div style="color: #888; text-align: center; padding: 30px;">${emptyMsg}</div>`
        return
    }

    const fallbackThumb = DEFAULT_GAME_COVER_DATA_URI
    const COMPARE_BATCH = 50
    let visibleCount = Math.min(COMPARE_BATCH, games.length)

    const createCompareThumb = (g) => {
        const item = document.createElement('div')
        item.className = 'compare-thumb-item'
        item.title = g.title || ''

        const img = document.createElement('img')
        img.src = sanitizeUrl(g.image_url, fallbackThumb)
        img.loading = 'lazy'
        img.decoding = 'async'
        img.alt = g.title || ''
        img.className = 'compare-thumb-img'
        img.onerror = () => applySafeImageFallback(img)

        const caption = document.createElement('div')
        caption.className = 'compare-thumb-caption'
        const rawTitle = g.title || ''
        caption.textContent = rawTitle.length > 10 ? rawTitle.substring(0, 10) + '...' : rawTitle

        item.appendChild(img)
        item.appendChild(caption)
        return item
    }

    container.innerHTML = ''
    const headerDiv = document.createElement('div')
    headerDiv.className = 'compare-games-header'
    headerDiv.textContent = `${title} (${games.length})`

    const gridDiv = document.createElement('div')
    gridDiv.className = 'compare-games-grid'

    const initialFrag = document.createDocumentFragment()
    games.slice(0, visibleCount).forEach((g) => initialFrag.appendChild(createCompareThumb(g)))
    gridDiv.appendChild(initialFrag)

    container.appendChild(headerDiv)
    container.appendChild(gridDiv)

    if (games.length > visibleCount) {
        const moreWrap = document.createElement('div')
        moreWrap.className = 'compare-load-more-wrap'

        const moreBtn = document.createElement('button')
        moreBtn.type = 'button'
        moreBtn.className = 'btn-load-more-subtle'
        moreBtn.textContent = `Mostrar mais (+${games.length - visibleCount})`

        moreBtn.addEventListener('click', () => {
            const nextEnd = Math.min(visibleCount + COMPARE_BATCH, games.length)
            const frag = document.createDocumentFragment()
            games.slice(visibleCount, nextEnd).forEach((g) => frag.appendChild(createCompareThumb(g)))
            gridDiv.appendChild(frag)
            visibleCount = nextEnd

            const remaining = games.length - visibleCount
            if (remaining > 0) {
                moreBtn.textContent = `Mostrar mais (+${remaining})`
            } else {
                moreWrap.remove()
            }
        })

        moreWrap.appendChild(moreBtn)
        container.appendChild(moreWrap)
    }
}

window.resetCompareModal = () => {
    document.getElementById('compareFriendSelector').classList.remove('hidden')
    document.getElementById('compareResults').classList.add('hidden')
    document.getElementById('compareBackBtn').classList.add('hidden')
    compareData = { myGames: [], friendGames: [], friendProfile: null }
}
// CLEANUP FEED
// ===================================================================================================

window.cleanupFeed = async function () {
    const { user } = appStore.get()
    if (!user) {
        showToast('Você precisa estar logado', 'error')
        return
    }

    if (
        !confirm(
            'Corrigir ou deletar posts órfãos do feed?\n\n• Corrige posts com títulos malformados\n• Deleta posts de jogos que não existem mais',
        )
    ) {
        return
    }

    try {
        showToast('Analisando feed...', 'info')

        // Fetch user's feed posts
        const { data: posts, error: postsError } = await supabase
            .from('social_feed')
            .select('id, game_title, platform, user_id')
            .eq('user_id', user.id)

        if (postsError) throw postsError

        // Find posts with JSON-formatted or null titles
        const brokenPosts = posts.filter((post) => {
            const title = post.game_title || ''
            return (
                !title || (typeof title === 'string' && (title.trim().startsWith('{') || title === 'Jogo sem título'))
            )
        })

        if (brokenPosts.length === 0) {
            showToast('✅ Todos os posts estão OK!', 'success')
            return
        }

        showToast(`Processando ${brokenPosts.length} posts...`, 'info')

        let fixed = 0
        let deleted = 0

        // Leitura em batch antes do laço (elimina gargalo N+1 contra o Supabase)
        const { data: userGames, error: gamesError } = await supabase
            .from('games')
            .select('title, image_url, platform')
            .eq('user_id', user.id)
            .order('created_at', { ascending: false })

        if (gamesError) throw gamesError

        const gamesByPlatformTitle = new Map()
        const gamesByTitleFallback = new Map()
        ;(userGames || []).forEach(g => {
            const key = `${g.title}::${g.platform}`
            if (!gamesByPlatformTitle.has(key)) gamesByPlatformTitle.set(key, g)
            if (!gamesByTitleFallback.has(g.title)) gamesByTitleFallback.set(g.title, g)
        })

        for (const post of brokenPosts) {
            const game = gamesByPlatformTitle.get(`${post.game_title}::${post.platform}`) ||
                         gamesByTitleFallback.get(post.game_title) || null

            if (game) {
                // Update the post
                const { error: updateError } = await supabase
                    .from('social_feed')
                    .update({
                        game_title: game.title,
                        game_image: game.image_url || post.game_image,
                    })
                    .eq('id', post.id)

                if (!updateError) {
                    fixed++
                } else {
                    console.error(`Error updating post ${post.id}:`, updateError)
                }
            } else {
                // No game found - delete orphaned post
                const { error: deleteError } = await supabase.from('social_feed').delete().eq('id', post.id)

                if (!deleteError) {
                    deleted++
                } else {
                    console.error(`Error deleting post ${post.id}:`, deleteError)
                }
            }
        }

        showToast(`✅ ${fixed} corrigidos, 🗑️ ${deleted} deletados`, 'success')

        // Reload feed if on feed view
        const { filter } = appStore.get()
        if (filter === 'feed') {
            const feedData = await SocialService.getGlobalFeed({ offset: 0, limit: FEED_PAGE_SIZE })
            const userLikes = await SocialService.getUserLikes(user.id)
            appStore.setState({
                feedData,
                feedOffset: Number(feedData.nextOffset) || feedData.length,
                feedHasMore: Boolean(feedData.hasMore),
                feedLoading: false,
                feedError: null,
                userLikes,
            })
            renderApp(appStore.get())
        }
    } catch (error) {
        console.error('Cleanup feed error:', error)
        showToast(`Erro: ${error.message}`, 'error')
    }
}

// ===================================================================================================
// RAWG SEARCH
// ===================================================================================================
const setupRawgSearch = () => {
    const input = document.getElementById('inputGameName')
    const apiDiv = document.getElementById('apiResults') // Changed from resultsDiv
    const searchGuard = createLatestRequestGuard()
    let debounceTimer
    let activeController = null

    input.addEventListener('input', async (e) => {
        clearTimeout(debounceTimer)
        if (activeController) {
            activeController.abort()
            activeController = null
        }

        const query = e.target.value.trim()
        apiDiv.innerHTML = ''
        if (query.length < 3) {
            searchGuard.invalidate()
            apiDiv.classList.add('hidden')
            return
        }

        const reqToken = searchGuard.next()
        apiDiv.classList.remove('hidden')
        apiDiv.innerHTML = '<div class="api-results-state">Buscando...</div>'

        debounceTimer = setTimeout(async () => {
            activeController = new AbortController()
            try {
                const results = await GameService.searchRawg(query, { signal: activeController.signal })
                if (!searchGuard.isLatest(reqToken)) return

                if (results.length === 0) {
                    apiDiv.innerHTML = '<div class="api-results-state">Nenhum resultado encontrado</div>'
                    return
                }

                apiDiv.innerHTML = '' // Clear loading message
                results.forEach((item) => {
                    const div = document.createElement('div')
                    div.className = 'api-item'

                    const img = document.createElement('img')
                    img.loading = 'lazy'
                    img.decoding = 'async'
                    img.src = sanitizeUrl(item.background_image, DEFAULT_GAME_COVER_DATA_URI)
                    img.onerror = () => applySafeImageFallback(img)

                    const info = document.createElement('div')
                    info.className = 'api-info'
                    const strongName = document.createElement('strong')
                    strongName.textContent = item.name || ''
                    const smallPlats = document.createElement('small')
                    smallPlats.textContent = item.platforms?.map((p) => p.platform.name).join(', ') || 'PC'
                    info.appendChild(strongName)
                    info.appendChild(document.createElement('br'))
                    info.appendChild(smallPlats)

                    div.appendChild(img)
                    div.appendChild(info)

                    div.onclick = () => {
                        try {
                            // 1. FECHA A LISTA IMEDIATAMENTE (Sem delay para o usuário)
                            apiDiv.classList.add('hidden')

                            // 2. PREENCHE OS DADOS BÁSICOS (Síncrono e Rápido)
                            input.value = item.name
                            document.getElementById('inputImage').value = item.background_image || ''
                            updateFormCoverPreview(item.background_image || '')

                            // --- AUTO-TAGGING (GENRES & SUBGENRES) ---
                            let autoTags = []

                            if (item.genres && Array.isArray(item.genres)) {
                                autoTags = autoTags.concat(item.genres.map((g) => `Genre:${g.name}`))
                            }

                            if (item.tags && Array.isArray(item.tags)) {
                                const meaningfulTags = item.tags
                                    .filter((t) => t.language === 'eng' || !t.language)
                                    .slice(0, 5)
                                    .map((t) => `Sub:${t.name}`)
                                autoTags = autoTags.concat(meaningfulTags)
                            }

                            // Helper function to save tags to hidden input
                            const saveAutoTags = (tagsList) => {
                                let autoTagsInput = document.getElementById('inputAutoTags')
                                if (!autoTagsInput) {
                                    autoTagsInput = document.createElement('input')
                                    autoTagsInput.type = 'hidden'
                                    autoTagsInput.id = 'inputAutoTags'
                                    const form = document.getElementById('gameForm')
                                    if (form) form.appendChild(autoTagsInput)
                                }
                                autoTagsInput.value = JSON.stringify(tagsList)
                            }

                            // Save initial tags immediately
                            saveAutoTags(autoTags)

                            // Metacritic score
                            let metacriticInput = document.getElementById('inputMetacritic')
                            if (!metacriticInput) {
                                metacriticInput = document.createElement('input')
                                metacriticInput.type = 'hidden'
                                metacriticInput.id = 'inputMetacritic'
                                const form = document.getElementById('gameForm')
                                if (form) form.appendChild(metacriticInput)
                            }
                            metacriticInput.value = item.metacritic || ''

                            // Platforms
                            const platforms = (item.platforms || []).map((p) => p?.platform?.name).filter(Boolean)

                            const select = document.getElementById('inputPlatform')

                            const mapRawgToPlatform = (rawgPlatformName) => {
                                const name = rawgPlatformName.toLowerCase()
                                if (name.includes('playstation 5')) return 'PlayStation 5'
                                if (name.includes('playstation 4')) return 'PlayStation 4'
                                if (name.includes('playstation 3')) return 'PlayStation 3'
                                if (name.includes('playstation 2')) return 'PlayStation 2'
                                if (name.includes('playstation vita') || name.includes('ps vita')) return 'PS Vita'
                                if (name.includes('playstation') || name.includes('psx')) return 'PlayStation'
                                if (name.includes('xbox series')) return 'Xbox Series X/S'
                                if (name.includes('xbox one')) return 'Xbox One'
                                if (name.includes('xbox 360')) return 'Xbox 360'
                                if (name.includes('xbox')) return 'Xbox'
                                if (name.includes('nintendo switch 2') || name.includes('switch 2')) return 'Nintendo Switch 2'
                                if (name.includes('nintendo switch')) return 'Nintendo Switch'
                                if (name.includes('wii u')) return 'Wii U'
                                if (name.includes('wii')) return 'Wii'
                                if (name.includes('nintendo 3ds') || name.includes('3ds')) return 'Nintendo 3DS'
                                if (name.includes('nintendo ds') || name.includes('nds')) return 'Nintendo DS'
                                if (name.includes('gamecube')) return 'GameCube'
                                if (name.includes('nintendo 64') || name.includes('n64')) return 'Nintendo 64'
                                if (name.includes('snes') || name.includes('super nintendo')) return 'Super Nintendo'
                                if (name.includes('nes')) return 'NES'
                                if (name.includes('game boy')) return 'Game Boy'
                                if (name.includes('pc')) return 'PC'
                                if (name.includes('steam')) return 'Steam Deck'
                                if (name.includes('linux')) return 'Linux'
                                if (name.includes('macos') || name.includes('mac')) return 'macOS'
                                if (name.includes('ios')) return 'iOS'
                                if (name.includes('android')) return 'Android'
                                if (name.includes('web')) return 'Web'
                                return rawgPlatformName
                            }

                            const uniquePlatforms = [...new Set(platforms.map(mapRawgToPlatform))]

                            if (uniquePlatforms.length > 0) {
                                select.innerHTML = '<option value="" disabled selected>Selecione a plataforma</option>'
                                uniquePlatforms.forEach((platform) => {
                                    const opt = document.createElement('option')
                                    opt.value = platform
                                    opt.innerText = platform
                                    select.appendChild(opt)
                                })
                                select.innerHTML += '<option value="Outros">Outros</option>'
                            }

                            // 3. BACKGROUND PROCESS (Não bloqueia a UI!)
                            // HLTB fetches completion times asynchronously
                            HLTBService.search(item.name)
                                .then((hltbData) => {
                                    if (hltbData) {
                                        if (hltbData.mainStory > 0) autoTags.push(`hltb:main:${hltbData.mainStory}h`)
                                        if (hltbData.mainExtras > 0)
                                            autoTags.push(`hltb:extras:${hltbData.mainExtras}h`)
                                        if (hltbData.completionist > 0)
                                            autoTags.push(`hltb:100:${hltbData.completionist}h`)
                                        saveAutoTags(autoTags)
                                        renderFormHltbSummary({
                                            main: hltbData.mainStory,
                                            extras: hltbData.mainExtras,
                                            comp: hltbData.completionist,
                                        })
                                    } else if (item.playtime && item.playtime > 0) {
                                        autoTags.push(`Time:${item.playtime}h`)
                                        saveAutoTags(autoTags)
                                    }
                                })
                                .catch((e) => console.error('HLTB BgSync Error:', e))
                        } catch (err) {
                            console.error('Erro ao processar clique no jogo:', err)
                            apiDiv.classList.add('hidden') // Guarantee it closes even on error
                        }
                    }

                    apiDiv.appendChild(div)
                })
            } catch (error) {
                console.error('Search error:', error)
                apiDiv.innerHTML = '<div class="api-results-state is-error">Erro ao buscar jogos.</div>'
            }
        }, 300)
    })

    // Event listener to hide results when clicking outside
    document.addEventListener('click', (e) => {
        if (!input.contains(e.target) && !apiDiv.contains(e.target)) {
            apiDiv.classList.add('hidden')
        }
    })
}

// ===================================================================================================
// UTILS & SYNC
// ===================================================================================================

window.handleSyncPlaytime = async (gameId, gameTitle, btnElement) => {
    // 1. Show loading state on button
    const originalContent = btnElement.innerHTML
    btnElement.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>'
    btnElement.disabled = true

    try {
        showToast('Buscando dados no HowLongToBeat...', 'info')

        // 2. Fetch from HLTB
        // Verify if HLTBService is available
        if (typeof HLTBService === 'undefined') {
            throw new Error('Serviço HLTB não carregado')
        }

        const hltbData = await HLTBService.search(gameTitle)

        if (!hltbData) {
            showToast('Jogo não encontrado no HowLongToBeat', 'warning')
            return // Stop here, don't update
        }

        // 3. Update Tags
        const { games, allGamesStats, user } = appStore.get()
        if (!games || !user) throw new Error('Estado da aplicação inválido')

        const sourceList = allGamesStats && allGamesStats.length > 0 ? allGamesStats : games || []
        const game = sourceList.find((g) => g.id == gameId)
        if (!game) throw new Error('Jogo não encontrado localmente')

        let tags = game.tags || []
        // Remove old Time tag (regex or startsWith)
        tags = tags.filter((t) => !t.startsWith('Time:') && !t.startsWith('hltb:'))

        // Add new tag if time > 0
        const newTime = hltbData.averageTime
        if (newTime > 0) {
            tags.push(`Time:${newTime}h`)
            if (hltbData.mainStory > 0) tags.push(`hltb:main:${hltbData.mainStory}h`)
            if (hltbData.mainExtras > 0) tags.push(`hltb:extras:${hltbData.mainExtras}h`)
            if (hltbData.completionist > 0) tags.push(`hltb:100:${hltbData.completionist}h`)
        }

        // 4. Update Supabase
        const { error } = await supabase.from('games').update({ tags: tags }).eq('id', game.id)

        if (error) throw error

        // 5. Update Local State (Manual Mutation for speed)
        game.tags = tags
        // Force update of state to trigger any listeners, but we will manually update DOM to avoid modal close
        appStore.setState({ games: games ? [...games] : [], allGamesStats: allGamesStats ? [...allGamesStats] : [] })

        // 6. Update UI Manually (Active Modal)
        const tagsContainer = document.getElementById('detailTagsContainer')
        if (tagsContainer) {
            const list = tagsContainer.querySelector('.detail-tags-list')
            if (list) {
                list.innerHTML = ''
                tags.forEach((tag) => {
                    const tagSpan = document.createElement('span')
                    tagSpan.className = 'detail-tag'
                    tagSpan.textContent = tag
                    list.appendChild(tagSpan)
                })
            }
        }

        // Also update background grid card if visible
        renderApp() // This is safe? Usually re-renders grid. Modal overlay is separate in index.html structure usually.
        // If renderApp clears modal, we skip it.
        // Based on ui.js, renderApp -> setupUI -> renderGrid. It shouldn't close modal if modal is just a hidden/shown div.
        // But to be safe, just updating the modal is enough for the user interaction. The grid will update on next refresh/action.

        showToast(`Tempo atualizado: ${newTime}h (HLTB)`, 'success')
    } catch (e) {
        console.error(e)
        showToast('Erro ao sincronizar: ' + e.message, 'error')
    } finally {
        if (btnElement) {
            btnElement.innerHTML = originalContent
            btnElement.disabled = false
        }
    }
}

window.handleBulkSyncPlaytime = async (btnElement) => {
    // 1. Confirm action
    if (
        !confirm(
            'Isso irá buscar o tempo de todos os jogos da sua coleção no HowLongToBeat.\n\nPode levar alguns minutos. Deseja continuar?',
        )
    )
        return

    // 2. Setup UI state
    const originalContent = btnElement ? btnElement.innerHTML : ''
    if (btnElement) {
        btnElement.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Processando...'
        btnElement.disabled = true
    }

    try {
        const { games, allGamesStats, user } = appStore.get()
        if (!user) throw new Error('Estado inválido: Usuário não identificado')

        // Use allGamesStats (Full Collection) if available, otherwise fallback to current view
        // This fixes the issue where 'games' might be filtered or empty
        const gamesToSync = allGamesStats && allGamesStats.length > 0 ? allGamesStats : games || []

        if (gamesToSync.length === 0) {
            showToast('Nenhum jogo encontrado para sincronizar.', 'warning')
            return
        }

        let updatedCount = 0
        let skipCount = 0
        let errorCount = 0

        showToast(`Iniciando sincronização de ${gamesToSync.length} jogos...`, 'info')

        // Process in chunks to avoid overwhelming everything
        for (let i = 0; i < gamesToSync.length; i++) {
            const game = gamesToSync[i]

            // --- OPTIMIZATION: Check if already has HLTB data ---
            const hasData = game.tags && game.tags.some((t) => t.startsWith('Time:') || t.startsWith('hltb:'))
            if (hasData) {
                skipCount++
                continue
            }

            // Update button progress
            if (btnElement)
                btnElement.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> ${i + 1}/${gamesToSync.length}`

            try {
                // Initial delay to be nice to API
                await new Promise((r) => setTimeout(r, 800))

                // Always CLEAR old HLTB tags first (Reset logic)
                let tags = game.tags || []
                tags = tags.filter((t) => !t.startsWith('Time:') && !t.startsWith('hltb:'))

                const hltbData = await HLTBService.search(game.title)

                if (hltbData) {
                    // Add standard time (Average)
                    if (hltbData.averageTime > 0) {
                        tags.push(`Time:${hltbData.averageTime}h`)
                    }

                    // Add rich tags (optional, future proofing)
                    if (hltbData.mainStory > 0) tags.push(`hltb:main:${hltbData.mainStory}h`)
                    if (hltbData.mainExtras > 0) tags.push(`hltb:extras:${hltbData.mainExtras}h`)
                    if (hltbData.completionist > 0) tags.push(`hltb:100:${hltbData.completionist}h`)
                }

                // Update Supabase (This saves the cleared state if no data found, satisfying "Reset")
                const { error } = await supabase.from('games').update({ tags: tags }).eq('id', game.id)

                if (error) {
                    console.warn(`Supabase update failed for ${game.title}`, error)
                    errorCount++
                } else {
                    // Update Local
                    game.tags = tags
                    updatedCount++
                }
            } catch (err) {
                console.warn(`Failed to sync ${game.title}:`, err)
                errorCount++
            }
        }

        // Final UI Update
        appStore.setState({ games: games ? [...games] : [], allGamesStats: allGamesStats ? [...allGamesStats] : [] }) // Trigger re-render
        renderApp(appStore.get())

        showToast(
            `Sincronização concluída! ${updatedCount} atualizados. ${skipCount > 0 ? `${skipCount} já sincronizados. ` : ''}${errorCount > 0 ? `(${errorCount} falhas)` : ''}`,
            'success',
        )
    } catch (e) {
        console.error(e)
        showToast('Erro no processo de bulk sync: ' + e.message, 'error')
    } finally {
        if (btnElement) {
            btnElement.innerHTML = originalContent
            btnElement.disabled = false
        }
    }
}

document.addEventListener('DOMContentLoaded', init)
