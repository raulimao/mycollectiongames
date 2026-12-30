import {
    FORM_COLLECTIBLE_TAGS,
    CONFIRMED_GAMES_WRITABLE_COLUMNS,
    toggleFormCollectibleTag,
    splitPreservedAndCollectibleTags,
    mergeFormTagsForSave,
    resolvePriceFieldMeta,
    sanitizeGameFormPayload,
} from '../../../../js/utils/gameFormHelpers.js'

describe('gameFormHelpers', () => {
    describe('toggleFormCollectibleTag', () => {
        it('toggles collectible chips on and off cleanly', () => {
            expect(FORM_COLLECTIBLE_TAGS).toEqual(
                expect.arrayContaining(['Físico', 'Digital', 'Novo', 'Usado', 'Lacrado', 'Completo', 'Loose']),
            )
            const added = toggleFormCollectibleTag([], 'Lacrado')
            expect(added).toEqual(['Lacrado'])
            const removed = toggleFormCollectibleTag(added, 'Lacrado')
            expect(removed).toEqual([])
        })

        it('enforces mutual exclusivity between conflicting collectible states without affecting others', () => {
            expect(toggleFormCollectibleTag(['Físico', 'Completo'], 'Digital')).toEqual(['Completo', 'Digital'])
            expect(toggleFormCollectibleTag(['Digital'], 'Físico')).toEqual(['Físico'])
            expect(toggleFormCollectibleTag(['Novo', 'Físico'], 'Usado')).toEqual(['Físico', 'Usado'])
            expect(toggleFormCollectibleTag(['Usado', 'Loose'], 'Lacrado')).toEqual(['Lacrado'])
            expect(toggleFormCollectibleTag(['Completo', 'Físico'], 'Loose')).toEqual(['Físico', 'Loose'])
        })
    })

    describe('splitPreservedAndCollectibleTags & mergeFormTagsForSave', () => {
        it('preserves Genre/Sub/HLTB tags while separating form collectible tags and Time:Xh', () => {
            const tags = [
                'Genre:RPG',
                'Sub:Open World',
                'hltb:main:58h',
                'hltb:extras:95h',
                'hltb:100:160h',
                'Time:42h',
                'Físico',
                'Lacrado',
            ]
            const split = splitPreservedAndCollectibleTags(tags)
            expect(split.collectibleTags).toEqual(['Físico', 'Lacrado'])
            expect(split.preservedTags).toEqual([
                'Genre:RPG',
                'Sub:Open World',
                'hltb:main:58h',
                'hltb:extras:95h',
                'hltb:100:160h',
            ])
            expect(split.playtimeHours).toBe('42')
            expect(split.hltbSummary).toEqual({ main: 58, extras: 95, comp: 160 })
        })

        it('merges updated collectible tags without losing existing Genre/Sub/HLTB tags', () => {
            const merged = mergeFormTagsForSave({
                collectibleTags: ['Digital', 'Novo'],
                preservedTags: ['Genre:Action', 'hltb:main:20h', 'Time:10h'],
                autoTags: ['Genre:Action', 'Sub:Indie'],
                playtimeHours: 25,
            })
            expect(merged).toEqual(['Digital', 'Novo', 'Genre:Action', 'hltb:main:20h', 'Sub:Indie', 'Time:25h'])
        })

        it('omits Time tag when playtimeHours is empty or 0', () => {
            const merged = mergeFormTagsForSave({
                collectibleTags: ['Físico'],
                preservedTags: ['Genre:RPG', 'Time:12h'],
                autoTags: [],
                playtimeHours: '',
            })
            expect(merged).toEqual(['Físico', 'Genre:RPG'])
        })
    })

    describe('resolvePriceFieldMeta', () => {
        it('returns dynamic labels and sold visibility according to game status', () => {
            expect(resolvePriceFieldMeta('Desejado')).toMatchObject({
                label: 'Preço Alvo (R$)',
                isTargetPrice: true,
                showSoldPrice: false,
            })
            expect(resolvePriceFieldMeta('À venda')).toMatchObject({
                label: 'Preço Pago (R$)',
                isTargetPrice: false,
                showSoldPrice: true,
                soldLabel: 'Preço Anunciado (R$)',
            })
            expect(resolvePriceFieldMeta('Vendido')).toMatchObject({
                label: 'Preço Pago (R$)',
                isTargetPrice: false,
                showSoldPrice: true,
                soldLabel: 'Valor de Venda (R$)',
            })
            expect(resolvePriceFieldMeta('Coleção')).toMatchObject({
                label: 'Preço Pago (R$)',
                isTargetPrice: false,
                showSoldPrice: false,
            })
        })
    })

    describe('sanitizeGameFormPayload', () => {
        it('rejects empty title and negative prices', () => {
            expect(sanitizeGameFormPayload({ title: '   ', pricePaid: 10, priceSold: 0 }).valid).toBe(false)
            expect(sanitizeGameFormPayload({ title: 'Hades', pricePaid: -5, priceSold: 0 }).valid).toBe(false)
            expect(sanitizeGameFormPayload({ title: 'Hades', pricePaid: 10, priceSold: -1 }).valid).toBe(false)
        })

        it('emits strictly the 8 confirmed writable Supabase games columns (zero unverified columns)', () => {
            const result = sanitizeGameFormPayload({
                title: '  Hades II  ',
                platform: 'Nintendo Switch 2',
                status: 'Jogando',
                pricePaid: '149.90',
                priceSold: '',
                imageUrl: 'https://cdn.example.com/hades2.jpg',
                metacritic: '94',
                tags: ['Digital', 'Genre:Action'],
                notes: 'never-send-unverified-column',
                hours_played: 99,
            })
            expect(result.valid).toBe(true)
            expect(Object.keys(result.payload).sort()).toEqual([...CONFIRMED_GAMES_WRITABLE_COLUMNS].sort())
            expect(result.payload).toEqual({
                title: 'Hades II',
                platform: 'Nintendo Switch 2',
                status: 'Jogando',
                price_paid: 149.9,
                price_sold: 0,
                image_url: 'https://cdn.example.com/hades2.jpg',
                metacritic: 94,
                tags: ['Digital', 'Genre:Action'],
            })
            expect(result.payload.notes).toBeUndefined()
            expect(result.payload.hours_played).toBeUndefined()
        })

        it('sanitizes unsafe cover URLs and clamps metacritic to 1..100 or null', () => {
            const res = sanitizeGameFormPayload({
                title: 'Celeste',
                platform: 'PC',
                status: 'Platinado',
                pricePaid: 0,
                priceSold: 0,
                imageUrl: 'javascript:alert(1)',
                metacritic: 150,
                tags: [],
            })
            expect(res.valid).toBe(true)
            expect(res.payload.image_url).toBe('')
            expect(res.payload.metacritic).toBe(100)

            const resZero = sanitizeGameFormPayload({
                title: 'Celeste',
                platform: 'PC',
                status: 'Platinado',
                pricePaid: 0,
                priceSold: 0,
                imageUrl: '',
                metacritic: '',
                tags: [],
            })
            expect(resZero.payload.metacritic).toBeNull()
        })
    })
})
