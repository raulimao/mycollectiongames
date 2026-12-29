/**
 * Utilitários puros de paginação alinhada a colunas (zero órfãos),
 * progresso de carregamento e rótulos contextuais de fim de catálogo.
 */

export const DEFAULT_GRID_COLUMNS = 4
export const FEED_PAGE_SIZE = 20

const sanitizeColumns = (columnCount) => {
    const parsed = Number(columnCount)
    if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_GRID_COLUMNS
    return Math.floor(parsed)
}

const sanitizeNonNegativeInt = (value) => {
    const parsed = Number(value)
    if (!Number.isFinite(parsed) || parsed <= 0) return 0
    return Math.floor(parsed)
}

/**
 * Calcula o tamanho ideal de lote múltiplo exato de colunas:
 * - Mobile / <= 2 colunas: 12 itens (6 fileiras de 2 cols)
 * - 3+ colunas: 4 fileiras completas (12, 16, 20, 24, 28...)
 */
export const computeGridBatchSize = (columnCount) => {
    const cols = sanitizeColumns(columnCount)
    if (cols <= 2) return 12
    return cols * 4
}

/**
 * Avança o limite de paginação garantindo fechamento exato de fileiras
 * (múltiplo de columnCount), respeitando o teto totalCount.
 */
export const computeNextAlignedLimit = (currentLimit, columnCount, totalCount) => {
    const total = sanitizeNonNegativeInt(totalCount)
    if (total === 0) return 0

    const cols = sanitizeColumns(columnCount)
    const current = sanitizeNonNegativeInt(currentLimit)
    if (current >= total) return total

    const batch = computeGridBatchSize(cols)
    const nextAligned = Math.ceil((current + batch) / cols) * cols
    return Math.min(nextAligned, total)
}

/**
 * Alinha o limite atual após resize ou toggle da Sidebar apenas para completar
 * a fileira parcial em exibição (sem encolher e sem salto exagerado).
 */
export const computeResizeAlignedLimit = (currentLimit, columnCount, totalCount) => {
    const total = sanitizeNonNegativeInt(totalCount)
    if (total === 0) return 0

    const cols = sanitizeColumns(columnCount)
    const current = sanitizeNonNegativeInt(currentLimit)
    if (current === 0) return Math.min(computeGridBatchSize(cols), total)
    if (current >= total) return total

    const aligned = Math.ceil(current / cols) * cols
    return Math.min(aligned, total)
}

const FILTER_LABELS = {
    collection: 'Coleção',
    wishlist: 'Desejados',
    backlog: 'Backlog',
    store: 'À Venda',
    sold: 'Vendidos',
}

/**
 * Gera o rótulo contextual exibido no fim de cada catálogo/lista.
 */
export const getEndOfCatalogLabel = (filter, totalCount, hasActiveFilters = false) => {
    const total = sanitizeNonNegativeInt(totalCount)

    if (filter === 'feed') {
        const unit = total === 1 ? 'atividade' : 'atividades'
        return `Fim do Feed Social · ${total} ${unit}`
    }

    const unit = total === 1 ? 'jogo' : 'jogos'
    if (hasActiveFilters) {
        return `Fim dos resultados filtrados · ${total} ${unit}`
    }

    const sectionName = FILTER_LABELS[filter] || 'Coleção'
    return `Fim de ${sectionName} · ${total} ${unit}`
}

/**
 * Calcula métricas normalizadas de progresso de paginação (0..100%).
 */
export const computePaginationProgress = (loadedCount, totalCount) => {
    const total = sanitizeNonNegativeInt(totalCount)
    if (total === 0) {
        return { loaded: 0, total: 0, percent: 0, hasMore: false }
    }

    const loaded = Math.min(sanitizeNonNegativeInt(loadedCount), total)
    const percent = Math.min(100, Math.max(0, Math.round((loaded / total) * 100)))
    return {
        loaded,
        total,
        percent,
        hasMore: loaded < total,
    }
}
