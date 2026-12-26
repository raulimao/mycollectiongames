// HowLongToBeat Service
// Provides game completion times via Local Smart Proxy (/proxy/hltb) with automatic RAWG fallback

import { Config } from '../config.js'

const HLTB_STORAGE_KEY = 'hltb_cache_v2'
const HLTB_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000 // 7 dias

const estimateHoursFromRawgItem = (item) => {
    const rawPlaytime = Number(item?.playtime) || 0
    const genres = Array.isArray(item?.genres)
        ? item.genres.map((g) => String(g?.name || '').toLowerCase())
        : []

    let mainH = 10
    if (rawPlaytime > 0) {
        mainH = Math.max(2, rawPlaytime)
    } else if (genres.some((g) => g.includes('rpg') || g.includes('role-playing'))) {
        mainH = 38
    } else if (genres.some((g) => g.includes('strategy') || g.includes('simulation'))) {
        mainH = 24
    } else if (genres.some((g) => g.includes('adventure') || g.includes('action'))) {
        mainH = 14
    }

    const extraH = Math.max(mainH + 2, Math.round(mainH * 1.45))
    const compH = Math.max(extraH + 4, Math.round(mainH * 2.15))

    return {
        comp_main: mainH * 3600,
        comp_plus: extraH * 3600,
        comp_100: compH * 3600,
    }
}

const fetchRawgCandidatesFallback = async (gameName) => {
    try {
        const apiKey = Config.RAWG_API_KEY || 'b435fbadf8c24701adce7ef05814f0d6'
        const url = `https://api.rawg.io/api/games?key=${apiKey}&search=${encodeURIComponent(gameName)}&page_size=6`
        const res = await fetch(url)
        if (!res.ok) return []
        const data = await res.json()
        const results = Array.isArray(data?.results) ? data.results : []

        return results
            .filter((item) => item && item.name)
            .map((item) => {
                const times = estimateHoursFromRawgItem(item)
                return {
                    game_name: item.name,
                    game_image: item.background_image || '',
                    comp_main: times.comp_main,
                    comp_plus: times.comp_plus,
                    comp_100: times.comp_100,
                }
            })
    } catch (err) {
        console.warn('[HLTB] RAWG Fallback error:', err)
        return []
    }
}

const fetchProxyCandidates = async (gameName) => {
    const endpoints = Config.proxyEndpoints('/proxy/hltb')

    const payload = JSON.stringify({
        searchType: 'games',
        searchTerms: [gameName],
        searchPage: 1,
        size: 20,
        searchOptions: {
            games: {
                userId: 0,
                platform: '',
                sortCategory: 'popular',
                rangeCategory: 'main',
                rangeTime: { min: 0, max: 0 },
                gameplay: { perspective: '', flow: '', genre: '' },
                modifier: '',
            },
            users: { sortCategory: 'postcount' },
            filter: '',
            sort: 0,
            randomizer: 0,
        },
    })

    for (const endpoint of endpoints) {
        const controller = new AbortController()
        const timeoutId = setTimeout(() => controller.abort(), 4500)

        try {
            const response = await fetch(endpoint, {
                method: 'POST',
                signal: controller.signal,
                headers: { 'Content-Type': 'application/json' },
                body: payload,
            })
            clearTimeout(timeoutId)
            if (!response.ok) continue

            const data = await response.json()
            if (Array.isArray(data?.data) && data.data.length > 0) {
                return data.data
            }
        } catch {
            clearTimeout(timeoutId)
        }
    }

    return await fetchRawgCandidatesFallback(gameName)
}

