import { supabase } from './supabase.js'
import { Config } from '../config.js'
import { postProxyJson } from './proxy.js'
import { Diagnostics } from '../modules/diagnostics.js'

// --- SERVICE: PRICE TRACKER (CHEAPSHARK API) ---
const PriceService = {
    async getLowestPrice(gameTitle) {
        try {
            // 1. Search for game to get GameID
            const searchUrl = `https://www.cheapshark.com/api/1.0/games?title=${encodeURIComponent(gameTitle)}&limit=1`
            const searchStart = Diagnostics.startTimer('Price Check API')
            const searchRes = await fetch(searchUrl)
            searchStart()

            Diagnostics.logNetwork(searchRes.ok, 'GET', searchUrl, 0, searchRes.status)
            const searchData = await searchRes.json()

            if (!searchData || searchData.length === 0) return null

            const gameId = searchData[0].gameID
            const thumb = searchData[0].thumb

            // 2. Get Game Details (Cheapest Price Ever vs Current)
            const detailsUrl = `https://www.cheapshark.com/api/1.0/games?id=${gameId}`
            const detailsRes = await fetch(detailsUrl)
            const detailsData = await detailsRes.json()

            if (!detailsData || !detailsData.deals || detailsData.deals.length === 0) return null

            // Find lowest price currently available across all stores
            // CheapShark returns an array of deals. We want the absolute lowest 'price'.
            const deals = detailsData.deals
            // Sort by price ascending
            deals.sort((a, b) => parseFloat(a.price) - parseFloat(b.price))

            const bestDeal = deals[0]
            const storeID = bestDeal.storeID

            // Map common stores (CheapShark Store IDs)
            // 1=Steam, 7=GOG, 8=Origin, 11=Humble, 25=Epic
            const stores = { '1': 'Steam', '7': 'GOG', '8': 'Origin', '11': 'Humble', '25': 'Epic Games' }
            const storeName = stores[storeID] || 'Other Store'

            return {
                price: parseFloat(bestDeal.price),
                retailPrice: parseFloat(bestDeal.retailPrice),
                savings: parseFloat(bestDeal.savings).toFixed(0),
                store: storeName,
                dealID: bestDeal.dealID,
                thumb: thumb
            }
        } catch {
            // Suppress Fetch errors to avoid console spam (Status 429/CORS)
            return null
        }
    }
}

// --- CACHE & UTILS ---
const DB_NAME = 'gamevault_cache_db'
const STORE_NAME = 'api_cache'

const getDB = () => new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = (e) => {
        const db = e.target.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME)
        }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
})

const CacheService = {
    async set(key, data, ttlMinutes = 1440) {
        try {
            const db = await getDB()
            const tx = db.transaction(STORE_NAME, 'readwrite')
            const store = tx.objectStore(STORE_NAME)
            const now = new Date()
            const item = { value: data, expiry: now.getTime() + (ttlMinutes * 60 * 1000) }
            store.put(item, key)
        } catch (e) {
            console.error('IndexedDB Cache Set Error:', e)
        }
    },
    async get(key) {
        try {
            const db = await getDB()
            return new Promise((resolve) => {
                const tx = db.transaction(STORE_NAME, 'readonly')
                const store = tx.objectStore(STORE_NAME)
                const req = store.get(key)
                req.onsuccess = () => {
                    const item = req.result
                    if (!item) return resolve(null)
                    if (new Date().getTime() > item.expiry) {
                        this.remove(key)
                        return resolve(null)
                    }
                    resolve(item.value)
                }
                req.onerror = () => resolve(null)
            })
        } catch {
            return null
        }
    },
    async remove(key) {
        try {
            const db = await getDB()
            const tx = db.transaction(STORE_NAME, 'readwrite')
            tx.objectStore(STORE_NAME).delete(key)
        } catch (e) { console.warn('[Cache] remove falhou:', e) }
    }
}

// --- TRADUÇÃO INTELIGENTE (COM CACHE PERSISTENTE E RATE LIMITING) ---

