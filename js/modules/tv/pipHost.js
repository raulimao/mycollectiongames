/**
 * GameVault TV — Document PiP Same-Origin Host Controller (Micro-Patch 18.2b)
 * - Executado em /tv-pip-host.html (origem HTTP/HTTPS real, nunca about:blank)
 * - Garante header HTTP Referer válido (strict-origin-when-cross-origin) em todo embed YouTube,
 *   eliminando definitivamente o YouTube Erro 153 no Document Picture-in-Picture.
 * - Expõe API same-origin (`window.__gvPipHost`) e ponte `postMessage` restrita à própria origem.
 */

import { loadScriptOnce } from '../../utils/lazyLoader.js'
import { buildYouTubeCaptionParams, detectPlaybackLoopWrap } from '../../utils/tvHelpers.js'

const YT_IFRAME_API_URL = 'https://www.youtube.com/iframe_api'
const VALID_VIDEO_ID_RE = /^[a-zA-Z0-9_-]{6,20}$/
const HOST_STARTUP_STALL_TIMEOUT_MS = 15000

export const sanitizeYouTubeVideoId = (rawId) => {
    const clean = String(rawId || '').trim()
    return VALID_VIDEO_ID_RE.test(clean) ? clean : ''
}

export const buildYouTubeEmbedUrl = ({
    videoId,
    startSeconds = 0,
    muted = false,
    paused = false,
    captions = false,
    origin = '',
} = {}) => {
    const cleanId = sanitizeYouTubeVideoId(videoId)
    if (!cleanId) return ''

    const resolvedOrigin =
        origin || (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '')
    const cap = buildYouTubeCaptionParams(Boolean(captions))
    const params = new URLSearchParams({
        autoplay: paused ? '0' : '1',
        controls: '0',
        fs: '1',
        loop: '0',
        modestbranding: '1',
        enablejsapi: '1',
        disablekb: '1',
        rel: '0',
        iv_load_policy: '3',
        playsinline: '1',
        cc_load_policy: String(cap.cc_load_policy),
        cc_lang_pref: cap.cc_lang_pref,
        hl: cap.hl,
    })
    const safeStart = Math.max(0, Math.floor(Number(startSeconds) || 0))
    if (safeStart > 0) params.set('start', String(safeStart))
    if (muted) params.set('mute', '1')
    if (resolvedOrigin && resolvedOrigin !== 'null') params.set('origin', resolvedOrigin)

    return `https://www.youtube.com/embed/${encodeURIComponent(cleanId)}?${params.toString()}`
}

const ensureHostYouTubeAPI = () => {
    if (typeof window === 'undefined') return Promise.resolve(false)
    if (window.YT && typeof window.YT.Player === 'function') return Promise.resolve(true)

    return new Promise((resolve) => {
        const previousReady = window.onYouTubeIframeAPIReady
        let settled = false
        const finish = (ok) => {
            if (settled) return
            settled = true
            resolve(ok)
        }

        window.onYouTubeIframeAPIReady = () => {
            try {
                if (typeof previousReady === 'function') previousReady()
            } catch {
                // Ignora erro de callback anterior
            }
            finish(Boolean(window.YT && typeof window.YT.Player === 'function'))
        }

        loadScriptOnce(YT_IFRAME_API_URL, () => Boolean(window.YT && typeof window.YT.Player === 'function'))
            .then(() => {
                if (window.YT && typeof window.YT.Player === 'function') finish(true)
            })
            .catch(() => finish(false))

        // Poll defensivo caso o script já tenha disparado onYouTubeIframeAPIReady antes
        let attempts = 0
        const pollId = window.setInterval(() => {
            attempts += 1
            if (window.YT && typeof window.YT.Player === 'function') {
                window.clearInterval(pollId)
                finish(true)
            } else if (attempts >= 40) {
                window.clearInterval(pollId)
                finish(false)
            }
        }, 125)
    })
}

