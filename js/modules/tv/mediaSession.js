/**
 * Media Session API + Âncora de Áudio Silenciosa para Game TV (Fase 18.1).
 * - Integra controles de fone Bluetooth (2x = nexttrack, 3x = previoustrack),
 *   tela de bloqueio Android e Windows Media Controls.
 * - Mantém âncora PCM silenciosa (sem muted=true) fora do iOS para evitar
 *   sequestro da Media Session pelo iframe cross-origin do YouTube.
 * - No iOS/iPadOS desativa automaticamente a âncora (evitando conflito de canal único WebKit).
 */

import { sanitizeUrl } from '../../utils/sanitize.js'

// WAV PCM 8kHz 8-bit mono silencioso (~100ms em loop contínuo, zero dependência de btoa/Buffer)
const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const encodeBase64 = (bytes) => {
    let out = ''
    for (let i = 0; i < bytes.length; i += 3) {
        const b0 = bytes[i]
        const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0
        const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0
        const trip = (b0 << 16) | (b1 << 8) | b2
        out += B64_CHARS[(trip >> 18) & 63]
        out += B64_CHARS[(trip >> 12) & 63]
        out += i + 1 < bytes.length ? B64_CHARS[(trip >> 6) & 63] : '='
        out += i + 2 < bytes.length ? B64_CHARS[trip & 63] : '='
    }
    return out
}

const buildSilentWavBytes = () => {
    // 44 bytes header + 800 bytes de silêncio 0x80 (unsigned 8-bit PCM zero-point)
    const sampleRate = 8000
    const numSamples = 800
    const totalBytes = 44 + numSamples
    const bytes = new Uint8Array(totalBytes)
    const writeStr = (offset, str) => {
        for (let i = 0; i < str.length; i += 1) bytes[offset + i] = str.charCodeAt(i)
    }
    const writeU32 = (offset, val) => {
        bytes[offset] = val & 0xff
        bytes[offset + 1] = (val >> 8) & 0xff
        bytes[offset + 2] = (val >> 16) & 0xff
        bytes[offset + 3] = (val >> 24) & 0xff
    }
    const writeU16 = (offset, val) => {
        bytes[offset] = val & 0xff
        bytes[offset + 1] = (val >> 8) & 0xff
    }
    writeStr(0, 'RIFF')
    writeU32(4, totalBytes - 8)
    writeStr(8, 'WAVE')
    writeStr(12, 'fmt ')
    writeU32(16, 16)
    writeU16(20, 1) // PCM
    writeU16(22, 1) // mono
    writeU32(24, sampleRate)
    writeU32(28, sampleRate)
    writeU16(32, 1)
    writeU16(34, 8)
    writeStr(36, 'data')
    writeU32(40, numSamples)
    bytes.fill(0x80, 44)
    return bytes
}

const SILENT_WAV_BYTES = buildSilentWavBytes()
export const SILENT_AUDIO_DATA_URI = `data:audio/wav;base64,${encodeBase64(SILENT_WAV_BYTES)}`

const ANCHOR_ID = 'tvMediaSessionAnchor'
const SUPPORTED_ACTIONS = ['play', 'pause', 'nexttrack', 'previoustrack', 'seekbackward', 'seekforward']

const sessionState = {
    initialized: false,
    isIOS: false,
    callbacks: {
        onPlay: null,
        onPause: null,
        onNext: null,
        onPrev: null,
        onSeekBy: null,
    },
    anchorEl: null,
    anchorBlobUrl: null,
}

export const isIOSDevice = (
    userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
    maxTouchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0,
) => {
    const ua = String(userAgent || '')
    if (/iPad|iPhone|iPod/i.test(ua)) return true
    if (/Macintosh/i.test(ua) && Number(maxTouchPoints) > 1) return true
    return false
}

const getMediaSession = () => (typeof navigator !== 'undefined' && navigator.mediaSession ? navigator.mediaSession : null)

const safeSetHandler = (ms, action, handler) => {
    if (!ms || typeof ms.setActionHandler !== 'function') return
    try {
        ms.setActionHandler(action, handler)
    } catch {
        // Alguns navegadores não suportam ações específicas
    }
}

const ensureSilentAnchor = () => {
    if (sessionState.isIOS || typeof document === 'undefined' || !document.body) return null
    if (sessionState.anchorEl && document.body.contains(sessionState.anchorEl)) {
        return sessionState.anchorEl
    }
    const existing = document.getElementById(ANCHOR_ID)
    if (existing) {
        sessionState.anchorEl = existing
        return existing
    }
    const audio = document.createElement('audio')
    audio.id = ANCHOR_ID
    // Usa blob: URL no navegador (100% aderente à CSP media-src 'self' blob: https:) com fallback data: em JSDOM
    const winBlob = typeof window !== 'undefined' ? window.Blob : undefined
    const winURL = typeof window !== 'undefined' ? window.URL : undefined
    if (typeof winBlob === 'function' && winURL && typeof winURL.createObjectURL === 'function') {
        try {
            const blob = new winBlob([SILENT_WAV_BYTES], { type: 'audio/wav' })
            sessionState.anchorBlobUrl = winURL.createObjectURL(blob)
            audio.src = sessionState.anchorBlobUrl
        } catch {
            audio.src = SILENT_AUDIO_DATA_URI
        }
    } else {
        audio.src = SILENT_AUDIO_DATA_URI
    }
    audio.loop = true
    audio.muted = false
    audio.volume = 0.01
    audio.setAttribute('playsinline', '')
    audio.setAttribute('aria-hidden', 'true')
    audio.className = 'hidden'
    document.body.appendChild(audio)
    sessionState.anchorEl = audio
    return audio
}

