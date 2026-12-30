const { test, expect } = require('@playwright/test')
const { setupMockSupabase } = require('./fixtures/mockSupabase')

test.describe('GameVault E2E — Fluxos Reais com Isolamento Total de Supabase', () => {
    test('1. Boot limpo & integridade: GET /health 200, zero pageerrors, zero console.error e zero 404/500 locais', async ({
        page,
        request,
    }) => {
        test.setTimeout(60000)
        const healthRes = await request.get('/health')
        expect(healthRes.status()).toBe(200)
        const healthBody = await healthRes.json()
        expect(healthBody.status).toBe('ok')

        const pageErrors = []
        const consoleErrors = []
        const cspViolations = []
        const failedLocalResponses = []
        const requestedUrls = []

        page.on('pageerror', (err) => pageErrors.push(err.message))
        page.on('console', (msg) => {
            if (msg.type() === 'error') {
                const txt = msg.text()
                consoleErrors.push(txt)
                if (txt.toLowerCase().includes('content security policy')) {
                    cspViolations.push(txt)
                }
            }
        })
        page.on('request', (req) => requestedUrls.push(req.url()))
        page.on('response', (res) => {
            if (res.url().startsWith('http://localhost:5500/') && res.status() >= 400) {
                failedLocalResponses.push(`${res.status()} ${res.url()}`)
            }
        })

        const { tracker } = await setupMockSupabase(page)
        const youtubeQueries = []
        const youtubePayloads = []
        const discoverPayloads = []
        page.on('request', (req) => {
            if (req.url().includes('/proxy/rawg/discover') && req.method() === 'POST') {
                try {
                    discoverPayloads.push(req.postDataJSON() || {})
                } catch {
                    // ignora
                }
            }
        })
        await page.route('**/proxy/youtube', (route) => {
            let query = ''
            let lang = null
            try {
                const body = route.request().postDataJSON() || {}
                query = String(body.query || '').toLowerCase()
                lang = body.lang || null
            } catch {
                query = ''
            }
            if (query) {
                youtubeQueries.push(query)
                youtubePayloads.push({ query, lang })
            }
            const isOst = query.includes('ost')
            const isReview = query.includes('analise') || query.includes('review') || lang === 'pt-BR'
            const videos = isOst
                ? [
                      {
                          id: 'ostTrack001',
                          title: 'Jump Up, Super Star! — Full Official Soundtrack (Extended)',
                          channel: 'Nintendo Music Archive',
                          duration: '4:09',
                          views: '14M views',
                          thumbnail: 'https://i.ytimg.com/vi/ostTrack001/hqdefault.jpg',
                      },
                      {
                          id: 'ostTrack002',
                          title: 'Steam Gardens — Wooded Kingdom Theme OST',
                          channel: 'Nintendo Music Archive',
                          duration: '3:42',
                          views: '6.2M views',
                          thumbnail: 'https://i.ytimg.com/vi/ostTrack002/hqdefault.jpg',
                      },
                      {
                          id: 'ostTrack003',
                          title: 'Fossil Falls — Cascade Kingdom Orchestral OST',
                          channel: 'Nintendo Music Archive',
                          duration: '3:55',
                          views: '5.1M views',
                          thumbnail: 'https://i.ytimg.com/vi/ostTrack003/hqdefault.jpg',
                      },
                  ]
                : isReview
                  ? [
                        {
                            id: 'engIgn00001',
                            title: 'Super Mario Odyssey Review - IGN',
                            channel: 'IGN',
                            duration: '10:02',
                            views: '3.1M views',
                            thumbnail: 'https://i.ytimg.com/vi/engIgn00001/hqdefault.jpg',
                        },
                        {
                            id: 'ptBrRev0001',
                            title: 'Análise Completa PT-BR — Vale a Pena Jogar?',
                            channel: 'Nautilus Reviews',
                            duration: '18:20',
                            views: '890K views',
                            thumbnail: 'https://i.ytimg.com/vi/ptBrRev0001/hqdefault.jpg',
                        },
                        {
                            id: 'ptBrRev0002',
                            title: 'Crítica sem Spoilers em Português — Obra-Prima?',
                            channel: 'Cogumelando',
                            duration: '14:15',
                            views: '410K views',
                            thumbnail: 'https://i.ytimg.com/vi/ptBrRev0002/hqdefault.jpg',
                        },
                    ]
                  : [
                        {
                            id: 'dQw4w9WgXcQ',
                            title: 'Official Gameplay Showcase & Deep Dive (4K 60fps)',
                            channel: 'Vault Gaming Studio',
                            duration: '12:34',
                            views: '2.4M views',
                            thumbnail: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
                        },
                        {
                            id: 'uHGShqcAHlQ',
                            title: 'Análise Completa PT-BR — Vale a Pena Jogar?',
                            channel: 'Nautilus Reviews',
                            duration: '18:20',
                            views: '890K views',
                            thumbnail: 'https://i.ytimg.com/vi/uHGShqcAHlQ/hqdefault.jpg',
                        },
                        {
                            id: 'E3Huy2cdih0',
                            title: 'Launch Trailer Oficial — Diretor Cut 4K',
                            channel: 'GameVault Trailers',
                            duration: '3:15',
                            views: '4.1M views',
                            thumbnail: 'https://i.ytimg.com/vi/E3Huy2cdih0/hqdefault.jpg',
                        },
                    ]
            const videoIds = videos.map((v) => v.id)
            return route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ videoId: videoIds[0], videoIds, videos }),
            })
        })
        await page.route('**/proxy/rawg/details', (route) =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    details: {
                        name: 'Super Mario Odyssey',
                        description_ptbr: 'Aventura 3D em mundos abertos com Mario e Cappy.',
                        metacritic: 97,
                        trailers: [],
                        short_screenshots: [
                            { image: 'https://img.local/shot-1.png' },
                            { image: 'https://img.local/shot-2.png' },
                            { image: 'https://img.local/shot-3.png' },
                        ],
                        screenshots: [
                            { image: 'https://img.local/shot-1.png' },
                            { image: 'https://img.local/shot-2.png' },
                            { image: 'https://img.local/shot-3.png' },
                        ],
                    },
                }),
            })
        )
        await page.route('https://api.mymemory.translated.net/**', (route) =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ responseStatus: 200, responseData: { translatedText: 'Descrição traduzida.' } }),
            })
        )
        await page.route('https://www.youtube.com/iframe_api', (route) =>
            route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
        )
        await page.route('https://i.ytimg.com/**', (route) =>
            route.fulfill({
                status: 200,
                contentType: 'image/png',
                body: Buffer.from(
                    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
                    'base64'
                ),
            })
        )

        await page.goto('/')

        await expect(page.locator('#globalLoader')).toHaveClass(/hidden/, { timeout: 15000 })
        await expect(page.locator('#appContainer')).toBeVisible()
        await expect(page.locator('.game-card')).toHaveCount(3) // Jogando, À venda, Platinado (Desejado fica na aba Desejados)

        // 1a. Zero via.placeholder.com em requisições ou no DOM + lazy-load garante que WinBox, SheetJS e YouTube IFrame API não carregam no boot
        expect(requestedUrls.some((u) => u.includes('via.placeholder.com'))).toBe(false)
        expect(requestedUrls.some((u) => u.includes('winbox'))).toBe(false)
        expect(requestedUrls.some((u) => u.includes('sheetjs') || u.includes('xlsx'))).toBe(false)
        expect(requestedUrls.some((u) => u.includes('youtube.com/iframe_api'))).toBe(false)

        // 1b. A11y: modais estáticos com role="dialog" + aria-modal="true", zero via.placeholder.com no DOM e #filterDrawer inert
        const a11yAudit = await page.evaluate(() => {
            const modalIds = ['gameModal', 'gameDetailModal', 'nicknameModal', 'networkModal', 'profileEditModal', 'compareModal']
            const modalsOk = modalIds.every((id) => {
                const el = document.getElementById(id)
                return el && el.getAttribute('role') === 'dialog' && el.getAttribute('aria-modal') === 'true'
            })
            const drawer = document.getElementById('filterDrawer')
            const drawerInert = Boolean(drawer && drawer.hasAttribute('inert') && drawer.getAttribute('aria-hidden') === 'true')
            const placeholderImgs = [...document.querySelectorAll('img')].filter((img) =>
                (img.getAttribute('src') || '').includes('via.placeholder.com')
            ).length
            return { modalsOk, drawerInert, placeholderImgs }
        })
        expect(a11yAudit.modalsOk).toBe(true)
        expect(a11yAudit.drawerInert).toBe(true)
        expect(a11yAudit.placeholderImgs).toBe(0)

        // 1c. #filterDrawer remove inert ao abrir e fecha corretamente com Escape
        await page.click('#btnOpenFilters')
        await expect(page.locator('#filterDrawer')).toHaveClass(/open/)
        expect(await page.evaluate(() => document.getElementById('filterDrawer').hasAttribute('inert'))).toBe(false)
        await page.keyboard.press('Escape')
        await expect(page.locator('#filterDrawer')).not.toHaveClass(/open/)
        expect(await page.evaluate(() => document.getElementById('filterDrawer').hasAttribute('inert'))).toBe(true)

        // 1d. '+ NOVO JOGO' na aba Coleção não pré-seleciona 'Desejado' (seleciona 'Coleção')
        await page.click('#btnOpenAddModal')
        await expect(page.locator('#gameModal')).not.toHaveClass(/hidden/)
        await expect(page.locator('#inputStatus')).toHaveValue('Coleção')
        await page.keyboard.press('Escape')
        await expect(page.locator('#gameModal')).toHaveClass(/hidden/)

        // 1e. Fase 18.2: Game TV 2.0 Cinema Imersivo (100% tela, Drawer fechado, Ticker off, 0 FA, 0 onclick=, Modo Rádio & Busca Rápida)
        const sidebarTvBtn = page.locator('#desktopSidebar [data-sidebar-action="gametv"]')
        expect(await sidebarTvBtn.getAttribute('onclick')).toBeNull()
        await sidebarTvBtn.click()
        await expect(page.locator('#gameTVModal')).toBeVisible({ timeout: 10000 })
        await expect(page.locator('.winbox')).toHaveCount(0)
        expect(requestedUrls.some((u) => u.includes('winbox'))).toBe(false)
        await expect
            .poll(() => requestedUrls.some((u) => u.includes('youtube.com/iframe_api')))
            .toBe(true)
        await expect(page.locator('#tvContextTitle')).not.toContainText('Sintonizando', { timeout: 10000 })

        // Telemetria Cinema Imersivo no 1º paint: Drawer fechado, Ticker oculto, 0 FontAwesome, palco >= 85% viewport e <= 12 controles simultâneos
        await expect(page.locator('#gameTVModal')).not.toHaveClass(/is-drawer-open/)
        await expect(page.locator('#tvTickerBar')).toHaveClass(/is-hidden/)
        const cinemaDesktopMetrics = await page.evaluate(() => {
            const modal = document.getElementById('gameTVModal')
            const stage = document.getElementById('tvVideoStage')
            const sr = stage.getBoundingClientRect()
            const vpArea = window.innerWidth * window.innerHeight
            const stageAreaPct = Math.round(((sr.width * sr.height) / vpArea) * 100)
            const faCount = modal.querySelectorAll('.fa-solid, .fa-regular').length
            const visibleBtns = [...modal.querySelectorAll('button')].filter((b) => {
                if (b.closest('#tvGalleryHudSlot')) return false
                const st = getComputedStyle(b)
                const r = b.getBoundingClientRect()
                return st.display !== 'none' && st.visibility !== 'hidden' && parseFloat(st.opacity) > 0 && r.width > 0 && r.height > 0
            }).length
            return { stageAreaPct, faCount, visibleBtns }
        })
        expect(cinemaDesktopMetrics.stageAreaPct).toBeGreaterThanOrEqual(85)
        expect(cinemaDesktopMetrics.faCount).toBe(0)
        expect(cinemaDesktopMetrics.visibleBtns).toBeLessThanOrEqual(12)

        // Modo Rádio / Ouvir (.is-radio-mode) preserva #tvMediaMount sem recarregar o player
        await page.evaluate(() => {
            const mount = document.getElementById('tvMediaMount')
            if (mount) mount.dataset.pipSentinel = 'preserved'
        })
        await page.click('#btnTvRadioMode')
        await expect(page.locator('#gameTVModal')).toHaveClass(/is-radio-mode/)
        await expect(page.locator('#tvRadioStage')).toBeVisible()
        expect(await page.evaluate(() => document.getElementById('tvMediaMount')?.dataset.pipSentinel)).toBe('preserved')
        await page.keyboard.press('a')
        await expect(page.locator('#gameTVModal')).not.toHaveClass(/is-radio-mode/)

        // Abre Drawer translúcido (#tvGuideDrawer) e testa Guia 2.0 (Busca Full-Body Canais+Jogos, 10 capas visuais, Moods, Zapping, Favoritos, A Seguir Shuffle/Skip, +Vídeos 1 linha + metadados reais)
        await page.click('#btnTvToggleGuide')
        await expect(page.locator('#gameTVModal')).toHaveClass(/is-drawer-open/)

        // Busca unificada Full-Body: busca por canal ('ost') -> oculta abas via .is-search-active -> limpa via #btnClearTvSearch -> busca jogo ('Super Mario')
        await page.fill('#tvQuickSearchInput', 'ost')
        await expect(page.locator('#tvGuideDrawer')).toHaveClass(/is-search-active/)
        await expect(page.locator('#tvQuickSearchResults')).toBeVisible()
        await expect(page.locator('#tvQuickSearchResults')).toContainText('CH 106')
        await expect(page.locator('#btnClearTvSearch')).toBeVisible()
        await page.click('#btnClearTvSearch')
        await expect(page.locator('#tvGuideDrawer')).not.toHaveClass(/is-search-active/)
        await expect(page.locator('#tvQuickSearchInput')).toHaveValue('')

        await page.fill('#tvQuickSearchInput', 'Super Mario')
        await expect(page.locator('#tvGuideDrawer')).toHaveClass(/is-search-active/)
        await expect(page.locator('#tvQuickSearchResults')).toContainText('Super Mario Odyssey')
        await page.click('#tvQuickSearchResults [data-tv-action="quick-search-play"]')
        await expect(page.locator('#gameTVModal')).not.toHaveClass(/is-drawer-open/)
        await expect(page.locator('#tvContextTitle')).toHaveText('Super Mario Odyssey', { timeout: 10000 })

        // Micro-Patch 19.1c: abrir Ficha (#btnTvOpenDetail) sobre Game TV Cinema SEM auto-PiP, com empilhamento z-index e isolamento de Space/Escape
        await expect(page.locator('#gameTVModal')).not.toHaveClass(/is-pip-mode/)
        expect(await page.evaluate(() => window.gameTV.isPaused())).toBe(false)
        await page.click('#btnTvOpenDetail')
        const ownerDetailModal = page.locator('#gameDetailModal')
        await expect(ownerDetailModal).not.toHaveClass(/hidden/)
        await expect(page.locator('#gameTVModal')).toBeVisible()
        await expect(page.locator('#gameTVModal')).not.toHaveClass(/is-pip-mode/)
        const detailOverlayStack = await page.evaluate(() => {
            const tvEl = document.getElementById('gameTVModal')
            const detailEl = document.getElementById('gameDetailModal')
            const content = detailEl.querySelector('.modal-content') || detailEl
            const r = content.getBoundingClientRect()
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
            return {
                zTv: Number(getComputedStyle(tvEl).zIndex) || 0,
                zDetail: Number(getComputedStyle(detailEl).zIndex) || 0,
                hitInsideDetail: Boolean(hit && detailEl.contains(hit)),
                tvPaused: window.gameTV.isPaused(),
            }
        })
        expect(detailOverlayStack.zDetail).toBeGreaterThan(detailOverlayStack.zTv)
        expect(detailOverlayStack.hitInsideDetail).toBe(true)
        expect(detailOverlayStack.tvPaused).toBe(false)
        // Space com foco no conteúdo da Ficha NÃO pode pausar a Game TV por baixo; Escape fecha SÓ a Ficha mantendo a TV intacta
        await page.locator('#detailTitle').click()
        await page.keyboard.press('Space')
        await expect(ownerDetailModal).not.toHaveClass(/hidden/)
        expect(await page.evaluate(() => window.gameTV.isPaused())).toBe(false)
        await page.keyboard.press('Escape')
        await expect(ownerDetailModal).toHaveClass(/hidden/)
        await expect(page.locator('#gameTVModal')).toBeVisible()
        await expect(page.locator('#gameTVModal')).not.toHaveClass(/is-pip-mode/)
        expect(await page.evaluate(() => window.gameTV.isPaused())).toBe(false)

        // Favoritar o vídeo atual via OSD (#btnTvToggleFavorite -> localStorage['gv_tv_favorites_v1'])
        await page.click('#btnTvToggleFavorite')
        await expect(page.locator('#btnTvToggleFavorite')).toHaveAttribute('aria-pressed', 'true')
        const savedFavs = await page.evaluate(() => JSON.parse(localStorage.getItem('gv_tv_favorites_v1') || '[]'))
        expect(savedFavs.length).toBeGreaterThanOrEqual(1)

        // Micro-Patch 19.1b: Botão CC (Legendas sempre em Português) no OSD persiste em localStorage['gv_tv_captions_pt']
        await expect(page.locator('#btnTvCaptions')).toBeVisible()
        await expect(page.locator('#btnTvCaptions')).toHaveAttribute('aria-pressed', 'false')
        await page.click('#btnTvCaptions')
        await expect(page.locator('#btnTvCaptions')).toHaveAttribute('aria-pressed', 'true')
        await expect(page.locator('#btnTvCaptions')).toHaveClass(/is-active/)
        expect(await page.evaluate(() => localStorage.getItem('gv_tv_captions_pt'))).toBe('1')
        await page.click('#btnTvCaptions')
        await expect(page.locator('#btnTvCaptions')).toHaveAttribute('aria-pressed', 'false')
        expect(await page.evaluate(() => localStorage.getItem('gv_tv_captions_pt'))).toBe('0')

        await page.click('#btnTvToggleGuide')
        await expect(page.locator('#gameTVModal')).toHaveClass(/is-drawer-open/)

        // Micro-Patch 19.1b: Guia Unificada sem #tvMoodStrip redundante + seletor segmentado (Meu Cofre · Descobrir · ★ Favoritos)
        await expect(page.locator('#tvMoodStrip')).toHaveCount(0)
        await expect(page.locator('#tvChannelsModeSwitch .tv-mode-seg-btn')).toHaveCount(3)
        await expect(page.locator('#tvChannelsModeSwitch [data-tv-channel-mode="favorites"]')).toContainText(
            'Favoritos (1)'
        )
        await expect(page.locator('#tvFilterPlatform')).toBeVisible()
        await expect(page.locator('#tvFilterGenre')).toBeVisible()
        await page.selectOption('#tvFilterPlatform', 'Nintendo Switch')
        await expect(page.locator('#btnClearTvDimensions')).toBeVisible()
        await page.click('#btnClearTvDimensions')
        await expect(page.locator('#tvFilterPlatform')).toHaveValue('all')
        await expect(page.locator('#tvEPGChannelList .epg-channel-row')).toHaveCount(6)
        expect(await page.locator('#tvEPGChannelList .epg-channel-row img').count()).toBe(6)

        // Modo ★ Favoritos dedicado com CTA Maratonar Favoritos + item salvo
        await page.click('#tvChannelsModeSwitch [data-tv-channel-mode="favorites"]')
        await expect(page.locator('#btnTvMarathonFavorites')).toBeVisible()
        await expect(page.locator('#tvFavoritesList .tv-fav-card').first()).toBeVisible()

        // Modo Descobrir: 4/4 cards CH 201-204 hidratados com capas/títulos reais (0 'Fora da sua coleção') + filtros compartilhados conectados
        await page.click('#tvChannelsModeSwitch [data-tv-channel-mode="discover"]')
        await expect(page.locator('#tvEPGDiscoveryList .epg-channel-row')).toHaveCount(4)
        await expect
            .poll(async () =>
                page.evaluate(() => {
                    const rows = [...document.querySelectorAll('#tvEPGDiscoveryList .epg-channel-row')]
                    return (
                        rows.length === 4 &&
                        rows.every((r) => {
                            const img = r.querySelector('img')
                            const now = r.querySelector('.epg-now')?.textContent || ''
                            return (
                                Boolean(img) &&
                                !r.classList.contains('is-hydrating') &&
                                !now.includes('Fora da sua coleção') &&
                                !now.includes('Buscando recomendações')
                            )
                        })
                    )
                })
            )
            .toBe(true)

        // Alterar Plataforma na aba Descobrir propaga filtro real (Nintendo Switch -> platforms: '7') para /proxy/rawg/discover
        discoverPayloads.length = 0
        await page.selectOption('#tvFilterPlatform', 'Nintendo Switch')
        await expect
            .poll(() => discoverPayloads.some((p) => String(p.platforms || '').includes('7')))
            .toBe(true)
        await page.click('#btnClearTvDimensions')

        // Volta ao Meu Cofre e valida CH 104 VAULT REVIEWS: envia lang='pt-BR' e prioriza análise PT-BR à frente de IGN inglês
        await page.click('#tvChannelsModeSwitch [data-tv-channel-mode="vault"]')
        await page.click('#tvEPGChannelList .epg-channel-row[data-tv-channel="ANÁLISE"]')
        await expect(page.locator('#tvChannelPillText')).toContainText('CH 104', { timeout: 10000 })
        await expect
            .poll(() => youtubePayloads.some((p) => p.lang === 'pt-BR'))
            .toBe(true)
        await page.click('#tvRailTabs [data-tv-tab="videos"]')
        await expect(page.locator('#tvVideosCandidateList .tv-video-title').first()).toContainText(
            /PT-BR|Portugu[eê]s|Cr[ií]tica|An[aá]lise/i,
            { timeout: 10000 }
        )
        const reviewOrderedTitles = await page
            .locator('#tvVideosCandidateList .tv-video-title')
            .allTextContents()
        const idxPt = reviewOrderedTitles.findIndex((t) => /PT-BR|Portugu[eê]s|Cr[ií]tica|An[aá]lise/i.test(t))
        const idxEn = reviewOrderedTitles.findIndex((t) => t.includes('IGN'))
        expect(idxPt).toBe(0)
        if (idxEn !== -1) expect(idxPt).toBeLessThan(idxEn)

        // Aba A Seguir: Embaralhar e Pular item (sem duplicar Favoritos)
        await page.click('#tvRailTabs [data-tv-tab="upnext"]')
        await expect(page.locator('#tvUpNextList .tv-queue-item').first()).toBeVisible()
        await expect(page.locator('#btnTvShuffleQueue')).toBeVisible()
        const upNextBeforeSkip = await page.locator('#tvUpNextList .tv-queue-item').count()
        await page.click('#btnTvShuffleQueue')
        if (upNextBeforeSkip > 1) {
            await page.locator('#tvUpNextList [data-tv-action="skip-upnext"]').first().click()
            await expect(page.locator('#tvUpNextList .tv-queue-item')).toHaveCount(upNextBeforeSkip - 1)
        }

        // Aba +Vídeos: 5 formatos na mesma linha (zero órfão) + títulos/canais/duração reais do YouTube
        await page.click('#tvRailTabs [data-tv-tab="videos"]')
        await page.click('#tvRailBody [data-tv-format="GAMEPLAY"]')
        await expect(page.locator('#tvRailBody [data-tv-format="GAMEPLAY"]')).toHaveClass(/active/, { timeout: 10000 })
        await expect(page.locator('#tvVideosCandidateList')).toContainText('Official Gameplay Showcase', {
            timeout: 10000,
        })
        const videosMetaAudit = await page.evaluate(() => {
            const pills = [...document.querySelectorAll('#tvRailBody .tv-format-pill')]
            const tops = pills.map((p) => Math.round(p.getBoundingClientRect().top))
            const singleRow = tops.length === 5 && Math.max(...tops) - Math.min(...tops) <= 4
            const titles = [...document.querySelectorAll('#tvVideosCandidateList .tv-video-title')].map((el) =>
                el.textContent.trim()
            )
            const metas = [...document.querySelectorAll('#tvVideosCandidateList .tv-video-meta')].map((el) =>
                el.textContent.trim()
            )
            const durs = [...document.querySelectorAll('#tvVideosCandidateList .tv-video-duration')].map((el) =>
                el.textContent.trim()
            )
            return { pillCount: pills.length, singleRow, titles, metas, durs }
        })
        expect(videosMetaAudit.pillCount).toBe(5)
        expect(videosMetaAudit.singleRow).toBe(true)
        expect(videosMetaAudit.titles.length).toBeGreaterThanOrEqual(3)
        expect(videosMetaAudit.titles).toContain('Official Gameplay Showcase & Deep Dive (4K 60fps)')
        expect(videosMetaAudit.titles).toContain('Análise Completa PT-BR — Vale a Pena Jogar?')
        expect(videosMetaAudit.titles).toContain('Launch Trailer Oficial — Diretor Cut 4K')
        videosMetaAudit.titles.forEach((t) => expect(t).not.toMatch(/#\d+$/))
        expect(videosMetaAudit.metas.some((m) => m.includes('Vault Gaming Studio'))).toBe(true)
        expect(videosMetaAudit.durs).toContain('12:34')
        await page.click('#btnExitPlaylistRail')

        // Aba Histórico: itens visíveis + botão Limpar presente
        await page.click('#tvRailTabs [data-tv-tab="history"]')
        await expect(page.locator('#tvHistoryList .tv-queue-item').first()).toBeVisible()
        await expect(page.locator('#btnClearTvHistory')).toBeVisible()
        await page.click('#tvRailTabs [data-tv-tab="channels"]')
        await page.click('#tvChannelsModeSwitch [data-tv-channel-mode="discover"]')
        await expect(page.locator('#tvEPGDiscoveryList .epg-channel-row')).toHaveCount(4)

        // Fase 12.3: Canais de Descoberta (CH 201-204), deduplicação 0% vazamento, + Desejados e Não Tenho Interesse
        const wishlistBefore = Number(await page.locator('[data-count-tab="wishlist"]').textContent())
        await page.click('#tvEPGDiscoveryList .epg-channel-row[data-tv-channel="DISCOVER_DNA"]')
        await expect(page.locator('#tvDiscoveryPill')).toBeVisible({ timeout: 10000 })
        await expect(page.locator('#btnTvOpenDetail')).toBeHidden()
        await expect(page.locator('#btnTvAddWishlist')).toBeVisible()
        await expect(page.locator('#btnTvDismissDiscovery')).toBeVisible()

        const ownedTitles = [
            'The Legend of Zelda: Tears of the Kingdom',
            'Elden Ring',
            'Super Mario Odyssey',
            'Metroid Prime 4: Beyond',
        ]
        const discoveredTitle = (await page.locator('#tvContextTitle').textContent()).trim()
        expect(ownedTitles).not.toContain(discoveredTitle)

        // Valida A Seguir no canal de descoberta: 0% de jogos já possuídos
        await page.click('#tvRailTabs [data-tv-tab="upnext"]')
        const upNextDiscoveryTitles = await page
            .locator('#tvUpNextList .tv-queue-title')
            .allTextContents()
        expect(upNextDiscoveryTitles.length).toBeGreaterThanOrEqual(1)
        upNextDiscoveryTitles.forEach((t) => expect(ownedTitles).not.toContain(t.trim()))

        // Adiciona descoberta atual aos Desejados (POST games status='Desejado' + plataforma)
        const selectedPlatform = await page.locator('#tvDiscoveryPlatformSelect').inputValue()
        await page.click('#btnTvAddWishlist')
        await expect(page.locator('#btnTvAddWishlist')).toBeDisabled({ timeout: 10000 })
        await expect(page.locator('#btnTvAddWishlist')).toContainText('Nos Desejados')
        const wishlistPost = tracker.mutations.find(
            (m) => m.method === 'POST' && m.table === 'games' && m.body?.[0]?.title === discoveredTitle
        )
        expect(wishlistPost).toBeTruthy()
        expect(wishlistPost.body[0].status).toBe('Desejado')
        expect(wishlistPost.body[0].platform).toBe(selectedPlatform)
        await expect
            .poll(async () => Number(await page.locator('[data-count-tab="wishlist"]').textContent()))
            .toBe(wishlistBefore + 1)

        // Avança para outra descoberta e testa micro-popover de dispensa (Fase 20.1):
        // (1) 'Já joguei / Outra versão' grava em recommender_ignored SEM gravar em recommender_ignored_meta
        await page.click('.tv-transport-bar [data-tv-action="next"]')
        await expect(page.locator('#tvContextTitle')).not.toHaveText(discoveredTitle, { timeout: 10000 })
        const neutralDismissedTitle = (await page.locator('#tvContextTitle').textContent()).trim()
        expect(ownedTitles).not.toContain(neutralDismissedTitle)
        await page.click('#btnTvDismissDiscovery')
        await expect(page.locator('#tvDismissPopover')).toBeVisible()
        await page.click('#tvDismissPopover [data-tv-dismiss-mode="neutral"]')
        await expect(page.locator('#tvContextTitle')).not.toHaveText(neutralDismissedTitle, { timeout: 10000 })
        const afterNeutralDismiss = await page.evaluate(() => ({
            ids: JSON.parse(localStorage.getItem('recommender_ignored') || '[]'),
            meta: JSON.parse(localStorage.getItem('recommender_ignored_meta') || '[]'),
        }))
        expect(afterNeutralDismiss.ids.length).toBeGreaterThanOrEqual(1)
        expect(afterNeutralDismiss.meta).toHaveLength(0)

        // (2) 'Não faz meu estilo' grava em recommender_ignored E em recommender_ignored_meta
        const negativeDismissedTitle = (await page.locator('#tvContextTitle').textContent()).trim()
        expect(ownedTitles).not.toContain(negativeDismissedTitle)
        await page.click('#btnTvDismissDiscovery')
        await expect(page.locator('#tvDismissPopover')).toBeVisible()
        await page.click('#tvDismissPopover [data-tv-dismiss-mode="negative"]')
        await expect(page.locator('#tvContextTitle')).not.toHaveText(negativeDismissedTitle, { timeout: 10000 })
        const afterNegativeDismiss = await page.evaluate(() => ({
            ids: JSON.parse(localStorage.getItem('recommender_ignored') || '[]'),
            meta: JSON.parse(localStorage.getItem('recommender_ignored_meta') || '[]'),
        }))
        expect(afterNegativeDismiss.ids.length).toBeGreaterThanOrEqual(2)
        expect(afterNegativeDismiss.meta.length).toBeGreaterThanOrEqual(1)

        // (3) Auto-paginação page=2 em CH 201 RADAR DNA quando jogos frescos da página 1 caem abaixo de 4
        for (let zap = 0; zap < 5; zap += 1) {
            if (discoverPayloads.some((p) => Number(p.page) === 2)) break
            await page.click('.tv-transport-bar [data-tv-action="next"]')
            await page.waitForTimeout(450)
        }
        await expect
            .poll(() => discoverPayloads.some((p) => Number(p.page) === 2), { timeout: 8000 })
            .toBe(true)

        // (4) Cooldown multi-sessão persistido em localStorage['gv_tv_cooldown_v1']
        const cooldownPersisted = await page.evaluate(() =>
            JSON.parse(localStorage.getItem('gv_tv_cooldown_v1') || 'null')
        )
        expect(cooldownPersisted).not.toBeNull()
        expect(cooldownPersisted.v).toBe(1)
        expect(Object.keys(cooldownPersisted.games || {}).length).toBeGreaterThanOrEqual(1)
        expect(Object.keys(cooldownPersisted.videos || {}).length).toBeGreaterThanOrEqual(1)

        // Volta ao Meu Cofre (CH 101) e valida Micro-Patch 12.3b:
        // (a) CH 202 ESTREIAS cascata Nível 1 vazio -> Nível 2 relaxado sem shovelware
        await page.click('#tvRailTabs [data-tv-tab="channels"]')
        await page.click('#tvEPGDiscoveryList .epg-channel-row[data-tv-channel="DISCOVER_NEW"]')
        await expect(page.locator('#tvDiscoveryPill')).toBeVisible({ timeout: 10000 })
        await expect(page.locator('#tvChannelPillText')).toContainText('CH 202')
        const ch202Title = (await page.locator('#tvContextTitle').textContent()).trim()
        expect(ownedTitles).not.toContain(ch202Title)
        expect(ch202Title).not.toBe('Broken Shovelware Simulator')

        // (b) Canal vazio (renderDiscoveryEmpty) limpa 100% o stale state (#tvDiscoverySlot, rodapé e progresso)
        const emptyDiscoverHandler = (route) =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ results: [], count: 0 }),
            })
        await page.route('**/proxy/rawg/discover', emptyDiscoverHandler)
        await page.click('#tvEPGDiscoveryList .epg-channel-row[data-tv-channel="DISCOVER_INDIE"]')
        await page.selectOption('#tvFilterGenre', 'Simulation')
        await expect(page.locator('#tvStageOverlay')).toContainText('Nenhuma descoberta inédita', { timeout: 10000 })
        await expect(page.locator('#tvDiscoverySlot')).toBeEmpty()
        await expect(page.locator('#btnTvAddWishlist')).toHaveCount(0)
        await expect(page.locator('#tvContextTitle')).toContainText('CH 204')
        await expect(page.locator('#tvContextTitle')).not.toContainText(ch202Title)
        await expect(page.locator('#tvProgressTime')).toHaveText('0:00 / 0:00')
        await page.unroute('**/proxy/rawg/discover', emptyDiscoverHandler)
        await page.click('#btnClearTvDimensions')

        // (c) Galeria HD (+Vídeos -> Galeria HD): multi-slide, setas ‹/› sem trocar jogo, Pause/Play e estabilidade >2s
        await page.click('#tvChannelsModeSwitch [data-tv-channel-mode="vault"]')
        await page.click('#tvEPGChannelList .epg-channel-row[data-tv-channel="MIX"]')
        await expect(page.locator('#tvDiscoveryPill')).toBeHidden({ timeout: 10000 })
        await page.click('#tvRailTabs [data-tv-tab="videos"]')
        await page.click('#tvRailBody [data-tv-format="ARTWORK"]')
        await expect(page.locator('#tvGalleryStage')).toBeVisible({ timeout: 10000 })
        const galleryGameTitle = (await page.locator('#tvContextTitle').textContent()).trim()
        await expect(page.locator('#tvGalleryCounter')).toContainText('Foto 1 /')
        await expect(page.locator('#tvGalleryAudioBadge')).toBeVisible()
        await page.click('#btnGalleryNext')
        await expect(page.locator('#tvGalleryCounter')).toContainText('Foto 2 /')
        await expect(page.locator('#tvContextTitle')).toHaveText(galleryGameTitle)
        await page.click('.tv-transport-bar [data-tv-action="play-pause"]')
        await expect(page.locator('#tvGalleryStage')).toHaveClass(/is-paused/)
        await page.click('.tv-transport-bar [data-tv-action="play-pause"]')
        await expect(page.locator('#tvGalleryStage')).not.toHaveClass(/is-paused/)
        await page.waitForTimeout(2100)
        await expect(page.locator('#tvGalleryStage')).toBeVisible()
        await expect(page.locator('#tvContextTitle')).toHaveText(galleryGameTitle)

        // (d) Micro-Patch 12.4: Modo Playlist Sequencial em +Vídeos (Trilha OST -> Próximo -> Anterior -> Voltar ao Canal)
        await page.click('#tvRailTabs [data-tv-tab="videos"]')
        await page.click('#tvRailBody [data-tv-format="OST"]')
        await expect(page.locator('#tvPlaylistBanner')).toBeVisible({ timeout: 10000 })
        await expect(page.locator('#tvPlaylistBanner')).toContainText('Tocando Playlist')
        await expect(page.locator('#tvPlaylistBanner')).toContainText('1 / 3')
        await expect(page.locator('#tvPlaylistPill')).toHaveText('PLAYLIST 1/3')
        const lockedGameTitle = (await page.locator('#tvContextTitle').textContent()).trim()
        expect(lockedGameTitle).toBe(galleryGameTitle)
        await expect(page.locator('#tvVideosCandidateList .tv-queue-item').nth(0)).toHaveClass(/is-active/)
        await expect(page.locator('#tvVideosCandidateList .tv-queue-item').nth(0)).toHaveAttribute('aria-current', 'true')

        // Próximo mantém exatamente o mesmo jogo e avança para 2 / 3
        await page.click('.tv-transport-bar [data-tv-action="next"]')
        await expect(page.locator('#tvPlaylistBanner')).toContainText('2 / 3')
        await expect(page.locator('#tvPlaylistPill')).toHaveText('PLAYLIST 2/3')
        await expect(page.locator('#tvContextTitle')).toHaveText(lockedGameTitle)
        await expect(page.locator('#tvVideosCandidateList .tv-queue-item').nth(1)).toHaveClass(/is-active/)
        await expect(page.locator('#tvVideosCandidateList .tv-queue-item').nth(1)).toHaveAttribute('aria-current', 'true')

        // Anterior retorna para 1 / 3 ainda no mesmo jogo
        await page.click('.tv-transport-bar [data-tv-action="prev"]')
        await expect(page.locator('#tvPlaylistBanner')).toContainText('1 / 3')
        await expect(page.locator('#tvPlaylistPill')).toHaveText('PLAYLIST 1/3')
        await expect(page.locator('#tvContextTitle')).toHaveText(lockedGameTitle)

        // Voltar ao Canal destrava o modo playlist limpando banner e pílula
        await page.click('#btnExitPlaylistRail')
        await expect(page.locator('#tvPlaylistBanner')).toHaveCount(0)
        await expect(page.locator('#tvPlaylistPill')).toHaveCount(0)

        // (e) Micro-Patch 12.5: Chips de formato da seção DESCOBRIR (Mix · Análises PT-BR · Gameplay · Trailers)
        await page.click('#tvRailTabs [data-tv-tab="channels"]')
        await page.click('#tvChannelsModeSwitch [data-tv-channel-mode="discover"]')
        const discChips = page.locator('#tvDiscoveryFormatChips .tv-discovery-format-chip')
        await expect(discChips).toHaveCount(4)
        await expect(page.locator('#tvDiscoveryFormatChips [data-discovery-format="mix"]')).toHaveAttribute('aria-pressed', 'true')

        // Clique 1-step em 'Análises PT-BR' estando no MEU COFRE sintoniza canal de descoberta já em ANÁLISE
        youtubeQueries.length = 0
        await page.click('#tvDiscoveryFormatChips [data-discovery-format="review"]')
        await expect(page.locator('#tvDiscoveryFormatChips [data-discovery-format="review"]')).toHaveClass(/is-active/)
        await expect(page.locator('#tvDiscoveryFormatChips [data-discovery-format="review"]')).toHaveAttribute('aria-pressed', 'true')
        await expect(page.locator('#tvDiscoveryPill')).toBeVisible({ timeout: 10000 })
        await expect(page.locator('#tvContextMeta')).toContainText('ANÁLISE', { timeout: 10000 })
        expect(
            youtubeQueries.length === 0 ||
                youtubeQueries.some((q) => q.includes('review') || q.includes('analise'))
        ).toBe(true)
        expect(youtubePayloads.some((p) => p.query.includes('review') || p.query.includes('analise'))).toBe(true)
        expect(await page.evaluate(() => localStorage.getItem('gv_tv_discovery_format'))).toBe('review')

        // Próximo avança para outro jogo inédito mantendo estritamente o formato ANÁLISE
        const firstReviewGame = (await page.locator('#tvContextTitle').textContent()).trim()
        expect(ownedTitles).not.toContain(firstReviewGame)
        await page.click('.tv-transport-bar [data-tv-action="next"]')
        await expect(page.locator('#tvContextTitle')).not.toHaveText(firstReviewGame, { timeout: 10000 })
        const secondReviewGame = (await page.locator('#tvContextTitle').textContent()).trim()
        expect(ownedTitles).not.toContain(secondReviewGame)
        await expect(page.locator('#tvContextMeta')).toContainText('ANÁLISE')

        // Restaura Mix e volta ao CH 101 (MEU COFRE intacto)
        await page.click('#tvDiscoveryFormatChips [data-discovery-format="mix"]')
        expect(await page.evaluate(() => localStorage.getItem('gv_tv_discovery_format'))).toBe('mix')
        await page.click('#tvChannelsModeSwitch [data-tv-channel-mode="vault"]')
        await page.click('#tvEPGChannelList .epg-channel-row[data-tv-channel="MIX"]')
        await expect(page.locator('#tvDiscoveryPill')).toBeHidden({ timeout: 10000 })

        // Fase 18.1: zero autoZapTimeout (fim da trava de 5min), histórico real prev <-> next e Media Session ativa
        const engineChecks = await page.evaluate(() => ({
            hasAutoZap: window.gameTV.hasActiveTimer('autoZapTimeout'),
            msAlbum: navigator.mediaSession?.metadata?.album || null,
            msTitle: navigator.mediaSession?.metadata?.title || null,
            msState: navigator.mediaSession?.playbackState || null,
        }))
        expect(engineChecks.hasAutoZap).toBe(false)
        if (engineChecks.msAlbum !== null) {
            expect(engineChecks.msAlbum).toBe('GameVault TV')
            expect(engineChecks.msTitle).toBeTruthy()
        }

        // Navegação fiel prev() -> next() via cursor real goHistoryForward()
        const beforeBackTitle = (await page.locator('#tvContextTitle').textContent()).trim()
        await page.click('.tv-transport-bar [data-tv-action="prev"]')
        await expect(page.locator('#tvContextTitle')).not.toHaveText(beforeBackTitle, { timeout: 6000 })
        await page.click('.tv-transport-bar [data-tv-action="next"]')
        await expect(page.locator('#tvContextTitle')).toHaveText(beforeBackTitle, { timeout: 6000 })

        await page.evaluate(() => {
            const mount = document.getElementById('tvMediaMount')
            if (mount) mount.dataset.pipSentinel = 'preserved'
        })

        // Ativa Mini-Player PiP: preserva #tvMediaMount sem recarregar, exibe botão Anterior (SVG), suporta snap nos 4 cantos e permite clicar na coleção atrás
        await page.click('#btnTransportPiP')
        await expect(page.locator('#gameTVModal')).toHaveClass(/is-pip-mode/)
        await expect(page.locator('#btnPipPrev')).toBeVisible()
        await expect(page.locator('#btnPipPrev svg')).toHaveCount(1)
        expect(await page.evaluate(() => document.getElementById('tvMediaMount')?.dataset.pipSentinel)).toBe('preserved')

        // Snap de canto persistente em localStorage['gv_pip_corner']
        await page.evaluate(() => window.gameTV.setPipCorner('top-left'))
        await expect(page.locator('#gameTVModal')).toHaveAttribute('data-pip-corner', 'top-left')
        expect(await page.evaluate(() => localStorage.getItem('gv_pip_corner'))).toBe('top-left')
        await page.evaluate(() => window.gameTV.setPipCorner('bottom-right'))
        await expect(page.locator('#gameTVModal')).toHaveAttribute('data-pip-corner', 'bottom-right')

        await page.click('#desktopSidebar button.tab-btn[data-tab="wishlist"]')
        await expect(page.locator('#desktopSidebar button.tab-btn[data-tab="wishlist"]')).toHaveClass(/active/)
        await page.click('#desktopSidebar button.tab-btn[data-tab="collection"]')

        // Volta para Cinema, confirma que Ctrl+K não conflita e valida Escape em 2 níveis (Drawer -> TV)
        await page.click('.tv-pip-bar [data-tv-action="toggle-pip"]')
        await expect(page.locator('#gameTVModal')).not.toHaveClass(/is-pip-mode/)
        await page.keyboard.press('Control+k')
        await expect(page.locator('#commandPaletteModal')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.locator('#commandPaletteModal')).toHaveClass(/hidden/)
        await page.keyboard.press('g')
        await expect(page.locator('#gameTVModal')).toHaveClass(/is-drawer-open/)
        await page.keyboard.press('Escape')
        await expect(page.locator('#gameTVModal')).not.toHaveClass(/is-drawer-open/)
        await expect(page.locator('#gameTVModal')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.locator('#gameTVModal')).toHaveCount(0)

        // Fase 20.1: reabrir Game TV após fechar preserva gv_tv_cooldown_v1 e não repete imediatamente o último jogo/vídeo
        const cooldownBeforeReopen = await page.evaluate(() =>
            JSON.parse(localStorage.getItem('gv_tv_cooldown_v1') || '{}')
        )
        expect(Object.keys(cooldownBeforeReopen.games || {}).length).toBeGreaterThanOrEqual(1)
        await sidebarTvBtn.click()
        await expect(page.locator('#gameTVModal')).toBeVisible({ timeout: 10000 })
        await expect(page.locator('#tvContextTitle')).not.toContainText('Sintonizando', { timeout: 10000 })
        const reopenFirstTitle = (await page.locator('#tvContextTitle').textContent()).trim()
        await page.click('.tv-transport-bar [data-tv-action="next"]')
        await expect(page.locator('#tvContextTitle')).not.toHaveText(reopenFirstTitle, { timeout: 10000 })
        await page.keyboard.press('Escape')
        await expect(page.locator('#gameTVModal')).toHaveCount(0)

        // 1e2. Micro-Patch 18.2b: prova real de rede no /tv-pip-host.html confirmando header HTTP Referer válido ao YouTube Embed (anti-Erro 153)
        let capturedEmbedReq = null
        const pipEmbedRouteHandler = async (route) => {
            const req = route.request()
            capturedEmbedReq = {
                url: req.url(),
                referer: req.headers()['referer'] || '',
            }
            await route.fulfill({
                status: 200,
                contentType: 'text/html; charset=utf-8',
                body: '<!doctype html><title>Mock YT Embed</title>',
            })
        }
        await page.route('https://www.youtube.com/embed/**', pipEmbedRouteHandler)
        await page.evaluate(() => {
            const hostFrame = document.createElement('iframe')
            hostFrame.id = 'e2ePipHostProbe'
            hostFrame.referrerPolicy = 'strict-origin-when-cross-origin'
            hostFrame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin')
            hostFrame.src = '/tv-pip-host.html?videoId=dQw4w9WgXcQ&start=42'
            document.body.appendChild(hostFrame)
        })
        await expect.poll(() => capturedEmbedReq, { timeout: 10000 }).not.toBeNull()
        console.log(`[E2E-18.2b] YouTube Embed Referer capturado: ${capturedEmbedReq.referer}`)
        expect(capturedEmbedReq.url).toContain('https://www.youtube.com/embed/dQw4w9WgXcQ')
        expect(capturedEmbedReq.url).toContain('start=42')
        expect(capturedEmbedReq.url).toContain('enablejsapi=1')
        expect(capturedEmbedReq.referer).toMatch(/^https?:\/\/(localhost|127\.0\.0\.1):5500\//)
        await page.evaluate(() => document.getElementById('e2ePipHostProbe')?.remove())
        await page.unroute('https://www.youtube.com/embed/**', pipEmbedRouteHandler)

        // 1f. Fase 11.2 — Desktop App Shell (1440x900) & Ultrawide (2560x1080)
        await page.setViewportSize({ width: 1440, height: 900 })
        await expect(page.locator('#desktopSidebar')).toBeVisible()
        const shellDesktop = await page.evaluate(() => {
            const sidebar = document.getElementById('desktopSidebar')
            const header = document.querySelector('.glass-header')
            const firstCard = document.querySelector('.game-card')
            const feedTab = document.querySelector('#desktopSidebar [data-tab="feed"]')
            const sidebarRect = sidebar.getBoundingClientRect()
            const feedRect = feedTab.getBoundingClientRect()
            return {
                sidebarWidth: Math.round(sidebarRect.width),
                headerTop: Math.round(header.getBoundingClientRect().top),
                firstCardY: Math.round(firstCard.getBoundingClientRect().top),
                feedVisible: feedRect.right <= sidebarRect.right + 1 && feedRect.width > 0,
                overflowX: document.documentElement.scrollWidth > window.innerWidth,
            }
        })
        expect(shellDesktop.sidebarWidth).toBeGreaterThanOrEqual(240)
        expect(shellDesktop.headerTop).toBe(0)
        expect(shellDesktop.firstCardY).toBeLessThanOrEqual(260)
        expect(shellDesktop.feedVisible).toBe(true)
        expect(shellDesktop.overflowX).toBe(false)

        // Recolher e restaurar Sidebar Desktop (aguarda transição CSS de 220ms com expect.poll)
        await page.click('#btnToggleSidebar')
        await expect
            .poll(async () =>
                page.evaluate(() => Math.round(document.getElementById('desktopSidebar').getBoundingClientRect().width))
            )
            .toBeLessThanOrEqual(80)
        await page.click('#btnToggleSidebar')
        await expect
            .poll(async () =>
                page.evaluate(() => Math.round(document.getElementById('desktopSidebar').getBoundingClientRect().width))
            )
            .toBeGreaterThanOrEqual(240)

        // Aba Feed no Desktop oculta busca e filtros na Topbar
        await page.click('#desktopSidebar button.tab-btn[data-tab="feed"]')
        await expect(page.locator('#searchInput')).toBeHidden()
        await expect(page.locator('#btnOpenFilters')).toBeHidden()
        await page.click('#desktopSidebar button.tab-btn[data-tab="collection"]')
        await expect(page.locator('#searchInput')).toBeVisible()

        // Ultrawide 2560x1080: zero overflow e 1o card acima da dobra
        await page.setViewportSize({ width: 2560, height: 1080 })
        const ultrawideMetrics = await page.evaluate(() => ({
            overflowX: document.documentElement.scrollWidth > window.innerWidth,
            firstCardY: Math.round(document.querySelector('.game-card').getBoundingClientRect().top),
        }))
        expect(ultrawideMetrics.overflowX).toBe(false)
        expect(ultrawideMetrics.firstCardY).toBeLessThanOrEqual(260)

        // 1g. Fase 11.3 — Command Palette (Ctrl+K / botão Ctrl K): busca jogo, abre detalhe e navega via teclado
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.keyboard.press('Control+k')
        const cmdModal = page.locator('#commandPaletteModal')
        await expect(cmdModal).toBeVisible()
        await expect(cmdModal).toHaveAttribute('role', 'dialog')
        await expect(cmdModal).toHaveAttribute('aria-modal', 'true')
        await expect(page.locator('#commandPaletteInput')).toBeFocused()

        await page.fill('#commandPaletteInput', 'Super Mario')
        await expect(page.locator('#commandPaletteList .cmd-palette-item')).toContainText(['Super Mario Odyssey'])
        await page.keyboard.press('Enter')
        await expect(cmdModal).toHaveClass(/hidden/)
        await expect(page.locator('#gameDetailModal')).not.toHaveClass(/hidden/)
        await expect(page.locator('#detailTitle')).toContainText(/Super Mario Odyssey/i)
        await page.keyboard.press('Escape')
        await expect(page.locator('#gameDetailModal')).toHaveClass(/hidden/)

        // Abrir via botão Ctrl K, buscar ação "Feed" e executar com Enter
        await page.click('#btnOpenCommandPalette')
        await expect(cmdModal).toBeVisible()
        await page.fill('#commandPaletteInput', 'Feed')
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('ArrowUp')
        await page.keyboard.press('Enter')
        await expect(cmdModal).toHaveClass(/hidden/)
        await expect(page.locator('#searchInput')).toBeHidden()
        await page.click('#desktopSidebar button.tab-btn[data-tab="collection"]')

        // Fechar Command Palette via Escape
        await page.keyboard.press('Control+k')
        await expect(cmdModal).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(cmdModal).toHaveClass(/hidden/)

        expect(pageErrors).toEqual([])
        expect(consoleErrors).toEqual([])
        expect(cspViolations).toEqual([])
        expect(failedLocalResponses).toEqual([])
        // Prova de isolamento: todo request ao host Supabase passou pelo page.route
        expect(tracker.supabaseRequests.length).toBeGreaterThan(0)
        expect(tracker.interceptedRequests.length).toBe(tracker.supabaseRequests.length)
    })

    test('2. Coleção, Novo #gameDetailModal & Preço-Alvo: Galeria HD + Lightbox (Esc 2 níveis), vídeo sob demanda, tags limpas, HLTB inline, status e PATCH price_paid', async ({
        page,
    }) => {
        const pageErrors = []
        page.on('pageerror', (err) => pageErrors.push(err.message))

        const { tracker } = await setupMockSupabase(page)
        let youtubeCalls = 0
        await page.route('**/proxy/youtube', async (route) => {
            youtubeCalls += 1
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ videoId: 'dQw4w9WgXcQ', videoIds: ['dQw4w9WgXcQ'] }),
            })
        })
        await page.route('https://www.youtube.com/iframe_api', (route) =>
            route.fulfill({ status: 200, contentType: 'application/javascript', body: '' }),
        )
        await page.route('**/proxy/hltb', async (route) => {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    results: [
                        { game_name: 'Metroid Prime 4: Beyond', comp_main: 14, comp_plus: 22, comp_100: 34 },
                    ],
                }),
            })
        })

        await page.goto('/')
        await expect(page.locator('#globalLoader')).toHaveClass(/hidden/, { timeout: 15000 })
        await expect(page.locator('#appContainer')).toBeVisible()

        // 2a. Abrir Zelda (Nintendo Switch) na Coleção: Galeria ativa sem autoplay YouTube, Lightbox + 2-level Escape, tags limpas e R$/h + Notas
        const zeldaCard = page.locator('.game-card', { hasText: 'The Legend of Zelda: Tears of the Kingdom' })
        await expect(zeldaCard).toBeVisible()
        await zeldaCard.click()

        const detailModal = page.locator('#gameDetailModal')
        await expect(detailModal).not.toHaveClass(/hidden/)
        await expect(page.locator('#detailTitle')).toHaveText('The Legend of Zelda: Tears of the Kingdom')
        await expect(page.locator('#detailMediaTabs .dm-media-tab[data-media-tab="gallery"]')).toHaveClass(/is-active/)
        await expect(detailModal.locator('iframe')).toHaveCount(0)
        expect(youtubeCalls).toBe(0)

        // Screenshots HD carregam na galeria e Lightbox abre + ArrowRight + Escape 2 níveis
        await expect(page.locator('#detailGalleryThumbs .dm-thumb-btn').first()).toBeVisible({ timeout: 6000 })
        await page.click('#btnDetailExpandGallery')
        await expect(page.locator('#detailLightbox')).not.toHaveClass(/hidden/)
        await expect(page.locator('#detailLightboxCounter')).toContainText('1 /')
        await page.keyboard.press('ArrowRight')
        await expect(page.locator('#detailLightboxCounter')).toContainText('2 /')
        // 1º Escape fecha apenas o Lightbox (mantém #gameDetailModal aberto)
        await page.keyboard.press('Escape')
        await expect(page.locator('#detailLightbox')).toHaveClass(/hidden/)
        await expect(detailModal).not.toHaveClass(/hidden/)

        // YouTube sob demanda ao clicar em "Gameplay" + botão #btnDetailVideoPiP (oculto na Galeria, visível com vídeo) + teardown completo ao voltar para "Galeria"
        await expect(page.locator('#btnDetailVideoPiP')).toBeHidden()
        await page.click('#detailMediaTabs .dm-media-tab[data-media-tab="gameplay"]')
        await expect(detailModal.locator('iframe[src*="youtube.com/embed"]')).toHaveCount(1, { timeout: 6000 })
        await expect(page.locator('#btnDetailVideoPiP')).toBeVisible()
        expect(youtubeCalls).toBeGreaterThanOrEqual(1)
        await page.click('#detailMediaTabs .dm-media-tab[data-media-tab="gallery"]')
        await expect(detailModal.locator('iframe')).toHaveCount(0)
        await expect(page.locator('#btnDetailVideoPiP')).toBeHidden()

        // Separação de tags no Nintendo Switch: 'Lacrado' em Colecionismo e ruído 'Steam Achievements' filtrado
        await expect(page.locator('#detailTagsContainer [data-tag-group="collectibles"]')).toContainText('Lacrado')
        await expect(detailModal).not.toContainText('Steam Achievements')

        // Painel No Cofre acionável: R$, R$/h, Notas Pessoais e troca rápida de status via PATCH
        await expect(page.locator('#detailSidebar')).toContainText('299,90')
        await expect(page.locator('#detailSidebar')).toContainText('/h')
        await expect(page.locator('#detailNotesText')).toHaveText('Edição física colecionador do Switch')
        await page.selectOption('#detailStatusSelect', 'Platinado')
        await expect
            .poll(() =>
                tracker.mutations.some((m) => m.method === 'PATCH' && m.table === 'games' && m.body?.status === 'Platinado'),
            )
            .toBe(true)

        // Fase 18.1: PiP Global a partir do #gameDetailModal — transfere Gameplay para Mini-Player sem nova busca YouTube e fecha a ficha
        await page.click('#detailMediaTabs .dm-media-tab[data-media-tab="gameplay"]')
        await expect(page.locator('#btnDetailVideoPiP')).toBeVisible({ timeout: 6000 })
        const ytCallsBeforeDetailPiP = youtubeCalls
        await page.click('#btnDetailVideoPiP')
        await expect(detailModal).toHaveClass(/hidden/)
        await expect(page.locator('#gameTVModal')).toHaveClass(/is-pip-mode/)
        await expect(page.locator('#tvPipTitle')).toContainText('The Legend of Zelda: Tears of the Kingdom')
        expect(youtubeCalls).toBe(ytCallsBeforeDetailPiP)
        await page.click('#btnPipClose')
        await expect(page.locator('#gameTVModal')).toHaveCount(0)

        // 2b. Ir para aba Desejados -> Metroid (sem HLTB prévio): editar preço-alvo E testar editor HLTB inline
        await page.click('button.tab-btn[data-tab="wishlist"]')
        const metroidCard = page.locator('.game-card', { hasText: 'Metroid Prime 4: Beyond' })
        await expect(metroidCard).toBeVisible()

        await metroidCard.click()
        await expect(detailModal).not.toHaveClass(/hidden/)
        await expect(page.locator('#btnEditTargetPrice')).toBeVisible()
        await page.click('#btnEditTargetPrice')

        // Preencher novo preço-alvo no modal nativo
        await expect(page.locator('#targetPricePromptModal')).not.toHaveClass(/hidden/)
        await page.fill('#targetPriceInput', '199,50')
        await page.click('#btnTargetPriceSave')

        await expect(page.locator('#targetPricePromptModal')).toHaveClass(/hidden/)
        await expect(page.locator('#detailPrice')).toContainText('199,50')

        // Editor HLTB inline sempre acessível mesmo sem HLTB prévio (sem sub-modal empilhado)
        await expect(page.locator('#btnEditHLTBInline')).toBeVisible()
        await page.click('#btnEditHLTBInline')
        await expect(page.locator('#detailHltbEditor')).toBeVisible()
        await page.fill('#detailHltbMain', '15')
        await page.click('#btnDetailHltbSave')
        await expect(page.locator('#detailHltbEditor')).toHaveCount(0)
        await expect(page.locator('#detailSidebar')).toContainText('15h')

        // Confirma mutação PATCH em /rest/v1/games com { price_paid: 199.5 }
        const patchMutation = tracker.mutations.find(
            (m) => m.method === 'PATCH' && m.table === 'games' && m.body?.price_paid === 199.5,
        )
        expect(patchMutation).toBeDefined()
        expect(patchMutation.body).toEqual({ price_paid: 199.5 })

        // 2c. Fase 17.2: #gameModal Precision Tech (Modo Editar via #gameDetailModal + Modo Novo Jogo + 0 inline legacy)
        const formInlineDebt = await page.evaluate(() => ({
            onclicks: document.querySelectorAll('#gameModal [onclick]').length,
            styles: document.querySelectorAll('#gameModal [style]').length,
        }))
        expect(formInlineDebt).toEqual({ onclicks: 0, styles: 0 })

        // Abrir #gameModal em modo Editar a partir do #gameDetailModal do Zelda (preserva Metacritic + Genre/HLTB)
        await page.keyboard.press('Escape')
        await expect(detailModal).toHaveClass(/hidden/)
        await page.click('button.tab-btn[data-tab="collection"]')
        await zeldaCard.click()
        await expect(detailModal).not.toHaveClass(/hidden/)
        await page.click('#btnEditFromDetail')

        const gameModal = page.locator('#gameModal')
        await expect(gameModal).not.toHaveClass(/hidden/)
        await expect(page.locator('#modalTitle')).toHaveText('Editar Jogo')
        await expect(page.locator('#inputMetacritic')).toHaveValue('96')
        const lacradoChip = page.locator('#tagsContainer .form-tag-chip[data-tag="Lacrado"]')
        const fisicoChip = page.locator('#tagsContainer .form-tag-chip[data-tag="Físico"]')
        await expect(lacradoChip).toHaveAttribute('aria-pressed', 'true')
        await fisicoChip.click()
        await expect(fisicoChip).toHaveAttribute('aria-pressed', 'true')
        await page.click('#btnSaveGameForm')
        await expect(gameModal).toHaveClass(/hidden/)

        const editGamePatch = [...tracker.mutations]
            .reverse()
            .find((m) => m.method === 'PATCH' && m.table === 'games' && Array.isArray(m.body?.tags))
        expect(editGamePatch).toBeDefined()
        expect(editGamePatch.body.metacritic).toBe(96)
        expect(editGamePatch.body.tags).toEqual(expect.arrayContaining(['Lacrado', 'Físico', 'Genre:Action', 'hltb:main:58h']))
        expect(editGamePatch.body.notes).toBeUndefined()
        expect(editGamePatch.body.hours_played).toBeUndefined()

        // Fechar detail modal atrás e abrir #gameModal em modo Adicionar (+ Novo Jogo)
        await page.keyboard.press('Escape')
        await expect(detailModal).toHaveClass(/hidden/)
        await page.click('#btnOpenAddModal')
        await expect(gameModal).not.toHaveClass(/hidden/)
        await expect(page.locator('#modalTitle')).toHaveText('Adicionar Jogo')

        // Exclusividade mútua Físico <-> Digital via aria-pressed (zero onclick inline)
        const digitalChip = page.locator('#tagsContainer .form-tag-chip[data-tag="Digital"]')
        await fisicoChip.click()
        await expect(fisicoChip).toHaveAttribute('aria-pressed', 'true')
        await digitalChip.click()
        await expect(digitalChip).toHaveAttribute('aria-pressed', 'true')
        await expect(fisicoChip).toHaveAttribute('aria-pressed', 'false')

        await page.fill('#inputGameName', 'Hollow Knight: Silksong')
        await page.selectOption('#inputPlatform', 'Nintendo Switch 2')
        await page.selectOption('#inputStatus', 'Desejado')
        await expect(page.locator('#formPriceLabel')).toHaveText('Preço Alvo (R$)')
        await page.fill('#inputPrice', '149.90')
        await page.fill('#inputMetacritic', '95')
        await page.click('#btnSaveGameForm')
        await expect(gameModal).toHaveClass(/hidden/)

        const addGamePost = tracker.mutations.find(
            (m) => m.method === 'POST' && m.table === 'games' && m.body?.[0]?.title === 'Hollow Knight: Silksong',
        )
        expect(addGamePost).toBeDefined()
        expect(addGamePost.body[0]).toMatchObject({
            title: 'Hollow Knight: Silksong',
            platform: 'Nintendo Switch 2',
            status: 'Desejado',
            price_paid: 149.9,
            price_sold: 0,
            metacritic: 95,
        })
        expect(addGamePost.body[0].tags).toContain('Digital')
        expect(addGamePost.body[0].notes).toBeUndefined()
        expect(addGamePost.body[0].hours_played).toBeUndefined()

        expect(pageErrors).toEqual([])
        expect(tracker.interceptedRequests.length).toBe(tracker.supabaseRequests.length)
    })

    test('3. Gráficos Analytics (4 modos): alterna platform -> status -> dna -> cost sem ReferenceError e filtra por status', async ({
        page,
    }) => {
        const pageErrors = []
        page.on('pageerror', (err) => pageErrors.push(err.message))

        const { tracker } = await setupMockSupabase(page)
        await page.goto('/')
        await expect(page.locator('#globalLoader')).toHaveClass(/hidden/, { timeout: 15000 })
        await expect(page.locator('#appContainer')).toBeVisible()
        await expect(page.locator('.game-card')).toHaveCount(3)

        // Fase 11.2: Analytics inicia recolhido no desktop e abre sob demanda via Sidebar
        await expect(page.locator('#dashboardGrid')).toBeHidden()
        await page.click('#btnSidebarAnalytics')
        await expect(page.locator('#dashboardGrid')).toBeVisible()
        await expect(page.locator('#btnSidebarAnalytics')).toHaveAttribute('aria-expanded', 'true')

        // Modo STATUS (coleção contém 'À venda', que antes disparava ReferenceError no modo status)
        await page.click('button.chart-tab:has-text("STATUS")')
        await expect
            .poll(async () =>
                page.evaluate(() => window.Chart?.getChart(document.getElementById('collectionChart'))?.config.type)
            )
            .toBe('polarArea')

        const statusChartState = await page.evaluate(() => {
            const canvas = document.getElementById('collectionChart')
            const chart = window.Chart?.getChart(canvas)
            return chart
                ? {
                      type: chart.config.type,
                      labels: chart.data.labels,
                      data: chart.data.datasets[0].data,
                  }
                : null
        })

        expect(statusChartState).not.toBeNull()
        expect(statusChartState.type).toBe('polarArea')
        expect(statusChartState.labels).toEqual(expect.arrayContaining(['À venda', 'Jogando', 'Platinado']))
        expect(statusChartState.data.reduce((a, b) => a + b, 0)).toBe(3)

        // Simula clique na fatia 'À venda' do gráfico de status e confirma filtragem por g.status
        await page.evaluate(() => {
            const canvas = document.getElementById('collectionChart')
            const chart = window.Chart.getChart(canvas)
            const idx = chart.data.labels.indexOf('À venda')
            chart.options.onClick({}, [{ index: idx }])
        })

        await expect(page.locator('#chartFilterBadge')).not.toHaveClass(/hidden/)
        await expect(page.locator('#filterName')).toHaveText('À venda')
        await expect(page.locator('.game-card')).toHaveCount(1)
        await expect(page.locator('.game-card')).toContainText('Super Mario Odyssey')

        // Limpa filtro e alterna pelos demais modos (DNA e GASTOS)
        await page.click('#chartFilterBadge')
        await expect(page.locator('.game-card')).toHaveCount(3)

        await page.click('button.chart-tab:has-text("DNA")')
        await expect
            .poll(async () =>
                page.evaluate(() => window.Chart?.getChart(document.getElementById('collectionChart'))?.config.type)
            )
            .toBe('radar')

        await page.click('button.chart-tab:has-text("GASTOS")')
        await expect
            .poll(async () =>
                page.evaluate(() => window.Chart?.getChart(document.getElementById('collectionChart'))?.config.type)
            )
            .toBe('bar')

        // Também valida STATUS na aba Desejados (100% status 'Desejado')
        await page.click('button.tab-btn[data-tab="wishlist"]')
        await page.click('button.chart-tab:has-text("STATUS")')
        await expect
            .poll(async () =>
                page.evaluate(() => window.Chart?.getChart(document.getElementById('collectionChart'))?.data.labels || [])
            )
            .toEqual(['Desejado'])

        expect(pageErrors).toEqual([])
        expect(tracker.interceptedRequests.length).toBe(tracker.supabaseRequests.length)
    })

    test('4. Rede Social & Notificações (Desktop + Mobile): seguidores, seguir no modal, feed + curtida e painel notificações UUID', async ({
        page,
    }) => {
        const pageErrors = []
        page.on('pageerror', (err) => pageErrors.push(err.message))

        const { tracker } = await setupMockSupabase(page)
        await page.goto('/')
        await expect(page.locator('#globalLoader')).toHaveClass(/hidden/, { timeout: 15000 })
        await expect(page.locator('#appContainer')).toBeVisible()

        // 4a. Contadores não-zerados no header (2 seguidores, 1 seguindo)
        const followersBox = page.locator('#headerActions div[title="Seguidores"]')
        const followingBox = page.locator('#headerActions div[title="Seguindo"]')
        await expect(followersBox.locator('strong')).toHaveText('2')
        await expect(followingBox.locator('strong')).toHaveText('1')

        // 4b. Abrir #networkModal de seguidores e seguir bob_retro -> contador Seguindo sobe de 1 para 2
        await followersBox.click()
        await expect(page.locator('#networkModal')).not.toHaveClass(/hidden/)
        await expect(page.locator('#networkList')).toContainText('@alice_gamer')
        await expect(page.locator('#networkList')).toContainText('@bob_retro')

        const bobFollowBtn = page.locator('#networkList button', { hasText: /^Seguir$/ })
        await expect(bobFollowBtn).toBeVisible()
        await bobFollowBtn.click()
        await expect(followingBox.locator('strong')).toHaveText('2')
        await page.click('#networkModal .close-btn')

        // 4c. Aba Feed renderizada + curtida funcionando
        await page.click('button.tab-btn[data-tab="feed"]')
        const feedCard = page.locator('.feed-card', { hasText: 'Hollow Knight' })
        await expect(feedCard).toBeVisible()
        const likeBtn = feedCard.locator('.btn-like')
        await expect(likeBtn.locator('span')).toHaveText('1')
        await likeBtn.click()
        await expect(likeBtn.locator('span')).toHaveText('2')

        // 4d. Notificações no Desktop: abrir painel e validar clique em LIKE com ID UUID sem SyntaxError
        await page.click('button[data-notif-trigger="true"]')
        await expect(page.locator('#notifPanel')).not.toHaveClass(/hidden/)
        const likeNotif = page.locator('#notifPanel .notif-item[data-action-type="LIKE"]')
        await expect(likeNotif).toBeVisible()
        await expect(likeNotif).toHaveAttribute('data-actor-nickname', 'bob_retro')
        await likeNotif.click()
        await expect(page.locator('#notifPanel')).toHaveClass(/hidden/)

        // 4e. Notificações no Mobile (viewport < 768px): painel não pode fechar em 0ms ao clicar no item do menu mobile
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/')
        await expect(page.locator('#globalLoader')).toHaveClass(/hidden/, { timeout: 15000 })
        await expect(page.locator('#appContainer')).toBeVisible()

        await page.click('#authActions button:has(.fa-bars)')
        await expect(page.locator('#mobileMenu')).not.toHaveClass(/hidden/)
        await page.click('#mobileMenu [data-notif-trigger="true"]')
        await expect(page.locator('#notifPanel')).not.toHaveClass(/hidden/)

        // Validar que clicar na notificação FOLLOW (UUID) navega para ?u=alice_gamer (sem SyntaxError nem ?u= vazio)
        const followNotif = page.locator('#notifPanel .notif-item[data-action-type="FOLLOW"]')
        await expect(followNotif).toBeVisible()
        await Promise.all([
            page.waitForURL((url) => url.searchParams.get('u') === 'alice_gamer'),
            followNotif.click(),
        ])

        expect(pageErrors).toEqual([])
        expect(tracker.interceptedRequests.length).toBe(tracker.supabaseRequests.length)
    })

    test('5. Hub Descoberta DNA 16.1 (Editorial Cinema × Precision Tech): 0 jargão IA, Hero Y<=170px, preferredPlatform, Queue, Undo 5s não-destrutivo e Dossiê 16:9', async ({
        page,
    }) => {
        const pageErrors = []
        const consoleErrors = []
        page.on('pageerror', (err) => pageErrors.push(err.message))
        page.on('console', (msg) => {
            if (msg.type() === 'error') consoleErrors.push(msg.text())
        })

        const { tracker } = await setupMockSupabase(page, {
            extraGames: [
                {
                    id: 'game-e2e-p5r',
                    user_id: 'user-e2e-1',
                    title: 'Persona 5 Royal',
                    platform: 'PlayStation 5',
                    status: 'Platinado',
                    price_paid: 199.9,
                    price_sold: 0,
                    metacritic: 95,
                    image_url: 'https://img.local/p5r.png',
                    tags: ['Genre:RPG', 'Sub:JRPG', 'hltb:main:101h'],
                    created_at: '2026-01-14T12:00:00Z',
                },
                {
                    id: 'game-e2e-oot3d',
                    user_id: 'user-e2e-1',
                    title: 'The Legend of Zelda: Ocarina of Time 3D',
                    platform: 'Nintendo Switch',
                    status: 'Zerado',
                    price_paid: 150.0,
                    price_sold: 0,
                    metacritic: 94,
                    image_url: 'https://img.local/oot3d.png',
                    tags: ['Genre:Adventure', 'Genre:Action', 'hltb:main:27h'],
                    created_at: '2026-01-15T12:00:00Z',
                },
            ],
        })
        await page.route('**/proxy/youtube', (route) =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ videoId: 'dQw4w9WgXcQ', videoIds: ['dQw4w9WgXcQ', 'uHGShqcAHlQ'] }),
            })
        )
        await page.route('https://www.youtube.com/iframe_api', (route) =>
            route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
        )

        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto('/')
        await expect(page.locator('#globalLoader')).toHaveClass(/hidden/, { timeout: 15000 })
        await expect(page.locator('#appContainer')).toBeVisible()

        // 5a. Aba Desejados limpa com teaser Precision Tech (sem fa-wand-magic-sparkles / fa-dna)
        await page.click('#desktopSidebar .tab-btn[data-tab="wishlist"]')
        await expect(page.locator('#wishlistDiscoverTeaser')).toBeVisible()
        await expect(page.locator('#wishlistDiscoverTeaser .fa-wand-magic-sparkles, #wishlistDiscoverTeaser .fa-dna')).toHaveCount(0)
        await expect(page.locator('#discoverHubSection')).toHaveCount(0)
        await expect(page.locator('.game-card', { hasText: 'Metroid Prime 4' })).toBeVisible()

        // 5b. Abrir Hub Descoberta DNA: barra 1 linha, Hero Y <= 170px, 0 jargão IA, 0 ícones clichês
        await page.click('#btnOpenDiscoverFromWishlist')
        await expect(page.locator('#discoverHubSection')).toBeVisible()
        await expect(page.locator('#dnaCommandBar')).toBeVisible()
        await expect(page.locator('#dnaHeroCard')).toBeVisible({ timeout: 10000 })

        // Cold start otimizado: 1 chamada imediata /proxy/rawg/discover (page=1) antes do prefetch preditivo ocioso
        expect(tracker.discoverCalls.length).toBe(1)
        expect(tracker.discoverCalls[0].exclude_additions).toBe(true)
        expect(String(tracker.discoverCalls[0].genres || '')).toContain('role-playing-games-rpg')
        expect(String(tracker.discoverCalls[0].genres || '')).not.toMatch(/(?:^|,)role-playing-games(?:,|$)/)

        const antiAiAndGeom = await page.evaluate(() => {
            const hub = document.getElementById('discoverHubSection')
            const hero = document.getElementById('dnaHeroCard')
            const text = hub?.textContent || ''
            const clicheIcons = hub?.querySelectorAll('.fa-wand-magic-sparkles, .fa-dna, .fa-brain, .fa-crown').length || 0
            return {
                heroTopY: Math.round(hero?.getBoundingClientRect().top || 999),
                hasJargon: /rocchio|jogos-âncora|base de calibração|match #1 do dia/i.test(text),
                clicheIcons,
                profilePopoverInitiallyHidden: document.getElementById('dnaProfilePopover')?.classList.contains('hidden'),
            }
        })
        expect(antiAiAndGeom.heroTopY).toBeLessThanOrEqual(170)
        expect(antiAiAndGeom.hasJargon).toBe(false)
        expect(antiAiAndGeom.clicheIcons).toBe(0)
        expect(antiAiAndGeom.profilePopoverInitiallyHidden).toBe(true)

        // Popover "Seu Perfil" abre sob demanda com linguagem humana
        await page.click('#btnToggleDnaProfile')
        await expect(page.locator('#dnaProfilePopover')).not.toHaveClass(/hidden/)
        await expect(page.locator('#dnaProfilePopover')).not.toContainText(/rocchio|jogos-âncora|calibração/i)
        await page.click('#btnToggleDnaProfile')
        await expect(page.locator('#dnaProfilePopover')).toHaveClass(/hidden/)

        // Hero com afinidade >= 75%, explicação rastreável e miniaturas clicáveis de screenshots (Bug #8)
        const heroMatchText = await page.locator('#dnaHeroCard .dna-match-badge').innerText()
        expect(Number(heroMatchText.replace(/[^0-9]/g, ''))).toBeGreaterThanOrEqual(75)
        await expect(page.locator('#dnaHeroCard .dna-hero-reason')).toContainText(/Elden Ring|Zelda|Persona 5 Royal|Ocarina of Time/)

        // Micro-Patch 16.1c: diversificação dos motivos "Porque..." + fileira alinhada às colunas (zero órfãos)
        const diversityAndAlign = await page.evaluate(() => {
            const grid = document.getElementById('dnaCardsGrid')
            const cards = [...document.querySelectorAll('#dnaCardsGrid .dna-card')]
            const cols = grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 1
            const reasons = [
                document.querySelector('#dnaHeroCard .dna-hero-reason')?.textContent?.trim(),
                ...cards.map((c) => c.querySelector('.dna-card-reason')?.textContent?.trim()),
            ].filter(Boolean)
            const invalidZerouOnPlaying = reasons.some((r) => /zerou.*Tears of the Kingdom/i.test(r))
            return {
                cardCount: cards.length,
                cols,
                aligned: cols <= 1 || cards.length % cols === 0,
                uniqueReasonsCount: new Set(reasons).size,
                invalidZerouOnPlaying,
            }
        })
        expect(diversityAndAlign.aligned).toBe(true)
        expect(diversityAndAlign.uniqueReasonsCount).toBeGreaterThanOrEqual(3)
        expect(diversityAndAlign.invalidZerouOnPlaying).toBe(false)

        // Micro-Patch 16.1c: Infinite Scroll automático no #dnaLoadSentinel sem clique e preservando data-sentinel="keep-dna-scroll"
        const cardsBeforeScroll = diversityAndAlign.cardCount
        await page.evaluate(() => {
            const firstCard = document.querySelector('#dnaCardsGrid .dna-card')
            if (firstCard) firstCard.dataset.sentinel = 'keep-dna-scroll'
            window.scrollTo(0, document.documentElement.scrollHeight)
        })
        await expect
            .poll(async () => await page.locator('#dnaCardsGrid .dna-card').count(), { timeout: 8000 })
            .toBeGreaterThan(cardsBeforeScroll)
        await expect(page.locator('#dnaCardsGrid .dna-card[data-sentinel="keep-dna-scroll"]')).toHaveCount(1)
        await page.evaluate(() => window.scrollTo(0, 0))

        const heroShots = page.locator('#dnaHeroCard .dna-hero-shot-thumb')
        expect(await heroShots.count()).toBeGreaterThanOrEqual(2)
        const beforeHeroSrc = await page.locator('#dnaHeroMainImg').getAttribute('src')
        await heroShots.nth(1).click()
        await expect(page.locator('#dnaHeroMainImg')).not.toHaveAttribute('src', beforeHeroSrc || '')

        // Discovery Queue: avançar destaque no Hero (›) sem destruir os demais cards da grade
        const heroTitleBeforeQueue = await page.locator('#dnaHeroCard .dna-hero-title').innerText()
        await page.click('#dnaHeroCard [data-dna-action="queue-next"]')
        await expect(page.locator('#dnaHeroCard .dna-hero-title')).not.toHaveText(heroTitleBeforeQueue)
        await page.click('#dnaHeroCard [data-dna-action="queue-prev"]')
        await expect(page.locator('#dnaHeroCard .dna-hero-title')).toHaveText(heroTitleBeforeQueue)

        // Badge de plataforma honesto: Silksong mostra 'Nintendo Switch +2' e Factorio (só PC) nunca fabrica 'Nintendo Switch'
        const silksongEl = page.locator('#discoverHubSection article', { hasText: 'Hollow Knight: Silksong' }).first()
        await expect(silksongEl).toBeVisible()
        await expect(silksongEl.locator('.rec-platform-badge')).toContainText('Nintendo Switch +2')

        // Micro-Patch 16.1b: Deduplicação inteligente de remakes/versões base (Persona 5 Royal -> exclui Persona 5; Ocarina of Time 3D -> exclui Ocarina of Time (1998))
        await expect(page.locator('#discoverHubSection article', { hasText: /^Persona 5$/i })).toHaveCount(0)
        await expect(page.locator('#discoverHubSection article', { hasText: 'Ocarina of Time (1998)' })).toHaveCount(0)

        const factorioEl = page.locator('#discoverHubSection article', { hasText: 'Factorio: Space Age' }).first()
        await expect(factorioEl).toBeVisible()
        await expect(factorioEl.locator('.rec-platform-badge')).toContainText('PC')
        await expect(factorioEl.locator('.rec-platform-badge')).not.toContainText('Nintendo Switch')

        // 5c. Bug #2: filtrar explicitamente por PlayStation 5 prioriza 'PlayStation 5 +2' em Silksong (multiplataforma)
        await page.selectOption('#dnaPlatformSelect', 'PlayStation 5')
        await expect(page.locator('#dnaHeroCard')).toBeVisible({ timeout: 8000 })
        const silksongPs5 = page.locator('#discoverHubSection article', { hasText: 'Hollow Knight: Silksong' }).first()
        await expect(silksongPs5.locator('.rec-platform-badge')).toContainText('PlayStation 5 +2')

        // Lazy Tracks sob demanda + retorno para 'owned' / 'top'
        await page.click('[data-dna-action="select-track"][data-dna-track="discovery"]')
        await expect(page.locator('#dnaHeroCard')).toBeVisible({ timeout: 8000 })
        await page.click('[data-dna-action="select-track"][data-dna-track="essentials"]')
        await expect(page.locator('#dnaHeroCard')).toBeVisible({ timeout: 8000 })
        await page.click('[data-dna-action="select-track"][data-dna-track="indie"]')
        await expect(page.locator('#dnaHeroCard')).toBeVisible({ timeout: 8000 })
        await page.selectOption('#dnaPlatformSelect', 'owned')
        await page.click('[data-dna-action="select-track"][data-dna-track="top"]')
        await expect(page.locator('#dnaHeroCard')).toBeVisible({ timeout: 8000 })

        // 5d. Ação '+ Desejados' em Hollow Knight: Silksong -> POST games status='Desejado' com Nintendo Switch
        const silksongWishlistBtn = page
            .locator('#discoverHubSection article', { hasText: 'Hollow Knight: Silksong' })
            .first()
            .locator('[data-dna-action="add-wishlist"]')
        await silksongWishlistBtn.click()
        await expect
            .poll(() => tracker.mutations.some((m) => m.method === 'POST' && m.table === 'games' && m.body[0]?.status === 'Desejado'))
            .toBe(true)
        const wishMutation = tracker.mutations.find((m) => m.method === 'POST' && m.table === 'games' && m.body[0]?.status === 'Desejado')
        expect(wishMutation.body[0].title).toBe('Hollow Knight: Silksong')
        expect(wishMutation.body[0].platform).toBe('Nintendo Switch')

        // 5e. Ação 'Já Tenho' em Astral Chain 2 -> POST games status='Coleção' e remoção não-destrutiva
        const astralEl = page.locator('#discoverHubSection article', { hasText: 'Astral Chain 2' }).first()
        await expect(astralEl).toBeVisible()
        await astralEl.locator('[data-dna-action="mark-owned"]').click()
        await expect
            .poll(() => tracker.mutations.some((m) => m.method === 'POST' && m.table === 'games' && m.body[0]?.status === 'Coleção'))
            .toBe(true)
        const ownedMutation = tracker.mutations.find((m) => m.method === 'POST' && m.table === 'games' && m.body[0]?.status === 'Coleção')
        expect(ownedMutation.body[0].title).toBe('Astral Chain 2')

        // 5f. Bug #6 + Micro-Patch 16.1b (Micro-popover Dispensar: neutra vs negativa + Undo 5s não-destrutivo)
        await page.evaluate(() => {
            const keepCard = [...document.querySelectorAll('#dnaCardsGrid .dna-card')].find(
                (el) => !(el.textContent || '').includes('Blue Prince')
            )
            if (keepCard) keepCard.dataset.sentinel = 'keep-dna-card'
        })
        const blueEl = page.locator('#dnaCardsGrid .dna-card', { hasText: 'Blue Prince' }).first()
        await expect(blueEl).toBeVisible()

        // 1) Dispensa neutra ('Já joguei / Outra versão'): grava em recommender_ignored, NÃO grava em recommender_ignored_meta
        await blueEl.locator('[data-dna-action="ignore-rec"]').click()
        await expect(page.locator('#dnaDismissPopover')).toBeVisible()
        await page.click('#dnaDismissPopover [data-dna-dismiss-mode="neutral"]')
        await expect(blueEl).toHaveCount(0)
        // Prova de remoção não-destrutiva: o card vizinho não foi recriado
        await expect(page.locator('#dnaCardsGrid .dna-card[data-sentinel="keep-dna-card"]')).toHaveCount(1)
        const neutralState = await page.evaluate(() => ({
            ids: JSON.parse(localStorage.getItem('recommender_ignored') || '[]'),
            meta: JSON.parse(localStorage.getItem('recommender_ignored_meta') || '[]'),
        }))
        expect(neutralState.ids).toContain(91002)
        expect(neutralState.meta.some((m) => m.id === 91002)).toBe(false)

        // Toast Undo 5s restaura Blue Prince e limpa recommender_ignored
        await expect(page.locator('#dnaUndoToast')).toContainText('perfil mantido')
        await page.click('#btnDnaUndoDismiss')
        await expect(page.locator('#dnaCardsGrid .dna-card', { hasText: 'Blue Prince' })).toHaveCount(1)
        const afterUndoIds = await page.evaluate(() => JSON.parse(localStorage.getItem('recommender_ignored') || '[]'))
        expect(afterUndoIds).not.toContain(91002)

        // 2) Dispensa negativa ('Não faz meu estilo'): grava em recommender_ignored E em recommender_ignored_meta
        await page.locator('#dnaCardsGrid .dna-card', { hasText: 'Blue Prince' }).first().locator('[data-dna-action="ignore-rec"]').click()
        await expect(page.locator('#dnaDismissPopover')).toBeVisible()
        await page.click('#dnaDismissPopover [data-dna-dismiss-mode="negative"]')
        await expect(page.locator('#dnaCardsGrid .dna-card', { hasText: 'Blue Prince' })).toHaveCount(0)
        const ignoredState = await page.evaluate(() => ({
            ids: JSON.parse(localStorage.getItem('recommender_ignored') || '[]'),
            meta: JSON.parse(localStorage.getItem('recommender_ignored_meta') || '[]'),
        }))
        expect(ignoredState.ids).toContain(91002)
        expect(ignoredState.meta.some((m) => m.id === 91002)).toBe(true)

        // 5g. Novo Dossiê Modal #recRadarModal: banner 16:9, sinopse /proxy/rawg/details, screenshots, barras afinidade (0 canvas), ArrowRight + foco no Escape + Ver na Game TV
        const triggerBtn = page.locator('#dnaHeroCard [data-dna-action="open-modal"]').first()
        await triggerBtn.click()
        await expect(page.locator('#recRadarModal')).not.toHaveClass(/hidden/)
        await expect(page.locator('#recRadarModal canvas')).toHaveCount(0)
        await expect(page.locator('#recRadarModal iframe[src*="start=600"]')).toHaveCount(0)
        await expect(page.locator('#recRadarSynopsis')).not.toContainText('Carregando sinopse', { timeout: 6000 })
        await expect(page.locator('#recRadarAffinityBars .rec-affinity-row').first()).toBeVisible()

        const bannerRatio = await page.evaluate(() => {
            const img = document.getElementById('recRadarBannerImg')
            const r = img?.getBoundingClientRect()
            return r ? r.width / Math.max(1, r.height) : 0
        })
        expect(bannerRatio).toBeGreaterThan(1.4)

        const firstModalTitle = await page.locator('#recRadarTitle').innerText()
        await page.keyboard.press('ArrowRight')
        await expect(page.locator('#recRadarTitle')).not.toHaveText(firstModalTitle)

        // Escape fecha modal e restaura foco fora do modal (não fica preso em #btnRecRadarClose)
        await page.keyboard.press('Escape')
        await expect(page.locator('#recRadarModal')).toHaveClass(/hidden/)
        const focusedInsideModal = await page.evaluate(() => Boolean(document.activeElement?.closest?.('#recRadarModal')))
        expect(focusedInsideModal).toBe(false)

        // Reabre e aciona 'Ver na Game TV'
        await triggerBtn.click()
        await expect(page.locator('#recRadarModal')).not.toHaveClass(/hidden/)
        await page.click('#recRadarTvBtn')
        await expect(page.locator('#recRadarModal')).toHaveClass(/hidden/)
        await expect(page.locator('#gameTVModal')).toBeVisible({ timeout: 10000 })
        await page.keyboard.press('Escape')
        await expect(page.locator('#gameTVModal')).toHaveCount(0)

        expect(pageErrors).toEqual([])
        expect(consoleErrors).toEqual([])
        expect(tracker.interceptedRequests.length).toBe(tracker.supabaseRequests.length)
    })

    test('6. Feedback Comunitário: valida mensagem curta, contador dinâmico e envia POST write-only para community_feedback', async ({
        page,
    }) => {
        const pageErrors = []
        const consoleErrors = []
        page.on('pageerror', (err) => pageErrors.push(err.message))
        page.on('console', (msg) => {
            if (msg.type() === 'error') consoleErrors.push(msg.text())
        })

        const { tracker } = await setupMockSupabase(page)
        await page.goto('/')
        await expect(page.locator('#globalLoader')).toHaveClass(/hidden/, { timeout: 15000 })
        await expect(page.locator('#appContainer')).toBeVisible()

        // Abrir dropdown do usuário e clicar em "Enviar Feedback"
        await page.click('#authActions .user-name')
        await expect(page.locator('#userDropdown')).not.toHaveClass(/hidden/)
        await page.click('#userDropdown [data-action="open-feedback"]')
        await expect(page.locator('#feedbackModal')).not.toHaveClass(/hidden/)

        // 1. Tenta enviar mensagem curta ('oi') -> validação bloqueia sem disparar POST
        await page.fill('#feedbackMessage', 'oi')
        await expect(page.locator('#feedbackCharCount')).toHaveText('2 / 1000')
        await page.click('#btnFeedbackSubmit')
        await expect(page.locator('#feedbackModal')).not.toHaveClass(/hidden/)
        expect(tracker.mutations.filter((m) => m.table === 'community_feedback')).toHaveLength(0)

        // 2. Seleciona categoria 'sugestao', digita mensagem válida e envia
        const validMessage = 'Seria ótimo ter filtro rápido por ano de lançamento.'
        await page.selectOption('#feedbackCategory', 'sugestao')
        await page.fill('#feedbackMessage', validMessage)
        await expect(page.locator('#feedbackCharCount')).toHaveText(`${validMessage.length} / 1000`)
        await page.click('#btnFeedbackSubmit')

        await expect(page.locator('#feedbackModal')).toHaveClass(/hidden/)
        await expect(page.locator('#toastContainer')).toContainText('Obrigado! Seu feedback foi enviado com sucesso.')

        // Confirma POST write-only interceptado com payload íntegro e ZERO GET em community_feedback
        const fbMutations = tracker.mutations.filter((m) => m.method === 'POST' && m.table === 'community_feedback')
        expect(fbMutations).toHaveLength(1)
        expect(fbMutations[0].body[0]).toMatchObject({
            user_id: 'user-e2e-1',
            user_nickname: 'raul_e2e',
            category: 'sugestao',
            message: validMessage,
            status: 'novo',
        })
        const fbReads = tracker.supabaseRequests.filter(
            (r) => r.method === 'GET' && r.url.includes('/rest/v1/community_feedback')
        )
        expect(fbReads).toHaveLength(0)

        expect(pageErrors).toEqual([])
        expect(consoleErrors).toEqual([])
        expect(tracker.interceptedRequests.length).toBe(tracker.supabaseRequests.length)
    })

    test('7. Modo Visitante (?u=alice_gamer): exibe as 4 métricas HLTB públicas, oculta dados financeiros e esconde barra na aba Feed', async ({
        page,
    }) => {
        const pageErrors = []
        const consoleErrors = []
        page.on('pageerror', (err) => pageErrors.push(err.message))
        page.on('console', (msg) => {
            if (msg.type() === 'error') consoleErrors.push(msg.text())
        })

        const { tracker } = await setupMockSupabase(page)

        // Fase 20.1 (Fix P1-2): pré-popula chaves privadas do dono no localStorage antes de visitar ?u=alice_gamer
        const ownerSentinelStorage = {
            gv_tv_history_v1: JSON.stringify([
                {
                    id: 'ownerSecretVid',
                    type: 'youtube',
                    format: 'TRAILER',
                    channelKey: 'MIX',
                    videoTitle: 'Segredo Privado do Dono',
                    game: { id: 'owner-1', title: 'Segredo Privado do Dono', platform: 'PC', status: 'Coleção' },
                },
            ]),
            gv_tv_cooldown_v1: JSON.stringify({
                v: 1,
                games: { segredoprivadododono: { t: Math.floor(Date.now() / 1000), f: 'segredo', s: 0 } },
                videos: { ownerSecretVid: { t: Math.floor(Date.now() / 1000), st: 'w' } },
            }),
            gv_tv_captions_pt: '1',
            gv_tv_ticker_visible: 'true',
            gv_tv_discovery_format: 'gameplay',
        }
        await page.addInitScript((sentinel) => {
            try {
                Object.entries(sentinel).forEach(([k, v]) => window.localStorage.setItem(k, v))
            } catch {
                // ignora
            }
        }, ownerSentinelStorage)

        await page.goto('/?u=alice_gamer')
        await expect(page.locator('#globalLoader')).toHaveClass(/hidden/, { timeout: 15000 })
        await expect(page.locator('#appContainer')).toBeVisible()

        // Confirma modo visitante exibindo perfil de alice_gamer
        await expect(page.locator('#headerActions')).toContainText('ALICE_GAMER')

        // Confirma #timeStatsContainer visível com as 4 métricas corretas (Hollow Knight 27/41/64 + Celeste 8/14/38)
        const timeStats = page.locator('#timeStatsContainer')
        await expect(timeStats).toBeVisible()
        await expect(timeStats).toContainText('História Principal')
        await expect(timeStats).toContainText('35h')
        await expect(timeStats).toContainText('História + Extras')
        await expect(timeStats).toContainText('55h')
        await expect(timeStats).toContainText('Completista (100%)')
        await expect(timeStats).toContainText('102h')
        await expect(timeStats).toContainText('Horas Jogadas')

        // Confirma que KPIs financeiros privados permanecem ocultos no modo visitante
        const kpiContainer = page.locator('#kpi-container')
        await expect(kpiContainer).toContainText('Jogos na Base')
        await expect(kpiContainer).not.toContainText('Investimento Líquido')
        await expect(kpiContainer).not.toContainText('Retorno Vendas')
        await expect(kpiContainer).not.toContainText('123,45')

        // Alterna para aba Feed -> #timeStatsContainer deve ser ocultado
        await page.click('button.tab-btn[data-tab="feed"]')
        await expect(timeStats).toBeHidden()

        // Retorna para aba Coleção -> #timeStatsContainer volta a ficar visível
        await page.click('button.tab-btn[data-tab="collection"]')
        await expect(timeStats).toBeVisible()
        await expect(timeStats).toContainText('35h')

        // Fase 14.2: Descoberta DNA e teaser em Desejados permanecem 100% ocultos no Modo Visitante
        await expect(page.locator('#desktopSidebar .tab-btn[data-tab="discover"]')).toBeHidden()
        await page.click('#desktopSidebar .tab-btn[data-tab="wishlist"]')
        await expect(page.locator('#wishlistDiscoverTeaser')).toBeHidden()
        await page.click('#desktopSidebar .tab-btn[data-tab="collection"]')

        // Command Palette no Modo Visitante oculta ações exclusivas do dono (incluindo Descoberta DNA)
        await page.keyboard.press('Control+k')
        await expect(page.locator('#commandPaletteModal')).toBeVisible()
        await page.fill('#commandPaletteInput', 'Descoberta DNA')
        await expect(page.locator('#commandPaletteList [data-cmd-id="nav-discover"]')).toHaveCount(0)
        await expect(page.locator('#commandPaletteList')).toContainText('Nenhum comando ou jogo encontrado')
        await page.fill('#commandPaletteInput', 'Novo Jogo')
        await expect(page.locator('#commandPaletteList')).not.toContainText('+ Novo Jogo')
        await page.fill('#commandPaletteInput', 'Exportar')
        await expect(page.locator('#commandPaletteList')).not.toContainText('Exportar Excel')
        await page.fill('#commandPaletteInput', 'Feedback')
        await expect(page.locator('#commandPaletteList')).not.toContainText('Enviar Feedback')
        await page.fill('#commandPaletteInput', 'Celeste')
        await expect(page.locator('#commandPaletteList')).toContainText('Celeste')
        await page.keyboard.press('Escape')
        await expect(page.locator('#commandPaletteModal')).toHaveClass(/hidden/)

        // Fase 12.1 + 19.1: Game TV no Modo Visitante oculta price_paid (zero R$), Favoritos da TV e parseia HLTB case-insensitive
        await page.route('**/proxy/youtube', async (route) => {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    videoId: 'dQw4w9WgXcQ',
                    videoIds: ['dQw4w9WgXcQ'],
                    videos: [
                        {
                            id: 'dQw4w9WgXcQ',
                            title: 'Celeste — Official Gameplay Trailer',
                            channel: 'Extremely OK Games',
                            duration: '2:18',
                            views: '1.9M views',
                            thumbnail: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
                        },
                    ],
                }),
            })
        })
        await page.route('https://www.youtube.com/iframe_api', (route) =>
            route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
        )
        await page.route('https://i.ytimg.com/**', (route) =>
            route.fulfill({
                status: 200,
                contentType: 'image/png',
                body: Buffer.from(
                    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
                    'base64'
                ),
            })
        )
        await page.evaluate(() => window.gameTV.toggle())
        await expect(page.locator('#gameTVModal')).toBeVisible({ timeout: 10000 })
        await expect(page.locator('.winbox')).toHaveCount(0)
        await expect(page.locator('#tvContextMeta')).toContainText(/\d+h/, { timeout: 10000 })
        await expect(page.locator('#tvContextMeta')).not.toContainText('R$')
        await expect(page.locator('#tvContextMeta')).not.toContainText('123,45')
        await expect(page.locator('#btnTvQuickPlay')).toBeHidden()
        await expect(page.locator('#btnTvToggleFavorite')).toBeHidden()
        await expect(page.locator('#tvTickerBar')).not.toContainText('COTAÇÃO DO COFRE')

        // Fase 17.1 + Micro-Patch 19.1c: abrir Ficha no Modo Visitante sobre Game TV mantém Cinema (zero auto-PiP), z-index acima e zero dados privados
        await page.click('#btnTvOpenDetail')
        const visitorDetailModal = page.locator('#gameDetailModal')
        await expect(visitorDetailModal).not.toHaveClass(/hidden/)
        await expect(page.locator('#gameTVModal')).not.toHaveClass(/is-pip-mode/)
        const visitorDetailOnTop = await page.evaluate(() => {
            const detailEl = document.getElementById('gameDetailModal')
            const content = detailEl.querySelector('.modal-content') || detailEl
            const r = content.getBoundingClientRect()
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
            return Boolean(hit && detailEl.contains(hit))
        })
        expect(visitorDetailOnTop).toBe(true)
        await expect(visitorDetailModal.locator('iframe')).toHaveCount(0)
        await expect(visitorDetailModal).not.toContainText('R$')
        await expect(visitorDetailModal).not.toContainText('123,45')
        await expect(visitorDetailModal).not.toContainText('89,90')
        await expect(visitorDetailModal).not.toContainText('VALOR PAGO')
        await expect(visitorDetailModal).not.toContainText('Nota privada secreta da Alice')
        await expect(page.locator('#btnEditFromDetail')).toBeHidden()
        await expect(page.locator('#detailStatusSelect')).toHaveCount(0)
        await expect(page.locator('#btnEditHLTBInline')).toHaveCount(0)
        await page.keyboard.press('Escape')
        await expect(visitorDetailModal).toHaveClass(/hidden/)
        await expect(page.locator('#gameTVModal')).toBeVisible()
        await expect(page.locator('#gameTVModal')).not.toHaveClass(/is-pip-mode/)

        // Fase 12.3 + 19.1b + 20.1: Modo Visitante na Guia 2.0 mantém Favoritos, + Desejados, Não Tenho Interesse e R$ 100% ocultos;
        // CC/Ticker/Zapping funcionam em RAM sem ler nem poluir o localStorage do dono!
        await expect(page.locator('#btnTvCaptions')).toBeVisible()
        await page.click('#btnTvCaptions')
        await page.click('.tv-transport-bar [data-tv-action="next"]')
        await expect(page.locator('#tvContextTitle')).not.toContainText('Sintonizando', { timeout: 10000 })
        await page.click('#btnTvToggleGuide')
        await expect(page.locator('#gameTVModal')).toHaveClass(/is-drawer-open/)
        await expect(page.locator('#tvMoodStrip')).toHaveCount(0)
        await expect(page.locator('#tvChannelsModeSwitch [data-tv-channel-mode="favorites"]')).toHaveCount(0)
        await expect(page.locator('#tvGuideDrawer')).not.toContainText('R$')
        await expect(page.locator('#tvGuideDrawer')).not.toContainText('123,45')

        // Aba Histórico no Modo Visitante NÃO pode exibir o histórico privado do dono
        await page.click('#tvRailTabs [data-tv-tab="history"]')
        await expect(page.locator('#tvRailBody')).not.toContainText('Segredo Privado do Dono')
        await page.click('#btnClearTvHistory')
        await page.click('#tvRailTabs [data-tv-tab="channels"]')

        await page.fill('#tvQuickSearchInput', 'Celeste')
        await expect(page.locator('#tvQuickSearchResults')).toContainText('Celeste')
        await expect(page.locator('#tvQuickSearchResults')).not.toContainText('R$')
        await page.click('#btnClearTvSearch')
        await page.click('#tvChannelsModeSwitch [data-tv-channel-mode="discover"]')
        await page.click('#tvEPGDiscoveryList .epg-channel-row[data-tv-channel="DISCOVER_ELITE"]')
        await expect(page.locator('#tvDiscoveryPill')).toBeVisible({ timeout: 10000 })
        await expect(page.locator('#btnTvAddWishlist')).toHaveCount(0)
        await expect(page.locator('#btnTvDismissDiscovery')).toHaveCount(0)
        await expect(page.locator('#tvDiscoverySlot')).toBeEmpty()

        await page.keyboard.press('Escape')
        await expect(page.locator('#gameTVModal')).not.toHaveClass(/is-drawer-open/)
        await page.keyboard.press('Escape')
        await expect(page.locator('#gameTVModal')).toHaveCount(0)

        // Prova absoluta Fix P1-2: todas as chaves privadas do dono permanecem 100% intactas no localStorage
        const storageAfterVisitor = await page.evaluate(() => ({
            gv_tv_history_v1: localStorage.getItem('gv_tv_history_v1'),
            gv_tv_cooldown_v1: localStorage.getItem('gv_tv_cooldown_v1'),
            gv_tv_captions_pt: localStorage.getItem('gv_tv_captions_pt'),
            gv_tv_ticker_visible: localStorage.getItem('gv_tv_ticker_visible'),
            gv_tv_discovery_format: localStorage.getItem('gv_tv_discovery_format'),
        }))
        expect(storageAfterVisitor).toEqual(ownerSentinelStorage)

        // Fase 15.1 v4: Vitrine 3D Espacial no Modo Visitante exibe sinopse real do Celeste com 0 R$, 0 R$/h, 0 notes e 0 #showcaseStatusSelect
        await page.click('#viewModeToggle [data-view-mode="showcase"]')
        await expect(page.locator('#gamesContainer')).toHaveClass(/is-showcase-mode/)
        await expect(page.locator('#showcaseStage')).toBeVisible()
        await expect(page.locator('#showcaseDossier')).toBeVisible()
        await expect(page.locator('#showcaseBgCanvas')).toBeVisible()
        await expect(page.locator('#summaryStrip')).toBeHidden()
        await expect(page.locator('.showcase-card-3d')).toHaveCount(2)
        await expect(page.locator('#showcaseSynopsis')).toContainText('Madeline', { timeout: 6000 })
        await expect(page.locator('#showcaseEyebrowLine')).toContainText('Extremely OK Games')
        await expect(page.locator('#showcaseStatusSelect')).toHaveCount(0)
        await expect(page.locator('#showcaseDossier .showcase-status-badge')).toBeVisible()
        await expect(page.locator('#showcaseDossier')).not.toContainText('R$')
        await expect(page.locator('#showcaseDossier')).not.toContainText('/h')
        await expect(page.locator('#showcaseDossier')).not.toContainText('123,45')
        await expect(page.locator('#showcaseDossier')).not.toContainText('89,90')
        await expect(page.locator('#showcaseDossier')).not.toContainText('Nota privada secreta da Alice')
        await expect(page.locator('#showcaseNoteBlock')).toBeHidden()
        await expect(page.locator('#showcaseStage')).not.toContainText(/CAP[IÍ]TULO/i)
        await page.click('#viewModeToggle [data-view-mode="grid"]')
        await expect(page.locator('#showcaseStage')).toHaveCount(0)
        await expect(page.locator('#gamesContainer')).not.toHaveClass(/is-showcase-mode/)

        // Fase 17.1: abrir #gameDetailModal da Grade no Modo Visitante (Celeste com nota privada) zera 100% dados privados
        await page.locator('.game-card', { hasText: 'Celeste' }).click()
        await expect(page.locator('#gameDetailModal')).not.toHaveClass(/hidden/)
        await expect(page.locator('#gameDetailModal')).not.toContainText('R$')
        await expect(page.locator('#gameDetailModal')).not.toContainText('89,90')
        await expect(page.locator('#gameDetailModal')).not.toContainText('VALOR PAGO')
        await expect(page.locator('#gameDetailModal')).not.toContainText('Nota privada secreta da Alice')
        await expect(page.locator('#btnEditFromDetail')).toBeHidden()
        await expect(page.locator('#detailStatusSelect')).toHaveCount(0)
        await expect(page.locator('#btnEditHLTBInline')).toHaveCount(0)
        await page.keyboard.press('Escape')
        await expect(page.locator('#gameDetailModal')).toHaveClass(/hidden/)

        // Fase 16.1: Descoberta DNA e teaser de Desejados 100% ocultos no Modo Visitante
        await expect(page.locator('#desktopSidebar .tab-btn[data-tab="discover"]')).toBeHidden()
        await expect(page.locator('#discoverHubSection')).toHaveCount(0)
        await page.click('#desktopSidebar .tab-btn[data-tab="wishlist"]')
        await expect(page.locator('#wishlistDiscoverTeaser')).toHaveCount(0)

        expect(pageErrors).toEqual([])
        expect(consoleErrors).toEqual([])
        expect(tracker.interceptedRequests.length).toBe(tracker.supabaseRequests.length)
    })

    test('8. Experiência Mobile App-Like (390x844 e 360x800 com touch): zero overflow, 1º card acima da dobra, HLTB 2x2, Bottom Nav e modais íntegros', async ({
        browser,
    }) => {
        for (const viewport of [
            { width: 390, height: 844 },
            { width: 360, height: 800 },
        ]) {
            const context = await browser.newContext({
                viewport,
                isMobile: true,
                hasTouch: true,
            })
            const page = await context.newPage()
            const pageErrors = []
            const consoleErrors = []
            const cspViolations = []
            const failedLocalResponses = []

            page.on('pageerror', (err) => pageErrors.push(err.message))
            page.on('response', (res) => {
                if (res.url().startsWith('http://localhost:5500/') && res.status() >= 400) {
                    failedLocalResponses.push(`${res.status()} ${res.url()}`)
                }
            })
            page.on('console', (msg) => {
                if (msg.type() === 'error') {
                    const txt = msg.text()
                    consoleErrors.push(txt)
                    if (txt.toLowerCase().includes('content security policy')) {
                        cspViolations.push(txt)
                    }
                }
            })

            const { tracker } = await setupMockSupabase(page)
            await page.route('**/proxy/rawg/details', async (route) => {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        name: 'The Legend of Zelda: Tears of the Kingdom',
                        description_raw: 'Aventura épica em Hyrule.',
                        website: 'https://zelda.nintendo.com',
                        metacritic: 96,
                    }),
                })
            })
            await page.route('**/proxy/youtube', async (route) => {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        videoId: 'dQw4w9WgXcQ',
                        videoIds: ['dQw4w9WgXcQ', 'uHGShqcAHlQ'],
                        videos: [
                            {
                                id: 'dQw4w9WgXcQ',
                                title: 'Tears of the Kingdom — Official Gameplay Showcase',
                                channel: 'Nintendo',
                                duration: '13:45',
                                views: '9.8M views',
                                thumbnail: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
                            },
                            {
                                id: 'uHGShqcAHlQ',
                                title: 'Tears of the Kingdom — Full Main Theme OST',
                                channel: 'Nintendo Music',
                                duration: '4:32',
                                views: '5.4M views',
                                thumbnail: 'https://i.ytimg.com/vi/uHGShqcAHlQ/hqdefault.jpg',
                            },
                        ],
                    }),
                })
            })
            await page.route('https://www.youtube.com/iframe_api', (route) =>
                route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
            )
            await page.route('https://i.ytimg.com/**', (route) =>
                route.fulfill({
                    status: 200,
                    contentType: 'image/png',
                    body: Buffer.from(
                        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
                        'base64'
                    ),
                })
            )

            await page.goto('http://localhost:5500/')
            await expect(page.locator('#globalLoader')).toHaveClass(/hidden/, { timeout: 15000 })
            await expect(page.locator('#appContainer')).toBeVisible()
            await expect(page.locator('.game-card')).toHaveCount(3)

            // Fase 15.1 v4: Vitrine 3D Espacial no Mobile (390x844 e 360x800): 0px overflow, hint touch, sem corte de badges, strip de screenshots e botões >= 44px
            await page.click('#viewModeToggle [data-view-mode="showcase"]')
            await expect(page.locator('#gamesContainer')).toHaveClass(/is-showcase-mode/)
            await expect(page.locator('#showcaseStage')).toBeVisible()
            await expect(page.locator('#showcaseBgCanvas')).toBeVisible()
            await expect(page.locator('.showcase-card-3d')).toHaveCount(3)
            await expect(page.locator('#showcaseHint')).toContainText('Arraste para navegar')
            const firstMobileTitle = await page.locator('#showcaseHudTitle').innerText()
            const showcaseMobileMetrics = await page.evaluate(() => {
                const dossier = document.getElementById('showcaseDossier')
                const dRect = dossier.getBoundingClientRect()
                const badges = [...dossier.querySelectorAll('.showcase-status-select, .showcase-status-badge, .showcase-highlight-badge')]
                const anyClippedRight = badges.some((el) => el.getBoundingClientRect().right > dRect.right + 1.5)
                const btns = [...dossier.querySelectorAll('.showcase-hud-btn')].filter(
                    (b) => getComputedStyle(b).display !== 'none'
                )
                const minBtnHeight = btns.reduce((m, b) => Math.min(m, Math.round(b.getBoundingClientRect().height)), 999)
                return {
                    scrollWidth: document.documentElement.scrollWidth,
                    innerWidth: window.innerWidth,
                    anyClippedRight,
                    minBtnHeight,
                }
            })
            expect(showcaseMobileMetrics.scrollWidth).toBeLessThanOrEqual(showcaseMobileMetrics.innerWidth)
            expect(showcaseMobileMetrics.anyClippedRight).toBe(false)
            expect(showcaseMobileMetrics.minBtnHeight).toBeGreaterThanOrEqual(44)
            await page.click('[data-showcase-nav="next"]')
            await expect(page.locator('#showcaseHudTitle')).not.toHaveText(firstMobileTitle, { timeout: 6000 })
            await page.click('#viewModeToggle [data-view-mode="grid"]')
            await expect(page.locator('#showcaseStage')).toHaveCount(0)
            await expect(page.locator('.game-card')).toHaveCount(3)

            // 8a. Zero overflow horizontal na Coleção + Header compacto (<= 60px) + 1º card acima da dobra em 2 colunas
            const colecaoMetrics = await page.evaluate(() => {
                const grid = document.querySelector('.games-grid')
                const firstCard = document.querySelector('.game-card')
                const header = document.querySelector('.glass-header')
                const cols = grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 0
                return {
                    scrollWidth: document.documentElement.scrollWidth,
                    innerWidth: window.innerWidth,
                    headerHeight: header ? Math.round(header.getBoundingClientRect().height) : 999,
                    firstCardY: firstCard ? firstCard.getBoundingClientRect().top : 9999,
                    gridCols: cols,
                }
            })
            expect(colecaoMetrics.scrollWidth).toBeLessThanOrEqual(colecaoMetrics.innerWidth)
            expect(colecaoMetrics.headerHeight).toBeLessThanOrEqual(60)
            expect(colecaoMetrics.firstCardY).toBeLessThanOrEqual(380)
            expect(colecaoMetrics.gridCols).toBe(2)
            expect(failedLocalResponses).toEqual([])

            // 8b. Toggle 'Gráficos' expande KPIs + Gráfico (4 abas sem corte) + HLTB 2x2 sem overflow horizontal
            await expect(page.locator('#dashboardGrid')).toBeHidden()
            await page.click('#btnToggleMobileDashboard')
            await expect(page.locator('#dashboardGrid')).toBeVisible()
            await expect(page.locator('#timeStatsContainer')).toBeVisible()
            const dashboardMetrics = await page.evaluate(() => {
                const el = document.getElementById('timeStatsContainer')
                const controls = document.querySelector('.chart-controls')
                const cRect = controls.getBoundingClientRect()
                const tabs = [...controls.querySelectorAll('.chart-tab')].filter(
                    (b) => getComputedStyle(b).display !== 'none'
                )
                const allTabsFit = tabs.every((b) => b.getBoundingClientRect().right <= cRect.right + 1.5)
                return {
                    scrollWidth: el.scrollWidth,
                    clientWidth: el.clientWidth,
                    docScrollWidth: document.documentElement.scrollWidth,
                    innerWidth: window.innerWidth,
                    visibleChartTabs: tabs.length,
                    allTabsFit,
                }
            })
            expect(dashboardMetrics.scrollWidth).toBeLessThanOrEqual(dashboardMetrics.clientWidth + 1)
            expect(dashboardMetrics.docScrollWidth).toBeLessThanOrEqual(dashboardMetrics.innerWidth)
            expect(dashboardMetrics.visibleChartTabs).toBe(4)
            expect(dashboardMetrics.allTabsFit).toBe(true)
            // Recolhe novamente
            await page.click('#btnToggleMobileDashboard')

            // 8b2. Drawer de Filtros: botão 'Limpar tudo' no rodapé diretamente clicável (acima de #mobileBottomNav)
            await page.click('#btnOpenFilters')
            await expect(page.locator('#filterDrawer')).toHaveClass(/open/)
            await page.waitForTimeout(380)
            const filterFooterClickable = await page.evaluate(() => {
                const btn = document.getElementById('btnClearFilters')
                const r = btn.getBoundingClientRect()
                const topEl = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
                return Boolean(topEl && (topEl === btn || btn.contains(topEl)))
            })
            expect(filterFooterClickable).toBe(true)
            await page.click('#fdCloseBtn')

            // 8c. Menu hambúrguer clicável sem interceptação de backdrop
            await page.click('#btnMobileMenuToggle')
            await expect(page.locator('#mobileMenu')).not.toHaveClass(/hidden/)
            const menuHitOk = await page.evaluate(() => {
                const item = document.querySelector('#mobileMenu [data-action="open-feedback"]')
                const r = item.getBoundingClientRect()
                const topEl = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
                return Boolean(topEl && item.contains(topEl))
            })
            expect(menuHitOk).toBe(true)
            await page.click('#btnMobileMenuToggle')

            // 8d. Modal de Detalhes do Jogo: zero overflow, zero autoplay YouTube e .close-btn <= 56px de largura / >= 40px de altura
            await page.locator('.game-card').first().click()
            await expect(page.locator('#gameDetailModal')).not.toHaveClass(/hidden/)
            await expect(page.locator('#gameDetailModal iframe')).toHaveCount(0)
            const detailModalMetrics = await page.evaluate(() => {
                const mc = document.querySelector('#gameDetailModal .modal-content')
                const closeBtn = mc.querySelector('.close-btn')
                const cr = closeBtn.getBoundingClientRect()
                return {
                    scrollWidth: mc.scrollWidth,
                    clientWidth: mc.clientWidth,
                    closeW: Math.round(cr.width),
                    closeH: Math.round(cr.height),
                    closeRight: Math.round(cr.right),
                    vw: window.innerWidth,
                }
            })
            expect(detailModalMetrics.scrollWidth).toBeLessThanOrEqual(detailModalMetrics.clientWidth + 1)
            expect(detailModalMetrics.closeW).toBeLessThanOrEqual(56)
            expect(detailModalMetrics.closeH).toBeGreaterThanOrEqual(40)
            expect(detailModalMetrics.closeRight).toBeLessThanOrEqual(detailModalMetrics.vw)
            await page.click('#gameDetailModal .modal-floating-close')

            // 8d-2. Fase 17.2: #gameModal Mobile (Adicionar Jogo) com 0px overflow e botões >= 44px
            await page.click('#mobileBottomNav [data-mobile-action="add-game"]')
            await expect(page.locator('#gameModal')).not.toHaveClass(/hidden/)
            const formMobileMetrics = await page.evaluate(() => {
                const mc = document.querySelector('#gameModal .modal-content')
                const saveBtn = document.getElementById('btnSaveGameForm')
                const sr = saveBtn.getBoundingClientRect()
                return {
                    scrollWidth: mc.scrollWidth,
                    clientWidth: mc.clientWidth,
                    saveH: Math.round(sr.height),
                }
            })
            expect(formMobileMetrics.scrollWidth).toBeLessThanOrEqual(formMobileMetrics.clientWidth + 1)
            expect(formMobileMetrics.saveH).toBeGreaterThanOrEqual(44)
            await page.click('#btnCloseModal')
            await expect(page.locator('#gameModal')).toHaveClass(/hidden/)

            // 8e. Bottom Nav -> Desejados (teaser slim) -> Mais -> Descoberta DNA + #recRadarModal sem overflow horizontal
            await page.click('#mobileBottomNav [data-mobile-tab="wishlist"]')
            await expect(page.locator('#wishlistDiscoverTeaser')).toBeVisible()

            await page.click('#mobileBottomNav [data-mobile-action="open-more"]')
            await expect(page.locator('#mobileMoreSheet')).not.toHaveClass(/hidden/)
            await page.click('#mobileMoreSheet [data-sheet-tab="discover"]')
            await expect(page.locator('#discoverHubSection')).toBeVisible()
            await expect(page.locator('#dnaHeroCard')).toBeVisible({ timeout: 10000 })

            const discoverMobileMetrics = await page.evaluate(() => {
                const btns = [...document.querySelectorAll('#discoverHubSection .dna-action-btn, #discoverHubSection .dna-pill-btn')]
                const minBtnHeight = btns.reduce((min, b) => Math.min(min, Math.round(b.getBoundingClientRect().height)), 999)
                return {
                    scrollWidth: document.documentElement.scrollWidth,
                    innerWidth: window.innerWidth,
                    minBtnHeight,
                }
            })
            expect(discoverMobileMetrics.scrollWidth).toBeLessThanOrEqual(discoverMobileMetrics.innerWidth)
            expect(discoverMobileMetrics.minBtnHeight).toBeGreaterThanOrEqual(42)

            await page.locator('#dnaHeroCard').click()
            await expect(page.locator('#recRadarModal')).not.toHaveClass(/hidden/)
            const recModalMetrics = await page.evaluate(() => {
                const mc = document.querySelector('#recRadarModal .modal-content')
                const closeBtn = mc.querySelector('.close-btn')
                const cr = closeBtn.getBoundingClientRect()
                const navBtns = [...document.querySelectorAll('#recRadarModal .modal-nav-btn')]
                const allNavHidden = navBtns.every((b) => getComputedStyle(b).display === 'none')
                return {
                    scrollWidth: mc.scrollWidth,
                    clientWidth: mc.clientWidth,
                    closeW: Math.round(cr.width),
                    closeH: Math.round(cr.height),
                    closeRight: Math.round(cr.right),
                    vw: window.innerWidth,
                    allNavHidden,
                }
            })
            expect(recModalMetrics.scrollWidth).toBeLessThanOrEqual(recModalMetrics.clientWidth + 1)
            expect(recModalMetrics.closeW).toBeLessThanOrEqual(56)
            expect(recModalMetrics.closeH).toBeGreaterThanOrEqual(40)
            expect(recModalMetrics.closeRight).toBeLessThanOrEqual(recModalMetrics.vw)
            expect(recModalMetrics.allNavHidden).toBe(true)
            await page.click('#btnRecRadarClose')

            // 8f. Navegação Mobile: Bottom Nav exibe 'Game TV' (sem 'Feed') e Sheet 'Mais' exibe 'Feed Social' (sem 'Game TV')
            const bottomNavState = await page.evaluate(() => ({
                hasGameTv: Boolean(document.querySelector('#mobileBottomNav [data-mobile-action="gametv"]')),
                hasFeed: Boolean(document.querySelector('#mobileBottomNav [data-mobile-tab="feed"]')),
            }))
            expect(bottomNavState.hasGameTv).toBe(true)
            expect(bottomNavState.hasFeed).toBe(false)

            await page.click('#mobileBottomNav [data-mobile-action="open-more"]')
            await expect(page.locator('#mobileMoreSheet')).not.toHaveClass(/hidden/)
            const moreSheetState = await page.evaluate(() => ({
                hasFeed: Boolean(document.querySelector('#mobileMoreSheet [data-sheet-tab="feed"]')),
                hasGameTv: Boolean(document.querySelector('#mobileMoreSheet [data-sheet-action="gametv"]')),
            }))
            expect(moreSheetState.hasFeed).toBe(true)
            expect(moreSheetState.hasGameTv).toBe(false)

            await page.click('#mobileMoreSheet [data-sheet-tab="feed"]')
            await expect(page.locator('.feed-card', { hasText: 'Hollow Knight' })).toBeVisible()
            await expect(page.locator('#recommendationsSection')).toBeHidden()
            await expect(page.locator('.controls-panel')).toBeHidden()
            const feedOverflow = await page.evaluate(
                () => document.documentElement.scrollWidth <= window.innerWidth
            )
            expect(feedOverflow).toBe(true)

            // 8g. Fase 18.2: Game TV 2.0 Cinema Mobile aberta da Bottom Nav (1 toque): Drawer fechado, 0 FA, <= 12 controles, 0 Sair duplicado, Modo Rádio e Bottom Sheet Drawer
            await page.click('#mobileBottomNav [data-mobile-action="gametv"]')
            await expect(page.locator('#gameTVModal')).toBeVisible()
            await expect(page.locator('#tvContextTitle')).not.toContainText('Sintonizando', { timeout: 10000 })
            await expect(page.locator('#gameTVModal')).not.toHaveClass(/is-drawer-open/)
            await expect(page.locator('#tvTickerBar')).toHaveClass(/is-hidden/)

            const tvMobileMetrics = await page.evaluate(() => {
                const modal = document.getElementById('gameTVModal')
                const closeBtn = document.getElementById('btnCloseGameTV')
                const stageFsBtn = document.getElementById('btnStageFullscreenTV')
                const tickerTrack = document.querySelector('#tvTickerBar .tv-ticker-track')
                const headerTitle = document.getElementById('tvHubTitle')?.textContent || ''
                const mr = modal.getBoundingClientRect()
                const cr = closeBtn.getBoundingClientRect()
                const sfsr = stageFsBtn ? stageFsBtn.getBoundingClientRect() : { width: 0, height: 0 }
                const topAtClose = document.elementFromPoint(cr.left + cr.width / 2, cr.top + cr.height / 2)
                const animDurationStr = tickerTrack ? getComputedStyle(tickerTrack).animationDuration : '0s'
                const tickerDurationSec = parseFloat(animDurationStr) || 0
                const allTvText = (modal.textContent || '').toLowerCase()
                const forbiddenFound = ['twitch', 'ign', 'mtv', 'playtv', 'telecine'].filter((b) =>
                    new RegExp(`\\b${b}\\b`, 'i').test(allTvText)
                )
                const faCount = modal.querySelectorAll('.fa-solid, .fa-regular').length
                const visibleControlBtns = [...modal.querySelectorAll('button')].filter((b) => {
                    if (b.closest('#tvGalleryHudSlot')) return false
                    const st = getComputedStyle(b)
                    const r = b.getBoundingClientRect()
                    return st.display !== 'none' && st.visibility !== 'hidden' && parseFloat(st.opacity) > 0 && r.width > 0 && r.height > 0
                }).length
                return {
                    w: Math.round(mr.width),
                    h: Math.round(mr.height),
                    vw: window.innerWidth,
                    scrollW: modal.scrollWidth,
                    clientW: modal.clientWidth,
                    closeW: Math.round(cr.width),
                    closeH: Math.round(cr.height),
                    closeClickable: Boolean(topAtClose && (topAtClose === closeBtn || closeBtn.contains(topAtClose))),
                    hasDuplicateTvEmoji: headerTitle.includes('📺'),
                    hasFicha: Boolean(document.getElementById('btnTvOpenDetail')),
                    hasTicker: Boolean(document.getElementById('tvTickerBar')),
                    tickerDurationSec,
                    hasProgress: Boolean(document.getElementById('tvProgressBarContainer')),
                    epgCount: document.querySelectorAll('#tvEPGChannelList .epg-channel-row').length,
                    scopeCount: document.querySelectorAll('#tvRailBody .tv-scope-chip').length,
                    modeSegCount: document.querySelectorAll('#tvChannelsModeSwitch .tv-mode-seg-btn').length,
                    moodStripCount: document.querySelectorAll('#tvMoodStrip').length,
                    captionsBtnH: Math.round(document.getElementById('btnTvCaptions')?.getBoundingClientRect().height || 0),
                    stageFsW: Math.round(sfsr.width),
                    stageFsH: Math.round(sfsr.height),
                    faCount,
                    visibleControlBtns,
                    forbiddenFound,
                }
            })
            expect(tvMobileMetrics.w).toBeLessThanOrEqual(tvMobileMetrics.vw)
            expect(tvMobileMetrics.scrollW).toBeLessThanOrEqual(tvMobileMetrics.clientW + 1)
            expect(tvMobileMetrics.closeW).toBeGreaterThanOrEqual(44)
            expect(tvMobileMetrics.closeH).toBeGreaterThanOrEqual(44)
            expect(tvMobileMetrics.closeClickable).toBe(true)
            expect(tvMobileMetrics.hasDuplicateTvEmoji).toBe(false)
            expect(tvMobileMetrics.hasFicha).toBe(true)
            expect(tvMobileMetrics.hasTicker).toBe(true)
            expect(tvMobileMetrics.tickerDurationSec).toBeGreaterThanOrEqual(30)
            expect(tvMobileMetrics.hasProgress).toBe(true)
            expect(tvMobileMetrics.epgCount).toBe(6)
            expect(tvMobileMetrics.scopeCount).toBe(4)
            expect(tvMobileMetrics.modeSegCount).toBe(3)
            expect(tvMobileMetrics.moodStripCount).toBe(0)
            expect(tvMobileMetrics.captionsBtnH).toBeGreaterThanOrEqual(40)
            expect(tvMobileMetrics.stageFsW).toBeGreaterThanOrEqual(44)
            expect(tvMobileMetrics.stageFsH).toBeGreaterThanOrEqual(44)
            expect(tvMobileMetrics.faCount).toBe(0)
            expect(tvMobileMetrics.visibleControlBtns).toBeLessThanOrEqual(12)
            expect(tvMobileMetrics.forbiddenFound).toEqual([])

            // Valida modo Tela Cheia (.is-player-maximized): 0 botão Sair duplicado + #btnExitTvFullscreen clicável + restauração limpa
            await page.click('#btnStageFullscreenTV')
            await expect(page.locator('#gameTVModal')).toHaveClass(/is-player-maximized/)
            const maxMetrics = await page.evaluate(() => {
                const modal = document.getElementById('gameTVModal')
                const stage = document.getElementById('tvVideoStage')
                const exitBtn = document.getElementById('btnExitTvFullscreen')
                const mr = modal.getBoundingClientRect()
                const sr = stage.getBoundingClientRect()
                const er = exitBtn.getBoundingClientRect()
                const topAtExit = document.elementFromPoint(er.left + er.width / 2, er.top + er.height / 2)
                const visibleExitCount = [...modal.querySelectorAll('button')].filter((b) => {
                    const st = getComputedStyle(b)
                    const r = b.getBoundingClientRect()
                    return (
                        st.display !== 'none' &&
                        st.visibility !== 'hidden' &&
                        r.width > 0 &&
                        r.height > 0 &&
                        /\bsair\b/i.test(b.textContent || '')
                    )
                }).length
                return {
                    modalW: Math.round(mr.width),
                    modalH: Math.round(mr.height),
                    stageW: Math.round(sr.width),
                    stageH: Math.round(sr.height),
                    vw: window.innerWidth,
                    vh: window.innerHeight,
                    exitW: Math.round(er.width),
                    exitH: Math.round(er.height),
                    exitInViewport: er.left >= 0 && er.right <= window.innerWidth + 1 && er.top >= 0,
                    exitClickable: Boolean(topAtExit && (topAtExit === exitBtn || exitBtn.contains(topAtExit))),
                    visibleExitCount,
                }
            })
            expect(maxMetrics.modalW).toBeGreaterThanOrEqual(maxMetrics.vw - 1)
            expect(maxMetrics.modalH).toBeGreaterThanOrEqual(maxMetrics.vh - 1)
            expect(maxMetrics.stageW).toBeGreaterThanOrEqual(maxMetrics.vw - 1)
            expect(maxMetrics.stageH).toBeGreaterThanOrEqual(Math.round(maxMetrics.vh * 0.7))
            expect(maxMetrics.exitW).toBeGreaterThanOrEqual(44)
            expect(maxMetrics.exitH).toBeGreaterThanOrEqual(44)
            expect(maxMetrics.exitInViewport).toBe(true)
            expect(maxMetrics.exitClickable).toBe(true)
            expect(maxMetrics.visibleExitCount).toBe(1)

            await page.click('#btnExitTvFullscreen')
            await expect(page.locator('#gameTVModal')).not.toHaveClass(/is-player-maximized/)
            await expect(page.locator('#tvMobileChannelsBtn')).toBeVisible()

            // Valida controles de Play/Pause, Som e Modo Rádio no Mobile
            await page.click('.tv-mobile-bottom-bar [data-tv-action="play-pause"]')
            await expect(page.locator('.tv-mobile-bottom-bar .tv-playpause-label')).toHaveText('Play')
            await page.click('.tv-mobile-bottom-bar [data-tv-action="play-pause"]')
            await expect(page.locator('.tv-mobile-bottom-bar .tv-playpause-label')).toHaveText('Pausar')
            await page.click('#btnMobileMute')
            await expect(page.locator('#btnMobileMute .tv-mute-label')).toHaveText('Mudo')
            await page.click('#btnMobileMute')
            await expect(page.locator('#btnMobileMute .tv-mute-label')).toHaveText('Som')
            await page.click('#tvMobileRadioBtn')
            await expect(page.locator('#gameTVModal')).toHaveClass(/is-radio-mode/)
            await page.click('#tvMobileRadioBtn')
            await expect(page.locator('#gameTVModal')).not.toHaveClass(/is-radio-mode/)

            // Abre Drawer Bottom-Sheet (#tvGuideDrawer) com 0px overflow e valida 4 abas + CH 106 + Descoberta
            await page.click('#tvMobileChannelsBtn')
            await expect(page.locator('#gameTVModal')).toHaveClass(/is-drawer-open/)
            const drawerOverflow = await page.evaluate(() => {
                const drawer = document.getElementById('tvGuideDrawer')
                return drawer.scrollWidth <= drawer.clientWidth + 1
            })
            expect(drawerOverflow).toBe(true)

            await page.click('#tvRailTabs [data-tv-tab="upnext"]')
            await expect(page.locator('#tvUpNextList .tv-queue-item').first()).toBeVisible()
            await page.click('#tvRailTabs [data-tv-tab="videos"]')
            await expect(page.locator('#tvVideosCandidateList')).toBeVisible()

            // Fase 19.1 P0 Fix Mobile: ativar Playlist em +Vídeos não esmaga pílula CH nem expulsa #btnCloseGameTV da viewport
            await page.click('#tvRailBody [data-tv-format="OST"]')
            await expect(page.locator('#gameTVModal')).toHaveClass(/is-playlist-mode/, { timeout: 10000 })
            await expect(page.locator('#tvPlaylistPill')).toBeVisible()
            const mobilePlaylistTopbarGeom = await page.evaluate(() => {
                const modal = document.getElementById('gameTVModal')
                const closeBtn = document.getElementById('btnCloseGameTV').getBoundingClientRect()
                const chPill = document.querySelector('#tvCinemaTopbar .tv-channel-pill').getBoundingClientRect()
                const plPill = document.getElementById('tvPlaylistPill').getBoundingClientRect()
                return {
                    vw: window.innerWidth,
                    closeRight: Math.round(closeBtn.right),
                    closeW: Math.round(closeBtn.width),
                    chPillW: Math.round(chPill.width),
                    plPillW: Math.round(plPill.width),
                    modalOverflowX: modal.scrollWidth - modal.clientWidth,
                }
            })
            expect(mobilePlaylistTopbarGeom.closeRight).toBeLessThanOrEqual(mobilePlaylistTopbarGeom.vw + 1)
            expect(mobilePlaylistTopbarGeom.closeW).toBeGreaterThanOrEqual(40)
            expect(mobilePlaylistTopbarGeom.chPillW).toBeGreaterThanOrEqual(90)
            expect(mobilePlaylistTopbarGeom.plPillW).toBeGreaterThanOrEqual(60)
            expect(mobilePlaylistTopbarGeom.modalOverflowX).toBeLessThanOrEqual(1)
            await page.click('#btnExitPlaylistRail')
            await expect(page.locator('#gameTVModal')).not.toHaveClass(/is-playlist-mode/)

            await page.click('#tvRailTabs [data-tv-tab="history"]')
            await expect(page.locator('#tvHistoryList .tv-queue-item').first()).toBeVisible()
            await page.click('#tvRailTabs [data-tv-tab="channels"]')
            await expect(page.locator('#tvEPGChannelList .epg-channel-row')).toHaveCount(6)
            expect(await page.locator('#tvEPGChannelList .epg-channel-row img').count()).toBe(6)

            // Troca de canal para CH 106 (VAULT OST) — fecha o Bottom Sheet no mobile, atualiza ao vivo e valida 0px de colisão do card OST com a barra de progresso
            await page.click('#tvEPGChannelList .epg-channel-row[data-tv-channel="OST"]')
            await expect(page.locator('#gameTVModal')).not.toHaveClass(/is-drawer-open/)
            await expect(page.locator('#tvChannelPillText')).toContainText('CH 106 • VAULT OST', { timeout: 10000 })
            await expect(page.locator('#tvHubTitle')).toContainText('CH 106')
            await expect(page.locator('#tvOstLowerThird')).toHaveClass(/is-visible/, { timeout: 6000 })
            const ostMobileGeom = await page.evaluate(() => {
                const modal = document.getElementById('gameTVModal')
                const ost = document.getElementById('tvOstLowerThird').getBoundingClientRect()
                const progress = document.getElementById('tvProgressBarContainer').getBoundingClientRect()
                const topbar = document.getElementById('tvCinemaTopbar').getBoundingClientRect()
                return {
                    ostTop: Math.round(ost.top),
                    ostBottom: Math.round(ost.bottom),
                    ostRight: Math.round(ost.right),
                    progressTop: Math.round(progress.top),
                    topbarTop: Math.round(topbar.top),
                    vw: window.innerWidth,
                    modalOverflowX: modal.scrollWidth - modal.clientWidth,
                }
            })
            expect(ostMobileGeom.ostBottom).toBeLessThanOrEqual(ostMobileGeom.progressTop - 16)
            expect(ostMobileGeom.ostRight).toBeLessThanOrEqual(ostMobileGeom.vw + 1)
            expect(ostMobileGeom.modalOverflowX).toBeLessThanOrEqual(0)

            // Fase 12.3 + 19.1b Mobile: reabre Bottom Sheet, alterna para Descobrir, verifica 4 canais hidratados + 4 chips e sintoniza DISCOVER_ELITE
            await page.click('#tvMobileChannelsBtn')
            await expect(page.locator('#gameTVModal')).toHaveClass(/is-drawer-open/)
            await page.click('#tvChannelsModeSwitch [data-tv-channel-mode="discover"]')
            await expect(page.locator('#tvDiscoveryFormatChips .tv-discovery-format-chip')).toHaveCount(4)
            await expect(page.locator('#tvEPGDiscoveryList .epg-channel-row')).toHaveCount(4)
            await page.click('#tvEPGDiscoveryList .epg-channel-row[data-tv-channel="DISCOVER_ELITE"]')
            await expect(page.locator('#gameTVModal')).not.toHaveClass(/is-drawer-open/)
            await expect(page.locator('#tvDiscoveryPill')).toBeVisible({ timeout: 10000 })
            await expect(page.locator('#btnTvAddWishlist')).toBeVisible()
            const mobileDiscMetrics = await page.evaluate(() => {
                const modal = document.getElementById('gameTVModal')
                const addBtn = document.getElementById('btnTvAddWishlist')
                const disBtn = document.getElementById('btnTvDismissDiscovery')
                const sel = document.getElementById('tvDiscoveryPlatformSelect')
                return {
                    scrollW: modal.scrollWidth,
                    clientW: modal.clientWidth,
                    addH: Math.round(addBtn.getBoundingClientRect().height),
                    disH: Math.round(disBtn.getBoundingClientRect().height),
                    selH: Math.round(sel.getBoundingClientRect().height),
                }
            })
            expect(mobileDiscMetrics.scrollW).toBeLessThanOrEqual(mobileDiscMetrics.clientW + 1)
            expect(mobileDiscMetrics.addH).toBeGreaterThanOrEqual(44)
            expect(mobileDiscMetrics.disH).toBeGreaterThanOrEqual(44)
            expect(mobileDiscMetrics.selH).toBeGreaterThanOrEqual(44)

            // Fase 18.1 Mobile: Mini-Player PiP desbloqueado no Mobile, acima da #mobileBottomNav e com 0px overflow
            await page.evaluate(() => window.gameTV.togglePiP(true))
            await expect(page.locator('#gameTVModal')).toHaveClass(/is-pip-mode/)
            await expect(page.locator('#btnPipPrev')).toBeVisible()
            const mobilePipMetrics = await page.evaluate(() => {
                const pip = document.getElementById('gameTVModal').getBoundingClientRect()
                const nav = document.getElementById('mobileBottomNav').getBoundingClientRect()
                const prevBtn = document.getElementById('btnPipPrev').getBoundingClientRect()
                return {
                    left: Math.round(pip.left),
                    right: Math.round(pip.right),
                    bottom: Math.round(pip.bottom),
                    navTop: Math.round(nav.top),
                    vw: window.innerWidth,
                    prevH: Math.round(prevBtn.height),
                    docOverflow: document.documentElement.scrollWidth - window.innerWidth,
                }
            })
            expect(mobilePipMetrics.left).toBeGreaterThanOrEqual(0)
            expect(mobilePipMetrics.right).toBeLessThanOrEqual(mobilePipMetrics.vw + 1)
            expect(mobilePipMetrics.bottom).toBeLessThanOrEqual(mobilePipMetrics.navTop + 2)
            expect(mobilePipMetrics.prevH).toBeGreaterThanOrEqual(40)
            expect(mobilePipMetrics.docOverflow).toBeLessThanOrEqual(0)

            await page.click('#btnPipClose')
            await expect(page.locator('#gameTVModal')).toHaveCount(0)

            // 8g2. Bottom Nav -> Sheet 'Mais' -> abrir #feedbackModal (Bottom Sheet sem overflow nem botão esticado)
            await page.click('#mobileBottomNav [data-mobile-action="open-more"]')
            await expect(page.locator('#mobileMoreSheet')).not.toHaveClass(/hidden/)
            await page.click('#mobileMoreSheet [data-sheet-action="feedback"]')
            await expect(page.locator('#feedbackModal')).not.toHaveClass(/hidden/)
            const fbModalMetrics = await page.evaluate(() => {
                const mc = document.querySelector('#feedbackModal .modal-content')
                const closeBtn = mc.querySelector('.close-btn')
                const cr = closeBtn.getBoundingClientRect()
                return {
                    scrollWidth: mc.scrollWidth,
                    clientWidth: mc.clientWidth,
                    closeW: Math.round(cr.width),
                    closeH: Math.round(cr.height),
                }
            })
            expect(fbModalMetrics.scrollWidth).toBeLessThanOrEqual(fbModalMetrics.clientWidth + 1)
            expect(fbModalMetrics.closeW).toBeLessThanOrEqual(56)
            expect(fbModalMetrics.closeH).toBeGreaterThanOrEqual(40)
            await page.click('#btnFeedbackClose')

            // 8g2. Fase 16.1 — Descoberta DNA Mobile: Hero + CTA '+ Desejados' na 1ª dobra, 0px overflow e alvos táteis >= 44px
            await page.click('#mobileBottomNav [data-mobile-action="open-more"]')
            await expect(page.locator('#mobileMoreSheet')).not.toHaveClass(/hidden/)
            await page.click('#mobileMoreSheet [data-sheet-tab="discover"]')
            await expect(page.locator('#dnaHeroCard')).toBeVisible({ timeout: 10000 })
            const mobileDnaMetrics = await page.evaluate(() => {
                const title = document.querySelector('#dnaHeroCard .dna-hero-title')?.getBoundingClientRect()
                const cta = document.querySelector('#dnaHeroCard [data-dna-action="add-wishlist"]')?.getBoundingClientRect()
                return {
                    docScrollWidth: document.documentElement.scrollWidth,
                    innerWidth: window.innerWidth,
                    titleTop: Math.round(title?.top || 9999),
                    ctaTop: Math.round(cta?.top || 9999),
                    ctaHeight: Math.round(cta?.height || 0),
                }
            })
            expect(mobileDnaMetrics.docScrollWidth).toBeLessThanOrEqual(mobileDnaMetrics.innerWidth)
            expect(mobileDnaMetrics.titleTop).toBeLessThan(viewport.height - 68)
            expect(mobileDnaMetrics.ctaTop).toBeLessThan(viewport.height - 68)
            expect(mobileDnaMetrics.ctaHeight).toBeGreaterThanOrEqual(44)

            // 8h. Modo Visitante (?u=alice_gamer): zero vazamento HLTB em mini-tags, fita completa e HLTB 2x2 visível
            await page.goto('http://localhost:5500/?u=alice_gamer')
            await expect(page.locator('#globalLoader')).toHaveClass(/hidden/, { timeout: 15000 })
            await expect(page.locator('#appContainer')).toBeVisible()
            await page.click('#btnToggleMobileDashboard')
            await expect(page.locator('#timeStatsContainer')).toBeVisible()
            const visitorMetrics = await page.evaluate(() => {
                const ts = document.getElementById('timeStatsContainer')
                const leakedHltbTags = [...document.querySelectorAll('.mini-tag')].filter((t) =>
                    /hltb:/i.test(t.textContent || '')
                ).length
                const hollowCard = [...document.querySelectorAll('.game-card')].find((c) =>
                    (c.textContent || '').includes('Hollow Knight')
                )
                const hollowRibbon = hollowCard?.querySelector('.hltb-info-overlay')?.textContent || ''
                return {
                    docScrollWidth: document.documentElement.scrollWidth,
                    innerWidth: window.innerWidth,
                    tsScrollWidth: ts.scrollWidth,
                    tsClientWidth: ts.clientWidth,
                    text: ts.textContent || '',
                    leakedHltbTags,
                    hollowRibbon,
                }
            })
            expect(visitorMetrics.docScrollWidth).toBeLessThanOrEqual(visitorMetrics.innerWidth)
            expect(visitorMetrics.tsScrollWidth).toBeLessThanOrEqual(visitorMetrics.tsClientWidth + 1)
            expect(visitorMetrics.leakedHltbTags).toBe(0)
            expect(visitorMetrics.hollowRibbon).toContain('27h')
            expect(visitorMetrics.hollowRibbon).toContain('41h')
            expect(visitorMetrics.hollowRibbon).toContain('64h')
            expect(visitorMetrics.text).toContain('História Principal')
            expect(visitorMetrics.text).toContain('Completista (100%)')
            expect(visitorMetrics.text).toContain('Horas Jogadas')

            expect(pageErrors).toEqual([])
            expect(consoleErrors).toEqual([])
            expect(cspViolations).toEqual([])
            expect(tracker.interceptedRequests.length).toBe(tracker.supabaseRequests.length)

            await context.close()
        }
    })

    test('9. Paginação Moderna (1440px, Ultrawide 2560px, Mobile 390px): múltiplos de colunas, append incremental, Feed paginado e ↑ Voltar ao topo', async ({ browser }) => {
        const attachRuntimeGuards = (page) => {
            const pageErrors = []
            const consoleErrors = []
            const cspViolations = []
            page.on('pageerror', (err) => pageErrors.push(err.message))
            page.on('console', (msg) => {
                if (msg.type() === 'error') {
                    const txt = msg.text()
                    consoleErrors.push(txt)
                    if (txt.toLowerCase().includes('content security policy')) {
                        cspViolations.push(txt)
                    }
                }
            })
            return { pageErrors, consoleErrors, cspViolations }
        }

        const userId = 'user-e2e-1'
        const platforms = ['PlayStation 5', 'Nintendo Switch', 'PC', 'Xbox Series X/S']
        const collectionGames = Array.from({ length: 30 }, (_, idx) => {
            const num = String(idx + 1).padStart(2, '0')
            return {
                id: `game-page-${num}`,
                user_id: userId,
                title: `Vault Chronicle ${num}`,
                platform: platforms[idx % platforms.length],
                status: idx % 3 === 0 ? 'Platinado' : 'Zerado',
                price_paid: 150 + idx * 5,
                price_sold: 0,
                metacritic: 80 + (idx % 18),
                image_url: `https://img.local/cover-${num}.png`,
                tags: ['Genre:RPG', 'hltb:main:25h'],
                created_at: `2026-01-${String((idx % 28) + 1).padStart(2, '0')}T12:00:00Z`,
            }
        })
        const wishlistGames = Array.from({ length: 5 }, (_, idx) => ({
            id: `wish-page-${idx + 1}`,
            user_id: userId,
            title: `Desired Quest ${idx + 1}`,
            platform: 'Nintendo Switch 2',
            status: 'Desejado',
            price_paid: 299,
            price_sold: 0,
            metacritic: 90,
            image_url: `https://img.local/wish-${idx + 1}.png`,
            tags: ['Genre:Adventure'],
            created_at: `2026-02-0${idx + 1}T12:00:00Z`,
        }))
        const feedPosts = Array.from({ length: 25 }, (_, idx) => ({
            id: `feed-page-${String(idx + 1).padStart(2, '0')}`,
            user_id: 'user-e2e-alice',
            user_nickname: idx % 2 === 0 ? 'alice_gamer' : 'bob_retro',
            action_type: idx % 2 === 0 ? 'PLATINUM' : 'COMPLETED',
            game_title: `Feed Odyssey ${String(idx + 1).padStart(2, '0')}`,
            game_image: `https://img.local/feed-${idx + 1}.png`,
            platform: platforms[idx % platforms.length],
            created_at: new Date(Date.UTC(2026, 1, 28, 12, 0, 0) - idx * 3600_000).toISOString(),
        }))

        const mockOptions = {
            replaceGames: [...collectionGames, ...wishlistGames],
            replaceFeed: feedPosts,
        }

        // --- 9A. Desktop 1440x900 (4 colunas -> lote 16, append incremental sem re-render, Voltar ao topo, reset em aba/busca e Feed 20 -> 25) ---
        {
            const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
            const page = await context.newPage()
            const { pageErrors, consoleErrors, cspViolations } = attachRuntimeGuards(page)
            const failedLocalResponses = []
            page.on('response', (res) => {
                if (res.url().startsWith('http://localhost:5500/') && res.status() >= 400) {
                    failedLocalResponses.push(`${res.status()} ${res.url()}`)
                }
            })

            const { tracker } = await setupMockSupabase(page, mockOptions)
            await page.goto('http://localhost:5500/')
            await expect(page.locator('#globalLoader')).toHaveClass(/hidden/, { timeout: 15000 })
            await expect(page.locator('#appContainer')).toBeVisible()

            // Lote inicial em 1440px (4 cols -> 16 cards), zero botão neon legado #btnLoadMore
            await expect(page.locator('.game-card')).toHaveCount(16)
            await expect(page.locator('#btnLoadMore')).toHaveCount(0)
            await expect(page.locator('#gridPaginationFooter')).toContainText('Exibindo 16 de 30 jogos')

            // Marca o 1º card com atributo sentinela para provar append incremental (zero DOM wipe!)
            await page.evaluate(() => {
                const firstCard = document.querySelector('.game-card')
                if (firstCard) firstCard.setAttribute('data-sentinel', 'keep-dom')
            })

            // Rola até o rodapé para acionar Infinite Scroll e exibir botão Voltar ao topo
            await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
            await expect(page.locator('.game-card')).toHaveCount(30, { timeout: 10000 })
            await expect(page.locator('#gridPaginationFooter')).toContainText('Fim de Coleção · 30 jogos')

            // Prova empírica de append incremental: o 1º card preservou data-sentinel="keep-dom"
            const sentinelPreserved = await page.evaluate(
                () => document.querySelector('.game-card')?.getAttribute('data-sentinel') === 'keep-dom'
            )
            expect(sentinelPreserved).toBe(true)

            // Botão flutuante ↑ Voltar ao topo visível após rolagem > 360px e retorna ao topo (scrollY === 0)
            await expect(page.locator('.back-to-top')).toHaveClass(/visible/)
            await page.click('.back-to-top')
            await expect.poll(() => page.evaluate(() => Math.round(window.scrollY)), { timeout: 5000 }).toBe(0)

            // Troca para Desejados e volta para Coleção -> limite reseta para lote inicial (16)
            await page.click('#desktopSidebar .tab-btn[data-tab="wishlist"]')
            await expect(page.locator('.game-card')).toHaveCount(5)
            await expect(page.locator('#gridPaginationFooter')).toContainText('Fim de Desejados · 5 jogos')

            await page.click('#desktopSidebar .tab-btn[data-tab="collection"]')
            await expect(page.locator('.game-card')).toHaveCount(16)

            // Busca filtra e exibe rótulo contextual filtrado
            await page.fill('#searchInput', 'Chronicle 01')
            await expect(page.locator('.game-card')).toHaveCount(1, { timeout: 5000 })
            await expect(page.locator('#gridPaginationFooter')).toContainText('Fim dos resultados filtrados · 1 jogo')
            await page.fill('#searchInput', '')
            await expect(page.locator('.game-card')).toHaveCount(16, { timeout: 5000 })

            // Feed Social paginado: página 1 (20 posts) -> rola até #feedLoadSentinel -> página 2 (25 posts + Fim do Feed Social)
            await page.click('#desktopSidebar .tab-btn[data-tab="feed"]')
            await expect(page.locator('.feed-card:not(.feed-card-skeleton)')).toHaveCount(20, { timeout: 10000 })
            await expect(page.locator('#feedPaginationFooter')).toContainText('Exibindo 20 atividades')

            await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
            await expect(page.locator('.feed-card:not(.feed-card-skeleton)')).toHaveCount(25, { timeout: 10000 })
            await expect(page.locator('#feedPaginationFooter')).toContainText('Fim do Feed Social · 25 atividades')

            expect(failedLocalResponses).toEqual([])
            expect(pageErrors).toEqual([])
            expect(consoleErrors).toEqual([])
            expect(cspViolations).toEqual([])
            expect(tracker.interceptedRequests.length).toBe(tracker.supabaseRequests.length)
            await context.close()
        }

        // --- 9B. Ultrawide 2560x1080 (7 colunas -> lote inicial 28 = 4 fileiras perfeitas, zero órfãos) ---
        {
            const context = await browser.newContext({ viewport: { width: 2560, height: 1080 } })
            const page = await context.newPage()
            const { pageErrors, consoleErrors, cspViolations } = attachRuntimeGuards(page)

            await setupMockSupabase(page, mockOptions)
            await page.goto('http://localhost:5500/')
            await expect(page.locator('#globalLoader')).toHaveClass(/hidden/, { timeout: 15000 })
            await expect(page.locator('#appContainer')).toBeVisible()

            const cols = await page.evaluate(() => {
                const grid = document.getElementById('gamesContainer')
                return grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 0
            })
            expect(cols).toBe(7)
            await expect(page.locator('.game-card')).toHaveCount(28)
            await expect(page.locator('#gridPaginationFooter')).toContainText('Exibindo 28 de 30 jogos')

            expect(pageErrors).toEqual([])
            expect(consoleErrors).toEqual([])
            expect(cspViolations).toEqual([])
            await context.close()
        }

        // --- 9C. Mobile 390x844 (2 colunas -> lote 12, Infinite Scroll, Voltar ao topo acima da Bottom Nav sem sobreposição) ---
        {
            const context = await browser.newContext({
                viewport: { width: 390, height: 844 },
                isMobile: true,
                hasTouch: true,
            })
            const page = await context.newPage()
            const { pageErrors, consoleErrors, cspViolations } = attachRuntimeGuards(page)

            await setupMockSupabase(page, mockOptions)
            await page.goto('http://localhost:5500/')
            await expect(page.locator('#globalLoader')).toHaveClass(/hidden/, { timeout: 15000 })
            await expect(page.locator('#appContainer')).toBeVisible()

            await expect(page.locator('.game-card')).toHaveCount(12)
            await expect(page.locator('#gridPaginationFooter')).toContainText('Exibindo 12 de 30 jogos')

            // Rola para disparar Infinite Scroll e exibir .back-to-top
            await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
            await expect
                .poll(() => page.locator('.game-card').count(), { timeout: 10000 })
                .toBeGreaterThanOrEqual(24)

            await expect(page.locator('.back-to-top')).toHaveClass(/visible/)
            const mobileLayout = await page.evaluate(() => {
                const fab = document.querySelector('.back-to-top').getBoundingClientRect()
                const nav = document.getElementById('mobileBottomNav').getBoundingClientRect()
                return {
                    fabBottom: Math.round(fab.bottom),
                    navTop: Math.round(nav.top),
                    scrollWidth: document.documentElement.scrollWidth,
                    innerWidth: window.innerWidth,
                }
            })
            expect(mobileLayout.fabBottom).toBeLessThanOrEqual(mobileLayout.navTop)
            expect(mobileLayout.scrollWidth).toBeLessThanOrEqual(mobileLayout.innerWidth)

            expect(pageErrors).toEqual([])
            expect(consoleErrors).toEqual([])
            expect(cspViolations).toEqual([])
            await context.close()
        }
    })

    test('10. Vitrine 3D Espacial v4 (1440px e Ultrawide 2560px): Topbar íntegra, hierarquia PS5 Hub, Modo Cinema H, Warp R, Scrubber Preview, troca rápida de status, anti-flood e Ctrl+K', async ({
        browser,
    }) => {
        const attachRuntimeGuards = (page) => {
            const pageErrors = []
            const consoleErrors = []
            const cspViolations = []
            page.on('pageerror', (err) => pageErrors.push(err.message))
            page.on('console', (msg) => {
                if (msg.type() === 'error') {
                    const txt = msg.text()
                    consoleErrors.push(txt)
                    if (txt.toLowerCase().includes('content security policy')) {
                        cspViolations.push(txt)
                    }
                }
            })
            return { pageErrors, consoleErrors, cspViolations }
        }

        const makeLandscapeSvgDataUri = (label) =>
            `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
                `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="#1e1b4b"/><text x="40" y="200" fill="#fff" font-size="48" font-family="Arial">${label}</text></svg>`
            )}`
        const makePortraitSvgDataUri = (label) =>
            `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
                `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="480" viewBox="0 0 360 480"><rect width="360" height="480" fill="#172554"/><text x="30" y="260" fill="#fff" font-size="36" font-family="Arial">${label}</text></svg>`
            )}`

        const userId = 'user-e2e-1'
        const platforms = ['PlayStation 5', 'Nintendo Switch', 'PC', 'Xbox Series X/S']
        const collectionGames = Array.from({ length: 30 }, (_, idx) => {
            const num = String(idx + 1).padStart(2, '0')
            return {
                id: `showcase-game-${num}`,
                user_id: userId,
                title: `Spatial Odyssey ${num}`,
                platform: platforms[idx % platforms.length],
                status: idx === 0 ? 'Jogando' : idx === 4 ? 'Coleção' : idx % 4 === 0 ? 'Platinado' : 'Zerado',
                price_paid: 179.9 + idx * 5,
                price_sold: 0,
                hours_played: idx === 0 ? 18 : 0,
                playtime: idx === 4 ? 12 : 0,
                notes: idx === 0 ? 'Edição de colecionador autografada.' : '',
                metacritic: idx === 0 ? 91 : 82 + (idx % 16),
                image_url: idx === 0 ? makeLandscapeSvgDataUri('#BLUD HORIZONTAL') : makePortraitSvgDataUri(`ODYSSEY ${num}`),
                tags:
                    idx === 4
                        ? ['Genre:Action', 'Genre:RPG', 'Time:12h', 'hltb:main:28h', 'FÍSICO']
                        : ['Genre:Action', 'Genre:RPG', 'hltb:main:28h', 'hltb:extras:42h', 'FÍSICO', 'COMPLETO'],
                created_at: `2026-01-${String((idx % 28) + 1).padStart(2, '0')}T12:00:00Z`,
            }
        })

        // --- 10A. Desktop 1440x900 ---
        {
            const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
            const page = await context.newPage()
            const { pageErrors, consoleErrors, cspViolations } = attachRuntimeGuards(page)

            const detailsRequested = []
            const { tracker } = await setupMockSupabase(page, { replaceGames: collectionGames })
            await page.route('**/proxy/rawg/details', async (route) => {
                const body = route.request().postDataJSON() || {}
                const name = body.gameName || 'Unknown'
                detailsRequested.push(name)
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        details: {
                            name,
                            description_raw: `<p>Sinopse editorial hidratada de ${name} &amp; aventura espacial épica.</p>`,
                            released: '2024-06-18',
                            developers: [{ name: 'Vault Studio' }],
                            publishers: [{ name: 'Vault Publishing' }],
                            esrb_rating: { name: 'Teen' },
                            rating: 4.6,
                            genres: [{ name: 'Action' }, { name: 'Sci-Fi' }],
                            tags: [{ name: 'Atmospheric' }, { name: 'Story Rich' }],
                            short_screenshots: [
                                { image: `https://shots.local/${encodeURIComponent(name)}-1.png` },
                                { image: `https://shots.local/${encodeURIComponent(name)}-2.png` },
                                { image: `https://shots.local/${encodeURIComponent(name)}-3.png` },
                                { image: `https://shots.local/${encodeURIComponent(name)}-4.png` },
                            ],
                        },
                    }),
                })
            })
            await page.route('https://shots.local/**', (route) =>
                route.fulfill({
                    status: 200,
                    contentType: 'image/png',
                    body: Buffer.from(
                        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
                        'base64'
                    ),
                })
            )
            await page.route('**/proxy/youtube', (route) =>
                route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({ videoId: 'dQw4w9WgXcQ', videoIds: ['dQw4w9WgXcQ'] }),
                })
            )
            await page.route('**/proxy/hltb', (route) =>
                route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({ mainStory: 28, mainExtras: 42, completionist: 64 }),
                })
            )
            await page.route('https://www.cheapshark.com/**', (route) =>
                route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) })
            )
            await page.route('https://www.youtube.com/iframe_api', (route) =>
                route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
            )

            await page.goto('http://localhost:5500/')
            await expect(page.locator('#globalLoader')).toHaveClass(/hidden/, { timeout: 15000 })
            await expect(page.locator('#appContainer')).toBeVisible()
            await expect(page.locator('.game-card')).toHaveCount(16)

            // Valida correção Topbar 1440px: #searchInput com largura >= 170px (fim do "Busc" cortado)
            const searchWidth = await page.evaluate(() =>
                Math.round(document.getElementById('searchInput')?.getBoundingClientRect().width || 0)
            )
            expect(searchWidth).toBeGreaterThanOrEqual(170)

            // Alterna para Vitrine 3D Espacial v4 full-bleed
            await page.click('#viewModeToggle [data-view-mode="showcase"]')
            await expect(page.locator('#gamesContainer')).toHaveClass(/is-showcase-mode/)
            await expect(page.locator('#showcaseStage')).toBeVisible()
            await expect(page.locator('#showcaseDossier')).toBeVisible()
            await expect(page.locator('#showcaseBgCanvas')).toBeVisible()
            await expect(page.locator('#summaryStrip')).toBeHidden()
            await expect(page.locator('#showcaseStage')).not.toContainText(/CAP[IÍ]TULO/i)

            const persistedMode = await page.evaluate(() => localStorage.getItem('gv_view_mode'))
            expect(persistedMode).toBe('showcase')

            // Hidratação debounced da sinopse, publisher, ESRB, Custo/h, horas restantes, nota e 4 screenshots clicáveis
            await expect(page.locator('#showcaseSynopsis')).toContainText(
                'Sinopse editorial hidratada de Spatial Odyssey 01 & aventura espacial épica.',
                { timeout: 6000 }
            )
            await expect(page.locator('#showcaseEyebrowLine')).toContainText('Vault Studio')
            await expect(page.locator('#showcaseEyebrowLine')).toContainText('Vault Publishing')
            await expect(page.locator('#showcaseEyebrowLine')).toContainText('Teen')
            await expect(page.locator('#showcaseHudMetrics')).toHaveClass(/showcase-metrics-grid/)
            await expect(page.locator('#showcaseHudMetrics')).toContainText('R$ 6,42/h')
            await expect(page.locator('#showcaseRemainingLabel')).toContainText('Faltam ~10h para fechar a história')
            await expect(page.locator('#showcaseNoteBlock')).toContainText('Edição de colecionador autografada.')
            await expect(page.locator('#showcaseMediaStrip .showcase-media-thumb')).toHaveCount(4)
            await expect(page.locator('#showcaseNextHint')).toContainText('A seguir: Spatial Odyssey 02')

            // Clicar na 2ª miniatura de screenshot atualiza o backdrop e marca aria-pressed="true"
            const secondThumb = page.locator('#showcaseMediaStrip .showcase-media-thumb').nth(1)
            await secondThumb.click()
            await expect(secondThumb).toHaveAttribute('aria-pressed', 'true')
            await expect(page.locator('#showcaseBackdropImg')).toHaveAttribute('src', /Spatial%20Odyssey%2001-2\.png/)

            // Modo Cinema (H): ativa .is-cinema-mode, alterna foto com ArrowRight e sai com Escape
            await page.keyboard.press('h')
            await expect(page.locator('#showcaseStage')).toHaveClass(/is-cinema-mode/)
            await expect(page.locator('#showcaseCinemaCaption')).toContainText('Foto 2 / 4')
            await page.keyboard.press('ArrowRight')
            await expect(page.locator('#showcaseCinemaCaption')).toContainText('Foto 3 / 4')
            await page.keyboard.press('Escape')
            await expect(page.locator('#showcaseStage')).not.toHaveClass(/is-cinema-mode/)

            // Troca Rápida de Status (#showcaseStatusSelect) envia PATCH games sem desmontar Vitrine e atualiza barra para Concluído
            await page.selectOption('#showcaseStatusSelect', 'Platinado')
            await expect.poll(
                () => tracker.mutations.filter((m) => m.method === 'PATCH' && m.table === 'games').length,
                { timeout: 6000 }
            ).toBeGreaterThanOrEqual(1)
            await expect(page.locator('#showcaseStage')).toBeVisible()
            await expect(page.locator('#showcaseStatusSelect')).toHaveValue('Platinado')
            await expect(page.locator('#showcaseProgressLabel')).toContainText('Concluído')
            await expect(page.locator('#showcaseRemainingLabel')).toBeHidden()

            // Tooltip de Preview no Trilho (#showcaseRailPreview) ao passar o mouse em #showcaseRailTrack
            const railBox = await page.locator('#showcaseRailTrack').boundingBox()
            await page.mouse.move(railBox.x + railBox.width / 2, railBox.y + railBox.height * 0.5)
            await expect(page.locator('#showcaseRailPreview')).toBeVisible()
            await expect(page.locator('#showcaseRailPreview')).toContainText(/#\d{2} · Spatial Odyssey/)
            await page.mouse.move(20, 20)

            // Virtualização real, legenda em todas as capas, sem caixa fechada e .is-landscape-art no 1º card
            const initialMetrics = await page.evaluate(() => {
                const cards = [...document.querySelectorAll('.showcase-card-3d')]
                const firstCard = cards[0]
                const dossierStyle = getComputedStyle(document.getElementById('showcaseDossier'))
                const allHaveCaption = cards.every((c) => {
                    const cap = c.querySelector('.showcase-card-caption-title')
                    return Boolean(cap && cap.textContent.trim().length > 0)
                })
                return {
                    cardCount: cards.length,
                    counter: document.getElementById('showcaseCounter')?.textContent?.trim(),
                    title: document.getElementById('showcaseHudTitle')?.textContent?.trim(),
                    allHaveCaption,
                    firstIsLandscape: Boolean(firstCard && firstCard.classList.contains('is-landscape-art')),
                    dossierBorderTop: dossierStyle.borderTopWidth,
                    has3dTransform: Boolean(
                        firstCard &&
                            (firstCard.style.transform.includes('translate3d') ||
                                getComputedStyle(firstCard).transform.includes('matrix3d'))
                    ),
                }
            })
            expect(initialMetrics.cardCount).toBeGreaterThanOrEqual(5)
            expect(initialMetrics.cardCount).toBeLessThanOrEqual(10)
            expect(initialMetrics.counter).toBe('01 / 30')
            expect(initialMetrics.title).toBe('Spatial Odyssey 01')
            expect(initialMetrics.allHaveCaption).toBe(true)
            expect(initialMetrics.firstIsLandscape).toBe(true)
            expect(initialMetrics.dossierBorderTop).toBe('0px')
            expect(initialMetrics.has3dTransform).toBe(true)

            // Performance anti-flood: 4x ArrowDown rápidos não disparam 4 fetches intermediários
            const countBeforeBurst = detailsRequested.length
            await page.keyboard.press('ArrowDown')
            await page.waitForTimeout(40)
            await page.keyboard.press('ArrowDown')
            await page.waitForTimeout(40)
            await page.keyboard.press('ArrowDown')
            await page.waitForTimeout(40)
            await page.keyboard.press('ArrowDown')
            await expect(page.locator('#showcaseHudTitle')).toHaveText('Spatial Odyssey 05', { timeout: 6000 })
            await expect(page.locator('#showcaseSynopsis')).toContainText('Spatial Odyssey 05', { timeout: 6000 })
            // Micro-Patch 16.1b: Spatial Odyssey 05 está em 'Coleção' com RAWG playtime=12 e tag Time:12h -> ZERO barra de progresso, ZERO 'Concluído' e ZERO 'Faltam ~Xh'
            await expect(page.locator('#showcaseProgressBlock')).toBeHidden()
            await expect(page.locator('#showcaseRemainingLabel')).toBeHidden()
            await expect(page.locator('#showcaseDossier')).not.toContainText('Concluído')
            await expect(page.locator('#showcaseDossier')).not.toContainText('Faltam ~')
            expect(detailsRequested.length - countBeforeBurst).toBeLessThanOrEqual(2)

            // Warp Aleatório (#btnShowcaseRandom) muda para outro jogo válido
            const beforeRandomTitle = await page.locator('#showcaseHudTitle').innerText()
            await page.click('#btnShowcaseRandom')
            await expect(page.locator('#showcaseHudTitle')).not.toHaveText(beforeRandomTitle, { timeout: 6000 })

            // Voo 3D por wheel atualiza foco
            const beforeWheelTitle = await page.locator('#showcaseHudTitle').innerText()
            const stageBox = await page.locator('#showcaseStage').boundingBox()
            await page.mouse.move(stageBox.x + stageBox.width * 0.72, stageBox.y + stageBox.height / 2)
            await page.mouse.wheel(0, 620)
            await expect(page.locator('#showcaseHudTitle')).not.toHaveText(beforeWheelTitle, { timeout: 6000 })
            await page.waitForTimeout(350)

            // Clique em capa distante no túnel faz a câmera voar até ela (seleção e clique atômicos para evitar reciclagem mid-flight)
            const distantCardIndex = await page.evaluate(() => {
                const focused = document.querySelector('.showcase-card-3d.is-focused')
                const focusedIdx = Number(focused?.dataset.gameIndex ?? 0)
                const cards = [...document.querySelectorAll('.showcase-card-3d')]
                const candidate =
                    cards.find((el) => Number(el.dataset.gameIndex) - focusedIdx >= 2) ||
                    cards.find((el) => Math.abs(Number(el.dataset.gameIndex) - focusedIdx) >= 2)
                if (!candidate) return null
                const idx = Number(candidate.dataset.gameIndex)
                candidate.click()
                return idx
            })
            expect(distantCardIndex).not.toBeNull()
            const expectedDistantTitle = `Spatial Odyssey ${String(distantCardIndex + 1).padStart(2, '0')}`
            await expect(page.locator('#showcaseHudTitle')).toHaveText(expectedDistantTitle, { timeout: 8000 })

            // Testar 'Abrir Ficha' (aproveitando cache unificado showcase_details_v2: sem fetch duplicado!) e 'Ver na Game TV' no Dossiê
            await expect(page.locator('#showcaseSynopsis')).toContainText(expectedDistantTitle, { timeout: 6000 })
            const detailCallsBeforeOpen = detailsRequested.filter((n) => n === expectedDistantTitle).length
            expect(detailCallsBeforeOpen).toBeGreaterThanOrEqual(1)

            await page.click('#showcaseDossier [data-showcase-action="open-details"]')
            await expect(page.locator('#gameDetailModal')).not.toHaveClass(/hidden/)
            await expect(page.locator('#detailTitle')).toContainText(expectedDistantTitle, { ignoreCase: true })
            await expect(page.locator('#detailDesc')).toContainText(expectedDistantTitle, { timeout: 6000 })
            expect(detailsRequested.filter((n) => n === expectedDistantTitle).length).toBe(detailCallsBeforeOpen)
            await page.keyboard.press('Escape')
            await expect(page.locator('#gameDetailModal')).toHaveClass(/hidden/)

            await page.click('#showcaseDossier [data-showcase-action="open-tv"]')
            await expect(page.locator('#gameTVModal')).toBeVisible({ timeout: 10000 })
            await page.keyboard.press('Escape')
            await expect(page.locator('#gameTVModal')).toHaveCount(0)

            // Retornar para Grade via Command Palette (Ctrl+K) restaura #summaryStrip e limpa palco 3D
            await page.keyboard.press('Control+k')
            await expect(page.locator('#commandPaletteModal')).toBeVisible()
            await page.fill('#commandPaletteInput', 'Vitrine')
            await page.click('#commandPaletteList [data-cmd-id="action-toggle-view-mode"]')
            await expect(page.locator('#showcaseStage')).toHaveCount(0)
            await expect(page.locator('#gamesContainer')).not.toHaveClass(/is-showcase-mode/)
            await expect(page.locator('#summaryStrip')).toBeVisible()
            await expect(page.locator('.game-card')).toHaveCount(16)
            expect(await page.evaluate(() => localStorage.getItem('gv_view_mode'))).toBe('grid')

            expect(pageErrors).toEqual([])
            expect(consoleErrors).toEqual([])
            expect(cspViolations).toEqual([])
            await context.close()
        }

        // --- 10B. Ultrawide 2560x1080 (Composição balanceada sem caixa fechada nem vão de 750px) ---
        {
            const context = await browser.newContext({ viewport: { width: 2560, height: 1080 } })
            const page = await context.newPage()
            const { pageErrors, consoleErrors, cspViolations } = attachRuntimeGuards(page)

            await setupMockSupabase(page, { replaceGames: collectionGames })
            await page.goto('http://localhost:5500/')
            await expect(page.locator('#globalLoader')).toHaveClass(/hidden/, { timeout: 15000 })
            await expect(page.locator('#appContainer')).toBeVisible()

            await page.click('#viewModeToggle [data-view-mode="showcase"]')
            await expect(page.locator('#showcaseStage')).toBeVisible()
            await expect(page.locator('#showcaseCounter')).toHaveText('01 / 30')
            const uwMetrics = await page.evaluate(() => {
                const stage = document.getElementById('showcaseStage')
                const dossierRect = document.getElementById('showcaseDossier')?.getBoundingClientRect()
                const focusedRect = document.querySelector('.showcase-card-3d.is-focused')?.getBoundingClientRect()
                return {
                    stageWidth: Math.round(stage?.getBoundingClientRect().width || 0),
                    cardCount: document.querySelectorAll('.showcase-card-3d').length,
                    hasChapterText: /CAP[IÍ]TULO/i.test(stage?.textContent || ''),
                    dossierRight: Math.round(dossierRect?.right || 0),
                    focusedLeft: Math.round(focusedRect?.left || 0),
                }
            })
            expect(uwMetrics.stageWidth).toBeGreaterThanOrEqual(2200)
            expect(uwMetrics.cardCount).toBeLessThanOrEqual(10)
            expect(uwMetrics.hasChapterText).toBe(false)
            expect(uwMetrics.focusedLeft).toBeGreaterThan(uwMetrics.dossierRight)
            expect(uwMetrics.focusedLeft - uwMetrics.dossierRight).toBeLessThanOrEqual(520)

            expect(pageErrors).toEqual([])
            expect(consoleErrors).toEqual([])
            expect(cspViolations).toEqual([])
            await context.close()
        }
    })
})
