import {
    TV_CHANNELS,
    FORBIDDEN_TV_BRANDS,
    computeTickerDurationSeconds,
} from '../../../../js/utils/tvHelpers.js'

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
})
