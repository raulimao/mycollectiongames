import { buildCommandItems, filterCommandItems } from '../../../../js/utils/commandPalette.js'

const SAMPLE_GAMES = [
    { id: 'g1', title: 'The Legend of Zelda: Tears of the Kingdom', platform: 'Nintendo Switch', status: 'Jogando' },
    { id: 'g2', title: 'Elden Ring: Shadow of the Erdtree', platform: 'PlayStation 5', status: 'Platinado' },
    { id: 'g3', title: 'Hollow Knight', platform: 'Steam Deck', status: 'Zerado' },
    { id: 'g4', title: 'Metroid Prime 4: Beyond', platform: 'Nintendo Switch 2', status: 'Desejado' },
]

describe('commandPalette — Construção Contextual & Busca Normalizada (Ctrl+K)', () => {
    test('buildCommandItems inclui ações completas de dono + jogos da coleção', () => {
        const items = buildCommandItems({ games: SAMPLE_GAMES, isSharedMode: false, isLoggedIn: true })
        const actionIds = items.filter((i) => i.group === 'action').map((i) => i.id)
        const gameItems = items.filter((i) => i.group === 'game')

        expect(actionIds).toEqual(
            expect.arrayContaining([
                'nav-collection',
                'nav-wishlist',
                'nav-discover',
                'nav-backlog',
                'nav-store',
                'nav-sold',
                'nav-feed',
                'action-tv',
                'action-toggle-view-mode',
                'action-analytics',
                'action-compare',
                'action-filters',
                'action-add-game',
                'action-export-excel',
                'action-feedback',
            ])
        )
        expect(gameItems).toHaveLength(4)
        expect(gameItems[0]).toMatchObject({
            id: 'game-g1',
            group: 'game',
            title: 'The Legend of Zelda: Tears of the Kingdom',
            subtitle: 'Nintendo Switch • Jogando',
            gameId: 'g1',
        })
    })

    test('buildCommandItems no Modo Visitante oculta ações exclusivas do dono', () => {
        const items = buildCommandItems({ games: SAMPLE_GAMES.slice(0, 2), isSharedMode: true, isLoggedIn: true })
        const actionIds = items.filter((i) => i.group === 'action').map((i) => i.id)

        expect(actionIds).toEqual(
            expect.arrayContaining([
                'nav-collection',
                'nav-wishlist',
                'nav-backlog',
                'nav-feed',
                'action-tv',
                'action-toggle-view-mode',
                'action-analytics',
                'action-compare',
                'action-filters',
            ])
        )
        expect(actionIds).not.toContain('nav-discover')
        expect(actionIds).not.toContain('nav-store')
        expect(actionIds).not.toContain('nav-sold')
        expect(actionIds).not.toContain('nav-discover')
        expect(actionIds).not.toContain('action-add-game')
        expect(actionIds).not.toContain('action-export-excel')
        expect(actionIds).not.toContain('action-feedback')
        expect(items.filter((i) => i.group === 'game')).toHaveLength(2)
    })

    test('buildCommandItems sem usuário logado oculta ações autenticadas sem lançar erro', () => {
        const items = buildCommandItems({ games: null, isSharedMode: false, isLoggedIn: false })
        const actionIds = items.filter((i) => i.group === 'action').map((i) => i.id)

        expect(actionIds).not.toContain('nav-discover')
        expect(actionIds).not.toContain('action-add-game')
        expect(actionIds).not.toContain('action-export-excel')
        expect(actionIds).not.toContain('action-feedback')
        expect(items.filter((i) => i.group === 'game')).toHaveLength(0)
    })

    test('filterCommandItems realiza busca insensível a acentos e caixa (NFD) por título, plataforma e status', () => {
        const items = buildCommandItems({ games: SAMPLE_GAMES, isSharedMode: false, isLoggedIn: true })

        const resAccent = filterCommandItems(items, 'colecao')
        expect(resAccent.actions.some((a) => a.id === 'nav-collection')).toBe(true)

        const resDiscover = filterCommandItems(items, 'descoberta dna')
        expect(resDiscover.actions.some((a) => a.id === 'nav-discover')).toBe(true)

        const resVitrine = filterCommandItems(items, 'vitrine')
        expect(resVitrine.actions.some((a) => a.id === 'action-toggle-view-mode')).toBe(true)

        const resGraph = filterCommandItems(items, 'graficos')
        expect(resGraph.actions.some((a) => a.id === 'action-analytics')).toBe(true)

        const resPlatform = filterCommandItems(items, 'steam deck')
        expect(resPlatform.games.map((g) => g.gameId)).toEqual(['g3'])

        const resStatus = filterCommandItems(items, 'platinado')
        expect(resStatus.games.map((g) => g.gameId)).toEqual(['g2'])
    })

    test('filterCommandItems prioriza correspondências exatas/prefixo e separa grupos respeitando limit', () => {
        const extraGames = [
            { id: 'x1', title: 'Super Mario Odyssey', platform: 'Nintendo Switch', status: 'Jogando' },
            { id: 'x2', title: 'Mario Kart 8 Deluxe', platform: 'Nintendo Switch', status: 'Coleção' },
            { id: 'x3', title: 'Mario', platform: 'NES', status: 'Zerado' },
            { id: 'x4', title: 'Paper Mario', platform: 'Nintendo Switch', status: 'Backlog' },
        ]
        const items = buildCommandItems({ games: extraGames, isSharedMode: false, isLoggedIn: true })

        const res = filterCommandItems(items, 'mario', 3)
        expect(res.games).toHaveLength(3)
        // Exato ("Mario") primeiro, depois prefixo ("Mario Kart 8 Deluxe"), depois substring
        expect(res.games[0].title).toBe('Mario')
        expect(res.games[1].title).toBe('Mario Kart 8 Deluxe')
        expect(res.flat).toEqual([...res.actions, ...res.games])
    })

    test('filterCommandItems com query vazia retorna ações rápidas e jogos respeitando limit', () => {
        const items = buildCommandItems({ games: SAMPLE_GAMES, isSharedMode: false, isLoggedIn: true })
        const res = filterCommandItems(items, '   ', 8)
        expect(res.actions.length).toBeGreaterThan(0)
        expect(res.games.length).toBeGreaterThan(0)
        expect(res.flat.length).toBeLessThanOrEqual(8)
    })
})
