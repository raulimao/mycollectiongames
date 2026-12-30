/**
 * Helpers 100% puros do `#gameDetailModal` — Editorial Cinema × Precision Tech (Fase 17.1)
 *
 * - Categorização inteligente de tags com filtro anti-ruído PC/Steam em consoles
 * - Modelo "No Cofre" com blindagem absoluta para Modo Visitante / deslogados
 * - Modelo de mídia/galeria deduplicado com URLs seguras (https:// / data:image/)
 * - Merge determinístico de tags HLTB mesmo quando `game.tags` está vazio/nulo
 * - Chave unificada de cache `showcase_details_v2:` compartilhada com a Vitrine 3D
 */

import { parseCardHLTBAndVisibleTags } from './hltbStats.js'
import { sanitizeUrl } from './sanitize.js'
import {
    computeCostPerHour,
    computePlayProgress,
    computeRemainingHoursLabel,
    extractShowcaseRichDetails,
    sanitizeSynopsisText,
} from './showcaseHelpers.js'

const MAX_GALLERY_IMAGES = 8

// Ruído genérico de loja digital que não representa gênero/tema de gameplay em nenhuma plataforma
const UNIVERSAL_STORE_NOISE_PATTERNS = [
    /^steam\s+trading\s+cards$/i,
    /^steam\s+leaderboards$/i,
    /^steam\s+workshop$/i,
    /^valve\s+anti[\s-]cheat/i,
    /^captioned$/i,
    /^captions\s+available$/i,
    /^commentary\s+available$/i,
    /^includes\s+source\s+sdk$/i,
    /^stats$/i,
    /^in[\s-]app\s+purchases$/i,
    /^family\s+sharing$/i,
    /^hdr\s+available$/i,
]

// Ruído específico de PC/Steam que nunca faz sentido em consoles (Switch, PS5, Xbox, etc.)
const CONSOLE_PC_NOISE_PATTERNS = [
    /^steam\s+achievements$/i,
    /^steam\s+cloud$/i,
    /^full\s+controller\s+support$/i,
    /^partial\s+controller\s+support$/i,
    /^remote\s+play/i,
    /^steam\s+turn\s+notifications$/i,
    /^steamvr/i,
    /^vr\s+supported$/i,
]

const isPcLikePlatform = (platform = '') => {
    const low = String(platform || '').trim().toLowerCase()
    return low === 'pc' || low.includes('steam deck') || low.includes('windows') || low.includes('linux') || low.includes('macos')
}

const isStoreNoiseTag = (rawLabel, platform = '') => {
    const clean = String(rawLabel || '').trim()
    if (!clean) return true
    if (UNIVERSAL_STORE_NOISE_PATTERNS.some((rx) => rx.test(clean))) return true
    if (!isPcLikePlatform(platform) && CONSOLE_PC_NOISE_PATTERNS.some((rx) => rx.test(clean))) {
        return true
    }
    return false
}

const formatBRL = (value) => {
    const num = Number(value)
    if (!Number.isFinite(num) || num <= 0) return null
    return `R$ ${num.toFixed(2).replace('.', ',')}`
}

