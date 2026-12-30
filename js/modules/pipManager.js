/**
 * PiP Global em 2 Camadas (Fases 18.1 + Micro-Patch 18.2b):
 * - Camada 1: Document Picture-in-Picture API (`window.documentPictureInPicture`)
 *   para Chrome/Edge Desktop:
 *   • Vídeos YouTube usam iframe same-origin `/tv-pip-host.html` (Referer HTTP real,
 *     eliminando YouTube Erro 153) com sincronia bidirecional de controles e `currentTime`.
 *   • Mídias nativas (`<video>` RAWG / Galeria HD) movem o nó DOM diretamente.
 * - Camada 2: Mini-Player Flutuante Global arrastável com snap nos 4 cantos
 *   (Desktop fallback + Mobile acima da Bottom Nav) e transferência direta de vídeos
 *   a partir do `#gameDetailModal`.
 */

import { escapeHtml } from '../utils/sanitize.js'

export const PIP_CORNERS = Object.freeze(['bottom-right', 'bottom-left', 'top-right', 'top-left'])
export const PIP_CORNER_STORAGE_KEY = 'gv_pip_corner'

const VALID_YT_ID_RE = /^[a-zA-Z0-9_-]{6,20}$/

const PIP_SVG = Object.freeze({
    prev: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="19 20 9 12 19 4 19 20" fill="currentColor" stroke="none"/><line x1="5" y1="19" x2="5" y2="5"/></svg>',
    play: '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
    pause: '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>',
    next: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="5 4 15 12 5 20 5 4" fill="currentColor" stroke="none"/><line x1="19" y1="5" x2="19" y2="19"/></svg>',
    returnTab:
        '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>',
})

const FORMAT_MAP = Object.freeze({
    trailer: 'TRAILER',
    gameplay: 'GAMEPLAY',
    review: 'ANÁLISE',
    analise: 'ANÁLISE',
    análise: 'ANÁLISE',
    ost: 'OST',
})

const docPipState = {
    pipWindow: null,
    mode: null, // 'youtube-host' | 'dom-node' | null
    contentEl: null,
    originalParent: null,
    originalNextSibling: null,
    hostFrame: null,
    hostCallbacks: null,
    pendingVideoPayload: null,
    pendingCommands: [],
    lastKnownTime: 0,
    lastPaused: false,
    onClose: null,
    restored: false,
}

export const normalizePipCorner = (value) => {
    const clean = String(value || '').trim().toLowerCase()
    return PIP_CORNERS.includes(clean) ? clean : 'bottom-right'
}

export const loadSavedPipCorner = () => {
    try {
        if (typeof localStorage !== 'undefined') {
            return normalizePipCorner(localStorage.getItem(PIP_CORNER_STORAGE_KEY))
        }
    } catch {
        // Ignora ambiente sem localStorage
    }
    return 'bottom-right'
}

export const savePipCorner = (corner, { skipPersist = false } = {}) => {
    const normalized = normalizePipCorner(corner)
    if (skipPersist) return normalized
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(PIP_CORNER_STORAGE_KEY, normalized)
        }
    } catch {
        // Ignora erro de quota/privacidade
    }
    return normalized
}

export const resolveNearestPipCorner = ({
    x = 0,
    y = 0,
    width = 320,
    height = 180,
    viewportWidth = 1440,
    viewportHeight = 900,
} = {}) => {
    const centerX = Number(x) + Number(width) / 2
    const centerY = Number(y) + Number(height) / 2
    const horizontal = centerX < Number(viewportWidth) / 2 ? 'left' : 'right'
    const vertical = centerY < Number(viewportHeight) / 2 ? 'top' : 'bottom'
    return `${vertical}-${horizontal}`
}

export const isDocumentPiPSupported = () =>
    typeof window !== 'undefined' &&
    Boolean(window.documentPictureInPicture && typeof window.documentPictureInPicture.requestWindow === 'function')

export const isDocumentPiPActive = () => Boolean(docPipState.pipWindow && !docPipState.pipWindow.closed)

export const getDocumentPiPMode = () => (isDocumentPiPActive() ? docPipState.mode : null)

const getHostApi = () => {
    try {
        return docPipState.hostFrame?.contentWindow?.__gvPipHost || null
    } catch {
        return null
    }
}

export const getDocumentPiPCurrentTime = () => {
    const hostApi = getHostApi()
    if (hostApi && typeof hostApi.getCurrentTime === 'function') {
        try {
            const live = Number(hostApi.getCurrentTime())
            if (Number.isFinite(live) && live >= 0) {
                docPipState.lastKnownTime = live
                return live
            }
        } catch {
            // Usa último tempo conhecido
        }
    }
    return docPipState.lastKnownTime
}

