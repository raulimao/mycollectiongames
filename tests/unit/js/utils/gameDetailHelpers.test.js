import {
    categorizeDetailTags,
    resolveDetailVaultModel,
    buildDetailMediaModel,
    buildUnifiedDetailsCacheRecord,
    mergeUpdatedHLTBIntoTags,
    normalizeDetailCacheKey,
} from '../../../../js/utils/gameDetailHelpers.js'

describe('gameDetailHelpers.js — Helpers Puros do #gameDetailModal (Fase 17.1)', () => {
    describe('categorizeDetailTags', () => {
        it('separates collectibles, genres, subgenres and hltb cleanly without case-insensitive duplicates', () => {
            const tags = [
                'Lacrado',
                'Novo',
                'Físico',
                'lacrado',
                'Genre:Action',
                'Genre:Adventure',
                'Genre:action',
                'Sub:Open World',
                'Sub:Action',
                'Sub:Atmospheric',
                'hltb:main:58h',
                'HLTB:EXTRA:112h',
                'hltb:100:232h',
                'Time:12h',
            ]

            const result = categorizeDetailTags(tags, 'Nintendo Switch')

            expect(result.collectibles).toEqual(['Lacrado', 'Novo', 'Físico'])
            expect(result.genres).toEqual(['Action', 'Adventure'])
            expect(result.subgenres).toEqual(['Open World', 'Atmospheric'])
            expect(result.hltb).toEqual({ main: 58, extras: 112, comp: 232 })
        })

        it('filters PC/Steam store noise tags on console platforms (Nintendo Switch, PlayStation 5, Xbox)', () => {
            const noisyTags = [
                'Lacrado',
                'Completo',
                'Genre:RPG',
                'Sub:JRPG',
                'Sub:Steam Achievements',
                'Sub:Full controller support',
                'Sub:Steam Cloud',
                'Sub:Steam Trading Cards',
                'Sub:Steam Leaderboards',
                'Sub:Remote Play Together',
                'Sub:Remote Play on TV',
                'Sub:Family Sharing',
                'Sub:HDR available',
                'Sub:Captioned',
                'Sub:Valve Anti-Cheat enabled',
                'Sub:In-App Purchases',
                'Sub:Partial Controller Support',
            ]

            const switchResult = categorizeDetailTags(noisyTags, 'Nintendo Switch')
            expect(switchResult.collectibles).toEqual(['Lacrado', 'Completo'])
            expect(switchResult.genres).toEqual(['RPG'])
            expect(switchResult.subgenres).toEqual(['JRPG'])

            const ps5Result = categorizeDetailTags(noisyTags, 'PlayStation 5')
            expect(ps5Result.subgenres).toEqual(['JRPG'])
        })

        it('filters generic store-feature clutter cleanly while keeping real gameplay tags on PC too', () => {
            const pcTags = [
                'Digital',
                'Genre:Strategy',
                'Sub:Automation',
                'Sub:Steam Trading Cards',
                'Sub:Captioned',
            ]
            const pcResult = categorizeDetailTags(pcTags, 'PC')
            expect(pcResult.collectibles).toEqual(['Digital'])
            expect(pcResult.genres).toEqual(['Strategy'])
            expect(pcResult.subgenres).toContain('Automation')
            expect(pcResult.subgenres).not.toContain('Steam Trading Cards')
            expect(pcResult.subgenres).not.toContain('Captioned')
        })

        it('handles null/empty tags safely', () => {
            expect(categorizeDetailTags(null, 'PC')).toEqual({
                collectibles: [],
                genres: [],
                subgenres: [],
                hltb: { main: 0, extras: 0, comp: 0 },
            })
        })
    })

    describe('resolveDetailVaultModel', () => {
        const sampleGame = {
            id: 'g-1',
            title: 'The Legend of Zelda: Tears of the Kingdom',
            platform: 'Nintendo Switch',
            status: 'Jogando',
            price_paid: 299.9,
            price_sold: 0,
            hours_played: 30,
            notes: 'Edição física com pôster.',
            tags: ['Lacrado', 'Genre:Adventure', 'hltb:main:58h', 'hltb:extras:112h'],
        }

        it('exposes full owner financials, costPerHour, personal progress and notes when authenticated owner', () => {
            const model = resolveDetailVaultModel(sampleGame, {
                isShared: false,
                currentUser: { id: 'user-1' },
            })

            expect(model.canEdit).toBe(true)
            expect(model.showFinancials).toBe(true)
            expect(model.priceLabel).toBe('Valor Pago')
            expect(model.displayPrice).toBe('R$ 299,90')
            expect(model.costPerHour).toBe('R$ 5,17/h')
            expect(model.canEditTargetPrice).toBe(false)
            expect(model.personalNote).toBe('Edição física com pôster.')
            expect(model.playProgress).toMatchObject({ percent: 52, completed: false })
            expect(model.remainingHoursLabel).toBe('Faltam ~28h para fechar a história')
        })

        it('blocks ALL private fields, financials, edit controls and notes for visitors or logged-out users', () => {
            const visitorModel = resolveDetailVaultModel(sampleGame, {
                isShared: true,
                currentUser: { id: 'user-1' },
            })

            expect(visitorModel.canEdit).toBe(false)
            expect(visitorModel.showFinancials).toBe(false)
            expect(visitorModel.displayPrice).toBeNull()
            expect(visitorModel.costPerHour).toBeNull()
            expect(visitorModel.personalNote).toBeNull()
            expect(visitorModel.canEditTargetPrice).toBe(false)

            const loggedOutModel = resolveDetailVaultModel(sampleGame, {
                isShared: false,
                currentUser: null,
            })
            expect(loggedOutModel.canEdit).toBe(false)
            expect(loggedOutModel.showFinancials).toBe(false)
            expect(loggedOutModel.personalNote).toBeNull()
        })

        it('allows public sale price for visitors ONLY when status is À venda and price_sold > 0', () => {
            const forSale = {
                ...sampleGame,
                status: 'À venda',
                price_paid: 250,
                price_sold: 199.9,
            }
            const visitorSale = resolveDetailVaultModel(forSale, { isShared: true, currentUser: null })
            expect(visitorSale.canEdit).toBe(false)
            expect(visitorSale.showFinancials).toBe(true)
            expect(visitorSale.priceLabel).toBe('Valor de Venda')
            expect(visitorSale.displayPrice).toBe('R$ 199,90')
            expect(visitorSale.costPerHour).toBeNull()
            expect(visitorSale.personalNote).toBeNull()
        })

        it('enables target price editing on Desejado for owner and never shows fake progress on Coleção with Time:Xh', () => {
            const wishlistGame = { ...sampleGame, status: 'Desejado', price_paid: 180 }
            const wishOwner = resolveDetailVaultModel(wishlistGame, { isShared: false, currentUser: { id: 'u1' } })
            expect(wishOwner.canEditTargetPrice).toBe(true)
            expect(wishOwner.priceLabel).toBe('Preço Alvo')
            expect(wishOwner.displayPrice).toBe('R$ 180,00')

            const collectionRawgPolluted = {
                title: 'Persona 5 Royal',
                platform: 'Nintendo Switch',
                status: 'Coleção',
                playtime: 12,
                tags: ['Time:12h', 'hltb:main:101h'],
            }
            const colModel = resolveDetailVaultModel(collectionRawgPolluted, { isShared: false, currentUser: { id: 'u1' } })
            expect(colModel.playProgress).toBeNull()
            expect(colModel.remainingHoursLabel).toBeNull()
        })
    })

    describe('buildDetailMediaModel', () => {
        it('builds deduplicated safe gallery up to 8 images, strips insecure URLs and extracts editorial metadata', () => {
            const game = {
                title: 'Hollow Knight',
                image_url: 'https://cdn.example.com/hk-cover.jpg',
                metacritic: 90,
            }
            const rich = {
                metacritic: 90,
                rating: 4.78,
                released: '2017-02-24',
                developers: [{ name: 'Team Cherry' }],
                publishers: [{ name: 'Team Cherry' }],
                esrb_rating: { name: 'Everyone 10+' },
                website: 'https://www.hollowknight.com',
                trailers: [{ data: { 480: 'https://cdn.example.com/trailer.mp4' } }],
                short_screenshots: [
                    { image: 'https://cdn.example.com/shot-1.jpg' },
                    { image: 'javascript:alert(1)' },
                    { image: 'http://insecure.example.com/bad.jpg' },
                    { image: 'https://cdn.example.com/shot-2.jpg' },
                    { image: 'https://cdn.example.com/hk-cover.jpg' },
                ],
                screenshots: [
                    { image: 'https://cdn.example.com/shot-2.jpg' },
                    { image: 'https://cdn.example.com/shot-3.jpg' },
                ],
            }

            const media = buildDetailMediaModel(game, rich)
            expect(media.images).toEqual([
                'https://cdn.example.com/shot-1.jpg',
                'https://cdn.example.com/shot-2.jpg',
                'https://cdn.example.com/hk-cover.jpg',
                'https://cdn.example.com/shot-3.jpg',
            ])
            expect(media.trailerUrl).toBe('https://cdn.example.com/trailer.mp4')
            expect(media.developer).toBe('Team Cherry')
            expect(media.publisher).toBe('Team Cherry')
            expect(media.releaseYear).toBe('2017')
            expect(media.esrbRating).toBe('Everyone 10+')
            expect(media.communityRating).toBe(4.8)
            expect(media.website).toBe('https://www.hollowknight.com')

            // Idempotência: reprocessar registro salvo no cache unificado showcase_details_v2: preserva ano e nota
            const fromUnifiedCache = buildDetailMediaModel(game, { ...media, screenshots: media.images })
            expect(fromUnifiedCache.releaseYear).toBe('2017')
            expect(fromUnifiedCache.communityRating).toBe(4.8)
            expect(fromUnifiedCache.developer).toBe('Team Cherry')
            expect(fromUnifiedCache.website).toBe('https://www.hollowknight.com')

            // Contrato compartilhado showcase_details_v2: entre Vitrine 3D e #gameDetailModal
            const unified = buildUnifiedDetailsCacheRecord(game, { details: rich })
            expect(unified).not.toBeNull()
            expect(unified.screenshots).toEqual(media.images)
            expect(unified.releaseYear).toBe('2017')
            expect(unified.developer).toBe('Team Cherry')
            expect(unified.communityRating).toBe(4.8)
            expect(unified.website).toBe('https://www.hollowknight.com')
            expect(normalizeDetailCacheKey('Hollow Knight')).toBe('showcase_details_v2:hollow_knight')
        })
    })

    describe('mergeUpdatedHLTBIntoTags & normalizeDetailCacheKey', () => {
        it('replaces existing HLTB/Time tags cleanly and works when existingTags is null or empty', () => {
            expect(mergeUpdatedHLTBIntoTags(null, { main: 20, extras: 35, comp: 50 })).toEqual([
                'hltb:main:20h',
                'hltb:extras:35h',
                'hltb:100:50h',
            ])
            expect(mergeUpdatedHLTBIntoTags([], { main: 12, extras: 0, comp: 0 })).toEqual(['hltb:main:12h'])

            const existing = ['Lacrado', 'Genre:RPG', 'Time:9h', 'HLTB:MAIN:10h', 'hltb:extra:15h', 'hltb:comp:30h']
            expect(mergeUpdatedHLTBIntoTags(existing, { main: 45, extras: 70, comp: 110 })).toEqual([
                'Lacrado',
                'Genre:RPG',
                'hltb:main:45h',
                'hltb:extras:70h',
                'hltb:100:110h',
            ])
        })

        it('generates the unified showcase_details_v2 cache key shared with Vitrine 3D', () => {
            expect(normalizeDetailCacheKey('The Legend of Zelda: Tears of the Kingdom')).toBe(
                'showcase_details_v2:the_legend_of_zelda_tears_of_the_kingdom',
            )
            expect(normalizeDetailCacheKey('Pokémon Legends: Arceus')).toBe(
                'showcase_details_v2:pokemon_legends_arceus',
            )
        })
    })
})
