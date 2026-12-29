/**
 * Lógica pura do Command Palette (Ctrl+K / Cmd+K) do GameVault.
 * Constrói comandos contextuais (Dono vs. Visitante) e realiza busca normalizada (NFD).
 */

export const normalizeSearchText = (value) =>
    String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim()

const BASE_ACTIONS = [
    {
        id: 'nav-collection',
        group: 'action',
        title: 'Coleção',
        subtitle: 'Abrir aba Coleção',
        icon: 'fa-solid fa-gamepad',
        keywords: 'colecao biblioteca jogos inicio home',
        action: { type: 'tab', tab: 'collection' },
        ownerOnly: false,
    },
    {
        id: 'nav-wishlist',
        group: 'action',
        title: 'Desejados',
        subtitle: 'Abrir lista de desejos',
        icon: 'fa-solid fa-star',
        keywords: 'desejados wishlist desejos preco alvo',
        action: { type: 'tab', tab: 'wishlist' },
        ownerOnly: false,
    },
    {
        id: 'nav-discover',
        group: 'action',
        title: 'Descoberta DNA',
        subtitle: 'Recomendações personalizadas pelo seu DNA Gamer',
        icon: 'fa-solid fa-dna',
        keywords: 'descoberta dna recomendacoes sugestoes radar match descobrir',
        action: { type: 'tab', tab: 'discover' },
        ownerOnly: true,
    },
    {
        id: 'nav-backlog',
        group: 'action',
        title: 'Backlog',
        subtitle: 'Jogos na fila para jogar',
        icon: 'fa-solid fa-layer-group',
        keywords: 'backlog fila pendentes jogar',
        action: { type: 'tab', tab: 'backlog' },
        ownerOnly: false,
    },
    {
        id: 'nav-store',
        group: 'action',
        title: 'À Venda',
        subtitle: 'Jogos anunciados para venda',
        icon: 'fa-solid fa-store',
        keywords: 'venda loja anunciar store',
        action: { type: 'tab', tab: 'store' },
        ownerOnly: true,
    },
    {
        id: 'nav-sold',
        group: 'action',
        title: 'Vendidos',
        subtitle: 'Histórico de jogos vendidos',
        icon: 'fa-solid fa-handshake',
        keywords: 'vendidos historico lucro retorno',
        action: { type: 'tab', tab: 'sold' },
        ownerOnly: true,
    },
    {
        id: 'nav-feed',
        group: 'action',
        title: 'Feed Social',
        subtitle: 'Atividades recentes da comunidade',
        icon: 'fa-solid fa-rss',
        keywords: 'feed social comunidade amigos curtidas',
        action: { type: 'tab', tab: 'feed' },
        ownerOnly: false,
    },
    {
        id: 'action-tv',
        group: 'action',
        title: 'Game TV',
        subtitle: 'Abrir player ao vivo da coleção',
        icon: 'fa-solid fa-tv',
        keywords: 'game tv trailers videos ost ao vivo',
        action: { type: 'tv' },
        ownerOnly: false,
    },
    {
        id: 'action-toggle-view-mode',
        group: 'action',
        title: 'Alternar Vitrine Cinemática / Grade',
        subtitle: 'Trocar entre grade clássica e Vitrine Cinemática',
        icon: 'fa-solid fa-film',
        keywords: 'vitrine cinematica grade showcase grid visualizacao scroll',
        action: { type: 'toggle-view-mode' },
        ownerOnly: false,
    },
    {
        id: 'action-analytics',
        group: 'action',
        title: 'Analytics & Gráficos',
        subtitle: 'Alternar painel de KPIs e gráficos',
        icon: 'fa-solid fa-chart-pie',
        keywords: 'analytics graficos kpi chart status dna gastos plataforma',
        action: { type: 'analytics' },
        ownerOnly: false,
    },
    {
        id: 'action-compare',
        group: 'action',
        title: 'Comparar',
        subtitle: 'Comparar coleção com outro jogador',
        icon: 'fa-solid fa-code-compare',
        keywords: 'comparar amigos versus colecoes',
        action: { type: 'compare' },
        ownerOnly: false,
    },
    {
        id: 'action-filters',
        group: 'action',
        title: 'Filtros',
        subtitle: 'Abrir painel de filtros avançados e ordenação',
        icon: 'fa-solid fa-sliders',
        keywords: 'filtros filtrar ordenar plataforma status metacritic',
        action: { type: 'filters' },
        ownerOnly: false,
    },
    {
        id: 'action-add-game',
        group: 'action',
        title: '+ Novo Jogo',
        subtitle: 'Cadastrar novo jogo na biblioteca',
        icon: 'fa-solid fa-plus',
        keywords: 'novo jogo adicionar cadastrar criar add',
        action: { type: 'add-game' },
        ownerOnly: true,
    },
    {
        id: 'action-export-excel',
        group: 'action',
        title: 'Exportar Excel',
        subtitle: 'Baixar planilha de backup da coleção',
        icon: 'fa-solid fa-file-excel',
        keywords: 'exportar excel backup planilha xlsx',
        action: { type: 'export-excel' },
        ownerOnly: true,
    },
    {
        id: 'action-feedback',
        group: 'action',
        title: 'Enviar Feedback',
        subtitle: 'Reportar bug ou enviar sugestão',
        icon: 'fa-solid fa-comment-dots',
        keywords: 'feedback bug sugestao contato melhoria',
        action: { type: 'feedback' },
        ownerOnly: true,
    },
]

