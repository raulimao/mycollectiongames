import {
    PIP_CORNERS,
    normalizePipCorner,
    resolveNearestPipCorner,
    openDocumentPiP,
    closeDocumentPiP,
    isDocumentPiPActive,
    getDocumentPiPMode,
    updateDocumentPiPVideo,
    controlDocumentPiPPlayer,
    launchGlobalVideoPiP,
} from '../../../../js/modules/pipManager.js'

describe('pipManager.js — PiP Global em 2 Camadas (Fase 18.1)', () => {
    let originalDocPiP

    beforeEach(() => {
        originalDocPiP = window.documentPictureInPicture
        document.body.innerHTML = ''
    })

    afterEach(() => {
        closeDocumentPiP()
        window.documentPictureInPicture = originalDocPiP
        document.body.innerHTML = ''
    })

    test('normalizePipCorner valida enum e aplica fallback bottom-right', () => {
        expect(PIP_CORNERS).toEqual(['bottom-right', 'bottom-left', 'top-right', 'top-left'])
        expect(normalizePipCorner('top-left')).toBe('top-left')
        expect(normalizePipCorner('BOTTOM-LEFT')).toBe('bottom-left')
        expect(normalizePipCorner('center')).toBe('bottom-right')
        expect(normalizePipCorner(null)).toBe('bottom-right')
    })

    test('resolveNearestPipCorner faz snap preciso para os 4 cantos respeitando o centro do card', () => {
        const vp = { width: 320, height: 180, viewportWidth: 1440, viewportHeight: 900 }
        expect(resolveNearestPipCorner({ ...vp, x: 1050, y: 680 })).toBe('bottom-right')
        expect(resolveNearestPipCorner({ ...vp, x: 40, y: 680 })).toBe('bottom-left')
        expect(resolveNearestPipCorner({ ...vp, x: 1080, y: 30 })).toBe('top-right')
        expect(resolveNearestPipCorner({ ...vp, x: 24, y: 24 })).toBe('top-left')
    })

    test('Camada 1 (openDocumentPiP): move nó do player sem recriar, conecta controles e devolve no pagehide', async () => {
        const host = document.createElement('div')
        host.id = 'tvVideoStage'
        const playerNode = document.createElement('div')
        playerNode.id = 'tvMediaMount'
        playerNode.dataset.identity = 'original-node'
        host.appendChild(playerNode)
        document.body.appendChild(host)

        const pipDoc = document.implementation.createHTMLDocument('GameVault PiP')
        const pagehideListeners = []
        const mockPipWindow = {
            document: pipDoc,
            closed: false,
            addEventListener: jest.fn((evt, cb) => {
                if (evt === 'pagehide') pagehideListeners.push(cb)
            }),
            close: jest.fn(() => {
                mockPipWindow.closed = true
                pagehideListeners.forEach((cb) => cb())
            }),
        }

        window.documentPictureInPicture = {
            requestWindow: jest.fn(async () => mockPipWindow),
        }

        const onPrev = jest.fn()
        const onPlayPause = jest.fn()
        const onNext = jest.fn()
        const onReturn = jest.fn()

        const result = await openDocumentPiP({
            contentEl: playerNode,
            title: 'Zelda: Tears of the Kingdom',
            onPrev,
            onPlayPause,
            onNext,
            onReturn,
        })

        expect(result.ok).toBe(true)
        expect(isDocumentPiPActive()).toBe(true)
        expect(window.documentPictureInPicture.requestWindow).toHaveBeenCalledWith({ width: 420, height: 280 })

        // O MESMO nó DOM foi movido (zero reload do YT.Player!)
        const movedNode = pipDoc.getElementById('tvMediaMount')
        expect(movedNode).toBe(playerNode)
        expect(movedNode.dataset.identity).toBe('original-node')

        // Botões da barra Document PiP acionam callbacks reais
        pipDoc.querySelector('[data-doc-pip-action="prev"]').click()
        pipDoc.querySelector('[data-doc-pip-action="play-pause"]').click()
        pipDoc.querySelector('[data-doc-pip-action="next"]').click()
        expect(onPrev).toHaveBeenCalledTimes(1)
        expect(onPlayPause).toHaveBeenCalledTimes(1)
        expect(onNext).toHaveBeenCalledTimes(1)

        // Clicar em Voltar / pagehide devolve o MESMO nó ao container pai original
        pipDoc.querySelector('[data-doc-pip-action="return"]').click()
        expect(onReturn).toHaveBeenCalledTimes(1)
        expect(isDocumentPiPActive()).toBe(false)
        expect(host.querySelector('#tvMediaMount')).toBe(playerNode)
    })

    test('Camada 2 (Fallback): openDocumentPiP retorna ok:false sem lançar erro quando API não existe', async () => {
        window.documentPictureInPicture = undefined
        const node = document.createElement('div')
        document.body.appendChild(node)

        const res = await openDocumentPiP({ contentEl: node, title: 'Celeste' })
        expect(res).toMatchObject({ ok: false, reason: 'unsupported' })
        expect(isDocumentPiPActive()).toBe(false)
    })

    test('launchGlobalVideoPiP transfere vídeo resolvido do #gameDetailModal preservando videoId/formato e privacidade', async () => {
        const onActivateTvPiP = jest.fn(async () => ({ ok: true, mode: 'mini-player' }))
        const game = { id: 'g1', title: 'Hades', platform: 'Nintendo Switch', status: 'Jogando' }

        const res = await launchGlobalVideoPiP({
            game,
            format: 'gameplay',
            videoId: 'abc123XYZ00',
            trailerUrl: null,
            isShared: true,
            onActivateTvPiP,
        })

        expect(res.ok).toBe(true)
        expect(onActivateTvPiP).toHaveBeenCalledWith({
            game,
            format: 'GAMEPLAY',
            videoId: 'abc123XYZ00',
            trailerUrl: null,
            isShared: true,
        })
    })

    test('Micro-Patch 18.2b (YouTube Same-Origin Host): monta /tv-pip-host.html sem mover nó para about:blank, troca vídeo ao vivo e devolve currentTime exato no pagehide', async () => {
        const host = document.createElement('div')
        host.id = 'tvVideoStage'
        const playerNode = document.createElement('div')
        playerNode.id = 'tvMediaMount'
        host.appendChild(playerNode)
        document.body.appendChild(host)

        const pipDoc = document.implementation.createHTMLDocument('GameVault PiP')
        const pagehideListeners = []
        const mockPipWindow = {
            document: pipDoc,
            closed: false,
            addEventListener: jest.fn((evt, cb) => {
                if (evt === 'pagehide') pagehideListeners.push(cb)
            }),
            close: jest.fn(() => {
                mockPipWindow.closed = true
                pagehideListeners.forEach((cb) => cb())
            }),
        }

        window.documentPictureInPicture = {
            requestWindow: jest.fn(async () => mockPipWindow),
        }

        const mockHostApi = {
            loadVideo: jest.fn(),
            play: jest.fn(),
            pause: jest.fn(),
            setMuted: jest.fn(),
            setCaptionsEnabled: jest.fn(),
            seekBy: jest.fn(),
            getCurrentTime: jest.fn(() => 287),
            destroy: jest.fn(),
            setCallbacks: jest.fn(),
        }

        const onClose = jest.fn()
        const onReturn = jest.fn()

        const result = await openDocumentPiP({
            contentEl: playerNode,
            youtube: {
                videoId: 'ytDemoMain01',
                startSeconds: 142,
                muted: false,
                paused: false,
            },
            title: 'CH 101 • Elden Ring',
            isPaused: false,
            onReturn,
            onClose,
        })

        expect(result.ok).toBe(true)
        expect(result.mode).toBe('youtube-host')
        expect(getDocumentPiPMode()).toBe('youtube-host')

        // O #tvMediaMount NÃO foi movido para about:blank (permanece na aba principal evitando Erro 153)
        expect(host.querySelector('#tvMediaMount')).toBe(playerNode)

        // Um iframe same-origin /tv-pip-host.html foi montado com referrerpolicy correto
        const hostFrame = pipDoc.getElementById('docPipHostFrame')
        expect(hostFrame).not.toBeNull()
        expect(hostFrame.getAttribute('src')).toContain('/tv-pip-host.html?')
        expect(hostFrame.getAttribute('src')).toContain('videoId=ytDemoMain01')
        expect(hostFrame.getAttribute('src')).toContain('start=142')
        expect(hostFrame.getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin')

        // Simula o host same-origin carregado expondo window.__gvPipHost
        Object.defineProperty(hostFrame, 'contentWindow', {
            configurable: true,
            value: { __gvPipHost: mockHostApi },
        })
        hostFrame.dispatchEvent(new Event('load'))
        expect(mockHostApi.setCallbacks).toHaveBeenCalledTimes(1)

        // Trocar vídeo no Document PiP mantém a janela aberta e chama loadVideo no host
        const updated = updateDocumentPiPVideo({
            videoId: 'ytNextVid02',
            title: 'CH 101 • Super Mario Odyssey',
            startSeconds: 0,
            muted: true,
            paused: false,
        })
        expect(updated).toBe(true)
        expect(pipDoc.getElementById('docPipTitle').textContent).toBe('CH 101 • Super Mario Odyssey')
        expect(mockHostApi.loadVideo).toHaveBeenCalledWith({
            videoId: 'ytNextVid02',
            startSeconds: 0,
            muted: true,
            paused: false,
            captions: false,
        })

        // Controles Play/Pause/Mute/Legendas/Seek são encaminhados ao host sem acordar o player principal
        controlDocumentPiPPlayer('pause')
        controlDocumentPiPPlayer('play')
        controlDocumentPiPPlayer('mute')
        controlDocumentPiPPlayer('unmute')
        controlDocumentPiPPlayer('captions', true)
        controlDocumentPiPPlayer('seekBy', 15)
        expect(mockHostApi.pause).toHaveBeenCalledTimes(1)
        expect(mockHostApi.play).toHaveBeenCalledTimes(1)
        expect(mockHostApi.setMuted).toHaveBeenNthCalledWith(1, true)
        expect(mockHostApi.setMuted).toHaveBeenNthCalledWith(2, false)
        expect(mockHostApi.setCaptionsEnabled).toHaveBeenCalledWith(true)
        expect(mockHostApi.seekBy).toHaveBeenCalledWith(15)

        // Fechar/Expandir lê currentTime exato (287s), destrói o host e devolve controle via onClose
        pipDoc.querySelector('[data-doc-pip-action="return"]').click()
        expect(mockHostApi.destroy).toHaveBeenCalledTimes(1)
        expect(onReturn).toHaveBeenCalledWith(expect.objectContaining({ resumeTime: 287, mode: 'youtube-host' }))
        expect(onClose).toHaveBeenCalledWith(expect.objectContaining({ resumeTime: 287, mode: 'youtube-host' }))
        expect(isDocumentPiPActive()).toBe(false)
        expect(getDocumentPiPMode()).toBeNull()
    })
})