const simpleHash = str => {
    let hash = 0
    for (let i = 0; i < str.length; i++) {
        const char = str.charCodeAt(i)
        hash = (hash << 5) - hash + char
        hash &= hash
    }
    return new Uint32Array([hash])[0].toString(36)
}

// Cache persistente para evitar chamadas de API repetidas
const TranslationCache = {
    get(text) {
        try {
            const key = `tr_${simpleHash(text)}`
            const cached = localStorage.getItem(key)
            return cached || null
        } catch { return null }
    },
    set(text, translation) {
        try {
            const key = `tr_${simpleHash(text)}`
            localStorage.setItem(key, translation)
        } catch { /* LocalStorage full? Ignore */ }
    }
}

let lastTranslationRequest = 0
let translationDisabled = false

const fetchTranslationChunk = async (chunk) => {
    // 1. Verifica Cache Local (Rápido e Grátis)
    const cached = TranslationCache.get(chunk)
    if (cached) return cached

    // 2. Se API bloqueou recentemente, retorna original sem tentar
    // (Mas ainda salva no cache se um dia conseguirmos traduzir)
    if (translationDisabled) return chunk

    try {
        // Rate limiting: Mínimo 1000ms entre chamadas (MyMemory é estrito)
        const now = Date.now()
        const timeSince = now - lastTranslationRequest
        if (timeSince < 1000) {
            await new Promise(r => setTimeout(r, 1000 - timeSince))
        }
        lastTranslationRequest = Date.now()

        const res = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=en|pt-br`)

        if (res.status === 429) {
            // Silencioso para não assustar o usuário, apenas fallback
            // console.warn('Rate limit tradução (429). Fallback para inglês.');
            translationDisabled = true
            setTimeout(() => translationDisabled = false, 2 * 60 * 1000) // 2 min cooldown
            return chunk
        }

        const data = await res.json()

        if (data.responseStatus === 200 && data.responseData.translatedText && !data.responseData.translatedText.includes('QUERY LENGTH LIMIT')) {
            const translated = data.responseData.translatedText
            TranslationCache.set(chunk, translated) // Salva para sempre
            return translated
        }

        return chunk
    } catch {
        return chunk
    }
}

const translateText = async (text) => {
    if (!text) return 'Sem descrição disponível.'

    // Limpa tags HTML para economizar caracteres e evitar quebra de layout
    const cleanText = text.replace(/<[^>]*>/g, '')

    // Se tradução está desabilitada, retorna texto limpo em inglês
    if (translationDisabled) {
        return cleanText
    }

    // Se for curto, traduz direto (rápido)
    if (cleanText.length <= 450) {
        return await fetchTranslationChunk(cleanText)
    }

    // --- ESTRATÉGIA SMART SPLIT ---
    // 1. Quebra o texto em frases baseadas em pontuação (. ! ?), mantendo a pontuação.
    const sentences = cleanText.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) || [cleanText]

    const chunks = []
    let currentChunk = ''

    // 2. Empacota as frases em blocos de até 450 chars
    for (let sentence of sentences) {
        if ((currentChunk + sentence).length < 450) {
            currentChunk += sentence
        } else {
            if (currentChunk) chunks.push(currentChunk)
            currentChunk = sentence
        }
    }
    if (currentChunk) chunks.push(currentChunk)

    // 3. Processa SEQUENCIALMENTE (não paralelo) para respeitar rate limit
    try {
        const translatedChunks = []
        for (const chunk of chunks) {
            const translated = await fetchTranslationChunk(chunk)
            translatedChunks.push(translated)

            // Se falhou, o fetchTranslationChunk já retorna o original e seta a flag.
            // Continuamos o loop para garantir que o resto do texto seja anexado (mesmo que em inglês).
            // if (translationDisabled) break; // REMOVIDO PARA EVITAR TRUNCAMENTO
        }
        return translatedChunks.join(' ')
    } catch (e) {
        console.warn('Erro no processo de tradução inteligente:', e)
        return cleanText // Último recurso: mostra em inglês mesmo
    }
}

// --- API DE JOGOS (RAWG) ---
const GameService = {
    translateText, // Exportado para tradução assíncrona
    async getMyProfile(userId) {
        if (!userId) return null
        const { data, error } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle()
        if (error) console.error('Erro ao buscar perfil:', error)
        return data || null
    },

    async createProfile(nickname) {
        const { data: { user } } = await supabase.auth.getUser()
        const cleanNick = nickname.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '')
        const { data, error } = await supabase.from('profiles').insert([{ id: user.id, nickname: cleanNick }]).select('id, nickname, avatar_url, created_at').single()
        if (error) throw error
        return data
    },

    async updateProfile(userId, profileData) {
        const { error } = await supabase.from('profiles').update(profileData).eq('id', userId)
        if (error) throw error
    },

    async getUserIdByNickname(nickname) {
        const { data } = await supabase.from('profiles').select('id').eq('nickname', nickname.toLowerCase()).single()
        return data ? data.id : null
    },

    // DEPRECATED: Server-Side Pagination
    // async fetchGames(userId, page = 0, limit = 50) { ... }
    // async fetchSharedGames(userId) { ... }

    async fetchStatsOnly(userId) {
        // Query otimizada: Traz dados suficientes para KPI, Gráficos E Renderização da Grid (Busca Global)
        // Evita trazer campos pesados que não usamos na listagem, mas garante Tags, Imagens e Metacritic.
        // Paginacao: o Supabase limita 1000 linhas por resposta
        const PAGE_SIZE = 1000
        const all = []
        for (let from = 0; ; from += PAGE_SIZE) {
            const { data, error } = await supabase
                .from('games')
                .select('id, status, platform, price_paid, price_sold, created_at, title, image_url, tags, metacritic')
                .eq('user_id', userId)
                .order('id', { ascending: true })
                .range(from, from + PAGE_SIZE - 1)
            if (error) throw error
            if (data && data.length > 0) all.push(...data)
            if (!data || data.length < PAGE_SIZE) break
        }
        return all
    },

    async addGame(gameData) {
        const { data: { user } } = await supabase.auth.getUser()
        const payload = {
            ...gameData,
            user_id: user.id,
            price_paid: Number(gameData.price_paid) || 0,
            price_sold: Number(gameData.price_sold) || 0
        }
        const { data, error } = await supabase.from('games').insert([payload]).select('id, status, platform, price_paid, price_sold, created_at, title, image_url, tags, metacritic')
        if (error) throw error
        return data[0]
    },

    async updateGame(id, gameData) {
        const { data, error } = await supabase.from('games').update(gameData).eq('id', id)
        if (error) throw error
        return data
    },

    async checkDuplicate(userId, title, platform) {
        const { data } = await supabase.from('games')
            .select('id')
            .eq('user_id', userId)
            .ilike('title', title) // ilike for case-insensitive
            .eq('platform', platform)
            .maybeSingle()
        return !!data
    },

    async deleteGame(id) {
        // 1. Fetch game details to identify feed items
        const { data: game } = await supabase.from('games').select('user_id, title, platform').eq('id', id).maybeSingle()

        // 2. Delete the game
        const { error } = await supabase.from('games').delete().eq('id', id)
        if (error) throw error

        // 3. Cascade delete to social_feed (best effort match)
        if (game) {
            // Remove feed items matching this game's signature
            await supabase.from('social_feed')
                .delete()
                .eq('user_id', game.user_id)
                .eq('game_title', game.title)
                .eq('platform', game.platform)
        }
    },

    async searchRawg(query, { signal } = {}) {
        if (!query || query.length < 3) return []
        if (signal?.aborted) return []
        const cacheKey = `search_${query.toLowerCase()}`
        const cached = await CacheService.get(cacheKey)
        if (cached) return cached

        // 1. Tenta Smart Proxy resiliente (com fallback Steam + HLTB) via proxy.js
        try {
            const json = await postProxyJson('/proxy/rawg/search', { query }, 4000, signal)
            if (signal?.aborted) return []
            if (Array.isArray(json?.results) && json.results.length > 0) {
                CacheService.set(cacheKey, json.results, 60)
                return json.results
            }
        } catch (err) {
            if (signal?.aborted || err?.name === 'AbortError') return []
            console.warn('[Proxy] endpoint falhou:', err?.message || err)
        }

        // 2. Fallback direto RAWG (somente se o usuário configurou chave própria em localStorage)
        if (!Config.isRawgConfigured() || signal?.aborted) return []
        try {
            const rawgKey = encodeURIComponent(Config.RAWG_API_KEY)
            const url = `https://api.rawg.io/api/games?key=${rawgKey}&search=${encodeURIComponent(query)}&page_size=10&search_exact=false`
            Diagnostics.logNetwork(true, 'GET', url)
            const ctrl = new AbortController()
            const onAbort = () => ctrl.abort()
            if (signal) signal.addEventListener('abort', onAbort, { once: true })
            const tid = setTimeout(() => ctrl.abort(), 2500)
            const res = await fetch(url, { signal: ctrl.signal })
            clearTimeout(tid)
            if (signal) signal.removeEventListener('abort', onAbort)
            if (signal?.aborted) return []
            if (res.ok) {
                const data = await res.json()
                if (data.results && data.results.length > 0) {
                    CacheService.set(cacheKey, data.results, 60)
                    return data.results
                }
            }
        } catch (e) {
            console.warn('[RAWG] Direct API unreachable or timed out:', e)
        }

        return []
    },

    async getGameDetails(gameName) {
        if (!gameName) return null
        const cacheKey = `details_v18_${gameName.toLowerCase().replace(/\s/g, '')}`
        const cachedData = await CacheService.get(cacheKey)
        if (cachedData) return cachedData

        // 1. Tenta Smart Proxy resiliente (/proxy/rawg/details) via proxy.js
        try {
            const json = await postProxyJson('/proxy/rawg/details', { gameName }, 4500)
            if (json?.details) {
                CacheService.set(cacheKey, json.details, 1440)
                return json.details
            }
        } catch (err) {
            console.warn('[Proxy] endpoint falhou:', err?.message || err)
        }

        // 2. Fallback direto RAWG (somente se o usuário configurou chave própria em localStorage)
        if (!Config.isRawgConfigured()) return null
        try {
            const rawgKey = encodeURIComponent(Config.RAWG_API_KEY)
            const ctrl = new AbortController()
            const tid = setTimeout(() => ctrl.abort(), 2500)
            const res = await fetch(`https://api.rawg.io/api/games?key=${rawgKey}&search=${encodeURIComponent(gameName)}&page_size=1`, { signal: ctrl.signal })
            clearTimeout(tid)
            const data = await res.json()
            if (!data.results || data.results.length === 0) return null

            const gameBasic = data.results[0]
            const [resDetails, resMovies] = await Promise.all([
                fetch(`https://api.rawg.io/api/games/${gameBasic.id}?key=${rawgKey}`),
                fetch(`https://api.rawg.io/api/games/${gameBasic.id}/movies?key=${rawgKey}`)
            ])

            const fullData = await resDetails.json()
            const moviesData = await resMovies.json()

            const descRaw = fullData.description_raw || fullData.description || 'Sem descrição.'
            const finalData = {
                ...fullData,
                description_ptbr: null,
                description_raw: descRaw,
                trailers: moviesData.results || []
            }

            CacheService.set(cacheKey, finalData, 1440)
            return finalData
        } catch { return null }
    }
}