const buildPipHostSrc = ({ videoId, startSeconds = 0, muted = false, paused = false, captions = false } = {}) => {
    const cleanId = String(videoId || '').trim()
    const params = new URLSearchParams()
    if (VALID_YT_ID_RE.test(cleanId)) params.set('videoId', cleanId)
    const safeStart = Math.max(0, Math.floor(Number(startSeconds) || 0))
    if (safeStart > 0) params.set('start', String(safeStart))
    if (muted) params.set('muted', '1')
    if (paused) params.set('paused', '1')
    if (captions) params.set('captions', '1')
    const qs = params.toString()
    const originPrefix =
        typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
            ? window.location.origin
            : ''
    return qs ? `${originPrefix}/tv-pip-host.html?${qs}` : `${originPrefix}/tv-pip-host.html`
}

const applyHostCommand = (hostApi, command, payload) => {
    if (!hostApi) return false
    if (command === 'play') {
        docPipState.lastPaused = false
        hostApi.play?.()
        return true
    }
    if (command === 'pause') {
        docPipState.lastPaused = true
        hostApi.pause?.()
        return true
    }
    if (command === 'mute') {
        hostApi.setMuted?.(true)
        return true
    }
    if (command === 'unmute') {
        hostApi.setMuted?.(false)
        return true
    }
    if (command === 'captions') {
        hostApi.setCaptionsEnabled?.(Boolean(payload))
        return true
    }
    if (command === 'seekBy') {
        hostApi.seekBy?.(Number(payload) || 0)
        return true
    }
    return false
}

const bindLoadedHostApi = () => {
    const hostApi = getHostApi()
    if (!hostApi) return false

    hostApi.setCallbacks?.({
        onStateChange: (stateCode) => {
            if (stateCode === 1) docPipState.lastPaused = false
            else if (stateCode === 2) docPipState.lastPaused = true
            docPipState.hostCallbacks?.onHostStateChange?.(stateCode)
        },
        onTimeUpdate: (curr, dur) => {
            if (Number.isFinite(curr) && curr >= 0) docPipState.lastKnownTime = curr
            docPipState.hostCallbacks?.onHostTimeUpdate?.(curr, dur)
        },
        onError: (code) => {
            docPipState.hostCallbacks?.onHostError?.(code)
        },
    })

    if (docPipState.pendingVideoPayload) {
        const payload = docPipState.pendingVideoPayload
        docPipState.pendingVideoPayload = null
        hostApi.loadVideo?.(payload)
    }

    while (docPipState.pendingCommands.length > 0) {
        const [cmd, arg] = docPipState.pendingCommands.shift()
        applyHostCommand(hostApi, cmd, arg)
    }
    return true
}

export const updateDocumentPiPVideo = ({
    videoId,
    title,
    startSeconds = 0,
    muted = false,
    paused = false,
    captions = false,
} = {}) => {
    if (!isDocumentPiPActive() || docPipState.mode !== 'youtube-host') return false
    const cleanId = String(videoId || '').trim()
    if (!VALID_YT_ID_RE.test(cleanId)) return false

    const safeStart = Math.max(0, Math.floor(Number(startSeconds) || 0))
    docPipState.lastKnownTime = safeStart
    docPipState.lastPaused = Boolean(paused)

    if (typeof title === 'string') {
        updateDocumentPiPUI({ title, isPaused: Boolean(paused) })
    }

    const payload = {
        videoId: cleanId,
        startSeconds: safeStart,
        muted: Boolean(muted),
        paused: Boolean(paused),
        captions: Boolean(captions),
    }

    const hostApi = getHostApi()
    if (hostApi && typeof hostApi.loadVideo === 'function') {
        hostApi.loadVideo(payload)
        return true
    }

    docPipState.pendingVideoPayload = payload
    return true
}

export const controlDocumentPiPPlayer = (command, payload = null) => {
    if (!isDocumentPiPActive() || docPipState.mode !== 'youtube-host') return false
    const hostApi = getHostApi()
    if (hostApi) return applyHostCommand(hostApi, command, payload)
    docPipState.pendingCommands.push([command, payload])
    return true
}

