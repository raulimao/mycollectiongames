import {
    DEFAULT_GAME_COVER_DATA_URI,
    applySafeImageFallback,
    getDefaultStatusForFilter,
    createLatestRequestGuard,
    activateButtonOnKey,
} from '../../../../js/utils/uiHelpers.js'

describe('uiHelpers — Fallback SVG, Status por Aba, Request Guard & A11y', () => {
    test('DEFAULT_GAME_COVER_DATA_URI é um data-URI SVG válido sem dependência externa', () => {
        expect(DEFAULT_GAME_COVER_DATA_URI).toMatch(/^data:image\/svg\+xml/)
        expect(DEFAULT_GAME_COVER_DATA_URI).not.toContain('via.placeholder.com')
    })

    test('applySafeImageFallback aplica fallback e limpa onerror evitando loop infinito', () => {
        const img = document.createElement('img')
        img.src = 'https://broken.example/cover.jpg'
        const fakeHandler = jest.fn()
        img.onerror = fakeHandler

        applySafeImageFallback(img)
        expect(img.onerror).toBeNull()
        expect(img.getAttribute('src')).toBe(DEFAULT_GAME_COVER_DATA_URI)

        // Tolerante a null/undefined
        expect(() => applySafeImageFallback(null)).not.toThrow()
    })

    test('getDefaultStatusForFilter mapeia corretamente cada aba ativa para o status do formulário', () => {
        expect(getDefaultStatusForFilter('collection')).toBe('Coleção')
        expect(getDefaultStatusForFilter('wishlist')).toBe('Desejado')
        expect(getDefaultStatusForFilter('backlog')).toBe('Backlog')
        expect(getDefaultStatusForFilter('store')).toBe('À venda')
        expect(getDefaultStatusForFilter('for_sale')).toBe('À venda')
        expect(getDefaultStatusForFilter('sold')).toBe('Vendido')
        expect(getDefaultStatusForFilter('feed')).toBe('Coleção')
        expect(getDefaultStatusForFilter('')).toBe('Coleção')
        expect(getDefaultStatusForFilter(undefined)).toBe('Coleção')
    })

    test('createLatestRequestGuard neutraliza race conditions de respostas fora de ordem', () => {
        const guard = createLatestRequestGuard()
        const req1 = guard.next()
        expect(guard.isLatest(req1)).toBe(true)

        const req2 = guard.next()
        expect(guard.isLatest(req1)).toBe(false)
        expect(guard.isLatest(req2)).toBe(true)

        guard.invalidate()
        expect(guard.isLatest(req2)).toBe(false)
    })

    test('activateButtonOnKey aciona callback apenas em Enter ou Space com preventDefault', () => {
        const cb = jest.fn()
        const enterEvt = { key: 'Enter', preventDefault: jest.fn() }
        const spaceEvt = { key: ' ', preventDefault: jest.fn() }
        const tabEvt = { key: 'Tab', preventDefault: jest.fn() }

        activateButtonOnKey(enterEvt, cb)
        activateButtonOnKey(spaceEvt, cb)
        activateButtonOnKey(tabEvt, cb)

        expect(cb).toHaveBeenCalledTimes(2)
        expect(enterEvt.preventDefault).toHaveBeenCalledTimes(1)
        expect(spaceEvt.preventDefault).toHaveBeenCalledTimes(1)
        expect(tabEvt.preventDefault).not.toHaveBeenCalled()
    })
})
