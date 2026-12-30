import {
    VIEW_MODE_STORAGE_KEY,
    normalizeViewMode,
    stepInertialValue,
    resolveSpatialWindow,
    computeSpatialCardTransform,
    resolveAtmospherePalette,
    buildShowcaseItemModel,
    formatSpatialCounter,
    sanitizeSynopsisText,
    extractShowcaseRichDetails,
    computePlayProgress,
    shouldUseLandscapeBoxFrame,
    resolveNeighborTitles,
    computeCostPerHour,
    computeRemainingHoursLabel,
    resolveVaultHighlightBadge,
    pickRandomShowcaseIndex,
    resolveIndexFromRailRatio,
} from '../../../../js/utils/showcaseHelpers.js'

describe('showcaseHelpers — Motor Matemático 3D Espacial & Dossiê Editorial v4', () => {
    test('normalizeViewMode aceita apenas grid ou showcase com fallback grid', () => {
        expect(VIEW_MODE_STORAGE_KEY).toBe('gv_view_mode')
        expect(normalizeViewMode('showcase')).toBe('showcase')
        expect(normalizeViewMode('SHOWCASE')).toBe('showcase')
        expect(normalizeViewMode('grid')).toBe('grid')
        expect(normalizeViewMode('invalido')).toBe('grid')
        expect(normalizeViewMode(null)).toBe('grid')
        expect(normalizeViewMode(undefined)).toBe('grid')
    })

    test('stepInertialValue converge suavemente sem oscilar e trava exatamente em target dentro do epsilon', () => {
        let current = 0
        const target = 4
        let steps = 0
        let lastResult = { value: current, velocity: 0, settled: false }

        while (!lastResult.settled && steps < 300) {
            const prev = current
            lastResult = stepInertialValue(current, target, 0.14, 0.001)
            expect(lastResult.value).toBeGreaterThanOrEqual(prev)
            expect(lastResult.value).toBeLessThanOrEqual(target)
            current = lastResult.value
            steps += 1
        }

        expect(lastResult.settled).toBe(true)
        expect(lastResult.value).toBe(target)
        expect(steps).toBeLessThan(120)

        const alreadyClose = stepInertialValue(2.9994, 3, 0.12, 0.001)
        expect(alreadyClose).toEqual({ value: 3, velocity: 0, settled: true })
    })

    test('resolveSpatialWindow virtualiza no máximo 9 itens no DOM mesmo com 400+ jogos', () => {
        const startWin = resolveSpatialWindow(0, 420)
        expect(startWin.start).toBe(0)
        expect(startWin.end).toBe(6)
        expect(startWin.indices.length).toBeLessThanOrEqual(9)

        const midWin = resolveSpatialWindow(210, 420)
        expect(midWin.start).toBe(208)
        expect(midWin.end).toBe(216)
        expect(midWin.indices).toHaveLength(9)

        const endWin = resolveSpatialWindow(419, 420)
        expect(endWin.start).toBe(417)
        expect(endWin.end).toBe(419)
        expect(endWin.indices).toEqual([417, 418, 419])

        const emptyWin = resolveSpatialWindow(0, 0)
        expect(emptyWin.indices).toEqual([])
    })

    test('computeSpatialCardTransform posiciona foco (delta=0), túnel distante (delta>0), passagem pela câmera (delta<0) e inércia de velocidade', () => {
        const focused = computeSpatialCardTransform({
            delta: 0,
            index: 2,
            velocity: 0,
            pointerX: 0.5,
            pointerY: -0.5,
            isMobile: false,
        })
        expect(focused.z).toBe(0)
        expect(focused.scale).toBeCloseTo(1, 3)
        expect(focused.opacity).toBe(1)
        expect(focused.blur).toBe(0)
        expect(focused.rotateY).toBeGreaterThan(0)
        expect(focused.rotateX).toBeGreaterThan(0)

        const shiftedFocus = computeSpatialCardTransform({
            delta: 0,
            index: 2,
            velocity: 0,
            pointerX: 0,
            pointerY: 0,
            isMobile: false,
            centerOffsetX: 260,
        })
        expect(shiftedFocus.x).toBe(260)

        const aheadNear = computeSpatialCardTransform({
            delta: 1.5,
            index: 3,
            velocity: 0,
            pointerX: 0,
            pointerY: 0,
            isMobile: false,
        })
        const aheadFar = computeSpatialCardTransform({
            delta: 4.5,
            index: 6,
            velocity: 0,
            pointerX: 0,
            pointerY: 0,
            isMobile: false,
        })
        expect(aheadNear.z).toBeLessThan(-300)
        expect(aheadFar.z).toBeLessThan(aheadNear.z)
        expect(aheadFar.z).toBeGreaterThanOrEqual(-1750)
        expect(aheadFar.scale).toBeLessThan(aheadNear.scale)
        expect(aheadFar.blur).toBeGreaterThan(aheadNear.blur)
        expect(aheadNear.opacity).toBeGreaterThan(0)
        expect(aheadNear.opacity).toBeLessThanOrEqual(1)

        const passing = computeSpatialCardTransform({
            delta: -1.1,
            index: 1,
            velocity: 0,
            pointerX: 0,
            pointerY: 0,
            isMobile: false,
        })
        expect(passing.z).toBeGreaterThan(150)
        expect(Math.abs(passing.x)).toBeGreaterThan(250)
        expect(passing.opacity).toBeLessThan(0.25)

        const fastScroll = computeSpatialCardTransform({
            delta: 0,
            index: 2,
            velocity: 1.8,
            pointerX: 0,
            pointerY: 0,
            isMobile: false,
        })
        const extremeScroll = computeSpatialCardTransform({
            delta: 0,
            index: 2,
            velocity: 99,
            pointerX: 0,
            pointerY: 0,
            isMobile: false,
        })
        expect(Math.abs(fastScroll.rotateY)).toBeGreaterThan(0)
        expect(Math.abs(extremeScroll.rotateY)).toBeLessThanOrEqual(25)
    })

    test('resolveAtmospherePalette retorna paletas distintas e determinísticas por plataforma/status', () => {
        const plat = resolveAtmospherePalette({ platform: 'PlayStation 5', status: 'Platinado' })
        const nintendo = resolveAtmospherePalette({ platform: 'Nintendo Switch', status: 'Jogando' })
        const ps = resolveAtmospherePalette({ platform: 'PlayStation 5', status: 'Coleção' })
        const xbox = resolveAtmospherePalette({ platform: 'Xbox Series X', status: 'Coleção' })
        const pc = resolveAtmospherePalette({ platform: 'PC', status: 'Backlog' })

        expect(plat.primaryRgb).toHaveLength(3)
        expect(plat.secondaryRgb).toHaveLength(3)
        expect(plat.mood).toBe('platinum')
        expect(nintendo.mood).toBe('nintendo')
        expect(ps.mood).toBe('playstation')
        expect(xbox.mood).toBe('xbox')
        expect(pc.mood).toBe('pc')
        expect(nintendo.primaryRgb).not.toEqual(ps.primaryRgb)
        expect(ps.primaryRgb).not.toEqual(xbox.primaryRgb)
    })

    test('sanitizeSynopsisText remove HTML, decodifica entidades e trunca em limite de palavra com reticências', () => {
        const dirty =
            '<p>Explore <strong>Hallownest</strong> &amp; face &quot;ancient&quot; bugs.<br/>It&#39;s a vast underground kingdom full of secrets and epic boss fights waiting in the shadows of every forgotten cavern.</p>'
        const clean = sanitizeSynopsisText(dirty, 95)
        expect(clean).not.toMatch(/<[^>]+>/)
        expect(clean).toContain('Hallownest & face "ancient" bugs.')
        expect(clean).toContain("It's")
        expect(clean.length).toBeLessThanOrEqual(96)
        expect(clean.endsWith('…')).toBe(true)

        expect(sanitizeSynopsisText('<script>alert(1)</script>Texto seguro', 200)).toBe('Texto seguro')
        expect(sanitizeSynopsisText('', 200)).toBe('')
    })

    test('extractShowcaseRichDetails extrai sinopse, ano, dev, publisher, esrbRating, subTags, rating, até 4 screenshots https e gêneros', () => {
        const payload = {
            details: {
                description: '<p>A dark fantasy action RPG &amp; open world.</p>',
                released: '2022-02-25',
                developers: [{ name: 'FromSoftware' }],
                publishers: [{ name: 'Bandai Namco' }],
                esrb_rating: { name: 'Mature' },
                tags: [
                    { name: 'Singleplayer' },
                    { name: 'Souls-like' },
                    { name: 'Dark Fantasy' },
                    { name: 'Open World' },
                    { name: 'Extra Tag' },
                ],
                rating: 4.46,
                genres: [{ name: 'Action' }, { name: 'RPG' }, { name: 'Adventure' }, { name: 'Fantasy' }, { name: 'Extra' }],
                short_screenshots: [
                    { image: 'https://cdn.rawg.io/shot1.jpg' },
                    { image: 'javascript:alert(1)' },
                    { image: 'http://insecure.example/nope.jpg' },
                    { image: 'https://cdn.rawg.io/shot2.jpg' },
                ],
                screenshots: [
                    { image: 'https://cdn.rawg.io/shot1.jpg' },
                    { image: 'https://cdn.rawg.io/shot3.jpg' },
                    { image: 'https://cdn.rawg.io/shot4.jpg' },
                    { image: 'https://cdn.rawg.io/shot5.jpg' },
                ],
            },
        }
        const rich = extractShowcaseRichDetails(payload)
        expect(rich.synopsis).toBe('A dark fantasy action RPG & open world.')
        expect(rich.releaseYear).toBe('2022')
        expect(rich.developer).toBe('FromSoftware')
        expect(rich.publisher).toBe('Bandai Namco')
        expect(rich.esrbRating).toBe('Mature')
        expect(rich.subTags).toEqual(['Singleplayer', 'Souls-like', 'Dark Fantasy', 'Open World'])
        expect(rich.communityRating).toBe(4.5)
        expect(rich.genres).toEqual(['Action', 'RPG', 'Adventure', 'Fantasy'])
        expect(rich.screenshots).toEqual([
            'https://cdn.rawg.io/shot1.jpg',
            'https://cdn.rawg.io/shot2.jpg',
            'https://cdn.rawg.io/shot3.jpg',
            'https://cdn.rawg.io/shot4.jpg',
        ])
    })

    test('computePlayProgress respeita status real e nunca marca Concluído fora de Zerado/Platinado', () => {
        expect(computePlayProgress(0, 27, 'Jogando')).toBeNull()
        expect(computePlayProgress(-3, 27, 'Jogando')).toBeNull()
        expect(computePlayProgress(12, 100, 'Coleção')).toBeNull()
        expect(computePlayProgress(9, 9, 'Coleção')).toBeNull()
        expect(computePlayProgress(10, 20, 'Backlog')).toBeNull()
        expect(computePlayProgress(10, 20, 'Desejado')).toBeNull()
        expect(computePlayProgress(10, 20, 'À venda')).toBeNull()
        expect(computePlayProgress(10, 20, 'Vendido')).toBeNull()

        const mid = computePlayProgress(18, 27, 'Jogando')
        expect(mid.percent).toBe(67)
        expect(mid.label).toBe('18h jogadas de 27h')
        expect(mid.completed).toBe(false)

        const overWhilePlaying = computePlayProgress(42, 27, 'Jogando')
        expect(overWhilePlaying.completed).toBe(false)
        expect(overWhilePlaying.label).not.toContain('Concluído')

        const done = computePlayProgress(42, 27, 'Platinado')
        expect(done.percent).toBe(100)
        expect(done.label).toBe('Concluído · 42h jogadas')
        expect(done.completed).toBe(true)

        const doneNoPersonalHours = computePlayProgress(0, 27, 'Jogo Zerado')
        expect(doneNoPersonalHours.percent).toBe(100)
        expect(doneNoPersonalHours.completed).toBe(true)
        expect(doneNoPersonalHours.label).toContain('Concluído')
    })

    test('shouldUseLandscapeBoxFrame identifica artes horizontais (> 1.22) sem afetar capas verticais/quadradas', () => {
        expect(shouldUseLandscapeBoxFrame(1920, 1080)).toBe(true)
        expect(shouldUseLandscapeBoxFrame(616, 353)).toBe(true)
        expect(shouldUseLandscapeBoxFrame(600, 800)).toBe(false)
        expect(shouldUseLandscapeBoxFrame(600, 600)).toBe(false)
        expect(shouldUseLandscapeBoxFrame(0, 0)).toBe(false)
    })

    test('resolveNeighborTitles retorna títulos anterior e seguinte com limites seguros', () => {
        const list = [{ title: 'Alpha' }, { title: 'Beta' }, { title: 'Gamma' }]
        expect(resolveNeighborTitles(list, 0)).toEqual({ prevTitle: null, nextTitle: 'Beta' })
        expect(resolveNeighborTitles(list, 1)).toEqual({ prevTitle: 'Alpha', nextTitle: 'Gamma' })
        expect(resolveNeighborTitles(list, 2)).toEqual({ prevTitle: 'Beta', nextTitle: null })
        expect(resolveNeighborTitles([], 0)).toEqual({ prevTitle: null, nextTitle: null })
    })

    test('computeCostPerHour calcula R$/h formatado ou null quando inválido/zero', () => {
        expect(computeCostPerHour(99.9, 34)).toBe('R$ 2,94/h')
        expect(computeCostPerHour(74.9, 11)).toBe('R$ 6,81/h')
        expect(computeCostPerHour(0, 34)).toBeNull()
        expect(computeCostPerHour(99.9, 0)).toBeNull()
        expect(computeCostPerHour(-10, 20)).toBeNull()
        expect(computeCostPerHour(null, undefined)).toBeNull()
    })

    test('computeRemainingHoursLabel estima horas restantes apenas quando status=Jogando e 0 < hoursPlayed < hltbMain', () => {
        expect(computeRemainingHoursLabel(7, 11, 'Jogando')).toBe('Faltam ~4h para fechar a história')
        expect(computeRemainingHoursLabel(18, 27, 'Jogando')).toBe('Faltam ~9h para fechar a história')
        expect(computeRemainingHoursLabel(12, 101, 'Coleção')).toBeNull()
        expect(computeRemainingHoursLabel(7, 11, 'Backlog')).toBeNull()
        expect(computeRemainingHoursLabel(7, 11, 'Platinado')).toBeNull()
        expect(computeRemainingHoursLabel(7, 11, 'Jogo Zerado')).toBeNull()
        expect(computeRemainingHoursLabel(0, 27, 'Jogando')).toBeNull()
        expect(computeRemainingHoursLabel(27, 27, 'Jogando')).toBeNull()
        expect(computeRemainingHoursLabel(40, 27, 'Jogando')).toBeNull()
        expect(computeRemainingHoursLabel(5, 0, 'Jogando')).toBeNull()
    })

    test('resolveVaultHighlightBadge retorna selo de curadoria adequado ou null', () => {
        expect(resolveVaultHighlightBadge({ status: 'Platinado', metacritic: 88 })).toBe('Platinado')
        expect(resolveVaultHighlightBadge({ status: 'Coleção', metacritic: 95 })).toBe('Elite 90+')
        expect(resolveVaultHighlightBadge({ status: 'Jogando', metacritic: 81 })).toBe('Em Campanha')
        expect(resolveVaultHighlightBadge({ status: 'Coleção', metacritic: 80 })).toBeNull()
    })

    test('pickRandomShowcaseIndex escolhe índice válido diferente do atual e resolveIndexFromRailRatio faz clamp seguro', () => {
        expect(pickRandomShowcaseIndex(0, 1)).toBe(0)
        expect(pickRandomShowcaseIndex(0, 0)).toBe(0)
        for (let cur = 0; cur < 5; cur += 1) {
            const pickMin = pickRandomShowcaseIndex(cur, 5, () => 0)
            const pickMax = pickRandomShowcaseIndex(cur, 5, () => 0.9999)
            expect(pickMin).not.toBe(cur)
            expect(pickMax).not.toBe(cur)
            expect(pickMin).toBeGreaterThanOrEqual(0)
            expect(pickMin).toBeLessThan(5)
            expect(pickMax).toBeGreaterThanOrEqual(0)
            expect(pickMax).toBeLessThan(5)
        }

        expect(resolveIndexFromRailRatio(0, 30)).toBe(0)
        expect(resolveIndexFromRailRatio(1, 30)).toBe(29)
        expect(resolveIndexFromRailRatio(0.5, 31)).toBe(15)
        expect(resolveIndexFromRailRatio(-0.5, 30)).toBe(0)
        expect(resolveIndexFromRailRatio(2.5, 30)).toBe(29)
        expect(resolveIndexFromRailRatio(0.5, 1)).toBe(0)
    })

    test('buildShowcaseItemModel expõe costPerHour/remainingHoursLabel/highlightBadge para dono e bloqueia price/costPerHour/notes no Visitante', () => {
        const game = {
            title: 'Hollow Knight',
            platform: 'Nintendo Switch',
            status: 'Jogando',
            genre: 'Metroidvania',
            metacritic: 90,
            price_paid: 123.45,
            hours_played: 18,
            notes: 'Comprei lacrado na promoção de aniversário.',
            tags: ['Genre:Action', 'Genre:Adventure', 'hltb:main:27h', 'HLTB:EXTRA:41h', 'hltb:100:64h', 'Físico', 'Lacrado', 'Completo', 'Novo', 'ExtraTag'],
            image_url: 'https://example.com/hk.jpg',
        }

        const ownerModel = buildShowcaseItemModel(game, 0, { isSharedMode: false })
        expect(ownerModel.indexLabel).toBe('01')
        expect(ownerModel.chapterNumber).toBeUndefined()
        expect(JSON.stringify(ownerModel)).not.toMatch(/CAP[IÍ]TULO/i)
        expect(ownerModel.displayPrice).toContain('123,45')
        expect(ownerModel.costPerHour).toBe('R$ 4,57/h')
        expect(ownerModel.remainingHoursLabel).toBe('Faltam ~9h para fechar a história')
        expect(ownerModel.highlightBadge).toBe('Elite 90+')
        expect(ownerModel.personalNote).toBe('Comprei lacrado na promoção de aniversário.')
        expect(ownerModel.genres).toEqual(['Metroidvania', 'Action', 'Adventure'])
        expect(ownerModel.hoursPlayed).toBe(18)
        expect(ownerModel.playProgress).toMatchObject({ percent: 67, label: '18h jogadas de 27h' })
        expect(ownerModel.hltb).toEqual({ main: 27, extras: 41, comp: 64 })
        expect(ownerModel.visibleTags).toEqual(['Físico', 'Lacrado', 'Completo', 'Novo'])

        const visitorModel = buildShowcaseItemModel(game, 4, { isSharedMode: true })
        expect(visitorModel.indexLabel).toBe('05')
        expect(visitorModel.displayPrice).toBeNull()
        expect(visitorModel.costPerHour).toBeNull()
        expect(visitorModel.personalNote).toBeNull()
        expect(visitorModel.remainingHoursLabel).toBe('Faltam ~9h para fechar a história')
        expect(visitorModel.hltb.main).toBe(27)

        expect(formatSpatialCounter(0, 30)).toBe('01 / 30')
        expect(formatSpatialCounter(29, 30)).toBe('30 / 30')
        expect(formatSpatialCounter(0, 0)).toBe('00 / 00')
    })

    test('Micro-Patch 16.1b: ignora RAWG playtime e tag Time:Xh em jogos de Coleção/Backlog (zero Concluído/Faltam falsos)', () => {
        const msSplosion = {
            title: 'Ms. Splosion Man',
            platform: 'Xbox 360',
            status: 'Coleção',
            playtime: 9,
            tags: ['Time:9h', 'hltb:main:9h', 'Genre:Platformer'],
        }
        const persona5Royal = {
            title: 'Persona 5 Royal',
            platform: 'Nintendo Switch',
            status: 'Coleção',
            playtime: 12,
            tags: ['Time:12h', 'hltb:main:101h', 'Genre:RPG'],
        }
        const backlogWithHours = {
            title: 'Backlog RPG',
            platform: 'PC',
            status: 'Backlog',
            hours_played: 15,
            tags: ['hltb:main:12h'],
        }

        const m1 = buildShowcaseItemModel(msSplosion, 0)
        expect(m1.hoursPlayed).toBe(0)
        expect(m1.playProgress).toBeNull()
        expect(m1.remainingHoursLabel).toBeNull()

        const m2 = buildShowcaseItemModel(persona5Royal, 1)
        expect(m2.hoursPlayed).toBe(0)
        expect(m2.playProgress).toBeNull()
        expect(m2.remainingHoursLabel).toBeNull()

        const m3 = buildShowcaseItemModel(backlogWithHours, 2)
        expect(m3.playProgress).toBeNull()
        expect(m3.remainingHoursLabel).toBeNull()
    })
})