const restoreDocumentPiPNode = () => {
    if (docPipState.restored) return
    docPipState.restored = true

    const activeMode = docPipState.mode
    const resumeTime = activeMode === 'youtube-host' ? getDocumentPiPCurrentTime() : 0
    const wasPaused = Boolean(docPipState.lastPaused)

    if (activeMode === 'youtube-host') {
        const hostApi = getHostApi()
        try {
            hostApi?.destroy?.()
        } catch {
            // Ignora erro ao destruir host
        }
        if (docPipState.hostFrame) {
            try {
                docPipState.hostFrame.src = 'about:blank'
                docPipState.hostFrame.remove()
            } catch {
                // Ignora
            }
        }
    } else {
        const { contentEl, originalParent, originalNextSibling } = docPipState
        if (contentEl && originalParent) {
            try {
                if (originalNextSibling && originalNextSibling.parentNode === originalParent) {
                    originalParent.insertBefore(contentEl, originalNextSibling)
                } else {
                    originalParent.appendChild(contentEl)
                }
            } catch {
                // Ignora se o host já foi desmontado
            }
        }
    }

    const onCloseCb = docPipState.onClose
    docPipState.pipWindow = null
    docPipState.mode = null
    docPipState.contentEl = null
    docPipState.originalParent = null
    docPipState.originalNextSibling = null
    docPipState.hostFrame = null
    docPipState.hostCallbacks = null
    docPipState.pendingVideoPayload = null
    docPipState.pendingCommands = []
    docPipState.lastKnownTime = 0
    docPipState.lastPaused = false
    docPipState.onClose = null

    onCloseCb?.({ resumeTime, wasPaused, mode: activeMode })
}

export const closeDocumentPiP = () => {
    const win = docPipState.pipWindow
    if (win && !win.closed) {
        try {
            win.close()
        } catch {
            // Ignora falha ao fechar janela
        }
    }
    restoreDocumentPiPNode()
}

const DOC_PIP_STYLES = `
    * { box-sizing: border-box; }
    html, body {
        margin: 0;
        padding: 0;
        width: 100%;
        height: 100%;
        background: #090b10;
        color: #f3f4f6;
        font-family: Inter, system-ui, -apple-system, sans-serif;
        overflow: hidden;
    }
    .doc-pip-shell {
        width: 100%;
        height: 100%;
        display: flex;
        flex-direction: column;
        background: #090b10;
    }
    .doc-pip-stage {
        position: relative;
        flex: 1;
        min-height: 0;
        background: #000;
        overflow: hidden;
    }
    .doc-pip-stage > *,
    .doc-pip-stage iframe,
    .doc-pip-stage video,
    .tv-doc-pip-host {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        border: 0;
        display: block;
    }
    .doc-pip-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        height: 46px;
        padding: 0 10px;
        background: #111520;
        border-top: 1px solid rgba(255, 255, 255, 0.1);
        flex-shrink: 0;
    }
    .doc-pip-title {
        flex: 1;
        min-width: 0;
        font-size: 12px;
        font-weight: 700;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .doc-pip-controls {
        display: flex;
        align-items: center;
        gap: 4px;
        flex-shrink: 0;
    }
    .doc-pip-btn {
        width: 32px;
        height: 32px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.08);
        color: #f8fafc;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
    }
    .doc-pip-btn:hover {
        background: rgba(255, 255, 255, 0.16);
    }
    .doc-pip-btn.is-primary {
        background: #f8fafc;
        border-color: #ffffff;
        color: #090b10;
    }
`

export const updateDocumentPiPUI = ({ title, isPaused } = {}) => {
    const win = docPipState.pipWindow
    if (!win || win.closed || !win.document) return
    if (typeof title === 'string') {
        const titleEl = win.document.getElementById('docPipTitle')
        if (titleEl) titleEl.textContent = title
        win.document.title = `${title} — PiP`
    }
    if (typeof isPaused === 'boolean') {
        docPipState.lastPaused = isPaused
        const playBtn = win.document.querySelector('[data-doc-pip-action="play-pause"]')
        if (playBtn) {
            playBtn.innerHTML = isPaused ? PIP_SVG.play : PIP_SVG.pause
            playBtn.setAttribute('aria-label', isPaused ? 'Play' : 'Pausar')
        }
    }
}

