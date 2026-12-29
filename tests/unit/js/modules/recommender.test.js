const mockPostProxyJson = jest.fn()
const mockIdbStore = new Map()

jest.mock('../../../../js/services/proxy.js', () => ({
    postProxyJson: (...args) => mockPostProxyJson(...args),
}))

jest.mock('../../../../js/services/api.js', () => ({
    CacheService: {
        get: jest.fn(async (k) => (mockIdbStore.has(k) ? mockIdbStore.get(k) : null)),
        set: jest.fn(async (k, v) => {
            mockIdbStore.set(k, v)
        }),
        remove: jest.fn(async (k) => {
            mockIdbStore.delete(k)
        }),
    },
}))

import {
    resolveCollectionPlatforms,
    resolveTargetPlatformForRec,
    formatPlatformBadge,
    getRecommendations,
    getRecommendationTrack,
    getIgnoredGames,
    getIgnoredGamesMeta,
    ignoreGame,
    clearRecommendationCache,
} from '../../../../js/modules/recommender.js'

describe('recommender.js - Multiplatform & Smart Proxy Unit Tests', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        mockIdbStore.clear()
        const store = {}
        Object.defineProperty(window, 'localStorage', {
            value: {
                getItem: (k) => (k in store ? store[k] : null),
                setItem: (k, v) => {
                    store[k] = String(v)
                },
                removeItem: (k) => {
                    delete store[k]
                },
                clear: () => {
                    Object.keys(store).forEach((k) => delete store[k])
                },
            },
            configurable: true,
            writable: true,
        })
        clearRecommendationCache()
    })

    it('should map known platforms to RAWG IDs and pick predominant platform', () => {
        const games = [
            { title: 'God of War', platform: 'PlayStation 5', status: 'Jogo Zerado' },
            { title: 'Spider-Man 2', platform: 'PlayStation 5', status: 'Platinado' },
            { title: 'Hades', platform: 'PC', status: 'Jogando' },
            { title: 'Mario Kart World', platform: 'Nintendo Switch 2', status: 'Coleção' },
            { title: 'Halo Infinite', platform: 'Xbox Series X/S', status: 'Backlog' },
            { title: 'Starfield', platform: 'Xbox Series X', status: 'Backlog' },
            { title: 'Gears 3', platform: 'Xbox 360', status: 'Jogo Zerado' },
            { title: 'The Last of Us', platform: 'PlayStation 3', status: 'Jogo Zerado' },
            { title: 'Hollow Knight', platform: 'Steam Deck', status: 'Jogando' },
            { title: 'Genshin Impact', platform: 'Mobile', status: 'Jogando' },
        ]

        const info = resolveCollectionPlatforms(games)

        expect(info.predominantPlatform).toBe('PlayStation 5')
        expect(info.rawgIds).toEqual(expect.arrayContaining([187, 4, 7, 186, 14, 16, 3, 21]))
        expect(info.rawgPlatformsParam.split(',').map(Number)).toEqual(
            expect.arrayContaining([187, 4, 7, 186, 14, 16, 3, 21])
        )
    })

    it('should fallback safely when collection is empty or only has Outros', () => {
        const emptyInfo = resolveCollectionPlatforms([])
        expect(emptyInfo.predominantPlatform).toBe('PC')
        expect(emptyInfo.rawgIds).toEqual([])
        expect(emptyInfo.rawgPlatformsParam).toBe('')

        const outrosInfo = resolveCollectionPlatforms([
            { title: 'Retro Homebrew', platform: 'Outros', status: 'Coleção' },
        ])
        expect(outrosInfo.predominantPlatform).toBe('Outros')
        expect(outrosInfo.rawgIds).toEqual([])
        expect(outrosInfo.rawgPlatformsParam).toBe('')
    })

    it('should resolve compatible target platform for a recommendation from user collection', () => {
        const userGames = [
            { title: 'Bloodborne', platform: 'PlayStation 4', status: 'Platinado' },
            { title: 'Elden Ring', platform: 'PlayStation 5', status: 'Platinado' },
            { title: 'Demon Souls', platform: 'PlayStation 5', status: 'Jogo Zerado' },
        ]
        const recOnPs5AndPc = {
            name: 'Sekiro',
            platforms: ['PC', 'PlayStation 5', 'PlayStation 4'],
        }
        expect(resolveTargetPlatformForRec(recOnPs5AndPc, userGames)).toBe('PlayStation 5')

        const recNoPlatformMeta = { name: 'Mystery Game', platforms: [] }
        expect(resolveTargetPlatformForRec(recNoPlatformMeta, userGames)).toBe('PlayStation 5')
    })

    it('should fetch recommendations via Smart Proxy /proxy/rawg/discover without direct api.rawg.io fetch', async () => {
        global.fetch = jest.fn()
        mockPostProxyJson.mockResolvedValue({
            results: [
                {
                    id: 999,
                    name: 'Metaphor: ReFantazio',
                    background_image: 'https://img.example/metaphor.jpg',
                    rating: 4.7,
                    metacritic: 94,
                    released: '2024-10-11',
                    genres: [{ name: 'RPG' }],
                    tags: [{ name: 'Story Rich' }],
                    platforms: [{ platform: { id: 187, name: 'PlayStation 5' } }],
                    short_screenshots: [],
                    slug: 'metaphor-refantazio',
                },
            ],
        })

        const userGames = [
            {
                title: 'Persona 5 Royal',
                platform: 'PlayStation 5',
                status: 'Platinado',
                tags: ['Genre:RPG', 'Sub:Story Rich'],
            },
        ]

        const result = await getRecommendations(userGames, 5)

        expect(global.fetch).not.toHaveBeenCalled()
        // Cold start otimizado: 1 request (Lazy Tracks) com exclude_additions e slug oficial de RPG
        expect(mockPostProxyJson).toHaveBeenCalledTimes(1)
        expect(mockPostProxyJson.mock.calls[0][0]).toBe('/proxy/rawg/discover')
        expect(mockPostProxyJson.mock.calls[0][1].platforms).toBe('187')
        expect(mockPostProxyJson.mock.calls[0][1].exclude_additions).toBe(true)
        expect(mockPostProxyJson.mock.calls[0][1].genres).toBe('role-playing-games-rpg')
        expect(result.topMatch.length).toBeGreaterThan(0)
        expect(result.topMatch[0].targetPlatform).toBe('PlayStation 5')
        expect(result.topMatch[0].matchScore).toBeGreaterThanOrEqual(78)
    })

    it('should deduplicate concurrent in-flight track requests and persist Rocchio metadata on ignoreGame', async () => {
        mockPostProxyJson.mockResolvedValue({
            results: [
                {
                    id: 777,
                    name: 'Chrono Trigger',
                    rating: 4.8,
                    metacritic: 92,
                    genres: [{ name: 'RPG' }],
                    tags: [{ name: 'JRPG' }],
                    platforms: [{ platform: { id: 4, name: 'PC' } }],
                    short_screenshots: [],
                },
            ],
        })

        const userGames = [
            { title: 'Elden Ring', platform: 'PlayStation 5', status: 'Platinado', tags: ['Genre:RPG'] },
        ]

        const [a, b] = await Promise.all([
            getRecommendationTrack('top', userGames, { count: 5 }),
            getRecommendationTrack('top', userGames, { count: 5 }),
        ])
        expect(mockPostProxyJson).toHaveBeenCalledTimes(1)
        expect(a[0].name).toBe('Chrono Trigger')
        expect(b[0].name).toBe('Chrono Trigger')
        // Honest platform: PC-only game is NOT fabricated as PlayStation 5
        expect(a[0].targetPlatform).toBe('PC')
        expect(a[0].ownedPlatformMatch).toBe(false)

        ignoreGame(777, { genres: ['RPG'], tags: ['JRPG'] })
        expect(getIgnoredGames()).toContain(777)
        expect(getIgnoredGamesMeta()).toEqual([{ id: 777, genres: ['RPG'], tags: ['JRPG'] }])
    })

    describe('formatPlatformBadge', () => {
        it('should display targetPlatform cleanly for single-platform recommendations', () => {
            const badge = formatPlatformBadge({
                targetPlatform: 'Nintendo Switch',
                platforms: ['Nintendo Switch'],
            })

            expect(badge.targetPlatform).toBe('Nintendo Switch')
            expect(badge.extraCount).toBe(0)
            expect(badge.label).toBe('Nintendo Switch')
            expect(badge.tooltip).toBe('Nintendo Switch')
            expect(badge.platforms).toEqual(['Nintendo Switch'])
        })

        it('should include +N suffix and deduplicated full list tooltip for multiplatform games', () => {
            const badge = formatPlatformBadge({
                targetPlatform: 'PC',
                platforms: ['PlayStation 5', 'PC', 'Nintendo Switch', 'PC'],
            })

            expect(badge.targetPlatform).toBe('PC')
            expect(badge.extraCount).toBe(2)
            expect(badge.label).toBe('PC +2')
            expect(badge.platforms).toEqual(['PC', 'PlayStation 5', 'Nintendo Switch'])
            expect(badge.tooltip).toBe('PC, PlayStation 5, Nintendo Switch')
        })

        it('should fallback safely to Multiplataforma when no platform data exists', () => {
            const badge = formatPlatformBadge({ name: 'Unknown' })
            expect(badge.targetPlatform).toBe('Multiplataforma')
            expect(badge.extraCount).toBe(0)
            expect(badge.label).toBe('Multiplataforma')
            expect(badge.tooltip).toBe('Multiplataforma')
        })

        it('should sanitize XSS characters in safe HTML/tooltip fields', () => {
            const badge = formatPlatformBadge({
                targetPlatform: '<img src=x onerror=alert(1)>',
                platforms: ['<img src=x onerror=alert(1)>', 'PC" onclick="evil()'],
            })

            expect(badge.safeLabel).not.toContain('<img')
            expect(badge.safeLabel).toContain('&lt;img')
            expect(badge.safeTooltip).not.toContain('" onclick=')
            expect(badge.safeTooltip).toContain('&quot;')
        })
    })
})
