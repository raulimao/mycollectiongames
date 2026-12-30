import {
    isIOSDevice,
    SILENT_AUDIO_DATA_URI,
    initTVMediaSession,
    syncTVMediaSession,
    clearTVMediaSession,
} from '../../../../../js/modules/tv/mediaSession.js'

describe('mediaSession.js — Bluetooth 2x/3x & Media Session API (Fase 18.1)', () => {
    let originalMediaSession
    let originalMediaMetadata
    let handlers
    let mockAudioPlay
    let mockAudioPause

    beforeEach(() => {
        originalMediaSession = navigator.mediaSession
        originalMediaMetadata = window.MediaMetadata
        handlers = {}

        Object.defineProperty(navigator, 'mediaSession', {
            configurable: true,
            writable: true,
            value: {
                metadata: null,
                playbackState: 'none',
                setActionHandler: jest.fn((action, fn) => {
                    handlers[action] = fn
                }),
            },
        })

        window.MediaMetadata = jest.fn(function MediaMetadataMock(init) {
            Object.assign(this, init)
        })

        mockAudioPlay = jest.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve())
        mockAudioPause = jest.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    })

    afterEach(() => {
        clearTVMediaSession()
        Object.defineProperty(navigator, 'mediaSession', {
            configurable: true,
            writable: true,
            value: originalMediaSession,
        })
        window.MediaMetadata = originalMediaMetadata
        mockAudioPlay.mockRestore()
        mockAudioPause.mockRestore()
        document.body.innerHTML = ''
    })

    test('isIOSDevice identifica corretamente iPhone/iPad/iPod/iPadOS vs Android/Windows/Linux', () => {
        expect(isIOSDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', 5)).toBe(true)
        expect(isIOSDevice('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)', 5)).toBe(true)
        expect(isIOSDevice('Mozilla/5.0 (iPod touch; CPU iPhone OS 15_0 like Mac OS X)', 5)).toBe(true)
        expect(isIOSDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe(true)

        expect(isIOSDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0)).toBe(false)
        expect(isIOSDevice('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/125.0', 5)).toBe(false)
        expect(isIOSDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0', 0)).toBe(false)
        expect(isIOSDevice('Mozilla/5.0 (X11; Linux x86_64) Firefox/128.0', 0)).toBe(false)
    })

    test('registra handlers play, pause, nexttrack (2x), previoustrack (3x), seekbackward e seekforward', () => {
        const onPlay = jest.fn()
        const onPause = jest.fn()
        const onNext = jest.fn()
        const onPrev = jest.fn()
        const onSeekBy = jest.fn()

        initTVMediaSession({ onPlay, onPause, onNext, onPrev, onSeekBy })

        expect(typeof handlers.play).toBe('function')
        expect(typeof handlers.pause).toBe('function')
        expect(typeof handlers.nexttrack).toBe('function')
        expect(typeof handlers.previoustrack).toBe('function')
        expect(typeof handlers.seekbackward).toBe('function')
        expect(typeof handlers.seekforward).toBe('function')

        handlers.play()
        handlers.pause()
        handlers.nexttrack()
        handlers.previoustrack()
        handlers.seekbackward({})
        handlers.seekforward({ seekOffset: 15 })

        expect(onPlay).toHaveBeenCalledTimes(1)
        expect(onPause).toHaveBeenCalledTimes(1)
        expect(onNext).toHaveBeenCalledTimes(1)
        expect(onPrev).toHaveBeenCalledTimes(1)
        expect(onSeekBy).toHaveBeenNthCalledWith(1, -10)
        expect(onSeekBy).toHaveBeenNthCalledWith(2, 15)
    })

    test('syncTVMediaSession atualiza metadata, playbackState e gerencia âncora silenciosa apenas fora do iOS', () => {
        initTVMediaSession({
            onNext: jest.fn(),
            onPrev: jest.fn(),
            userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/126.0',
            maxTouchPoints: 5,
        })

        syncTVMediaSession({
            title: 'Elden Ring',
            channelLabel: 'CH 103 • ARENA PLAY',
            formatLabel: 'Gameplay',
            coverUrl: 'https://cdn.example.com/elden.jpg',
            isPlaying: true,
        })

        expect(navigator.mediaSession.playbackState).toBe('playing')
        expect(navigator.mediaSession.metadata).toMatchObject({
            title: 'Elden Ring',
            artist: 'CH 103 • ARENA PLAY • Gameplay',
            album: 'GameVault TV',
        })
        expect(navigator.mediaSession.metadata.artwork[0].src).toBe('https://cdn.example.com/elden.jpg')

        const anchor = document.getElementById('tvMediaSessionAnchor')
        expect(anchor).not.toBeNull()
        expect(anchor.loop).toBe(true)
        expect(anchor.muted).toBe(false)
        expect(anchor.src).toContain('data:audio/wav;base64,')
        expect(SILENT_AUDIO_DATA_URI).toContain('data:audio/wav;base64,')
        expect(mockAudioPlay).toHaveBeenCalled()

        syncTVMediaSession({ title: 'Elden Ring', isPlaying: false })
        expect(navigator.mediaSession.playbackState).toBe('paused')
        expect(mockAudioPause).toHaveBeenCalled()

        clearTVMediaSession()
        expect(document.getElementById('tvMediaSessionAnchor')).toBeNull()
        expect(navigator.mediaSession.playbackState).toBe('none')
        expect(navigator.mediaSession.metadata).toBeNull()
    })

    test('NÃO cria âncora silenciosa no iOS Safari para evitar conflito de canal único', () => {
        initTVMediaSession({
            onNext: jest.fn(),
            userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)',
            maxTouchPoints: 5,
        })

        syncTVMediaSession({
            title: 'Hollow Knight',
            channelLabel: 'CH 106 • VAULT OST',
            isPlaying: true,
        })

        expect(navigator.mediaSession.playbackState).toBe('playing')
        expect(document.getElementById('tvMediaSessionAnchor')).toBeNull()
        expect(mockAudioPlay).not.toHaveBeenCalled()
    })

    test('falha graciosamente sem lançar erro quando navigator.mediaSession não existe ou audio.play rejeita', () => {
        mockAudioPlay.mockImplementation(() => Promise.reject(new Error('Autoplay blocked')))

        initTVMediaSession({
            onPlay: jest.fn(),
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
            maxTouchPoints: 0,
        })
        expect(() => syncTVMediaSession({ title: 'Celeste', isPlaying: true })).not.toThrow()

        clearTVMediaSession()
        Object.defineProperty(navigator, 'mediaSession', {
            configurable: true,
            writable: true,
            value: undefined,
        })

        expect(() => initTVMediaSession({ onNext: jest.fn() })).not.toThrow()
        expect(() => syncTVMediaSession({ title: 'Celeste', isPlaying: true })).not.toThrow()
        expect(() => clearTVMediaSession()).not.toThrow()
    })
})
