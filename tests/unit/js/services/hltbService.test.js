import { HLTBService } from '../../../../js/services/hltbService.js'

describe('HLTBService - Unit Tests', () => {
    beforeEach(() => {
        const localStorageMock = (() => {
            let store = {}
            return {
                getItem: (key) => (key in store ? store[key] : null),
                setItem: (key, value) => {
                    store[key] = typeof value === 'string' ? value : JSON.stringify(value)
                },
                removeItem: (key) => {
                    delete store[key]
                },
                clear: () => {
                    store = {}
                },
            }
        })()
        Object.defineProperty(window, 'localStorage', { value: localStorageMock, configurable: true, writable: true })
        HLTBService.clearCache()
        jest.clearAllMocks()
    })

    it('should not search if game name is too short', async () => {
        const result = await HLTBService.searchRaw('A')
        expect(result).toEqual([])
    })

    it('should save and load cache correctly', () => {
        const mockData = { name: 'Zelda', mainStory: 40, cachedAt: Date.now() }
        HLTBService.cache.set('zelda', mockData)
        HLTBService.saveCache()

        HLTBService.cache.clear()
        HLTBService.isCacheLoaded = false
        expect(HLTBService.cache.has('zelda')).toBe(false)

        HLTBService.loadCache()
        expect(HLTBService.cache.get('zelda')).toEqual(mockData)
    })

    it('should format game completion times correctly from proxy response', async () => {
        const mockFetchResponse = {
            ok: true,
            json: jest.fn().mockResolvedValue({
                data: [
                    {
                        game_name: 'Super Mario',
                        game_image: 'mario.jpg',
                        comp_main: 36000,
                        comp_plus: 72000,
                        comp_100: 108000,
                    },
                ],
            }),
        }
        global.fetch = jest.fn().mockResolvedValue(mockFetchResponse)

        const result = await HLTBService.search('Super Mario')

        expect(global.fetch).toHaveBeenCalledTimes(1)
        expect(result.mainStory).toBe(10)
        expect(result.mainExtras).toBe(20)
        expect(result.completionist).toBe(30)
        expect(result.imageUrl).toBe('https://howlongtobeat.com/games/mario.jpg')
    })

    it('should skip direct RAWG fallback gracefully when proxy fails and no user key is configured', async () => {
        const { Config } = await import('../../../../js/config.js')
        const prevKey = Config.RAWG_API_KEY
        Config.RAWG_API_KEY = ''

        global.fetch = jest.fn().mockRejectedValue(new Error('Proxy offline'))

        try {
            const result = await HLTBService.searchRaw('Metroid Prime')
            expect(result).toEqual([])
            const calledUrls = global.fetch.mock.calls.map((c) => String(c[0]))
            expect(calledUrls.some((u) => u.includes('api.rawg.io'))).toBe(false)
        } finally {
            Config.RAWG_API_KEY = prevKey
        }
    })
})