export const openDocumentPiP = async ({
    contentEl = null,
    youtube = null,
    title = 'GameVault TV',
    isPaused = false,
    onPrev = null,
    onPlayPause = null,
    onNext = null,
    onReturn = null,
    onHostStateChange = null,
    onHostTimeUpdate = null,
    onHostError = null,
    onClose = null,
} = {}) => {
    const useYouTubeHost = Boolean(youtube && VALID_YT_ID_RE.test(String(youtube.videoId || '').trim()))
    if (!useYouTubeHost && !contentEl) return { ok: false, reason: 'missing-content' }
    if (!isDocumentPiPSupported()) return { ok: false, reason: 'unsupported' }

    if (isDocumentPiPActive()) {
        if (useYouTubeHost && docPipState.mode === 'youtube-host') {
            updateDocumentPiPVideo({ ...youtube, title })
            return { ok: true, mode: 'youtube-host', pipWindow: docPipState.pipWindow }
        }
        updateDocumentPiPUI({ title, isPaused })
        return { ok: true, mode: docPipState.mode || 'document-pip', pipWindow: docPipState.pipWindow }
    }

    let pipWindow
    try {
        pipWindow = await window.documentPictureInPicture.requestWindow({ width: 420, height: 280 })
    } catch {
        return { ok: false, reason: 'rejected' }
    }

    const doc = pipWindow.document
    const styleEl = doc.createElement('style')
    styleEl.textContent = DOC_PIP_STYLES
    doc.head.appendChild(styleEl)
    doc.title = `${String(title || 'GameVault TV')} — PiP`

    doc.body.innerHTML = `
        <div class="doc-pip-shell">
            <div id="docPipStage" class="doc-pip-stage"></div>
            <div class="doc-pip-bar">
                <span id="docPipTitle" class="doc-pip-title">${escapeHtml(title)}</span>
                <div class="doc-pip-controls">
                    <button type="button" class="doc-pip-btn" data-doc-pip-action="prev" aria-label="Anterior" title="Anterior">${PIP_SVG.prev}</button>
                    <button type="button" class="doc-pip-btn is-primary" data-doc-pip-action="play-pause" aria-label="${isPaused ? 'Play' : 'Pausar'}" title="Play/Pausar">${isPaused ? PIP_SVG.play : PIP_SVG.pause}</button>
                    <button type="button" class="doc-pip-btn" data-doc-pip-action="next" aria-label="Próximo" title="Próximo">${PIP_SVG.next}</button>
                    <button type="button" class="doc-pip-btn" data-doc-pip-action="return" aria-label="Voltar à aba" title="Voltar ao GameVault">${PIP_SVG.returnTab}</button>
                </div>
            </div>
        </div>
    `

    docPipState.pipWindow = pipWindow
    docPipState.mode = useYouTubeHost ? 'youtube-host' : 'dom-node'
    docPipState.contentEl = useYouTubeHost ? null : contentEl
    docPipState.originalParent = useYouTubeHost ? null : contentEl.parentNode
    docPipState.originalNextSibling = useYouTubeHost ? null : contentEl.nextSibling
    docPipState.hostFrame = null
    docPipState.hostCallbacks = useYouTubeHost ? { onHostStateChange, onHostTimeUpdate, onHostError } : null
    docPipState.pendingVideoPayload = null
    docPipState.pendingCommands = []
    docPipState.lastKnownTime = useYouTubeHost ? Math.max(0, Math.floor(Number(youtube.startSeconds) || 0)) : 0
    docPipState.lastPaused = Boolean(isPaused)
    docPipState.onClose = onClose
    docPipState.restored = false

    const stage = doc.getElementById('docPipStage')
    if (useYouTubeHost) {
        const hostFrame = doc.createElement('iframe')
        hostFrame.id = 'docPipHostFrame'
        hostFrame.className = 'tv-doc-pip-host'
        hostFrame.title = `${String(title || 'GameVault TV')} — Player`
        hostFrame.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture'
        hostFrame.allowFullscreen = true
        hostFrame.referrerPolicy = 'strict-origin-when-cross-origin'
        hostFrame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin')
        hostFrame.src = buildPipHostSrc(youtube)
        hostFrame.addEventListener('load', () => bindLoadedHostApi())
        pipWindow.addEventListener('message', (event) => {
            if (typeof window !== 'undefined' && event.origin !== window.location.origin) return
            if (event.data?.type === 'gv-pip:host-ready') bindLoadedHostApi()
        })
        docPipState.hostFrame = hostFrame
        stage.appendChild(hostFrame)
    } else {
        stage.appendChild(contentEl)
    }

    doc.body.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-doc-pip-action]')
        if (!btn) return
        const action = btn.dataset.docPipAction
        if (action === 'prev') onPrev?.()
        else if (action === 'play-pause') onPlayPause?.()
        else if (action === 'next') onNext?.()
        else if (action === 'return') {
            const snapshot = {
                resumeTime: docPipState.mode === 'youtube-host' ? getDocumentPiPCurrentTime() : 0,
                wasPaused: Boolean(docPipState.lastPaused),
                mode: docPipState.mode,
            }
            onReturn?.(snapshot)
            closeDocumentPiP()
        }
    })

    pipWindow.addEventListener('pagehide', () => {
        restoreDocumentPiPNode()
    })

    return { ok: true, mode: useYouTubeHost ? 'youtube-host' : 'document-pip', pipWindow }
}

