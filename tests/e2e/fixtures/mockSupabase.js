/**
 * Fixture de isolamento 100% em memória para Playwright E2E.
 * Intercepta todo o tráfego de https://hyeeclvizibfzeemiqle.supabase.co (HTTP + Realtime WS)
 * garantindo ZERO leitura/escrita no banco Supabase de produção (protegendo o cacador-switch).
 */

const SUPABASE_HOST = 'hyeeclvizibfzeemiqle.supabase.co'
const STORAGE_KEY = 'sb-hyeeclvizibfzeemiqle-auth-token'

// JWT sintético com exp no ano 2100 (apenas para satisfazer parsing local do supabase-js v2)
const MOCK_JWT =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' +
    'eyJzdWIiOiJ1c2VyLWUyZS0xIiwiZW1haWwiOiJlMmVAZ2FtZXZhdWx0LmxvY2FsIiwicm9sZSI6ImF1dGhlbnRpY2F0ZWQiLCJleHAiOjQxMDI0NDQ4MDB9.' +
    'mock-e2e-signature'

// PNG 1x1 transparente para evitar chamadas externas a capas/avatares
const TINY_PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64'
)

// Cache em memória dos bundles reais de cdn.jsdelivr.net (@supabase/supabase-js@2 e Chart.js)
// Evita travamentos intermitentes de socket em múltiplos testes mantendo os SDKs 100% reais.
const cdnMemoryCache = new Map()

function createDefaultDb() {
    const userId = 'user-e2e-1'
    const friendAliceId = 'user-e2e-alice'
    const friendBobId = 'user-e2e-bob'

    return {
        currentUser: {
            id: userId,
            aud: 'authenticated',
            role: 'authenticated',
            email: 'e2e@gamevault.local',
            user_metadata: {
                nickname: 'raul_e2e',
                avatar_url: 'https://img.local/avatar-raul.png',
            },
        },
        profiles: [
            {
                id: userId,
                nickname: 'raul_e2e',
                avatar_url: 'https://img.local/avatar-raul.png',
            },
            {
                id: friendAliceId,
                nickname: 'alice_gamer',
                avatar_url: 'https://img.local/avatar-alice.png',
            },
            {
                id: friendBobId,
                nickname: 'bob_retro',
                avatar_url: 'https://img.local/avatar-bob.png',
            },
        ],
        games: [
            {
                id: 'game-e2e-1',
                user_id: userId,
                title: 'The Legend of Zelda: Tears of the Kingdom',
                platform: 'Nintendo Switch',
                status: 'Jogando',
                price_paid: 299.9,
                price_sold: 0,
                metacritic: 96,
                notes: 'Edição física colecionador do Switch',
                image_url: 'https://img.local/zelda.png',
                tags: [
                    'Genre:Action',
                    'Genre:Adventure',
                    'Sub:Open World',
                    'Sub:Steam Achievements',
                    'Lacrado',
                    'hltb:main:58h',
                ],
                created_at: '2026-01-10T12:00:00Z',
            },
            {
                id: 'game-e2e-2',
                user_id: userId,
                title: 'Super Mario Odyssey',
                platform: 'Nintendo Switch',
                status: 'À venda',
                price_paid: 250.0,
                price_sold: 220.0,
                metacritic: 97,
                image_url: 'https://img.local/mario.png',
                tags: ['Genre:Platformer', 'Genre:Adventure'],
                created_at: '2026-01-11T12:00:00Z',
            },
            {
                id: 'game-e2e-3',
                user_id: userId,
                title: 'Elden Ring',
                platform: 'PlayStation 5',
                status: 'Platinado',
                price_paid: 249.9,
                price_sold: 0,
                metacritic: 96,
                image_url: 'https://img.local/elden.png',
                tags: ['Genre:RPG', 'Genre:Action', 'Sub:Souls-like', 'hltb:main:60h'],
                created_at: '2026-01-12T12:00:00Z',
            },
            {
                id: 'game-e2e-4',
                user_id: userId,
                title: 'Metroid Prime 4: Beyond',
                platform: 'Nintendo Switch 2',
                status: 'Desejado',
                price_paid: 280.0,
                price_sold: 0,
                metacritic: 92,
                image_url: 'https://img.local/metroid.png',
                tags: ['Genre:Action', 'Genre:Adventure', 'Sub:Sci-fi'],
                created_at: '2026-01-13T12:00:00Z',
            },
            // Jogos públicos de alice_gamer (para teste do modo visitante ?u=alice_gamer)
            {
                id: 'game-alice-1',
                user_id: friendAliceId,
                title: 'Hollow Knight',
                platform: 'Nintendo Switch',
                status: 'Zerado',
                price_paid: 123.45,
                price_sold: 0,
                metacritic: 90,
                image_url: 'https://img.local/hollow.png',
                tags: ['Genre:Metroidvania', 'HLTB:Main:27H', 'HLTB:Extra:41h', 'HLTB:Comp:64h'],
                created_at: '2026-01-14T12:00:00Z',
            },
            {
                id: 'game-alice-2',
                user_id: friendAliceId,
                title: 'Celeste',
                platform: 'PC',
                status: 'Platinado',
                price_paid: 89.9,
                price_sold: 0,
                metacritic: 94,
                notes: 'Nota privada secreta da Alice',
                image_url: 'https://img.local/celeste.png',
                tags: ['Genre:Platformer', 'hltb:main:8h', 'hltb:extras:14h', 'hltb:100:38h'],
                created_at: '2026-01-15T12:00:00Z',
            },
            {
                id: 'game-alice-3',
                user_id: friendAliceId,
                title: 'Persona 5 Royal',
                platform: 'PlayStation 5',
                status: 'Backlog',
                price_paid: 199.9,
                price_sold: 0,
                metacritic: 95,
                image_url: 'https://img.local/p5r.png',
                tags: ['Genre:RPG', 'hltb:main:101h', 'hltb:extras:123h', 'hltb:100:143h'],
                created_at: '2026-01-16T12:00:00Z',
            },
        ],
        social_follows: [
            // alice_gamer segue raul_e2e (seguidor), bob_retro também segue raul_e2e (seguidor)
            { follower_id: friendAliceId, following_id: userId },
            { follower_id: friendBobId, following_id: userId },
            // raul_e2e segue alice_gamer (seguindo)
            { follower_id: userId, following_id: friendAliceId },
        ],
        social_feed: [
            {
                id: 'feed-e2e-1',
                user_id: friendAliceId,
                user_nickname: 'alice_gamer',
                action_type: 'PLATINUM',
                game_title: 'Hollow Knight',
                game_image: 'https://img.local/hollow.png',
                platform: 'Nintendo Switch',
                created_at: '2026-02-01T15:30:00Z',
            },
        ],
        social_likes: [
            { id: 'like-e2e-1', feed_id: 'feed-e2e-1', user_id: friendBobId },
        ],
        notifications: [
            {
                id: '550e8400-e29b-41d4-a716-446655440000',
                user_id: userId,
                actor_id: friendAliceId,
                action_type: 'FOLLOW',
                related_id: null,
                read: false,
                created_at: '2026-02-02T10:00:00Z',
            },
            {
                id: '550e8400-e29b-41d4-a716-446655440001',
                user_id: userId,
                actor_id: friendBobId,
                action_type: 'LIKE',
                related_id: 'feed-e2e-1',
                read: false,
                created_at: '2026-02-02T11:00:00Z',
            },
        ],
        community_feedback: [],
    }
}

