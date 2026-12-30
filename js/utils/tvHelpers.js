/**
 * Utilitários puros da Game TV (identidade autoral GameVault, velocidade do ticker,
 * canais de descoberta, deduplicação canônica anti-duplicata e motor de histórico com cursor).
 */

export const TV_CHANNELS = {
    MIX: { num: 'CH 101', label: 'VAULT MIX', desc: 'Programação Variada 24h' },
    TRAILER: { num: 'CH 102', label: 'CINE VAULT', desc: 'Estreias & Trailers Oficiais' },
    GAMEPLAY: { num: 'CH 103', label: 'ARENA PLAY', desc: 'Gameplay Puro Sem Comentários' },
    ANÁLISE: { num: 'CH 104', label: 'VAULT REVIEWS', desc: 'Análises & Vereditos em PT-BR' },
    ARTWORK: { num: 'CH 105', label: 'MUSEU HD', desc: 'Galeria Ken Burns & Lo-Fi Beats' },
    OST: { num: 'CH 106', label: 'VAULT OST', desc: 'Trilhas Sonoras & Temas Clássicos' },
}

export const DISCOVERY_CHANNELS = {
    DISCOVER_DNA: {
        num: 'CH 201',
        label: 'RADAR DNA',
        desc: 'Descobertas Personalizadas pelo seu DNA Gamer',
        isDiscovery: true,
    },
    DISCOVER_NEW: {
        num: 'CH 202',
        label: 'ESTREIAS',
        desc: 'Lançamentos Recentes Fora da Coleção',
        isDiscovery: true,
    },
    DISCOVER_ELITE: {
        num: 'CH 203',
        label: 'ACLAMADOS 85+',
        desc: 'Obras-Primas Aclamadas pela Crítica',
        isDiscovery: true,
    },
    DISCOVER_INDIE: {
        num: 'CH 204',
        label: 'PÉROLAS INDIE',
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

const KNOWN_FRANCHISE_PREFIXES = [
    'the legend of zelda',
    'assassins creed',
    'final fantasy',
    'grand theft auto',
    'resident evil',
    'metal gear',
    'dark souls',
    'super mario',
    'mario kart',
    'monster hunter',
    'call of duty',
    'red dead',
    'god of war',
    'the elder scrolls',
    'elder scrolls',
    'street fighter',
    'mortal kombat',
    'dragon quest',
    'fire emblem',
    'kingdom hearts',
    'tomb raider',
    'far cry',
    'mega man',
    'hollow knight',
    'metroid',
    'persona',
    'pokemon',
    'witcher',
    'xenoblade',
    'splatoon',
    'borderlands',
    'bioshock',
    'castlevania',
    'diablo',
    'fallout',
    'kirby',
    'yakuza',
    'sonic',
    'forza',
    'halo',
    'hades',
]

const BASE_WORK_TRAILING_SUFFIX_PATTERNS = [
    /\s*\((?:19|20)\d{2}\)\s*$/i,
    /[\s:\-–—/|]+(?:the\s+complete\s+story|game\s+of\s+the\s+year\s+edition|game\s+of\s+the\s+year|definitive\s+edition|complete\s+edition|ultimate\s+edition|anniversary\s+edition|deluxe\s+edition|switch\s+edition|director['’]?s\s+cut|directors\s+cut|next[\s-]gen|remastered|remake|definitive|complete|ultimate|anniversary|deluxe|goty|royal|golden|reload|vengeance|portable|fes|hd|dx|3d)\s*$/i,
]

/**
 * Extrai chave canônica de franquia para evitar sequências consecutivas da mesma série.
 */
export const extractFranchiseKey = (title = '') => {
    const cleaned = String(title || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/['’`]/g, '')
        .replace(/[^a-z0-9:\-\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()

    if (!cleaned) return ''

    for (const prefix of KNOWN_FRANCHISE_PREFIXES) {
        if (cleaned === prefix || cleaned.startsWith(`${prefix} `) || cleaned.startsWith(`${prefix}:`)) {
            return prefix
        }
    }

    const head = cleaned.split(/[:\-–—]/)[0].trim()
    const words = head
        .replace(/\b(ii|iii|iv|v|vi|vii|viii|ix|x|\d+)\b/g, '')
        .trim()
        .split(/\s+/)
        .filter(Boolean)

    return words.slice(0, 2).join(' ')
}

/**
 * Normaliza o título para chave de obra-base removendo anos entre parênteses no final
 * e sufixos canônicos de remake/edição/relançamento sem afetar spin-offs ou sequências.
 */
export const normalizeBaseWorkKey = (title = '') => {
    let normalized = String(title || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[’‘]/g, "'")
        .toLowerCase()
        .trim()

    let changed = true
    let guard = 0
    while (changed && guard < 6) {
        changed = false
        guard += 1
        for (const pattern of BASE_WORK_TRAILING_SUFFIX_PATTERNS) {
            const next = normalized.replace(pattern, '').trim()
            if (next && next !== normalized) {
                normalized = next
                changed = true
            }
        }
    }

    return normalized.replace(/[^a-z0-9]/g, '')
}

/**
 * Filtra candidatos de descoberta removendo 100% dos jogos já presentes em qualquer status
 * da biblioteca do usuário (por título canônico e obra-base anti-remake), IDs rejeitados e duplicatas.
 */
export const filterUndiscoveredGames = (candidates = [], userGames = [], ignoredIds = []) => {
    if (!Array.isArray(candidates) || candidates.length === 0) return []

    const ownedKeys = new Set()
    const ownedBaseKeys = new Set()
    if (Array.isArray(userGames)) {
        for (const g of userGames) {
            const rawTitle = g?.title || g?.name || ''
            const key = normalizeGameTitleKey(rawTitle)
            const baseKey = normalizeBaseWorkKey(rawTitle)
            if (key) ownedKeys.add(key)
            if (baseKey) ownedBaseKeys.add(baseKey)
        }
    }

    const ignoredSet = new Set(
        Array.isArray(ignoredIds) ? ignoredIds.map((id) => String(id)) : [],
    )
    const seenCandidateKeys = new Set()
    const seenBaseKeys = new Set()
    const result = []

    for (const cand of candidates) {
        if (!cand) continue
        const rawId = cand.rawgId ?? cand.id
        if (rawId !== undefined && rawId !== null && ignoredSet.has(String(rawId))) continue

        const rawTitle = cand.name || cand.title || ''
        const key = normalizeGameTitleKey(rawTitle)
        const baseKey = normalizeBaseWorkKey(rawTitle)
        if (!key) continue
        if (
            ownedKeys.has(key) ||
            (baseKey && ownedBaseKeys.has(baseKey)) ||
            seenCandidateKeys.has(key) ||
            (baseKey && seenBaseKeys.has(baseKey))
        ) {
            continue
        }

        seenCandidateKeys.add(key)
        if (baseKey) seenBaseKeys.add(baseKey)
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

/**
 * Monta a fila "A Seguir" (Up Next) com 4 a 6 jogos distintos do pool atual,
 * priorizando Shuffle Bag / frescor multi-sessão / anti-franquia e excluindo o jogo em reprodução.
 */
export const buildUpNextQueue = (
    pool = [],
    currentGame = null,
    {
        recentTitles = [],
        cooldownStore = null,
        shuffleBag = null,
        nowSec = Math.floor(Date.now() / 1000),
        rng = Math.random,
        limit = 5,
    } = {},
) => {
    if (!Array.isArray(pool) || pool.length === 0) return []
    const safeLimit = Math.max(1, Math.min(8, Number(limit) || 5))
    const currentKey = currentGame?.title ? normalizeGameTitleKey(currentGame.title) : ''
    const currentFranchise = currentGame?.title ? extractFranchiseKey(currentGame.title) : ''
    const sessionRecentKeys = Array.isArray(recentTitles)
        ? recentTitles.map((t) => normalizeGameTitleKey(t)).filter(Boolean)
        : []

    if (Array.isArray(shuffleBag) && shuffleBag.length > 0) {
        const poolByKey = new Map()
        for (const g of pool) {
            const k = normalizeGameTitleKey(g?.title || '')
            if (k && !poolByKey.has(k)) poolByKey.set(k, g)
        }
        const fromBag = []
        const seenBag = new Set()
        for (const g of shuffleBag) {
            const k = normalizeGameTitleKey(g?.title || '')
            if (!k || k === currentKey || seenBag.has(k) || !poolByKey.has(k)) continue
            seenBag.add(k)
            fromBag.push(poolByKey.get(k))
            if (fromBag.length >= safeLimit) return fromBag
        }
        if (fromBag.length > 0) {
            const rest = rankPoolWithCooldownAndAntiFranchise(pool, {
                cooldownStore,
                sessionRecentKeys,
                currentTitleKey: currentKey,
                currentFranchiseKey: currentFranchise,
                nowSec,
                rng,
                includeCurrentAtEnd: false,
            }).filter((g) => !seenBag.has(normalizeGameTitleKey(g.title)))
            return [...fromBag, ...rest].slice(0, safeLimit)
        }
    }

    const ranked = rankPoolWithCooldownAndAntiFranchise(pool, {
        cooldownStore,
        sessionRecentKeys,
        currentTitleKey: currentKey,
        currentFranchiseKey: currentFranchise,
        nowSec,
        rng,
        includeCurrentAtEnd: false,
    })

    return ranked.slice(0, safeLimit)
}

/**
 * Distribui jogos distintos entre todos os canais do EPG evitando repetir o mesmo jogo
 * em vários canais simultaneamente, respeitando frescor multi-sessão, LRU e anti-franquia.
 */
export const buildDiverseEPGSchedule = (
    channels = TV_CHANNELS,
    pool = [],
    {
        activeChannel = 'MIX',
        activeGame = null,
        recentTitles = [],
        existingSchedule = {},
        cooldownStore = null,
        shuffleBag = null,
        nowSec = Math.floor(Date.now() / 1000),
        rng = Math.random,
    } = {},
) => {
    const channelKeys = Object.keys(channels || {})
    if (channelKeys.length === 0 || !Array.isArray(pool) || pool.length === 0) return {}

    const poolByKey = new Map()
    for (const g of pool) {
        if (!g?.title) continue
        const key = normalizeGameTitleKey(g.title)
        if (!key || poolByKey.has(key)) continue
        poolByKey.set(key, g)
    }
    if (poolByKey.size === 0) return {}

    const recentKeys = Array.isArray(recentTitles)
        ? recentTitles.map((t) => normalizeGameTitleKey(t)).filter(Boolean)
        : []
    const recentSet = new Set(recentKeys)
    const activeTitleKey = activeGame?.title ? normalizeGameTitleKey(activeGame.title) : ''
    const activeFranchise = activeGame?.title ? extractFranchiseKey(activeGame.title) : ''

    const ranked = rankPoolWithCooldownAndAntiFranchise(pool, {
        cooldownStore,
        sessionRecentKeys: recentKeys,
        currentTitleKey: activeTitleKey,
        currentFranchiseKey: activeFranchise,
        nowSec,
        rng,
        includeCurrentAtEnd: true,
    })

    let orderedPool = ranked
    if (Array.isArray(shuffleBag) && shuffleBag.length > 0) {
        const bagKeys = new Set()
        const bagValid = []
        for (const g of shuffleBag) {
            const k = normalizeGameTitleKey(g?.title || '')
            if (!k || bagKeys.has(k) || !poolByKey.has(k)) continue
            bagKeys.add(k)
            bagValid.push(poolByKey.get(k))
        }
        orderedPool = [...bagValid, ...ranked.filter((g) => !bagKeys.has(normalizeGameTitleKey(g.title)))]
    }
    if (orderedPool.length === 0) return {}

    const isFreshCandidate = (titleKey) => {
        if (!titleKey || recentSet.has(titleKey)) return false
        if (!cooldownStore) return true
        return getGameCooldownStatus(cooldownStore, titleKey, nowSec).status === 'fresh'
    }

    const usedNowKeys = new Set()
    const schedule = {}

    if (activeChannel && channelKeys.includes(activeChannel) && activeGame?.title) {
        usedNowKeys.add(activeTitleKey)
    }

    const pickDistinct = (excludeKeys, avoidFranchise = '') => {
        if (avoidFranchise) {
            const diffFranchise = orderedPool.find((g) => {
                const k = normalizeGameTitleKey(g.title)
                return !excludeKeys.has(k) && extractFranchiseKey(g.title) !== avoidFranchise
            })
            if (diffFranchise) return diffFranchise
        }
        const candidate = orderedPool.find((g) => !excludeKeys.has(normalizeGameTitleKey(g.title)))
        return candidate || orderedPool[0]
    }

    // 1. Atribui nowGame distinto para cada canal (reaproveita apenas se ainda fresco e distinto)
    for (const chKey of channelKeys) {
        if (chKey === activeChannel && activeGame?.title) {
            schedule[chKey] = { nowGame: activeGame, nextGame: null }
            continue
        }

        const prevNow = existingSchedule?.[chKey]?.nowGame
        const prevNowKey = prevNow?.title ? normalizeGameTitleKey(prevNow.title) : ''
        const canReusePrev =
            prevNow &&
            prevNowKey &&
            poolByKey.has(prevNowKey) &&
            !usedNowKeys.has(prevNowKey) &&
            isFreshCandidate(prevNowKey)

        const chosenNow = canReusePrev ? prevNow : pickDistinct(usedNowKeys, activeFranchise)
        usedNowKeys.add(normalizeGameTitleKey(chosenNow.title))
        schedule[chKey] = { nowGame: chosenNow, nextGame: null }
    }

    // 2. Atribui nextGame distinto do nowGame (priorizando anti-franquia e ordem fresca/LRU)
    const usedNextKeys = new Set()
    for (const chKey of channelKeys) {
        const nowGame = schedule[chKey].nowGame
        const nowKey = normalizeGameTitleKey(nowGame.title)
        const nowFranchise = extractFranchiseKey(nowGame.title)
        const prevNext = existingSchedule?.[chKey]?.nextGame
        const prevNextKey = prevNext?.title ? normalizeGameTitleKey(prevNext.title) : ''

        if (
            prevNext &&
            prevNextKey &&
            poolByKey.has(prevNextKey) &&
            prevNextKey !== nowKey &&
            !usedNextKeys.has(prevNextKey) &&
            isFreshCandidate(prevNextKey) &&
            (!nowFranchise || extractFranchiseKey(prevNext.title) !== nowFranchise)
        ) {
            schedule[chKey].nextGame = prevNext
            usedNextKeys.add(prevNextKey)
            continue
        }

        const excludeBoth = new Set([nowKey, ...usedNextKeys])
        let chosenNext = pickDistinct(excludeBoth, nowFranchise)
        if (!chosenNext || normalizeGameTitleKey(chosenNext.title) === nowKey) {
            chosenNext =
                orderedPool.find((g) => normalizeGameTitleKey(g.title) !== nowKey) || schedule[chKey].nowGame
        }
        usedNextKeys.add(normalizeGameTitleKey(chosenNext.title))
        schedule[chKey].nextGame = chosenNext
    }

    return schedule
}

/**
 * Detecta reinício silencioso de reprodução apenas em vídeos curtos (<= 180s,
 * como YouTube Shorts que entram em loop sem disparar YT.PlayerState.ENDED).
 * Vídeos longos (> 180s) NUNCA disparam wraparound automático.
 */
export const detectPlaybackLoopWrap = ({
    prevTime = 0,
    currentTime = 0,
    duration = 0,
    manualSeekAt = 0,
    now = Date.now(),
} = {}) => {
    const dur = Number(duration)
    const prev = Number(prevTime)
    const curr = Number(currentTime)
    if (!Number.isFinite(dur) || dur < 5 || dur > 180 || !Number.isFinite(prev) || !Number.isFinite(curr)) {
        return false
    }

    if (Number(manualSeekAt) > 0 && Number(now) - Number(manualSeekAt) <= 2500) {
        return false
    }

    const nearEndThreshold = Math.max(dur - 3.0, dur * 0.85)
    return prev >= nearEndThreshold && curr <= 2.0 && curr < prev - 1.0
}

const formatIsoYmd = (dateObj) => dateObj.toISOString().slice(0, 10)

const shiftDateDays = (dateObj, days) => new Date(dateObj.getTime() - days * 24 * 60 * 60 * 1000)

/**
 * Monta os 3 níveis progressivos de busca para CH 202 · ESTREIAS:
 * 1) 12m + metacritic>=75, 2) 18m sem trava de metacritic, 3) 24m por rating sem trava.
 */
export const buildRecentReleasesCascadeParams = (referenceDate = new Date(), page = 1) => {
    const ref = referenceDate instanceof Date && !Number.isNaN(referenceDate.getTime()) ? referenceDate : new Date()
    const safePage = Math.max(1, Math.min(5, Math.floor(Number(page) || 1)))
    const endStr = formatIsoYmd(ref)
    return [
        {
            level: 1,
            label: 'strict',
            params: {
                dates: `${formatIsoYmd(shiftDateDays(ref, 365))},${endStr}`,
                ordering: '-added',
                metacritic: '75,100',
                page_size: 40,
                page: safePage,
            },
        },
        {
            level: 2,
            label: 'relaxed',
            params: {
                dates: `${formatIsoYmd(shiftDateDays(ref, 545))},${endStr}`,
                ordering: '-added',
                page_size: 40,
                page: safePage,
            },
        },
        {
            level: 3,
            label: 'guarantee',
            params: {
                dates: `${formatIsoYmd(shiftDateDays(ref, 730))},${endStr}`,
                ordering: '-rating',
                page_size: 40,
                page: safePage,
            },
        },
    ]
}

/**
 * Filtro client-side de qualidade para níveis relaxados de CH 202 (evita shovelware sem capa/avaliação).
 */
export const filterQualityRecentCandidates = (candidates = []) => {
    if (!Array.isArray(candidates)) return []
    return candidates.filter((item) => {
        if (!item) return false
        const img = String(item.background_image || item.image_url || '').trim()
        if (!img) return false
        const added = Number(item.added) || 0
        const rating = Number(item.rating) || 0
        const metacritic = Number(item.metacritic) || 0
        return added >= 20 || rating >= 3.0 || metacritic >= 65
    })
}

export const GALLERY_KEN_BURNS_PRESETS = ['ken-zoom-in', 'ken-pan-right', 'ken-pan-left', 'ken-zoom-out']
const MAX_GALLERY_SLIDES = 8
const DEFAULT_GALLERY_SLIDE_SEC = 8
const MIN_GALLERY_TOTAL_SEC = 48

const isAllowedGalleryImageUrl = (raw) => {
    const clean = String(raw || '').trim()
    if (!clean) return false
    return /^https?:\/\//i.test(clean) || /^data:image\//i.test(clean)
}

/**
 * Constrói lista cinematográfica de slides da Galeria HD:
 * deduplica, limita a 8 imagens, aplica presets Ken Burns distintos (3 enquadramentos
 * se houver só 1 imagem) e garante duração total mínima de 48s.
 */
export const buildGallerySlides = (rawUrls = [], gameTitle = '') => {
    const uniqueUrls = []
    const seen = new Set()
    if (Array.isArray(rawUrls)) {
        for (const item of rawUrls) {
            const url = typeof item === 'string' ? item.trim() : String(item?.image || item?.url || '').trim()
            if (!isAllowedGalleryImageUrl(url) || seen.has(url)) continue
            seen.add(url)
            uniqueUrls.push(url)
            if (uniqueUrls.length >= MAX_GALLERY_SLIDES) break
        }
    }

    let slides
    if (uniqueUrls.length === 1) {
        const onlyUrl = uniqueUrls[0]
        slides = ['ken-zoom-in', 'ken-pan-right', 'ken-zoom-out'].map((preset, idx) => ({
            url: onlyUrl,
            preset,
            index: idx,
            alt: `${gameTitle || 'Jogo'} — Enquadramento ${idx + 1}`,
        }))
    } else {
        slides = uniqueUrls.map((url, idx) => ({
            url,
            preset: GALLERY_KEN_BURNS_PRESETS[idx % GALLERY_KEN_BURNS_PRESETS.length],
            index: idx,
            alt: `${gameTitle || 'Jogo'} — Foto ${idx + 1}`,
        }))
    }

    const slideDurationSec = DEFAULT_GALLERY_SLIDE_SEC
    const totalDurationSec = Math.max(MIN_GALLERY_TOTAL_SEC, slides.length * slideDurationSec)
    return {
        slides,
        slideDurationSec,
        totalDurationSec,
        gameTitle: String(gameTitle || ''),
    }
}

/**
 * Calcula o índice do slide ativo da Galeria HD para qualquer segundo decorrido.
 */
export const resolveGallerySlideAtTime = (elapsedSec = 0, slideCount = 1, slideDurationSec = DEFAULT_GALLERY_SLIDE_SEC) => {
    const count = Math.max(0, Number(slideCount) || 0)
    const step = Number(slideDurationSec) || DEFAULT_GALLERY_SLIDE_SEC
    if (count <= 1 || step <= 0) return 0
    const safeElapsed = Math.max(0, Number(elapsedSec) || 0)
    return Math.floor(safeElapsed / step) % count
}

/**
 * Cria sessão imutável de playlist sequencial de vídeos para um único jogo em +Vídeos.
 * Deduplica `videoIds` preservando ordem e retorna null caso não haja IDs válidos.
 */
export const createVideoPlaylistSession = ({
    game = null,
    format = 'TRAILER',
    videoIds = [],
    startIndex = 0,
    isDiscovery = false,
} = {}) => {
    if (!Array.isArray(videoIds) || videoIds.length === 0) return null
    const uniqueIds = []
    const seen = new Set()
    for (const raw of videoIds) {
        const clean = typeof raw === 'string' ? raw.trim() : ''
        if (!clean || seen.has(clean)) continue
        seen.add(clean)
        uniqueIds.push(clean)
    }
    if (uniqueIds.length === 0) return null

    const rawStart = Number.isFinite(Number(startIndex)) ? Math.floor(Number(startIndex)) : 0
    const clampedIndex = Math.max(0, Math.min(uniqueIds.length - 1, rawStart))
    return {
        game,
        format: String(format || 'TRAILER'),
        videoIds: uniqueIds,
        index: clampedIndex,
        failedIds: [],
        isDiscovery: Boolean(isDiscovery),
    }
}

/**
 * Avança (+1) ou retrocede (-1) sequencialmente na mesma playlist sem trocar de jogo,
 * fazendo wrap suave e pulando IDs marcados em `failedIds`. Retorna null se todos falharam.
 */
export const stepVideoPlaylist = (session, direction = 1) => {
    if (!session || !Array.isArray(session.videoIds) || session.videoIds.length === 0) return null
    const total = session.videoIds.length
    const failedSet = new Set(Array.isArray(session.failedIds) ? session.failedIds : [])
    if (failedSet.size >= total) return null

    const step = Number(direction) < 0 ? -1 : 1
    const baseIndex = Math.max(0, Math.min(total - 1, Number(session.index) || 0))

    for (let offset = 1; offset <= total; offset++) {
        const candidateIndex = (((baseIndex + step * offset) % total) + total) % total
        const candidateId = session.videoIds[candidateIndex]
        if (!failedSet.has(candidateId)) {
            return {
                ...session,
                videoIds: [...session.videoIds],
                failedIds: [...failedSet],
                index: candidateIndex,
            }
        }
    }
    return null
}

/**
 * Marca um `videoId` com falha de embed de forma imutável e resolve o próximo vídeo válido.
 * Retorna null quando toda a playlist foi exaurida por erros.
 */
export const markPlaylistVideoFailed = (session, videoId) => {
    if (!session || !Array.isArray(session.videoIds) || session.videoIds.length === 0) return null
    const failedSet = new Set(Array.isArray(session.failedIds) ? session.failedIds : [])
    if (videoId) failedSet.add(String(videoId))

    const updated = {
        ...session,
        videoIds: [...session.videoIds],
        failedIds: [...failedSet],
    }
    return stepVideoPlaylist(updated, 1)
}

export const DISCOVERY_FORMAT_FILTERS = [
    { key: 'mix', label: 'Mix', canonicalFormat: null },
    { key: 'review', label: 'Análises PT-BR', canonicalFormat: 'ANÁLISE' },
    { key: 'gameplay', label: 'Gameplay', canonicalFormat: 'GAMEPLAY' },
    { key: 'trailer', label: 'Trailers', canonicalFormat: 'TRAILER' },
]

const DISCOVERY_FORMAT_MAP = new Map(DISCOVERY_FORMAT_FILTERS.map((f) => [f.key, f]))

export const normalizeDiscoveryFormatFilter = (key) => {
    const clean = String(key || '').trim().toLowerCase()
    return DISCOVERY_FORMAT_MAP.has(clean) ? clean : 'mix'
}

export const resolveDiscoveryForcedFormat = (filterKey) => {
    const normalized = normalizeDiscoveryFormatFilter(filterKey)
    return DISCOVERY_FORMAT_MAP.get(normalized)?.canonicalFormat ?? null
}

const normalizeSearchText = (value = '') =>
    String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim()

/**
 * Busca rápida de jogos da coleção dentro da Game TV (case/accent-insensitive).
 * Prioriza match exato -> prefixo de título -> substring de título -> plataforma.
 */
export const filterTVGamesByQuery = (games = [], query = '', maxResults = 12) => {
    if (!Array.isArray(games) || games.length === 0) return []
    const needle = normalizeSearchText(query)
    if (!needle) return []
    const limit = Math.max(1, Math.min(50, Number(maxResults) || 12))

    const scored = []
    for (let i = 0; i < games.length; i += 1) {
        const game = games[i]
        if (!game) continue
        const titleNorm = normalizeSearchText(game.title || game.name || '')
        const platNorm = normalizeSearchText(game.platform || '')
        if (!titleNorm && !platNorm) continue

        let score
        if (titleNorm === needle) score = 400
        else if (titleNorm.startsWith(needle)) score = 300
        else if (titleNorm.includes(needle)) score = 200
        else if (platNorm.includes(needle)) score = 100
        else continue

        scored.push({ game, score, idx: i })
    }

    scored.sort((a, b) => b.score - a.score || a.idx - b.idx)
    return scored.slice(0, limit).map((item) => item.game)
}

/**
 * Determina se o HUD Cinema (topbar + OSD inferior) pode ser ocultado após 3s de inatividade.
 */
export const shouldAutoHideTVHud = ({
    isPlaying = false,
    isPaused = false,
    isDrawerOpen = false,
    isRadioMode = false,
    isPipMode = false,
    isPointerOverControls = false,
    isSearchFocused = false,
} = {}) =>
    Boolean(isPlaying) &&
    !isPaused &&
    !isDrawerOpen &&
    !isRadioMode &&
    !isPipMode &&
    !isPointerOverControls &&
    !isSearchFocused

const RADIO_FORMAT_LABELS = {
    TRAILER: 'Trailer',
    GAMEPLAY: 'Gameplay',
    ANÁLISE: 'Análise PT-BR',
    OST: 'Trilha OST',
    ARTWORK: 'Galeria HD',
}

/**
 * Monta modelo seguro para exibição no Modo Rádio / Ouvir (`.is-radio-mode`).
 */
export const buildRadioModeDisplayModel = (currentResult = null, channelMeta = null) => {
    const ch = channelMeta || TV_CHANNELS.MIX
    const channelLabel = `${ch.num || 'CH 101'} • ${ch.label || 'VAULT MIX'}`

    if (!currentResult || !currentResult.game) {
        return {
            title: 'Sintonizando acervo...',
            subtitle: ch.desc || 'Programação GameVault',
            channelLabel,
            formatLabel: '',
            coverUrl: '',
            platform: '',
            metacritic: null,
            isDiscovery: Boolean(ch.isDiscovery),
        }
    }

    const game = currentResult.game
    const formatKey = String(currentResult.format || '').toUpperCase()
    const formatLabel = RADIO_FORMAT_LABELS[formatKey] || currentResult.format || ''
    const platform = String(game.targetPlatform || game.platform || '').trim()
    const subtitleParts = [platform, formatLabel].filter(Boolean)
    const rawCover = String(currentResult.slides?.[0]?.url || game.image_url || '').trim()
    const coverUrl = /^https?:\/\//i.test(rawCover) || /^data:image\//i.test(rawCover) ? rawCover : ''
    const mc = Number(game.metacritic)

    return {
        title: String(game.title || game.name || 'Sem título').trim(),
        subtitle: subtitleParts.join(' · ') || channelLabel,
        channelLabel,
        formatLabel,
        coverUrl,
        platform,
        metacritic: Number.isFinite(mc) && mc > 0 ? Math.round(mc) : null,
        isDiscovery: Boolean(currentResult.isDiscovery || game.isDiscovery),
    }
}

export const TV_FAVORITES_STORAGE_KEY = 'gv_tv_favorites_v1'
export const TV_HISTORY_STORAGE_KEY = 'gv_tv_history_v1'
export const MAX_TV_FAVORITES_ITEMS = 60
export const MAX_PERSISTED_HISTORY_ITEMS = 30

export const TV_MARATHON_MOODS = Object.freeze([
    Object.freeze({ key: 'relax', label: 'Relax & OST', channel: 'OST', scope: 'ALL', radioSuggested: true }),
    Object.freeze({ key: 'reviews', label: 'Reviews', channel: 'ANÁLISE', scope: 'ALL', radioSuggested: false }),
    Object.freeze({ key: 'gameplay', label: 'Gameplay', channel: 'GAMEPLAY', scope: 'ALL', radioSuggested: false }),
    Object.freeze({ key: 'backlog', label: 'Backlog', channel: 'MIX', scope: 'BACKLOG', radioSuggested: false }),
    Object.freeze({ key: 'favorites', label: 'Favoritos', channel: null, scope: null, isFavorites: true }),
])

const extractGenresFromGame = (game) => {
    const out = []
    if (Array.isArray(game?.tags)) {
        game.tags.forEach((rawTag) => {
            const tag = String(rawTag || '').trim()
            if (/^genre:/i.test(tag)) {
                const clean = tag.slice(6).trim()
                if (clean) out.push(clean)
            }
        })
    }
    if (Array.isArray(game?.genres)) {
        game.genres.forEach((g) => {
            const name = typeof g === 'string' ? g.trim() : String(g?.name || '').trim()
            if (name) out.push(name)
        })
    }
    return out
}

export const extractTVFilterDimensions = (games = []) => {
    if (!Array.isArray(games) || games.length === 0) return { platforms: [], genres: [] }
    const platSet = new Set()
    const genreSet = new Set()
    for (const g of games) {
        if (!g) continue
        const plat = String(g.platform || '').trim()
        if (plat) platSet.add(plat)
        for (const genre of extractGenresFromGame(g)) {
            genreSet.add(genre)
        }
    }
    return {
        platforms: Array.from(platSet).sort((a, b) => a.localeCompare(b, 'pt-BR')),
        genres: Array.from(genreSet).sort((a, b) => a.localeCompare(b, 'pt-BR')),
    }
}

export const filterTVPoolByDimensions = (
    games = [],
    { scope = 'ALL', platform = 'all', genre = 'all', allowEmpty = false } = {},
) => {
    if (!Array.isArray(games) || games.length === 0) return []
    const notSold = games.filter((g) => g && g.status !== 'Vendido')
    const basePool = notSold.length > 0 ? notSold : games.filter(Boolean)
    if (basePool.length === 0) return []

    const normScope = String(scope || 'ALL').toUpperCase()
    let scoped = basePool
    if (normScope === 'BACKLOG') {
        scoped = basePool.filter((g) => ['Backlog', 'Jogando', 'Coleção'].includes(g.status))
    } else if (normScope === 'WISHLIST') {
        scoped = games.filter((g) => g && g.status === 'Desejado')
    } else if (normScope === 'ELITE') {
        scoped = basePool.filter(
            (g) => ['Platinado', 'Jogo Zerado', 'Zerado'].includes(g.status) || Number(g.metacritic) >= 85,
        )
    }
    if (scoped.length === 0 && !allowEmpty) scoped = basePool

    const platNeedle = normalizeSearchText(platform)
    const genreNeedle = normalizeSearchText(genre)
    const hasPlatformFilter = Boolean(platNeedle && platNeedle !== 'all')
    const hasGenreFilter = Boolean(genreNeedle && genreNeedle !== 'all')

    let narrowed = scoped
    if (hasPlatformFilter) {
        narrowed = narrowed.filter((g) => normalizeSearchText(g.platform) === platNeedle)
    }
    if (hasGenreFilter) {
        narrowed = narrowed.filter((g) =>
            extractGenresFromGame(g).some((gen) => normalizeSearchText(gen) === genreNeedle),
        )
    }

    if (narrowed.length > 0 || allowEmpty) return narrowed
    return scoped.length > 0 ? scoped : basePool
}

export const searchTVGuide = (
    query = '',
    { games = [], channels = TV_CHANNELS, discoveryChannels = DISCOVERY_CHANNELS, maxGames = 10 } = {},
) => {
    const needle = normalizeSearchText(query)
    if (!needle) return { channels: [], games: [] }

    const allCh = [
        ...Object.entries(channels || {}).map(([key, meta]) => ({ key, ...meta, isDiscovery: false })),
        ...Object.entries(discoveryChannels || {}).map(([key, meta]) => ({ key, ...meta, isDiscovery: true })),
    ]

    const matchedChannels = allCh.filter((ch) => {
        const hay = normalizeSearchText(`${ch.key} ${ch.num} ${ch.label} ${ch.desc}`)
        return hay.includes(needle)
    })

    const matchedGames = filterTVGamesByQuery(games, query, maxGames)
    return { channels: matchedChannels, games: matchedGames }
}

const sanitizeFavoriteUrl = (url) => {
    const s = String(url || '').trim()
    return /^(https?:\/\/|data:image\/)/i.test(s) ? s : ''
}

export const buildTVFavoriteKey = (item = {}) => {
    const vid = String(item?.videoId || '').trim()
    if (vid) return `video:${vid}`
    const titleKey = normalizeGameTitleKey(item?.gameTitle || item?.title || '')
    return titleKey ? `game:${titleKey}` : ''
}

export const normalizeTVFavorites = (raw = []) => {
    if (!Array.isArray(raw)) return []
    const out = []
    const seen = new Set()
    for (const entry of raw) {
        if (!entry || typeof entry !== 'object') continue
        const key = String(entry.key || '').trim() || buildTVFavoriteKey(entry)
        if (!key || seen.has(key)) continue
        seen.add(key)
        out.push({
            key,
            videoId: String(entry.videoId || '').trim(),
            gameTitle: String(entry.gameTitle || entry.title || 'GameVault').slice(0, 140),
            videoTitle: String(entry.videoTitle || '').slice(0, 140),
            channel: String(entry.channel || '').slice(0, 60),
            duration: String(entry.duration || '').slice(0, 16),
            format: String(entry.format || 'TRAILER').slice(0, 20),
            platform: String(entry.platform || 'Vault').slice(0, 60),
            coverUrl: sanitizeFavoriteUrl(entry.coverUrl || entry.thumbnail || ''),
            addedAt: Number(entry.addedAt) || Date.now(),
        })
        if (out.length >= MAX_TV_FAVORITES_ITEMS) break
    }
    return out
}

export const isTVFavorite = (favorites = [], key = '') => {
    const target = String(key || '').trim()
    if (!target || !Array.isArray(favorites)) return false
    return favorites.some((f) => f && f.key === target)
}

export const toggleTVFavoriteItem = (favorites = [], item = {}) => {
    const normalized = normalizeTVFavorites(favorites)
    const key = buildTVFavoriteKey(item)
    if (!key) return normalized

    if (isTVFavorite(normalized, key)) {
        return normalized.filter((f) => f.key !== key)
    }

    const nextEntry = normalizeTVFavorites([{ ...item, key, addedAt: Date.now() }])[0]
    if (!nextEntry) return normalized
    return [nextEntry, ...normalized].slice(0, MAX_TV_FAVORITES_ITEMS)
}

export const shuffleQueuePreservingCurrent = (queue = [], seed = undefined) => {
    if (!Array.isArray(queue) || queue.length <= 1) return Array.isArray(queue) ? [...queue] : []
    const copy = [...queue]

    let rng
    if (typeof seed === 'number' && Number.isFinite(seed)) {
        let s = Math.floor(seed) % 2147483647
        if (s <= 0) s += 2147483646
        rng = () => {
            s = (s * 16807) % 2147483647
            return (s - 1) / 2147483646
        }
    } else {
        rng = Math.random
    }

    for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(rng() * (i + 1))
        const tmp = copy[i]
        copy[i] = copy[j]
        copy[j] = tmp
    }

    const sameOrder = copy.every((item, idx) => item === queue[idx])
    if (sameOrder && copy.length > 1) {
        const first = copy.shift()
        copy.push(first)
    }
    return copy
}

export const resolveVideoMetadataById = (videoId = '', videoMetaMap = {}, fallbackTitle = 'GameVault', index = 0) => {
    const cleanId = String(videoId || '').trim()
    const meta = cleanId && videoMetaMap && typeof videoMetaMap === 'object' ? videoMetaMap[cleanId] : null
    const safeThumb =
        meta?.thumbnail && /^https?:\/\//i.test(meta.thumbnail)
            ? meta.thumbnail
            : cleanId
              ? `https://i.ytimg.com/vi/${encodeURIComponent(cleanId)}/hqdefault.jpg`
              : ''
    const realTitle = String(meta?.title || '').trim()
    const realChannel = String(meta?.channel || '').trim()
    const realDuration = String(meta?.duration || '').trim()
    const realViews = String(meta?.views || '').trim()
    return {
        id: cleanId,
        title: realTitle || `${String(fallbackTitle || 'Vídeo')} — Vídeo ${Number(index) + 1}`,
        channel: realChannel || 'YouTube',
        duration: realDuration,
        views: realViews,
        thumbnail: safeThumb,
        hasRealTitle: Boolean(realTitle),
    }
}

export const TV_CAPTIONS_STORAGE_KEY = 'gv_tv_captions_pt'

export const TV_DISCOVERY_PLATFORMS = Object.freeze([
    'PC',
    'PlayStation 5',
    'PlayStation 4',
    'PlayStation 3',
    'Xbox Series X/S',
    'Xbox One',
    'Xbox 360',
    'Nintendo Switch',
    'Nintendo Switch 2',
    'Steam Deck',
    'Mobile',
])

export const TV_DISCOVERY_GENRES = Object.freeze([
    'Action',
    'Adventure',
    'RPG',
    'Indie',
    'Strategy',
    'Shooter',
    'Platformer',
    'Puzzle',
    'Racing',
    'Sports',
    'Fighting',
    'Simulation',
])

export const buildDiscoveryFilterCacheKey = (channelKey = 'DISCOVER_DNA', platform = 'all', genre = 'all') => {
    const ch = String(channelKey || 'DISCOVER_DNA').trim()
    const plat = normalizeSearchText(platform || 'all') || 'all'
    const gen = normalizeSearchText(genre || 'all') || 'all'
    return `${ch}::${plat}::${gen}`
}

export const resolveTVChannelsMode = (channelKey = 'MIX') => (DISCOVERY_CHANNELS[channelKey] ? 'discover' : 'vault')

export const buildYouTubeCaptionParams = (captionsEnabled = false) => ({
    cc_load_policy: captionsEnabled ? 1 : 0,
    cc_lang_pref: 'pt',
    hl: 'pt',
})

export const buildYouTubeThumbnailFallbackChain = (videoId = '', gameImageUrl = '', defaultCover = '') => {
    const cleanId = String(videoId || '').trim()
    const chain = []
    if (cleanId) {
        const enc = encodeURIComponent(cleanId)
        chain.push(`https://i.ytimg.com/vi/${enc}/hqdefault.jpg`)
        chain.push(`https://i.ytimg.com/vi/${enc}/mqdefault.jpg`)
    }
    const cleanGameImg = String(gameImageUrl || '').trim()
    if (cleanGameImg && /^https?:\/\//i.test(cleanGameImg) && !chain.includes(cleanGameImg)) {
        chain.push(cleanGameImg)
    }
    const cleanDefault = String(defaultCover || '').trim()
    if (cleanDefault && !chain.includes(cleanDefault)) {
        chain.push(cleanDefault)
    }
    return chain
}

const PT_STRONG_PATTERNS = [
    /\ban[aá]lise\b/i,
    /\bvale\s+a\s+pena\b/i,
    /\bcr[ií]tica\b/i,
    /\bpt[\s-]?br\b/i,
    /\bportugu[eê]s\b/i,
    /\bresenha\b/i,
    /\bopini[aã]o\b/i,
    /\bjogando\b/i,
    /\bzerando\b/i,
    /\bhist[oó]ria\b/i,
    /\bveredito\b/i,
    /\bdublado\b/i,
    /\blegendado\b/i,
    /\bbrasil(?:eiro)?\b/i,
    /\bsem\s+spoilers?\b/i,
    /\bminha\s+opini[aã]o\b/i,
    /\bmelhor(?:es)?\s+jogos?\b/i,
    /\bobra[\s-]prima\b/i,
]

const PT_CHANNEL_HINTS = [
    'nautilus',
    'cogumelando',
    'brksedu',
    'voxel',
    'flow games',
    'davy jones',
    'combo infinito',
    'meuplaystation',
    'adrenaline',
    'jogabilidade',
    'overloadr',
    'central',
    'funkyblackcat',
    'alanzoka',
    'gameplayrj',
    'nintendo boy',
    'coelho no japao',
]

const EN_REVIEW_PATTERNS = [
    /\bbefore\s+you\s+buy\b/i,
    /\bshould\s+you\s+buy\b/i,
    /\bis\s+it\s+worth\s+it\b/i,
    /\bworth\s+it\b/i,
    /\bign\s+review\b/i,
    /\bgamespot\s+review\b/i,
    /\bacg\s+review\b/i,
    /\bskill\s+up\b/i,
    /\bgameranx\b/i,
    /\beasy\s+allies\b/i,
    /\bhonest\s+review\b/i,
    /\breview\s*[-–|:]\s*(ign|gamespot|eurogamer|polygon|kotaku|pc gamer|nintendo life)/i,
    /\bvideo\s+review\b/i,
]

const PT_DIACRITIC_RE = /[ãõçéêáíóúâôà]/i

const scorePortugueseReviewVideo = ({ title = '', channel = '' } = {}) => {
    const rawTitle = String(title || '').trim()
    const rawChannel = String(channel || '').trim()
    const combined = `${rawTitle} ${rawChannel}`.trim()
    if (!combined) return 0

    let score = 0
    for (const pat of PT_STRONG_PATTERNS) {
        if (pat.test(combined)) score += 30
    }

    const normChannel = normalizeSearchText(rawChannel)
    if (normChannel && PT_CHANNEL_HINTS.some((hint) => normChannel.includes(hint))) {
        score += 35
    }

    if (PT_DIACRITIC_RE.test(rawTitle)) {
        score += 18
    }

    let enPenalty = 0
    for (const pat of EN_REVIEW_PATTERNS) {
        if (pat.test(combined)) enPenalty += 40
    }

    if (score > 0) return score
    if (enPenalty > 0) return -enPenalty
    return 0
}

export const isLikelyPortugueseVideo = ({ title = '', channel = '' } = {}) =>
    scorePortugueseReviewVideo({ title, channel }) > 0

export const rankPortugueseReviewVideos = (videos = []) => {
    if (!Array.isArray(videos) || videos.length === 0) return []
    return videos
        .map((video, idx) => ({
            video,
            idx,
            score: scorePortugueseReviewVideo({
                title: video?.title || '',
                channel: video?.channel || '',
            }),
        }))
        .sort((a, b) => b.score - a.score || a.idx - b.idx)
        .map((entry) => entry.video)
}

// =============================================================================
// FASE 20.1 — Cooldown Multi-Sessão (7d/1d/14d/30d/7d), Shuffle Bag,
// Anti-Franquia, Rotação de Vídeos & Circuit Breaker (Funções Puras)
// =============================================================================

export const TV_COOLDOWN_STORAGE_KEY = 'gv_tv_cooldown_v1'
export const GAME_WATCHED_COOLDOWN_SEC = 7 * 86400 // 604800s (7 dias)
export const GAME_SKIPPED_COOLDOWN_SEC = 1 * 86400 // 86400s (1 dia)
export const VIDEO_WATCHED_COOLDOWN_SEC = 14 * 86400 // 1209600s (14 dias)
export const VIDEO_SKIPPED_COOLDOWN_SEC = 30 * 86400 // 2592000s (30 dias)
export const VIDEO_ERROR_COOLDOWN_SEC = 7 * 86400 // 604800s (7 dias)
export const MAX_COOLDOWN_GAMES = 300
export const MAX_COOLDOWN_VIDEOS = 600
export const WATCH_TIME_THRESHOLD_SEC = 15
export const MAX_CONSECUTIVE_TV_FAILURES = 5

const VALID_VIDEO_COOLDOWN_STATUSES = new Set(['w', 's', 'e'])

export const createEmptyCooldownStore = () => ({ v: 1, games: {}, videos: {} })

const resolveGameCooldownTtl = (entry) =>
    Number(entry?.s) === 1 ? GAME_SKIPPED_COOLDOWN_SEC : GAME_WATCHED_COOLDOWN_SEC

const resolveVideoCooldownTtl = (entry) => {
    const st = String(entry?.st || 'w')
    if (st === 's') return VIDEO_SKIPPED_COOLDOWN_SEC
    if (st === 'e') return VIDEO_ERROR_COOLDOWN_SEC
    return VIDEO_WATCHED_COOLDOWN_SEC
}

/**
 * Valida, expurga entradas expiradas pelos TTLs oficiais (7d/1d jogos; 14d/30d/7d vídeos)
 * e aplica teto LRU (300 jogos / 600 vídeos) mantendo o payload compacto (< 30 KB).
 */
export const normalizeAndPruneCooldownStore = (raw, nowSec = Math.floor(Date.now() / 1000)) => {
    const safeNow = Number.isFinite(Number(nowSec)) ? Math.floor(Number(nowSec)) : Math.floor(Date.now() / 1000)
    const rawGames = raw && typeof raw === 'object' && raw.games && typeof raw.games === 'object' ? raw.games : {}
    const rawVideos = raw && typeof raw === 'object' && raw.videos && typeof raw.videos === 'object' ? raw.videos : {}

    const validGameEntries = []
    for (const [key, entry] of Object.entries(rawGames)) {
        const cleanKey = String(key || '').trim()
        if (!cleanKey || !entry || typeof entry !== 'object') continue
        const t = Math.floor(Number(entry.t) || 0)
        if (t <= 0) continue
        const s = Number(entry.s) === 1 ? 1 : 0
        const ttl = resolveGameCooldownTtl({ s })
        if (safeNow - t >= ttl) continue
        const f = String(entry.f || '').trim().slice(0, 60)
        validGameEntries.push([cleanKey, { t, f, s }])
    }

    validGameEntries.sort((a, b) => b[1].t - a[1].t)
    const games = {}
    for (const [k, v] of validGameEntries.slice(0, MAX_COOLDOWN_GAMES)) {
        games[k] = v
    }

    const validVideoEntries = []
    for (const [vid, entry] of Object.entries(rawVideos)) {
        const cleanId = String(vid || '').trim()
        if (!cleanId || !entry || typeof entry !== 'object') continue
        const t = Math.floor(Number(entry.t) || 0)
        if (t <= 0) continue
        const st = VALID_VIDEO_COOLDOWN_STATUSES.has(entry.st) ? entry.st : 'w'
        const ttl = resolveVideoCooldownTtl({ st })
        if (safeNow - t >= ttl) continue
        validVideoEntries.push([cleanId, { t, st }])
    }

    validVideoEntries.sort((a, b) => b[1].t - a[1].t)
    const videos = {}
    for (const [k, v] of validVideoEntries.slice(0, MAX_COOLDOWN_VIDEOS)) {
        videos[k] = v
    }

    return { v: 1, games, videos }
}

export const getGameCooldownStatus = (store, titleKey, nowSec = Math.floor(Date.now() / 1000)) => {
    const cleanKey = String(titleKey || '').trim()
    const entry = cleanKey && store?.games ? store.games[cleanKey] : null
    if (!entry || typeof entry !== 'object') return { status: 'fresh', timestamp: 0 }
    const t = Math.floor(Number(entry.t) || 0)
    if (t <= 0) return { status: 'fresh', timestamp: 0 }
    const ttl = resolveGameCooldownTtl(entry)
    if (nowSec - t >= ttl) return { status: 'fresh', timestamp: 0 }
    return {
        status: Number(entry.s) === 1 ? 'skipped' : 'watched',
        timestamp: t,
    }
}

export const getVideoCooldownStatus = (store, videoId, nowSec = Math.floor(Date.now() / 1000)) => {
    const cleanId = String(videoId || '').trim()
    const entry = cleanId && store?.videos ? store.videos[cleanId] : null
    if (!entry || typeof entry !== 'object') return { status: 'fresh', timestamp: 0 }
    const t = Math.floor(Number(entry.t) || 0)
    if (t <= 0) return { status: 'fresh', timestamp: 0 }
    const ttl = resolveVideoCooldownTtl(entry)
    if (nowSec - t >= ttl) return { status: 'fresh', timestamp: 0 }
    const st = entry.st === 's' ? 'skipped' : entry.st === 'e' ? 'error' : 'watched'
    return { status: st, timestamp: t }
}

export const recordGameCooldown = (
    store,
    { titleKey = '', franchiseKey = '', skippedFast = false, nowSec = Math.floor(Date.now() / 1000) } = {},
) => {
    const base = normalizeAndPruneCooldownStore(store, nowSec)
    const cleanKey = String(titleKey || '').trim()
    if (!cleanKey) return base

    const existing = base.games[cleanKey]
    const preserveWatched =
        Boolean(skippedFast) &&
        existing &&
        existing.s === 0 &&
        nowSec - existing.t < GAME_WATCHED_COOLDOWN_SEC

    const nextEntry = preserveWatched
        ? { t: existing.t, f: existing.f || String(franchiseKey || '').slice(0, 60), s: 0 }
        : {
              t: Math.floor(Number(nowSec) || Math.floor(Date.now() / 1000)),
              f: String(franchiseKey || '').trim().slice(0, 60),
              s: skippedFast ? 1 : 0,
          }

    return normalizeAndPruneCooldownStore(
        {
            v: 1,
            games: { ...base.games, [cleanKey]: nextEntry },
            videos: { ...base.videos },
        },
        nowSec,
    )
}

export const recordVideoCooldown = (
    store,
    { videoId = '', status = 'w', nowSec = Math.floor(Date.now() / 1000) } = {},
) => {
    const base = normalizeAndPruneCooldownStore(store, nowSec)
    const cleanId = String(videoId || '').trim()
    if (!cleanId) return base
    const safeStatus = VALID_VIDEO_COOLDOWN_STATUSES.has(status) ? status : 'w'
    const safeNow = Math.floor(Number(nowSec) || Math.floor(Date.now() / 1000))

    return normalizeAndPruneCooldownStore(
        {
            v: 1,
            games: { ...base.games },
            videos: { ...base.videos, [cleanId]: { t: safeNow, st: safeStatus } },
        },
        safeNow,
    )
}

/**
 * Reordena uma lista de candidatos para evitar 2 jogos consecutivos da mesma franquia
 * (e evita repetir `prevFranchiseKey` logo na posição 0) usando interleaving pelo maior
 * grupo restante (garante 0 colisões sempre que matematicamente possível, preservando a
 * ordem aleatória original em empates).
 */
export const reorderAvoidingConsecutiveFranchise = (games = [], prevFranchiseKey = '') => {
    if (!Array.isArray(games) || games.length <= 1) return Array.isArray(games) ? [...games] : []

    const buckets = new Map()
    games.forEach((game, idx) => {
        const rawKey = extractFranchiseKey(game?.title || game?.name || '')
        const bucketKey = rawKey || `__unique_${idx}`
        if (!buckets.has(bucketKey)) {
            buckets.set(bucketKey, { key: rawKey, items: [], firstOrder: idx })
        }
        buckets.get(bucketKey).items.push(game)
    })

    const ordered = []
    let lastFranchise = String(prevFranchiseKey || '').trim()
    const total = games.length

    while (ordered.length < total) {
        const remainingTotal = total - ordered.length
        const urgentThreshold = Math.ceil(remainingTotal / 2)
        let urgentBucket = null
        let earliestBucket = null

        for (const bucket of buckets.values()) {
            if (bucket.items.length === 0) continue
            const conflicts = Boolean(lastFranchise && bucket.key && bucket.key === lastFranchise)
            if (conflicts) continue

            if (bucket.items.length >= urgentThreshold) {
                if (
                    !urgentBucket ||
                    bucket.items.length > urgentBucket.items.length ||
                    (bucket.items.length === urgentBucket.items.length && bucket.firstOrder < urgentBucket.firstOrder)
                ) {
                    urgentBucket = bucket
                }
            }
            if (!earliestBucket || bucket.firstOrder < earliestBucket.firstOrder) {
                earliestBucket = bucket
            }
        }

        let bestBucket = urgentBucket || earliestBucket
        if (!bestBucket) {
            for (const bucket of buckets.values()) {
                if (bucket.items.length === 0) continue
                if (!bestBucket || bucket.firstOrder < bestBucket.firstOrder) {
                    bestBucket = bucket
                }
            }
        }

        const chosen = bestBucket.items.shift()
        ordered.push(chosen)
        lastFranchise = bestBucket.key
    }
    return ordered
}

const fisherYatesWithRng = (list, rng = Math.random) => {
    const copy = [...list]
    const rand = typeof rng === 'function' ? rng : Math.random
    for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(rand() * (i + 1))
        const tmp = copy[i]
        copy[i] = copy[j]
        copy[j] = tmp
    }
    return copy
}

/**
 * Ranqueia o pool em 3 camadas:
 * - Tier 1 (Fresco): fora do cooldown persistido e dos recentes da sessão -> Fisher-Yates + anti-franquia;
 * - Tier 2 (Cooldown Leve): skip rápido (<15s) ou recente da sessão não assistido -> LRU + anti-franquia;
 * - Tier 3 (LRU Fallback): assistido nos últimos 7d -> estritamente LRU (mais antigo primeiro) + anti-franquia.
 */
export const rankPoolWithCooldownAndAntiFranchise = (
    pool = [],
    {
        cooldownStore = null,
        sessionRecentKeys = [],
        currentTitleKey = '',
        currentFranchiseKey = '',
        nowSec = Math.floor(Date.now() / 1000),
        rng = Math.random,
        includeCurrentAtEnd = false,
    } = {},
) => {
    if (!Array.isArray(pool) || pool.length === 0) return []

    const deduped = []
    const seenKeys = new Set()
    const seenBaseKeys = new Set()
    let currentGameObj = null

    for (const game of pool) {
        const rawTitle = game?.title || game?.name || ''
        const key = normalizeGameTitleKey(rawTitle)
        const baseKey = normalizeBaseWorkKey(rawTitle)
        if (!key || seenKeys.has(key) || (baseKey && seenBaseKeys.has(baseKey))) continue
        seenKeys.add(key)
        if (baseKey) seenBaseKeys.add(baseKey)
        if (currentTitleKey && key === currentTitleKey) {
            currentGameObj = game
            continue
        }
        deduped.push({ game, key })
    }

    if (deduped.length === 0) {
        return currentGameObj ? [currentGameObj] : []
    }

    const recentIndexMap = new Map()
    if (Array.isArray(sessionRecentKeys)) {
        sessionRecentKeys.forEach((raw, idx) => {
            const k = normalizeGameTitleKey(raw)
            if (k) recentIndexMap.set(k, idx)
        })
    }

    const tier1 = []
    const tier2 = []
    const tier3 = []

    for (const item of deduped) {
        const cd = getGameCooldownStatus(cooldownStore, item.key, nowSec)
        const sessIdx = recentIndexMap.has(item.key) ? recentIndexMap.get(item.key) : -1

        if (cd.status === 'watched') {
            tier3.push({ ...item, timestamp: cd.timestamp, sessIdx })
        } else if (cd.status === 'skipped' || sessIdx !== -1) {
            tier2.push({ ...item, timestamp: cd.timestamp, sessIdx })
        } else {
            tier1.push(item)
        }
    }

    const shuffledTier1 = reorderAvoidingConsecutiveFranchise(
        fisherYatesWithRng(
            tier1.map((i) => i.game),
            rng,
        ),
        currentFranchiseKey,
    )

    const lastTier1Franchise =
        shuffledTier1.length > 0
            ? extractFranchiseKey(shuffledTier1[shuffledTier1.length - 1].title)
            : currentFranchiseKey

    tier2.sort((a, b) => a.timestamp - b.timestamp || a.sessIdx - b.sessIdx)
    const orderedTier2 = reorderAvoidingConsecutiveFranchise(
        tier2.map((i) => i.game),
        lastTier1Franchise,
    )

    const lastTier2Franchise =
        orderedTier2.length > 0
            ? extractFranchiseKey(orderedTier2[orderedTier2.length - 1].title)
            : lastTier1Franchise

    // Tier 3 (LRU estrito: mais antigo primeiro; em pools estreitos preserva rotação justa sem ABAB)
    tier3.sort((a, b) => a.timestamp - b.timestamp || a.sessIdx - b.sessIdx)
    const orderedTier3 = reorderAvoidingConsecutiveFranchise(
        tier3.map((i) => i.game),
        lastTier2Franchise,
    )

    const combined = [...shuffledTier1, ...orderedTier2, ...orderedTier3]
    if (includeCurrentAtEnd && currentGameObj) {
        combined.push(currentGameObj)
    }
    return combined
}

/**
 * Mantém um Shuffle Bag sem reposição por contexto, protegendo a borda contra `A -> A`
 * e mesma franquia consecutiva ao reabastecer.
 */
export const createOrRefillShuffleBag = (bag = [], pool = [], opts = {}) => {
    if (!Array.isArray(pool) || pool.length === 0) return []
    const currentKey = opts.currentTitleKey || ''
    const poolByKey = new Map()
    for (const g of pool) {
        const k = normalizeGameTitleKey(g?.title || g?.name || '')
        if (k && !poolByKey.has(k)) poolByKey.set(k, g)
    }

    const validExisting = []
    const seen = new Set()
    if (Array.isArray(bag)) {
        for (const item of bag) {
            const k = normalizeGameTitleKey(item?.title || item?.name || '')
            if (!k || seen.has(k) || !poolByKey.has(k)) continue
            if (poolByKey.size > 1 && k === currentKey) continue
            seen.add(k)
            validExisting.push(poolByKey.get(k))
        }
    }

    if (validExisting.length > 0) return validExisting

    return rankPoolWithCooldownAndAntiFranchise(pool, {
        ...opts,
        includeCurrentAtEnd: poolByKey.size > 1,
    })
}

export const drawNextFromShuffleBag = (bag = [], pool = [], opts = {}) => {
    const readyBag = createOrRefillShuffleBag(bag, pool, opts)
    if (readyBag.length === 0) return { game: null, bag: [] }

    const currentFranchise = String(opts.currentFranchiseKey || '').trim()
    let pickIdx = 0
    if (currentFranchise && readyBag.length > 1) {
        const diffIdx = readyBag.findIndex((g) => {
            const f = extractFranchiseKey(g?.title || g?.name || '')
            return !f || f !== currentFranchise
        })
        if (diffIdx !== -1) pickIdx = diffIdx
    }

    const nextBag = [...readyBag]
    const [game] = nextBag.splice(pickIdx, 1)
    return { game, bag: nextBag }
}

const isReviewFormatKey = (format = '') => {
    const f = String(format || '').trim().toUpperCase()
    return f === 'ANÁLISE' || f === 'ANALISE' || f === 'REVIEW'
}

/**
 * Seleciona candidato de vídeo fresco respeitando cooldown multi-sessão:
 * - 'w' (14d), 's' (30d skip rápido), 'e' (7d erro — nunca reeleito no fallback)
 * - Em ANÁLISE rotaciona entre todos os vídeos PT-BR frescos (fim do index 0 fixo)
 * - Sinaliza `exhausted: true` quando nenhum ID da query atual está fresco (acionando query rotation)
 */
export const selectFreshVideoCandidatePure = (
    videoIds = [],
    {
        currentVideoId = null,
        sessionPlayedIds = null,
        cooldownStore = null,
        videoMetaMap = {},
        format = 'TRAILER',
        nowSec = Math.floor(Date.now() / 1000),
        rng = Math.random,
    } = {},
) => {
    if (!Array.isArray(videoIds) || videoIds.length === 0) {
        return { videoId: null, candidateIds: [], exhausted: true }
    }

    const rand = typeof rng === 'function' ? rng : Math.random
    const playedSet = sessionPlayedIds instanceof Set ? sessionPlayedIds : new Set(sessionPlayedIds || [])
    const isPlayedInSession = (id) => playedSet.has(`yt:${id}`) || playedSet.has(id)

    const uniqueIds = []
    const seen = new Set()
    for (const raw of videoIds) {
        const id = String(raw || '').trim()
        if (!id || seen.has(id)) continue
        seen.add(id)
        uniqueIds.push(id)
    }
    if (uniqueIds.length === 0) {
        return { videoId: null, candidateIds: [], exhausted: true }
    }

    const fresh = []
    const watchedFallback = []
    const skippedFallback = []

    for (const id of uniqueIds) {
        const cd = getVideoCooldownStatus(cooldownStore, id, nowSec)
        if (cd.status === 'error') continue

        const isCurrent = Boolean(currentVideoId && id === currentVideoId)
        if (!isCurrent && !isPlayedInSession(id) && cd.status === 'fresh') {
            fresh.push(id)
        } else if (cd.status === 'skipped') {
            skippedFallback.push({ id, t: cd.timestamp, isCurrent })
        } else {
            watchedFallback.push({ id, t: cd.timestamp, isCurrent })
        }
    }

    const nonErrorOrdered = [
        ...fresh,
        ...watchedFallback.map((x) => x.id),
        ...skippedFallback.map((x) => x.id),
    ]

    if (fresh.length > 0) {
        let candidatePool = fresh
        if (isReviewFormatKey(format)) {
            const ptFresh = fresh.filter((id) => isLikelyPortugueseVideo(videoMetaMap?.[id] || {}))
            if (ptFresh.length > 0) candidatePool = ptFresh
        }
        const windowSize = Math.min(6, candidatePool.length)
        const chosenIdx = Math.floor(rand() * windowSize)
        const chosenId = candidatePool[chosenIdx]
        const remaining = nonErrorOrdered.filter((id) => id !== chosenId)
        return {
            videoId: chosenId,
            candidateIds: [chosenId, ...remaining],
            exhausted: false,
        }
    }

    // Todos os vídeos desta query estão em cooldown/vistos -> sinaliza exhausted=true para query rotation
    // e prepara fallback LRU seguro (nunca vídeos 'e' erro; prefere 'w' mais antigo antes de 's' de 30d)
    const pickLru = (bucket) => {
        if (bucket.length === 0) return null
        const sorted = [...bucket].sort((a, b) => Number(a.isCurrent) - Number(b.isCurrent) || a.t - b.t)
        return sorted[0].id
    }

    const fallbackId = pickLru(watchedFallback) || pickLru(skippedFallback) || null
    if (!fallbackId) {
        return { videoId: null, candidateIds: [], exhausted: true }
    }
    const rest = nonErrorOrdered.filter((id) => id !== fallbackId)
    return {
        videoId: fallbackId,
        candidateIds: [fallbackId, ...rest],
        exhausted: true,
    }
}

const RETRY_BACKOFF_SCHEDULE_MS = [4000, 8000, 16000, 30000]

/**
 * Calcula backoff exponencial para falhas consecutivas na Game TV.
 * Retorna `null` quando o circuit breaker abre (>= MAX_CONSECUTIVE_TV_FAILURES = 5).
 */
export const computeRetryBackoffMs = (consecutiveFailures = 0) => {
    const count = Math.max(0, Math.floor(Number(consecutiveFailures) || 0))
    if (count <= 0) return 0
    if (count >= MAX_CONSECUTIVE_TV_FAILURES) return null
    return RETRY_BACKOFF_SCHEDULE_MS[Math.min(count - 1, RETRY_BACKOFF_SCHEDULE_MS.length - 1)]
}
