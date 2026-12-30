import {
    TV_CHANNELS,
    DISCOVERY_CHANNELS,
    ALL_TV_CHANNELS,
    FORBIDDEN_TV_BRANDS,
    MAX_TV_HISTORY_ITEMS,
    computeTickerDurationSeconds,
    normalizeGameTitleKey,
    filterUndiscoveredGames,
    pushHistoryEntry,
    stepHistoryBack,
    stepHistoryForward,
    buildUpNextQueue,
    buildDiverseEPGSchedule,
    detectPlaybackLoopWrap,
    buildRecentReleasesCascadeParams,
    filterQualityRecentCandidates,
    buildGallerySlides,
    resolveGallerySlideAtTime,
    createVideoPlaylistSession,
    stepVideoPlaylist,
    markPlaylistVideoFailed,
    DISCOVERY_FORMAT_FILTERS,
    normalizeDiscoveryFormatFilter,
    resolveDiscoveryForcedFormat,
    filterTVGamesByQuery,
    shouldAutoHideTVHud,
    buildRadioModeDisplayModel,
} from '../../../../js/utils/tvHelpers.js'
import { tvState, recordHistoryEntry, goHistoryBack } from '../../../../js/modules/tv/state.js'

describe('tvHelpers — Rebranding Autoral & Velocidade Legível do Ticker', () => {
    test('TV_CHANNELS contém os 6 canais oficiais sem nenhuma marca de terceiros', () => {
        const entries = Object.entries(TV_CHANNELS)
        expect(entries).toHaveLength(6)

        const expectedNums = ['CH 101', 'CH 102', 'CH 103', 'CH 104', 'CH 105', 'CH 106']
        expect(entries.map(([, meta]) => meta.num)).toEqual(expectedNums)

        const allText = entries
            .map(([, meta]) => `${meta.num} ${meta.label} ${meta.desc}`)
            .join(' ')
            .toLowerCase()

        for (const brand of FORBIDDEN_TV_BRANDS) {
            expect(allText).not.toMatch(new RegExp(`\\b${brand}\\b`, 'i'))
        }

        expect(TV_CHANNELS.MIX.label).toBe('VAULT MIX')
        expect(TV_CHANNELS.TRAILER.label).toBe('CINE VAULT')
        expect(TV_CHANNELS.GAMEPLAY.label).toBe('ARENA PLAY')
        expect(TV_CHANNELS['ANÁLISE'].label).toBe('VAULT REVIEWS')
        expect(TV_CHANNELS.ARTWORK.label).toBe('MUSEU HD')
        expect(TV_CHANNELS.OST.label).toBe('VAULT OST')
    })

    test('computeTickerDurationSeconds respeita piso mínimo de 35s em mensagens curtas', () => {
        expect(computeTickerDurationSeconds([])).toBe(35)
        expect(computeTickerDurationSeconds(['VAULT NETWORK AO VIVO'])).toBe(35)
    })

    test('computeTickerDurationSeconds escala proporcionalmente (~45 px/s) para listas longas', () => {
        const msgs = [
            'VAULT NETWORK HD • 120 JOGOS NO ACERVO (45 FINALIZADOS)',
            'RADAR DE BACKLOG: 38 JOGOS AGUARDANDO SUA PROXIMA SESSAO',
            'EM CAMPANHA ATIVA: ZELDA TEARS OF THE KINGDOM • PERSONA 5 ROYAL • ELDEN RING',
            'ACLAMACAO CRITICA: SUPER MARIO ODYSSEY LIDERA COM METACRITIC 97',
            'COTACAO DO COFRE: FINAL FANTASY VII REBIRTH E O ITEM DE MAIOR VALOR (R$ 399,90)',
            'HYPE MONITOR: 12 JOGOS NA SUA LISTA DE DESEJOS',
        ]
        const duration = computeTickerDurationSeconds(msgs)
        expect(duration).toBeGreaterThanOrEqual(70)
        expect(duration).toBeLessThanOrEqual(160)
    })

    test('computeTickerDurationSeconds utiliza largura real medida do DOM quando informada', () => {
        // Track duplicado tem 5400px totais -> 1 loop percorre 2700px -> a 45 px/s = 60s
        expect(computeTickerDurationSeconds(['a'], { measuredTotalWidthPx: 5400 })).toBe(60)
        // Largura pequena ainda respeita piso de 35s
        expect(computeTickerDurationSeconds(['a'], { measuredTotalWidthPx: 1200 })).toBe(35)
    })

    test('DISCOVERY_CHANNELS (CH 201-204) e ALL_TV_CHANNELS são autorais, marcados isDiscovery e livres de marcas', () => {
        const discEntries = Object.entries(DISCOVERY_CHANNELS)
        expect(discEntries).toHaveLength(4)
        expect(discEntries.map(([, meta]) => meta.num)).toEqual(['CH 201', 'CH 202', 'CH 203', 'CH 204'])
        expect(discEntries.map(([, meta]) => meta.label)).toEqual([
            'RADAR DNA',
            'ESTREIAS',
            'ACLAMADOS 85+',
            'PÉROLAS INDIE',
        ])
        for (const [, meta] of discEntries) {
            expect(meta.isDiscovery).toBe(true)
        }

        const allEntries = Object.entries(ALL_TV_CHANNELS)
        expect(allEntries).toHaveLength(10)
        const allText = allEntries
            .map(([, meta]) => `${meta.num} ${meta.label} ${meta.desc}`)
            .join(' ')
            .toLowerCase()
        for (const brand of FORBIDDEN_TV_BRANDS) {
            expect(allText).not.toMatch(new RegExp(`\\b${brand}\\b`, 'i'))
        }
    })

    test('normalizeGameTitleKey normaliza acentos, pontuação e sufixos de edição', () => {
        expect(normalizeGameTitleKey('The Witcher 3: Wild Hunt — Game of the Year Edition')).toBe('thewitcher3wildhunt')
        expect(normalizeGameTitleKey('The Witcher 3: Wild Hunt GOTY')).toBe('thewitcher3wildhunt')
        expect(normalizeGameTitleKey('Okami HD')).toBe('okami')
        expect(normalizeGameTitleKey('Pokémon Legends: Arceus (Remastered)')).toBe('pokemonlegendsarceus')
        expect(normalizeGameTitleKey("Death Stranding Director's Cut")).toBe('deathstranding')
        expect(normalizeGameTitleKey('Persona 5 Royal - Definitive Edition')).toBe('persona5royal')
        expect(normalizeGameTitleKey('Cyberpunk 2077 Deluxe Edition')).toBe('cyberpunk2077')
        expect(normalizeGameTitleKey('Hollow Knight Complete Edition')).toBe('hollowknight')
    })

    test('filterUndiscoveredGames remove jogos de qualquer lista do usuário, ignorados e duplicatas', () => {
        const userGames = [
            { title: 'Elden Ring', status: 'Coleção' },
            { title: 'Hollow Knight', status: 'Vendido' },
            { title: 'Metroid Prime 4: Beyond', status: 'Desejado' },
            { title: 'Death Stranding', status: 'Backlog' },
        ]
        const candidates = [
            { id: 1, name: 'Elden Ring GOTY' }, // já na Coleção
            { id: 2, name: 'Hollow Knight: Complete Edition' }, // já Vendido
            { id: 3, name: 'Metroid Prime 4: Beyond' }, // já Desejado
            { id: 4, name: "Death Stranding Director's Cut" }, // já Backlog
            { id: 5, name: 'Ignored Game' }, // em ignoredIds
            { id: 6, name: 'Hades II' }, // válido
            { id: 7, name: 'Hades II Deluxe Edition' }, // duplicata do candidato #6
            { id: 8, name: 'Balatro' }, // válido
        ]

        const filtered = filterUndiscoveredGames(candidates, userGames, [5])
        expect(filtered.map((g) => g.id)).toEqual([6, 8])
    })

    test('Motor de histórico com cursor navega para trás/frente sem corromper ordem e respeita teto de 50', () => {
        let state = { items: [], cursor: -1 }
        state = pushHistoryEntry(state, { id: 'v1', game: { title: 'A' }, format: 'TRAILER' })
        state = pushHistoryEntry(state, { id: 'v2', game: { title: 'B' }, format: 'GAMEPLAY' })
        state = pushHistoryEntry(state, { id: 'v3', game: { title: 'C' }, format: 'OST' })
        expect(state.cursor).toBe(2)
        expect(state.items.map((i) => i.id)).toEqual(['v1', 'v2', 'v3'])

        // Voltar preserva a ordem cronológica exata (sem rotacionar/unshift)
        const back1 = stepHistoryBack(state)
        expect(back1.entry.id).toBe('v2')
        expect(back1.state.cursor).toBe(1)
        expect(back1.state.items.map((i) => i.id)).toEqual(['v1', 'v2', 'v3'])

        const back2 = stepHistoryBack(back1.state)
        expect(back2.entry.id).toBe('v1')
        expect(back2.state.cursor).toBe(0)

        // No início, voltar retorna null sem alterar cursor
        const backLimit = stepHistoryBack(back2.state)
        expect(backLimit.entry).toBeNull()
        expect(backLimit.state.cursor).toBe(0)

        // Avançar segue até o topo
        const fwd1 = stepHistoryForward(back2.state)
        expect(fwd1.entry.id).toBe('v2')
        expect(fwd1.state.cursor).toBe(1)

        // Novo item a partir do meio trunca o "futuro" (v3) mantendo cronologia limpa
        const branched = pushHistoryEntry(fwd1.state, { id: 'v4', game: { title: 'D' }, format: 'TRAILER' })
        expect(branched.items.map((i) => i.id)).toEqual(['v1', 'v2', 'v4'])
        expect(branched.cursor).toBe(2)

        // Respeita limite de 50 itens
        let big = { items: [], cursor: -1 }
        for (let i = 1; i <= 60; i++) {
            big = pushHistoryEntry(big, { id: `v${i}`, game: { title: `G${i}` }, format: 'TRAILER' })
        }
        expect(big.items).toHaveLength(50)
        expect(big.items[0].id).toBe('v11')
        expect(big.items[49].id).toBe('v60')
        expect(big.cursor).toBe(49)
    })

    test('MAX_TV_HISTORY_ITEMS é exportado corretamente e js/modules/tv/state.js importa tvHelpers sem erro', () => {
        expect(typeof MAX_TV_HISTORY_ITEMS).toBe('number')
        expect(MAX_TV_HISTORY_ITEMS).toBeGreaterThan(0)

        tvState.history = { items: [], cursor: -1 }
        recordHistoryEntry({ id: 'esm-1', game: { title: 'Zelda' }, format: 'TRAILER' })
        recordHistoryEntry({ id: 'esm-2', game: { title: 'Elden Ring' }, format: 'GAMEPLAY' })
        const prev = goHistoryBack()
        expect(prev?.id).toBe('esm-1')
    })

    test('buildUpNextQueue monta fila de 4-6 jogos distintos excluindo o jogo atual e priorizando não-recentes', () => {
        const pool = [
            { id: '1', title: 'Zelda', platform: 'Nintendo Switch' },
            { id: '2', title: 'Elden Ring', platform: 'PlayStation 5' },
            { id: '3', title: 'Hollow Knight', platform: 'PC' },
            { id: '4', title: 'Celeste', platform: 'PC' },
            { id: '5', title: 'Astro Bot', platform: 'PlayStation 5' },
            { id: '6', title: 'Persona 5 Royal', platform: 'Xbox Series X/S' },
            { id: '7', title: 'Metroid Prime 4', platform: 'Nintendo Switch 2' },
        ]
        const queue = buildUpNextQueue(pool, pool[0], { recentTitles: ['Elden Ring'], limit: 5 })
        expect(queue).toHaveLength(5)
        expect(queue.some((g) => g.title === 'Zelda')).toBe(false)
        const uniqueTitles = new Set(queue.map((g) => g.title))
        expect(uniqueTitles.size).toBe(5)
        // 'Elden Ring' (recente) não deve ocupar a 1ª posição quando há 5 não-recentes
        expect(queue[0].title).not.toBe('Elden Ring')

        // Pool vazio retorna []
        expect(buildUpNextQueue([], null)).toEqual([])
    })

    test('buildDiverseEPGSchedule distribui jogos distintos entre os 6 canais quando o pool tem variedade', () => {
        const pool = [
            { id: '1', title: 'Zelda' },
            { id: '2', title: 'Elden Ring' },
            { id: '3', title: 'Hollow Knight' },
            { id: '4', title: 'Celeste' },
            { id: '5', title: 'Astro Bot' },
            { id: '6', title: 'Persona 5 Royal' },
            { id: '7', title: 'Super Mario Odyssey' },
        ]
        const schedule = buildDiverseEPGSchedule(TV_CHANNELS, pool, {
            activeChannel: 'MIX',
            activeGame: pool[0],
        })
        const channelKeys = Object.keys(TV_CHANNELS)
        expect(Object.keys(schedule)).toEqual(channelKeys)
        expect(schedule.MIX.nowGame.title).toBe('Zelda')

        const nowTitles = channelKeys.map((k) => schedule[k].nowGame.title)
        expect(new Set(nowTitles).size).toBe(6)

        for (const k of channelKeys) {
            expect(schedule[k].nextGame.title).not.toBe(schedule[k].nowGame.title)
        }
    })

    test('detectPlaybackLoopWrap detecta loop silencioso de Shorts e ignora seek manual ou reprodução normal', () => {
        // Loop real: estava no final (58.8s de 60s) e voltou abruptamente para 0.4s sem seek manual
        expect(
            detectPlaybackLoopWrap({
                prevTime: 58.8,
                currentTime: 0.4,
                duration: 60,
                manualSeekAt: 0,
                now: 10000,
            }),
        ).toBe(true)

        // Loop real em vídeo curto (~15s): 13.5s -> 1.2s
        expect(
            detectPlaybackLoopWrap({
                prevTime: 13.5,
                currentTime: 1.2,
                duration: 15,
                manualSeekAt: 1000,
                now: 6000,
            }),
        ).toBe(true)

        // Seek manual recente (<= 2500ms) NÃO deve disparar loop
        expect(
            detectPlaybackLoopWrap({
                prevTime: 59,
                currentTime: 0.5,
                duration: 60,
                manualSeekAt: 9000,
                now: 10000,
            }),
        ).toBe(false)

        // Reprodução normal avançando
        expect(
            detectPlaybackLoopWrap({
                prevTime: 25,
                currentTime: 25.5,
                duration: 60,
                manualSeekAt: 0,
                now: 10000,
            }),
        ).toBe(false)

        // Vídeo longo (> 180s) NUNCA deve disparar wraparound automático mesmo se voltar perto do início
        expect(
            detectPlaybackLoopWrap({
                prevTime: 3598,
                currentTime: 1.0,
                duration: 3600,
                manualSeekAt: 0,
                now: 10000,
            }),
        ).toBe(false)

        // Short escapado (<= 180s, ex.: 45s) continua detectando loop silencioso
        expect(
            detectPlaybackLoopWrap({
                prevTime: 44.5,
                currentTime: 0.5,
                duration: 45,
                manualSeekAt: 0,
                now: 10000,
            }),
        ).toBe(true)

        // Duração inválida ou muito curta (< 5s) retorna false
        expect(
            detectPlaybackLoopWrap({
                prevTime: 3,
                currentTime: 0.1,
                duration: 0,
                manualSeekAt: 0,
                now: 10000,
            }),
        ).toBe(false)
        expect(
            detectPlaybackLoopWrap({
                prevTime: 3.8,
                currentTime: 0.2,
                duration: 4,
                manualSeekAt: 0,
                now: 10000,
            }),
        ).toBe(false)
    })

    test('buildRecentReleasesCascadeParams gera 3 níveis progressivos (12m+meta75 -> 18m sem meta -> 24m rating)', () => {
        const refDate = new Date('2026-06-15T12:00:00Z')
        const levels = buildRecentReleasesCascadeParams(refDate)
        expect(levels).toHaveLength(3)

        // Nível 1 (Estrito)
        expect(levels[0].level).toBe(1)
        expect(levels[0].params.dates).toBe('2025-06-15,2026-06-15')
        expect(levels[0].params.ordering).toBe('-added')
        expect(levels[0].params.metacritic).toBe('75,100')
        expect(levels[0].params.page_size).toBe(40)

        // Nível 2 (Relaxado: 18 meses sem trava de metacritic)
        expect(levels[1].level).toBe(2)
        expect(levels[1].params.dates).toBe('2024-12-17,2026-06-15')
        expect(levels[1].params.ordering).toBe('-added')
        expect(levels[1].params.metacritic).toBeUndefined()

        // Nível 3 (Garantia: 24 meses por rating sem trava de metacritic)
        expect(levels[2].level).toBe(3)
        expect(levels[2].params.dates).toBe('2024-06-15,2026-06-15')
        expect(levels[2].params.ordering).toBe('-rating')
        expect(levels[2].params.metacritic).toBeUndefined()
    })

    test('filterQualityRecentCandidates descarta jogos sem imagem ou shovelware e preserva lançamentos relevantes', () => {
        const candidates = [
            { id: 1, name: 'No Image Game', background_image: '', added: 500, rating: 4.5 },
            { id: 2, name: 'Shovelware', background_image: 'https://img/s.jpg', added: 4, rating: 1.8, metacritic: null },
            { id: 3, name: 'Hype Launch', background_image: 'https://img/h.jpg', added: 120, rating: 0, metacritic: null },
            { id: 4, name: 'Rated Gem', background_image: 'https://img/r.jpg', added: 5, rating: 3.9, metacritic: null },
            { id: 5, name: 'Critic Pick', background_image: 'https://img/c.jpg', added: 2, rating: 0, metacritic: 78 },
        ]
        const filtered = filterQualityRecentCandidates(candidates)
        expect(filtered.map((g) => g.name)).toEqual(['Hype Launch', 'Rated Gem', 'Critic Pick'])
    })

    test('buildGallerySlides deduplica, limita a 8, gera 3 enquadramentos se só houver 1 imagem e garante piso >= 48s', () => {
        // Caso 1: apenas 1 imagem válida (jogo clássico sem screenshots extras)
        const single = buildGallerySlides(['https://img/doom.jpg', 'javascript:alert(1)', ''], 'Ultimate Doom')
        expect(single.slides).toHaveLength(3)
        expect(new Set(single.slides.map((s) => s.preset)).size).toBe(3)
        expect(single.slideDurationSec).toBeGreaterThanOrEqual(7)
        expect(single.totalDurationSec).toBeGreaterThanOrEqual(48)

        // Caso 2: 10 imagens (com duplicata) -> limita a 8 únicas e alterna presets Ken Burns
        const rawMany = [
            'https://img/1.jpg',
            'https://img/2.jpg',
            'https://img/2.jpg',
            'https://img/3.jpg',
            'https://img/4.jpg',
            'https://img/5.jpg',
            'https://img/6.jpg',
            'https://img/7.jpg',
            'https://img/8.jpg',
            'https://img/9.jpg',
        ]
        const many = buildGallerySlides(rawMany, 'Elden Ring')
        expect(many.slides).toHaveLength(8)
        expect(many.slides[0].url).toBe('https://img/1.jpg')
        expect(many.slides[1].preset).not.toBe(many.slides[0].preset)
        expect(many.totalDurationSec).toBeGreaterThanOrEqual(48)
    })

    test('resolveGallerySlideAtTime calcula índice ativo com precisão para reprodução e seek manual', () => {
        expect(resolveGallerySlideAtTime(0, 6, 8)).toBe(0)
        expect(resolveGallerySlideAtTime(7.9, 6, 8)).toBe(0)
        expect(resolveGallerySlideAtTime(8.0, 6, 8)).toBe(1)
        expect(resolveGallerySlideAtTime(25.0, 6, 8)).toBe(3)
        // Com 3 slides de 8s dentro de 48s, faz loop suave dos slides
        expect(resolveGallerySlideAtTime(24.0, 3, 8)).toBe(0)
        expect(resolveGallerySlideAtTime(32.5, 3, 8)).toBe(1)
        expect(resolveGallerySlideAtTime(-5, 3, 8)).toBe(0)
    })

    test('createVideoPlaylistSession deduplica videoIds, valida startIndex e retorna null se vazio', () => {
        const game = { id: 'g1', title: 'Chrono Trigger' }
        expect(createVideoPlaylistSession({ game, format: 'OST', videoIds: [] })).toBeNull()
        expect(createVideoPlaylistSession({ game, format: 'OST', videoIds: ['', null] })).toBeNull()

        const session = createVideoPlaylistSession({
            game,
            format: 'OST',
            videoIds: ['vid1', 'vid2', 'vid1', 'vid3'],
            startIndex: 10,
            isDiscovery: false,
        })
        expect(session).not.toBeNull()
        expect(session.videoIds).toEqual(['vid1', 'vid2', 'vid3'])
        expect(session.index).toBe(2) // clamped ao último índice válido
        expect(session.failedIds).toEqual([])
        expect(session.format).toBe('OST')
        expect(session.game).toBe(game)
        expect(session.isDiscovery).toBe(false)
    })

    test('stepVideoPlaylist avança e retrocede com wrap suave, pula failedIds e retorna null se todos falharem', () => {
        const base = createVideoPlaylistSession({
            game: { title: 'Hollow Knight' },
            format: 'OST',
            videoIds: ['a', 'b', 'c'],
            startIndex: 0,
        })

        // Avanço sequencial + wrap (0 -> 1 -> 2 -> 0)
        const s1 = stepVideoPlaylist(base, 1)
        expect(s1.index).toBe(1)
        expect(s1.videoIds[s1.index]).toBe('b')

        const s2 = stepVideoPlaylist(s1, 1)
        expect(s2.index).toBe(2)

        const sWrap = stepVideoPlaylist(s2, 1)
        expect(sWrap.index).toBe(0)

        // Retrocesso com wrap (0 -> 2)
        const sBack = stepVideoPlaylist(sWrap, -1)
        expect(sBack.index).toBe(2)

        // Pula IDs marcados em failedIds
        const withFailedB = { ...base, index: 0, failedIds: ['b'] }
        const skipped = stepVideoPlaylist(withFailedB, 1)
        expect(skipped.index).toBe(2)
        expect(skipped.videoIds[skipped.index]).toBe('c')

        // Exaustão segura quando todos falharam
        const allFailed = { ...base, failedIds: ['a', 'b', 'c'] }
        expect(stepVideoPlaylist(allFailed, 1)).toBeNull()
        expect(stepVideoPlaylist(allFailed, -1)).toBeNull()
    })

    test('markPlaylistVideoFailed marca erro de forma imutável e resolve próximo vídeo válido ou null', () => {
        const base = createVideoPlaylistSession({
            game: { title: 'Elden Ring' },
            format: 'GAMEPLAY',
            videoIds: ['v1', 'v2', 'v3'],
            startIndex: 0,
        })

        const afterFail1 = markPlaylistVideoFailed(base, 'v1')
        expect(base.failedIds).toEqual([]) // imutável
        expect(afterFail1.failedIds).toEqual(['v1'])
        expect(afterFail1.index).toBe(1)
        expect(afterFail1.videoIds[afterFail1.index]).toBe('v2')

        const afterFail2 = markPlaylistVideoFailed(afterFail1, 'v2')
        expect(afterFail2.failedIds).toEqual(['v1', 'v2'])
        expect(afterFail2.index).toBe(2)

        const exhausted = markPlaylistVideoFailed(afterFail2, 'v3')
        expect(exhausted).toBeNull()
    })

    test('DISCOVERY_FORMAT_FILTERS lista 4 opções ordenadas e livres de marcas proibidas', () => {
        expect(DISCOVERY_FORMAT_FILTERS).toHaveLength(4)
        expect(DISCOVERY_FORMAT_FILTERS.map((f) => [f.key, f.label])).toEqual([
            ['mix', 'Mix'],
            ['review', 'Análises PT-BR'],
            ['gameplay', 'Gameplay'],
            ['trailer', 'Trailers'],
        ])

        const combined = DISCOVERY_FORMAT_FILTERS.map((f) => `${f.key} ${f.label}`)
            .join(' ')
            .toLowerCase()
        FORBIDDEN_TV_BRANDS.forEach((brand) => {
            expect(combined).not.toMatch(new RegExp(`\\b${brand}\\b`, 'i'))
        })
    })

    test('normalizeDiscoveryFormatFilter e resolveDiscoveryForcedFormat validam chaves e retornam formato canônico', () => {
        expect(normalizeDiscoveryFormatFilter('mix')).toBe('mix')
        expect(normalizeDiscoveryFormatFilter('review')).toBe('review')
        expect(normalizeDiscoveryFormatFilter('GAMEPLAY')).toBe('gameplay')
        expect(normalizeDiscoveryFormatFilter(' trailer ')).toBe('trailer')
        expect(normalizeDiscoveryFormatFilter('invalido')).toBe('mix')
        expect(normalizeDiscoveryFormatFilter(null)).toBe('mix')
        expect(normalizeDiscoveryFormatFilter(undefined)).toBe('mix')

        expect(resolveDiscoveryForcedFormat('mix')).toBeNull()
        expect(resolveDiscoveryForcedFormat('review')).toBe('ANÁLISE')
        expect(resolveDiscoveryForcedFormat('gameplay')).toBe('GAMEPLAY')
        expect(resolveDiscoveryForcedFormat('trailer')).toBe('TRAILER')
        expect(resolveDiscoveryForcedFormat('desconhecido')).toBeNull()
    })

    test('filterTVGamesByQuery busca sem acento por título/plataforma, prioriza prefixo e não muta origem', () => {
        const games = [
            { id: '1', title: 'Super Mario Odyssey', platform: 'Nintendo Switch', status: 'Coleção' },
            { id: '2', title: 'Mario Kart 8 Deluxe', platform: 'Nintendo Switch', status: 'Jogando' },
            { id: '3', title: 'A Plague Tale: Réquiem', platform: 'PlayStation 5', status: 'Backlog' },
            { id: '4', title: 'Hollow Knight', platform: 'PC', status: 'Platinado' },
        ]
        const snapshot = [...games]

        // Prefixo 'Mario Kart' vem antes de substring 'Super Mario'
        const resMario = filterTVGamesByQuery(games, 'mario')
        expect(resMario.map((g) => g.title)).toEqual(['Mario Kart 8 Deluxe', 'Super Mario Odyssey'])

        // Accent-insensitive ('requiem' encontra 'Réquiem')
        expect(filterTVGamesByQuery(games, 'requiem').map((g) => g.id)).toEqual(['3'])

        // Busca por plataforma
        expect(filterTVGamesByQuery(games, 'playstation').map((g) => g.id)).toEqual(['3'])

        // Limite maxResults e query vazia retornam []
        expect(filterTVGamesByQuery(games, 'nintendo', 1)).toHaveLength(1)
        expect(filterTVGamesByQuery(games, '   ')).toEqual([])
        expect(games).toEqual(snapshot)
    })

    test('shouldAutoHideTVHud retorna true somente em reprodução cinema limpa', () => {
        const cleanCinema = {
            isPlaying: true,
            isPaused: false,
            isDrawerOpen: false,
            isRadioMode: false,
            isPipMode: false,
            isPointerOverControls: false,
            isSearchFocused: false,
        }
        expect(shouldAutoHideTVHud(cleanCinema)).toBe(true)
        expect(shouldAutoHideTVHud({ ...cleanCinema, isPlaying: false })).toBe(false)
        expect(shouldAutoHideTVHud({ ...cleanCinema, isPaused: true })).toBe(false)
        expect(shouldAutoHideTVHud({ ...cleanCinema, isDrawerOpen: true })).toBe(false)
        expect(shouldAutoHideTVHud({ ...cleanCinema, isRadioMode: true })).toBe(false)
        expect(shouldAutoHideTVHud({ ...cleanCinema, isPipMode: true })).toBe(false)
        expect(shouldAutoHideTVHud({ ...cleanCinema, isPointerOverControls: true })).toBe(false)
        expect(shouldAutoHideTVHud({ ...cleanCinema, isSearchFocused: true })).toBe(false)
    })

    test('buildRadioModeDisplayModel extrai metadados seguros para o Modo Rádio / Ouvir', () => {
        const model = buildRadioModeDisplayModel(
            {
                game: {
                    title: 'Chrono Trigger',
                    platform: 'Super Nintendo',
                    metacritic: 95,
                    image_url: 'https://cdn.example.com/chrono.jpg',
                },
                format: 'OST',
                isDiscovery: false,
            },
            TV_CHANNELS.OST,
        )
        expect(model).toEqual({
            title: 'Chrono Trigger',
            subtitle: 'Super Nintendo · Trilha OST',
            channelLabel: 'CH 106 • VAULT OST',
            formatLabel: 'Trilha OST',
            coverUrl: 'https://cdn.example.com/chrono.jpg',
            platform: 'Super Nintendo',
            metacritic: 95,
            isDiscovery: false,
        })

        // Fallback seguro quando sem mídia ativa
        const emptyModel = buildRadioModeDisplayModel(null, TV_CHANNELS.MIX)
        expect(emptyModel.title).toBe('Sintonizando acervo...')
        expect(emptyModel.channelLabel).toBe('CH 101 • VAULT MIX')
        expect(emptyModel.coverUrl).toBe('')
    })
})
