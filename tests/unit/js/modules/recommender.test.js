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
    loadMoreTrack,
    prefetchNextTrackPage,
    getIgnoredGames,
    getIgnoredGamesMeta,
    ignoreGame,
    unignoreGame,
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

    describe('Fase 16.1 — Isolamento de paginação por plataforma, preferredPlatform & unignoreGame', () => {
        it('isolates trackPages and trackSeenKeys per (track, platformFilter) composite key', async () => {
            const userGames = [
                { title: 'Elden Ring', platform: 'PlayStation 5', status: 'Platinado', tags: ['Genre:RPG'] },
                { title: 'Hades', platform: 'PC', status: 'Jogando', tags: ['Genre:Action'] },
            ]

            mockPostProxyJson.mockImplementation(async (_url, payload) => {
                const page = payload.page || 1
                const isPcOnly = payload.platforms === '4'
                if (!isPcOnly && page === 1) {
                    return {
                        results: [
                            {
                                id: 1001,
                                name: 'Shared Multiplat Game',
                                rating: 4.7,
                                metacritic: 90,
                                genres: [{ name: 'RPG' }],
                                tags: [],
                                platforms: [{ platform: { id: 187, name: 'PlayStation 5' } }, { platform: { id: 4, name: 'PC' } }],
                            },
                        ],
                    }
                }
                if (!isPcOnly && page === 2) {
                    return {
                        results: [
                            {
                                id: 1002,
                                name: 'Owned Page 2 Game',
                                rating: 4.6,
                                metacritic: 88,
                                genres: [{ name: 'RPG' }],
                                tags: [],
                                platforms: [{ platform: { id: 187, name: 'PlayStation 5' } }],
                            },
                        ],
                    }
                }
                if (isPcOnly && page === 1) {
                    return {
                        results: [
                            {
                                id: 1001,
                                name: 'Shared Multiplat Game',
                                rating: 4.7,
                                metacritic: 90,
                                genres: [{ name: 'RPG' }],
                                tags: [],
                                platforms: [{ platform: { id: 187, name: 'PlayStation 5' } }, { platform: { id: 4, name: 'PC' } }],
                            },
                        ],
                    }
                }
                return {
                    results: [
                        {
                            id: 2002,
                            name: 'PC Page 2 Exclusive',
                            rating: 4.8,
                            metacritic: 91,
                            genres: [{ name: 'RPG' }],
                            tags: [],
                            platforms: [{ platform: { id: 4, name: 'PC' } }],
                        },
                    ],
                }
            })

            const ownedP1 = await getRecommendationTrack('top', userGames, { platformFilter: 'owned', count: 5 })
            expect(ownedP1[0].name).toBe('Shared Multiplat Game')
            const ownedP2 = await loadMoreTrack('top', userGames, 5, { platformFilter: 'owned' })
            expect(ownedP2[0].name).toBe('Owned Page 2 Game')

            // Trocar para filtro PC deve começar limpo na página 1 e priorizar targetPlatform='PC'
            const pcP1 = await getRecommendationTrack('top', userGames, { platformFilter: 'PC', count: 5 })
            expect(pcP1[0].name).toBe('Shared Multiplat Game')
            expect(pcP1[0].targetPlatform).toBe('PC')

            // Carregar mais em PC deve pedir page=2 (não page=3 herdada de owned!) e não descartar itens por seenKeys de owned
            const pcP2 = await loadMoreTrack('top', userGames, 5, { platformFilter: 'PC' })
            expect(pcP2[0].name).toBe('PC Page 2 Exclusive')
            const lastCallPayload = mockPostProxyJson.mock.calls[mockPostProxyJson.mock.calls.length - 1][1]
            expect(lastCallPayload.page).toBe(2)
            expect(lastCallPayload.platforms).toBe('4')
        })

        it('unignoreGame removes game id and metadata from localStorage to support 5s Undo', () => {
            ignoreGame(8801, { genres: ['RPG'], tags: ['Souls-like'] })
            ignoreGame(8802, { genres: ['Indie'], tags: ['Puzzle'] })
            expect(getIgnoredGames()).toEqual([8801, 8802])
            expect(getIgnoredGamesMeta().map((m) => m.id)).toEqual([8801, 8802])

            unignoreGame('8801')
            expect(getIgnoredGames()).toEqual([8802])
            expect(getIgnoredGamesMeta().map((m) => m.id)).toEqual([8802])
        })

        it('Micro-Patch 16.1b: ignoreGame supports neutral dismiss ({ penalize: false }) without writing negative meta', () => {
            ignoreGame(9901, { genres: ['RPG'], tags: ['JRPG'] }, { penalize: false })
            expect(getIgnoredGames()).toContain(9901)
            expect(getIgnoredGamesMeta()).toEqual([])

            ignoreGame(9902, { genres: ['Sports'], tags: ['Football'] }, { penalize: true })
            expect(getIgnoredGames()).toEqual([9901, 9902])
            expect(getIgnoredGamesMeta()).toEqual([{ id: 9902, genres: ['Sports'], tags: ['Football'] }])

            unignoreGame(9901)
            expect(getIgnoredGames()).toEqual([9902])
            expect(getIgnoredGamesMeta()).toEqual([{ id: 9902, genres: ['Sports'], tags: ['Football'] }])

            unignoreGame(9902)
            expect(getIgnoredGames()).toEqual([])
            expect(getIgnoredGamesMeta()).toEqual([])
        })

        it('Micro-Patch 16.1c: prefetchNextTrackPage deduplicates in-flight request and serves loadMoreTrack in 0ms from buffer', async () => {
            const userGames = [
                { title: 'Elden Ring', platform: 'PlayStation 5', status: 'Platinado', tags: ['Genre:RPG'] },
            ]

            let resolvePage2
            const page2Promise = new Promise((resolve) => {
                resolvePage2 = resolve
            })

            mockPostProxyJson.mockImplementation(async (_url, payload) => {
                if ((payload.page || 1) === 1) {
                    return {
                        results: [
                            {
                                id: 3001,
                                name: 'Page 1 Hero Game',
                                rating: 4.8,
                                metacritic: 93,
                                genres: [{ name: 'RPG' }],
                                tags: [],
                                platforms: [{ platform: { id: 187, name: 'PlayStation 5' } }],
                            },
                        ],
                    }
                }
                return page2Promise
            })

            const p1 = await getRecommendationTrack('top', userGames, { count: 5, platformFilter: 'owned' })
            expect(p1).toHaveLength(1)
            expect(mockPostProxyJson).toHaveBeenCalledTimes(1)

            // Dispara prefetch em background (página 2 fica in-flight)
            const pfPromise = prefetchNextTrackPage('top', userGames, 5, { platformFilter: 'owned' })
            expect(mockPostProxyJson).toHaveBeenCalledTimes(2)

            // loadMoreTrack chamado enquanto prefetch ainda está in-flight DEVE reaproveitar a mesma Promise (zero 3ª call!)
            const lmInFlight = loadMoreTrack('top', userGames, 5, { platformFilter: 'owned' })
            expect(mockPostProxyJson).toHaveBeenCalledTimes(2)

            resolvePage2({
                results: [
                    {
                        id: 3002,
                        name: 'Prefetched Page 2 Game',
                        rating: 4.7,
                        metacritic: 91,
                        genres: [{ name: 'RPG' }],
                        tags: [],
                        platforms: [{ platform: { id: 187, name: 'PlayStation 5' } }],
                    },
                ],
            })

            const [pfRes, lmRes] = await Promise.all([pfPromise, lmInFlight])
            expect(pfRes[0].name).toBe('Prefetched Page 2 Game')
            expect(lmRes[0].name).toBe('Prefetched Page 2 Game')

            // Prefetch da página 3 já concluído entrega em 0ms ao próximo loadMoreTrack sem nova requisição
            mockPostProxyJson.mockResolvedValueOnce({
                results: [
                    {
                        id: 3003,
                        name: 'Instant Buffer Page 3 Game',
                        rating: 4.6,
                        metacritic: 89,
                        genres: [{ name: 'RPG' }],
                        tags: [],
                        platforms: [{ platform: { id: 187, name: 'PlayStation 5' } }],
                    },
                ],
            })

            await prefetchNextTrackPage('top', userGames, 5, { platformFilter: 'owned' })
            expect(mockPostProxyJson).toHaveBeenCalledTimes(3)

            const instantP3 = await loadMoreTrack('top', userGames, 5, { platformFilter: 'owned' })
            expect(mockPostProxyJson).toHaveBeenCalledTimes(3) // 0ms buffer hit!
            expect(instantP3[0].name).toBe('Instant Buffer Page 3 Game')
        })
    })
})
