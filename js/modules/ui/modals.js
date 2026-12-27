import { appStore } from '../store.js'
import { GameService, CacheService, FeedbackService } from '../../services/api.js'
import { postProxy } from '../../services/proxy.js'
import { HLTBService } from '../../services/hltbService.js'
import { parseTargetPrice } from '../../utils/priceTarget.js'
import { escapeHtml, sanitizeUrl } from '../../utils/sanitize.js'
import {
    FEEDBACK_MAX_LENGTH,
    validateFeedbackInput,
    buildFeedbackPayload,
    getFeedbackCooldownRemaining,
} from '../../utils/feedback.js'
import {
    DEFAULT_GAME_COVER_DATA_URI,
    createLatestRequestGuard,
    createModalFocusManager,
} from '../../utils/uiHelpers.js'
import { formatMoney } from './charts.js'

const detailRequestGuard = createLatestRequestGuard()
export const modalFocusManager = createModalFocusManager()

export const getBadgeClass = (status) => {
    const map = {
        Vendido: 'bg-sold',
        Jogando: 'bg-playing',
        Platinado: 'bg-plat',
        'Jogo Zerado': 'bg-plat',
        Backlog: 'bg-backlog',
        Desejado: 'bg-wishlist',
        'À venda': 'bg-sold',
    }
    return map[status] || 'bg-backlog'
}

export const showToast = (msg, type = 'success') => {
    const toastContainer = document.getElementById('toastContainer')
    if (!toastContainer) return
    const safeType = ['success', 'info', 'error', 'warning'].includes(type) ? type : 'info'
    const iconName =
        safeType === 'success' ? 'circle-check' : safeType === 'info' ? 'circle-info' : 'triangle-exclamation'
    const el = document.createElement('div')
    el.className = `toast ${safeType}`
    el.innerHTML = `<i class="fa-solid fa-${iconName}"></i> ${escapeHtml(msg)}`
    toastContainer.appendChild(el)
    setTimeout(() => {
        el.style.opacity = '0'
        setTimeout(() => el.remove(), 300)
    }, 3000)
}

export const toggleModal = (show) => {
    const modal = document.getElementById('gameModal')
    if (!modal) return
    if (show) {
        modal.classList.remove('hidden')
        modalFocusManager.rememberAndFocus(modal, '#inputGameName, .close-btn')
    } else {
        modal.classList.add('hidden')
        modalFocusManager.restoreFocus(modal)
    }
}

window.updateVideoContext = async (type, btn, videoUrl = null) => {
    const parent = btn.parentElement
    parent.querySelectorAll('.video-chip').forEach((b) => b.classList.remove('active'))
    btn.classList.add('active')

    const container = document.getElementById('videoPlayerContainer')

    if (type === 'TRAILER' && videoUrl && videoUrl !== 'null' && videoUrl !== 'undefined') {
        const safeVideoUrl = escapeHtml(sanitizeUrl(videoUrl))
        if (!safeVideoUrl) {
            container.innerHTML = '<div style="padding:20px; text-align:center; color:#888;">URL de vídeo inválida.</div>'
            return
        }
        container.innerHTML = `
            <div class="video-wrapper">
                <video controls autoplay name="media" style="width:100%; height:100%; border-radius:12px;">
                    <source src="${safeVideoUrl}" type="video/mp4">
                    Seu navegador não suporta a tag de vídeo.
                </video>
            </div>`
    } else {
        const gameName = document.getElementById('detailTitle').innerText
        const platformName = document.getElementById('detailPlatform').innerText
        const cleanName = gameName.replace(/[^a-zA-Z0-9\s]/g, '')
        const query = `${cleanName} ${platformName} ${type}`

        container.innerHTML = `
            <div style="width:100%; height:100%; display:flex; justify-content:center; align-items:center;">
                <i class="fa-solid fa-circle-notch fa-spin fa-3x" style="color:#aaa;"></i>
            </div>
        `

        try {
            const response = await postProxy('/proxy/youtube', { query })
            if (!response.ok) throw new Error('Proxy error')
            const data = await response.json()

            const cleanVideoId = String(data?.videoId || '').replace(/[^a-zA-Z0-9_-]/g, '')
            if (cleanVideoId) {
                container.innerHTML = `
                    <div style="aspect-ratio: 16/9; width: 100%; border-radius: 12px; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,0.5);">
                        <iframe
                            width="100%"
                            height="100%"
                            src="https://www.youtube.com/embed/${encodeURIComponent(cleanVideoId)}?autoplay=1&controls=1&modestbranding=1"
                            title="YouTube video player"
                            frameborder="0"
                            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                            allowfullscreen
                            style="background: #000;"
                        ></iframe>
                    </div>
                `
            } else {
                throw new Error('Video not found')
            }
        } catch (e) {
            console.error('Youtube Proxy Error:', e)
            const encodedQuery = encodeURIComponent(query)
            const safeTypeUpper = escapeHtml(String(type || '').toUpperCase())
            container.innerHTML = `
                <div class="video-placeholder" id="ytFallbackPlaceholder">
                    <div class="placeholder-content">
                        <i class="fa-brands fa-youtube fa-4x" style="color: #ff0000; margin-bottom: 15px; filter: drop-shadow(0 0 20px rgba(255,0,0,0.4));"></i>
                        <h3 style="color:white; font-family:var(--font-num); margin-bottom:5px">ASSISTIR ${safeTypeUpper}</h3>
                        <p style="color:#aaa; font-size:0.9rem; text-transform:uppercase;">Falha na API. Clique para abrir no Youtube.</p>
                        <span class="btn-small" style="margin-top:15px; display:inline-block; pointer-events:none; border-color:rgba(255,255,255,0.2);">ABRIR NO YOUTUBE <i class="fa-solid fa-external-link-alt"></i></span>
                    </div>
                </div>`
            const placeholderEl = container.querySelector('#ytFallbackPlaceholder')
            if (placeholderEl) {
                placeholderEl.addEventListener('click', () => {
                    window.open(`https://www.youtube.com/results?search_query=${encodedQuery}`, '_blank', 'noopener,noreferrer')
                })
            }
        }
    }
}

