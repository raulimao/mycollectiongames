import { Config } from '../../../../js/config.js'
import { postProxy, postProxyJson } from '../../../../js/services/proxy.js'

describe('proxy.js - Unit Tests', () => {
    let originalProxyEndpoints

    beforeEach(() => {
        originalProxyEndpoints = Config.proxyEndpoints
        jest.clearAllMocks()
    })

    afterEach(() => {
        Config.proxyEndpoints = originalProxyEndpoints
    })

    it('should succeed on the first endpoint and parse JSON with postProxyJson', async () => {
        Config.proxyEndpoints = jest.fn(() => ['http://localhost:5500/proxy/test'])
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: jest.fn().mockResolvedValue({ results: [1, 2, 3] }),
        })

        const data = await postProxyJson('/proxy/test', { query: 'zelda' }, 2000)

        expect(global.fetch).toHaveBeenCalledTimes(1)
        expect(global.fetch).toHaveBeenCalledWith(
            'http://localhost:5500/proxy/test',
            expect.objectContaining({
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ query: 'zelda' }),
            })
        )
        expect(data).toEqual({ results: [1, 2, 3] })
    })

    it('should automatically fallback to the second endpoint when first fails or times out', async () => {
        Config.proxyEndpoints = jest.fn(() => [
            'http://localhost:3000/proxy/hltb',
            'http://localhost:5500/proxy/hltb',
        ])
        global.fetch = jest
            .fn()
            .mockRejectedValueOnce(new Error('AbortError: timeout'))
            .mockResolvedValueOnce({
                ok: true,
                status: 200,
                json: jest.fn().mockResolvedValue({ data: [{ game_name: 'Hades' }] }),
            })

        const res = await postProxy('/proxy/hltb', { searchTerms: ['Hades'] }, 1500)
        const json = await res.json()

        expect(global.fetch).toHaveBeenCalledTimes(2)
        expect(global.fetch.mock.calls[0][0]).toBe('http://localhost:3000/proxy/hltb')
        expect(global.fetch.mock.calls[1][0]).toBe('http://localhost:5500/proxy/hltb')
        expect(json.data[0].game_name).toBe('Hades')
    })

    it('should throw a clear error when all candidate endpoints fail', async () => {
        Config.proxyEndpoints = jest.fn(() => [
            'http://localhost:3000/proxy/fail',
            'http://localhost:5500/proxy/fail',
        ])
        global.fetch = jest
            .fn()
            .mockResolvedValueOnce({ ok: false, status: 502 })
            .mockResolvedValueOnce({ ok: false, status: 503 })

        await expect(postProxyJson('/proxy/fail', { a: 1 }, 1000)).rejects.toThrow('Proxy 503')
        expect(global.fetch).toHaveBeenCalledTimes(2)
    })

    it('should reject immediately without calling fetch when proxyEndpoints returns empty [] (static host)', async () => {
        Config.proxyEndpoints = jest.fn(() => [])
        global.fetch = jest.fn()

        await expect(postProxy('/proxy/youtube', { query: 'zelda' }, 1000)).rejects.toThrow('Proxy indisponível')
        await expect(postProxyJson('/proxy/rawg/details', { gameName: 'Zelda' }, 1000)).rejects.toThrow(
            'Proxy indisponível'
        )
        expect(global.fetch).not.toHaveBeenCalled()
    })
})
