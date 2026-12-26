import {
    DISTINCT_COLORS,
    STATUS_COLORS,
    getStatusChartColors,
    applyChartSliceFilter,
} from '../../../../js/utils/chartHelpers.js'

describe('chartHelpers.js - STATUS Chart Colors & Slice Filtering', () => {
    it('should provide semantic colors for every real GameVault status including Desejado and À venda', () => {
        const realStatuses = [
            'Coleção',
            'Jogando',
            'Zerado',
            'Jogo Zerado',
            'Platinado',
            'Backlog',
            'Desejado',
            'À venda',
            'Vendido',
        ]

        realStatuses.forEach((status) => {
            expect(STATUS_COLORS[status]).toBeDefined()
            expect(STATUS_COLORS[status]).toMatch(/^#[0-9a-fA-F]{6}$/)
        })
    })

    it('should never throw ReferenceError and should fallback to DISTINCT_COLORS for unknown statuses', () => {
        const labels = ['À venda', 'Desejado', 'Status Customizado', 'Outro Desconhecido']
        const colors = getStatusChartColors(labels)

        expect(colors).toHaveLength(4)
        expect(colors[0]).toBe(STATUS_COLORS['À venda'])
        expect(colors[1]).toBe(STATUS_COLORS['Desejado'])
        expect(colors[2]).toBe(DISTINCT_COLORS[2 % DISTINCT_COLORS.length])
        expect(colors[3]).toBe(DISTINCT_COLORS[3 % DISTINCT_COLORS.length])
    })

    it('should filter collection by g.status when activeStatus is set without colliding with g.platform', () => {
        const games = [
            { id: 1, title: 'Zelda', platform: 'Nintendo Switch', status: 'Jogando' },
            { id: 2, title: 'Mario', platform: 'Nintendo Switch', status: 'À venda' },
            { id: 3, title: 'Hades', platform: 'PC', status: 'Desejado' },
            { id: 4, title: 'Hollow Knight', platform: 'PC', status: 'À venda' },
        ]

        const forSale = applyChartSliceFilter(games, { activeStatus: 'À venda', activePlatform: null })
        expect(forSale.map((g) => g.id)).toEqual([2, 4])

        const wishlist = applyChartSliceFilter(games, { activeStatus: 'Desejado', activePlatform: null })
        expect(wishlist.map((g) => g.id)).toEqual([3])

        const switchOnly = applyChartSliceFilter(games, { activePlatform: 'Nintendo Switch', activeStatus: null })
        expect(switchOnly.map((g) => g.id)).toEqual([1, 2])
    })
})