window.closeGameDetailModal = () => {
    detailRequestGuard.invalidate()
    const modal = document.getElementById('gameDetailModal')
    if (modal) {
        modal.classList.add('hidden')
        modalFocusManager.restoreFocus(modal)
    }

    const container = document.getElementById('videoPlayerContainer')
    if (container) container.innerHTML = ''

    const area = document.getElementById('detailVideoArea')
    if (area) area.innerHTML = ''
}

export const openGameDetails = async (game, isShared) => {
    const modal = document.getElementById('gameDetailModal')
    if (!modal) return
    const reqToken = detailRequestGuard.next()
    document.getElementById('detailTitle').innerText = game.title.toUpperCase()
    document.getElementById('detailHero').style.backgroundImage = `url('${game.image_url || DEFAULT_GAME_COVER_DATA_URI}')`
    document.getElementById('detailPlatform').innerText = game.platform
    const badge = document.getElementById('detailStatusBadge')
    badge.innerText = game.status
    badge.className = `badge ${getBadgeClass(game.status)}`

    const priceEl = document.getElementById('detailPrice')
    const priceLabel = document.getElementById('detailPriceLabel')
    if (game.status === 'Desejado') {
        priceLabel.innerText = 'PREÇO ALVO'
        priceEl.style.color = 'var(--text-muted)'
        if (isShared) {
            priceEl.innerText = '---'
        } else {
            const targetPrice = Number(game.price_paid) || 0
            const displayPrice = formatMoney(targetPrice)
            priceEl.innerHTML = `<span id="btnEditTargetPrice" data-game-id="${escapeHtml(game.id)}" style="cursor:pointer; display:inline-flex; align-items:center; gap:8px;" title="Editar Preço Alvo">
                ${escapeHtml(displayPrice)} <i class="fa-solid fa-pen" style="font-size:0.8rem; color:var(--primary); opacity:0.7;"></i>
            </span>`
            const editPriceBtn = priceEl.querySelector('#btnEditTargetPrice')
            if (editPriceBtn) {
                editPriceBtn.addEventListener('click', () => editTargetPrice(game.id, targetPrice))
            }
            if (game.latest_deal) {
                const dealInfo = document.createElement('div')
                dealInfo.innerHTML = `<br><span style="color:var(--primary); font-weight:bold; font-size:1.2rem">OFERTA: ${formatMoney(game.latest_deal.price)}</span>`
                priceEl.appendChild(dealInfo)
            }
        }
    } else {
        if (game.status === 'À venda') {
            priceLabel.innerText = 'VALOR DE VENDA'
            priceEl.style.color = 'var(--success)'
        } else {
            priceLabel.innerText = 'VALOR PAGO'
            priceEl.style.color = 'var(--success)'
        }

        if (isShared && game.status !== 'À venda') {
            priceEl.innerText = '---'
        } else {
            const valor = game.status === 'À venda' || game.status === 'Vendido' ? game.price_sold : game.price_paid
            priceEl.innerText = formatMoney(valor || 0)
        }
    }

    const statsContainer = modal.querySelector('.modal-content > div > div:nth-child(2)')
    let tagsContainer = document.getElementById('detailTagsContainer')
    if (!tagsContainer && statsContainer) {
        tagsContainer = document.createElement('div')
        tagsContainer.id = 'detailTagsContainer'
        tagsContainer.style.marginTop = '15px'
        statsContainer.appendChild(tagsContainer)
    }
    if (tagsContainer) {
        tagsContainer.innerHTML = ''
        if (game.tags && Array.isArray(game.tags) && game.tags.length > 0) {
            const headerDiv = document.createElement('div')
            headerDiv.style.cssText = 'display:flex; justify-content:space-between; align-items:center; margin-bottom:5px'
            tagsContainer.appendChild(headerDiv)

            const list = document.createElement('div')
            list.className = 'detail-tags-list'
            list.style.display = 'flex'
            list.style.flexWrap = 'wrap'
            list.style.gap = '8px'

            const hltbList = document.createElement('div')
            hltbList.style.display = 'flex'
            hltbList.style.flexWrap = 'wrap'
            hltbList.style.gap = '8px'
            hltbList.style.marginTop = '15px'
            hltbList.style.borderTop = '1px solid rgba(255,255,255,0.05)'
            hltbList.style.paddingTop = '15px'

            game.tags.forEach((tag) => {
                if (tag.startsWith('Time:')) return

                const tagSpan = document.createElement('span')
                tagSpan.className = 'detail-tag'
                tagSpan.style.cssText =
                    'padding: 4px 10px; border-radius: 6px; font-size: 0.8rem; border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.03); display: flex; align-items: center;'

                const lowTag = tag.toLowerCase()
                if (lowTag.startsWith('hltb:main:')) {
                    const hours = escapeHtml(`${tag.slice('hltb:main:'.length).replace(/h$/i, '').trim()}h`)
                    tagSpan.innerHTML = `<i class="fa-solid fa-clock" style="color:#a78bfa; margin-right:6px;"></i> História: <strong>${hours}</strong>`
                    tagSpan.style.background = 'rgba(167, 139, 250, 0.1)'
                    tagSpan.style.borderColor = 'rgba(167, 139, 250, 0.3)'
                    hltbList.appendChild(tagSpan)
                } else if (lowTag.startsWith('hltb:extras:') || lowTag.startsWith('hltb:extra:')) {
                    const prefixLen = lowTag.startsWith('hltb:extras:') ? 'hltb:extras:'.length : 'hltb:extra:'.length
                    const hours = escapeHtml(`${tag.slice(prefixLen).replace(/h$/i, '').trim()}h`)
                    tagSpan.innerHTML = `<i class="fa-solid fa-layer-group" style="color:#0ea5e9; margin-right:6px;"></i> +Extras: <strong>${hours}</strong>`
                    tagSpan.style.background = 'rgba(14, 165, 233, 0.1)'
                    tagSpan.style.borderColor = 'rgba(14, 165, 233, 0.3)'
                    hltbList.appendChild(tagSpan)
                } else if (lowTag.startsWith('hltb:100:') || lowTag.startsWith('hltb:comp:')) {
                    const prefixLen = lowTag.startsWith('hltb:100:') ? 'hltb:100:'.length : 'hltb:comp:'.length
                    const hours = escapeHtml(`${tag.slice(prefixLen).replace(/h$/i, '').trim()}h`)
                    tagSpan.innerHTML = `<i class="fa-solid fa-trophy" style="color:#eab308; margin-right:6px;"></i> 100%: <strong>${hours}</strong>`
                    tagSpan.style.background = 'rgba(234, 179, 8, 0.1)'
                    tagSpan.style.borderColor = 'rgba(234, 179, 8, 0.3)'
                    hltbList.appendChild(tagSpan)
                } else if (lowTag.startsWith('hltb:')) {
                    return
                } else if (tag.startsWith('Genre:')) {
                    tagSpan.textContent = tag.replace('Genre:', '')
                    tagSpan.style.background = 'rgba(255,255,255,0.08)'
                    tagSpan.style.color = '#fff'
                    list.appendChild(tagSpan)
                } else if (tag.startsWith('Sub:')) {
                    tagSpan.textContent = tag.replace('Sub:', '')
                    tagSpan.style.color = '#999'
                    tagSpan.style.borderStyle = 'dashed'
                    list.appendChild(tagSpan)
                } else {
                    tagSpan.textContent = tag
                    list.appendChild(tagSpan)
                }
            })

            tagsContainer.appendChild(list)
            if (hltbList.children.length > 0) {
                tagsContainer.appendChild(hltbList)
            }

            const btnEditHLTB = document.createElement('button')
            btnEditHLTB.innerHTML = '<i class="fa-solid fa-pen"></i> Editar HLTB'
            btnEditHLTB.className = 'btn-small'
            btnEditHLTB.style.cssText =
                'width: 100%; margin-top: 20px; font-size: 0.85rem; padding: 10px; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); color: #fff; cursor: pointer; border-radius: 8px; transition: 0.2s; font-weight: bold;'
            btnEditHLTB.onmouseover = () => {
                btnEditHLTB.style.background = 'rgba(255,255,255,0.1)'
            }
            btnEditHLTB.onmouseout = () => {
                btnEditHLTB.style.background = 'rgba(255,255,255,0.05)'
            }
            if (isShared) btnEditHLTB.style.display = 'none'
            btnEditHLTB.onclick = () => editHLTBForGame(game)

            tagsContainer.appendChild(btnEditHLTB)
        }
    }

    const videoArea = document.getElementById('detailVideoArea')
    if (videoArea) {
        videoArea.innerHTML = `
            <div class="detail-video-skeleton" aria-hidden="true">
                <div class="skeleton-bar is-title"></div>
                <div class="detail-video-skeleton-chips">
                    <div class="skeleton-pill"></div>
                    <div class="skeleton-pill"></div>
                    <div class="skeleton-pill"></div>
                </div>
                <div class="skeleton-video-box"></div>
            </div>
        `
    }

    const btnEdit = document.getElementById('btnEditFromDetail')
    if (isShared) {
        btnEdit.classList.add('hidden')
    } else {
        btnEdit.classList.remove('hidden')
        btnEdit.onclick = () => {
            window.editGame(game.id)
            const editModal = document.getElementById('gameModal')
            if (editModal) editModal.style.zIndex = '3600'
        }
    }

    modal.classList.remove('hidden')
    modalFocusManager.rememberAndFocus(modal, '#gameDetailModal .close-btn, .close-btn')

    const descEl = document.getElementById('detailDesc')
    const mcEl = document.getElementById('detailMetacritic')
    const linkEl = document.getElementById('detailLink')
    descEl.innerHTML = `
        <div class="detail-desc-skeleton" aria-busy="true" aria-label="Carregando detalhes do jogo">
            <span class="skeleton-bar is-full"></span>
            <span class="skeleton-bar is-wide"></span>
            <span class="skeleton-bar is-medium"></span>
        </div>
    `

    const details = await GameService.getGameDetails(game.title)
    if (!detailRequestGuard.isLatest(reqToken) || modal.classList.contains('hidden')) return

    if (details) {
        descEl.innerText = details.description_ptbr || details.description_raw || 'Sem descrição.'

        if (!details.description_ptbr && details.description_raw) {
            GameService.translateText(details.description_raw).then((txt) => {
                if (!detailRequestGuard.isLatest(reqToken)) return
                if (descEl.innerText === details.description_raw) descEl.innerText = txt
                details.description_ptbr = txt
                const cacheKey = `details_v17_${game.title.toLowerCase().replace(/\s/g, '')}`
                CacheService.set(cacheKey, details, 1440)
            })
        }
        mcEl.innerText = details.metacritic ? `MC: ${details.metacritic}` : 'MC: N/A'
        mcEl.style.display = 'inline-block'
        const safeWebsite = sanitizeUrl(details.website)
        if (safeWebsite) {
            linkEl.href = safeWebsite
            linkEl.classList.remove('hidden')
        } else {
            linkEl.classList.add('hidden')
        }

        if (videoArea) {
            const rawTrailerUrl = details.trailers && details.trailers.length > 0 ? details.trailers[0]?.data?.['480'] : null
            const safeTrailerUrl = sanitizeUrl(rawTrailerUrl)
            const hasTrailer = Boolean(safeTrailerUrl)
            videoArea.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:15px;">
                    <h4 style="color: white; font-family: var(--font-num); font-size: 0.9rem; margin:0;"><i class="fa-brands fa-youtube" style="color: #ff0000; margin-right: 8px;"></i> MEDIA CENTER</h4>
                </div>
                <div class="video-controls">
                    <button class="video-chip ${hasTrailer ? 'active' : ''}" data-video-type="TRAILER">TRAILER</button>
                    <button class="video-chip ${!hasTrailer ? 'active' : ''}" data-video-type="Gameplay">GAMEPLAY</button>
                    <button class="video-chip" data-video-type="Review">ANÁLISE</button>
                    <button class="video-chip" data-video-type="Soundtrack">SOUNDTRACK</button>
                </div>
                <div id="videoPlayerContainer">
                    <div class="video-wrapper">
                        <iframe id="videoFrame" src="${hasTrailer ? escapeHtml(safeTrailerUrl) : 'about:blank'}" frameborder="0" allowfullscreen></iframe>
                    </div>
                </div>
            `

            videoArea.querySelectorAll('.video-chip').forEach((chipBtn) => {
                chipBtn.addEventListener('click', () => {
                    const vType = chipBtn.dataset.videoType
                    window.updateVideoContext(vType, chipBtn, vType === 'TRAILER' ? safeTrailerUrl : 'QUERY')
                })
            })

            if (!hasTrailer) {
                window.updateVideoContext('Gameplay', videoArea.querySelector('button:nth-child(2)'), null)
            }
        }
    } else {
        descEl.innerHTML =
            '<span>Detalhes extras temporariamente indisponíveis. Os dados da sua coleção permanecem intactos no painel ao lado.</span>'
        if (videoArea) {
            videoArea.innerHTML = `
                <div class="detail-offline-card">
                    <i class="fa-solid fa-film"></i>
                    <strong>Media Center indisponível no momento</strong>
                    <p>Trailers e sinopse estendida dependem do proxy RAWG/YouTube ativo.</p>
                </div>
            `
        }
        mcEl.style.display = 'none'
        linkEl.classList.add('hidden')
    }
}

export const selectHLTBCandidate = async (gameId, main, extras, comp) => {
    const selectionModal = document.getElementById('hltbSelectionModal')
    if (selectionModal) selectionModal.classList.add('hidden')

    try {
        showToast('Salvando novos tempos...', 'info')

        const state = appStore.get()
        let game = state.games.find((g) => g.id === gameId)
        if (!game) game = state.allGamesStats.find((g) => g.id === gameId)

        if (!game) {
            showToast('Erro: Jogo não encontrado na memória.', 'error')
            return
        }

        const hltbTags = [`hltb:main:${main}h`, `hltb:extras:${extras}h`, `hltb:100:${comp}h`]

        const oldTags = (game.tags || []).filter((t) => !t.toLowerCase().startsWith('hltb:') && !t.startsWith('Time:'))
        const newTags = [...oldTags, ...hltbTags]

        await GameService.updateGame(gameId, { tags: newTags })
        showToast('HLTB Atualizado com sucesso!', 'success')

        game.tags = newTags
        const sIdx = state.allGamesStats.findIndex((g) => g.id === gameId)
        if (sIdx !== -1) state.allGamesStats[sIdx].tags = newTags

        appStore.setState({ games: state.games, allGamesStats: state.allGamesStats })
        openGameDetails(game, false)
    } catch (e) {
        console.error('HLTB Update Error:', e)
        showToast('Erro ao salvar novos tempos', 'error')
    }
}

export const editHLTBForGame = async (game) => {
    let promptModal = document.getElementById('hltbPromptModal')
    if (!promptModal) {
        promptModal = document.createElement('div')
        promptModal.id = 'hltbPromptModal'
        promptModal.className = 'modal-overlay modal-bottom-sheet hidden'
        promptModal.setAttribute('role', 'dialog')
        promptModal.setAttribute('aria-modal', 'true')
        promptModal.setAttribute('aria-label', 'Editar HLTB')
        promptModal.style.zIndex = '4005'
        document.body.appendChild(promptModal)
    }

    const defaultName = game.title || game.name || ''

    promptModal.innerHTML = `
        <div class="modal-content glass-panel" style="max-width: 400px; padding: 25px; text-align: center;">
            <h3 style="margin-top:0; color:var(--primary); font-family:var(--font-display);">Editar HLTB</h3>
            <p style="color:#aaa; font-size:0.9rem; margin-bottom: 20px;">Digite o nome exato do jogo para buscar os tempos no HowLongToBeat:</p>
            <input type="text" id="hltbSearchInput" class="search-input" style="width: 100%; margin-bottom: 20px; box-sizing: border-box;" />
            <div style="display: flex; gap: 10px; justify-content: center;">
                <button class="btn-secondary" onclick="document.getElementById('hltbPromptModal').classList.add('hidden')">CANCELAR</button>
                <button class="btn-primary" id="btnHltbSearchSubmit">BUSCAR</button>
            </div>
        </div>
    `

    promptModal.classList.remove('hidden')
    const inputEl = document.getElementById('hltbSearchInput')
    inputEl.value = defaultName
    inputEl.focus()
    inputEl.select()

    const doSearch = async () => {
        const userInput = inputEl.value
        promptModal.classList.add('hidden')
        if (!userInput || userInput.trim() === '') return

        showToast(`Buscando alternativas para "${userInput}"...`, 'info')

        try {
            const candidates = await HLTBService.searchRaw(userInput)

            if (!candidates || candidates.length === 0) {
                promptModal.innerHTML = `
                    <div class="modal-content glass-panel" style="max-width: 450px; padding: 25px; text-align: center;">
                        <h3 style="margin-top:0; color:#eab308; font-family:var(--font-display);">Busca Não Encontrou Resultados</h3>
                        <p style="color:#aaa; font-size:0.9rem; margin-bottom: 20px;">
                            Não encontramos "${escapeHtml(userInput)}" no HLTB.<br>A API pode estar instável ou o nome é diferente.
                        </p>
                        <div style="background: rgba(255,255,255,0.05); padding: 15px; border-radius: 8px; text-align: left; margin-bottom: 20px;">
                            <h4 style="margin-top:0; color:#fff; font-size: 0.95rem;">Inserir Manualmente (Horas)</h4>
                            <div style="display:flex; gap:10px; margin-top: 10px;">
                                <div style="flex:1;">
                                    <label style="font-size:0.75rem; color:#888;">História</label>
                                    <input type="number" id="hltbManMain" class="search-input" style="width:100%; padding:8px; box-sizing: border-box;" min="0" value="0">
                                </div>
                                <div style="flex:1;">
                                    <label style="font-size:0.75rem; color:#888;">+ Extras</label>
                                    <input type="number" id="hltbManExtra" class="search-input" style="width:100%; padding:8px; box-sizing: border-box;" min="0" value="0">
                                </div>
                                <div style="flex:1;">
                                    <label style="font-size:0.75rem; color:#888;">100%</label>
                                    <input type="number" id="hltbManComp" class="search-input" style="width:100%; padding:8px; box-sizing: border-box;" min="0" value="0">
                                </div>
                            </div>
                        </div>
                        <div style="display: flex; gap: 10px; justify-content: center;">
                            <button class="btn-secondary" onclick="document.getElementById('hltbPromptModal').classList.add('hidden')">CANCELAR</button>
                            <button class="btn-primary" id="btnHltbManualSubmit">SALVAR HORAS</button>
                        </div>
                    </div>
                `
                promptModal.classList.remove('hidden')

                document.getElementById('btnHltbManualSubmit').onclick = () => {
                    const m = parseInt(document.getElementById('hltbManMain').value, 10) || 0
                    const e = parseInt(document.getElementById('hltbManExtra').value, 10) || 0
                    const c = parseInt(document.getElementById('hltbManComp').value, 10) || 0
                    selectHLTBCandidate(game.id, m, e, c)
                    promptModal.classList.add('hidden')
                }
                return
            }

            let selectionModal = document.getElementById('hltbSelectionModal')
            if (!selectionModal) {
                selectionModal = document.createElement('div')
                selectionModal.id = 'hltbSelectionModal'
                selectionModal.className = 'modal-overlay hidden'
                selectionModal.setAttribute('role', 'dialog')
                selectionModal.setAttribute('aria-modal', 'true')
                selectionModal.style.zIndex = '4000'
                document.body.appendChild(selectionModal)
            }

            let html = `
                <div class="modal-content glass-panel" style="max-width: 800px; padding: 25px; max-height: 80vh; overflow-y: auto;">
                    <h3 style="margin-top:0; color:var(--primary); font-family:var(--font-display);">Resultados da Busca (HLTB)</h3>
                    <p style="color:#aaa; font-size:0.9rem; margin-bottom: 20px;">Clique no jogo correto para aplicar as horas à sua coleção.</p>
                    <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 15px;">
            `

            candidates.forEach((cand) => {
                const mainH = Math.round(cand.comp_main / 3600) || 0
                const extraH = Math.round(cand.comp_plus / 3600) || 0
                const compH = Math.round(cand.comp_100 / 3600) || 0

                let imageUrl = cand.game_image || ''
                if (imageUrl && !imageUrl.startsWith('http')) imageUrl = `https://howlongtobeat.com/games/${imageUrl}`
                const safeCandImg = escapeHtml(sanitizeUrl(imageUrl))
                const safeCandName = escapeHtml(cand.game_name || '')

                html += `
                    <div class="hltb-candidate-card" style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.1); border-radius: 8px; padding: 10px; cursor: pointer; transition: 0.2s;"
                         data-game-id="${escapeHtml(game.id)}" data-main-h="${mainH}" data-extra-h="${extraH}" data-comp-h="${compH}"
                         onmouseover="this.style.background='rgba(255,255,255,0.1)'; this.style.borderColor='var(--primary)';"
                         onmouseout="this.style.background='rgba(255,255,255,0.03)'; this.style.borderColor='rgba(255,255,255,0.1)';">
                        <div style="height: 120px; background: ${safeCandImg ? `url('${safeCandImg}') center/cover` : '#111'}; border-radius: 6px; margin-bottom: 10px;"></div>
                        <strong style="font-size:0.9rem; display:block; margin-bottom:10px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" title="${safeCandName}">${safeCandName}</strong>
                        <div style="display:flex; flex-direction:column; gap:4px;">
                            <span style="font-size:0.75rem; color:#a78bfa;"><i class="fa-solid fa-clock"></i> Hist: ${mainH}h</span>
                            <span style="font-size:0.75rem; color:#0ea5e9;"><i class="fa-solid fa-layer-group"></i> +Ext: ${extraH}h</span>
                            <span style="font-size:0.75rem; color:#eab308;"><i class="fa-solid fa-trophy"></i> 100%: ${compH}h</span>
                        </div>
                    </div>
                `
            })

            html += `
                    </div>
                    <div style="margin-top: 20px; text-align: right;">
                        <button class="btn-secondary" onclick="document.getElementById('hltbSelectionModal').classList.add('hidden')">CANCELAR</button>
                    </div>
                </div>
            `

            selectionModal.innerHTML = html
            selectionModal.querySelectorAll('.hltb-candidate-card').forEach((card) => {
                card.addEventListener('click', () => {
                    selectHLTBCandidate(
                        card.dataset.gameId,
                        Number(card.dataset.mainH) || 0,
                        Number(card.dataset.extraH) || 0,
                        Number(card.dataset.compH) || 0
                    )
                })
            })
            selectionModal.classList.remove('hidden')
        } catch (e) {
            console.error('HLTB Search Error:', e)
            showToast('Erro ao buscar alternativas no HLTB', 'error')
        }
    }

    document.getElementById('btnHltbSearchSubmit').onclick = doSearch
    inputEl.onkeydown = (e) => {
        if (e.key === 'Enter') doSearch()
    }
}

