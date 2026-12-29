import {
    computeGridBatchSize,
    computeNextAlignedLimit,
    computeResizeAlignedLimit,
    getEndOfCatalogLabel,
    computePaginationProgress,
} from '../../../../js/utils/paginationHelpers.js'

describe('paginationHelpers', () => {
    describe('computeGridBatchSize', () => {
        it('returns 12 for mobile/2-column grids', () => {
            expect(computeGridBatchSize(1)).toBe(12)
            expect(computeGridBatchSize(2)).toBe(12)
        })

        it('returns 4 full rows for 3+ column grids (zero orphans)', () => {
            expect(computeGridBatchSize(3)).toBe(12)
            expect(computeGridBatchSize(4)).toBe(16)
            expect(computeGridBatchSize(5)).toBe(20)
            expect(computeGridBatchSize(6)).toBe(24)
            expect(computeGridBatchSize(7)).toBe(28)
        })

        it('sanitizes invalid, NaN, zero or negative column counts with safe fallback', () => {
            expect(computeGridBatchSize(0)).toBe(16)
            expect(computeGridBatchSize(-3)).toBe(16)
            expect(computeGridBatchSize(NaN)).toBe(16)
            expect(computeGridBatchSize(undefined)).toBe(16)
            expect(computeGridBatchSize('invalid')).toBe(16)
        })
    })

    describe('computeNextAlignedLimit', () => {
        it('advances by full rows and remains an exact multiple of columnCount while totalCount allows', () => {
            // 4 cols: 16 -> 32
            expect(computeNextAlignedLimit(16, 4, 100)).toBe(32)
            // 5 cols: 20 -> 40
            expect(computeNextAlignedLimit(20, 5, 100)).toBe(40)
            // 6 cols: 24 -> 48
            expect(computeNextAlignedLimit(24, 6, 100)).toBe(48)
            // 7 cols: 28 -> 56
            expect(computeNextAlignedLimit(28, 7, 100)).toBe(56)
            // 2 cols (mobile): 12 -> 24
            expect(computeNextAlignedLimit(12, 2, 100)).toBe(24)
        })

        it('aligns unaligned currentLimit up to full rows without leaving orphans', () => {
            // 16 items in a 5-column grid: 16 + 20 = 36 -> rounds up to 40
            expect(computeNextAlignedLimit(16, 5, 100)).toBe(40)
            // 16 items in a 7-column grid: 16 + 28 = 44 -> rounds up to 49
            expect(computeNextAlignedLimit(16, 7, 100)).toBe(49)
        })

        it('clamps to totalCount when reaching the end of catalog', () => {
            expect(computeNextAlignedLimit(16, 4, 30)).toBe(30)
            expect(computeNextAlignedLimit(28, 7, 30)).toBe(30)
            expect(computeNextAlignedLimit(30, 4, 30)).toBe(30)
            expect(computeNextAlignedLimit(0, 4, 0)).toBe(0)
        })
    })

    describe('computeResizeAlignedLimit', () => {
        it('rounds up only enough to complete the current partial row when columns change', () => {
            // 16 items on 4 cols -> sidebar collapsed to 5 cols -> completes 4th row (20)
            expect(computeResizeAlignedLimit(16, 5, 100)).toBe(20)
            // 16 items -> 7 cols -> completes 3rd row (21)
            expect(computeResizeAlignedLimit(16, 7, 100)).toBe(21)
            // 20 items -> 6 cols -> completes 4th row (24)
            expect(computeResizeAlignedLimit(20, 6, 100)).toBe(24)
        })

        it('keeps currentLimit unchanged when already aligned to columnCount', () => {
            expect(computeResizeAlignedLimit(20, 5, 100)).toBe(20)
            expect(computeResizeAlignedLimit(24, 6, 100)).toBe(24)
            expect(computeResizeAlignedLimit(12, 2, 100)).toBe(12)
        })

        it('never exceeds totalCount and handles initial/zero values safely', () => {
            expect(computeResizeAlignedLimit(16, 7, 18)).toBe(18)
            expect(computeResizeAlignedLimit(0, 5, 40)).toBe(20)
            expect(computeResizeAlignedLimit(10, 4, 0)).toBe(0)
        })
    })

    describe('getEndOfCatalogLabel', () => {
        it('returns contextual labels per tab with proper singular/plural', () => {
            expect(getEndOfCatalogLabel('collection', 381, false)).toBe('Fim de Coleção · 381 jogos')
            expect(getEndOfCatalogLabel('wishlist', 42, false)).toBe('Fim de Desejados · 42 jogos')
            expect(getEndOfCatalogLabel('backlog', 18, false)).toBe('Fim de Backlog · 18 jogos')
            expect(getEndOfCatalogLabel('store', 4, false)).toBe('Fim de À Venda · 4 jogos')
            expect(getEndOfCatalogLabel('sold', 12, false)).toBe('Fim de Vendidos · 12 jogos')
            expect(getEndOfCatalogLabel('collection', 1, false)).toBe('Fim de Coleção · 1 jogo')
        })

        it('returns filtered results label when filters or search are active', () => {
            expect(getEndOfCatalogLabel('collection', 15, true)).toBe('Fim dos resultados filtrados · 15 jogos')
            expect(getEndOfCatalogLabel('wishlist', 1, true)).toBe('Fim dos resultados filtrados · 1 jogo')
        })

        it('returns feed label with atividades pluralization', () => {
            expect(getEndOfCatalogLabel('feed', 25, false)).toBe('Fim do Feed Social · 25 atividades')
            expect(getEndOfCatalogLabel('feed', 1, false)).toBe('Fim do Feed Social · 1 atividade')
        })
    })

    describe('computePaginationProgress', () => {
        it('computes clamped percentage and hasMore accurately', () => {
            expect(computePaginationProgress(16, 32)).toEqual({
                loaded: 16,
                total: 32,
                percent: 50,
                hasMore: true,
            })
            expect(computePaginationProgress(30, 30)).toEqual({
                loaded: 30,
                total: 30,
                percent: 100,
                hasMore: false,
            })
            expect(computePaginationProgress(45, 30)).toEqual({
                loaded: 30,
                total: 30,
                percent: 100,
                hasMore: false,
            })
            expect(computePaginationProgress(0, 0)).toEqual({
                loaded: 0,
                total: 0,
                percent: 0,
                hasMore: false,
            })
        })
    })
})
