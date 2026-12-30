/**
 * Utilitários puros de UI, acessibilidade e resiliência anti-race-condition do GameVault.
 */

const DEFAULT_COVER_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 420">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0%" stop-color="#1e1b4b"/><stop offset="100%" stop-color="#09090b"/>' +
    '</linearGradient></defs>' +
    '<rect width="320" height="420" fill="url(#g)"/>' +
    '<circle cx="160" cy="180" r="64" fill="rgba(217,70,239,0.14)"/>' +
    '<text x="160" y="198" text-anchor="middle" font-family="sans-serif" font-size="48" fill="#cbd5e1">GV</text>' +
    '<text x="160" y="278" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#94a3b8">SEM CAPA</text>' +
    '</svg>'

export const DEFAULT_GAME_COVER_DATA_URI = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(DEFAULT_COVER_SVG)}`

export const applySafeImageFallback = (imgEl, fallbackUri = DEFAULT_GAME_COVER_DATA_URI) => {
    if (!imgEl) return
    imgEl.onerror = null
    imgEl.setAttribute('src', fallbackUri || DEFAULT_GAME_COVER_DATA_URI)
}

const FILTER_TO_STATUS_MAP = {
    collection: 'Coleção',
    wishlist: 'Desejado',
    backlog: 'Backlog',
    store: 'À venda',
    for_sale: 'À venda',
    sold: 'Vendido',
}

export const getDefaultStatusForFilter = (activeFilter) => {
    const key = String(activeFilter || '').trim().toLowerCase()
    return FILTER_TO_STATUS_MAP[key] || 'Coleção'
}

export const createLatestRequestGuard = () => {
    let seq = 0
    return {
        next: () => {
            seq += 1
            return seq
        },
        isLatest: (token) => token === seq && seq > 0,
        invalidate: () => {
            seq += 1
        },
    }
}

export const activateButtonOnKey = (event, callback) => {
    if (!event || typeof callback !== 'function') return
    if (event.key === 'Enter' || event.key === ' ') {
        if (typeof event.preventDefault === 'function') event.preventDefault()
        callback(event)
    }
}

export const createModalFocusManager = () => {
    const returnStack = new Map()
    return {
        rememberAndFocus: (modalEl, initialFocusSelector = 'button, input, select, textarea, [tabindex]:not([tabindex="-1"])') => {
            if (!modalEl) return
            const active = document.activeElement
            if (active && active !== document.body && !modalEl.contains(active)) {
                returnStack.set(modalEl.id || modalEl, active)
            }
            const target = modalEl.querySelector(initialFocusSelector)
            if (target && typeof target.focus === 'function') {
                window.requestAnimationFrame(() => {
                    if (!modalEl.isConnected || modalEl.classList.contains('hidden')) return
                    try {
                        target.focus({ preventScroll: true })
                    } catch {
                        target.focus()
                    }
                })
            }
        },
        restoreFocus: (modalEl) => {
            if (!modalEl) return
            const key = modalEl.id || modalEl
            const opener = returnStack.get(key)
            returnStack.delete(key)
            if (opener && opener.isConnected && typeof opener.focus === 'function') {
                try {
                    opener.focus({ preventScroll: true })
                } catch {
                    opener.focus()
                }
            }
        },
    }
}

export const runViewTransition = (updateFn) => {
    if (typeof updateFn !== 'function') return
    const prefersReducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        Boolean(window.matchMedia('(prefers-reduced-motion: reduce)')?.matches)

    if (!prefersReducedMotion && typeof document !== 'undefined' && typeof document.startViewTransition === 'function') {
        try {
            const transition = document.startViewTransition(() => updateFn())
            if (transition && typeof transition.ready?.catch === 'function') transition.ready.catch(() => {})
            if (transition && typeof transition.finished?.catch === 'function') transition.finished.catch(() => {})
            return
        } catch {
            // Fallback síncrono se o browser rejeitar a transição concorrente
        }
    }
    updateFn()
}
