/**
 * Utilitários puros da Game TV (identidade autoral GameVault e cálculo de velocidade do ticker).
 */

export const TV_CHANNELS = {
    MIX: { num: 'CH 101', label: 'VAULT MIX', icon: 'fa-shuffle', desc: 'Programação Variada 24h' },
    TRAILER: { num: 'CH 102', label: 'CINE VAULT', icon: 'fa-film', desc: 'Estreias & Trailers Oficiais' },
    GAMEPLAY: { num: 'CH 103', label: 'ARENA PLAY', icon: 'fa-gamepad', desc: 'Gameplay Puro Sem Comentários' },
    ANÁLISE: { num: 'CH 104', label: 'VAULT REVIEWS', icon: 'fa-brain', desc: 'Análises & Vereditos em PT-BR' },
    ARTWORK: { num: 'CH 105', label: 'MUSEU HD', icon: 'fa-palette', desc: 'Galeria Ken Burns & Lo-Fi Beats' },
    OST: { num: 'CH 106', label: 'VAULT OST', icon: 'fa-music', desc: 'Trilhas Sonoras & Temas Clássicos' },
}

export const FORBIDDEN_TV_BRANDS = [
    'twitch',
    'ign',
    'mtv',
    'playtv',
    'telecine',
    'espn',
    'cnn',
    'hbo',
    'netflix',
    'spotify',
    'bloomberg',
]

/**
 * Calcula a duração (em segundos) da animação do ticker VAULT NEWS para manter
 * velocidade constante confortável (~45 px/s) com piso mínimo de 35s.
 *
 * Como a faixa duplica o conteúdo e anima de 0% até -50%, um ciclo completo
 * percorre metade da largura total (uma passagem inteira de todas as mensagens).
 */
export const computeTickerDurationSeconds = (
    messages = [],
    {
        pxPerSecond = 45,
        charWidthPx = 9,
        gapPx = 55,
        minSeconds = 35,
        maxSeconds = 240,
        measuredTotalWidthPx = 0,
    } = {},
) => {
    const safeSpeed = Math.max(10, Number(pxPerSecond) || 45)
    let singlePassPx = 0

    if (Number(measuredTotalWidthPx) > 0) {
        singlePassPx = Number(measuredTotalWidthPx) / 2
    } else if (Array.isArray(messages) && messages.length > 0) {
        const totalChars = messages.reduce((acc, msg) => acc + String(msg || '').length, 0)
        singlePassPx = totalChars * charWidthPx + messages.length * gapPx
    }

    const rawSeconds = Math.round(singlePassPx / safeSpeed)
    return Math.min(maxSeconds, Math.max(minSeconds, rawSeconds))
}
