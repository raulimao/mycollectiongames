/**
 * Cálculo puro das 4 métricas públicas de horas HLTB a partir das tags dos jogos:
 * - mainHours (História Principal)
 * - extraHours (História + Extras)
 * - compHours (Completista 100%)
 * - playedHours (Horas Jogadas — apenas status de progresso/conclusão)
 */

export const PLAYED_STATUSES = ['Jogando', 'Zerado', 'Jogo Zerado', 'Platinado']

const parsePositiveHours = (rawValue) => {
    const clean = String(rawValue || '')
        .replace(/h$/i, '')
        .trim()
    const num = parseFloat(clean)
    return Number.isFinite(num) && num > 0 ? num : 0
}

export function computeHLTBTimeStats(games = []) {
    if (!Array.isArray(games) || games.length === 0) {
        return {
            gamesWithData: 0,
            mainHours: 0,
            extraHours: 0,
            compHours: 0,
            playedHours: 0,
        }
    }

    let totalMain = 0
    let totalExtras = 0
    let totalComp = 0
    let playedHours = 0
    let gamesWithData = 0

    for (const game of games) {
        if (!game || !Array.isArray(game.tags)) continue

        let main = 0
        let extras = 0
        let comp = 0

        for (const tag of game.tags) {
            if (typeof tag !== 'string') continue
            const low = tag.trim().toLowerCase()
            if (low.startsWith('hltb:main:')) {
                main = parsePositiveHours(low.slice('hltb:main:'.length))
            } else if (low.startsWith('hltb:extras:')) {
                extras = parsePositiveHours(low.slice('hltb:extras:'.length))
            } else if (low.startsWith('hltb:extra:')) {
                extras = parsePositiveHours(low.slice('hltb:extra:'.length))
            } else if (low.startsWith('hltb:100:')) {
                comp = parsePositiveHours(low.slice('hltb:100:'.length))
            } else if (low.startsWith('hltb:comp:')) {
                comp = parsePositiveHours(low.slice('hltb:comp:'.length))
            }
        }

        if (main > 0) {
            gamesWithData++
            totalMain += main
            const effectiveExtras = extras > 0 ? extras : main
            totalExtras += effectiveExtras
            totalComp += comp > 0 ? comp : effectiveExtras

            if (PLAYED_STATUSES.includes(game.status)) {
                playedHours += main
            }
        }
    }

    return {
        gamesWithData,
        mainHours: Math.round(totalMain),
        extraHours: Math.round(totalExtras),
        compHours: Math.round(totalComp),
        playedHours: Math.round(playedHours),
    }
}
