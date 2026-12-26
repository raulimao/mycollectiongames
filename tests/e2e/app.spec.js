const { test, expect } = require('@playwright/test')
const { setupMockSupabase } = require('./fixtures/mockSupabase')

test.describe('GameVault E2E — Fluxos Reais com Isolamento Total de Supabase', () => {
    test('1. Boot limpo & integridade: GET /health 200, zero pageerrors, zero console.error e zero 404/500 locais', async ({
        page,
        request,
    }) => {
        const healthRes = await request.get('/health')
        expect(healthRes.status()).toBe(200)
        const healthBody = await healthRes.json()
        expect(healthBody.status).toBe('ok')

        const pageErrors = []
        const consoleErrors = []
        const failedLocalResponses = []

        page.on('pageerror', (err) => pageErrors.push(err.message))
        page.on('console', (msg) => {
            if (msg.type() === 'error') consoleErrors.push(msg.text())
        })
        page.on('response', (res) => {
            if (res.url().startsWith('http://localhost:5500/') && res.status() >= 400) {
                failedLocalResponses.push(`${res.status()} ${res.url()}`)
            }
        })

        const { tracker } = await setupMockSupabase(page)
        await page.goto('/')

        await expect(page.locator('#globalLoader')).toHaveClass(/hidden/, { timeout: 15000 })
        await expect(page.locator('#appContainer')).toBeVisible()
        await expect(page.locator('.game-card')).toHaveCount(3) // Jogando, À venda, Platinado (Desejado fica na aba Desejados)

        expect(pageErrors).toEqual([])
        expect(consoleErrors).toEqual([])
        expect(failedLocalResponses).toEqual([])
        // Prova de isolamento: todo request ao host Supabase passou pelo page.route
        expect(tracker.supabaseRequests.length).toBeGreaterThan(0)
        expect(tracker.interceptedRequests.length).toBe(tracker.supabaseRequests.length)
    })

    test('2. Coleção & Preço-Alvo: editar preço-alvo em Desejados envia PATCH price_paid e atualiza UI', async ({
        page,
    }) => {
        const pageErrors = []
        page.on('pageerror', (err) => pageErrors.push(err.message))

        const { tracker } = await setupMockSupabase(page)
        await page.goto('/')
        await expect(page.locator('#globalLoader')).toHaveClass(/hidden/, { timeout: 15000 })
        await expect(page.locator('#appContainer')).toBeVisible()

        // Ir para aba Desejados
        await page.click('button.tab-btn[data-tab="wishlist"]')
        const metroidCard = page.locator('.game-card', { hasText: 'Metroid Prime 4: Beyond' })
        await expect(metroidCard).toBeVisible()

        // Abrir detalhes e clicar no preço-alvo editável
        await metroidCard.click()
        await expect(page.locator('#gameDetailModal')).not.toHaveClass(/hidden/)
        await expect(page.locator('#btnEditTargetPrice')).toBeVisible()
        await page.click('#btnEditTargetPrice')

        // Preencher novo preço-alvo no modal nativo
        await expect(page.locator('#targetPricePromptModal')).not.toHaveClass(/hidden/)
        await page.fill('#targetPriceInput', '199,50')
        await page.click('#btnTargetPriceSave')

        await expect(page.locator('#targetPricePromptModal')).toHaveClass(/hidden/)
        await expect(page.locator('#detailPrice')).toContainText('199,50')

        // Confirma mutação PATCH em /rest/v1/games com { price_paid: 199.5 }
        const patchMutation = tracker.mutations.find((m) => m.method === 'PATCH' && m.table === 'games')
        expect(patchMutation).toBeDefined()
        expect(patchMutation.body).toEqual({ price_paid: 199.5 })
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

        // Modo STATUS (coleção contém 'À venda', que antes disparava ReferenceError no modo status)
        await page.click('button.chart-tab:has-text("STATUS")')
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
        const dnaType = await page.evaluate(() => window.Chart?.getChart(document.getElementById('collectionChart'))?.config.type)
        expect(dnaType).toBe('radar')

        await page.click('button.chart-tab:has-text("GASTOS")')
        const costType = await page.evaluate(() => window.Chart?.getChart(document.getElementById('collectionChart'))?.config.type)
        expect(costType).toBe('bar')

        // Também valida STATUS na aba Desejados (100% status 'Desejado')
        await page.click('button.tab-btn[data-tab="wishlist"]')
        await page.click('button.chart-tab:has-text("STATUS")')
        const wishlistStatusLabels = await page.evaluate(
            () => window.Chart?.getChart(document.getElementById('collectionChart'))?.data.labels || []
        )
        expect(wishlistStatusLabels).toEqual(['Desejado'])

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

    test('5. Sugestões (Recommender): exibe badge de plataforma nos cards, chips no modal e salva na Wishlist com plataforma alvo', async ({
        page,
    }) => {
        const pageErrors = []
        page.on('pageerror', (err) => pageErrors.push(err.message))

        const { tracker } = await setupMockSupabase(page)
        await page.goto('/')
        await expect(page.locator('#globalLoader')).toHaveClass(/hidden/, { timeout: 15000 })
        await expect(page.locator('#appContainer')).toBeVisible()

        // Ir para aba Desejados onde o Recommender é renderizado
        await page.click('button.tab-btn[data-tab="wishlist"]')
        const silksongCard = page.locator('#carousel-top .rec-card', { hasText: 'Hollow Knight: Silksong' }).first()
        await expect(silksongCard).toBeVisible()

        // Badge de plataforma no card (coleção tem maioria Nintendo Switch + jogo tem 3 plataformas -> 'Nintendo Switch +2')
        const badge = silksongCard.locator('.rec-platform-badge')
        await expect(badge).toBeVisible()
        await expect(badge).toContainText('Nintendo Switch +2')
        await expect(badge).toHaveAttribute('title', 'Nintendo Switch, PC, PlayStation 5')

        // Abrir modal de detalhes (#recRadarModal) e confirmar chips de plataformas
        await silksongCard.click()
        await expect(page.locator('#recRadarModal')).not.toHaveClass(/hidden/)
        await expect(page.locator('#recRadarMeta .rec-modal-platform-chip.is-target')).toHaveText('Nintendo Switch')
        await expect(page.locator('#recRadarMeta .rec-modal-platform-chip')).toHaveCount(3)

        // Fechar modal e clicar em '+ Desejo' no card para enviar POST /rest/v1/games com a plataforma correta
        await page.keyboard.press('Escape')
        await expect(page.locator('#recRadarModal')).toHaveClass(/hidden/)

        await silksongCard.locator('button', { hasText: 'Desejo' }).click()
        await expect.poll(() => tracker.mutations.some((m) => m.method === 'POST' && m.table === 'games')).toBe(true)

        const postMutation = tracker.mutations.find((m) => m.method === 'POST' && m.table === 'games')
        expect(postMutation.body[0].title).toBe('Hollow Knight: Silksong')
        expect(postMutation.body[0].platform).toBe('Nintendo Switch')
        expect(postMutation.body[0].status).toBe('Desejado')

        expect(pageErrors).toEqual([])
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
                    body: JSON.stringify({ videoId: 'dQw4w9WgXcQ', videos: ['dQw4w9WgXcQ'] }),
                })
            })

            await page.goto('http://localhost:5500/')
            await expect(page.locator('#globalLoader')).toHaveClass(/hidden/, { timeout: 15000 })
            await expect(page.locator('#appContainer')).toBeVisible()
            await expect(page.locator('.game-card')).toHaveCount(3)

            // 8a. Zero overflow horizontal na Coleção + 1º card acima da dobra (Y <= 380) em grade de 2 colunas
            const colecaoMetrics = await page.evaluate(() => {
                const grid = document.querySelector('.games-grid')
                const firstCard = document.querySelector('.game-card')
                const cols = grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 0
                return {
                    scrollWidth: document.documentElement.scrollWidth,
                    innerWidth: window.innerWidth,
                    firstCardY: firstCard ? firstCard.getBoundingClientRect().top : 9999,
                    gridCols: cols,
                }
            })
            expect(colecaoMetrics.scrollWidth).toBeLessThanOrEqual(colecaoMetrics.innerWidth)
            expect(colecaoMetrics.firstCardY).toBeLessThanOrEqual(380)
            expect(colecaoMetrics.gridCols).toBe(2)

            // 8b. Toggle 'Resumo & Gráficos' expande KPIs + Gráfico + HLTB 2x2 sem overflow horizontal
            await expect(page.locator('#dashboardGrid')).toBeHidden()
            await page.click('#btnToggleMobileDashboard')
            await expect(page.locator('#dashboardGrid')).toBeVisible()
            await expect(page.locator('#timeStatsContainer')).toBeVisible()
            const timeStatsBox = await page.evaluate(() => {
                const el = document.getElementById('timeStatsContainer')
                return {
                    scrollWidth: el.scrollWidth,
                    clientWidth: el.clientWidth,
                    docScrollWidth: document.documentElement.scrollWidth,
                    innerWidth: window.innerWidth,
                }
            })
            expect(timeStatsBox.scrollWidth).toBeLessThanOrEqual(timeStatsBox.clientWidth + 1)
            expect(timeStatsBox.docScrollWidth).toBeLessThanOrEqual(timeStatsBox.innerWidth)
            // Recolhe novamente
            await page.click('#btnToggleMobileDashboard')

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

            // 8d. Modal de Detalhes do Jogo: zero overflow e .close-btn <= 56px de largura / >= 40px de altura
            await page.locator('.game-card').first().click()
            await expect(page.locator('#gameDetailModal')).not.toHaveClass(/hidden/)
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

            // 8e. Bottom Nav -> Desejados + Modal #recRadarModal sem overflow horizontal
            await page.click('#mobileBottomNav [data-mobile-tab="wishlist"]')
            const silksongCard = page.locator('#carousel-top .rec-card', { hasText: 'Hollow Knight: Silksong' }).first()
            await expect(silksongCard).toBeVisible()
            await silksongCard.click()
            await expect(page.locator('#recRadarModal')).not.toHaveClass(/hidden/)
            const recModalMetrics = await page.evaluate(() => {
                const mc = document.querySelector('#recRadarModal .modal-content')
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
            expect(recModalMetrics.scrollWidth).toBeLessThanOrEqual(recModalMetrics.clientWidth + 1)
            expect(recModalMetrics.closeW).toBeLessThanOrEqual(56)
            expect(recModalMetrics.closeH).toBeGreaterThanOrEqual(40)
            expect(recModalMetrics.closeRight).toBeLessThanOrEqual(recModalMetrics.vw)
            await page.click('#btnRecRadarClose')

            // 8f. Bottom Nav -> Feed: oculta .recommendations-section e zero overflow
            await page.click('#mobileBottomNav [data-mobile-tab="feed"]')
            await expect(page.locator('.feed-card', { hasText: 'Hollow Knight' })).toBeVisible()
            await expect(page.locator('#recommendationsSection')).toBeHidden()
            const feedOverflow = await page.evaluate(
                () => document.documentElement.scrollWidth <= window.innerWidth
            )
            expect(feedOverflow).toBe(true)

            // 8g. Bottom Nav -> Sheet 'Mais' -> abrir #feedbackModal (Bottom Sheet sem overflow nem botão esticado)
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

            // 8h. Modo Visitante (?u=alice_gamer): zero overflow, HLTB 2x2 totalmente visível após expandir resumo
            await page.goto('http://localhost:5500/?u=alice_gamer')
            await expect(page.locator('#globalLoader')).toHaveClass(/hidden/, { timeout: 15000 })
            await expect(page.locator('#appContainer')).toBeVisible()
            await page.click('#btnToggleMobileDashboard')
            await expect(page.locator('#timeStatsContainer')).toBeVisible()
            const visitorMetrics = await page.evaluate(() => {
                const ts = document.getElementById('timeStatsContainer')
                return {
                    docScrollWidth: document.documentElement.scrollWidth,
                    innerWidth: window.innerWidth,
                    tsScrollWidth: ts.scrollWidth,
                    tsClientWidth: ts.clientWidth,
                    text: ts.textContent || '',
                }
            })
            expect(visitorMetrics.docScrollWidth).toBeLessThanOrEqual(visitorMetrics.innerWidth)
            expect(visitorMetrics.tsScrollWidth).toBeLessThanOrEqual(visitorMetrics.tsClientWidth + 1)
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
})
