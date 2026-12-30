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

/**
 * Monta a fila "A Seguir" (Up Next) com 4 a 6 jogos distintos do pool atual,
 * excluindo o jogo em reprodução (quando há variedade) e depriorizando títulos recentes.
 */
export const buildUpNextQueue = (
    pool = [],
    currentGame = null,
    { recentTitles = [], limit = 5 } = {},
) => {
    if (!Array.isArray(pool) || pool.length === 0) return []
    const safeLimit = Math.max(1, Math.min(8, Number(limit) || 5))
    const currentKey = currentGame?.title ? normalizeGameTitleKey(currentGame.title) : ''
    const recentSet = new Set(
        Array.isArray(recentTitles) ? recentTitles.map((t) => normalizeGameTitleKey(t)).filter(Boolean) : [],
    )

    const deduped = []
    const seen = new Set()
    for (const game of pool) {
        if (!game?.title) continue
        const key = normalizeGameTitleKey(game.title)
        if (!key || seen.has(key)) continue
        seen.add(key)
        deduped.push({ game, key })
    }

    const withoutCurrent =
        deduped.length > 1 && currentKey ? deduped.filter((item) => item.key !== currentKey) : deduped

    const fresh = withoutCurrent.filter((item) => !recentSet.has(item.key))
    const recent = withoutCurrent.filter((item) => recentSet.has(item.key))

    return [...fresh, ...recent].slice(0, safeLimit).map((item) => item.game)
}

/**
 * Distribui jogos distintos entre todos os canais do EPG evitando repetir o mesmo jogo
 * em vários canais simultaneamente quando o pool possui variedade suficiente.
 */
export const buildDiverseEPGSchedule = (
    channels = TV_CHANNELS,
    pool = [],
    { activeChannel = 'MIX', activeGame = null, recentTitles = [], existingSchedule = {} } = {},
) => {
    const channelKeys = Object.keys(channels || {})
    if (channelKeys.length === 0 || !Array.isArray(pool) || pool.length === 0) return {}

    const dedupedPool = []
    const seenKeys = new Set()
    for (const g of pool) {
        if (!g?.title) continue
        const key = normalizeGameTitleKey(g.title)
        if (!key || seenKeys.has(key)) continue
        seenKeys.add(key)
        dedupedPool.push(g)
    }
    if (dedupedPool.length === 0) return {}

    const recentSet = new Set(
        Array.isArray(recentTitles) ? recentTitles.map((t) => normalizeGameTitleKey(t)).filter(Boolean) : [],
    )
    const orderedPool = [
        ...dedupedPool.filter((g) => !recentSet.has(normalizeGameTitleKey(g.title))),
        ...dedupedPool.filter((g) => recentSet.has(normalizeGameTitleKey(g.title))),
    ]

    const usedNowKeys = new Set()
    const schedule = {}

    if (activeChannel && channelKeys.includes(activeChannel) && activeGame?.title) {
        usedNowKeys.add(normalizeGameTitleKey(activeGame.title))
    }

    const pickDistinct = (excludeKeys) => {
        const candidate = orderedPool.find((g) => !excludeKeys.has(normalizeGameTitleKey(g.title)))
        return candidate || orderedPool[0]
    }

    // 1. Atribui nowGame distinto para cada canal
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
            seenKeys.has(prevNowKey) &&
            !usedNowKeys.has(prevNowKey)

        const chosenNow = canReusePrev ? prevNow : pickDistinct(usedNowKeys)
        usedNowKeys.add(normalizeGameTitleKey(chosenNow.title))
        schedule[chKey] = { nowGame: chosenNow, nextGame: null }
    }

    // 2. Atribui nextGame distinto do nowGame de cada canal
    const usedNextKeys = new Set()
    for (const chKey of channelKeys) {
        const nowKey = normalizeGameTitleKey(schedule[chKey].nowGame.title)
        const prevNext = existingSchedule?.[chKey]?.nextGame
        const prevNextKey = prevNext?.title ? normalizeGameTitleKey(prevNext.title) : ''

        if (prevNext && prevNextKey && seenKeys.has(prevNextKey) && prevNextKey !== nowKey) {
            schedule[chKey].nextGame = prevNext
            usedNextKeys.add(prevNextKey)
            continue
        }

        const excludeBoth = new Set([nowKey, ...usedNextKeys])
        let chosenNext = orderedPool.find((g) => !excludeBoth.has(normalizeGameTitleKey(g.title)))
        if (!chosenNext) {
            chosenNext = orderedPool.find((g) => normalizeGameTitleKey(g.title) !== nowKey) || schedule[chKey].nowGame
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
export const buildRecentReleasesCascadeParams = (referenceDate = new Date()) => {
    const ref = referenceDate instanceof Date && !Number.isNaN(referenceDate.getTime()) ? referenceDate : new Date()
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
                page: 1,
            },
        },
        {
            level: 2,
            label: 'relaxed',
            params: {
                dates: `${formatIsoYmd(shiftDateDays(ref, 545))},${endStr}`,
                ordering: '-added',
                page_size: 40,
                page: 1,
            },
        },
        {
            level: 3,
            label: 'guarantee',
            params: {
                dates: `${formatIsoYmd(shiftDateDays(ref, 730))},${endStr}`,
                ordering: '-rating',
                page_size: 40,
                page: 1,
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