export const createPipHostController = (rootEl) => {
    let ytPlayer = null
    let iframeEl = null
    let currentVideoId = ''
    let currentMuted = false
    let currentPaused = false
    let currentCaptions = false
    let lastKnownTime = 0
    let lastKnownDuration = 0
    let prevObservedTime = 0
    let lastManualSeekAt = 0
    let playbackStarted = false
    let endedDispatched = false
    let startupStallTimerId = null
    let loadSeq = 0
    let timeIntervalId = null
    let callbacks = {}

    const clearStartupWatchdog = () => {
        if (startupStallTimerId !== null && typeof window !== 'undefined') {
            window.clearTimeout(startupStallTimerId)
            startupStallTimerId = null
        }
    }

    const armStartupWatchdog = (seqToken) => {
        clearStartupWatchdog()
        if (typeof window === 'undefined' || currentPaused) return
        startupStallTimerId = window.setTimeout(() => {
            startupStallTimerId = null
            if (seqToken !== loadSeq || playbackStarted || currentPaused) return
            callbacks.onError?.(150)
            postToParent({ type: 'gv-pip:error', code: 150 })
        }, HOST_STARTUP_STALL_TIMEOUT_MS)
    }

    const postToParent = (payload) => {
        if (typeof window === 'undefined') return
        const targetOrigin = window.location?.origin
        if (!targetOrigin || targetOrigin === 'null') return
        try {
            if (window.parent && window.parent !== window) {
                window.parent.postMessage(payload, targetOrigin)
            }
        } catch {
            // Ignora caso a janela pai já tenha sido fechada
        }
    }

    const stopTimePolling = () => {
        if (timeIntervalId !== null && typeof window !== 'undefined') {
            window.clearInterval(timeIntervalId)
            timeIntervalId = null
        }
    }

    const startTimePolling = () => {
        stopTimePolling()
        if (typeof window === 'undefined') return
        timeIntervalId = window.setInterval(() => {
            if (!ytPlayer || typeof ytPlayer.getCurrentTime !== 'function') return
            try {
                const t = Number(ytPlayer.getCurrentTime()) || 0
                const d = typeof ytPlayer.getDuration === 'function' ? Number(ytPlayer.getDuration()) || 0 : 0
                if (t > 0 || lastKnownTime === 0) lastKnownTime = t
                if (d > 0) lastKnownDuration = d

                if (
                    !currentPaused &&
                    !endedDispatched &&
                    detectPlaybackLoopWrap({
                        prevTime: prevObservedTime,
                        currentTime: t,
                        duration: d,
                        manualSeekAt: lastManualSeekAt,
                        now: Date.now(),
                    })
                ) {
                    endedDispatched = true
                    callbacks.onStateChange?.(0)
                    postToParent({ type: 'gv-pip:state', state: 0 })
                    return
                }
                if (t > 0) prevObservedTime = t

                callbacks.onTimeUpdate?.(lastKnownTime, lastKnownDuration)
                postToParent({ type: 'gv-pip:time', currentTime: lastKnownTime, duration: lastKnownDuration })
            } catch {
                // Player ainda inicializando
            }
        }, 500)
    }

    const destroyPlayerInstance = () => {
        clearStartupWatchdog()
        stopTimePolling()
        if (ytPlayer) {
            try {
                if (typeof ytPlayer.destroy === 'function') ytPlayer.destroy()
            } catch {
                // Ignora falha ao destruir player
            }
            ytPlayer = null
        }
        if (iframeEl) {
            try {
                iframeEl.src = 'about:blank'
                iframeEl.remove()
            } catch {
                // Ignora
            }
            iframeEl = null
        }
        if (rootEl) rootEl.innerHTML = ''
    }

    const applyHostCaptions = (player, enabled) => {
        if (!player) return false
        try {
            if (enabled) {
                player.loadModule?.('captions')
                const list = typeof player.getOption === 'function' ? player.getOption('captions', 'tracklist') : null
                if (Array.isArray(list) && list.length > 0) {
                    const pt =
                        list.find((t) => String(t?.languageCode || '').toLowerCase().startsWith('pt-br')) ||
                        list.find((t) => String(t?.languageCode || '').toLowerCase().startsWith('pt'))
                    player.setOption?.(
                        'captions',
                        'track',
                        pt || { ...list[0], translationLanguage: { languageCode: 'pt', languageName: 'Português' } },
                    )
                    return true
                }
                player.setOption?.('captions', 'track', { languageCode: 'pt' })
                return false
            }
            player.setOption?.('captions', 'track', {})
            player.unloadModule?.('captions')
            return true
        } catch {
            return false
        }
    }

    const attachYTPlayerToFrame = (frame, seqToken) => {
        ensureHostYouTubeAPI().then((ready) => {
            if (!ready || seqToken !== loadSeq || !frame || !frame.isConnected) return
            try {
                ytPlayer = new window.YT.Player(frame, {
                    events: {
                        onReady: (event) => {
                            if (seqToken !== loadSeq) return
                            try {
                                if (currentMuted) event.target.mute()
                                else event.target.unMute()
                                applyHostCaptions(event.target, currentCaptions)
                                if (currentPaused) event.target.pauseVideo()
                                else event.target.playVideo()
                            } catch {
                                // Ignora restrição de autoplay
                            }
                            startTimePolling()
                            if (!playbackStarted && !currentPaused) armStartupWatchdog(seqToken)
                            callbacks.onReady?.({ videoId: currentVideoId })
                            postToParent({ type: 'gv-pip:ready', videoId: currentVideoId })
                        },
                        onStateChange: (event) => {
                            if (seqToken !== loadSeq) return
                            const stateCode = event?.data
                            const PS = window.YT?.PlayerState || { ENDED: 0, PLAYING: 1, PAUSED: 2 }
                            if (stateCode === PS.PLAYING) {
                                playbackStarted = true
                                clearStartupWatchdog()
                                currentPaused = false
                            } else if (stateCode === PS.PAUSED) {
                                playbackStarted = true
                                clearStartupWatchdog()
                                currentPaused = true
                            } else if (stateCode === PS.ENDED) {
                                playbackStarted = true
                                clearStartupWatchdog()
                                if (endedDispatched) return
                                endedDispatched = true
                            }
                            callbacks.onStateChange?.(stateCode)
                            postToParent({ type: 'gv-pip:state', state: stateCode })
                        },
                        onError: (event) => {
                            if (seqToken !== loadSeq) return
                            clearStartupWatchdog()
                            callbacks.onError?.(event?.data)
                            postToParent({ type: 'gv-pip:error', code: event?.data })
                        },
                    },
                })
            } catch {
                // Mantém o iframe nativo tocando caso o wrapper falhe
            }
        })
    }

    const loadVideo = ({ videoId, startSeconds = 0, muted = false, paused = false, captions = currentCaptions } = {}) => {
        const cleanId = sanitizeYouTubeVideoId(videoId)
        if (!cleanId || !rootEl) return false

        const safeStart = Math.max(0, Math.floor(Number(startSeconds) || 0))
        currentVideoId = cleanId
        currentMuted = Boolean(muted)
        currentPaused = Boolean(paused)
        currentCaptions = Boolean(captions)
        lastKnownTime = safeStart
        prevObservedTime = safeStart
        playbackStarted = false
        endedDispatched = false

        // Se o YT.Player já está ativo no iframe same-origin, troca o vídeo sem recriar o iframe
        if (ytPlayer && iframeEl && iframeEl.isConnected && typeof ytPlayer.loadVideoById === 'function') {
            loadSeq += 1
            const seqToken = loadSeq
            try {
                if (currentMuted && typeof ytPlayer.mute === 'function') ytPlayer.mute()
                else if (!currentMuted && typeof ytPlayer.unMute === 'function') ytPlayer.unMute()

                if (currentPaused && typeof ytPlayer.cueVideoById === 'function') {
                    ytPlayer.cueVideoById({ videoId: cleanId, startSeconds: safeStart })
                } else {
                    ytPlayer.loadVideoById({ videoId: cleanId, startSeconds: safeStart })
                }
                applyHostCaptions(ytPlayer, currentCaptions)
                startTimePolling()
                if (!currentPaused) armStartupWatchdog(seqToken)
                return true
            } catch {
                // Fallback para recriação limpa do iframe
            }
        }

        loadSeq += 1
        const seqToken = loadSeq
        destroyPlayerInstance()

        const embedUrl = buildYouTubeEmbedUrl({
            videoId: cleanId,
            startSeconds: safeStart,
            muted: currentMuted,
            paused: currentPaused,
            captions: currentCaptions,
        })
        if (!embedUrl) return false

        const frame = document.createElement('iframe')
        frame.id = 'pipYtIframe'
        frame.className = 'pip-host-iframe'
        frame.title = 'GameVault TV — Vídeo Flutuante'
        frame.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture'
        frame.allowFullscreen = true
        frame.referrerPolicy = 'strict-origin-when-cross-origin'
        frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin')
        frame.src = embedUrl

        iframeEl = frame
        rootEl.appendChild(frame)
        attachYTPlayerToFrame(frame, seqToken)
        return true
    }

    const play = () => {
        currentPaused = false
        try {
            ytPlayer?.playVideo?.()
        } catch {
            // Ignora
        }
    }

    const pause = () => {
        currentPaused = true
        try {
            ytPlayer?.pauseVideo?.()
        } catch {
            // Ignora
        }
    }

    const setMuted = (muted) => {
        currentMuted = Boolean(muted)
        try {
            if (currentMuted) ytPlayer?.mute?.()
            else ytPlayer?.unMute?.()
        } catch {
            // Ignora
        }
    }

    const setCaptionsEnabled = (enabled) => {
        currentCaptions = Boolean(enabled)
        const applied = applyHostCaptions(ytPlayer, currentCaptions)
        if (!applied && currentVideoId && rootEl) {
            const currTime = Math.max(0, Math.floor(getCurrentTime()))
            loadSeq += 1
            const seqToken = loadSeq
            destroyPlayerInstance()
            const embedUrl = buildYouTubeEmbedUrl({
                videoId: currentVideoId,
                startSeconds: currTime,
                muted: currentMuted,
                paused: currentPaused,
                captions: currentCaptions,
            })
            if (embedUrl) {
                const frame = document.createElement('iframe')
                frame.id = 'pipYtIframe'
                frame.className = 'pip-host-iframe'
                frame.title = 'GameVault TV — Vídeo Flutuante'
                frame.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture'
                frame.allowFullscreen = true
                frame.referrerPolicy = 'strict-origin-when-cross-origin'
                frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin')
                frame.src = embedUrl
                iframeEl = frame
                rootEl.appendChild(frame)
                attachYTPlayerToFrame(frame, seqToken)
            }
        }
    }

    const seekBy = (deltaSeconds = 0) => {
        const delta = Number(deltaSeconds) || 0
        if (!delta) return
        lastManualSeekAt = Date.now()
        try {
            const curr =
                typeof ytPlayer?.getCurrentTime === 'function' ? Number(ytPlayer.getCurrentTime()) || lastKnownTime : lastKnownTime
            const dur = typeof ytPlayer?.getDuration === 'function' ? Number(ytPlayer.getDuration()) || lastKnownDuration : lastKnownDuration
            const target = dur > 0 ? Math.max(0, Math.min(dur - 1, curr + delta)) : Math.max(0, curr + delta)
            lastKnownTime = target
            ytPlayer?.seekTo?.(target, true)
        } catch {
            // Ignora
        }
    }

    const getCurrentTime = () => {
        if (ytPlayer && typeof ytPlayer.getCurrentTime === 'function') {
            try {
                const live = Number(ytPlayer.getCurrentTime())
                if (Number.isFinite(live) && live >= 0) {
                    lastKnownTime = live
                    return live
                }
            } catch {
                // Usa último tempo conhecido
            }
        }
        return lastKnownTime
    }

    const getState = () => ({
        videoId: currentVideoId,
        currentTime: getCurrentTime(),
        duration: lastKnownDuration,
        muted: currentMuted,
        paused: currentPaused,
    })

    const setCallbacks = (nextCallbacks = {}) => {
        callbacks = nextCallbacks && typeof nextCallbacks === 'object' ? { ...nextCallbacks } : {}
    }

    const destroy = () => {
        loadSeq += 1
        callbacks = {}
        destroyPlayerInstance()
    }

    return {
        loadVideo,
        play,
        pause,
        setMuted,
        setCaptionsEnabled,
        seekBy,
        getCurrentTime,
        getState,
        setCallbacks,
        destroy,
    }
}

