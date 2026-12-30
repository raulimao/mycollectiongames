/**
 * Utilitários puros para o formulário #gameModal (Adicionar / Editar Jogo) — Fase 17.2.
 * Garante preservação de tags automáticas (Genre/Sub/HLTB), exclusividade mútua de chips
 * de colecionismo, rótulos dinâmicos de preço e sanitização estrita para as 8 colunas
 * graváveis confirmadas na tabela `games` do Supabase (contrato compartilhado cacador-switch).
 */

import { sanitizeUrl } from './sanitize.js'

export const FORM_COLLECTIBLE_TAGS = Object.freeze([
    'Físico',
    'Digital',
    'Novo',
    'Usado',
    'Lacrado',
    'Completo',
    'Loose',
])

export const CONFIRMED_GAMES_WRITABLE_COLUMNS = Object.freeze([
    'title',
    'platform',
    'status',
    'price_paid',
    'price_sold',
    'image_url',
    'tags',
    'metacritic',
])

const MUTUAL_EXCLUSION_MAP = Object.freeze({
    físico: ['digital'],
    fisico: ['digital'],
    digital: ['físico', 'fisico'],
    novo: ['usado'],
    usado: ['novo', 'lacrado'],
    lacrado: ['usado', 'loose'],
    completo: ['loose'],
    loose: ['completo', 'lacrado'],
})

const COLLECTIBLE_SET_LOWER = new Set(FORM_COLLECTIBLE_TAGS.map((t) => t.toLowerCase()))

const normalizeTagKey = (tag) => String(tag || '').trim().toLowerCase()

const parseHoursTag = (tag, prefix) => {
    const raw = String(tag || '').trim()
    const match = raw.slice(prefix.length).match(/(\d+(?:[.,]\d+)?)/)
    if (!match) return 0
    const parsed = Number(match[1].replace(',', '.'))
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0
}

/**
 * Alterna uma tag de colecionismo aplicando exclusividade mútua sem duplicatas.
 */
export const toggleFormCollectibleTag = (currentTags, tagValue) => {
    const cleanTarget = String(tagValue || '').trim()
    if (!cleanTarget) return Array.isArray(currentTags) ? [...currentTags] : []

    const list = Array.isArray(currentTags)
        ? currentTags.map((t) => String(t || '').trim()).filter(Boolean)
        : []
    const targetKey = normalizeTagKey(cleanTarget)

    if (list.some((t) => normalizeTagKey(t) === targetKey)) {
        return list.filter((t) => normalizeTagKey(t) !== targetKey)
    }

    const excluded = new Set(MUTUAL_EXCLUSION_MAP[targetKey] || [])
    const filtered = list.filter((t) => !excluded.has(normalizeTagKey(t)))
    return [...filtered, cleanTarget]
}

/**
 * Separa tags de colecionismo controladas pelos chips do formulário das tags
 * preservadas (Genre:*, Sub:*, hltb:*, etc.) e extrai Time:Xh + resumo HLTB.
 */
export const splitPreservedAndCollectibleTags = (existingTags) => {
    const collectibleTags = []
    const preservedTags = []
    const seenCollectible = new Set()
    const seenPreserved = new Set()
    let playtimeHours = ''
    const hltbSummary = { main: 0, extras: 0, comp: 0 }

    if (!Array.isArray(existingTags)) {
        return { collectibleTags, preservedTags, playtimeHours, hltbSummary }
    }

    for (const raw of existingTags) {
        if (typeof raw !== 'string') continue
        const clean = raw.trim()
        if (!clean) continue
        const lower = clean.toLowerCase()

        if (lower.startsWith('time:')) {
            const hrs = parseHoursTag(clean, 'time:')
            if (hrs > 0 && !playtimeHours) playtimeHours = String(hrs)
            continue
        }

        if (lower.startsWith('hltb:main:')) {
            hltbSummary.main = parseHoursTag(clean, 'hltb:main:')
        } else if (lower.startsWith('hltb:extras:')) {
            hltbSummary.extras = parseHoursTag(clean, 'hltb:extras:')
        } else if (lower.startsWith('hltb:extra:')) {
            hltbSummary.extras = parseHoursTag(clean, 'hltb:extra:')
        } else if (lower.startsWith('hltb:100:')) {
            hltbSummary.comp = parseHoursTag(clean, 'hltb:100:')
        } else if (lower.startsWith('hltb:comp:')) {
            hltbSummary.comp = parseHoursTag(clean, 'hltb:comp:')
        }

        if (COLLECTIBLE_SET_LOWER.has(lower)) {
            if (!seenCollectible.has(lower)) {
                seenCollectible.add(lower)
                const canonical = FORM_COLLECTIBLE_TAGS.find((t) => t.toLowerCase() === lower) || clean
                collectibleTags.push(canonical)
            }
        } else if (!seenPreserved.has(lower)) {
            seenPreserved.add(lower)
            preservedTags.push(clean)
        }
    }

    return { collectibleTags, preservedTags, playtimeHours, hltbSummary }
}