export const editTargetPrice = async (gameId, currentPrice) => {
    let promptModal = document.getElementById('targetPricePromptModal')
    if (!promptModal) {
        promptModal = document.createElement('div')
        promptModal.id = 'targetPricePromptModal'
        promptModal.className = 'modal-overlay modal-bottom-sheet hidden'
        promptModal.setAttribute('role', 'dialog')
        promptModal.setAttribute('aria-modal', 'true')
        promptModal.setAttribute('aria-label', 'Editar Preço Alvo')
        promptModal.style.zIndex = '4010'
        document.body.appendChild(promptModal)
    }

    const initialVal = Number(currentPrice) > 0 ? String(currentPrice) : ''

    promptModal.innerHTML = `
        <div class="modal-content glass-panel" style="max-width: 400px; padding: 25px; text-align: center;">
            <h3 style="margin-top:0; color:var(--primary); font-family:var(--font-display);">Editar Preço Alvo</h3>
            <p style="color:#aaa; font-size:0.9rem; margin-bottom: 20px;">Qual o valor alvo desejado (R$)?</p>
            <input type="text" inputmode="decimal" id="targetPriceInput" value="${initialVal}" placeholder="Ex: 189,90" class="search-input" style="width: 100%; margin-bottom: 20px; box-sizing: border-box;" />
            <div style="display: flex; gap: 10px; justify-content: center;">
                <button type="button" class="btn-secondary" id="btnTargetPriceCancel">CANCELAR</button>
                <button type="button" class="btn-primary" id="btnTargetPriceSave">SALVAR</button>
            </div>
        </div>
    `

    promptModal.classList.remove('hidden')
    const inputEl = document.getElementById('targetPriceInput')
    const btnCancel = document.getElementById('btnTargetPriceCancel')
    const btnSave = document.getElementById('btnTargetPriceSave')
    inputEl.focus()
    inputEl.select()

    const closePrompt = () => {
        promptModal.classList.add('hidden')
    }

    const savePrice = async () => {
        const parsed = parseTargetPrice(inputEl.value)
        if (!parsed.valid) {
            showToast(parsed.error, 'error')
            inputEl.focus()
            return
        }

        btnSave.disabled = true
        btnSave.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>'

        try {
            await GameService.updateGame(gameId, { price_paid: parsed.value })

            const state = appStore.get()
            const targetId = String(gameId)
            const gIdx = (state.games || []).findIndex((g) => String(g.id) === targetId)
            const sIdx = (state.allGamesStats || []).findIndex((g) => String(g.id) === targetId)
            if (gIdx !== -1) state.games[gIdx].price_paid = parsed.value
            if (sIdx !== -1) state.allGamesStats[sIdx].price_paid = parsed.value

            const updatedGame =
                (gIdx !== -1 ? state.games[gIdx] : null) || (sIdx !== -1 ? state.allGamesStats[sIdx] : null)

            appStore.setState({ games: state.games, allGamesStats: state.allGamesStats })
            closePrompt()

            if (updatedGame) {
                openGameDetails(updatedGame, false)
            }
            showToast('Preço alvo atualizado!', 'success')
        } catch (e) {
            console.error(e)
            showToast('Erro ao atualizar preço alvo.', 'error')
            btnSave.disabled = false
            btnSave.textContent = 'SALVAR'
        }
    }

    btnCancel.onclick = closePrompt
    btnSave.onclick = savePrice
    inputEl.onkeydown = (e) => {
        if (e.key === 'Enter') savePrice()
        if (e.key === 'Escape') closePrompt()
    }
}