const bootPipHostPage = () => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return
    const rootEl = document.getElementById('pipHostRoot')
    if (!rootEl) return

    const controller = createPipHostController(rootEl)
    window.__gvPipHost = controller

    try {
        const targetOrigin = window.location?.origin
        if (targetOrigin && targetOrigin !== 'null' && window.parent && window.parent !== window) {
            window.parent.postMessage({ type: 'gv-pip:host-ready' }, targetOrigin)
        }
    } catch {
        // Ignora
    }

    window.addEventListener('message', (event) => {
        if (event.origin !== window.location.origin) return
        const msg = event.data
        if (!msg || typeof msg !== 'object') return

        if (msg.type === 'gv-pip:load') controller.loadVideo(msg)
        else if (msg.type === 'gv-pip:play') controller.play()
        else if (msg.type === 'gv-pip:pause') controller.pause()
        else if (msg.type === 'gv-pip:mute') controller.setMuted(Boolean(msg.muted))
        else if (msg.type === 'gv-pip:captions') controller.setCaptionsEnabled(Boolean(msg.captions))
        else if (msg.type === 'gv-pip:seek-by') controller.seekBy(Number(msg.delta) || 0)
        else if (msg.type === 'gv-pip:destroy') controller.destroy()
    })

    window.addEventListener('pagehide', () => controller.destroy())

    const params = new URLSearchParams(window.location.search)
    const initialVideoId = sanitizeYouTubeVideoId(params.get('videoId'))
    if (initialVideoId) {
        controller.loadVideo({
            videoId: initialVideoId,
            startSeconds: Number(params.get('start') || 0),
            muted: params.get('muted') === '1',
            paused: params.get('paused') === '1',
            captions: params.get('captions') === '1',
        })
    }
}

bootPipHostPage()