const isSafeGalleryUrl = (value) => {
    if (typeof value !== 'string') return false
    const trimmed = value.trim()
    if (/^https:\/\/[^\s"'<>]+$/i.test(trimmed)) return true
    if (/^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);/i.test(trimmed)) return true
    return false
}

/**
 * Chave de cache unificada com `js/modules/ui/showcase.js` (`showcase_details_v2:`)
 * garantindo hit instantâneo (0ms) entre Vitrine 3D e Ficha de Detalhes.
 */
export const normalizeDetailCacheKey = (title = '') =>
    `showcase_details_v2:${String(title || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '')}`

/**
 * Separa tags do jogo em Colecionismo, Gêneros, Subgêneros (filtrando ruído de PC/Steam em consoles)
 * e tempos HLTB estruturados, sem duplicatas case-insensitive.
 */
export const categorizeDetailTags = (tags = [], platform = '') => {
    const safeTags = Array.isArray(tags) ? tags : []
    const { hltb, visibleTags } = parseCardHLTBAndVisibleTags(safeTags)

    const collectibles = []
    const genres = []
    const subgenres = []

    const seenCollectible = new Set()
    const seenGenre = new Set()
    const seenSub = new Set()

    for (const raw of visibleTags) {
        const clean = String(raw || '').trim()
        if (!clean || isStoreNoiseTag(clean, platform)) continue
        const key = clean.toLowerCase()
        if (seenCollectible.has(key)) continue
        seenCollectible.add(key)
        collectibles.push(clean)
    }

    for (const rawTag of safeTags) {
        if (typeof rawTag !== 'string') continue
        const trimmed = rawTag.trim()
        if (!trimmed) continue
        const low = trimmed.toLowerCase()

        if (low.startsWith('genre:')) {
            const label = trimmed.slice('genre:'.length).trim()
            if (!label || isStoreNoiseTag(label, platform)) continue
            const key = label.toLowerCase()
            if (seenGenre.has(key)) continue
            seenGenre.add(key)
            genres.push(label)
        } else if (low.startsWith('sub:')) {
            const label = trimmed.slice('sub:'.length).trim()
            if (!label || isStoreNoiseTag(label, platform)) continue
            const key = label.toLowerCase()
            if (seenSub.has(key) || seenGenre.has(key)) continue
            seenSub.add(key)
            subgenres.push(label)
        }
    }

    return {
        collectibles,
        genres,
        subgenres,
        hltb,
    }
}

/**
 * Resolve o modelo do painel "No Cofre" com blindagem absoluta para Modo Visitante / deslogados.
 */
export const resolveDetailVaultModel = (game = {}, { isShared = false, currentUser = null } = {}) => {
    const safeGame = game && typeof game === 'object' ? game : {}
    const isOwner = Boolean(!isShared && currentUser)
    const status = String(safeGame.status || 'Coleção').trim() || 'Coleção'
    const platform = String(safeGame.platform || 'Outros').trim() || 'Outros'

    const categorized = categorizeDetailTags(safeGame.tags || [], platform)
    const hltb = categorized.hltb

    // Apenas horas pessoais explícitas (nunca game.playtime da RAWG nem tags Time:Xh)
    const rawPersonalHours = Number(safeGame.hours_played)
    const hoursPlayed = Number.isFinite(rawPersonalHours) && rawPersonalHours > 0 ? rawPersonalHours : 0

    const playProgress = computePlayProgress(hoursPlayed, hltb.main, status)
    const remainingHoursLabel = computeRemainingHoursLabel(hoursPlayed, hltb.main, status)

    let showFinancials = false
    let priceLabel = 'Valor Pago'
    let displayPrice = null
    let effectivePriceNum = 0
    let canEditTargetPrice = false

    if (status === 'Desejado') {
        priceLabel = 'Preço Alvo'
        if (isOwner) {
            showFinancials = true
            canEditTargetPrice = true
            effectivePriceNum = Number(safeGame.price_paid) || 0
            displayPrice = formatBRL(effectivePriceNum) || 'R$ 0,00'
        }
    } else if (status === 'À venda') {
        priceLabel = 'Valor de Venda'
        const soldVal = Number(safeGame.price_sold) || 0
        if (isOwner) {
            showFinancials = true
            effectivePriceNum = soldVal > 0 ? soldVal : Number(safeGame.price_paid) || 0
            displayPrice = formatBRL(soldVal) || formatBRL(safeGame.price_paid) || 'R$ 0,00'
        } else if (soldVal > 0) {
            // Única exceção pública no Modo Visitante: preço de anúncio em "À venda"
            showFinancials = true
            displayPrice = formatBRL(soldVal)
        }
    } else if (status === 'Vendido') {
        priceLabel = 'Valor Vendido'
        if (isOwner) {
            showFinancials = true
            effectivePriceNum = Number(safeGame.price_sold) || Number(safeGame.price_paid) || 0
            displayPrice = formatBRL(effectivePriceNum) || 'R$ 0,00'
        }
    } else if (isOwner) {
        priceLabel = 'Valor Pago'
        showFinancials = true
        effectivePriceNum = Number(safeGame.price_paid) || 0
        displayPrice = formatBRL(effectivePriceNum) || 'R$ 0,00'
    }

    const costPerHour = isOwner && effectivePriceNum > 0 ? computeCostPerHour(effectivePriceNum, hltb.main) : null

    const personalNote =
        isOwner && typeof safeGame.notes === 'string' && safeGame.notes.trim()
            ? sanitizeSynopsisText(safeGame.notes, 600)
            : null

    const dealPrice =
        isOwner && status === 'Desejado' && Number(safeGame.latest_deal?.price) > 0
            ? formatBRL(safeGame.latest_deal.price)
            : null

    return {
        canEdit: isOwner,
        status,
        platform,
        showFinancials,
        priceLabel,
        displayPrice,
        costPerHour,
        canEditTargetPrice,
        dealPrice,
        hltb,
        hoursPlayed,
        playProgress,
        remainingHoursLabel,
        collectibles: categorized.collectibles,
        genres: categorized.genres,
        subgenres: categorized.subgenres,
        personalNote,
    }
}

/**
 * Monta galeria deduplicada de até 8 imagens seguras + metadados editoriais e trailer MP4 seguro.
 */
export const buildDetailMediaModel = (game = {}, rawDetails = null) => {
    const safeGame = game && typeof game === 'object' ? game : {}
    const src =
        rawDetails?.details && typeof rawDetails.details === 'object'
            ? rawDetails.details
            : rawDetails && typeof rawDetails === 'object'
              ? rawDetails
              : {}

    const rich = extractShowcaseRichDetails(src)

    const seen = new Set()
    const images = []
    const pushImg = (candidate) => {
        if (images.length >= MAX_GALLERY_IMAGES) return
        const url = typeof candidate === 'string' ? candidate : candidate?.image
        if (!isSafeGalleryUrl(url)) return
        const clean = url.trim()
        if (seen.has(clean)) return
        seen.add(clean)
        images.push(clean)
    }

    if (Array.isArray(src.short_screenshots)) src.short_screenshots.forEach(pushImg)
    if (Array.isArray(src.screenshots)) src.screenshots.forEach(pushImg)
    if (Array.isArray(rich.screenshots)) rich.screenshots.forEach(pushImg)
    pushImg(src.background_image_additional)
    pushImg(safeGame.image_url)
    pushImg(src.background_image)

    const rawTrailer =
        src.trailerUrl ||
        (Array.isArray(src.trailers) && src.trailers.length > 0 ? src.trailers[0]?.data?.['480'] || src.trailers[0]?.data?.max : '')
    const trailerUrl = isSafeGalleryUrl(rawTrailer) ? rawTrailer.trim() : null

    const safeWebsite = sanitizeUrl(src.website || src.raw_website, '') || null
    const rawMc = Number(src.metacritic) || Number(safeGame.metacritic) || 0
    const metacritic = rawMc > 0 ? Math.round(rawMc) : null

    const fullRawDesc = src.description_ptbr || src.description_raw || src.description || rich.synopsis || src.synopsis || ''
    const synopsis = sanitizeSynopsisText(fullRawDesc, 1200)

    const releaseYear = rich.releaseYear || (src.releaseYear ? String(src.releaseYear).trim() : null)
    const developer = rich.developer || (src.developer ? String(src.developer).trim() : null)
    const publisher = rich.publisher || (src.publisher ? String(src.publisher).trim() : null)
    const esrbRating = rich.esrbRating || (src.esrbRating ? String(src.esrbRating).trim() : null)
    const rawCommunity = Number(rich.communityRating) || Number(src.communityRating) || 0
    const communityRating = rawCommunity > 0 ? Number(rawCommunity.toFixed(1)) : null

    return {
        images,
        trailerUrl,
        metacritic,
        synopsis,
        releaseYear,
        developer,
        publisher,
        esrbRating,
        communityRating,
        genres: rich.genres.length > 0 ? rich.genres : Array.isArray(src.genres) ? src.genres.filter((g) => typeof g === 'string') : [],
        subTags: rich.subTags.length > 0 ? rich.subTags : Array.isArray(src.subTags) ? src.subTags.filter((t) => typeof t === 'string') : [],
        website: safeWebsite,
    }
}

/**
 * Monta registro normalizado compartilhado entre Vitrine 3D e #gameDetailModal
 * na chave IndexedDB `showcase_details_v2:<slug>` (evitando fetch duplicado).
 */
export const buildUnifiedDetailsCacheRecord = (game = {}, rawPayload = null) => {
    const src =
        rawPayload?.details && typeof rawPayload.details === 'object'
            ? rawPayload.details
            : rawPayload && typeof rawPayload === 'object'
              ? rawPayload
              : null
    if (!src) return null

    const media = buildDetailMediaModel(game, src)
    const hasUsefulData = Boolean(
        media.synopsis ||
            media.releaseYear ||
            media.developer ||
            media.publisher ||
            media.esrbRating ||
            media.communityRating ||
            media.images.length > 0 ||
            media.genres.length > 0 ||
            media.website ||
            media.trailerUrl,
    )
    if (!hasUsefulData) return null

    return {
        ...media,
        screenshots: media.images,
        description_raw: src.description_raw || src.description || '',
        description_ptbr: src.description_ptbr || '',
        raw_website: src.website || src.raw_website || '',
        raw_trailers: src.trailers || src.raw_trailers || [],
    }
}

/**
 * Substitui ou insere tags `hltb:main:Xh`, `hltb:extras:Xh` e `hltb:100:Xh`
 * preservando todas as demais tags e suportando `existingTags` nulo ou vazio.
 */
export const mergeUpdatedHLTBIntoTags = (existingTags, { main = 0, extras = 0, comp = 0 } = {}) => {
    const preserved = (Array.isArray(existingTags) ? existingTags : []).filter((tag) => {
        if (typeof tag !== 'string') return false
        const low = tag.trim().toLowerCase()
        if (!low) return false
        return !low.startsWith('hltb:') && !low.startsWith('time:')
    })

    const m = Math.max(0, Math.round(Number(main) || 0))
    const e = Math.max(0, Math.round(Number(extras) || 0))
    const c = Math.max(0, Math.round(Number(comp) || 0))

    const hltbTags = []
    if (m > 0) hltbTags.push(`hltb:main:${m}h`)
    if (e > 0) hltbTags.push(`hltb:extras:${e}h`)
    if (c > 0) hltbTags.push(`hltb:100:${c}h`)

    return [...preserved, ...hltbTags]
}