/**
 * Mescla tags de colecionismo + tags preservadas + autoTags (RAWG/HLTB) + Time:Xh
 * sem duplicatas e sem perder metadados pré-existentes.
 */
export const mergeFormTagsForSave = ({
    collectibleTags = [],
    preservedTags = [],
    autoTags = [],
    playtimeHours = '',
} = {}) => {
    const result = []
    const seen = new Set()

    const pushSafe = (tag) => {
        if (typeof tag !== 'string') return
        const clean = tag.trim()
        if (!clean) return
        const lower = clean.toLowerCase()
        if (lower.startsWith('time:')) return
        if (seen.has(lower)) return
        seen.add(lower)
        result.push(clean)
    }

    if (Array.isArray(collectibleTags)) collectibleTags.forEach(pushSafe)
    if (Array.isArray(preservedTags)) preservedTags.forEach(pushSafe)
    if (Array.isArray(autoTags)) autoTags.forEach(pushSafe)

    const hrs = Number(String(playtimeHours ?? '').replace(',', '.'))
    if (Number.isFinite(hrs) && hrs > 0) {
        const rounded = Math.round(hrs)
        if (rounded > 0) result.push(`Time:${rounded}h`)
    }

    return result
}

/**
 * Retorna metadados visuais dinâmicos para os campos de preço conforme o status.
 */
export const resolvePriceFieldMeta = (status = '') => {
    const clean = String(status || '').trim()
    if (clean === 'Desejado') {
        return {
            label: 'Preço Alvo (R$)',
            placeholder: 'Ex: 189,90',
            isTargetPrice: true,
            showSoldPrice: false,
            soldLabel: 'Valor de Venda (R$)',
        }
    }
    if (clean === 'À venda') {
        return {
            label: 'Preço Pago (R$)',
            placeholder: '0,00',
            isTargetPrice: false,
            showSoldPrice: true,
            soldLabel: 'Preço Anunciado (R$)',
        }
    }
    if (clean === 'Vendido') {
        return {
            label: 'Preço Pago (R$)',
            placeholder: '0,00',
            isTargetPrice: false,
            showSoldPrice: true,
            soldLabel: 'Valor de Venda (R$)',
        }
    }
    return {
        label: 'Preço Pago (R$)',
        placeholder: '0,00',
        isTargetPrice: false,
        showSoldPrice: false,
        soldLabel: 'Valor de Venda (R$)',
    }
}

/**
 * Valida e monta estritamente o payload de 8 colunas graváveis confirmadas
 * na tabela `games` do Supabase (nunca emite colunas não verificadas como `notes`/`hours_played`).
 */
export const sanitizeGameFormPayload = ({
    title = '',
    platform = 'Outros',
    status = 'Coleção',
    pricePaid = 0,
    priceSold = 0,
    imageUrl = '',
    metacritic = null,
    tags = [],
} = {}) => {
    const cleanTitle = String(title || '').trim()
    if (!cleanTitle) {
        return { valid: false, error: 'O jogo precisa de um nome.', payload: null }
    }

    const parsedPaid = pricePaid === '' || pricePaid === null || pricePaid === undefined ? 0 : Number(pricePaid)
    const parsedSold = priceSold === '' || priceSold === null || priceSold === undefined ? 0 : Number(priceSold)

    if (!Number.isFinite(parsedPaid) || parsedPaid < 0 || !Number.isFinite(parsedSold) || parsedSold < 0) {
        return { valid: false, error: 'Os preços não podem ser negativos.', payload: null }
    }

    const rawMc = metacritic === '' || metacritic === null || metacritic === undefined ? null : Number(metacritic)
    let cleanMetacritic = null
    if (rawMc !== null && Number.isFinite(rawMc) && rawMc > 0) {
        cleanMetacritic = Math.max(1, Math.min(100, Math.round(rawMc)))
    }

    const cleanImage = sanitizeUrl(String(imageUrl || '').trim(), '') || ''
    const cleanTags = Array.isArray(tags)
        ? tags.map((t) => String(t || '').trim()).filter(Boolean)
        : []

    return {
        valid: true,
        error: null,
        payload: {
            title: cleanTitle,
            platform: String(platform || '').trim() || 'Outros',
            status: String(status || '').trim() || 'Coleção',
            price_paid: Number(parsedPaid.toFixed(2)),
            price_sold: Number(parsedSold.toFixed(2)),
            image_url: cleanImage,
            tags: cleanTags,
            metacritic: cleanMetacritic,
        },
    }
}
