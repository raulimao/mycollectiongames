/**
 * Utilitários puros da Game TV (identidade autoral GameVault, velocidade do ticker,
 * canais de descoberta, deduplicação canônica anti-duplicata e motor de histórico com cursor).
 */

export const TV_CHANNELS = {
    MIX: { num: 'CH 101', label: 'VAULT MIX', icon: 'fa-shuffle', desc: 'Programação Variada 24h' },
    TRAILER: { num: 'CH 102', label: 'CINE VAULT', icon: 'fa-film', desc: 'Estreias & Trailers Oficiais' },
    GAMEPLAY: { num: 'CH 103', label: 'ARENA PLAY', icon: 'fa-gamepad', desc: 'Gameplay Puro Sem Comentários' },
    ANÁLISE: { num: 'CH 104', label: 'VAULT REVIEWS', icon: 'fa-brain', desc: 'Análises & Vereditos em PT-BR' },
    ARTWORK: { num: 'CH 105', label: 'MUSEU HD', icon: 'fa-palette', desc: 'Galeria Ken Burns & Lo-Fi Beats' },
    OST: { num: 'CH 106', label: 'VAULT OST', icon: 'fa-music', desc: 'Trilhas Sonoras & Temas Clássicos' },
}

export const DISCOVERY_CHANNELS = {
    DISCOVER_DNA: {
        num: 'CH 201',
        label: 'RADAR DNA',
        icon: 'fa-dna',
        desc: 'Descobertas Personalizadas pelo seu DNA Gamer',
        isDiscovery: true,
    },
    DISCOVER_NEW: {
        num: 'CH 202',
        label: 'ESTREIAS',
        icon: 'fa-rocket',
        desc: 'Lançamentos Recentes Fora da Coleção',
        isDiscovery: true,
    },
    DISCOVER_ELITE: {
        num: 'CH 203',
        label: 'ACLAMADOS 85+',
        icon: 'fa-award',
        desc: 'Obras-Primas Aclamadas pela Crítica',
        isDiscovery: true,
    },
    DISCOVER_INDIE: {
        num: 'CH 204',
        label: 'PÉROLAS INDIE',
        icon: 'fa-gem',
        desc: 'Destaques Independentes & Cults',
        isDiscovery: true,
    },
}

export const ALL_TV_CHANNELS = {
    ...TV_CHANNELS,
    ...DISCOVERY_CHANNELS,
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

const EDITION_SUFFIX_PATTERNS = [
    /\bgame\s+of\s+the\s+year\s+edition\b/gi,
    /\bgame\s+of\s+the\s+year\b/gi,
    /\bgoty\s+edition\b/gi,
    /\bgoty\b/gi,
    /\bdefinitive\s+edition\b/gi,
    /\bcomplete\s+edition\b/gi,
    /\bdeluxe\s+edition\b/gi,
    /\bdirector'?s\s+cut\b/gi,
    /\bremastered\b/gi,
    /\bhd\b/gi,
]

/**
 * Gera chave canônica de título para deduplicação anti-duplicata contra todas as listas do usuário.
 */
export const normalizeGameTitleKey = (title = '') => {
    let normalized = String(title || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()

    for (const pattern of EDITION_SUFFIX_PATTERNS) {
        normalized = normalized.replace(pattern, ' ')
    }

    return normalized.replace(/[^a-z0-9]/g, '')
}

/**
 * Filtra candidatos de descoberta removendo 100% dos jogos já presentes em qualquer status
 * da biblioteca do usuário, IDs rejeitados (recommender_ignored) e duplicatas entre candidatos.
 */
export const filterUndiscoveredGames = (candidates = [], userGames = [], ignoredIds = []) => {
    if (!Array.isArray(candidates) || candidates.length === 0) return []

    const ownedKeys = new Set()
    if (Array.isArray(userGames)) {
        for (const g of userGames) {
            const key = normalizeGameTitleKey(g?.title || g?.name || '')
            if (key) ownedKeys.add(key)
        }
    }

    const ignoredSet = new Set(
        Array.isArray(ignoredIds) ? ignoredIds.map((id) => String(id)) : [],
    )
    const seenCandidateKeys = new Set()
    const result = []

    for (const cand of candidates) {
        if (!cand) continue
        const rawId = cand.rawgId ?? cand.id
        if (rawId !== undefined && rawId !== null && ignoredSet.has(String(rawId))) continue

        const key = normalizeGameTitleKey(cand.name || cand.title || '')
        if (!key) continue
        if (ownedKeys.has(key) || seenCandidateKeys.has(key)) continue

        seenCandidateKeys.add(key)
        result.push(cand)
    }

    return result
}

export const MAX_TV_HISTORY_ITEMS = 50

const isSameHistoryEntry = (a, b) => {
    if (!a || !b) return false
    return (
        a.game?.title === b.game?.title &&
        a.format === b.format &&
        a.id === b.id &&
        a.url === b.url
    )
}

/**
 * Insere novo item no histórico com cursor real, truncando o "futuro" caso o usuário
 * esteja navegando no passado e mantendo o teto de MAX_TV_HISTORY_ITEMS (50).
 */
export const pushHistoryEntry = (historyState = { items: [], cursor: -1 }, entry, maxItems = MAX_TV_HISTORY_ITEMS) => {
    const items = Array.isArray(historyState?.items) ? historyState.items : []
    const cursor = typeof historyState?.cursor === 'number' ? historyState.cursor : items.length - 1
    if (!entry) return { items: [...items], cursor }

    const current = cursor >= 0 && cursor < items.length ? items[cursor] : null
    if (isSameHistoryEntry(current, entry)) {
        return { items: [...items], cursor }
    }

    const base = cursor >= 0 ? items.slice(0, cursor + 1) : []
    const nextItems = [...base, entry]
    const cap = Math.max(1, Number(maxItems) || MAX_TV_HISTORY_ITEMS)
    const trimmed = nextItems.length > cap ? nextItems.slice(nextItems.length - cap) : nextItems
    return {
        items: trimmed,
        cursor: trimmed.length - 1,
    }
}

export const stepHistoryBack = (historyState = { items: [], cursor: -1 }) => {
    const items = Array.isArray(historyState?.items) ? historyState.items : []
    const cursor = typeof historyState?.cursor === 'number' ? historyState.cursor : items.length - 1
    if (items.length === 0 || cursor <= 0) {
        return { entry: null, state: { items: [...items], cursor: Math.max(-1, cursor) } }
    }
    const nextCursor = cursor - 1
    return {
        entry: items[nextCursor],
        state: { items: [...items], cursor: nextCursor },
    }
}

export const stepHistoryForward = (historyState = { items: [], cursor: -1 }) => {
    const items = Array.isArray(historyState?.items) ? historyState.items : []
    const cursor = typeof historyState?.cursor === 'number' ? historyState.cursor : items.length - 1
    if (items.length === 0 || cursor < 0 || cursor >= items.length - 1) {
        return { entry: null, state: { items: [...items], cursor } }
    }
    const nextCursor = cursor + 1
    return {
        entry: items[nextCursor],
        state: { items: [...items], cursor: nextCursor },
    }
}
