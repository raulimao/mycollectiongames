import { appStore } from '../store.js'
import { GameService } from '../../services/api.js'
import { postProxy } from '../../services/proxy.js'
import { HLTBService } from '../../services/hltbService.js'
import { escapeHtml, sanitizeUrl } from '../../utils/sanitize.js'
import {
    formatPlatformBadge,
    clearRecommendationCache,
    getRecommendations,
    getRecommendationTrack,
    loadMoreTrack,
    ignoreGame,
    resolveTargetPlatformForRec,
    buildDNA,
} from '../recommender.js'
import { modalFocusManager, showToast } from './modals.js'

let lastRecLibrarySignature = null
const loadedLazyTracks = new Set()

const buildLibraryRecSignature = (allGames = []) => {
    const list = Array.isArray(allGames) ? allGames : []
    return list
        .map((g) => `${g?.id ?? g?.title ?? ''}:${g?.status ?? ''}:${g?.platform ?? ''}:${(g?.tags || []).length}`)
        .join('|')
}

export const renderRecommendations = async (allGames, forceReload = false) => {
    let recSection = document.getElementById('recommendationsSection')

    if (!recSection) {
        recSection = document.createElement('div')
        recSection.id = 'recommendationsSection'
        recSection.className = 'recommendations-section glass-panel'
        recSection.style.marginTop = '4px'
        recSection.style.marginBottom = '16px'
        recSection.style.padding = '18px 20px'

        const gamesContainer = document.getElementById('gamesContainer')
        if (gamesContainer && gamesContainer.parentNode) {
            gamesContainer.parentNode.insertBefore(recSection, gamesContainer)
        }
    }

    recSection.style.display = 'block'

    const currentSig = buildLibraryRecSignature(allGames)
    const hasRenderedContent = Boolean(recSection.querySelector('#recsContent .recs-carousel-container'))
    if (!forceReload && currentSig === lastRecLibrarySignature && hasRenderedContent) {
        return
    }
    lastRecLibrarySignature = currentSig
    loadedLazyTracks.clear()
    const isRecCollapsed = recSection.classList.contains('is-collapsed')
    recSection.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; margin-bottom: ${isRecCollapsed ? '0' : '15px'};">
            <h3 style="margin:0; font-family: var(--font-display); color: var(--accent-violet); font-size: 1rem;">
                <i class="fa-solid fa-dna"></i> DESCOBERTA DNA
            </h3>
            <div style="display:flex; align-items:center; gap:8px;">
                <button type="button" id="btnToggleRecsSection" class="rec-toggle-btn" aria-expanded="${isRecCollapsed ? 'false' : 'true'}">
                    <i class="fa-solid fa-chevron-${isRecCollapsed ? 'down' : 'up'}"></i>
                    <span>${isRecCollapsed ? 'Expandir' : 'Recolher'}</span>
                </button>
                <button type="button" id="btnRefreshRecs" class="btn-small" style="background: var(--surface-2); border-color: var(--border-default); color: var(--text-secondary);">
                    <i class="fa-solid fa-arrows-rotate"></i> ATUALIZAR
                </button>
            </div>
        </div>
        <div class="recs-filters">
            <div class="rec-pill active" data-filter="top">Top Match</div>
            <div class="rec-pill" data-filter="discovery">Novos Horizontes</div>
            <div class="rec-pill" data-filter="essentials">Clássicos</div>
        </div>
        <div id="recsLoading" style="text-align:center; padding: 20px; color: var(--text-muted);">
            <i class="fa-solid fa-spinner fa-spin"></i> Analisando seu DNA Gamer e buscando no RAWG...
        </div>
        <div id="recsContent" class="hidden"></div>
    `

    const toggleRecBtn = recSection.querySelector('#btnToggleRecsSection')
    if (toggleRecBtn) {
        toggleRecBtn.addEventListener('click', () => {
            const collapsed = recSection.classList.toggle('is-collapsed')
            toggleRecBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true')
            toggleRecBtn.innerHTML = `
                <i class="fa-solid fa-chevron-${collapsed ? 'down' : 'up'}"></i>
                <span>${collapsed ? 'Expandir' : 'Recolher'}</span>
            `
        })
    }

    document.getElementById('btnRefreshRecs').onclick = async () => {
        clearRecommendationCache()
        lastRecLibrarySignature = null
        await renderRecommendations(allGames, true)
    }

    const TRACK_META = {
        top: { title: 'Top Match', icon: 'fa-fire' },
        discovery: { title: 'Novos Horizontes', icon: 'fa-compass' },
        essentials: { title: 'Clássicos Essenciais', icon: 'fa-crown' },
    }

    let buildCarouselRef = null
    let observeTrackLoaderRef = null

    document.querySelectorAll('.recs-filters .rec-pill').forEach((pill) => {
        pill.onclick = async (e) => {
            const targetPill = e.target.closest('.rec-pill')
            if (!targetPill) return
            document.querySelectorAll('.recs-filters .rec-pill').forEach((p) => p.classList.remove('active'))
            targetPill.classList.add('active')
            const filter = targetPill.dataset.filter

            const content = document.getElementById('recsContent')
            if (content && !loadedLazyTracks.has(filter) && buildCarouselRef) {
                loadedLazyTracks.add(filter)
                let trackContainer = content.querySelector(`.recs-carousel-container[data-track="${filter}"]`)
                if (!trackContainer) {
                    trackContainer = document.createElement('div')
                    trackContainer.className = 'recs-carousel-container'
                    trackContainer.dataset.track = filter
                    trackContainer.innerHTML =
                        '<div style="text-align:center; padding: 20px; color: var(--text-muted);"><i class="fa-solid fa-spinner fa-spin"></i> Carregando trilha...</div>'
                    content.appendChild(trackContainer)
                }
                document.querySelectorAll('.recs-carousel-container').forEach((c) => {
                    c.style.display = c.dataset.track === filter ? 'block' : 'none'
                })

                const items = await getRecommendationTrack(filter, allGames, { count: 10 })
                const meta = TRACK_META[filter] || TRACK_META.top
                if (items && items.length > 0) {
                    trackContainer.outerHTML = buildCarouselRef(meta.title, meta.icon, items, filter)
                    const mounted = content.querySelector(`.recs-carousel-container[data-track="${filter}"]`)
                    if (mounted && observeTrackLoaderRef) observeTrackLoaderRef(mounted)
                } else {
                    trackContainer.innerHTML =
                        '<div style="text-align:center; padding: 20px; color: var(--text-muted);">Nenhuma recomendação inédita disponível nesta trilha no momento.</div>'
                }
            }

            document.querySelectorAll('.recs-carousel-container').forEach((c) => {
                c.style.display = c.dataset.track === filter ? 'block' : 'none'
            })
        }
    })

    try {
        const recommendations = await getRecommendations(allGames, 10)

        const loading = document.getElementById('recsLoading')
        const content = document.getElementById('recsContent')

        if (loading) loading.classList.add('hidden')
        if (content) {
            content.classList.remove('hidden')

            if (!recommendations.topMatch?.length && !recommendations.discovery?.length && !recommendations.essentials?.length) {
                content.innerHTML =
                    '<div style="text-align:center; color:#888;">Não foi possível carregar recomendações. Cadastre mais jogos com gênero.</div>'
                return
            }

            const firstActiveFilter = recommendations.topMatch?.length
                ? 'top'
                : recommendations.discovery?.length
                  ? 'discovery'
                  : 'essentials'

            if (recommendations.topMatch?.length) loadedLazyTracks.add('top')
            if (recommendations.discovery?.length) loadedLazyTracks.add('discovery')
            if (recommendations.essentials?.length) loadedLazyTracks.add('essentials')

            ;['top', 'discovery', 'essentials'].forEach((track) => {
                const pill = document.querySelector(`.rec-pill[data-filter="${track}"]`)
                if (!pill) return
                pill.style.display = ''
                pill.classList.toggle('active', track === firstActiveFilter)
            })

            window.currentRecommendations = {}

            const buildRecCardHTML = (rec, i) => {
                window.currentRecommendations[rec.id] = rec
                const safeName = escapeHtml(rec.name)
                const safeReason = escapeHtml(rec.reason)
                const safeImg = escapeHtml(sanitizeUrl(rec.image, 'https://placehold.co/300x140/0f0f14/a78bfa?text=Sem+Capa'))
                const safeImgJs = sanitizeUrl(rec.image, 'https://placehold.co/300x140/0f0f14/a78bfa?text=Sem+Capa').replace(
                    /'/g,
                    "\\'"
                )

                let ringColor = '#ef4444'
                if (rec.matchScore >= 90) ringColor = '#fbbf24'
                else if (rec.matchScore >= 75) ringColor = '#94a3b8'
                else if (rec.matchScore >= 50) ringColor = '#3b82f6'

                const ringStyle = `background: conic-gradient(${ringColor} ${rec.matchScore}%, #222 ${rec.matchScore}%);`
                const safeShots = (rec.screenshots || []).map((s) => sanitizeUrl(s)).filter(Boolean)
                const screenshotsObj = JSON.stringify(safeShots).replace(/"/g, '&quot;')
                const platBadge = formatPlatformBadge(rec)

                return `
                <div class="rec-card" style="animation-delay: ${(i % 10) * 0.05}s"
                     id="rec-card-${escapeHtml(rec.id)}"
                     onclick="window.openRecModal(${Number(rec.id)})"
                     onmouseenter="window.playRecHover(this, '${safeImgJs}', ${screenshotsObj})"
                     onmouseleave="window.stopRecHover(this, '${safeImgJs}')">

                    <button class="rec-btn-ignore" onclick="event.stopPropagation(); window.ignoreRec(${Number(rec.id)}, this)" title="Ignorar esta recomendação">
                        <i class="fa-solid fa-xmark"></i>
                    </button>

                    <div class="rec-image">
                        <img class="rec-img-tag" src="${safeImg}" loading="lazy" onerror="this.onerror=null; this.src='https://placehold.co/300x140/0f0f14/a78bfa?text=Sem+Capa';" style="width: 100%; height: 100%; object-fit: cover; position: absolute; top: 0; left: 0;" />
                        <span class="rec-platform-badge" title="${platBadge.safeTooltip}">
                            <i class="fa-solid fa-gamepad"></i>
                            <span class="rec-platform-badge-text">${platBadge.safeLabel}</span>
                        </span>
                        <div class="rec-score-ring" style="${ringStyle}">
                            <div class="rec-score-inner">${escapeHtml(rec.matchScore)}</div>
                        </div>
                    </div>
                    <div class="rec-info">
                        <div class="rec-title" title="${safeName}">${safeName}</div>
                        <div class="rec-reason">${safeReason}</div>
                        <div class="rec-tags">
                            ${(rec.genres || []).slice(0, 2).map((g) => `<span class="rec-tag">${escapeHtml(g)}</span>`).join('')}
                        </div>
                        <div style="font-size: 0.75rem; color: #aaa; margin-top: auto; display: flex; justify-content: space-between; align-items: center;">
                            <div>
                                <i class="fa-solid fa-star" style="color: #facc15;"></i> ${escapeHtml(rec.rating)}
                                ${rec.metacritic ? `<span style="margin-left:8px; color:#10b981;">Meta: ${escapeHtml(rec.metacritic)}</span>` : ''}
                            </div>
                            <button onclick="event.stopPropagation(); window.addRecToWishlist(${Number(rec.id)})"
                                    style="background: rgba(139, 92, 246, 0.2); border: 1px solid var(--primary); color: #fff; padding: 4px 8px; border-radius: 4px; cursor: pointer; font-size: 0.7rem; transition: background 0.2s;">
                                <i class="fa-solid fa-plus"></i> Desejo
                            </button>
                        </div>
                    </div>
                </div>`
            }

            const buildCarousel = (title, icon, data, trackId) => {
                if (!data || data.length === 0) return ''
                const cards = data.map((rec, i) => buildRecCardHTML(rec, i)).join('')
                return `
                    <div class="recs-carousel-container" data-track="${trackId}">
                        <div class="recs-carousel-title header-desktop-only"><i class="fa-solid ${icon}"></i> ${title}</div>
                        <div class="recs-carousel-wrapper">
                            <div class="recs-btn-scroll left" onclick="window.scrollRecs(this, -600)"><i class="fa-solid fa-chevron-left"></i></div>
                            <div class="recs-carousel" id="carousel-${trackId}">
                                ${cards}
                                <div class="rec-card rec-load-more rec-card-skeleton" data-track="${trackId}" aria-hidden="true">
                                    <div class="rec-skeleton-cover"></div>
                                    <div class="rec-skeleton-body">
                                        <span class="skeleton-bar is-wide"></span>
                                        <span class="skeleton-bar is-short"></span>
                                        <div class="rec-skeleton-footer">
                                            <span class="skeleton-bar is-short"></span>
                                            <span class="skeleton-pill"></span>
                                        </div>
                                    </div>
                                </div>
                            </div>
                            <div class="recs-btn-scroll right" onclick="window.scrollRecs(this, 600)"><i class="fa-solid fa-chevron-right"></i></div>
                        </div>
                    </div>
                `
            }

            buildCarouselRef = buildCarousel

            content.innerHTML =
                buildCarousel('Top Match', 'fa-fire', recommendations.topMatch, 'top') +
                buildCarousel('Novos Horizontes', 'fa-compass', recommendations.discovery, 'discovery') +
                buildCarousel('Clássicos Essenciais', 'fa-crown', recommendations.essentials, 'essentials')

            document.querySelectorAll('.recs-carousel-container').forEach((c) => {
                if (c.dataset.track !== firstActiveFilter) {
                    c.style.display = 'none'
                }
            })

            const attachCarouselBehaviors = (scopeEl) => {
                scopeEl.querySelectorAll('.recs-carousel-wrapper').forEach((wrapper) => {
                    const track = wrapper.querySelector('.recs-carousel')
                    if (!track) return

                    let scrollInterval
                    const startScroll = () => {
                        scrollInterval = setInterval(() => {
                            if (!track.isConnected) {
                                clearInterval(scrollInterval)
                                return
                            }
                            if (document.hidden) return
                            track.scrollBy({ left: 1, behavior: 'auto' })
                        }, 30)
                    }
                    const stopScroll = () => clearInterval(scrollInterval)

                    startScroll()
                    wrapper.addEventListener('mouseenter', stopScroll)
                    wrapper.addEventListener('mouseleave', startScroll)
                    wrapper.addEventListener('touchstart', stopScroll, { passive: true })
                    wrapper.addEventListener('wheel', stopScroll, { passive: true })
                })

                if (window.IntersectionObserver && window._recsLoadMoreObserver) {
                    scopeEl.querySelectorAll('.rec-load-more').forEach((el) => window._recsLoadMoreObserver.observe(el))
                }
            }

            if (window.IntersectionObserver) {
                if (window._recsLoadMoreObserver) {
                    window._recsLoadMoreObserver.disconnect()
                }

                window._recsLoadMoreObserver = new IntersectionObserver(
                    (entries, obs) => {
                        entries.forEach(async (entry) => {
                            if (entry.isIntersecting) {
                                const el = entry.target
                                const trackId = el.getAttribute('data-track')
                                obs.unobserve(el)

                                const newRecs = await loadMoreTrack(trackId, allGames)
                                if (newRecs && newRecs.length > 0) {
                                    const newCardsHtml = newRecs.map((rec, i) => buildRecCardHTML(rec, i)).join('')
                                    el.insertAdjacentHTML('beforebegin', newCardsHtml)
                                    obs.observe(el)
                                } else {
                                    el.style.display = 'none'
                                }
                            }
                        })
                    },
                    { root: null, rootMargin: '300px', threshold: 0.1 }
                )
            }

            observeTrackLoaderRef = attachCarouselBehaviors
            attachCarouselBehaviors(content)
        }
    } catch (e) {
        console.error('Error rendering recommendations:', e)
        const loading = document.getElementById('recsLoading')
        if (loading) loading.innerHTML = '<div style="color:#ef4444;">Erro ao carregar recomendações.</div>'
    }
}