const destroySilentAnchor = () => {
    const el = sessionState.anchorEl || (typeof document !== 'undefined' ? document.getElementById(ANCHOR_ID) : null)
    if (el) {
        try {
            el.pause()
            el.removeAttribute('src')
        } catch {
            // Ignora falha em ambiente JSDOM/desmontado
        }
        el.remove()
    }
    const winURL = typeof window !== 'undefined' ? window.URL : undefined
    if (sessionState.anchorBlobUrl && winURL && typeof winURL.revokeObjectURL === 'function') {
        try {
            winURL.revokeObjectURL(sessionState.anchorBlobUrl)
        } catch {
            // Ignora
        }
    }
    sessionState.anchorBlobUrl = null
    sessionState.anchorEl = null
}

export const initTVMediaSession = ({
    onPlay = null,
    onPause = null,
    onNext = null,
    onPrev = null,
    onSeekBy = null,
    userAgent,
    maxTouchPoints,
} = {}) => {
    sessionState.initialized = true
    sessionState.isIOS = isIOSDevice(userAgent, maxTouchPoints)
    sessionState.callbacks = { onPlay, onPause, onNext, onPrev, onSeekBy }

    const ms = getMediaSession()
    if (!ms) return false

    safeSetHandler(ms, 'play', () => sessionState.callbacks.onPlay?.())
    safeSetHandler(ms, 'pause', () => sessionState.callbacks.onPause?.())
    safeSetHandler(ms, 'nexttrack', () => sessionState.callbacks.onNext?.())
    safeSetHandler(ms, 'previoustrack', () => sessionState.callbacks.onPrev?.())
    safeSetHandler(ms, 'seekbackward', (details) => {
        const offset = Math.abs(Number(details?.seekOffset) || 10)
        sessionState.callbacks.onSeekBy?.(-offset)
    })
    safeSetHandler(ms, 'seekforward', (details) => {
        const offset = Math.abs(Number(details?.seekOffset) || 10)
        sessionState.callbacks.onSeekBy?.(offset)
    })
    return true
}

export const syncTVMediaSession = ({
    title = '',
    channelLabel = '',
    formatLabel = '',
    coverUrl = '',
    isPlaying = true,
} = {}) => {
    const ms = getMediaSession()
    if (ms) {
        if (title && typeof window !== 'undefined' && typeof window.MediaMetadata === 'function') {
            const artistParts = [channelLabel, formatLabel].map((s) => String(s || '').trim()).filter(Boolean)
            const safeCover = sanitizeUrl(String(coverUrl || '').trim(), '')
            const artwork = safeCover
                ? [
                      { src: safeCover, sizes: '512x512', type: 'image/jpeg' },
                      { src: safeCover, sizes: '256x256', type: 'image/png' },
                  ]
                : []
            try {
                ms.metadata = new window.MediaMetadata({
                    title: String(title).trim(),
                    artist: artistParts.join(' • ') || 'GameVault TV',
                    album: 'GameVault TV',
                    artwork,
                })
            } catch {
                // Ignora caso MediaMetadata rejeite campos
            }
        }
        try {
            ms.playbackState = isPlaying ? 'playing' : 'paused'
        } catch {
            // Ignora
        }
    }

    if (!sessionState.isIOS) {
        if (isPlaying) {
            const anchor = ensureSilentAnchor()
            if (anchor && typeof anchor.play === 'function') {
                try {
                    const p = anchor.play()
                    if (p && typeof p.catch === 'function') p.catch(() => {})
                } catch {
                    // Ignora bloqueio de autoplay
                }
            }
        } else if (sessionState.anchorEl) {
            try {
                sessionState.anchorEl.pause()
            } catch {
                // Ignora
            }
        }
    }
}

export const clearTVMediaSession = () => {
    destroySilentAnchor()
    sessionState.initialized = false
    sessionState.callbacks = {
        onPlay: null,
        onPause: null,
        onNext: null,
        onPrev: null,
        onSeekBy: null,
    }

    const ms = getMediaSession()
    if (!ms) return
    SUPPORTED_ACTIONS.forEach((action) => safeSetHandler(ms, action, null))
    try {
        ms.metadata = null
        ms.playbackState = 'none'
    } catch {
        // Ignora
    }
}
