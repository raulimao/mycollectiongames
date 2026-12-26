import { computeHLTBTimeStats, parseCardHLTBAndVisibleTags, PLAYED_STATUSES } from '../../../../js/utils/hltbStats.js'

describe('hltbStats.js - Pure HLTB Time Metrics Calculation', () => {
    it('should calculate mainHours, extraHours, compHours and playedHours accurately', () => {
        const games = [
            {
                id: '1',
                title: 'Zelda',
                status: 'Jogando',
                tags: ['hltb:main:50h', 'hltb:extras:90h', 'hltb:100:180h'],
            },
            {
                id: '2',
                title: 'Elden Ring',
                status: 'Platinado',
                tags: ['hltb:main:60h', 'hltb:extras:100h', 'hltb:100:135h'],
            },
            {
                id: '3',
                title: 'Hollow Knight',
                status: 'Backlog',
                tags: ['hltb:main:27h', 'hltb:extras:41h', 'hltb:100:64h'],
            },
            {
                id: '4',
                title: 'Metroid Prime 4',
                status: 'Desejado',
                tags: ['hltb:main:18h', 'hltb:extras:25h', 'hltb:100:35h'],
            },
        ]

        const stats = computeHLTBTimeStats(games)

        expect(stats.gamesWithData).toBe(4)
        expect(stats.mainHours).toBe(155) // 50 + 60 + 27 + 18
        expect(stats.extraHours).toBe(256) // 90 + 100 + 41 + 25
        expect(stats.compHours).toBe(414) // 180 + 135 + 64 + 35
        // Backlog e Desejado NÃO entram em playedHours
        expect(stats.playedHours).toBe(110) // 50 (Jogando) + 60 (Platinado)
    })

    it('should parse HLTB tags case-insensitively including HLTB:Main:, HLTB:Extra:, and HLTB:Comp:', () => {
        const games = [
            {
                id: '1',
                status: 'Zerado',
                tags: ['HLTB:Main:12.5H', 'HLTB:Extra:18.5h', 'HLTB:Comp:30H'],
            },
            {
                id: '2',
                status: 'Jogo Zerado',
                tags: ['Hltb:main:10', 'HLTB:EXTRAS:15', 'hltb:100:22.4h'],
            },
        ]

        const stats = computeHLTBTimeStats(games)

        expect(PLAYED_STATUSES).toEqual(expect.arrayContaining(['Jogando', 'Zerado', 'Jogo Zerado', 'Platinado']))
        expect(stats.gamesWithData).toBe(2)
        expect(stats.mainHours).toBe(23) // Math.round(12.5 + 10)
        expect(stats.extraHours).toBe(34) // Math.round(18.5 + 15)
        expect(stats.compHours).toBe(52) // Math.round(30 + 22.4)
        expect(stats.playedHours).toBe(23) // Zerado + Jogo Zerado contabilizados
    })

    it('should apply consistent fallback extras -> main and comp -> extras -> main when categories are missing', () => {
        const games = [
            {
                id: '1',
                status: 'Coleção',
                tags: ['hltb:main:20h'], // sem extras e sem comp
            },
            {
                id: '2',
                status: 'Jogando',
                tags: ['hltb:main:10h', 'hltb:extras:16h'], // sem comp -> cai para extras (16)
            },
        ]

        const stats = computeHLTBTimeStats(games)

        expect(stats.gamesWithData).toBe(2)
        expect(stats.mainHours).toBe(30) // 20 + 10
        expect(stats.extraHours).toBe(36) // 20 (fallback main) + 16
        expect(stats.compHours).toBe(36) // 20 (fallback main) + 16 (fallback extras)
        expect(stats.playedHours).toBe(10) // apenas Jogando
    })

    it('should handle empty list, missing tags, malformed/NaN values and negative numbers safely', () => {
        expect(computeHLTBTimeStats([])).toEqual({
            gamesWithData: 0,
            mainHours: 0,
            extraHours: 0,
            compHours: 0,
            playedHours: 0,
        })
        expect(computeHLTBTimeStats(null)).toEqual({
            gamesWithData: 0,
            mainHours: 0,
            extraHours: 0,
            compHours: 0,
            playedHours: 0,
        })

        const messyGames = [
            { id: '1', status: 'Jogando' }, // sem tags
            { id: '2', status: 'Jogando', tags: 'not-an-array' },
            { id: '3', status: 'Jogando', tags: ['hltb:main:abc', 'hltb:extras:NaN', 'hltb:100:-5h'] },
            { id: '4', status: 'Jogando', tags: ['hltb:main:-10h', 'hltb:extras:-20h'] },
            { id: '5', status: 'Platinado', tags: [null, 42, 'hltb:main:15h', 'hltb:extras:-5h', 'hltb:100:NaN'] },
        ]

        const stats = computeHLTBTimeStats(messyGames)

        expect(stats.gamesWithData).toBe(1)
        expect(stats.mainHours).toBe(15)
        expect(stats.extraHours).toBe(15)
        expect(stats.compHours).toBe(15)
        expect(stats.playedHours).toBe(15)
    })

    it('parseCardHLTBAndVisibleTags should parse HLTB case-insensitively and strip all internal tags from visibleTags', () => {
        const result = parseCardHLTBAndVisibleTags([
            'HLTB:Main:27H',
            'HLTB:Extra:41h',
            'HLTB:Comp:64h',
            'HLTB:Custom:99h',
            'Fisico',
            'Completo',
            'Genre:Action',
            'Sub:Metroidvania',
            'Time:30h',
        ])

        expect(result.hltb).toEqual({ main: 27, extras: 41, comp: 64 })
        expect(result.visibleTags).toEqual(['Fisico', 'Completo'])

        const resultStd = parseCardHLTBAndVisibleTags([
            'hltb:main:12h',
            'hltb:extras:20h',
            'hltb:100:35h',
            'Digital',
            null,
            42,
        ])
        expect(resultStd.hltb).toEqual({ main: 12, extras: 20, comp: 35 })
        expect(resultStd.visibleTags).toEqual(['Digital'])

        expect(parseCardHLTBAndVisibleTags(null)).toEqual({
            hltb: { main: 0, extras: 0, comp: 0 },
            visibleTags: [],
        })
    })
})