window.scrollRecs = (btn, amount) => {
    const carousel = btn.parentElement.querySelector('.recs-carousel')
    if (carousel) {
        carousel.scrollBy({ left: amount, behavior: 'smooth' })
    }
}

window.playRecHover = (card, originalImg, screenshots) => {
    if (!screenshots || screenshots.length === 0) return
    const imgEl = card.querySelector('.rec-img-tag')
    let i = 0
    card.hoverInterval = setInterval(() => {
        imgEl.src = screenshots[i]
        i = (i + 1) % screenshots.length
    }, 1200)
}

window.stopRecHover = (card, originalImg) => {
    if (card.hoverInterval) clearInterval(card.hoverInterval)
    const imgEl = card.querySelector('.rec-img-tag')
    imgEl.src = originalImg
}

window.ignoreRec = async (id, btn) => {
    const rec = window.currentRecommendations?.[id]
    ignoreGame(id, rec ? { genres: rec.genres, tags: rec.tags } : null)
    const card = btn.closest('.rec-card')
    card.style.transform = 'scale(0.8)'
    card.style.opacity = '0'
    setTimeout(() => card.remove(), 300)
    showToast('Jogo ignorado nas recomendações', 'info')
}

window.addRecToWishlist = async (recId) => {
    try {
        const rec = window.currentRecommendations?.[recId]
        if (!rec) throw new Error('Recomendação não encontrada no cache.')

        showToast(`Buscando informações avançadas para ${rec.name}...`, 'info')

        const newTags = []
        const hasCyrillic = (str) => /[А-Яа-яЁё]/.test(str)
        if (rec.genres) {
            rec.genres.forEach((g) => {
                if (!hasCyrillic(g)) newTags.push(`Genre:${g}`)
            })
        }
        if (rec.tags) {
            rec.tags.forEach((t) => {
                if (!hasCyrillic(t)) newTags.push(`Sub:${t}`)
            })
        }

        if (typeof HLTBService !== 'undefined') {
            const hltbData = await HLTBService.search(rec.name)
            if (hltbData && hltbData.mainStory > 0) {
                newTags.push(`hltb:main:${hltbData.mainStory}h`)
                newTags.push(`hltb:extras:${hltbData.mainExtras}h`)
                newTags.push(`hltb:100:${hltbData.completionist}h`)
            }
        }

        const currentGames = appStore.get().allGamesStats || appStore.get().games || []
        const targetPlatform = rec.targetPlatform || resolveTargetPlatformForRec(rec, currentGames)

        const data = {
            title: rec.name,
            platform: targetPlatform,
            status: 'Desejado',
            image_url: sanitizeUrl(rec.image),
            tags: newTags,
        }

        showToast(`Salvando ${rec.name}...`, 'info')
        await GameService.addGame(data)
        showToast(`${rec.name} adicionado aos Desejados (${targetPlatform}) com todos os detalhes!`, 'success')

        clearRecommendationCache()

        if (typeof window.loadData === 'function' && appStore.get().user) {
            window.loadData(appStore.get().user.id)
        } else {
            setTimeout(() => window.location.reload(), 1500)
        }
    } catch (e) {
        console.error(e)
        showToast('Não foi possível adicionar o jogo: ' + e.message, 'error')
    }
}

