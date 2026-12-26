/**
 * Helpers puros de cores e filtragem dos gráficos Analytics (Chart.js).
 */

export const DISTINCT_COLORS = [
    '#8b5cf6', // Violet
    '#00d4ff', // Cyan
    '#10b981', // Emerald
    '#f97316', // Orange
    '#ec4899', // Pink
    '#facc15', // Yellow
    '#3b82f6', // Blue
    '#ef4444', // Red
    '#14b8a6', // Teal
    '#f472b6', // Rose
    '#84cc16', // Lime
    '#a855f7', // Purple
    '#06b6d4', // Light Cyan
    '#fb923c', // Light Orange
    '#22c55e', // Green
    '#f43f5e', // Coral
]

export const STATUS_COLORS = {
    'Coleção': '#0ea5e9',     // Sky blue - Owned
    'Backlog': '#8b5cf6',     // Purple - To Play
    'Jogando': '#22d3ee',     // Cyan - Playing
    'Zerado': '#10b981',      // Green - Completed (alias curto)
    'Jogo Zerado': '#10b981', // Green - Completed
    'Platinado': '#facc15',   // Gold - Platinum
    'Desejado': '#f97316',    // Orange - Wishlist
    'À venda': '#f59e0b',     // Amber - For Sale
    'Abandonado': '#ef4444',  // Red - Abandoned
    'Emprestado': '#ec4899',  // Pink - Lent
    'Vendido': '#64748b',     // Gray - Sold
}

export const getStatusChartColors = (labels = []) =>
    labels.map((name, i) => STATUS_COLORS[name] || DISTINCT_COLORS[i % DISTINCT_COLORS.length])

export const applyChartSliceFilter = (games = [], state = {}) => {
    let result = Array.isArray(games) ? games : []
    if (state?.activePlatform) {
        result = result.filter((g) => g.platform === state.activePlatform)
    }
    if (state?.activeStatus) {
        result = result.filter((g) => g.status === state.activeStatus)
    }
    return result
}