/**
 * Habilita arraste por Pointer Events no Mini-Player in-app com snap suave nos 4 cantos.
 */
export const attachDraggablePip = ({ containerEl, handleEl, onCornerChange = null, isSharedMode = null } = {}) => {
    if (!containerEl || !handleEl) return () => {}

    let dragging = false
    let startX = 0
    let startY = 0
    let originLeft = 0
    let originTop = 0
    let currentLeft = 0
    let currentTop = 0

    const onPointerDown = (e) => {
        if (!containerEl.classList.contains('is-pip-mode')) return
        if (e.target.closest('button, select, input, a')) return
        if (e.button !== undefined && e.button !== 0) return

        const rect = containerEl.getBoundingClientRect()
        dragging = true
        startX = e.clientX
        startY = e.clientY
        originLeft = rect.left
        originTop = rect.top
        currentLeft = rect.left
        currentTop = rect.top

        containerEl.classList.add('is-pip-dragging')
        containerEl.style.left = `${Math.round(rect.left)}px`
        containerEl.style.top = `${Math.round(rect.top)}px`
        containerEl.style.right = 'auto'
        containerEl.style.bottom = 'auto'
        handleEl.setPointerCapture?.(e.pointerId)
    }

    const onPointerMove = (e) => {
        if (!dragging) return
        const dx = e.clientX - startX
        const dy = e.clientY - startY
        const rect = containerEl.getBoundingClientRect()
        const maxLeft = Math.max(8, window.innerWidth - rect.width - 8)
        const maxTop = Math.max(8, window.innerHeight - rect.height - 8)
        currentLeft = Math.max(8, Math.min(maxLeft, originLeft + dx))
        currentTop = Math.max(8, Math.min(maxTop, originTop + dy))
        containerEl.style.left = `${Math.round(currentLeft)}px`
        containerEl.style.top = `${Math.round(currentTop)}px`
    }

    const finishDrag = (e) => {
        if (!dragging) return
        dragging = false
        handleEl.releasePointerCapture?.(e.pointerId)

        const rect = containerEl.getBoundingClientRect()
        const corner = resolveNearestPipCorner({
            x: currentLeft,
            y: currentTop,
            width: rect.width,
            height: rect.height,
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
        })

        containerEl.classList.remove('is-pip-dragging')
        containerEl.style.left = ''
        containerEl.style.top = ''
        containerEl.style.right = ''
        containerEl.style.bottom = ''
        containerEl.dataset.pipCorner = corner
        const skipPersist = typeof isSharedMode === 'function' ? Boolean(isSharedMode()) : Boolean(isSharedMode)
        savePipCorner(corner, { skipPersist })
        onCornerChange?.(corner)
    }

    handleEl.addEventListener('pointerdown', onPointerDown)
    handleEl.addEventListener('pointermove', onPointerMove)
    handleEl.addEventListener('pointerup', finishDrag)
    handleEl.addEventListener('pointercancel', finishDrag)

    return () => {
        handleEl.removeEventListener('pointerdown', onPointerDown)
        handleEl.removeEventListener('pointermove', onPointerMove)
        handleEl.removeEventListener('pointerup', finishDrag)
        handleEl.removeEventListener('pointercancel', finishDrag)
    }
}

/**
 * Transfere qualquer vídeo resolvido (ex.: #gameDetailModal) para o PiP Global
 * preservando videoId/trailerUrl e privacidade sem re-buscar no YouTube proxy.
 */
export const launchGlobalVideoPiP = async ({
    game,
    format = 'GAMEPLAY',
    videoId = null,
    trailerUrl = null,
    isShared = false,
    onActivateTvPiP = null,
} = {}) => {
    if (!game) return { ok: false, reason: 'missing-game' }
    const rawFmt = String(format || 'GAMEPLAY').trim().toLowerCase()
    const normalizedFormat = FORMAT_MAP[rawFmt] || String(format || 'GAMEPLAY').toUpperCase()
    const payload = {
        game,
        format: normalizedFormat,
        videoId: videoId ? String(videoId).trim() : null,
        trailerUrl: trailerUrl ? String(trailerUrl).trim() : null,
        isShared: Boolean(isShared),
    }

    if (typeof onActivateTvPiP === 'function') {
        return onActivateTvPiP(payload)
    }

    if (typeof window !== 'undefined' && window.gameTV && typeof window.gameTV.openVideoInPiP === 'function') {
        return window.gameTV.openVideoInPiP(payload)
    }

    return { ok: false, reason: 'tv-unavailable' }
}
