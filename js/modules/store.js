/**
 * Gerenciador de Estado Centralizado (Observer Pattern)
 */
import { Diagnostics } from './diagnostics.js'
import { VIEW_MODE_STORAGE_KEY, normalizeViewMode } from '../utils/showcaseHelpers.js'

const readPersistedViewMode = () => {
    try {
        return typeof localStorage !== 'undefined' ? normalizeViewMode(localStorage.getItem(VIEW_MODE_STORAGE_KEY)) : 'grid'
    } catch {
        return 'grid'
    }
}

class Store {
    constructor() {
        this.state = this.getInitialState()
        this.listeners = []
    }

    getInitialState() {
        return {
            user: null,
            userProfile: null, // Dados completos do perfil (avatar, etc)
            games: [],
            // 'allGamesStats' holds the complete list of games (lightweight) for charts, totals AND NOW for client-side pagination.
            allGamesStats: [],
            paginationLimit: 16, // Controls how many items are visible in the grid
            visitedUserId: null, // Store visited user's ID for shared mode
            // visitedBlockchainData removed - blockchain disabled
            advancedFilters: {
                platforms: [],      // Selected platforms
                statuses: [],       // Selected statuses
                genres: [],         // Selected genres
                subgenres: [],      // Selected subgenres
                tags: [],           // Selected tags
                priceRange: [0, 10000],  // [min, max]
                metacriticRange: [0, 100],  // [min, max]
                timeRange: [0, 500],        // [min, max]
                sortBy: 'title',    // 'title' | 'price' | 'date' | 'metacritic'
                sortDirection: 'asc'  // 'asc' | 'desc'
            },
            filtersActive: false, // Track if any filters are applied

            // --- DADOS SOCIAIS ---
            feedData: [],
            feedOffset: 0,
            feedHasMore: false,
            feedLoading: false,
            feedError: null,
            userLikes: [],
            notifications: [],
            profileStats: { followers_count: 0, following_count: 0, games_count: 0 },
            isFollowingCurrent: false,
            isNotificationsOpen: false, // NOVO: Controla se o painel está visível

            // --- DADOS DE UI ---
            filter: 'collection',
            viewMode: readPersistedViewMode(),
            searchTerm: '',
            activePlatform: null,
            activeStatus: null,
            chartMode: 'platform',
            isSharedMode: false,
            sharedProfileName: ''
        }
    }

    subscribe(listener) {
        this.listeners.push(listener)
    }

    setState(newState) {
        const prevState = this.state // novo objeto a cada setState: referencia antiga permanece imutavel
        this.state = { ...this.state, ...newState }

        Diagnostics.logState(prevState, this.state) // Hook de Diagnóstico

        this.listeners.forEach(listener => listener(this.state, prevState))
    }

    reset() {
        this.state = this.getInitialState()
        this.notify()
    }

    notify() {
        this.listeners.forEach(listener => listener(this.state))
    }

    get() {
        return { ...this.state }
    }
}

// --- CONSTANTS ---
export const GAME_STATUS = {
    PLAYING: 'Jogando',
    BACKLOG: 'Backlog',
    COMPLETED: 'Jogo Zerado',
    PLATINUM: 'Platinado',
    WISHLIST: 'Desejado',
    SOLD: 'Vendido',
    FOR_SALE: 'À venda',
    DROPPED: 'Abandonado'
}

export const appStore = new Store()