const HLTBService = {
    cache: new Map(),
    isCacheLoaded: false,

    loadCache() {
        if (this.isCacheLoaded) return
        try {
            // Remove o cache legado (v1) que armazenava entradas `null` permanentes
            localStorage.removeItem('hltb_cache')

            const stored = localStorage.getItem(HLTB_STORAGE_KEY)
            if (stored) {
                const parsed = JSON.parse(stored)
                const now = Date.now()
                for (const [k, v] of Object.entries(parsed)) {
                    // Ignora entradas nulas, corrompidas ou expiradas
                    if (
                        v &&
                        typeof v === 'object' &&
                        (v.mainStory > 0 || v.mainExtras > 0 || v.completionist > 0) &&
                        (!v.cachedAt || now - v.cachedAt < HLTB_CACHE_TTL_MS)
                    ) {
                        this.cache.set(k, v)
                    }
                }
            }
        } catch (e) {
            console.error('[HLTB] Failed to load cache', e)
        }
        this.isCacheLoaded = true
    },

    saveCache() {
        try {
            const serializable = {}
            for (const [k, v] of this.cache.entries()) {
                if (v && !(v instanceof Promise) && (v.mainStory > 0 || v.mainExtras > 0)) {
                    serializable[k] = v
                }
            }
            localStorage.setItem(HLTB_STORAGE_KEY, JSON.stringify(serializable))
        } catch (e) {
            console.error('[HLTB] Failed to save cache', e)
        }
    },

    /**
     * Search for a game on HowLongToBeat (with RAWG fallback) and return the raw list of candidates
     * @param {string} gameName - Name of the game to search
     * @returns {Promise<Array>} Array of game objects
     */
    async searchRaw(gameName) {
        if (!gameName || gameName.trim().length < 2) return []
        return await fetchProxyCandidates(gameName.trim())
    },

    /**
     * Search for a game on HowLongToBeat
     * @param {string} gameName - Name of the game to search
     * @returns {Promise<Object|null>} Game completion data or null if not found
     */
    async search(gameName) {
        if (!gameName || gameName.trim().length < 2) {
            return null
        }

        this.loadCache()

        const cacheKey = gameName.toLowerCase().trim()
        if (this.cache.has(cacheKey)) {
            const cachedVal = this.cache.get(cacheKey)
            if (cachedVal instanceof Promise) {
                return await cachedVal
            }
            if (cachedVal && (cachedVal.mainStory > 0 || cachedVal.mainExtras > 0)) {
                return cachedVal
            }
            this.cache.delete(cacheKey)
        }

        const searchPromise = (async () => {
            try {
                const candidates = await fetchProxyCandidates(gameName.trim())
                if (!candidates || candidates.length === 0) {
                    this.cache.delete(cacheKey)
                    return null
                }

                const normalize = (str = '') => String(str).toLowerCase().replace(/[^a-z0-9]/g, '')
                const targetName = normalize(gameName)

                let bestMatch = null
                let bestScore = -1

                const getSimilarity = (s1, s2) => {
                    const longer = s1.length > s2.length ? s1 : s2
                    const shorter = s1.length > s2.length ? s2 : s1
                    if (longer.length === 0) return 1.0
                    return (longer.length - Math.abs(longer.length - shorter.length)) / longer.length
                }

                for (const g of candidates) {
                    const gName = normalize(g.game_name)
                    let score = 0

                    if (gName === targetName) score = 100
                    else if (gName.includes(targetName) || targetName.includes(gName)) score = 80
                    else {
                        let matches = 0
                        const words = gameName.toLowerCase().trim().split(/\s+/)
                        words.forEach((w) => {
                            const cleanW = normalize(w)
                            if (cleanW && gName.includes(cleanW)) matches++
                        })
                        score = (matches / Math.max(1, words.length)) * 50
                    }

                    score += getSimilarity(targetName, gName) * 20

                    if (score > bestScore) {
                        bestScore = score
                        bestMatch = g
                    }
                }

                const game = bestMatch || candidates[0]
                let imageUrl = game.game_image || null
                if (imageUrl && !imageUrl.startsWith('http')) {
                    imageUrl = `https://howlongtobeat.com/games/${imageUrl}`
                }

                const mainStory = Math.round((Number(game.comp_main) || 0) / 3600)
                const mainExtras = Math.round((Number(game.comp_plus) || 0) / 3600)
                const completionist = Math.round((Number(game.comp_100) || 0) / 3600)

                const result = {
                    name: game.game_name,
                    imageUrl,
                    mainStory,
                    mainExtras,
                    completionist,
                    averageTime: mainStory || mainExtras || 0,
                    cachedAt: Date.now(),
                }

                if (result.averageTime > 0) {
                    this.cache.set(cacheKey, result)
                    this.saveCache()
                } else {
                    this.cache.delete(cacheKey)
                }

                return result
            } catch (error) {
                console.error('[HLTB] Search error:', error)
                this.cache.delete(cacheKey)
                return null
            }
        })()

        this.cache.set(cacheKey, searchPromise)
        return searchPromise
    },

    clearCache() {
        this.cache.clear()
        this.isCacheLoaded = false
        try {
            localStorage.removeItem('hltb_cache')
            localStorage.removeItem(HLTB_STORAGE_KEY)
        } catch (_) {}
        console.log('[HLTB] Cache cleared')
    },
}

export { HLTBService }