export const buildCommandItems = ({ games = [], isSharedMode = false, isLoggedIn = false } = {}) => {
    const canUseOwnerActions = !isSharedMode && Boolean(isLoggedIn)

    const actions = BASE_ACTIONS.filter((item) => !item.ownerOnly || canUseOwnerActions).map((item) => ({
        ...item,
        searchTitle: normalizeSearchText(item.title),
        searchBody: normalizeSearchText(`${item.title} ${item.subtitle} ${item.keywords}`),
    }))

    const safeGames = Array.isArray(games) ? games : []
    const gameItems = safeGames
        .filter((g) => g && g.title)
        .map((g) => {
            const platform = g.platform || 'Outros'
            const status = g.status || 'Coleção'
            const title = String(g.title)
            return {
                id: `game-${g.id}`,
                group: 'game',
                gameId: g.id,
                title,
                subtitle: `${platform} • ${status}`,
                platform,
                status,
                icon: 'fa-solid fa-compact-disc',
                action: { type: 'game', gameId: g.id },
                searchTitle: normalizeSearchText(title),
                searchBody: normalizeSearchText(`${title} ${platform} ${status}`),
            }
        })

    return [...actions, ...gameItems]
}

const scoreItem = (item, q) => {
    const title = item.searchTitle || normalizeSearchText(item.title)
    const body = item.searchBody || normalizeSearchText(`${item.title} ${item.subtitle || ''} ${item.keywords || ''}`)

    if (title === q) return 100
    if (title.startsWith(q)) return 80
    if (title.includes(q)) return 60

    const tokens = q.split(/\s+/).filter(Boolean)
    if (tokens.length > 1 && tokens.every((t) => body.includes(t))) return 50
    if (body.includes(q)) return 40

    return 0
}

export const filterCommandItems = (items = [], query = '', limit = 12) => {
    const safeItems = Array.isArray(items) ? items : []
    const maxItems = Math.max(1, Number(limit) || 12)
    const q = normalizeSearchText(query)

    if (!q) {
        const defaultActions = safeItems.filter((i) => i.group === 'action')
        const defaultGames = safeItems.filter((i) => i.group === 'game')
        const actionBudget = Math.min(defaultActions.length, Math.max(1, Math.min(6, maxItems - (defaultGames.length > 0 ? 2 : 0))))
        const gameBudget = Math.max(0, maxItems - actionBudget)

        const actions = defaultActions.slice(0, actionBudget)
        const games = defaultGames.slice(0, gameBudget)
        return { actions, games, flat: [...actions, ...games] }
    }

    const scored = []
    for (const item of safeItems) {
        const score = scoreItem(item, q)
        if (score > 0) {
            scored.push({ item, score })
        }
    }

    scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score
        return a.item.title.localeCompare(b.item.title, 'pt-BR')
    })

    const top = scored.slice(0, maxItems).map((entry) => entry.item)
    const actions = top.filter((i) => i.group === 'action')
    const games = top.filter((i) => i.group === 'game')

    return { actions, games, flat: [...actions, ...games] }
}