// --- EXPORTS ---
export { GameService, SocialService, PriceService, CacheService, FeedbackService }

// --- API SOCIAL ---

const SocialService = {
    async getGlobalFeed({ offset = 0, limit = 20 } = {}) {
        const safeOffset = Number.isFinite(Number(offset)) && Number(offset) > 0 ? Math.floor(Number(offset)) : 0
        const safeLimit = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.floor(Number(limit)) : 20

        const baseQuery = supabase
            .from('social_feed')
            .select('*, social_likes (count)')
            .order('created_at', { ascending: false })

        const { data, error } = typeof baseQuery.range === 'function'
            ? await baseQuery.range(safeOffset, safeOffset + safeLimit - 1)
            : await baseQuery.limit(safeLimit)

        if (error) throw error

        const mapped = (data || []).map(post => ({ ...post, likes_count: post.social_likes?.[0]?.count || 0 }))
        Object.defineProperties(mapped, {
            hasMore: { value: mapped.length === safeLimit, enumerable: false, configurable: true },
            nextOffset: { value: safeOffset + mapped.length, enumerable: false, configurable: true },
        })
        return mapped
    },


    async getUserLikes(userId) {
        const { data, error } = await supabase.from('social_likes').select('feed_id').eq('user_id', userId)
        if (error) {
            console.error('Erro ao buscar curtidas do usuário:', error)
            return []
        }
        return data ? data.map(l => l.feed_id) : []
    },

    async toggleLike(feedId, userId) {
        const { data, error: checkError } = await supabase.from('social_likes').select('id').eq('user_id', userId).eq('feed_id', feedId).maybeSingle()
        if (checkError) {
            console.error('Erro ao verificar curtida existente:', checkError)
            throw checkError
        }
        if (data) {
            const { error: delError } = await supabase.from('social_likes').delete().eq('id', data.id)
            if (delError) {
                console.error('Erro ao remover curtida:', delError)
                throw delError
            }
            return 'removed'
        } else {
            const { error } = await supabase.from('social_likes').insert([{ user_id: userId, feed_id: feedId }])
            if (error) {
                console.error('Erro ao registrar curtida:', error)
                throw error
            }
            const { data: feedItem, error: feedError } = await supabase.from('social_feed').select('user_id').eq('id', feedId).maybeSingle()
            if (feedError) console.error('Erro ao consultar autor do post curtido:', feedError)
            if (feedItem && feedItem.user_id !== userId) {
                const { error: notifError } = await supabase.from('notifications').insert({ user_id: feedItem.user_id, actor_id: userId, action_type: 'LIKE', related_id: feedId })
                if (notifError) console.error('Erro ao criar notificação de curtida:', notifError)
            }
            return 'added'
        }
    },

    async toggleFollow(currentUserId, targetUserId) {
        if (currentUserId === targetUserId) throw new Error('Ação inválida.')
        const { data, error: checkError } = await supabase.from('social_follows').select('follower_id').eq('follower_id', currentUserId).eq('following_id', targetUserId).maybeSingle()
        if (checkError) {
            console.error('Erro ao verificar vínculo de seguimento:', checkError)
            throw checkError
        }
        if (data) {
            const { error: delError } = await supabase.from('social_follows').delete().eq('follower_id', currentUserId).eq('following_id', targetUserId)
            if (delError) {
                console.error('Erro ao deixar de seguir usuário:', delError)
                throw delError
            }
            return false
        } else {
            const { error } = await supabase.from('social_follows').insert([{ follower_id: currentUserId, following_id: targetUserId }])
            if (error) {
                console.error('Erro ao seguir usuário:', error)
                throw error
            }
            const { error: notifError } = await supabase.from('notifications').insert({ user_id: targetUserId, actor_id: currentUserId, action_type: 'FOLLOW' })
            if (notifError) console.error('Erro ao criar notificação de seguidor:', notifError)
            return true
        }
    },

    async checkIsFollowing(currentUserId, targetUserId) {
        if (!currentUserId || !targetUserId) return false
        const { data, error } = await supabase.from('social_follows').select('follower_id').eq('follower_id', currentUserId).eq('following_id', targetUserId).maybeSingle()
        if (error) {
            console.error('Erro ao checar se segue usuário:', error)
            return false
        }
        return !!data
    },

    async getUserFollowingIds(userId) {
        if (!userId) return []
        const { data, error } = await supabase.from('social_follows').select('following_id').eq('follower_id', userId)
        if (error) {
            console.error('Erro ao buscar IDs seguidos pelo usuário:', error)
            return []
        }
        return data ? data.map(r => r.following_id) : []
    },

    async getNetwork(userId, type) {
        const column = type === 'followers' ? 'following_id' : 'follower_id'
        const targetColumn = type === 'followers' ? 'follower_id' : 'following_id'
        const { data: relations, error: relError } = await supabase.from('social_follows').select(targetColumn).eq(column, userId)
        if (relError) {
            console.error('Erro ao buscar rede social:', relError)
            return []
        }
        if (!relations || relations.length === 0) return []
        const ids = relations.map(r => r[targetColumn])
        const { data: profiles, error: profError } = await supabase.from('profiles').select('*').in('id', ids)
        if (profError) {
            console.error('Erro ao buscar perfis da rede:', profError)
            return []
        }
        return profiles || []
    },

    async getProfileStats(userId) {
        const { data, error } = await supabase.from('profile_stats').select('*').eq('user_id', userId).maybeSingle()
        if (error) console.error('Erro ao buscar estatísticas do perfil:', error)
        if (error || !data) return { followers_count: 0, following_count: 0, games_count: 0 }
        return data
    },

    async getNotifications(userId) {
        const { data, error } = await supabase
            .from('notifications')
            .select('*, actor:profiles!actor_id(nickname)')
            .eq('user_id', userId)
            .order('created_at', { ascending: false })
            .limit(20)
        if (error) console.error('Erro busca notificações:', error)
        return data || []
    },

    async markNotificationRead(notifId) {
        const { error } = await supabase.from('notifications').update({ read: true }).eq('id', notifId)
        if (error) console.error('Erro ao marcar notificação como lida:', error)
    },

    async markAllNotificationsRead(userId) {
        const { error } = await supabase.from('notifications').update({ read: true }).eq('user_id', userId).eq('read', false)
        if (error) console.error('Erro ao marcar todas as notificações como lidas:', error)
    },

    async cleanupOrphanedFeed(userId) {
        // 1. Get all User's Games (Source of Truth)
        const { data: games, error: gamesError } = await supabase.from('games').select('title, platform').eq('user_id', userId)
        if (gamesError) {
            console.error('Erro ao ler jogos para limpeza do feed:', gamesError)
            throw gamesError
        }
        const userGames = games || []

        // 2. Get all User's Feed Items
        const { data: feedItems, error: feedError } = await supabase.from('social_feed').select('id, game_title, platform').eq('user_id', userId)
        if (feedError) {
            console.error('Erro ao ler itens do feed para limpeza:', feedError)
            throw feedError
        }
        const userFeed = feedItems || []

        // 3. Find Orphans (Feed items with no matching Game)
        // Otimização O(M + N): Set indexado por assinatura única
        const gameSignatureSet = new Set(userGames.map(game => `${game.title}::${game.platform}`))
        const orphans = userFeed.filter(feedItem => !gameSignatureSet.has(`${feedItem.game_title}::${feedItem.platform}`))

        if (orphans.length === 0) return 0

        // 4. Delete Orphans
        const orphanIds = orphans.map(o => o.id)
        const { error } = await supabase.from('social_feed').delete().in('id', orphanIds)

        if (error) throw error
        return orphanIds.length
    }
}

// --- API FEEDBACK COMUNITÁRIO (RLS WRITE-ONLY: apenas INSERT sem .select()) ---
const FeedbackService = {
    async submitFeedback(payload) {
        const { error } = await supabase.from('community_feedback').insert(payload)
        if (error) {
            console.error('Erro ao enviar feedback comunitário:', error)
            throw error
        }
        return true
    },
}
