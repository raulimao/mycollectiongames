// =====================================================
// MOBILE TOUCH INTERACTIONS - GAMEVAULT (App-Like)
// =====================================================

const hasAnyOpenOverlay = () => {
    const openModal = document.querySelector('.modal-overlay:not(.hidden)')
    const openMoreSheet = document.querySelector('#mobileMoreSheet:not(.hidden)')
    const openFilterDrawer = document.querySelector('#filterDrawer.open')
    return Boolean(openModal || openMoreSheet || openFilterDrawer)
}

const syncBodyScrollLock = () => {
    document.body.style.overflow = hasAnyOpenOverlay() ? 'hidden' : ''
}

export const initMobileTouchHandlers = () => {
    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)
    const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0

    // Always attach body scroll lock so modals/sheets behave consistently across viewports
    const preventBodyScroll = () => {
        const observed = new WeakSet()

        const attachObserver = (el) => {
            if (!el || observed.has(el)) return
            observed.add(el)
            const obs = new MutationObserver(syncBodyScrollLock)
            obs.observe(el, { attributes: true, attributeFilter: ['class'] })
        }

        const scan = () => {
            document.querySelectorAll('.modal-overlay, #mobileMoreSheet, #filterDrawer').forEach(attachObserver)
            syncBodyScrollLock()
        }

        scan()

        // Observe dynamically created modals (e.g. #feedbackModal, #recRadarModal, #targetPricePromptModal)
        const bodyObs = new MutationObserver((mutations) => {
            for (const m of mutations) {
                for (const node of m.addedNodes) {
                    if (node.nodeType === 1) {
                        if (node.matches?.('.modal-overlay, #mobileMoreSheet, #filterDrawer')) {
                            attachObserver(node)
                        }
                        node.querySelectorAll?.('.modal-overlay').forEach(attachObserver)
                    }
                }
            }
            syncBodyScrollLock()
        })
        bodyObs.observe(document.body, { childList: true })
    }

    preventBodyScroll()
    initBackToTop()

    if (!isMobile && !isTouchDevice) return

    // Pull-to-refresh (only at top of page and when no modal/sheet is open)
    let touchStartY = 0
    let pulling = false

    const handleTouchStart = (e) => {
        if (window.scrollY === 0 && !hasAnyOpenOverlay() && e.touches?.length === 1) {
            touchStartY = e.touches[0].clientY
        } else {
            touchStartY = 0
        }
    }

    const handleTouchMove = (e) => {
        if (touchStartY === 0 || hasAnyOpenOverlay()) return
        const touchY = e.touches[0].clientY
        const pullDistance = touchY - touchStartY

        if (pullDistance > 110 && window.scrollY === 0 && !pulling) {
            pulling = true
            document.dispatchEvent(new CustomEvent('pull-to-refresh'))
        }
    }

    const handleTouchEnd = () => {
        touchStartY = 0
        pulling = false
    }

    // Delegated swipe-to-dismiss: ONLY when started in top handle/header zone AND scrollTop === 0
    let swipeModal = null
    let swipeStartX = 0
    let swipeStartY = 0

    document.addEventListener('touchstart', (e) => {
        const content = e.target.closest?.('.modal-content, #mobileMoreSheet')
        if (!content || e.touches?.length !== 1) {
            swipeModal = null
            return
        }
        const rect = content.getBoundingClientRect()
        const touchY = e.touches[0].clientY
        const inTopHandleZone = (touchY - rect.top) <= 88
        if (inTopHandleZone && content.scrollTop <= 0) {
            swipeModal = content
            swipeStartX = e.touches[0].clientX
            swipeStartY = touchY
        } else {
            swipeModal = null
        }
    }, { passive: true })

    document.addEventListener('touchend', (e) => {
        if (!swipeModal || !e.changedTouches?.length) return
        const diffX = e.changedTouches[0].clientX - swipeStartX
        const diffY = e.changedTouches[0].clientY - swipeStartY

        if (diffY > 110 && Math.abs(diffY) > Math.abs(diffX) * 1.5 && swipeModal.scrollTop <= 0) {
            if (swipeModal.id === 'mobileMoreSheet') {
                window.closeMobileMoreSheet?.()
            } else {
                const closeBtn = swipeModal.querySelector('.close-btn')
                if (closeBtn) closeBtn.click()
            }
        }
        swipeModal = null
    }, { passive: true })

    // Haptic feedback (if supported)
    const triggerHaptic = (type = 'light') => {
        if ('vibrate' in navigator) {
            const patterns = { light: 10, medium: 20, heavy: 40 }
            navigator.vibrate(patterns[type] || 10)
        }
    }

    document.addEventListener('touchstart', handleTouchStart, { passive: true })
    document.addEventListener('touchmove', handleTouchMove, { passive: true })
    document.addEventListener('touchend', handleTouchEnd, { passive: true })

    window.triggerHaptic = triggerHaptic
}

// Back to Top FAB button
const initBackToTop = () => {
    let btn = document.querySelector('.back-to-top')
    if (!btn) {
        btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'back-to-top'
        btn.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>'
        btn.setAttribute('aria-label', 'Voltar ao topo')
        document.body.appendChild(btn)
    }

    window.addEventListener('scroll', () => {
        if (window.scrollY > 360) {
            btn.classList.add('visible')
        } else {
            btn.classList.remove('visible')
        }
    }, { passive: true })

    btn.addEventListener('click', () => {
        const prefersReducedMotion =
            typeof window.matchMedia === 'function' &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches
        window.scrollTo({ top: 0, behavior: prefersReducedMotion ? 'auto' : 'smooth' })
    })
}

// Auto-detect orientation changes
export const handleOrientationChange = () => {
    const updateOrientation = () => {
        const orientation = window.innerHeight > window.innerWidth ? 'portrait' : 'landscape'
        document.body.setAttribute('data-orientation', orientation)
    }

    window.addEventListener('orientationchange', updateOrientation)
    window.addEventListener('resize', updateOrientation)
    updateOrientation()
}

// Network detection (for offline mode)
export const initNetworkDetection = () => {
    const updateOnlineStatus = () => {
        const isOnline = navigator.onLine
        document.body.setAttribute('data-online', String(isOnline))

        if (!isOnline) {
            console.warn('Offline mode detected')
        }
    }

    window.addEventListener('online', updateOnlineStatus)
    window.addEventListener('offline', updateOnlineStatus)
    updateOnlineStatus()
}