function parseFilter(paramVal) {
    if (!paramVal) return null
    if (paramVal.startsWith('eq.')) return { op: 'eq', value: paramVal.slice(3) }
    if (paramVal.startsWith('ilike.')) return { op: 'ilike', value: paramVal.slice(6).toLowerCase() }
    if (paramVal.startsWith('in.(') && paramVal.endsWith(')')) {
        const inner = paramVal.slice(4, -1)
        const values = inner
            .split(',')
            .map((s) => s.trim().replace(/^"|"$/g, ''))
            .filter(Boolean)
        return { op: 'in', values }
    }
    return null
}

function applyQueryFilters(rows, searchParams) {
    let result = [...rows]
    for (const [key, rawVal] of searchParams.entries()) {
        if (['select', 'order', 'limit', 'offset'].includes(key)) continue
        const filter = parseFilter(rawVal)
        if (!filter) continue
        if (filter.op === 'eq') {
            result = result.filter((row) => String(row[key]) === String(filter.value))
        } else if (filter.op === 'ilike') {
            result = result.filter((row) => String(row[key] || '').toLowerCase() === filter.value)
        } else if (filter.op === 'in') {
            result = result.filter((row) => filter.values.includes(String(row[key])))
        }
    }
    return result
}

function applyRangePagination(rows, searchParams, headers = {}) {
    if (!Array.isArray(rows)) return rows
    const offsetParam = searchParams.get('offset')
    const limitParam = searchParams.get('limit')
    if (offsetParam !== null || limitParam !== null) {
        const start = Math.max(0, Number.parseInt(offsetParam || '0', 10) || 0)
        const lim = limitParam !== null ? Math.max(0, Number.parseInt(limitParam, 10) || 0) : rows.length
        return rows.slice(start, start + lim)
    }
    const rangeHeader = headers['range'] || ''
    const match = String(rangeHeader).match(/^(\d+)-(\d+)$/)
    if (match) {
        const start = Number.parseInt(match[1], 10)
        const end = Number.parseInt(match[2], 10)
        if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
            return rows.slice(start, end + 1)
        }
    }
    return rows
}

