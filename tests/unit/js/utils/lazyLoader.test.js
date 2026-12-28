import { loadScriptOnce, resetLazyLoaderCache } from '../../../../js/utils/lazyLoader.js'

describe('lazyLoader — Carregamento sob demanda de CDNs', () => {
    beforeEach(() => {
        resetLazyLoaderCache()
        document.head.innerHTML = ''
        delete window.__TEST_LIB__
    })

    test('retorna imediatamente quando globalCheck já está disponível', async () => {
        window.__TEST_LIB__ = { ready: true }
        const res = await loadScriptOnce('https://cdn.example/lib.js', () => Boolean(window.__TEST_LIB__))
        expect(res).toBe(true)
        expect(document.head.querySelectorAll('script')).toHaveLength(0)
    })

    test('injeta script uma única vez mesmo em chamadas concorrentes e resolve no onload', async () => {
        const p1 = loadScriptOnce('https://cdn.example/vendor-lib.js', () => Boolean(window.__TEST_LIB__))
        const p2 = loadScriptOnce('https://cdn.example/vendor-lib.js', () => Boolean(window.__TEST_LIB__))

        const scripts = document.head.querySelectorAll('script')
        expect(scripts).toHaveLength(1)
        expect(scripts[0].src).toBe('https://cdn.example/vendor-lib.js')

        window.__TEST_LIB__ = function MockVendorLib() {}
        scripts[0].dispatchEvent(new Event('load'))

        const [r1, r2] = await Promise.all([p1, p2])
        expect(r1).toBe(true)
        expect(r2).toBe(true)
    })

    test('rejeita e limpa cache se o carregamento falhar, permitindo nova tentativa', async () => {
        const p1 = loadScriptOnce('https://cdn.example/xlsx.js', () => Boolean(window.__TEST_LIB__))
        const script1 = document.head.querySelector('script')
        script1.dispatchEvent(new Event('error'))

        await expect(p1).rejects.toThrow(/Falha ao carregar script/)

        const p2 = loadScriptOnce('https://cdn.example/xlsx.js', () => Boolean(window.__TEST_LIB__))
        const script2 = document.head.querySelector('script')
        expect(script2).not.toBeNull()
        window.__TEST_LIB__ = { utils: {} }
        script2.dispatchEvent(new Event('load'))

        await expect(p2).resolves.toBe(true)
    })
})
