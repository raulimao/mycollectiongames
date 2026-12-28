import {
    TV_CHANNELS,
    DISCOVERY_CHANNELS,
    ALL_TV_CHANNELS,
    FORBIDDEN_TV_BRANDS,
    MAX_TV_HISTORY_ITEMS,
    computeTickerDurationSeconds,
    normalizeGameTitleKey,
    filterUndiscoveredGames,
    pushHistoryEntry,
    stepHistoryBack,
    stepHistoryForward,
    buildUpNextQueue,
    buildDiverseEPGSchedule,
} from '../../../../js/utils/tvHelpers.js'
import { tvState, recordHistoryEntry, goHistoryBack } from '../../../../js/modules/tv/state.js'

describe('tvHelpers — Rebranding Autoral & Velocidade Legível do Ticker', () => {
    test('TV_CHANNELS contém os 6 canais oficiais sem nenhuma marca de terceiros', () => {
        const entries = Object.entries(TV_CHANNELS)
        expect(entries).toHaveLength(6)

        const expectedNums = ['CH 101', 'CH 102', 'CH 103', 'CH 104', 'CH 105', 'CH 106']
        expect(entries.map(([, meta]) => meta.num)).toEqual(expectedNums)

        const allText = entries
            .map(([, meta]) => `${meta.num} ${meta.label} ${meta.desc}`)
            .join(' ')
            .toLowerCase()

        for (const brand of FORBIDDEN_TV_BRANDS) {
            expect(allText).not.toMatch(new RegExp(`\\b${brand}\\b`, 'i'))
        }

        expect(TV_CHANNELS.MIX.label).toBe('VAULT MIX')
        expect(TV_CHANNELS.TRAILER.label).toBe('CINE VAULT')
        expect(TV_CHANNELS.GAMEPLAY.label).toBe('ARENA PLAY')
        expect(TV_CHANNELS['ANÁLISE'].label).toBe('VAULT REVIEWS')
        expect(TV_CHANNELS.ARTWORK.label).toBe('MUSEU HD')
        expect(TV_CHANNELS.OST.label).toBe('VAULT OST')
    })

    test('computeTickerDurationSeconds respeita piso mínimo de 35s em mensagens curtas', () => {
        expect(computeTickerDurationSeconds([])).toBe(35)
        expect(computeTickerDurationSeconds(['VAULT NETWORK AO VIVO'])).toBe(35)
    })

    test('computeTickerDurationSeconds escala proporcionalmente (~45 px/s) para listas longas', () => {
        const msgs = [
            'VAULT NETWORK HD • 120 JOGOS NO ACERVO (45 FINALIZADOS)',
            'RADAR DE BACKLOG: 38 JOGOS AGUARDANDO SUA PROXIMA SESSAO',
            'EM CAMPANHA ATIVA: ZELDA TEARS OF THE KINGDOM • PERSONA 5 ROYAL • ELDEN RING',
            'ACLAMACAO CRITICA: SUPER MARIO ODYSSEY LIDERA COM METACRITIC 97',
            'COTACAO DO COFRE: FINAL FANTASY VII REBIRTH E O ITEM DE MAIOR VALOR (R$ 399,90)',
            'HYPE MONITOR: 12 JOGOS NA SUA LISTA DE DESEJOS',
        ]
        const duration = computeTickerDurationSeconds(msgs)
        expect(duration).toBeGreaterThanOrEqual(70)
        expect(duration).toBeLessThanOrEqual(160)
    })

    test('computeTickerDurationSeconds utiliza largura real medida do DOM quando informada', () => {
        // Track duplicado tem 5400px totais -> 1 loop percorre 2700px -> a 45 px/s = 60s
        expect(computeTickerDurationSeconds(['a'], { measuredTotalWidthPx: 5400 })).toBe(60)
        // Largura pequena ainda respeita piso de 35s
        expect(computeTickerDurationSeconds(['a'], { measuredTotalWidthPx: 1200 })).toBe(35)
    })

    test('DISCOVERY_CHANNELS (CH 201-204) e ALL_TV_CHANNELS são autorais, marcados isDiscovery e livres de marcas', () => {
        const discEntries = Object.entries(DISCOVERY_CHANNELS)
        expect(discEntries).toHaveLength(4)
        expect(discEntries.map(([, meta]) => meta.num)).toEqual(['CH 201', 'CH 202', 'CH 203', 'CH 204'])
        expect(discEntries.map(([, meta]) => meta.label)).toEqual([
            'RADAR DNA',
            'ESTREIAS',
            'ACLAMADOS 85+',
            'PÉROLAS INDIE',
        ])
        for (const [, meta] of discEntries) {
            expect(meta.isDiscovery).toBe(true)
        }

        const allEntries = Object.entries(ALL_TV_CHANNELS)
        expect(allEntries).toHaveLength(10)
        const allText = allEntries
            .map(([, meta]) => `${meta.num} ${meta.label} ${meta.desc}`)
            .join(' ')
            .toLowerCase()
        for (const brand of FORBIDDEN_TV_BRANDS) {
            expect(allText).not.toMatch(new RegExp(`\\b${brand}\\b`, 'i'))
        }
    })

    test('normalizeGameTitleKey normaliza acentos, pontuação e sufixos de edição', () => {
        expect(normalizeGameTitleKey('The Witcher 3: Wild Hunt — Game of the Year Edition')).toBe('thewitcher3wildhunt')
        expect(normalizeGameTitleKey('The Witcher 3: Wild Hunt GOTY')).toBe('thewitcher3wildhunt')
        expect(normalizeGameTitleKey('Okami HD')).toBe('okami')
        expect(normalizeGameTitleKey('Pokémon Legends: Arceus (Remastered)')).toBe('pokemonlegendsarceus')
        expect(normalizeGameTitleKey("Death Stranding Director's Cut")).toBe('deathstranding')
        expect(normalizeGameTitleKey('Persona 5 Royal - Definitive Edition')).toBe('persona5royal')
        expect(normalizeGameTitleKey('Cyberpunk 2077 Deluxe Edition')).toBe('cyberpunk2077')
        expect(normalizeGameTitleKey('Hollow Knight Complete Edition')).toBe('hollowknight')
    })

    test('filterUndiscoveredGames remove jogos de qualquer lista do usuário, ignorados e duplicatas', () => {
        const userGames = [
            { title: 'Elden Ring', status: 'Coleção' },
            { title: 'Hollow Knight', status: 'Vendido' },
            { title: 'Metroid Prime 4: Beyond', status: 'Desejado' },
            { title: 'Death Stranding', status: 'Backlog' },
        ]
        const candidates = [
            { id: 1, name: 'Elden Ring GOTY' }, // já na Coleção
            { id: 2, name: 'Hollow Knight: Complete Edition' }, // já Vendido
            { id: 3, name: 'Metroid Prime 4: Beyond' }, // já Desejado
            { id: 4, name: "Death Stranding Director's Cut" }, // já Backlog
            { id: 5, name: 'Ignored Game' }, // em ignoredIds
            { id: 6, name: 'Hades II' }, // válido
            { id: 7, name: 'Hades II Deluxe Edition' }, // duplicata do candidato #6
            { id: 8, name: 'Balatro' }, // válido
        ]

        const filtered = filterUndiscoveredGames(candidates, userGames, [5])
        expect(filtered.map((g) => g.id)).toEqual([6, 8])
    })

    test('Motor de histórico com cursor navega para trás/frente sem corromper ordem e respeita teto de 50', () => {
        let state = { items: [], cursor: -1 }
        state = pushHistoryEntry(state, { id: 'v1', game: { title: 'A' }, format: 'TRAILER' })
        state = pushHistoryEntry(state, { id: 'v2', game: { title: 'B' }, format: 'GAMEPLAY' })
        state = pushHistoryEntry(state, { id: 'v3', game: { title: 'C' }, format: 'OST' })
        expect(state.cursor).toBe(2)
        expect(state.items.map((i) => i.id)).toEqual(['v1', 'v2', 'v3'])

        // Voltar preserva a ordem cronológica exata (sem rotacionar/unshift)
        const back1 = stepHistoryBack(state)
        expect(back1.entry.id).toBe('v2')
        expect(back1.state.cursor).toBe(1)
        expect(back1.state.items.map((i) => i.id)).toEqual(['v1', 'v2', 'v3'])

        const back2 = stepHistoryBack(back1.state)
        expect(back2.entry.id).toBe('v1')
        expect(back2.state.cursor).toBe(0)

        // No início, voltar retorna null sem alterar cursor
        const backLimit = stepHistoryBack(back2.state)
        expect(backLimit.entry).toBeNull()
        expect(backLimit.state.cursor).toBe(0)

        // Avançar segue até o topo
        const fwd1 = stepHistoryForward(back2.state)
        expect(fwd1.entry.id).toBe('v2')
        expect(fwd1.state.cursor).toBe(1)

        // Novo item a partir do meio trunca o "futuro" (v3) mantendo cronologia limpa
        const branched = pushHistoryEntry(fwd1.state, { id: 'v4', game: { title: 'D' }, format: 'TRAILER' })
        expect(branched.items.map((i) => i.id)).toEqual(['v1', 'v2', 'v4'])
        expect(branched.cursor).toBe(2)

        // Respeita limite de 50 itens
        let big = { items: [], cursor: -1 }
        for (let i = 1; i <= 60; i++) {
            big = pushHistoryEntry(big, { id: `v${i}`, game: { title: `G${i}` }, format: 'TRAILER' })
        }
        expect(big.items).toHaveLength(50)
        expect(big.items[0].id).toBe('v11')
        expect(big.items[49].id).toBe('v60')
        expect(big.cursor).toBe(49)
    })

    test('MAX_TV_HISTORY_ITEMS é exportado corretamente e js/modules/tv/state.js importa tvHelpers sem erro', () => {
        expect(typeof MAX_TV_HISTORY_ITEMS).toBe('number')
        expect(MAX_TV_HISTORY_ITEMS).toBeGreaterThan(0)

        tvState.history = { items: [], cursor: -1 }
        recordHistoryEntry({ id: 'esm-1', game: { title: 'Zelda' }, format: 'TRAILER' })
        recordHistoryEntry({ id: 'esm-2', game: { title: 'Elden Ring' }, format: 'GAMEPLAY' })
        const prev = goHistoryBack()
        expect(prev?.id).toBe('esm-1')
    })

    test('buildUpNextQueue monta fila de 4-6 jogos distintos excluindo o jogo atual e priorizando não-recentes', () => {
        const pool = [
            { id: '1', title: 'Zelda', platform: 'Nintendo Switch' },
            { id: '2', title: 'Elden Ring', platform: 'PlayStation 5' },
            { id: '3', title: 'Hollow Knight', platform: 'PC' },
            { id: '4', title: 'Celeste', platform: 'PC' },
            { id: '5', title: 'Astro Bot', platform: 'PlayStation 5' },
            { id: '6', title: 'Persona 5 Royal', platform: 'Xbox Series X/S' },
            { id: '7', title: 'Metroid Prime 4', platform: 'Nintendo Switch 2' },
        ]
        const queue = buildUpNextQueue(pool, pool[0], { recentTitles: ['Elden Ring'], limit: 5 })
        expect(queue).toHaveLength(5)
        expect(queue.some((g) => g.title === 'Zelda')).toBe(false)
        const uniqueTitles = new Set(queue.map((g) => g.title))
        expect(uniqueTitles.size).toBe(5)
        // 'Elden Ring' (recente) não deve ocupar a 1ª posição quando há 5 não-recentes
        expect(queue[0].title).not.toBe('Elden Ring')

        // Pool vazio retorna []
        expect(buildUpNextQueue([], null)).toEqual([])
    })

    test('buildDiverseEPGSchedule distribui jogos distintos entre os 6 canais quando o pool tem variedade', () => {
        const pool = [
            { id: '1', title: 'Zelda' },
            { id: '2', title: 'Elden Ring' },
            { id: '3', title: 'Hollow Knight' },
            { id: '4', title: 'Celeste' },
            { id: '5', title: 'Astro Bot' },
            { id: '6', title: 'Persona 5 Royal' },
            { id: '7', title: 'Super Mario Odyssey' },
        ]
        const schedule = buildDiverseEPGSchedule(TV_CHANNELS, pool, {
            activeChannel: 'MIX',
            activeGame: pool[0],
        })
        const channelKeys = Object.keys(TV_CHANNELS)
        expect(Object.keys(schedule)).toEqual(channelKeys)
        expect(schedule.MIX.nowGame.title).toBe('Zelda')

        const nowTitles = channelKeys.map((k) => schedule[k].nowGame.title)
        expect(new Set(nowTitles).size).toBe(6)

        for (const k of channelKeys) {
            expect(schedule[k].nextGame.title).not.toBe(schedule[k].nowGame.title)
        }
    })
})