let lastFeedbackSentAt = 0

export const openFeedbackModal = () => {
    const state = appStore.get()
    if (!state.user) {
        showToast('Faça login para enviar feedback.', 'error')
        return
    }

    let modal = document.getElementById('feedbackModal')
    if (!modal) {
        modal = document.createElement('div')
        modal.id = 'feedbackModal'
        modal.className = 'modal-overlay modal-bottom-sheet hidden'
        modal.setAttribute('role', 'dialog')
        modal.setAttribute('aria-modal', 'true')
        modal.setAttribute('aria-label', 'Enviar Feedback')
        modal.style.zIndex = '4020'
        modal.innerHTML = `
            <div class="modal-content glass-panel feedback-modal-content">
                <div class="feedback-modal-header">
                    <h3><i class="fa-solid fa-comment-dots"></i> Enviar Feedback</h3>
                    <button type="button" id="btnFeedbackClose" class="close-btn" aria-label="Fechar">&times;</button>
                </div>
                <p class="feedback-modal-subtitle">Encontrou um bug ou tem uma ideia para o GameVault? Conte para nós.</p>
                <div class="feedback-field">
                    <label for="feedbackCategory">Categoria</label>
                    <select id="feedbackCategory" class="search-input">
                        <option value="bug">Bug / Erro</option>
                        <option value="sugestao">Sugestão de Melhoria</option>
                        <option value="outro">Outro</option>
                    </select>
                </div>
                <div class="feedback-field">
                    <div class="feedback-label-row">
                        <label for="feedbackMessage">Mensagem</label>
                        <span id="feedbackCharCount" class="feedback-counter">0 / ${FEEDBACK_MAX_LENGTH}</span>
                    </div>
                    <textarea id="feedbackMessage" class="search-input feedback-textarea" maxlength="${FEEDBACK_MAX_LENGTH}" rows="5" placeholder="Descreva o problema ou sugestão com detalhes..."></textarea>
                </div>
                <div class="feedback-actions">
                    <button type="button" class="btn-secondary" id="btnFeedbackCancel">CANCELAR</button>
                    <button type="button" class="btn-primary" id="btnFeedbackSubmit">ENVIAR</button>
                </div>
            </div>
        `
        document.body.appendChild(modal)

        const categoryEl = modal.querySelector('#feedbackCategory')
        const messageEl = modal.querySelector('#feedbackMessage')
        const counterEl = modal.querySelector('#feedbackCharCount')
        const btnClose = modal.querySelector('#btnFeedbackClose')
        const btnCancel = modal.querySelector('#btnFeedbackCancel')
        const btnSubmit = modal.querySelector('#btnFeedbackSubmit')

        const closeModal = () => {
            modal.classList.add('hidden')
            modalFocusManager.restoreFocus(modal)
        }

        const updateCounter = () => {
            const len = (messageEl.value || '').length
            counterEl.textContent = `${len} / ${FEEDBACK_MAX_LENGTH}`
        }

        messageEl.addEventListener('input', updateCounter)
        btnClose.addEventListener('click', closeModal)
        btnCancel.addEventListener('click', closeModal)
        modal.addEventListener('click', (event) => {
            if (event.target === modal) closeModal()
        })

        btnSubmit.addEventListener('click', async () => {
            const current = appStore.get()
            if (!current.user) {
                showToast('Faça login para enviar feedback.', 'error')
                return
            }

            const remainingMs = getFeedbackCooldownRemaining(lastFeedbackSentAt)
            if (remainingMs > 0) {
                const secs = Math.ceil(remainingMs / 1000)
                showToast(`Aguarde ${secs}s antes de enviar outro feedback.`, 'warning')
                return
            }

            const validation = validateFeedbackInput({
                category: categoryEl.value,
                message: messageEl.value,
            })
            if (!validation.valid) {
                showToast(validation.error, 'error')
                messageEl.focus()
                return
            }

            btnSubmit.disabled = true
            btnSubmit.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>'

            try {
                const nickname =
                    current.userProfile?.nickname ||
                    current.sharedProfileName ||
                    current.user?.user_metadata?.nickname ||
                    ''
                const payload = buildFeedbackPayload({
                    userId: current.user.id,
                    userNickname: nickname,
                    category: validation.category,
                    message: validation.message,
                    pageContext: `${window.location.pathname || '/'}?tab=${current.filter || 'collection'}`,
                    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
                })

                await FeedbackService.submitFeedback(payload)
                lastFeedbackSentAt = Date.now()
                messageEl.value = ''
                categoryEl.value = 'bug'
                updateCounter()
                closeModal()
                showToast('Obrigado! Seu feedback foi enviado com sucesso.', 'success')
            } catch (err) {
                console.error('Erro ao submeter feedback:', err)
                showToast('Não foi possível enviar o feedback agora. Tente novamente.', 'error')
            } finally {
                btnSubmit.disabled = false
                btnSubmit.textContent = 'ENVIAR'
            }
        })
    }

    const messageEl = modal.querySelector('#feedbackMessage')
    const counterEl = modal.querySelector('#feedbackCharCount')
    if (messageEl && counterEl) {
        counterEl.textContent = `${(messageEl.value || '').length} / ${FEEDBACK_MAX_LENGTH}`
    }

    modal.classList.remove('hidden')
    modalFocusManager.rememberAndFocus(modal, '#feedbackMessage, .close-btn')
}

window.editHLTBForGame = editHLTBForGame
window.selectHLTBCandidate = selectHLTBCandidate
window.editTargetPrice = editTargetPrice
window.openFeedbackModal = openFeedbackModal