async function setupMockSupabase(page, options = {}) {
    const db = createDefaultDb()
    if (Array.isArray(options.extraGames) && options.extraGames.length > 0) {
        db.games.push(...options.extraGames)
    }
    if (Array.isArray(options.replaceGames)) {
        db.games = [...options.replaceGames]
    }
    if (Array.isArray(options.replaceFeed)) {
        db.social_feed = [...options.replaceFeed]
    }
    const tracker = {
        supabaseRequests: [],
        interceptedRequests: [],
        mutations: [],
        discoverCalls: [],
    }

    const sessionObj = {
        access_token: MOCK_JWT,
        refresh_token: 'mock-e2e-refresh',
        token_type: 'bearer',
        expires_in: 86400,
        expires_at: Math.floor(Date.now() / 1000) + 86400,
        user: db.currentUser,
    }

    // 1. Injeta sessão mockada no localStorage antes do boot da página
    await page.addInitScript(
        ({ key, session }) => {
            try {
                window.localStorage.setItem(key, JSON.stringify(session))
                window.localStorage.removeItem('recommender_cache_v3')
                window.localStorage.removeItem('recommender_ignored')
                window.localStorage.removeItem('recommender_ignored_meta')
                window.localStorage.removeItem('gv_view_mode')
            } catch {
                // ignore
            }
        },
        { key: STORAGE_KEY, session: sessionObj }
    )

    // Rastreia todos os requests ao domínio Supabase para provar zero vazamento
    page.on('request', (req) => {
        if (req.url().includes(SUPABASE_HOST)) {
            tracker.supabaseRequests.push({ method: req.method(), url: req.url() })
        }
    })

    // 2. Intercepta Realtime WebSocket para evitar conexões externas
    if (typeof page.routeWebSocket === 'function') {
        await page.routeWebSocket(`wss://${SUPABASE_HOST}/**`, (ws) => {
            ws.onMessage(() => {
                // No-op em E2E
            })
        })
    }

    // 3. Intercepta 100% do tráfego HTTP do Supabase
    await page.route(`https://${SUPABASE_HOST}/**`, async (route) => {
        const req = route.request()
        const method = req.method()
        const url = new URL(req.url())
        const pathname = url.pathname
        const headers = req.headers()
        const accept = headers['accept'] || ''
        const wantsObject = accept.includes('application/vnd.pgrst.object+json')

        tracker.interceptedRequests.push({ method, url: req.url() })

        const sendJson = (status, body) =>
            route.fulfill({
                status,
                contentType: 'application/json',
                headers: {
                    'access-control-allow-origin': '*',
                    'access-control-allow-headers': '*',
                },
                body: JSON.stringify(body),
            })

        if (method === 'OPTIONS') {
            return route.fulfill({
                status: 204,
                headers: {
                    'access-control-allow-origin': '*',
                    'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
                    'access-control-allow-headers': '*',
                },
            })
        }

        // Auth endpoints
        if (pathname.startsWith('/auth/v1/user')) {
            return sendJson(200, db.currentUser)
        }
        if (pathname.startsWith('/auth/v1/token')) {
            return sendJson(200, sessionObj)
        }
        if (pathname.startsWith('/auth/v1/logout')) {
            return sendJson(200, {})
        }

        // REST endpoints
        if (pathname.startsWith('/rest/v1/')) {
            const table = pathname.replace('/rest/v1/', '').split('/')[0]
            const selectParam = url.searchParams.get('select') || ''

            // Trava de regressão: rejeita com HTTP 400 se pedir games_count em profile_stats
            if (table === 'profile_stats' && selectParam.includes('games_count')) {
                return sendJson(400, {
                    code: '42703',
                    message: 'column profile_stats.games_count does not exist',
                })
            }

            let bodyJson = null
            if (['POST', 'PATCH', 'PUT'].includes(method)) {
                try {
                    bodyJson = req.postDataJSON()
                } catch {
                    bodyJson = null
                }
            }

            const respondRows = (rows) => {
                if (wantsObject) {
                    if (!rows || rows.length === 0) {
                        return sendJson(406, {
                            code: 'PGRST116',
                            details: 'The result contains 0 rows',
                            message: 'JSON object requested, multiple (or no) rows returned',
                        })
                    }
                    return sendJson(200, rows[0])
                }
                return sendJson(200, applyRangePagination(rows, url.searchParams, headers))
            }

            // --- profile_stats (view dinâmica sobre social_follows) ---
            if (table === 'profile_stats' && method === 'GET') {
                const userFilter = parseFilter(url.searchParams.get('user_id'))
                const targetId = userFilter?.value || db.currentUser.id
                const followersCount = db.social_follows.filter((f) => f.following_id === targetId).length
                const followingCount = db.social_follows.filter((f) => f.follower_id === targetId).length
                return respondRows([
                    {
                        user_id: targetId,
                        followers_count: followersCount,
                        following_count: followingCount,
                    },
                ])
            }

            // --- profiles ---
            if (table === 'profiles') {
                if (method === 'GET') {
                    return respondRows(applyQueryFilters(db.profiles, url.searchParams))
                }
                if (method === 'PATCH') {
                    const matched = applyQueryFilters(db.profiles, url.searchParams)
                    matched.forEach((p) => Object.assign(p, bodyJson || {}))
                    tracker.mutations.push({ method, table, body: bodyJson })
                    return respondRows(matched)
                }
            }

            // --- games ---
            if (table === 'games') {
                if (method === 'GET') {
                    return respondRows(applyQueryFilters(db.games, url.searchParams))
                }
                if (method === 'POST') {
                    const items = Array.isArray(bodyJson) ? bodyJson : [bodyJson]
                    const created = items.map((item, idx) => {
                        const row = {
                            id: `game-e2e-new-${Date.now()}-${idx}`,
                            created_at: new Date().toISOString(),
                            price_paid: 0,
                            price_sold: 0,
                            tags: [],
                            ...item,
                        }
                        db.games.push(row)
                        return row
                    })
                    tracker.mutations.push({ method, table, body: items })
                    return sendJson(201, wantsObject ? created[0] : created)
                }
                if (method === 'PATCH') {
                    const matched = applyQueryFilters(db.games, url.searchParams)
                    matched.forEach((g) => Object.assign(g, bodyJson || {}))
                    tracker.mutations.push({ method, table, query: url.search, body: bodyJson })
                    return respondRows(matched)
                }
                if (method === 'DELETE') {
                    const matched = applyQueryFilters(db.games, url.searchParams)
                    const ids = new Set(matched.map((g) => g.id))
                    db.games = db.games.filter((g) => !ids.has(g.id))
                    tracker.mutations.push({ method, table, query: url.search })
                    return sendJson(200, matched)
                }
            }

            // --- social_follows ---
            if (table === 'social_follows') {
                if (method === 'GET') {
                    return respondRows(applyQueryFilters(db.social_follows, url.searchParams))
                }
                if (method === 'POST') {
                    const items = Array.isArray(bodyJson) ? bodyJson : [bodyJson]
                    items.forEach((item) => {
                        const exists = db.social_follows.some(
                            (f) => f.follower_id === item.follower_id && f.following_id === item.following_id
                        )
                        if (!exists) db.social_follows.push(item)
                    })
                    tracker.mutations.push({ method, table, body: items })
                    return sendJson(201, items)
                }
                if (method === 'DELETE') {
                    const matched = applyQueryFilters(db.social_follows, url.searchParams)
                    db.social_follows = db.social_follows.filter((f) => !matched.includes(f))
                    tracker.mutations.push({ method, table, query: url.search })
                    return sendJson(200, matched)
                }
            }

            // --- social_feed ---
            if (table === 'social_feed' && method === 'GET') {
                const rows = applyQueryFilters(db.social_feed, url.searchParams).map((post) => ({
                    ...post,
                    social_likes: [{ count: db.social_likes.filter((l) => l.feed_id === post.id).length }],
                }))
                return respondRows(rows)
            }

            // --- social_likes ---
            if (table === 'social_likes') {
                if (method === 'GET') {
                    return respondRows(applyQueryFilters(db.social_likes, url.searchParams))
                }
                if (method === 'POST') {
                    const items = Array.isArray(bodyJson) ? bodyJson : [bodyJson]
                    const created = items.map((item, idx) => {
                        const row = { id: `like-e2e-new-${Date.now()}-${idx}`, ...item }
                        db.social_likes.push(row)
                        return row
                    })
                    tracker.mutations.push({ method, table, body: items })
                    return sendJson(201, created)
                }
                if (method === 'DELETE') {
                    const matched = applyQueryFilters(db.social_likes, url.searchParams)
                    const ids = new Set(matched.map((l) => l.id))
                    db.social_likes = db.social_likes.filter((l) => !ids.has(l.id))
                    tracker.mutations.push({ method, table, query: url.search })
                    return sendJson(200, matched)
                }
            }

            // --- notifications ---
            if (table === 'notifications') {
                if (method === 'GET') {
                    const rows = applyQueryFilters(db.notifications, url.searchParams).map((n) => {
                        const actor = db.profiles.find((p) => p.id === n.actor_id)
                        return {
                            ...n,
                            actor: actor ? { nickname: actor.nickname } : null,
                        }
                    })
                    return respondRows(rows)
                }
                if (method === 'POST') {
                    const items = Array.isArray(bodyJson) ? bodyJson : [bodyJson]
                    const created = items.map((item, idx) => {
                        const row = {
                            id: `550e8400-e29b-41d4-a716-4466554499${idx}`,
                            read: false,
                            created_at: new Date().toISOString(),
                            ...item,
                        }
                        db.notifications.unshift(row)
                        return row
                    })
                    tracker.mutations.push({ method, table, body: items })
                    return sendJson(201, created)
                }
                if (method === 'PATCH') {
                    const matched = applyQueryFilters(db.notifications, url.searchParams)
                    matched.forEach((n) => Object.assign(n, bodyJson || {}))
                    tracker.mutations.push({ method, table, query: url.search, body: bodyJson })
                    return respondRows(matched)
                }
            }

            // --- community_feedback (RLS write-only: apenas INSERT autenticado, GET bloqueado) ---
            if (table === 'community_feedback') {
                if (method === 'GET') {
                    return sendJson(403, {
                        code: '42501',
                        message: 'permission denied for table community_feedback (write-only RLS)',
                    })
                }
                if (method === 'POST') {
                    const authHeader = headers['authorization'] || ''
                    if (!authHeader.startsWith('Bearer ')) {
                        return sendJson(401, { message: 'Missing bearer token' })
                    }
                    const items = Array.isArray(bodyJson) ? bodyJson : [bodyJson]
                    const allowedCats = ['bug', 'sugestao', 'outro']
                    for (const item of items) {
                        const msgTrim = String(item?.message || '').trim()
                        if (
                            !item ||
                            item.user_id !== db.currentUser.id ||
                            item.status !== 'novo' ||
                            !allowedCats.includes(item.category) ||
                            msgTrim.length < 5 ||
                            msgTrim.length > 1000
                        ) {
                            return sendJson(403, {
                                code: '42501',
                                message: 'new row violates row-level security policy for table "community_feedback"',
                            })
                        }
                    }
                    items.forEach((item, idx) => {
                        db.community_feedback.push({
                            id: `fb-e2e-${Date.now()}-${idx}`,
                            created_at: new Date().toISOString(),
                            ...item,
                        })
                    })
                    tracker.mutations.push({ method, table, body: items })
                    return route.fulfill({
                        status: 201,
                        headers: {
                            'access-control-allow-origin': '*',
                            'access-control-allow-headers': '*',
                        },
                        body: '',
                    })
                }
            }

            return respondRows([])
        }

        return sendJson(200, {})
    })

    // 4. Intercepta Smart Proxy de Recommender e HLTB com payloads determinísticos
    if (options.mockProxy !== false) {
        await page.route('**/proxy/rawg/discover', async (route) => {
            let body = {}
            try {
                body = route.request().postDataJSON() || {}
            } catch {
                body = {}
            }
            tracker.discoverCalls.push(body)
            // Simula o comportamento real da RAWG no CH 202 Nível 1 (dates + metacritic=75,100 -> 0 resultados)
            if (body.dates && body.metacritic === '75,100') {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({ results: [], count: 0 }),
                })
                return
            }

            // Página 2+ para Infinite Scroll & Prefetch Preditivo (Micro-Patch 16.1c)
            if (Number(body.page || 1) === 2) {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        results: [
                            {
                                id: 92001,
                                name: 'Hades II',
                                background_image: 'https://img.local/hades2.png',
                                added: 2100,
                                rating: 4.82,
                                ratings_count: 1500,
                                metacritic: 94,
                                released: '2025-09-25',
                                genres: [{ name: 'Action' }, { name: 'RPG' }, { name: 'Indie' }],
                                tags: [{ name: 'Roguelike' }],
                                platforms: [{ platform: { id: 7, name: 'Nintendo Switch' } }, { platform: { id: 4, name: 'PC' } }],
                                short_screenshots: [],
                                slug: 'hades-ii',
                            },
                            {
                                id: 92002,
                                name: 'Metaphor: ReFantazio',
                                background_image: 'https://img.local/metaphor.png',
                                added: 1800,
                                rating: 4.74,
                                ratings_count: 1600,
                                metacritic: 93,
                                released: '2024-10-11',
                                genres: [{ name: 'RPG' }, { name: 'Adventure' }],
                                tags: [{ name: 'JRPG' }],
                                platforms: [{ platform: { id: 187, name: 'PlayStation 5' } }, { platform: { id: 4, name: 'PC' } }],
                                short_screenshots: [],
                                slug: 'metaphor-refantazio',
                            },
                            {
                                id: 92003,
                                name: 'Sekiro: Shadows Die Twice',
                                background_image: 'https://img.local/sekiro.png',
                                added: 3500,
                                rating: 4.65,
                                ratings_count: 4200,
                                metacritic: 90,
                                released: '2019-03-22',
                                genres: [{ name: 'Action' }, { name: 'Adventure' }],
                                tags: [{ name: 'Souls-like' }],
                                platforms: [{ platform: { id: 187, name: 'PlayStation 5' } }, { platform: { id: 4, name: 'PC' } }],
                                short_screenshots: [],
                                slug: 'sekiro-shadows-die-twice',
                            },
                            {
                                id: 92004,
                                name: 'Lies of P',
                                background_image: 'https://img.local/liesofp.png',
                                added: 2200,
                                rating: 4.55,
                                ratings_count: 2400,
                                metacritic: 84,
                                released: '2023-09-19',
                                genres: [{ name: 'Action' }, { name: 'RPG' }],
                                tags: [{ name: 'Souls-like' }],
                                platforms: [{ platform: { id: 187, name: 'PlayStation 5' } }, { platform: { id: 4, name: 'PC' } }],
                                short_screenshots: [],
                                slug: 'lies-of-p',
                            },
                        ],
                        count: 4,
                    }),
                })
                return
            }

            if (Number(body.page || 1) >= 3) {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({ results: [], count: 0 }),
                })
                return
            }

            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    results: [
                        {
                            id: 7001,
                            name: 'Hollow Knight: Silksong',
                            background_image: 'https://img.local/silksong.png',
                            added: 1200,
                            rating: 4.9,
                            metacritic: 95,
                            released: '2026-03-01',
                            genres: [{ name: 'Action' }, { name: 'Adventure' }],
                            tags: [{ name: 'Metroidvania' }, { name: 'Open World' }],
                            platforms: [
                                { platform: { id: 7, name: 'Nintendo Switch' } },
                                { platform: { id: 4, name: 'PC' } },
                                { platform: { id: 187, name: 'PlayStation 5' } },
                            ],
                            short_screenshots: [
                                { image: 'https://img.local/silksong.png' },
                                { image: 'https://img.local/silksong-shot-1.png' },
                                { image: 'https://img.local/silksong-shot-2.png' },
                            ],
                            slug: 'hollow-knight-silksong',
                        },
                        {
                            id: 7002,
                            name: 'Astral Chain 2',
                            background_image: 'https://img.local/astral.png',
                            added: 450,
                            rating: 4.5,
                            metacritic: 88,
                            released: '2026-04-15',
                            genres: [{ name: 'Action' }],
                            tags: [{ name: 'Sci-fi' }],
                            platforms: [{ platform: { id: 7, name: 'Nintendo Switch' } }],
                            short_screenshots: [
                                { image: 'https://img.local/astral.png' },
                                { image: 'https://img.local/astral-shot-1.png' },
                            ],
                            slug: 'astral-chain-2',
                        },
                        // Shovelware proposital sem qualidade para provar filtro client-side no CH 202 Nível 2
                        {
                            id: 79999,
                            name: 'Broken Shovelware Simulator',
                            background_image: 'https://img.local/shovel.png',
                            added: 2,
                            rating: 1.2,
                            metacritic: null,
                            released: '2026-02-01',
                            genres: [{ name: 'Simulation' }],
                            tags: [],
                            platforms: [{ platform: { id: 4, name: 'PC' } }],
                            short_screenshots: [],
                            slug: 'broken-shovelware',
                        },
                        // Jogos já possuídos pelo dono (provam deduplicação 0% vazamento nos canais CH 201-204)
                        {
                            id: 70001,
                            name: 'The Legend of Zelda: Tears of the Kingdom',
                            background_image: 'https://img.local/zelda.png',
                            added: 4000,
                            rating: 4.7,
                            metacritic: 96,
                            released: '2023-05-12',
                            genres: [{ name: 'Adventure' }],
                            tags: [{ name: 'Open World' }],
                            platforms: [{ platform: { id: 7, name: 'Nintendo Switch' } }],
                            short_screenshots: [],
                            slug: 'zelda-totk',
                        },
                        {
                            id: 70002,
                            name: 'Elden Ring',
                            background_image: 'https://img.local/elden.png',
                            added: 5000,
                            rating: 4.6,
                            metacritic: 96,
                            released: '2022-02-25',
                            genres: [{ name: 'RPG' }],
                            tags: [{ name: 'Souls-like' }],
                            platforms: [{ platform: { id: 187, name: 'PlayStation 5' } }, { platform: { id: 4, name: 'PC' } }],
                            short_screenshots: [],
                            slug: 'elden-ring',
                        },
                        {
                            id: 70003,
                            name: 'Metroid Prime 4: Beyond',
                            background_image: 'https://img.local/metroid.png',
                            added: 800,
                            rating: 4.5,
                            metacritic: 92,
                            released: '2025-12-01',
                            genres: [{ name: 'Action' }],
                            tags: [{ name: 'Sci-fi' }],
                            platforms: [{ platform: { id: 7, name: 'Nintendo Switch 2' } }],
                            short_screenshots: [],
                            slug: 'metroid-prime-4',
                        },
                        // Versões base de remakes/edições estendidas (provam deduplicação 16.1b quando usuário possui Persona 5 Royal / Ocarina of Time 3D)
                        {
                            id: 70004,
                            name: 'Persona 5',
                            background_image: 'https://img.local/p5.png',
                            added: 4500,
                            rating: 4.8,
                            metacritic: 93,
                            released: '2016-09-15',
                            genres: [{ name: 'RPG' }],
                            tags: [{ name: 'JRPG' }],
                            platforms: [{ platform: { id: 187, name: 'PlayStation 5' } }],
                            short_screenshots: [],
                            slug: 'persona-5',
                        },
                        {
                            id: 70005,
                            name: 'The Legend of Zelda: Ocarina of Time (1998)',
                            background_image: 'https://img.local/oot.png',
                            added: 4200,
                            rating: 4.9,
                            metacritic: 99,
                            released: '1998-11-21',
                            genres: [{ name: 'Adventure' }, { name: 'Action' }],
                            tags: [{ name: 'Open World' }],
                            platforms: [{ platform: { id: 7, name: 'Nintendo Switch' } }],
                            short_screenshots: [],
                            slug: 'ocarina-of-time-1998',
                        },
                        // Jogos inéditos adicionais para canais de descoberta (CH 201-204)
                        {
                            id: 91001,
                            name: 'Clair Obscur: Expedition 33',
                            background_image: 'https://img.local/expedition33.png',
                            added: 920,
                            rating: 4.8,
                            metacritic: 92,
                            released: '2025-04-24',
                            genres: [{ name: 'RPG' }, { name: 'Adventure' }],
                            tags: [{ name: 'Turn-Based' }],
                            platforms: [{ platform: { id: 187, name: 'PlayStation 5' } }, { platform: { id: 4, name: 'PC' } }],
                            short_screenshots: [
                                { image: 'https://img.local/expedition33.png' },
                                { image: 'https://img.local/expedition33-shot-1.png' },
                            ],
                            slug: 'clair-obscur-expedition-33',
                        },
                        {
                            id: 91002,
                            name: 'Blue Prince',
                            background_image: 'https://img.local/blueprince.png',
                            added: 640,
                            rating: 4.7,
                            metacritic: 91,
                            released: '2025-04-10',
                            genres: [{ name: 'Indie' }, { name: 'Puzzle' }],
                            tags: [{ name: 'Mystery' }],
                            platforms: [{ platform: { id: 4, name: 'PC' } }, { platform: { id: 187, name: 'PlayStation 5' } }],
                            short_screenshots: [],
                            slug: 'blue-prince',
                        },
                        // Candidato exclusivamente PC (prova badge honesto sem fabricar Nintendo Switch)
                        {
                            id: 91003,
                            name: 'Factorio: Space Age',
                            background_image: 'https://img.local/factorio.png',
                            added: 1100,
                            rating: 4.85,
                            ratings_count: 1400,
                            metacritic: 91,
                            released: '2024-10-21',
                            genres: [{ name: 'Action' }, { name: 'Strategy' }],
                            tags: [{ name: 'Automation' }],
                            platforms: [{ platform: { id: 4, name: 'PC' } }],
                            short_screenshots: [],
                            slug: 'factorio-space-age',
                        },
                        {
                            id: 91004,
                            name: 'Balatro',
                            background_image: 'https://img.local/balatro.png',
                            added: 1950,
                            rating: 4.72,
                            ratings_count: 2100,
                            metacritic: 90,
                            released: '2024-02-20',
                            genres: [{ name: 'Indie' }, { name: 'Strategy' }],
                            tags: [{ name: 'Roguelike' }],
                            platforms: [{ platform: { id: 7, name: 'Nintendo Switch' } }, { platform: { id: 4, name: 'PC' } }],
                            short_screenshots: [],
                            slug: 'balatro',
                        },
                    ],
                    count: 10,
                }),
            })
        })

        await page.route('**/proxy/hltb', async (route) => {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    data: [
                        {
                            game_name: 'Hollow Knight: Silksong',
                            game_image: '',
                            comp_main: 30 * 3600,
                            comp_plus: 45 * 3600,
                            comp_100: 65 * 3600,
                        },
                    ],
                }),
            })
        })

        await page.route('**/proxy/rawg/details', async (route) => {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    details: {
                        name: 'Metroid Prime 4: Beyond',
                        description_raw: 'Aventura sci-fi em primeira pessoa.',
                        metacritic: 92,
                        trailers: [],
                    },
                }),
            })
        })

        await page.route('**/proxy/youtube', async (route) => {
            await route.fulfill({
                status: 404,
                contentType: 'application/json',
                body: JSON.stringify({ error: 'Mocked no video' }),
            })
        })
    }

    // 5. Intercepta imagens fictícias e CDNs terciários lentos (mantendo supabase-js e Chart.js reais)
    await page.route('https://img.local/**', (route) =>
        route.fulfill({ status: 200, contentType: 'image/png', body: TINY_PNG })
    )
    await page.route('https://ui-avatars.com/**', (route) =>
        route.fulfill({ status: 200, contentType: 'image/png', body: TINY_PNG })
    )
    await page.route('https://placehold.co/**', (route) =>
        route.fulfill({ status: 200, contentType: 'image/png', body: TINY_PNG })
    )
    await page.route('https://unpkg.com/**', (route) =>
        route.fulfill({
            status: 200,
            contentType: 'application/javascript',
            body: `window.WinBox = window.WinBox || function MockWinBox(opts) {
                const root = document.createElement('div');
                root.className = 'winbox mock-winbox';
                root.style.cssText = 'position:fixed;right:16px;bottom:16px;width:640px;height:420px;z-index:9000;background:#111;';
                const body = document.createElement('div');
                body.className = 'wb-body';
                body.style.cssText = 'position:relative;width:100%;height:100%;';
                root.appendChild(body);
                document.body.appendChild(root);
                this.body = body;
                this.min = false;
                this.setTitle = (t) => { root.dataset.title = String(t || ''); };
                this.addControl = () => {};
                this.minimize = () => { this.min = true; if (opts && opts.onminimize) opts.onminimize.call(this); };
                this.maximize = () => {};
                this.close = () => { root.remove(); if (opts && opts.onclose) opts.onclose.call(this); };
            };`,
        })
    )
    await page.route('https://cdn.sheetjs.com/**', (route) =>
        route.fulfill({ status: 200, contentType: 'application/javascript', body: 'window.XLSX = window.XLSX || {};' })
    )
    await page.route('https://api.mymemory.translated.net/**', (route) => {
        const u = new URL(route.request().url())
        const q = u.searchParams.get('q') || ''
        route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ responseData: { translatedText: q }, responseStatus: 200 }),
        })
    })
    await page.route('https://www.cheapshark.com/**', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) })
    )
    await page.route('https://fonts.googleapis.com/**', (route) =>
        route.fulfill({ status: 200, contentType: 'text/css', body: '' })
    )
    await page.route('https://fonts.gstatic.com/**', (route) =>
        route.fulfill({ status: 200, contentType: 'font/woff2', body: '' })
    )
    await page.route('https://cdnjs.cloudflare.com/**', (route) =>
        route.fulfill({ status: 200, contentType: 'text/css', body: '' })
    )
    await page.route('https://cdn.jsdelivr.net/**', async (route) => {
        const reqUrl = route.request().url()
        if (cdnMemoryCache.has(reqUrl)) {
            const cached = cdnMemoryCache.get(reqUrl)
            return route.fulfill({
                status: cached.status,
                contentType: cached.contentType,
                body: cached.body,
            })
        }
        let lastErr = null
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                const resp = await route.fetch({ timeout: 8000 })
                const body = await resp.body()
                const contentType = resp.headers()['content-type'] || 'application/javascript'
                cdnMemoryCache.set(reqUrl, { status: resp.status(), contentType, body })
                return route.fulfill({ status: resp.status(), contentType, body })
            } catch (err) {
                lastErr = err
            }
        }
        throw lastErr
    })

    // Mock coerente por título para /proxy/rawg/details (pode ser sobrescrito por rotas específicas nos testes)
    const buildRichDetailsForTitle = (rawName) => {
        const name = String(rawName || '').trim()
        const lower = name.toLowerCase()
        const makeShots = (slug) => [
            { image: `https://shots.mock.local/${slug}-1.svg` },
            { image: `https://shots.mock.local/${slug}-2.svg` },
            { image: `https://shots.mock.local/${slug}-3.svg` },
            { image: `https://shots.mock.local/${slug}-4.svg` },
        ]
        if (lower.includes('celeste')) {
            return {
                name: 'Celeste',
                description_raw:
                    'Ajude Madeline a enfrentar seus demônios internos em sua jornada até o topo da Montanha Celeste, um jogo de plataforma de precisão feito à mão com mais de 700 telas desafiadoras.',
                released: '2018-01-25',
                developers: [{ name: 'Extremely OK Games' }],
                publishers: [{ name: 'Maddy Makes Games' }],
                esrb_rating: { name: 'Everyone 10+' },
                rating: 4.5,
                genres: [{ name: 'Platformer' }, { name: 'Indie' }],
                tags: [{ name: 'Precision Platformer' }, { name: 'Pixel Art' }, { name: 'Great Soundtrack' }],
                short_screenshots: makeShots('celeste'),
            }
        }
        if (lower.includes('#blud') || lower.includes('blud')) {
            return {
                name: '#BLUD',
                description_raw:
                    'Salve seus amigos, enfrente o apocalipse vampírico e sobreviva aos horrores do treino de hóquei em um dungeon crawler desenhado à mão com estética de desenho animado dos anos 90.',
                released: '2024-06-18',
                developers: [{ name: 'Exit 73 Studios' }],
                publishers: [{ name: 'Humble Games' }],
                esrb_rating: { name: 'Teen' },
                rating: 4.3,
                genres: [{ name: 'Action' }, { name: 'Adventure' }, { name: 'Indie' }],
                tags: [{ name: 'Hand-Drawn' }, { name: 'Dungeon Crawler' }, { name: 'Vampires' }],
                short_screenshots: makeShots('blud'),
            }
        }
        if (lower.includes('bloodborne')) {
            return {
                name: 'Bloodborne',
                description_raw:
                    'Cace seus pesadelos na cidade gótica de Yharnam, tomada por uma praga ancestral, combinando combate agressivo, atmosfera opressora e exploração interconectada.',
                released: '2015-03-24',
                developers: [{ name: 'FromSoftware' }],
                publishers: [{ name: 'Sony Computer Entertainment' }],
                esrb_rating: { name: 'Mature' },
                rating: 4.7,
                genres: [{ name: 'Action' }, { name: 'RPG' }],
                tags: [{ name: 'Souls-like' }, { name: 'Gothic Horror' }, { name: 'Dark Fantasy' }],
                short_screenshots: makeShots('bloodborne'),
            }
        }
        if (lower.includes('hollow knight')) {
            return {
                name: 'Hollow Knight',
                description_raw:
                    'Forje seu próprio caminho em Hollow Knight, uma aventura de ação clássica em 2D através de um vasto reino subterrâneo interconectado de insetos e heróis.',
                released: '2017-02-24',
                developers: [{ name: 'Team Cherry' }],
                publishers: [{ name: 'Team Cherry' }],
                esrb_rating: { name: 'Everyone 10+' },
                rating: 4.6,
                genres: [{ name: 'Metroidvania' }, { name: 'Action' }, { name: 'Indie' }],
                tags: [{ name: 'Atmospheric' }, { name: 'Hand-Drawn' }, { name: 'Difficult' }],
                short_screenshots: makeShots('hollow'),
            }
        }
        if (lower.includes('elden ring')) {
            return {
                name: 'Elden Ring',
                description_raw:
                    'Erga-se, Maculado, e seja guiado pela graça para portar o poder do Anel Prístino e se tornar um Lorde Prístino nas Terras Intermédias.',
                released: '2022-02-25',
                developers: [{ name: 'FromSoftware' }],
                publishers: [{ name: 'Bandai Namco' }],
                esrb_rating: { name: 'Mature' },
                rating: 4.6,
                genres: [{ name: 'Action' }, { name: 'RPG' }],
                tags: [{ name: 'Open World' }, { name: 'Souls-like' }, { name: 'Dark Fantasy' }],
                short_screenshots: makeShots('elden'),
            }
        }
        return {
            name: name || 'Jogo do Acervo',
            description_raw: `Exploração completa e desafios marcantes em ${name || 'seu acervo GameVault'}, com visual atmosférico e progressão memorável.`,
            released: '2023-09-14',
            developers: [{ name: 'GameVault Studio' }],
            publishers: [{ name: 'Vault Interactive' }],
            esrb_rating: { name: 'Teen' },
            rating: 4.4,
            genres: [{ name: 'Action' }, { name: 'Adventure' }],
            tags: [{ name: 'Singleplayer' }, { name: 'Story Rich' }],
            short_screenshots: makeShots('generic'),
        }
    }

    await page.route('https://shots.mock.local/**', (route) => {
        const url = route.request().url()
        const palette = url.includes('celeste')
            ? ['#3b0764', '#0f172a', '#f472b6', 'MOUNT CELESTE']
            : url.includes('blud')
                ? ['#4c0519', '#111827', '#f43f5e', '#BLUD ARENA']
                : url.includes('bloodborne')
                    ? ['#3f0d12', '#0b0a12', '#f59e0b', 'YHARNAM NIGHT']
                    : ['#172554', '#0b1020', '#22d3ee', 'GAMEVAULT HD']
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${palette[0]}"/><stop offset="100%" stop-color="${palette[1]}"/></linearGradient></defs><rect width="640" height="360" fill="url(#g)"/><circle cx="490" cy="110" r="130" fill="${palette[2]}" opacity="0.32"/><text x="36" y="314" fill="rgba(255,255,255,0.88)" font-family="Segoe UI, Arial, sans-serif" font-size="22" font-weight="700">${palette[3]}</text></svg>`
        route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svg })
    })

    await page.route('**/proxy/rawg/details', async (route) => {
        let gameName = ''
        try {
            gameName = route.request().postDataJSON()?.gameName || ''
        } catch {
            gameName = ''
        }
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ details: { trailers: [], ...buildRichDetailsForTitle(gameName) } }),
        })
    })

    return { db, tracker }
}

module.exports = {
    SUPABASE_HOST,
    STORAGE_KEY,
    setupMockSupabase,
}