window.openRecModal = async (recId) => {
    const rec = window.currentRecommendations?.[recId]
    if (!rec) return

    let modal = document.getElementById('recRadarModal')
    if (!modal) {
        modal = document.createElement('div')
        modal.id = 'recRadarModal'
        modal.className = 'modal-overlay modal-fullscreen-mobile hidden'
        modal.setAttribute('role', 'dialog')
        modal.setAttribute('aria-modal', 'true')
        modal.setAttribute('aria-labelledby', 'recRadarTitle')
        modal.innerHTML = `
            <button type="button" class="modal-nav-btn prev" id="recRadarPrevBtnOuter" aria-label="Sugestão anterior"><i class="fa-solid fa-chevron-left"></i></button>
            <button type="button" class="modal-nav-btn next" id="recRadarNextBtnOuter" aria-label="Próxima sugestão"><i class="fa-solid fa-chevron-right"></i></button>

            <div id="recRadarContent" class="modal-content glass-panel rec-radar-content">
                <div id="recRadarBg" class="rec-radar-bg"></div>

                <div class="rec-radar-left">
                    <button type="button" class="close-btn rec-radar-close-btn" id="btnRecRadarClose" title="Fechar" aria-label="Fechar">
                        <i class="fa-solid fa-xmark"></i>
                    </button>

                    <div>
                        <div class="rec-radar-header-row">
                            <img id="recRadarCover" src="" class="rec-radar-cover" alt="Capa do jogo" loading="lazy" decoding="async" />
                            <div class="rec-radar-title-col">
                                <h3 id="recRadarTitle" class="rec-radar-title"></h3>
                                <div id="recRadarMeta" class="rec-radar-meta"></div>
                                <p id="recRadarSubtitle" class="rec-radar-subtitle"></p>
                            </div>
                        </div>

                        <div class="rec-radar-chart-wrap">
                            <canvas id="recRadarCanvas"></canvas>
                        </div>
                    </div>

                    <div class="rec-radar-actions">
                        <button type="button" class="btn-primary" id="recRadarAddBtn" title="Adicionar aos Desejados"><i class="fa-solid fa-heart"></i> <span>Desejar</span></button>
                        <button type="button" class="btn-danger" id="recRadarIgnoreBtn" title="Rejeitar Sugestão"><i class="fa-solid fa-xmark"></i> <span>Ignorar</span></button>
                    </div>
                </div>

                <div class="rec-radar-right is-empty" id="recRadarVideoContainer"></div>
            </div>
        `
        document.body.appendChild(modal)

        const closeBtn = modal.querySelector('#btnRecRadarClose')
        if (closeBtn) {
            closeBtn.addEventListener('click', () => {
                modal.classList.add('hidden')
                const videoEl = document.getElementById('recRadarVideoContainer')
                if (videoEl) videoEl.innerHTML = ''
                modalFocusManager.restoreFocus(modal)
            })
        }
    }

    const safeRecImage = sanitizeUrl(rec.image)
    document.getElementById('recRadarTitle').innerText = rec.name
    document.getElementById('recRadarSubtitle').innerText = rec.reason || ''
    document.getElementById('recRadarBg').style.backgroundImage = safeRecImage ? `url('${safeRecImage}')` : 'none'
    document.getElementById('recRadarCover').src = safeRecImage
    const safeGenresText = rec.genres ? escapeHtml(rec.genres.slice(0, 3).join(', ')) : 'Gênero Misto'
    const modalPlatBadge = formatPlatformBadge(rec)
    const modalPlatChips = modalPlatBadge.platforms
        .map((plat, idx) => {
            const isTarget = plat === modalPlatBadge.targetPlatform
            return `<span class="rec-modal-platform-chip${isTarget ? ' is-target' : ''}">${modalPlatBadge.safePlatforms[idx]}</span>`
        })
        .join('')
    document.getElementById('recRadarMeta').innerHTML = `
        <div>
            <i class="fa-solid fa-star" style="color: #facc15;"></i> ${escapeHtml(rec.rating)}
            <span style="margin: 0 8px;">|</span>
            ${safeGenresText}
        </div>
        <div class="rec-modal-platforms" aria-label="Plataformas compatíveis">${modalPlatChips}</div>
    `

    const nextBtn = document.getElementById('recRadarNextBtnOuter')
    const prevBtn = document.getElementById('recRadarPrevBtnOuter')

    const addBtn = document.getElementById('recRadarAddBtn')
    addBtn.innerHTML = '<i class="fa-solid fa-heart"></i> <span>Desejar</span>'
    addBtn.title = `Adicionar aos Desejados (${modalPlatBadge.targetPlatform})`
    addBtn.style.background = ''
    addBtn.style.color = ''
    addBtn.style.pointerEvents = 'auto'

    addBtn.onclick = async () => {
        addBtn.innerHTML = '<i class="fa-solid fa-check"></i> <span>Salvo</span>'
        addBtn.style.background = '#10b981'
        addBtn.style.color = '#fff'
        addBtn.style.pointerEvents = 'none'

        await window.addRecToWishlist(rec.id)

        setTimeout(() => {
            if (nextBtn && nextBtn.classList.contains('is-available')) {
                nextBtn.click()
            } else {
                modal.classList.add('hidden')
                document.getElementById('recRadarVideoContainer').innerHTML = ''
                modalFocusManager.restoreFocus(modal)
            }
        }, 400)
    }

    const ignoreBtn = document.getElementById('recRadarIgnoreBtn')
    ignoreBtn.onclick = async () => {
        ignoreGame(rec.id, { genres: rec.genres, tags: rec.tags })
        const card = document.getElementById(`rec-card-${rec.id}`)
        if (card) {
            card.style.transform = 'scale(0.8)'
            card.style.opacity = '0'
            setTimeout(() => {
                card.style.display = 'none'
            }, 300)
        }
        if (nextBtn && nextBtn.classList.contains('is-available')) {
            nextBtn.click()
        } else {
            modal.classList.add('hidden')
            document.getElementById('recRadarVideoContainer').innerHTML = ''
            modalFocusManager.restoreFocus(modal)
        }
    }

    const currentCard = document.getElementById(`rec-card-${rec.id}`)

    let nextCard = currentCard ? currentCard.nextElementSibling : null
    while (nextCard && !nextCard.classList.contains('rec-card')) {
        nextCard = nextCard.nextElementSibling
    }
    if (nextCard && nextCard.id && nextCard.id.startsWith('rec-card-') && nextCard.hasAttribute('onclick')) {
        nextBtn.classList.add('is-available')
        nextBtn.onclick = () => {
            const nextId = nextCard.id.replace('rec-card-', '')
            document.getElementById('recRadarVideoContainer').innerHTML = ''
            window.openRecModal(nextId)
        }
    } else {
        nextBtn.classList.remove('is-available')
    }

    let prevCard = currentCard ? currentCard.previousElementSibling : null
    while (prevCard && !prevCard.classList.contains('rec-card')) {
        prevCard = prevCard.previousElementSibling
    }
    if (prevCard && prevCard.id && prevCard.id.startsWith('rec-card-') && prevCard.hasAttribute('onclick')) {
        prevBtn.classList.add('is-available')
        prevBtn.onclick = () => {
            const prevId = prevCard.id.replace('rec-card-', '')
            document.getElementById('recRadarVideoContainer').innerHTML = ''
            window.openRecModal(prevId)
        }
    } else {
        prevBtn.classList.remove('is-available')
    }

    modal.classList.remove('hidden')
    modalFocusManager.rememberAndFocus(modal, '#btnRecRadarClose, .close-btn')

    const dna = buildDNA(appStore.get().allGamesStats || [])
    const allLabels = Array.from(new Set([...dna.topGenres.slice(0, 5), ...(rec.genres || []).slice(0, 3)]))

    const normalizeTag = (t) => t.toLowerCase().replace(/role-playing \(rpg\)|role-playing/g, 'rpg').replace(/[^a-z]/g, '')
    const getDNAScore = (name) => {
        const search = normalizeTag(name)
        for (const key in dna.genres) {
            const dk = normalizeTag(key)
            if (dk.includes(search) || search.includes(dk)) return dna.genres[key]
        }
        return 0
    }

    const userValues = allLabels.map((l) => Math.round(getDNAScore(l) * 100))
    const gameValues = allLabels.map((l) => {
        const has = (rec.genres || []).some((g) => {
            const ng = normalizeTag(g)
            const nl = normalizeTag(l)
            return ng.includes(nl) || nl.includes(ng)
        })
        return has ? 100 : 0
    })

    const ctx = document.getElementById('recRadarCanvas').getContext('2d')
    if (window.recRadarChartInstance) window.recRadarChartInstance.destroy()

    window.recRadarChartInstance = new Chart(ctx, {
        type: 'radar',
        data: {
            labels: allLabels,
            datasets: [
                {
                    label: 'Seu DNA',
                    data: userValues,
                    backgroundColor: 'rgba(139, 92, 246, 0.4)',
                    borderColor: '#8b5cf6',
                    pointBackgroundColor: '#8b5cf6',
                    borderWidth: 2,
                },
                {
                    label: 'O Jogo',
                    data: gameValues,
                    backgroundColor: 'rgba(16, 185, 129, 0.4)',
                    borderColor: '#10b981',
                    pointBackgroundColor: '#10b981',
                    borderWidth: 2,
                },
            ],
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                r: {
                    angleLines: { color: 'rgba(255, 255, 255, 0.1)' },
                    grid: { color: 'rgba(255, 255, 255, 0.1)' },
                    pointLabels: { color: '#ccc', font: { size: 11 } },
                    ticks: { display: false, min: 0, max: 100 },
                },
            },
            plugins: {
                legend: { labels: { color: '#fff' } },
            },
        },
    })

    const videoContainer = document.getElementById('recRadarVideoContainer')
    videoContainer.classList.add('is-empty')
    videoContainer.innerHTML = `
        <i class="fa-solid fa-circle-notch fa-spin fa-2x" style="color: var(--primary);"></i>
        <span style="margin-top: 10px; color: #aaa; font-size: 0.8rem;">Buscando Gameplay...</span>
    `

    ;(async () => {
        try {
            const query = `${rec.name} gameplay no commentary`
            const response = await postProxy('/proxy/youtube', { query })
            if (response.ok) {
                const data = await response.json()
                const cleanVideoId = String(data?.videoId || '').replace(/[^a-zA-Z0-9_-]/g, '')
                if (cleanVideoId) {
                    videoContainer.classList.remove('is-empty')
                    videoContainer.innerHTML = `
                        <iframe width="100%" height="100%" style="border:none;"
                                src="https://www.youtube.com/embed/${encodeURIComponent(cleanVideoId)}?autoplay=1&mute=1&start=600&controls=0&modestbranding=1"
                                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen>
                        </iframe>
                    `
                } else {
                    throw new Error('No video ID')
                }
            } else {
                throw new Error('API failed')
            }
        } catch (e) {
            console.error('Youtube Proxy Error:', e)
            videoContainer.classList.add('is-empty')
            videoContainer.innerHTML = `
                <i class="fa-brands fa-youtube fa-3x" style="color: #444;"></i>
                <span style="margin-top: 10px; color: #666; font-size: 0.8rem;">Gameplay indisponível</span>
            `
        }
    })()
}
