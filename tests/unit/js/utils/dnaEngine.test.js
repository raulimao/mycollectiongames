import {
    STATUS_WEIGHTS,
    RAWG_VALID_GENRE_SLUGS,
    mapGenreToRawgSlug,
    buildUserDNAProfile,
    extractFranchiseKey,
    resolveHonestPlatform,
    formatHonestPlatformBadge,
    buildMatchReason,
    scoreAndRankCandidates,
    computeDNASignature,
    buildVisualDNASummary,
    resolvePlatformTuning,
    buildAffinityBreakdown,
    normalizeBaseWorkKey,
    computeAlignedCardSlice,
} from '../../../../js/utils/dnaEngine.js'

describe('dnaEngine.js — DESCOBERTA DNA 2.0 Pure Engine', () => {
    const sampleLibrary = [
        {
            title: 'Elden Ring',
            platform: 'PlayStation 5',
            status: 'Platinado',
            tags: ['Genre:RPG', 'Genre:Action', 'Sub:Souls-like', 'Sub:Open World', 'hltb:main:60h'],
        },
        {
            title: 'The Legend of Zelda: Tears of the Kingdom',
            platform: 'Nintendo Switch',
            status: 'Jogando',
            tags: ['Genre:Action', 'Genre:Adventure', 'Sub:Open World', 'hltb:main:58h'],
        },
        {
            title: 'Hollow Knight',
            platform: 'Nintendo Switch',
            status: 'Zerado',
            genre: 'Action, Adventure, Indie',
            tags: ['Sub:Metroidvania'],
        },
        {
            title: 'FIFA 23',
            platform: 'PlayStation 5',
            status: 'Abandonado',
            tags: ['Genre:Sports'],
        },
        {
            title: 'Sold Game Example',
            platform: 'PlayStation 5',
            status: 'Vendido',
            tags: ['Genre:Racing'],
        },
        {
            title: 'Untagged Physical Copy',
            platform: 'Nintendo Switch',
            status: 'Coleção',
            tags: ['Físico'],
        },
    ]

    describe('STATUS_WEIGHTS & RAWG RPG Slug', () => {
        it('assigns exact engagement weights including Zerado, Vendido=0 and Abandonado=-1.5', () => {
            expect(STATUS_WEIGHTS['platinado']).toBe(4.5)
            expect(STATUS_WEIGHTS['jogo zerado']).toBe(3.5)
            expect(STATUS_WEIGHTS['zerado']).toBe(3.5)
            expect(STATUS_WEIGHTS['jogando']).toBe(2.5)
            expect(STATUS_WEIGHTS['desejado']).toBe(1.5)
            expect(STATUS_WEIGHTS['coleção']).toBe(1.0)
            expect(STATUS_WEIGHTS['backlog']).toBe(0.5)
            expect(STATUS_WEIGHTS['à venda']).toBe(0)
            expect(STATUS_WEIGHTS['vendido']).toBe(0)
            expect(STATUS_WEIGHTS['abandonado']).toBe(-1.5)
        })

        it('maps RPG to official RAWG slug role-playing-games-rpg (never broken role-playing-games)', () => {
            expect(mapGenreToRawgSlug('RPG')).toBe('role-playing-games-rpg')
            expect(mapGenreToRawgSlug('Role-Playing (RPG)')).toBe('role-playing-games-rpg')
            expect(mapGenreToRawgSlug('Action RPG')).toBe('role-playing-games-rpg')
            expect(RAWG_VALID_GENRE_SLUGS.has('role-playing-games-rpg')).toBe(true)
            expect(RAWG_VALID_GENRE_SLUGS.has('role-playing-games')).toBe(false)
        })
    })

    describe('buildUserDNAProfile', () => {
        it('reads Genre:/Sub: tags, falls back to game.genre without denominator dilution, ignores Vendido and penalizes Abandonado', () => {
            const profile = buildUserDNAProfile(sampleLibrary)

            expect(profile.topGenres).toContain('Action')
            expect(profile.topGenres).toContain('RPG')
            expect(profile.topGenres).toContain('Adventure')
            // Fallback game.genre on Hollow Knight (Zerado = 3.5) should register Indie
            expect(profile.genreWeights['indie']).toBeGreaterThan(0)
            // Vendido (weight 0) must not pollute positive genres
            expect(profile.genreWeights['racing'] || 0).toBe(0)
            // Abandonado (weight -1.5) should record negative signal for Sports
            expect(profile.negativeGenreWeights['sports']).toBeGreaterThan(0)
            expect(profile.topGenres).not.toContain('Sports')
            // Anchor games sorted by highest engagement
            expect(profile.anchorGames[0].title).toBe('Elden Ring')
            expect(profile.anchorGames.map((g) => g.title)).toContain('Hollow Knight')
            // Official slugs include role-playing-games-rpg
            expect(profile.topGenreSlugs).toContain('role-playing-games-rpg')
        })

        it('applies Rocchio negative feedback from ignoredMetaList without collapsing entire profile', () => {
            const base = buildUserDNAProfile(sampleLibrary, [])
            const penalized = buildUserDNAProfile(sampleLibrary, [
                { id: 1, genres: ['Adventure'], tags: ['Open World'] },
                { id: 2, genres: ['Adventure'], tags: ['Open World'] },
                { id: 3, genres: ['Adventure'], tags: ['Open World'] },
            ])

            expect(penalized.genreVector['adventure']).toBeLessThan(base.genreVector['adventure'])
            // Profile remains healthy and non-empty
            expect(penalized.topGenres.length).toBeGreaterThan(0)
            expect(penalized.genreVector['rpg']).toBeGreaterThan(0)
        })
    })

    describe('resolveHonestPlatform & formatHonestPlatformBadge', () => {
        const userPlatforms = ['Nintendo Switch', 'PlayStation 5']

        it('prioritizes highest-weight owned platform when intersection exists', () => {
            const res = resolveHonestPlatform(['PC', 'PlayStation 5', 'Nintendo Switch'], userPlatforms)
            expect(res.ownedMatch).toBe(true)
            expect(res.targetPlatform).toBe('Nintendo Switch')

            const badge = formatHonestPlatformBadge(res.targetPlatform, ['PC', 'PlayStation 5', 'Nintendo Switch'], {
                ownedMatch: res.ownedMatch,
            })
            expect(badge.label).toBe('Nintendo Switch +2')
            expect(badge.platforms).toEqual(['Nintendo Switch', 'PC', 'PlayStation 5'])
        })

        it('NEVER fabricates an owned platform when candidate is only on other platforms (e.g. PC/Mobile)', () => {
            const res = resolveHonestPlatform(['PC', 'Mobile'], userPlatforms)
            expect(res.ownedMatch).toBe(false)
            expect(res.targetPlatform).toBe('PC')

            const badge = formatHonestPlatformBadge(res.targetPlatform, ['PC', 'Mobile'], {
                ownedMatch: res.ownedMatch,
            })
            expect(badge.label).toBe('PC +1')
            expect(badge.tooltip).not.toContain('Nintendo Switch')
            expect(badge.platforms).toEqual(['PC', 'Mobile'])
        })
    })

    describe('scoreAndRankCandidates, MMR & traceable explanations', () => {
        it('scores high-affinity quality games >= 78% deterministically and penalizes off-profile games < 65%', () => {
            const profile = buildUserDNAProfile(sampleLibrary)
            const candidates = [
                {
                    id: 5001,
                    name: 'Hollow Knight: Silksong',
                    rating: 4.82,
                    ratings_count: 1500,
                    metacritic: 93,
                    genres: [{ name: 'Action' }, { name: 'Adventure' }, { name: 'Indie' }],
                    tags: [{ name: 'Metroidvania' }, { name: 'Singleplayer' }],
                    platforms: [{ platform: { name: 'Nintendo Switch' } }, { platform: { name: 'PC' } }],
                },
                {
                    id: 5002,
                    name: 'Hades II',
                    rating: 4.74,
                    ratings_count: 1200,
                    metacritic: 94,
                    genres: [{ name: 'Action' }, { name: 'RPG' }, { name: 'Indie' }],
                    tags: [{ name: 'Roguelike' }, { name: 'Singleplayer' }],
                    platforms: [{ platform: { name: 'Nintendo Switch' } }, { platform: { name: 'PC' } }],
                },
                {
                    id: 5003,
                    name: 'Metaphor: ReFantazio',
                    rating: 4.69,
                    ratings_count: 900,
                    metacritic: 94,
                    genres: [{ name: 'RPG' }, { name: 'Adventure' }],
                    tags: [{ name: 'Story Rich' }, { name: 'Open World' }],
                    platforms: [{ platform: { name: 'PlayStation 5' } }, { platform: { name: 'PC' } }],
                },
                {
                    id: 5004,
                    name: 'Generic Soccer Manager 2026',
                    rating: 3.1,
                    ratings_count: 12,
                    metacritic: 62,
                    genres: [{ name: 'Sports' }, { name: 'Simulation' }],
                    tags: [{ name: 'Football' }],
                    platforms: [{ platform: { name: 'PC' } }],
                },
            ]

            const ranked1 = scoreAndRankCandidates(candidates, profile, {
                allGames: sampleLibrary,
                ignoredIds: new Set(),
                limit: 10,
            })
            const ranked2 = scoreAndRankCandidates(candidates, profile, {
                allGames: sampleLibrary,
                ignoredIds: new Set(),
                limit: 10,
            })

            // Deterministic ordering (zero Math.random)
            expect(ranked1.map((c) => c.id)).toEqual(ranked2.map((c) => c.id))

            const silksong = ranked1.find((c) => c.id === 5001)
            const hades2 = ranked1.find((c) => c.id === 5002)
            const metaphor = ranked1.find((c) => c.id === 5003)
            const soccer = ranked1.find((c) => c.id === 5004)

            expect(silksong.matchScore).toBeGreaterThanOrEqual(78)
            expect(silksong.matchScore).toBeLessThanOrEqual(99)
            expect(hades2.matchScore).toBeGreaterThanOrEqual(78)
            expect(metaphor.matchScore).toBeGreaterThanOrEqual(78)
            expect(soccer.matchScore).toBeLessThan(65)
            expect(silksong.matchScore).toBeGreaterThan(soccer.matchScore)
        })

        it('deduplicates owned games across edition suffixes/accents and filters ignoredIds', () => {
            const profile = buildUserDNAProfile(sampleLibrary)
            const candidates = [
                {
                    id: 101,
                    name: 'Elden Ring: Game of the Year Edition',
                    rating: 4.9,
                    ratings_count: 5000,
                    metacritic: 96,
                    genres: [{ name: 'RPG' }, { name: 'Action' }],
                    tags: [{ name: 'Souls-like' }],
                    platforms: [{ platform: { name: 'PlayStation 5' } }],
                },
                {
                    id: 102,
                    name: 'Hollow Knight Remastered',
                    rating: 4.8,
                    ratings_count: 2000,
                    metacritic: 90,
                    genres: [{ name: 'Action' }, { name: 'Indie' }],
                    tags: [{ name: 'Metroidvania' }],
                    platforms: [{ platform: { name: 'Nintendo Switch' } }],
                },
                {
                    id: 103,
                    name: 'Ignored Game',
                    rating: 4.8,
                    ratings_count: 2000,
                    metacritic: 92,
                    genres: [{ name: 'RPG' }],
                    tags: [],
                    platforms: [{ platform: { name: 'PlayStation 5' } }],
                },
                {
                    id: 104,
                    name: 'Sekiro: Shadows Die Twice',
                    rating: 4.7,
                    ratings_count: 3500,
                    metacritic: 90,
                    genres: [{ name: 'Action' }, { name: 'Adventure' }],
                    tags: [{ name: 'Souls-like' }],
                    platforms: [{ platform: { name: 'PlayStation 5' } }],
                },
            ]

            const ranked = scoreAndRankCandidates(candidates, profile, {
                allGames: sampleLibrary,
                ignoredIds: new Set([103]),
                limit: 10,
            })

            expect(ranked.map((r) => r.id)).toEqual([104])
        })

        it('enforces franchise diversity via MMR (max 2 titles of same franchise in top results)', () => {
            expect(extractFranchiseKey("Assassin's Creed Odyssey")).toBe('assassins creed')
            expect(extractFranchiseKey("Assassin's Creed Valhalla")).toBe('assassins creed')
            expect(extractFranchiseKey('Final Fantasy VII Rebirth')).toBe('final fantasy')

            const profile = buildUserDNAProfile(sampleLibrary)
            const candidates = [
                { id: 1, name: "Assassin's Creed Odyssey", rating: 4.8, ratings_count: 2000, metacritic: 88, genres: [{ name: 'Action' }, { name: 'RPG' }], tags: [{ name: 'Open World' }], platforms: [{ platform: { name: 'PlayStation 5' } }] },
                { id: 2, name: "Assassin's Creed Valhalla", rating: 4.78, ratings_count: 2000, metacritic: 87, genres: [{ name: 'Action' }, { name: 'RPG' }], tags: [{ name: 'Open World' }], platforms: [{ platform: { name: 'PlayStation 5' } }] },
                { id: 3, name: "Assassin's Creed Origins", rating: 4.77, ratings_count: 2000, metacritic: 87, genres: [{ name: 'Action' }, { name: 'RPG' }], tags: [{ name: 'Open World' }], platforms: [{ platform: { name: 'PlayStation 5' } }] },
                { id: 4, name: "Assassin's Creed Mirage", rating: 4.76, ratings_count: 2000, metacritic: 86, genres: [{ name: 'Action' }, { name: 'RPG' }], tags: [{ name: 'Open World' }], platforms: [{ platform: { name: 'PlayStation 5' } }] },
                { id: 5, name: 'Ghost of Tsushima', rating: 4.72, ratings_count: 2500, metacritic: 88, genres: [{ name: 'Action' }, { name: 'Adventure' }], tags: [{ name: 'Open World' }], platforms: [{ platform: { name: 'PlayStation 5' } }] },
                { id: 6, name: 'Lies of P', rating: 4.68, ratings_count: 1800, metacritic: 85, genres: [{ name: 'Action' }, { name: 'RPG' }], tags: [{ name: 'Souls-like' }], platforms: [{ platform: { name: 'PlayStation 5' } }] },
            ]

            const ranked = scoreAndRankCandidates(candidates, profile, {
                allGames: sampleLibrary,
                ignoredIds: new Set(),
                limit: 4,
                maxPerFranchise: 1,
            })

            const acCount = ranked.filter((r) => extractFranchiseKey(r.name) === 'assassins creed').length
            expect(acCount).toBe(1)
            expect(ranked.map((r) => r.name)).toContain('Ghost of Tsushima')
            expect(ranked.map((r) => r.name)).toContain('Lies of P')
        })

        it('generates traceable match reasons referencing real high-engagement anchor games', () => {
            const profile = buildUserDNAProfile(sampleLibrary)
            const reason = buildMatchReason(
                {
                    name: 'Lies of P',
                    metacritic: 85,
                    genres: ['Action', 'RPG'],
                    tags: ['Souls-like'],
                },
                profile
            )

            expect(reason).toContain('Elden Ring')
            expect(reason.toLowerCase()).toContain('platinou')
        })
    })

    describe('computeDNASignature', () => {
        it('changes when user game status/tags or ignored list changes', () => {
            const p1 = buildUserDNAProfile(sampleLibrary)
            const modified = sampleLibrary.map((g, i) => (i === 1 ? { ...g, status: 'Platinado' } : g))
            const p2 = buildUserDNAProfile(modified)

            const sig1 = computeDNASignature(p1, [10], 'top', '7,187')
            const sig2 = computeDNASignature(p2, [10], 'top', '7,187')
            const sig3 = computeDNASignature(p1, [10, 20], 'top', '7,187')

            expect(sig1).not.toBe(sig2)
            expect(sig1).not.toBe(sig3)
        })
    })

    describe('buildVisualDNASummary & resolvePlatformTuning (Fase 14.2)', () => {
        it('builds normalized 0..100% visual DNA summary with top platforms, anchors and Rocchio signal count', () => {
            const ignoredMeta = [
                { id: 901, genres: ['Sports'], tags: ['Football'] },
                { id: 902, genres: ['Simulation'], tags: ['Management'] },
            ]
            const profile = buildUserDNAProfile(sampleLibrary, ignoredMeta)
            const summary = buildVisualDNASummary(profile, ignoredMeta, sampleLibrary)

            expect(summary.topGenres.length).toBeGreaterThan(0)
            expect(summary.topGenres.length).toBeLessThanOrEqual(5)
            expect(summary.topGenres[0].percent).toBe(100)
            summary.topGenres.forEach((g) => {
                expect(g.percent).toBeGreaterThanOrEqual(0)
                expect(g.percent).toBeLessThanOrEqual(100)
                expect(g.name).toBeTruthy()
            })
            expect(summary.topPlatforms).toEqual(expect.arrayContaining(['PlayStation 5', 'Nintendo Switch']))
            expect(summary.anchorCount).toBeGreaterThanOrEqual(3)
            expect(summary.negativeSignalCount).toBe(2)
        })

        it('resolves platform tuning cleanly for owned, specific platform, and all without breaking deterministic indie ranking', () => {
            const owned = resolvePlatformTuning('owned', sampleLibrary)
            expect(owned.mode).toBe('owned')
            expect(owned.rawgPlatformsParam).toContain('187')
            expect(owned.rawgPlatformsParam).toContain('7')

            const ps5Only = resolvePlatformTuning('PlayStation 5', sampleLibrary)
            expect(ps5Only.mode).toBe('specific')
            expect(ps5Only.platformName).toBe('PlayStation 5')
            expect(ps5Only.rawgPlatformsParam).toBe('187')

            const allPlats = resolvePlatformTuning('all', sampleLibrary)
            expect(allPlats.mode).toBe('all')
            expect(allPlats.rawgPlatformsParam).toBe('')

            const profile = buildUserDNAProfile(sampleLibrary)
            const indieCandidates = [
                {
                    id: 801,
                    name: 'Sea of Stars',
                    rating: 4.5,
                    ratings_count: 800,
                    metacritic: 87,
                    genres: [{ name: 'Indie' }, { name: 'RPG' }, { name: 'Adventure' }],
                    tags: [{ name: 'Turn-Based' }],
                    platforms: [{ platform: { name: 'Nintendo Switch' } }, { platform: { name: 'PC' } }],
                },
                {
                    id: 802,
                    name: 'Animal Well',
                    rating: 4.7,
                    ratings_count: 900,
                    metacritic: 91,
                    genres: [{ name: 'Indie' }, { name: 'Adventure' }, { name: 'Action' }],
                    tags: [{ name: 'Metroidvania' }],
                    platforms: [{ platform: { name: 'PlayStation 5' } }, { platform: { name: 'PC' } }],
                },
            ]
            const rankedIndie = scoreAndRankCandidates(indieCandidates, profile, {
                allGames: sampleLibrary,
                ignoredIds: new Set(),
                limit: 10,
                reasonPrefix: 'Pérola Indie em',
            })
            expect(rankedIndie).toHaveLength(2)
            expect(rankedIndie[0].matchScore).toBeGreaterThanOrEqual(75)
        })
    })

    describe('Fase 16.1 — preferredPlatform & buildAffinityBreakdown', () => {
        it('prioritizes explicit preferredPlatform over predominant collection platform without fabricating unsupported platforms', () => {
            const ps5DominantLibrary = [
                { title: 'Elden Ring', platform: 'PlayStation 5', status: 'Platinado', tags: ['Genre:RPG', 'Genre:Action'] },
                { title: 'Demon Souls', platform: 'PlayStation 5', status: 'Zerado', tags: ['Genre:RPG'] },
                { title: 'Returnal', platform: 'PlayStation 5', status: 'Jogando', tags: ['Genre:Action'] },
                { title: 'Zelda TOTK', platform: 'Nintendo Switch', status: 'Jogando', tags: ['Genre:Adventure'] },
            ]
            const profile = buildUserDNAProfile(ps5DominantLibrary)

            const multiplat = {
                id: 9501,
                name: 'Hades II',
                rating: 4.8,
                ratings_count: 1500,
                metacritic: 94,
                genres: [{ name: 'Action' }, { name: 'RPG' }],
                tags: [{ name: 'Roguelike' }],
                platforms: [{ platform: { name: 'PlayStation 5' } }, { platform: { name: 'Nintendo Switch' } }, { platform: { name: 'PC' } }],
            }
            const ps5Only = {
                id: 9502,
                name: 'Astro Bot',
                rating: 4.7,
                ratings_count: 1200,
                metacritic: 94,
                genres: [{ name: 'Action' }, { name: 'Adventure' }],
                tags: [],
                platforms: [{ platform: { name: 'PlayStation 5' } }],
            }

            const rankedSwitch = scoreAndRankCandidates([multiplat, ps5Only], profile, {
                allGames: ps5DominantLibrary,
                preferredPlatform: 'Nintendo Switch',
                limit: 10,
            })

            const hades = rankedSwitch.find((r) => r.id === 9501)
            const astro = rankedSwitch.find((r) => r.id === 9502)

            // Multiplat disponível no Switch prioriza Nintendo Switch (e não PS5 dominante)
            expect(hades.targetPlatform).toBe('Nintendo Switch')
            expect(hades.ownedPlatformMatch).toBe(true)
            const hadesBadge = formatHonestPlatformBadge(hades.targetPlatform, hades.platforms, {
                ownedMatch: hades.ownedPlatformMatch,
            })
            expect(hadesBadge.label).toBe('Nintendo Switch +2')

            // Jogo exclusivo PS5 nunca mente dizendo Nintendo Switch
            expect(astro.targetPlatform).toBe('PlayStation 5')
            expect(astro.platforms).toEqual(['PlayStation 5'])
        })

        it('builds human editorial affinity breakdown with top 4-5 bars and anchor connection without ML jargon', () => {
            const profile = buildUserDNAProfile(sampleLibrary)
            const candidate = {
                name: 'Lies of P',
                genres: ['Action', 'RPG'],
                tags: ['Souls-like', 'Dark Fantasy', 'Singleplayer'],
                metacritic: 85,
            }

            const breakdown = buildAffinityBreakdown(candidate, profile)

            expect(Array.isArray(breakdown.bars)).toBe(true)
            expect(breakdown.bars.length).toBeGreaterThanOrEqual(3)
            expect(breakdown.bars.length).toBeLessThanOrEqual(5)
            breakdown.bars.forEach((bar) => {
                expect(bar.label).toBeTruthy()
                expect(bar.percent).toBeGreaterThanOrEqual(0)
                expect(bar.percent).toBeLessThanOrEqual(100)
                expect(typeof bar.matched).toBe('boolean')
            })
            expect(breakdown.bars.some((b) => b.matched && b.percent >= 60)).toBe(true)
            expect(breakdown.headline).toContain('Elden Ring')
            expect(breakdown.headline).not.toMatch(/rocchio|âncora|calibra/i)
        })
    })

    describe('Micro-Patch 16.1b — Deduplicação de Remakes, Versões Estendidas & Sufixos de Ano', () => {
        it('normalizes base work titles stripping years and canonical edition/remake suffixes without touching distinct spin-offs', () => {
            expect(normalizeBaseWorkKey('The Legend of Zelda: Ocarina of Time 3D')).toBe(
                normalizeBaseWorkKey('The Legend of Zelda: Ocarina of Time (1998)'),
            )
            expect(normalizeBaseWorkKey('Persona 5 Royal')).toBe(normalizeBaseWorkKey('Persona 5'))
            expect(normalizeBaseWorkKey('Persona 4 Golden')).toBe(normalizeBaseWorkKey('Persona 4'))
            expect(normalizeBaseWorkKey('Persona 3 Reload')).toBe(normalizeBaseWorkKey('Persona 3'))
            expect(normalizeBaseWorkKey('Persona 3 FES')).toBe(normalizeBaseWorkKey('Persona 3'))
            expect(normalizeBaseWorkKey('Persona 3 Portable')).toBe(normalizeBaseWorkKey('Persona 3'))
            expect(normalizeBaseWorkKey('Resident Evil 4 Remake')).toBe(normalizeBaseWorkKey('Resident Evil 4 (2005)'))

            // Sem falsos positivos em spin-offs ou títulos distintos da mesma franquia
            expect(normalizeBaseWorkKey('Persona 5 Royal')).not.toBe(normalizeBaseWorkKey('Persona 5 Strikers'))
            expect(normalizeBaseWorkKey('Persona 5 Royal')).not.toBe(normalizeBaseWorkKey('Persona 5 Tactica'))
            expect(normalizeBaseWorkKey('The Legend of Zelda: Ocarina of Time 3D')).not.toBe(
                normalizeBaseWorkKey("The Legend of Zelda: Majora's Mask"),
            )
            expect(normalizeBaseWorkKey('Super Mario 64')).not.toBe(normalizeBaseWorkKey('Super Mario Odyssey'))
        })

        it('filters owned remakes/base versions in scoreAndRankCandidates while keeping distinct spin-offs and sequels', () => {
            const ownedWithRemakes = [
                {
                    title: 'The Legend of Zelda: Ocarina of Time 3D',
                    platform: 'Nintendo Switch',
                    status: 'Zerado',
                    tags: ['Genre:Adventure', 'Genre:Action'],
                },
                {
                    title: 'Persona 5 Royal',
                    platform: 'PlayStation 5',
                    status: 'Platinado',
                    tags: ['Genre:RPG'],
                },
                {
                    title: 'Resident Evil 4 Remake',
                    platform: 'PlayStation 5',
                    status: 'Zerado',
                    tags: ['Genre:Action'],
                },
                {
                    title: 'Super Mario 64',
                    platform: 'Nintendo Switch',
                    status: 'Zerado',
                    tags: ['Genre:Platformer'],
                },
            ]
            const profile = buildUserDNAProfile(ownedWithRemakes)
            const candidates = [
                { id: 1, name: 'The Legend of Zelda: Ocarina of Time (1998)', rating: 4.9, ratings_count: 3000, metacritic: 99, genres: [{ name: 'Adventure' }], tags: [], platforms: [{ platform: { name: 'Nintendo Switch' } }] },
                { id: 2, name: 'Persona 5', rating: 4.8, ratings_count: 4000, metacritic: 93, genres: [{ name: 'RPG' }], tags: [], platforms: [{ platform: { name: 'PlayStation 5' } }] },
                { id: 3, name: 'Resident Evil 4 (2005)', rating: 4.7, ratings_count: 3500, metacritic: 96, genres: [{ name: 'Action' }], tags: [], platforms: [{ platform: { name: 'PlayStation 5' } }] },
                { id: 4, name: 'Persona 5 Strikers', rating: 4.5, ratings_count: 1500, metacritic: 83, genres: [{ name: 'RPG' }, { name: 'Action' }], tags: [], platforms: [{ platform: { name: 'PlayStation 5' } }] },
                { id: 5, name: 'Persona 5 Tactica', rating: 4.3, ratings_count: 900, metacritic: 78, genres: [{ name: 'RPG' }], tags: [], platforms: [{ platform: { name: 'PlayStation 5' } }] },
                { id: 6, name: "The Legend of Zelda: Majora's Mask", rating: 4.8, ratings_count: 2200, metacritic: 95, genres: [{ name: 'Adventure' }], tags: [], platforms: [{ platform: { name: 'Nintendo Switch' } }] },
                { id: 7, name: 'Super Mario Odyssey', rating: 4.8, ratings_count: 3100, metacritic: 97, genres: [{ name: 'Platformer' }], tags: [], platforms: [{ platform: { name: 'Nintendo Switch' } }] },
            ]

            const ranked = scoreAndRankCandidates(candidates, profile, {
                allGames: ownedWithRemakes,
                limit: 10,
                maxPerFranchise: 5,
            })
            const names = ranked.map((r) => r.name)

            expect(names).not.toContain('The Legend of Zelda: Ocarina of Time (1998)')
            expect(names).not.toContain('Persona 5')
            expect(names).not.toContain('Resident Evil 4 (2005)')

            expect(names).toContain('Persona 5 Strikers')
            expect(names).toContain('Persona 5 Tactica')
            expect(names).toContain("The Legend of Zelda: Majora's Mask")
            expect(names).toContain('Super Mario Odyssey')
        })
    })

    describe('Micro-Patch 16.1c — Diversificação de Motivos "Porque..." & computeAlignedCardSlice', () => {
        it('eliminates alphabetical A/B bias, rotates anchors (<= 2 uses each) and matches specific subgenres/genres', () => {
            const libraryWithAlphabeticalTie = [
                { title: 'ABZU', platform: 'PC', status: 'Jogo Zerado', metacritic: 83, tags: ['Genre:Adventure', 'Sub:Atmospheric'] },
                { title: 'Alice: Madness Returns', platform: 'PC', status: 'Jogo Zerado', metacritic: 75, tags: ['Genre:Action', 'Genre:Adventure', 'Sub:Dark Fantasy'] },
                { title: 'Battle Chasers: Nightwar', platform: 'Nintendo Switch', status: 'Jogo Zerado', metacritic: 80, tags: ['Genre:RPG', 'Sub:Turn-Based'] },
                { title: 'Hades', platform: 'Nintendo Switch', status: 'Jogo Zerado', metacritic: 93, tags: ['Genre:Action', 'Genre:Indie', 'Sub:Roguelike'] },
                { title: 'Hollow Knight', platform: 'Nintendo Switch', status: 'Jogo Zerado', metacritic: 90, tags: ['Genre:Action', 'Genre:Adventure', 'Sub:Metroidvania'] },
                { title: 'Persona 5 Royal', platform: 'PlayStation 5', status: 'Jogo Zerado', metacritic: 95, tags: ['Genre:RPG', 'Sub:JRPG'] },
                { title: 'Fire Emblem: Three Houses', platform: 'Nintendo Switch', status: 'Jogando', metacritic: 89, tags: ['Genre:Strategy', 'Genre:RPG', 'Sub:Tactics'] },
            ]

            const profile = buildUserDNAProfile(libraryWithAlphabeticalTie)
            const candidates = [
                { id: 1, name: 'Dead Cells', rating: 4.6, ratings_count: 2000, metacritic: 89, genres: [{ name: 'Action' }, { name: 'Indie' }], tags: [{ name: 'Roguelike' }], platforms: [{ platform: { name: 'Nintendo Switch' } }] },
                { id: 2, name: 'Ori and the Will of the Wisps', rating: 4.7, ratings_count: 2200, metacritic: 90, genres: [{ name: 'Action' }, { name: 'Adventure' }], tags: [{ name: 'Metroidvania' }], platforms: [{ platform: { name: 'Nintendo Switch' } }] },
                { id: 3, name: 'Metaphor: ReFantazio', rating: 4.7, ratings_count: 1800, metacritic: 94, genres: [{ name: 'RPG' }], tags: [{ name: 'JRPG' }], platforms: [{ platform: { name: 'PlayStation 5' } }] },
                { id: 4, name: 'Triangle Strategy', rating: 4.4, ratings_count: 900, metacritic: 83, genres: [{ name: 'Strategy' }, { name: 'RPG' }], tags: [{ name: 'Tactics' }], platforms: [{ platform: { name: 'Nintendo Switch' } }] },
                { id: 5, name: 'Journey', rating: 4.6, ratings_count: 3000, metacritic: 92, genres: [{ name: 'Adventure' }], tags: [{ name: 'Atmospheric' }], platforms: [{ platform: { name: 'PC' } }] },
                { id: 6, name: 'Chained Echoes', rating: 4.5, ratings_count: 1000, metacritic: 91, genres: [{ name: 'RPG' }], tags: [{ name: 'Turn-Based' }], platforms: [{ platform: { name: 'Nintendo Switch' } }] },
            ]

            const ranked = scoreAndRankCandidates(candidates, profile, {
                allGames: libraryWithAlphabeticalTie,
                limit: 6,
            })

            const reasons = ranked.map((r) => r.reason)
            const uniqueReasons = new Set(reasons)
            // Motivos precisam ser variados (não repetir o mesmo par ABZU/Alice)
            expect(uniqueReasons.size).toBeGreaterThanOrEqual(5)

            // Candidato de Strategy/Tactics deve citar Fire Emblem (Jogando), nunca ABZU!
            const triangle = ranked.find((r) => r.name === 'Triangle Strategy')
            expect(triangle.reason).toContain('Fire Emblem: Three Houses')
            expect(triangle.reason).not.toContain('ABZU')

            // Candidato Metroidvania deve citar Hollow Knight, não ABZU!
            const ori = ranked.find((r) => r.name === 'Ori and the Will of the Wisps')
            expect(ori.reason).toContain('Hollow Knight')

            // Nenhuma âncora pode aparecer em mais de 2 cards do lote quando há alternativas
            for (const g of libraryWithAlphabeticalTie) {
                const count = reasons.filter((r) => r.includes(g.title)).length
                expect(count).toBeLessThanOrEqual(2)
            }
        })

        it('uses accurate status-specific Portuguese verbs and never claims a non-completed game was "zerou"', () => {
            const mixedStatusLibrary = [
                { title: 'Celeste', platform: 'Nintendo Switch', status: 'Jogo Zerado', metacritic: 92, tags: ['Genre:Platformer', 'Genre:Indie'] },
                { title: 'Tears of the Kingdom', platform: 'Nintendo Switch', status: 'Jogando', metacritic: 96, tags: ['Genre:Adventure', 'Sub:Open World'] },
                { title: 'Metroid Prime 4', platform: 'Nintendo Switch 2', status: 'Desejado', metacritic: 92, tags: ['Genre:Action', 'Sub:Sci-fi'] },
                { title: 'Slay the Spire', platform: 'PC', status: 'Coleção', metacritic: 89, tags: ['Genre:Strategy', 'Sub:Deckbuilder'] },
            ]

            const profile = buildUserDNAProfile(mixedStatusLibrary)
            const candidates = [
                { id: 11, name: 'Super Meat Boy', rating: 4.5, ratings_count: 1500, metacritic: 87, genres: [{ name: 'Platformer' }, { name: 'Indie' }], tags: [], platforms: [{ platform: { name: 'Nintendo Switch' } }] },
                { id: 12, name: 'Immortals Fenyx Rising', rating: 4.3, ratings_count: 1400, metacritic: 81, genres: [{ name: 'Adventure' }], tags: [{ name: 'Open World' }], platforms: [{ platform: { name: 'Nintendo Switch' } }] },
                { id: 13, name: 'Returnal', rating: 4.6, ratings_count: 1700, metacritic: 86, genres: [{ name: 'Action' }], tags: [{ name: 'Sci-fi' }], platforms: [{ platform: { name: 'PC' } }] },
                { id: 14, name: 'Balatro', rating: 4.8, ratings_count: 2500, metacritic: 90, genres: [{ name: 'Strategy' }], tags: [{ name: 'Deckbuilder' }], platforms: [{ platform: { name: 'PC' } }] },
            ]

            const ranked = scoreAndRankCandidates(candidates, profile, {
                allGames: mixedStatusLibrary,
                limit: 4,
            })

            const meatBoy = ranked.find((r) => r.name === 'Super Meat Boy')
            const fenyx = ranked.find((r) => r.name === 'Immortals Fenyx Rising')
            const returnal = ranked.find((r) => r.name === 'Returnal')
            const balatro = ranked.find((r) => r.name === 'Balatro')

            expect(meatBoy.reason).toMatch(/zerou Celeste/i)
            expect(fenyx.reason).toMatch(/está jogando em Tears of the Kingdom|está jogando Tears of the Kingdom/i)
            expect(fenyx.reason).not.toMatch(/zerou.*Tears of the Kingdom/i)
            expect(returnal.reason).toMatch(/lista de desejos|deseja Metroid Prime 4/i)
            expect(returnal.reason).not.toMatch(/zerou.*Metroid Prime 4/i)
            expect(balatro.reason).toMatch(/sua coleção/i)
            expect(balatro.reason).not.toMatch(/zerou.*Slay the Spire/i)
        })

        it('computeAlignedCardSlice keeps exact multiples of columns while hasMore=true and flushes remainder when hasMore=false', () => {
            expect(computeAlignedCardSlice(9, 4, { hasMore: true })).toEqual({ visibleCount: 8, bufferedCount: 1, batchSize: 8 })
            expect(computeAlignedCardSlice(7, 3, { hasMore: true })).toEqual({ visibleCount: 6, bufferedCount: 1, batchSize: 6 })
            expect(computeAlignedCardSlice(8, 4, { hasMore: true })).toEqual({ visibleCount: 8, bufferedCount: 0, batchSize: 8 })
            // Quando hasMore=false, exibe todo o restante sem esconder cards finais
            expect(computeAlignedCardSlice(9, 4, { hasMore: false })).toEqual({ visibleCount: 9, bufferedCount: 0, batchSize: 8 })
            // Mobile 1 coluna não tem órfãos
            expect(computeAlignedCardSlice(5, 1, { hasMore: true })).toEqual({ visibleCount: 5, bufferedCount: 0, batchSize: 2 })
            // Menos itens que 1 fileira completa: nunca esconde tudo
            expect(computeAlignedCardSlice(2, 4, { hasMore: true })).toEqual({ visibleCount: 2, bufferedCount: 0, batchSize: 8 })
        })
    })
})
