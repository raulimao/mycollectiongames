/**
 * Game TV — Facade Público (`window.gameTV`)
 * Orquestra os submódulos em `js/modules/tv/{state,audio,playerEngine,discovery}.js`,
 * preservando compatibilidade total com `main.js`, `ui.js` e a suíte E2E.
 */

import { appStore } from './store.js'
import { Config } from '../config.js'
import { GameService } from '../services/api.js'
import { escapeHtml, sanitizeUrl } from '../utils/sanitize.js'
import { TV_CHANNELS, computeTickerDurationSeconds } from '../utils/tvHelpers.js'
import { parseCardHLTBAndVisibleTags } from '../utils/hltbStats.js'
import { PINNED_CDN_URLS, loadScriptOnce } from '../utils/lazyLoader.js'
import { openGameDetails, showToast } from './ui.js'
import {
    MAX_RECENT_GAMES_MEMORY,
    SCOPE_META,
    tvState,
    registerTimeout,
    registerInterval,
    clearNamedTimer,
    clearAllTimers,
    recordHistoryEntry,
    goHistoryBack,
    jumpToHistoryIndex,
    getHistoryItems,
    resetSessionOnClose,
} from './tv/state.js'
import { suspendAudio, playStaticNoise, playBumperChord, pickNextLofiTrack } from './tv/audio.js'
import {
    ensureYouTubeAPI,
    destroyYouTubePlayer,
    getFilteredPool,
    refreshEPGSchedule,
    buildLiveTickerMessages,
    pickRandomGameWithVideo,
    triggerPrefetch,
    applyMuteStateToActivePlayer,
    setPausedState,
    mountArtworkYouTubeAudio,
    mountNormalYouTubePlayer,
} from './tv/playerEngine.js'
import {
    fetchDiscoveryPool,
    addDiscoveryGameToWishlist,
    dismissDiscoveryGame,
    clearTVDiscoveryCache,
} from './tv/discovery.js'

export { fetchDiscoveryPool, addDiscoveryGameToWishlist, dismissDiscoveryGame, clearTVDiscoveryCache }

const CHANNEL_META = TV_CHANNELS
let globalListenersAttached = false

const cleanupTVRuntime = () => {
    destroyYouTubePlayer()
    clearAllTimers()
}

const flashActionFeedback = (iconClass) => {
    const tvBox = tvState.tvBox
    if (!tvBox || !tvBox.body) return
    const badge = tvBox.body.querySelector('#tvActionFeedback')
    if (!badge) return
    badge.innerHTML = `<i class="${iconClass}"></i>`
    badge.style.opacity = '1'
    badge.style.transform = 'translate(-50%, -50%) scale(1.1)'
    registerTimeout(
        () => {
            if (badge) {
                badge.style.opacity = '0'
                badge.style.transform = 'translate(-50%, -50%) scale(0.85)'
            }
        },
        450,
        'actionFeedbackTimeout',
    )
}

const syncBottomNavGameTVState = (isOpen) => {
    const btn = document.querySelector('#mobileBottomNav [data-mobile-action="gametv"]')
    if (btn) btn.classList.toggle('active', Boolean(isOpen))
}

const syncFullscreenUI = () => {
    const tvBox = tvState.tvBox
    const mobileModal = document.getElementById('mobileGameTVModal')
    if (mobileModal) {
        mobileModal.classList.toggle('is-player-maximized', tvState.isPlayerMaximized)
    }
    const desktopContainer = tvBox?.body?.querySelector('.tv-container')
    if (desktopContainer) {
        desktopContainer.classList.toggle('is-player-maximized', tvState.isPlayerMaximized)
    }

    const chipBtn = tvBox?.body?.querySelector('#btnToggleTvFullscreen')
    if (chipBtn) {
        chipBtn.innerHTML = tvState.isPlayerMaximized
            ? '<i class="fa-solid fa-compress"></i> <span>Sair</span>'
            : '<i class="fa-solid fa-expand"></i> <span>Tela Cheia</span>'
        chipBtn.setAttribute('aria-pressed', tvState.isPlayerMaximized ? 'true' : 'false')
    }

    const stageBtn = tvBox?.body?.querySelector('#btnStageFullscreenTV')
    if (stageBtn) {
        stageBtn.innerHTML = tvState.isPlayerMaximized
            ? '<i class="fa-solid fa-compress"></i>'
            : '<i class="fa-solid fa-expand"></i>'
        stageBtn.setAttribute('aria-label', tvState.isPlayerMaximized ? 'Sair da tela cheia' : 'Tela cheia')
    }

    const desktopBtn = tvBox?.body?.querySelector('#btnDesktopFullscreenTV')
    if (desktopBtn) {
        desktopBtn.innerHTML = tvState.isPlayerMaximized
            ? '<i class="fa-solid fa-compress"></i>'
            : '<i class="fa-solid fa-expand"></i>'
        desktopBtn.title = tvState.isPlayerMaximized ? 'Sair da Tela Cheia (Esc)' : 'Tela Cheia (F)'
    }
}

const exitNativeFullscreenSafe = () => {
    try {
        if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
            Promise.resolve(document.exitFullscreen()).catch(() => {})
        } else if (document.webkitFullscreenElement && typeof document.webkitExitFullscreen === 'function') {
            document.webkitExitFullscreen()
        }
    } catch {
        // Ignora caso o navegador bloqueie exitFullscreen
    }
    try {
        if (window.screen?.orientation && typeof window.screen.orientation.unlock === 'function') {
            window.screen.orientation.unlock()
        }
    } catch {
        // Ignora caso orientation.unlock não seja suportado
    }
    tvState.enteredNativeFullscreen = false
}

const handleNativeFullscreenChange = () => {
    const nativeEl = document.fullscreenElement || document.webkitFullscreenElement
    if (nativeEl) {
        tvState.enteredNativeFullscreen = true
        return
    }
    if (tvState.enteredNativeFullscreen && tvState.isPlayerMaximized) {
        tvState.enteredNativeFullscreen = false
        tvState.isPlayerMaximized = false
        syncFullscreenUI()
        try {
            window.screen?.orientation?.unlock?.()
        } catch {
            // Ignora
        }
    }
}

const handleTVKeydown = (e) => {
    const tvBox = tvState.tvBox
    if (!tvBox || tvBox.min) return
    // Guarda contra atalhos de sistema/Command Palette (Ctrl+K / Cmd+K / Alt+*)
    if (e.ctrlKey || e.metaKey || e.altKey) return

    const activeTag = document.activeElement ? document.activeElement.tagName.toLowerCase() : ''
    if (['input', 'textarea', 'select'].includes(activeTag) || document.activeElement?.isContentEditable) return

    const openModals = document.querySelectorAll('.modal-overlay:not(.hidden)')
    if (openModals.length > 0) return

    if (e.code === 'Space' || e.key === 'k' || e.key === 'K') {
        e.preventDefault()
        window.gameTV.togglePlayPause()
    } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        window.gameTV.next()
    } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        window.gameTV.prev()
    } else if (e.key === 'v' || e.key === 'V') {
        e.preventDefault()
        window.gameTV.moreOfCurrentGame()
    } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault()
        window.gameTV.toggleMute()
    } else if (e.key === 'g' || e.key === 'G') {
        e.preventDefault()
        window.gameTV.toggleGuide()
    } else if (e.key === 'h' || e.key === 'H') {
        e.preventDefault()
        window.gameTV.showHistory()
    } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault()
        window.gameTV.togglePlayerFullscreen()
    } else if (e.key === 'Escape' && tvState.isPlayerMaximized) {
        e.preventDefault()
        window.gameTV.togglePlayerFullscreen(false)
    }
}

const attachTVGlobalListeners = () => {
    if (globalListenersAttached) return
    document.addEventListener('fullscreenchange', handleNativeFullscreenChange)
    document.addEventListener('webkitfullscreenchange', handleNativeFullscreenChange)
    document.addEventListener('keydown', handleTVKeydown)
    globalListenersAttached = true
}

const detachTVGlobalListeners = () => {
    if (!globalListenersAttached) return
    document.removeEventListener('fullscreenchange', handleNativeFullscreenChange)
    document.removeEventListener('webkitfullscreenchange', handleNativeFullscreenChange)
    document.removeEventListener('keydown', handleTVKeydown)
    globalListenersAttached = false
}

const teardownTVSession = () => {
    detachTVGlobalListeners()
    exitNativeFullscreenSafe()
    cleanupTVRuntime()
    suspendAudio()
    resetSessionOnClose()
}

const setGuideVisibility = (visible) => {
    const tvBox = tvState.tvBox
    if (!tvBox || !tvBox.body) return
    const guide = tvBox.body.querySelector('#tvGuideMenu')
    if (!guide) return

    const guideBtn = tvBox.body.querySelector('#tvMobileGuideBtn')
    if (guideBtn) guideBtn.classList.toggle('is-active', Boolean(visible))

    clearNamedTimer('guideHideTimeout')

    if (tvBox.isMobileFullscreen) {
        if (visible) {
            setGameVideosVisibility(false)
            const hist = tvBox.body.querySelector('#tvHistoryOverlay')
            if (hist) hist.style.display = 'none'
            refreshEPGSchedule(tvState.currentActiveResult?.game || null)
            renderEPGRows()
            guide.classList.add('is-open')
            guide.style.visibility = 'visible'
            guide.style.opacity = '1'
            guide.style.pointerEvents = 'auto'
        } else {
            guide.classList.remove('is-open')
            guide.style.opacity = '0'
            guide.style.pointerEvents = 'none'
            registerTimeout(
                () => {
                    if (guide && !guide.classList.contains('is-open')) {
                        guide.style.visibility = 'hidden'
                    }
                },
                220,
                'guideHideTimeout',
            )
        }
        return
    }

    if (visible) {
        setGameVideosVisibility(false)
        refreshEPGSchedule(tvState.currentActiveResult?.game || null)
        renderEPGRows()
        guide.style.visibility = 'visible'
        guide.style.opacity = '1'
        guide.style.pointerEvents = 'auto'
        guide.style.transform = 'translate(-50%, -50%) scale(1)'
    } else {
        guide.style.opacity = '0'
        guide.style.pointerEvents = 'none'
        guide.style.transform = 'translate(-50%, -50%) scale(0.95)'
        registerTimeout(
            () => {
                if (guide && guide.style.opacity === '0') {
                    guide.style.visibility = 'hidden'
                }
            },
            250,
            'guideHideTimeout',
        )
    }
}

const renderGameVideosMenu = () => {
    const tvBox = tvState.tvBox
    const activeResult = tvState.currentActiveResult
    if (!tvBox || !tvBox.body || !activeResult?.game) return
    const container = tvBox.body.querySelector('#tvGameVideosContent')
    const titleEl = tvBox.body.querySelector('#tvGameVideosTitle')
    if (!container) return

    const game = activeResult.game
    const activeFmt = activeResult.format
    if (titleEl) {
        titleEl.innerHTML = `<i class="fa-solid fa-film"></i> CATÁLOGO SOB DEMANDA • ${escapeHtml(game.title)}`
    }

    const formatModes = [
        { key: 'TRAILER', label: 'Trailer Oficial', icon: 'fa-film' },
        { key: 'GAMEPLAY', label: 'Gameplay 4K', icon: 'fa-gamepad' },
        { key: 'ANÁLISE', label: 'Análise PT-BR', icon: 'fa-brain' },
        { key: 'OST', label: 'Trilha OST', icon: 'fa-music' },
        { key: 'ARTWORK', label: 'Galeria HD', icon: 'fa-palette' },
    ]

    const formatButtonsHtml = formatModes
        .map((m) => {
            const isCurrent = activeFmt === m.key
            return `
            <button class="tv-scope-chip ${isCurrent ? 'active' : ''}" onclick="window.gameTV.playGameInFormat('${m.key}')" style="display:flex; align-items:center; justify-content:center; gap:5px; padding:7px 8px;">
                <i class="fa-solid ${m.icon}"></i> ${m.label}
            </button>
            `
        })
        .join('')

    const candidateIds = Array.isArray(activeResult.candidateIds) ? activeResult.candidateIds : []
    let candidatesHtml

    if (candidateIds.length > 0) {
        candidatesHtml = candidateIds
            .slice(0, 12)
            .map((vid, idx) => {
                const isPlaying = activeResult.id === vid
                const isSeen = tvState.playedMediaSignatures.has(`yt:${vid}`)
                const badgeText = isPlaying ? '● NO AR' : isSeen ? '✓ VISTO' : 'NOVO'
                const badgeStyle = isPlaying
                    ? 'background:#f43f5e; color:#fff;'
                    : isSeen
                        ? 'background:rgba(255,255,255,0.12); color:#9ca3af;'
                        : 'background:rgba(16,185,129,0.22); color:#34d399; border:1px solid rgba(16,185,129,0.4);'
                const thumbUrl = `https://i.ytimg.com/vi/${encodeURIComponent(vid)}/mqdefault.jpg`

                return `
                <div class="epg-channel-row ${isPlaying ? 'active' : ''}" onclick="window.gameTV.playSpecificCandidate('${escapeHtml(vid)}')" style="padding:6px 10px;">
                    <div style="display:flex; align-items:center; gap:10px; min-width:0; flex:1;">
                        <div style="width:68px; height:38px; border-radius:6px; background:url('${thumbUrl}') center/cover #111; flex-shrink:0; border:1px solid rgba(255,255,255,0.15); position:relative;">
                            <span style="position:absolute; bottom:2px; right:3px; background:rgba(0,0,0,0.8); color:#fff; font-size:0.52rem; font-family:var(--font-num, monospace); padding:1px 4px; border-radius:3px;">#${String(idx + 1).padStart(2, '0')}</span>
                        </div>
                        <div style="display:flex; flex-direction:column; min-width:0; flex:1;">
                            <div style="font-size:0.75rem; font-weight:800; color:#fff; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(game.title)} • Opção #${idx + 1}</div>
                            <div style="font-size:0.63rem; color:#9ca3af; text-transform:uppercase;">Sinal YouTube • Categoria: ${escapeHtml(activeFmt)}</div>
                        </div>
                    </div>
                    <span style="font-size:0.56rem; font-weight:900; padding:2px 6px; border-radius:4px; font-family:var(--font-num, monospace); flex-shrink:0; ${badgeStyle}">${badgeText}</span>
                </div>
                `
            })
            .join('')
    } else {
        candidatesHtml = `
            <div style="text-align:center; padding:14px; color:#9ca3af; font-size:0.74rem; background:rgba(255,255,255,0.03); border-radius:8px;">
                Escolha uma das categorias acima para carregar a lista de vídeos do YouTube deste jogo.
            </div>
        `
    }

    const gridCols = tvBox.isMobileFullscreen ? 'repeat(auto-fit, minmax(112px, 1fr))' : 'repeat(3, 1fr)'
    const listHeightStyle = tvBox.isMobileFullscreen
        ? 'flex:1; min-height:0; overflow-y:auto; padding-right:2px;'
        : 'max-height:210px; overflow-y:auto; padding-right:2px;'

    container.innerHTML = `
        <div style="font-size:0.66rem; font-weight:800; color:#38bdf8; text-transform:uppercase; letter-spacing:1px;">
            <i class="fa-solid fa-sliders"></i> 1. Escolher Tipo de Conteúdo deste Jogo
        </div>
        <div style="display:grid; grid-template-columns:${gridCols}; gap:6px; margin-bottom:6px;">
            ${formatButtonsHtml}
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-top:4px;">
            <div style="font-size:0.66rem; font-weight:800; color:#00ff9d; text-transform:uppercase; letter-spacing:1px;">
                <i class="fa-brands fa-youtube"></i> 2. Vídeos Encontrados (${escapeHtml(activeFmt)} • ${candidateIds.length} opções)
            </div>
            <button type="button" onclick="window.gameTV.moreOfCurrentGame()" style="background:rgba(56,189,248,0.2); border:1px solid #38bdf8; color:#38bdf8; padding:6px 10px; min-height:36px; border-radius:8px; font-size:0.68rem; font-weight:800; cursor:pointer; flex-shrink:0;">
                <i class="fa-solid fa-shuffle"></i> Sortear Outro
            </button>
        </div>
        <div style="display:flex; flex-direction:column; gap:6px; ${listHeightStyle}">
            ${candidatesHtml}
        </div>
    `
}

const setGameVideosVisibility = (visible) => {
    const tvBox = tvState.tvBox
    if (!tvBox || !tvBox.body) return
    const modal = tvBox.body.querySelector('#tvGameVideosMenu')
    if (!modal) return

    clearNamedTimer('videosHideTimeout')

    if (tvBox.isMobileFullscreen) {
        if (visible) {
            setGuideVisibility(false)
            const hist = tvBox.body.querySelector('#tvHistoryOverlay')
            if (hist) hist.style.display = 'none'
            renderGameVideosMenu()
            modal.classList.add('is-open')
            modal.style.visibility = 'visible'
            modal.style.opacity = '1'
            modal.style.pointerEvents = 'auto'
        } else {
            modal.classList.remove('is-open')
            modal.style.opacity = '0'
            modal.style.pointerEvents = 'none'
            registerTimeout(
                () => {
                    if (modal && !modal.classList.contains('is-open')) {
                        modal.style.visibility = 'hidden'
                    }
                },
                220,
                'videosHideTimeout',
            )
        }
        return
    }

    if (visible) {
        setGuideVisibility(false)
        renderGameVideosMenu()
        modal.style.visibility = 'visible'
        modal.style.opacity = '1'
        modal.style.pointerEvents = 'auto'
        modal.style.transform = 'translate(-50%, -50%) scale(1)'
    } else {
        modal.style.opacity = '0'
        modal.style.pointerEvents = 'none'
        modal.style.transform = 'translate(-50%, -50%) scale(0.95)'
        registerTimeout(
            () => {
                if (modal && modal.style.opacity === '0') {
                    modal.style.visibility = 'hidden'
                }
            },
            250,
            'videosHideTimeout',
        )
    }
}

const renderEPGRows = () => {
    const tvBox = tvState.tvBox
    if (!tvBox || !tvBox.body) return
    const containers = tvBox.body.querySelectorAll('#tvEPGChannelList, #tvInlineEPGList')
    if (!containers.length) return

    const rowsHtml = Object.entries(CHANNEL_META)
        .map(([chKey, meta]) => {
            const isActive = tvState.currentTVChannel === chKey
            const sched = tvState.epgSchedule[chKey] || {}
            const nowTitle = sched.nowGame ? escapeHtml(sched.nowGame.title) : 'Sintonização Automática'
            const nextTitle = sched.nextGame ? escapeHtml(sched.nextGame.title) : 'Sorteio do Cofre'

            return `
            <button type="button" class="epg-channel-row ${isActive ? 'active' : ''}" data-tv-channel="${chKey}" onclick="window.gameTV.setChannel('${chKey}')">
                <div class="epg-ch-badge">
                    <span class="epg-ch-num">${meta.num}</span>
                    <span class="epg-ch-name"><i class="fa-solid ${meta.icon}"></i> ${meta.label}</span>
                </div>
                <div class="epg-programs">
                    <div class="epg-now">
                        <span class="epg-tag-live">${isActive ? '● SINTONIZADO' : 'NO AR'}</span>
                        <strong title="${nowTitle}">${nowTitle}</strong>
                    </div>
                    <div class="epg-next">
                        <span>A SEGUIR:</span> ${nextTitle}
                    </div>
                </div>
            </button>
            `
        })
        .join('')

    containers.forEach((container) => {
        container.innerHTML = rowsHtml
    })
}

const resolveGameHltbDisplay = (game) => {
    if (!Array.isArray(game?.tags)) return '--'
    const { hltb } = parseCardHLTBAndVisibleTags(game.tags)
    if (hltb.main > 0) return `${hltb.main}h`

    const oldTimeTag = game.tags.find((t) => String(t).toLowerCase().startsWith('time:'))
    if (oldTimeTag) {
        const cleanHours = String(oldTimeTag).slice(5).replace(/h$/i, '').trim()
        if (cleanHours && cleanHours !== '0') return `${cleanHours}h`
    }
    return '--'
}

const renderStaticProxyNotice = () => {
    const tvBox = tvState.tvBox
    if (!tvBox || !tvBox.body) return
    tvBox.setTitle('Game TV — Modo Estático')
    tvBox.body.innerHTML =
        '<div style="display:flex; flex-direction:column; gap:12px; justify-content:center; align-items:center; height:100%; padding:24px; text-align:center; color:#cbd5e1; font-family:var(--font-ui, sans-serif); background:#050507;"><i class="fa-solid fa-satellite-dish" style="font-size:2rem; color:#8b5cf6; opacity:0.85;"></i><strong style="font-family:var(--font-num, monospace); color:#fff; letter-spacing:1px;">SMART PROXY OFFLINE NO GITHUB PAGES</strong><p style="margin:0; max-width:420px; font-size:0.85rem; color:#94a3b8; line-height:1.5;">A Game TV requer o backend Python (<code>server.py</code>) ativo. Execute localmente via <code>start.bat</code> ou configure o backend remoto em <code>PROXY_BASE</code>.</p></div>'
}

const renderTVResult = (result) => {
    const tvBox = tvState.tvBox
    if (!tvBox) return

    cleanupTVRuntime()
    tvState.isTVPaused = false
    tvState.wasAutoPausedByMinimize = false
    tvState.currentActiveResult = result

    if (result) {
        if (result.type === 'youtube' && result.id) {
            tvState.playedMediaSignatures.add(`yt:${result.id}`)
        } else if (result.type === 'rawg' && result.url) {
            tvState.playedMediaSignatures.add(`rawg:${result.url}`)
        }
        if (result.game?.title) {
            const existingIdx = tvState.recentGameTitles.indexOf(result.game.title)
            if (existingIdx !== -1) tvState.recentGameTitles.splice(existingIdx, 1)
            tvState.recentGameTitles.push(result.game.title)
            if (tvState.recentGameTitles.length > MAX_RECENT_GAMES_MEMORY) {
                tvState.recentGameTitles.shift()
            }
        }

        refreshEPGSchedule(result.game)
        const safeTitle = escapeHtml(result.game.title)
        const safePlatform = escapeHtml(result.game.platform || 'VAULT')
        const channelInfo = CHANNEL_META[tvState.currentTVChannel] || CHANNEL_META.MIX
        tvBox.setTitle(
            tvBox.isMobileFullscreen
                ? `${channelInfo.num} • ${result.game.title} (${result.format})`
                : `📺 ${channelInfo.num} • ${result.game.title} (${result.format})`,
        )

        let mediaHtml
        let artworkTrackId = null

        if (result.type === 'artwork') {
            artworkTrackId = pickNextLofiTrack()
            const safeBgUrl = encodeURI(result.urls[0]).replace(/'/g, '%27')

            mediaHtml = `
                <div id="tvArtworkContainer" style="position:absolute; top:0; left:0; width:100%; height:100%; z-index:1;">
                    <div class="kenburns-bg" style="background-image:url('${safeBgUrl}'); position:absolute; top:0; left:0; width:100%; height:100%;"></div>
                </div>
                <div style="width:200px; height:200px; position:absolute; top:-9999px; left:-9999px; opacity:0.01; pointer-events:none; overflow:hidden;">
                    <div id="tvIframePlayer"></div>
                </div>
            `
        } else if (result.type === 'rawg') {
            mediaHtml = `
                <video id="tvVideoPlayer" autoplay ${tvState.isTVMuted ? 'muted' : ''} name="media" style="width:100%; height:100%; background: black; object-fit: contain; position:relative; z-index:1;">
                    <source src="${escapeHtml(result.url)}" type="video/mp4">
                </video>
            `
        } else {
            mediaHtml = `
                <div id="tvIframePlayer" style="width:100%; height:100%; border:none; background: black; position:relative; z-index:1;"></div>
            `
        }

        const historyHtml = `
            <div id="tvHistoryOverlay" style="display:none; position:absolute; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.88); backdrop-filter:blur(8px); z-index:999999; padding:20px; overflow-y:auto; color:white; flex-direction:column; gap:10px;">
                <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid rgba(255,255,255,0.2); padding-bottom:10px; margin-bottom:10px;">
                    <h3 style="margin:0; font-family:var(--font-num); font-size: 1.1rem;"><i class="fa-solid fa-clock-rotate-left"></i> HISTÓRICO DA SESSÃO</h3>
                    <button onclick="document.getElementById('tvHistoryOverlay').style.display='none'" style="background:none; border:none; color:white; cursor:pointer;"><i class="fa-solid fa-xmark fa-2x"></i></button>
                </div>
                <div id="tvHistoryList" style="display:flex; flex-direction:column; gap:8px;"></div>
            </div>
        `

        const isShared = Boolean(appStore.get().isSharedMode)
        const price = Number(result.game.price_paid || 0).toLocaleString('pt-BR', {
            style: 'currency',
            currency: 'BRL',
        })
        const desktopPriceSegmentHtml = isShared
            ? ''
            : `<span style="color:rgba(255,255,255,0.2)">|</span><span title="Preço Pago" style="white-space:nowrap;"><i class="fa-solid fa-coins" style="color:#fbbf24; margin-right:5px;"></i>${price}</span>`
        const mobilePriceSegmentHtml = isShared
            ? ''
            : `<span><i class="fa-solid fa-coins" style="color:#fbbf24"></i> ${price}</span>`

        const hltbDisplay = resolveGameHltbDisplay(result.game)

        const isCompleted = ['Jogo Zerado', 'Platinado', 'Finalizado'].includes(result.game.status)
        const statusIcon =
            result.game.status === 'Platinado'
                ? 'fa-trophy'
                : isCompleted
                    ? 'fa-check-double'
                    : result.game.status === 'Jogando'
                        ? 'fa-gamepad'
                        : result.game.status === 'Desejado'
                            ? 'fa-star'
                            : 'fa-layer-group'
        const statusColor =
            result.game.status === 'Platinado'
                ? '#facc15'
                : isCompleted
                    ? '#10b981'
                    : result.game.status === 'Jogando'
                        ? '#3b82f6'
                        : result.game.status === 'Desejado'
                            ? '#f59e0b'
                            : '#aaa'

        const scopeLabel = SCOPE_META[tvState.currentTVScope] || SCOPE_META.ALL
        const muteIconClass = tvState.isTVMuted ? 'fa-solid fa-volume-xmark' : 'fa-solid fa-volume-high'
        const metaBadgeHtml = result.game.metacritic
            ? `<span class="decoder-pill meta">META ${escapeHtml(result.game.metacritic)}</span>`
            : ''

        const canQuickPlay = !isShared && ['Backlog', 'Coleção'].includes(result.game.status)
        const quickPlayBtnHtml = canQuickPlay
            ? `<button id="btnQuickPlayTV" title="Mudar status para Jogando" style="pointer-events:auto; background:rgba(16,185,129,0.2); color:#10b981; border:1px solid rgba(16,185,129,0.45); padding:6px 10px; border-radius:6px; font-weight:bold; font-size:0.72rem; cursor:pointer; display:flex; align-items:center; gap:5px; transition:all 0.2s;" onmouseover="this.style.background='#10b981'; this.style.color='#000';" onmouseout="this.style.background='rgba(16,185,129,0.2)'; this.style.color='#10b981';"><i class="fa-solid fa-play"></i> Jogar Agora</button>`
            : ''

        const safeCover = escapeHtml(sanitizeUrl(result.game.image_url)).replace(/'/g, '%27')
        const ostLowerThirdHtml =
            result.format === 'OST' || result.type === 'artwork'
                ? `
            <div id="tvOstLowerThird" style="position:absolute; bottom:115px; left:-420px; z-index:9997; pointer-events:none; display:flex; align-items:center; gap:12px; background:linear-gradient(90deg, rgba(10,10,16,0.92) 0%, rgba(20,20,30,0.85) 85%, transparent 100%); border-left:4px solid #d946ef; padding:10px 24px 10px 12px; border-radius:0 10px 10px 0; box-shadow:0 8px 25px rgba(0,0,0,0.6); transition:left 0.7s cubic-bezier(0.16, 1, 0.3, 1); max-width:80%;">
                <div style="width:42px; height:42px; border-radius:6px; background:url('${safeCover}') center/cover #222; flex-shrink:0; border:1px solid rgba(255,255,255,0.15);"></div>
                <div style="display:flex; flex-direction:column; gap:2px; overflow:hidden;">
                    <div style="font-size:0.62rem; font-weight:900; color:#d946ef; letter-spacing:1.5px; text-transform:uppercase; font-family:var(--font-num, monospace);"><i class="fa-solid fa-compact-disc fa-spin"></i> VAULT OST // SOUNDTRACK</div>
                    <div style="font-size:0.9rem; font-weight:800; color:#fff; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${safeTitle}</div>
                    <div style="font-size:0.68rem; color:#9ca3af; text-transform:uppercase;">Original Game Audio • ${safePlatform}</div>
                </div>
            </div>
            `
                : ''

        const tickerMessages = buildLiveTickerMessages()
        const tickerDurationSec = computeTickerDurationSeconds(tickerMessages)
        const tickerString = tickerMessages.map((m) => `<span style="margin-right:55px;">${escapeHtml(m)}</span>`).join('')

        const smartOverlayHtml = `
            <div id="tvSmartOverlay" style="position:absolute; bottom:-140px; left:0; width:100%; background:linear-gradient(0deg, rgba(12,12,18,0.98) 0%, rgba(12,12,18,0.88) 68%, transparent 100%); padding:35px 20px 8px 20px; color:white; font-family:var(--font-primary, sans-serif); transition: bottom 0.7s cubic-bezier(0.16, 1, 0.3, 1); z-index:9998; pointer-events:none; display:flex; flex-direction:column; gap:6px;">
                <div id="tvProgressBarContainer" style="position:absolute; top:0; left:0; width:100%; height:4px; background:rgba(255,255,255,0.12); cursor:pointer; pointer-events:auto; transition: height 0.2s;" onmouseover="this.style.height='8px';" onmouseout="this.style.height='4px';" onclick="if(window.gameTV) window.gameTV.seekProgress(event)">
                    <div id="tvProgressBarFill" style="width:0%; height:100%; background:#f43f5e; transition: width 0.3s linear, background 0.2s; position:relative;">
                        <div style="position:absolute; right:-4px; top:50%; transform:translateY(-50%); width:8px; height:8px; background:white; border-radius:50%; opacity:0; transition:opacity 0.2s;" id="tvProgressThumb"></div>
                    </div>
                    <div id="tvProgressTime" style="position:absolute; right:10px; top:-22px; font-size:0.65rem; color:rgba(255,255,255,0.9); font-family:var(--font-num, monospace); pointer-events:none; opacity:0; transition:opacity 0.2s; text-shadow: 0 1px 5px rgba(0,0,0,0.8); background:rgba(0,0,0,0.6); padding:2px 6px; border-radius:4px;">00:00 / 00:00</div>
                </div>

                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <div style="font-size:0.62rem; color:#f43f5e; font-weight:900; letter-spacing:1.5px; text-transform:uppercase;"><i class="fa-solid fa-satellite-dish"></i> DECODER DIGITAL • ${escapeHtml(scopeLabel)}</div>
                    <div style="display:flex; gap:5px; align-items:center;">
                        <span class="decoder-pill live">● AO VIVO</span>
                        <span class="decoder-pill">1080p HD</span>
                        <span class="decoder-pill">DOLBY 5.1</span>
                        ${metaBadgeHtml}
                    </div>
                </div>

                <div style="display:flex; justify-content:space-between; align-items:flex-end; position:relative; padding-bottom:4px;">
                    <div style="display:flex; flex-direction:column; gap:6px; max-width: 38%;">
                        <div style="font-size:1.05rem; font-weight:800; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; text-shadow: 0 2px 10px rgba(0,0,0,0.8);" title="${safeTitle}">${safeTitle}</div>
                        <div style="display:flex; gap:6px; flex-wrap:wrap;">
                            <button id="btnOpenGameDetailTV" style="pointer-events:auto; background:#f43f5e; color:white; border:none; padding:6px 10px; border-radius:6px; font-weight:bold; font-size:0.72rem; cursor:pointer; display:flex; align-items:center; gap:5px; width:fit-content; transition:background 0.2s;" onmouseover="this.style.background='#be123c';" onmouseout="this.style.background='#f43f5e';"><i class="fa-solid fa-up-right-from-square"></i> Ficha</button>
                            <button id="btnMoreGameVideosTV" title="Abrir Catálogo de Vídeos e Categorias deste Jogo" style="pointer-events:auto; background:rgba(56,189,248,0.18); color:#38bdf8; border:1px solid rgba(56,189,248,0.45); padding:6px 10px; border-radius:6px; font-weight:bold; font-size:0.72rem; cursor:pointer; display:flex; align-items:center; gap:5px; width:fit-content; transition:all 0.2s;" onmouseover="this.style.background='#38bdf8'; this.style.color='#000';" onmouseout="this.style.background='rgba(56,189,248,0.18)'; this.style.color='#38bdf8';"><i class="fa-solid fa-film"></i> +Vídeos</button>
                            ${quickPlayBtnHtml}
                        </div>
                    </div>

                    <div style="position:absolute; left:50%; transform:translateX(-50%); bottom:4px; display:flex; gap:7px; pointer-events:auto; align-items:center;">
                        <button onclick="if(window.gameTV) window.gameTV.showHistory()" title="Histórico (H)" class="tv-ctrl-circle">
                            <i class="fa-solid fa-clock-rotate-left"></i>
                        </button>
                        <button onclick="if(window.gameTV) window.gameTV.toggleGuide()" title="Guia EPG de Programação (G)" class="tv-ctrl-circle">
                            <i class="fa-solid fa-table-list"></i>
                        </button>
                        <button onclick="if(window.gameTV) window.gameTV.prev()" title="Canal Anterior (←)" class="tv-ctrl-circle">
                            <i class="fa-solid fa-backward-step"></i>
                        </button>
                        <button onclick="if(window.gameTV) window.gameTV.togglePlayPause()" title="Play / Pause (Espaço)" class="tv-ctrl-circle tv-ctrl-primary">
                            <i id="tvPlayPauseIcon" class="fa-solid fa-pause"></i>
                        </button>
                        <button onclick="if(window.gameTV) window.gameTV.next()" title="Próximo Jogo (→)" class="tv-ctrl-circle tv-ctrl-primary">
                            <i class="fa-solid fa-forward-step"></i>
                        </button>
                        <button onclick="if(window.gameTV) window.gameTV.moreOfCurrentGame()" title="Zap Rápido: Próximo Vídeo deste Mesmo Jogo (V)" class="tv-ctrl-circle" style="border-color:rgba(56,189,248,0.5); color:#38bdf8;">
                            <i class="fa-solid fa-photo-film"></i>
                        </button>
                        <button onclick="if(window.gameTV) window.gameTV.toggleMute()" title="Mudo / Som (M)" class="tv-ctrl-circle">
                            <i id="tvMuteIcon" class="${muteIconClass} tv-mute-icon"></i>
                        </button>
                        <button id="btnDesktopFullscreenTV" onclick="if(window.gameTV) window.gameTV.togglePlayerFullscreen()" title="Tela Cheia (F)" class="tv-ctrl-circle">
                            <i class="fa-solid ${tvState.isPlayerMaximized ? 'fa-compress' : 'fa-expand'}"></i>
                        </button>
                    </div>

                    <div id="tvDesktopMetaPill" style="display:flex; gap:10px; font-size:0.74rem; font-weight:700; background:rgba(255,255,255,0.08); padding:7px 12px; border-radius:10px; backdrop-filter:blur(10px); border:1px solid rgba(255,255,255,0.1); box-shadow: 0 4px 15px rgba(0,0,0,0.5); pointer-events:auto;">
                        <span title="Status" style="white-space:nowrap;"><i class="fa-solid ${statusIcon}" style="color:${statusColor}; margin-right:5px;"></i>${escapeHtml(result.game.status)}</span>
                        ${desktopPriceSegmentHtml}
                        <span style="color:rgba(255,255,255,0.2)">|</span>
                        <span id="tvDesktopHltb" title="Tempo de Jogo" style="white-space:nowrap;"><i class="fa-solid fa-clock" style="color:#a855f7; margin-right:5px;"></i>${escapeHtml(hltbDisplay)}</span>
                    </div>
                </div>

                <div id="tvTickerBar" style="display:${tvState.isTickerVisible ? 'flex' : 'none'}; align-items:center; background:rgba(0,0,0,0.65); border-top:1px solid rgba(255,255,255,0.08); margin:2px -20px -8px -20px; padding:4px 12px; overflow:hidden; pointer-events:auto;">
                    <span style="background:#f43f5e; color:white; font-family:var(--font-num, monospace); font-size:0.58rem; font-weight:900; padding:2px 6px; border-radius:3px; margin-right:10px; flex-shrink:0; letter-spacing:1px;">VAULT NEWS</span>
                    <div style="overflow:hidden; flex:1; white-space:nowrap;">
                        <div class="tv-ticker-track" style="display:inline-block; font-size:0.66rem; color:#d1d5db; font-weight:600; font-family:var(--font-num, monospace); letter-spacing:0.5px; animation-duration:${tickerDurationSec}s;">
                            ${tickerString}${tickerString}
                        </div>
                    </div>
                    <button onclick="window.gameTV.toggleTicker()" title="Ocultar Ticker" style="background:none; border:none; color:#666; cursor:pointer; font-size:0.7rem; margin-left:8px;"><i class="fa-solid fa-xmark"></i></button>
                </div>
            </div>
        `

        if (tvBox.isMobileFullscreen) {
            const safeMeta = result.game.metacritic
                ? `<span class="mobile-tv-pill is-meta">META ${escapeHtml(result.game.metacritic)}</span>`
                : ''
            const mobileQuickPlayBtn = canQuickPlay
                ? `<button type="button" id="btnQuickPlayTV" class="mobile-tv-action-chip is-success"><i class="fa-solid fa-play"></i> Jogar Agora</button>`
                : ''
            tvBox.body.innerHTML = `
                <div class="mobile-tv-shell">
                    <div class="mobile-tv-stage" id="mobileTvStage">
                        <div class="mobile-tv-max-topbar" aria-label="Cabeçalho tela cheia">
                            <div class="mobile-tv-max-title">
                                <span class="mobile-tv-pill is-live">${channelInfo.num} • ${channelInfo.label}</span>
                                <span class="mobile-tv-max-game">${safeTitle}</span>
                            </div>
                            <button type="button" id="btnExitTvFullscreen" class="mobile-tv-max-exit-btn" onclick="if(window.gameTV) window.gameTV.togglePlayerFullscreen(false)" aria-label="Sair da tela cheia">
                                <i class="fa-solid fa-compress"></i>
                                <span>Sair</span>
                            </button>
                        </div>
                        <div class="mobile-tv-video-frame">
                            ${mediaHtml}
                            <div id="tvClickShield" class="mobile-tv-shield"></div>
                            <div id="tvActionFeedback" class="mobile-tv-action-feedback"></div>
                            <button type="button" id="btnStageFullscreenTV" class="mobile-tv-stage-fs-btn" onclick="if(window.gameTV) window.gameTV.togglePlayerFullscreen()" aria-label="Tela cheia">
                                <i class="fa-solid ${tvState.isPlayerMaximized ? 'fa-compress' : 'fa-expand'}"></i>
                            </button>
                        </div>
                        <div id="tvProgressBarContainer" class="mobile-tv-progress" onclick="if(window.gameTV) window.gameTV.seekProgress(event)" role="slider" aria-label="Progresso do vídeo">
                            <div id="tvProgressBarFill" class="mobile-tv-progress-fill"></div>
                            <span id="tvProgressTime" class="mobile-tv-progress-time">00:00 / 00:00</span>
                        </div>
                        <div class="mobile-tv-max-controls" role="toolbar" aria-label="Controles rápidos em tela cheia">
                            <button type="button" class="mobile-tv-max-ctrl-btn" onclick="window.gameTV.prev()" aria-label="Vídeo anterior">
                                <i class="fa-solid fa-backward-step"></i><span>Anterior</span>
                            </button>
                            <button type="button" class="mobile-tv-max-ctrl-btn is-primary" onclick="window.gameTV.togglePlayPause()" aria-label="Reproduzir ou Pausar">
                                <i class="fa-solid ${tvState.isTVPaused ? 'fa-play' : 'fa-pause'} tv-playpause-icon"></i><span>${tvState.isTVPaused ? 'Play' : 'Pausar'}</span>
                            </button>
                            <button type="button" class="mobile-tv-max-ctrl-btn" onclick="window.gameTV.next()" aria-label="Próximo vídeo">
                                <i class="fa-solid fa-forward-step"></i><span>Próximo</span>
                            </button>
                            <button type="button" class="mobile-tv-max-ctrl-btn" onclick="window.gameTV.toggleMute()" aria-label="Ativar ou silenciar som">
                                <i class="${muteIconClass} tv-mute-icon"></i><span>Som</span>
                            </button>
                            <button type="button" class="mobile-tv-max-ctrl-btn" onclick="window.gameTV.togglePlayerFullscreen(false)" aria-label="Sair da tela cheia">
                                <i class="fa-solid fa-compress"></i><span>Sair</span>
                            </button>
                        </div>
                    </div>

                    <div class="mobile-tv-scroll">
                        <div class="mobile-tv-info">
                            <div class="mobile-tv-channel-row">
                                <span class="mobile-tv-pill is-live"><i class="fa-solid fa-tower-broadcast"></i> ${channelInfo.num} • ${channelInfo.label}</span>
                                <span class="mobile-tv-pill">${safePlatform}</span>
                                ${safeMeta}
                            </div>
                            <h3 class="mobile-tv-game-title">${safeTitle}</h3>
                            <div class="mobile-tv-meta-strip">
                                <span><i class="fa-solid ${statusIcon}" style="color:${statusColor}"></i> ${escapeHtml(result.game.status)}</span>
                                ${mobilePriceSegmentHtml}
                                <span><i class="fa-solid fa-clock" style="color:#a855f7"></i> ${escapeHtml(hltbDisplay)}</span>
                                <span><i class="fa-solid fa-film" style="color:#38bdf8"></i> ${escapeHtml(result.format)}</span>
                            </div>

                            <div class="mobile-tv-actions-row">
                                <button type="button" id="btnToggleTvFullscreen" class="mobile-tv-action-chip is-fullscreen" onclick="if(window.gameTV) window.gameTV.togglePlayerFullscreen()" aria-pressed="${tvState.isPlayerMaximized ? 'true' : 'false'}">
                                    <i class="fa-solid ${tvState.isPlayerMaximized ? 'fa-compress' : 'fa-expand'}"></i> <span>${tvState.isPlayerMaximized ? 'Sair' : 'Tela Cheia'}</span>
                                </button>
                                <button type="button" id="btnOpenGameDetailTV" class="mobile-tv-action-chip is-primary">
                                    <i class="fa-solid fa-up-right-from-square"></i> Ficha
                                </button>
                                <button type="button" id="btnMoreGameVideosTV" class="mobile-tv-action-chip is-info">
                                    <i class="fa-solid fa-film"></i> +Vídeos
                                </button>
                                <button type="button" class="mobile-tv-action-chip" onclick="if(window.gameTV) window.gameTV.moreOfCurrentGame()">
                                    <i class="fa-solid fa-photo-film"></i> Outro Vídeo
                                </button>
                                <button type="button" class="mobile-tv-action-chip" onclick="if(window.gameTV) window.gameTV.showHistory()">
                                    <i class="fa-solid fa-clock-rotate-left"></i> Histórico
                                </button>
                                ${mobileQuickPlayBtn}
                            </div>
                        </div>

                        <div id="tvTickerBar" class="mobile-tv-ticker" style="display:${tvState.isTickerVisible ? 'flex' : 'none'};">
                            <span class="mobile-tv-ticker-badge">VAULT NEWS</span>
                            <div class="mobile-tv-ticker-viewport">
                                <div class="tv-ticker-track" style="animation-duration:${tickerDurationSec}s;">${tickerString}${tickerString}</div>
                            </div>
                            <button type="button" class="mobile-tv-ticker-close" onclick="window.gameTV.toggleTicker()" aria-label="Ocultar ticker"><i class="fa-solid fa-xmark"></i></button>
                        </div>

                        <div class="mobile-tv-section">
                            <div class="mobile-tv-section-head">
                                <span><i class="fa-solid fa-filter"></i> FILTRO DO ACERVO</span>
                                <small>${escapeHtml(scopeLabel)}</small>
                            </div>
                            <div class="mobile-tv-scope-grid">
                                <button type="button" class="tv-scope-chip ${tvState.currentTVScope === 'ALL' ? 'active' : ''}" data-tv-scope="ALL" onclick="window.gameTV.setScope('ALL')">Completo</button>
                                <button type="button" class="tv-scope-chip ${tvState.currentTVScope === 'BACKLOG' ? 'active' : ''}" data-tv-scope="BACKLOG" onclick="window.gameTV.setScope('BACKLOG')">Backlog</button>
                                <button type="button" class="tv-scope-chip ${tvState.currentTVScope === 'WISHLIST' ? 'active' : ''}" data-tv-scope="WISHLIST" onclick="window.gameTV.setScope('WISHLIST')">Desejados</button>
                                <button type="button" class="tv-scope-chip ${tvState.currentTVScope === 'ELITE' ? 'active' : ''}" data-tv-scope="ELITE" onclick="window.gameTV.setScope('ELITE')">Elite 85+</button>
                            </div>
                        </div>

                        <div class="mobile-tv-section">
                            <div class="mobile-tv-section-head">
                                <span><i class="fa-solid fa-satellite-dish"></i> GRADE AO VIVO (EPG)</span>
                                <small>6 canais</small>
                            </div>
                            <div id="tvInlineEPGList" class="mobile-tv-epg-list"></div>
                        </div>
                    </div>

                    <div class="mobile-tv-controls" role="toolbar" aria-label="Controles da Game TV">
                        <button type="button" class="mobile-tv-ctrl-btn" onclick="window.gameTV.prev()" aria-label="Vídeo anterior">
                            <i class="fa-solid fa-backward-step"></i><span>Anterior</span>
                        </button>
                        <button type="button" class="mobile-tv-ctrl-btn is-primary" id="tvPlayPauseBtn" onclick="window.gameTV.togglePlayPause()" aria-label="Reproduzir ou Pausar">
                            <i id="tvPlayPauseIcon" class="fa-solid ${tvState.isTVPaused ? 'fa-play' : 'fa-pause'}"></i><span id="tvPlayPauseLabel">${tvState.isTVPaused ? 'Play' : 'Pausar'}</span>
                        </button>
                        <button type="button" class="mobile-tv-ctrl-btn" onclick="window.gameTV.next()" aria-label="Próximo vídeo">
                            <i class="fa-solid fa-forward-step"></i><span>Próximo</span>
                        </button>
                        <button type="button" class="mobile-tv-ctrl-btn" id="tvMuteBtn" onclick="window.gameTV.toggleMute()" aria-label="Ativar ou silenciar som">
                            <i id="tvMuteIcon" class="${muteIconClass}"></i><span id="tvMuteLabel">${tvState.isTVMuted ? 'Mudo' : 'Som'}</span>
                        </button>
                        <button type="button" class="mobile-tv-ctrl-btn" id="tvMobileGuideBtn" onclick="window.gameTV.toggleGuide()" aria-label="Guia de canais">
                            <i class="fa-solid fa-satellite-dish"></i><span>Canais</span>
                        </button>
                    </div>

                    <div id="tvGuideMenu" class="mobile-tv-sheet" role="dialog" aria-label="Guia de Canais Game TV">
                        <div class="mobile-tv-sheet-header">
                            <div>
                                <div class="mobile-tv-sheet-title"><i class="fa-solid fa-satellite-dish"></i> GUIA DE CANAIS (EPG)</div>
                                <div class="mobile-tv-sheet-subtitle">Escolha um canal ou filtre seu acervo</div>
                            </div>
                            <button type="button" id="btnCloseTvGuide" onclick="window.gameTV.toggleGuide()" class="close-btn mobile-tv-sheet-close" aria-label="Fechar guia"><i class="fa-solid fa-xmark"></i></button>
                        </div>
                        <div class="mobile-tv-sheet-body">
                            <div id="tvEPGChannelList" class="mobile-tv-epg-list"></div>
                            <div class="mobile-tv-section-head" style="margin-top:12px;">
                                <span><i class="fa-solid fa-filter"></i> PACOTE DE ASSINATURA</span>
                            </div>
                            <div class="mobile-tv-scope-grid">
                                <button type="button" class="tv-scope-chip ${tvState.currentTVScope === 'ALL' ? 'active' : ''}" data-tv-scope="ALL" onclick="window.gameTV.setScope('ALL')">Completo</button>
                                <button type="button" class="tv-scope-chip ${tvState.currentTVScope === 'BACKLOG' ? 'active' : ''}" data-tv-scope="BACKLOG" onclick="window.gameTV.setScope('BACKLOG')">Backlog</button>
                                <button type="button" class="tv-scope-chip ${tvState.currentTVScope === 'WISHLIST' ? 'active' : ''}" data-tv-scope="WISHLIST" onclick="window.gameTV.setScope('WISHLIST')">Desejados</button>
                                <button type="button" class="tv-scope-chip ${tvState.currentTVScope === 'ELITE' ? 'active' : ''}" data-tv-scope="ELITE" onclick="window.gameTV.setScope('ELITE')">Elite 85+</button>
                            </div>
                        </div>
                    </div>

                    <div id="tvGameVideosMenu" class="mobile-tv-sheet" role="dialog" aria-label="Catálogo Sob Demanda">
                        <div class="mobile-tv-sheet-header">
                            <div>
                                <div id="tvGameVideosTitle" class="mobile-tv-sheet-title is-info"><i class="fa-solid fa-film"></i> CATÁLOGO SOB DEMANDA</div>
                                <div class="mobile-tv-sheet-subtitle">Formato ou outro vídeo deste jogo</div>
                            </div>
                            <button type="button" onclick="window.gameTV.toggleGameVideosModal()" class="close-btn mobile-tv-sheet-close" aria-label="Fechar catálogo"><i class="fa-solid fa-xmark"></i></button>
                        </div>
                        <div id="tvGameVideosContent" class="mobile-tv-sheet-body"></div>
                    </div>

                    <div id="tvHistoryOverlay" class="mobile-tv-history-sheet" style="display:none;">
                        <div class="mobile-tv-sheet-header">
                            <div class="mobile-tv-sheet-title"><i class="fa-solid fa-clock-rotate-left"></i> HISTÓRICO DA SESSÃO</div>
                            <button type="button" onclick="document.getElementById('tvHistoryOverlay').style.display='none'" class="close-btn mobile-tv-sheet-close" aria-label="Fechar histórico"><i class="fa-solid fa-xmark"></i></button>
                        </div>
                        <div id="tvHistoryList" class="mobile-tv-sheet-body"></div>
                    </div>
                </div>
            `
        } else {
            tvBox.body.innerHTML = `
            <style>
                .tv-container:hover #tvSmartOverlay { bottom: 0px !important; }
                .decoder-pill {
                    font-family: var(--font-num, monospace); font-size: 0.56rem; font-weight: 800; padding: 2px 6px; border-radius: 4px; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.15); color: #cbd5e1; letter-spacing: 0.5px;
                }
                .decoder-pill.live { background: rgba(244,63,94,0.2); border-color: #f43f5e; color: #fb7185; }
                .decoder-pill.meta { background: rgba(16,185,129,0.2); border-color: #10b981; color: #34d399; }
                @keyframes tvTickerScroll {
                    0% { transform: translateX(0); }
                    100% { transform: translateX(-50%); }
                }
                .tv-ticker-track {
                    animation: tvTickerScroll ${tickerDurationSec}s linear infinite;
                }
                #tvTickerBar:hover .tv-ticker-track,
                #tvTickerBar:active .tv-ticker-track {
                    animation-play-state: paused;
                }
                .tv-container.is-player-maximized {
                    position: fixed !important;
                    inset: 0 !important;
                    width: 100vw !important;
                    height: 100vh !important;
                    z-index: 999999 !important;
                    background: #000 !important;
                }
                .epg-channel-row {
                    background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08); color: white; padding: 8px 12px; border-radius: 10px; cursor: pointer; display: flex; align-items: center; justify-content: space-between; gap: 12px; transition: all 0.2s;
                }
                .epg-channel-row:hover { background: rgba(244,63,94,0.25); border-color: rgba(244,63,94,0.6); }
                .epg-channel-row.active { background: rgba(244,63,94,0.35); border-color: #f43f5e; box-shadow: inset 3px 0 0 #f43f5e; }
                .epg-ch-badge { display: flex; flex-direction: column; min-width: 135px; flex-shrink: 0; }
                .epg-ch-num { font-family: var(--font-num, monospace); font-size: 0.65rem; color: #00ff9d; font-weight: 900; letter-spacing: 1px; }
                .epg-ch-name { font-size: 0.76rem; font-weight: 800; color: #fff; display: flex; align-items: center; gap: 6px; margin-top: 2px; }
                .epg-programs { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; border-left: 1px solid rgba(255,255,255,0.08); padding-left: 10px; }
                .epg-now { font-size: 0.75rem; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: flex; align-items: center; gap: 6px; }
                .epg-tag-live { font-size: 0.55rem; font-weight: 900; padding: 1px 5px; border-radius: 3px; background: #f43f5e; color: white; flex-shrink: 0; }
                .epg-next { font-size: 0.65rem; color: #9ca3af; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
                .epg-next span { color: #38bdf8; font-weight: 800; }
                .tv-scope-chip {
                    background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.12); color: #ccc; padding: 6px 8px; border-radius: 8px; font-weight: 700; font-size: 0.68rem; cursor: pointer; text-align: center; transition: all 0.2s;
                }
                .tv-scope-chip:hover { background: rgba(255,255,255,0.15); color: white; }
                .tv-scope-chip.active { background: rgba(14,165,233,0.25); border-color: #0ea5e9; color: #38bdf8; }
                .tv-ctrl-circle {
                    background: rgba(255,255,255,0.1); backdrop-filter: blur(10px); color: white; border: 1px solid rgba(255,255,255,0.12); width: 35px; height: 35px; border-radius: 50%; cursor: pointer; box-shadow: 0 4px 15px rgba(0,0,0,0.5); display: flex; justify-content: center; align-items: center; transition: all 0.2s;
                }
                .tv-ctrl-circle:hover { background: rgba(255,255,255,0.22); transform: translateY(-1px); }
                .tv-ctrl-primary { background: #f43f5e; border-color: #f43f5e; box-shadow: 0 4px 15px rgba(244,63,94,0.4); }
                .tv-ctrl-primary:hover { background: #be123c; }
                #tvProgressBarContainer:hover #tvProgressThumb { opacity: 1 !important; }
                #tvProgressBarContainer:hover #tvProgressBarFill { background: #fb7185 !important; }
                #tvProgressBarContainer:hover #tvProgressTime { opacity: 1 !important; }
            </style>
            <div class="tv-container" style="position:relative; width:100%; height:100%; overflow:hidden; user-select:none;">
                ${mediaHtml}
                <div id="tvClickShield" style="position:absolute; inset:0; z-index:2; cursor:pointer; background: repeating-linear-gradient(0deg, rgba(0,0,0,0.05) 0px, rgba(0,0,0,0.05) 1px, transparent 1px, transparent 3px);"></div>
                <div id="tvActionFeedback" style="position:absolute; top:50%; left:50%; transform:translate(-50%, -50%) scale(0.85); width:64px; height:64px; border-radius:50%; background:rgba(15,15,20,0.78); backdrop-filter:blur(8px); border:1px solid rgba(255,255,255,0.15); color:white; font-size:1.5rem; display:flex; justify-content:center; align-items:center; z-index:9996; pointer-events:none; opacity:0; transition:all 0.2s ease;"></div>
                <div id="tvOSD" style="position:absolute; top:16px; left:18px; z-index:9997; pointer-events:none; background:rgba(10,10,14,0.82); backdrop-filter:blur(8px); border-left:3px solid ${result.isSameGameZap ? '#38bdf8' : '#00ff9d'}; padding:7px 14px; border-radius:6px; font-family:var(--font-num, monospace); color:${result.isSameGameZap ? '#38bdf8' : '#00ff9d'}; font-size:0.75rem; font-weight:700; letter-spacing:1px; text-shadow:0 0 8px rgba(0,255,157,0.4); transition:opacity 0.6s ease;">
                    <div>${channelInfo.num} • ${channelInfo.label} // ${safePlatform}</div>
                    <div style="font-size:0.62rem; color:#cbd5e1; margin-top:2px;">${result.isSameGameZap ? '🔁 MAIS VÍDEOS DE' : 'NO AR'}: ${safeTitle} (${escapeHtml(result.format)})</div>
                </div>
                ${ostLowerThirdHtml}
                ${smartOverlayHtml}
                ${historyHtml}
                <div id="tvChannelWatermark" style="position:absolute; top:16px; right:20px; z-index:9997; pointer-events:none; opacity:0.55; font-size:0.9rem; font-weight:900; color:white; font-family:var(--font-num, sans-serif); text-shadow: 0 2px 10px rgba(0,0,0,0.8); display:flex; align-items:center; gap:6px;">
                    <i class="fa-solid fa-tower-broadcast" style="color:#f43f5e;"></i> <span>${channelInfo.num} • ${channelInfo.label}</span>
                </div>
                <div id="tvGuideMenu" role="dialog" aria-modal="true" aria-label="Guia de Canais Game TV" style="visibility:hidden; position:absolute; top:50%; left:50%; transform:translate(-50%, -50%) scale(0.95); opacity:0; pointer-events:none; z-index:99999; background:rgba(12,12,18,0.96); backdrop-filter:blur(16px); padding:12px 14px; border-radius:14px; border:1px solid rgba(255,255,255,0.14); display:flex; flex-direction:column; gap:6px; width:500px; max-width:95%; max-height:94%; overflow-y:auto; transition:opacity 0.22s ease, transform 0.22s ease; box-shadow:0 15px 45px rgba(0,0,0,0.9);">
                    <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid rgba(255,255,255,0.1); padding-bottom:6px;">
                        <div>
                            <div style="font-size:0.74rem; font-weight:900; color:#f43f5e; text-transform:uppercase; letter-spacing:1px; font-family:var(--font-num, monospace);"><i class="fa-solid fa-satellite-dish"></i> GUIA ELETRÔNICO DE PROGRAMAÇÃO (EPG)</div>
                            <div style="font-size:0.62rem; color:#9ca3af;">Selecione um canal para sintonizar a transmissão ao vivo</div>
                        </div>
                        <button type="button" onclick="window.gameTV.toggleGuide()" aria-label="Fechar guia" style="background:rgba(255,255,255,0.08); border:none; color:#fff; width:28px; height:28px; border-radius:50%; cursor:pointer; font-size:0.9rem;"><i class="fa-solid fa-xmark"></i></button>
                    </div>
                    <div id="tvEPGChannelList" style="display:flex; flex-direction:column; gap:4px;"></div>
                    <div style="font-size:0.64rem; font-weight:800; color:#38bdf8; text-transform:uppercase; letter-spacing:1px; margin-top:2px;"><i class="fa-solid fa-filter"></i> Pacote de Assinatura (Filtro de Acervo)</div>
                    <div style="display:grid; grid-template-columns:repeat(4, 1fr); gap:6px;">
                        <button type="button" class="tv-scope-chip ${tvState.currentTVScope === 'ALL' ? 'active' : ''}" onclick="window.gameTV.setScope('ALL')">Completo</button>
                        <button type="button" class="tv-scope-chip ${tvState.currentTVScope === 'BACKLOG' ? 'active' : ''}" onclick="window.gameTV.setScope('BACKLOG')">Backlog</button>
                        <button type="button" class="tv-scope-chip ${tvState.currentTVScope === 'WISHLIST' ? 'active' : ''}" onclick="window.gameTV.setScope('WISHLIST')">Desejados</button>
                        <button type="button" class="tv-scope-chip ${tvState.currentTVScope === 'ELITE' ? 'active' : ''}" onclick="window.gameTV.setScope('ELITE')">Elite 85+</button>
                    </div>
                </div>
                <div id="tvGameVideosMenu" style="visibility:hidden; position:absolute; top:50%; left:50%; transform:translate(-50%, -50%) scale(0.95); opacity:0; pointer-events:none; z-index:99999; background:rgba(12,12,18,0.96); backdrop-filter:blur(16px); padding:18px; border-radius:16px; border:1px solid rgba(56,189,248,0.3); display:flex; flex-direction:column; gap:8px; width:460px; max-width:94%; max-height:90%; overflow-y:auto; transition:opacity 0.22s ease, transform 0.22s ease; box-shadow:0 15px 45px rgba(0,0,0,0.92);">
                    <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid rgba(255,255,255,0.1); padding-bottom:8px;">
                        <div>
                            <div id="tvGameVideosTitle" style="font-size:0.78rem; font-weight:900; color:#38bdf8; text-transform:uppercase; letter-spacing:1px; font-family:var(--font-num, monospace);"><i class="fa-solid fa-film"></i> CATÁLOGO SOB DEMANDA</div>
                            <div style="font-size:0.65rem; color:#9ca3af;">Escolha o formato ou selecione qualquer vídeo disponível deste jogo</div>
                        </div>
                        <button onclick="window.gameTV.toggleGameVideosModal()" style="background:rgba(255,255,255,0.08); border:none; color:#fff; width:28px; height:28px; border-radius:50%; cursor:pointer; font-size:0.9rem;"><i class="fa-solid fa-xmark"></i></button>
                    </div>
                    <div id="tvGameVideosContent" style="display:flex; flex-direction:column; gap:8px;"></div>
                </div>
            </div>
            `
        }

        renderEPGRows()
        syncFullscreenUI()

        const tickerTrack = tvBox.body.querySelector('.tv-ticker-track')
        if (tickerTrack && tickerTrack.scrollWidth > 0) {
            const calibratedDuration = computeTickerDurationSeconds(tickerMessages, {
                measuredTotalWidthPx: tickerTrack.scrollWidth,
            })
            tickerTrack.style.animationDuration = `${calibratedDuration}s`
        }

        const clickShield = tvBox.body.querySelector('#tvClickShield')
        if (clickShield) {
            clickShield.onclick = () => {
                const guide = tvBox.body.querySelector('#tvGuideMenu')
                if (guide && guide.style.visibility === 'visible' && guide.style.opacity === '1') {
                    setGuideVisibility(false)
                    return
                }
                const videosModal = tvBox.body.querySelector('#tvGameVideosMenu')
                if (videosModal && videosModal.style.visibility === 'visible' && videosModal.style.opacity === '1') {
                    setGameVideosVisibility(false)
                    return
                }
                registerTimeout(
                    () => {
                        window.gameTV.togglePlayPause()
                    },
                    210,
                    'shieldClickTimer',
                )
            }
            clickShield.ondblclick = () => {
                clearNamedTimer('shieldClickTimer')
                window.gameTV.togglePlayerFullscreen()
            }
        }

        const btnDetail = tvBox.body.querySelector('#btnOpenGameDetailTV')
        if (btnDetail) {
            btnDetail.onclick = () => {
                tvState.wasAutoPausedByMinimize = !tvState.isTVPaused
                setPausedState(true)
                if (tvBox.isMobileFullscreen) {
                    tvBox.close()
                } else {
                    tvBox.minimize()
                }
                openGameDetails(result.game, Boolean(appStore.get().isSharedMode))
            }
        }

        const btnMoreVideos = tvBox.body.querySelector('#btnMoreGameVideosTV')
        if (btnMoreVideos) {
            btnMoreVideos.onclick = () => window.gameTV.toggleGameVideosModal()
        }

        const btnQuickPlay = tvBox.body.querySelector('#btnQuickPlayTV')
        if (btnQuickPlay) {
            btnQuickPlay.onclick = async () => {
                try {
                    btnQuickPlay.disabled = true
                    btnQuickPlay.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>'
                    await GameService.updateGame(result.game.id, { status: 'Jogando' })
                    result.game.status = 'Jogando'
                    const state = appStore.get()
                    const sIdx = (state.allGamesStats || []).findIndex((g) => g.id === result.game.id)
                    if (sIdx !== -1) state.allGamesStats[sIdx].status = 'Jogando'
                    const gIdx = (state.games || []).findIndex((g) => g.id === result.game.id)
                    if (gIdx !== -1) state.games[gIdx].status = 'Jogando'
                    appStore.setState({ games: state.games, allGamesStats: state.allGamesStats })
                    btnQuickPlay.innerHTML = '<i class="fa-solid fa-check"></i> Jogando!'
                    showToast(`${result.game.title} movido para Jogando!`, 'success')
                } catch {
                    showToast('Erro ao atualizar status do jogo.', 'error')
                }
            }
        }

        registerTimeout(
            () => {
                const osd = tvState.tvBox?.body?.querySelector('#tvOSD')
                if (osd) osd.style.opacity = '0'
            },
            5000,
            'osdHideTimeout',
        )

        const ostBanner = tvBox.body.querySelector('#tvOstLowerThird')
        if (ostBanner) {
            registerTimeout(
                () => {
                    if (ostBanner) ostBanner.style.left = '0px'
                },
                900,
                'ostShowTimeout',
            )
            registerTimeout(
                () => {
                    if (ostBanner) ostBanner.style.left = '-420px'
                },
                9500,
                'ostHideTimeout',
            )
            registerTimeout(
                () => {
                    if (ostBanner) {
                        ostBanner.style.left = '0px'
                        registerTimeout(
                            () => {
                                if (ostBanner) ostBanner.style.left = '-420px'
                            },
                            7000,
                            'ostReappearHideTimeout',
                        )
                    }
                },
                45000,
                'ostReappearTimeout',
            )
        }

        registerTimeout(() => triggerPrefetch(), 2500, 'prefetchTimeout')

        registerTimeout(
            () => {
                const overlay = tvState.tvBox?.body?.querySelector('#tvSmartOverlay')
                if (overlay) {
                    overlay.style.bottom = '0px'
                    registerTimeout(
                        () => {
                            if (overlay) overlay.style.bottom = '-150px'
                        },
                        22000,
                        'overlayHideTimeout',
                    )
                }
            },
            3000,
            'overlayShowTimeout',
        )

        if (result.type === 'artwork') {
            if (result.urls.length > 1) {
                let currentImgIndex = 0
                registerInterval(
                    () => {
                        if (tvState.isTVPaused || document.hidden) return
                        const container = tvState.tvBox?.body?.querySelector('#tvArtworkContainer')
                        if (!container) {
                            clearNamedTimer('artworkInterval')
                            return
                        }

                        currentImgIndex = (currentImgIndex + 1) % result.urls.length
                        const safeUrl = encodeURI(result.urls[currentImgIndex]).replace(/'/g, '%27')

                        const newDiv = document.createElement('div')
                        newDiv.className = 'kenburns-bg'
                        newDiv.style.backgroundImage = `url('${safeUrl}')`
                        newDiv.style.position = 'absolute'
                        newDiv.style.top = '0'
                        newDiv.style.left = '0'
                        newDiv.style.width = '100%'
                        newDiv.style.height = '100%'
                        newDiv.style.opacity = '0'
                        newDiv.style.transition = 'opacity 1.5s ease-in-out'

                        container.appendChild(newDiv)
                        registerTimeout(() => {
                            newDiv.style.opacity = '1'
                        }, 50)
                        registerTimeout(() => {
                            if (container.children.length > 1 && container.firstChild) {
                                container.removeChild(container.firstChild)
                            }
                        }, 2000)
                    },
                    10000,
                    'artworkInterval',
                )
            }
            mountArtworkYouTubeAudio(artworkTrackId, () => playNext())
        } else if (result.type === 'rawg') {
            const videoEl = tvBox.body.querySelector('#tvVideoPlayer')
            if (videoEl) {
                videoEl.muted = tvState.isTVMuted
                videoEl.onended = () => {
                    if (tvState.tvBox) playNext()
                }
                videoEl.onerror = () => {
                    if (tvState.tvBox) playNext()
                }
            }
        } else {
            mountNormalYouTubePlayer(result, () => playNext())
        }

        const formatTime = (seconds) => {
            if (!seconds || Number.isNaN(seconds)) return '00:00'
            const h = Math.floor(seconds / 3600)
            const m = Math.floor((seconds % 3600) / 60)
                .toString()
                .padStart(2, '0')
            const s = Math.floor(seconds % 60)
                .toString()
                .padStart(2, '0')
            return h > 0 ? `${h}:${m}:${s}` : `${m}:${s}`
        }

        registerInterval(
            () => {
                if (document.hidden || !tvState.tvBox || !tvState.tvBox.body) return
                const fill = tvState.tvBox.body.querySelector('#tvProgressBarFill')
                const timeEl = tvState.tvBox.body.querySelector('#tvProgressTime')
                if (!fill) return

                let percentage = 0
                let currentTime = 0
                let durationTime = 0

                if (
                    (result.type === 'youtube' || result.type === 'artwork') &&
                    window.tvPlayer &&
                    typeof window.tvPlayer.getCurrentTime === 'function' &&
                    typeof window.tvPlayer.getDuration === 'function'
                ) {
                    try {
                        currentTime = window.tvPlayer.getCurrentTime() || 0
                        durationTime = window.tvPlayer.getDuration() || 0
                        if (durationTime > 0) percentage = (currentTime / durationTime) * 100
                    } catch {
                        // Player ainda não pronto
                    }
                } else if (result.type === 'rawg') {
                    const videoEl = tvState.tvBox.body.querySelector('#tvVideoPlayer')
                    if (videoEl && videoEl.duration > 0) {
                        currentTime = videoEl.currentTime
                        durationTime = videoEl.duration
                        percentage = (currentTime / durationTime) * 100
                    }
                }

                fill.style.width = `${Math.min(100, Math.max(0, percentage))}%`
                if (timeEl && durationTime > 0) {
                    timeEl.innerText = `${formatTime(currentTime)} / ${formatTime(durationTime)}`
                }
            },
            500,
            'progressInterval',
        )
    } else {
        if (!Config.isProxyAvailable()) {
            renderStaticProxyNotice()
            return
        }

        tvBox.setTitle('Sem Sinal')
        tvBox.body.innerHTML =
            '<div style="display:flex; flex-direction:column; gap:12px; justify-content:center; align-items:center; height:100%; color: #666; font-family: var(--font-num); background: #000;"><span>Sinal Perdido (Sem vídeos encontrados)</span><button onclick="if(window.gameTV) window.gameTV.next()" style="background:#f43f5e; color:white; border:none; padding:6px 14px; border-radius:6px; cursor:pointer; font-family:var(--font-ui); font-weight:700;">Tentar Novamente</button></div>'

        const { allGamesStats, games } = appStore.get()
        const hasGames = (allGamesStats && allGamesStats.length > 0) || (games && games.length > 0)
        if (hasGames) {
            registerTimeout(
                () => {
                    if (tvState.tvBox) playNext()
                },
                5000,
                'retrySignalTimeout',
            )
        }
    }
}

const renderVaultNetworkBumper = async (sessionId, nextChannelMeta, nextResult) => {
    const tvBox = tvState.tvBox
    if (!tvBox || !tvBox.body) return false
    playBumperChord()

    const pool = getFilteredPool()
    const backlogGames = pool.filter((g) => g.status === 'Backlog')
    const nextTitle = nextResult?.game?.title ? escapeHtml(nextResult.game.title) : 'sua coleção'
    const quote =
        backlogGames.length > 0
            ? `Você possui ${backlogGames.length} jogos no Backlog esperando por você.`
            : 'Transmissão exclusiva para assinantes do Cofre.'

    tvBox.body.innerHTML = `
        <div style="width:100%; height:100%; background:#050507; color:#fff; display:flex; flex-direction:column; justify-content:center; align-items:center; padding:30px; text-align:center; font-family:var(--font-num, monospace); select-none;">
            <div style="font-size:1.3rem; font-weight:900; letter-spacing:4px; color:#fff; border:2px solid #fff; padding:6px 16px; margin-bottom:18px;">[ vault network ]</div>
            <div style="font-size:0.82rem; color:#a1a1aa; max-width:440px; line-height:1.5; font-family:var(--font-ui, sans-serif); margin-bottom:14px;">"${escapeHtml(quote)}"</div>
            <div style="font-size:0.7rem; color:#00ff9d; letter-spacing:2px; text-transform:uppercase;">A SEGUIR NO ${nextChannelMeta.num}: ${nextTitle}</div>
        </div>
    `

    await new Promise((r) => registerTimeout(r, 1450, 'bumperWaitTimeout'))
    return sessionId === tvState.currentZapSessionId && Boolean(tvState.tvBox)
}

const playNext = async (preferredGame = null, forceBumper = false, options = {}) => {
    const tvBox = tvState.tvBox
    if (!tvBox) return
    const { sameGameMode = false, forcedFormat = null } = options

    const sessionId = ++tvState.currentZapSessionId
    cleanupTVRuntime()

    if (!Config.isProxyAvailable()) {
        renderStaticProxyNotice()
        return
    }

    tvState.zapCounter += 1

    const channelInfo = CHANNEL_META[tvState.currentTVChannel] || CHANNEL_META.MIX
    tvBox.setTitle(
        sameGameMode && preferredGame
            ? `Buscando +Vídeos de ${preferredGame.title}...`
            : `Sintonizando ${channelInfo.num}...`,
    )

    tvBox.body.innerHTML =
        '<canvas id="tvStaticCanvas" style="position:absolute; top:0; left:0; width:100%; height:100%; z-index:99999;"></canvas>'

    const canvas = tvBox.body.querySelector('#tvStaticCanvas')
    if (canvas) {
        const ctx = canvas.getContext('2d', { alpha: false })
        canvas.width = canvas.offsetWidth || 640
        canvas.height = canvas.offsetHeight || 360
        const imgData = ctx.createImageData(canvas.width, canvas.height)
        const data = imgData.data

        registerInterval(
            () => {
                for (let i = 0; i < data.length; i += 4) {
                    const color = Math.random() * 255
                    data[i] = color
                    data[i + 1] = color
                    data[i + 2] = color
                    data[i + 3] = 255
                }
                ctx.putImageData(imgData, 0, 0)
            },
            40,
            'staticInterval',
        )
    }

    playStaticNoise()

    const startTime = Date.now()
    let result

    if (
        !preferredGame &&
        !sameGameMode &&
        !forcedFormat &&
        tvState.prefetchedItem &&
        tvState.prefetchedItem.channel === tvState.currentTVChannel &&
        tvState.prefetchedItem.scope === tvState.currentTVScope &&
        tvState.prefetchedItem.result
    ) {
        result = tvState.prefetchedItem.result
        tvState.prefetchedItem = null
    } else {
        tvState.prefetchedItem = null
        result = await pickRandomGameWithVideo(sessionId, false, preferredGame, {
            sameGameMode,
            forcedFormat,
        })
    }

    if (sessionId !== tvState.currentZapSessionId || !tvState.tvBox) return

    const elapsed = Date.now() - startTime
    if (elapsed < 380) {
        await new Promise((r) => registerTimeout(r, 380 - elapsed, 'staticMinWaitTimeout'))
    }

    if (sessionId !== tvState.currentZapSessionId || !tvState.tvBox) return
    clearNamedTimer('staticInterval')

    if (result && !sameGameMode && (forceBumper || tvState.zapCounter % 4 === 0)) {
        const stillValid = await renderVaultNetworkBumper(sessionId, channelInfo, result)
        if (!stillValid) return
    }

    if (result) {
        recordHistoryEntry(result)
    }
    renderTVResult(result)
}

window.gameTV = {
    toggle: async () => {
        if (tvState.tvBox) {
            tvState.tvBox.close()
            return
        }

        // Lazy-load da YouTube IFrame API somente ao abrir a Game TV (zero custo no boot)
        ensureYouTubeAPI()
        refreshEPGSchedule()

        if (window.innerWidth <= 767) {
            const existing = document.getElementById('mobileGameTVModal')
            if (existing) existing.remove()

            const overlay = document.createElement('div')
            overlay.id = 'mobileGameTVModal'
            overlay.className = 'mobile-tv-overlay'
            overlay.setAttribute('role', 'dialog')
            overlay.setAttribute('aria-modal', 'true')
            overlay.setAttribute('aria-label', 'Game TV')
            overlay.innerHTML = `
                <div class="mobile-tv-header">
                    <div class="mobile-tv-header-title">
                        <i class="fa-solid fa-tv"></i>
                        <span id="mobileTvHeaderTitle">GAME TV</span>
                    </div>
                    <button type="button" id="btnCloseMobileGameTV" class="close-btn mobile-tv-close-btn" aria-label="Fechar Game TV">&times;</button>
                </div>
                <div id="mobileTvBody" class="mobile-tv-body"></div>
            `
            document.body.appendChild(overlay)
            document.body.style.overflow = 'hidden'

            const bodyEl = overlay.querySelector('#mobileTvBody')
            const titleEl = overlay.querySelector('#mobileTvHeaderTitle')
            const closeMobileTV = () => {
                teardownTVSession()
                overlay.remove()
                document.body.style.overflow = ''
                syncBottomNavGameTVState(false)
            }

            overlay.querySelector('#btnCloseMobileGameTV')?.addEventListener('click', closeMobileTV)
            syncBottomNavGameTVState(true)
            attachTVGlobalListeners()

            tvState.tvBox = {
                isMobileFullscreen: true,
                body: bodyEl,
                min: false,
                setTitle: (t) => {
                    if (titleEl) titleEl.textContent = String(t || 'GAME TV')
                },
                close: closeMobileTV,
                minimize: () => {},
                maximize: () => {},
            }

            playNext()
            return
        }

        try {
            await loadScriptOnce(PINNED_CDN_URLS.WINBOX, () => typeof window.WinBox === 'function')
        } catch (err) {
            console.error('Erro ao carregar WinBox sob demanda:', err)
            showToast('Não foi possível abrir a Game TV (WinBox indisponível offline).', 'error')
            return
        }

        if (tvState.tvBox) return

        const vw = Math.min(760, Math.max(540, window.innerWidth - 32))
        const vh = Math.min(window.innerHeight - 36, Math.max(470, Math.round((vw * 9) / 16)))

        attachTVGlobalListeners()

        tvState.tvBox = new window.WinBox({
            title: 'Game TV',
            background: '#e11d48',
            border: 4,
            width: `${vw}px`,
            height: `${vh}px`,
            x: 'right',
            y: 'bottom',
            onminimize: function () {
                if (!tvState.isTVPaused) {
                    tvState.wasAutoPausedByMinimize = true
                    setPausedState(true)
                }
            },
            onrestore: function () {
                if (tvState.wasAutoPausedByMinimize) {
                    tvState.wasAutoPausedByMinimize = false
                    setPausedState(false)
                }
            },
            onclose: function () {
                teardownTVSession()
            },
        })

        tvState.tvBox.addControl({
            index: 0,
            class: 'wb-next',
            image: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='white'><path d='M4 18l8.5-6L4 6v12zm9-12v12l8.5-6L13 6z'/></svg>",
            click: function () {
                playNext()
            },
        })

        playNext()
    },
    next: () => {
        if (!tvState.tvBox) return
        const sched = tvState.epgSchedule[tvState.currentTVChannel]
        let nextScheduledGame = sched?.nextGame || null
        if (nextScheduledGame && nextScheduledGame.title === tvState.currentActiveResult?.game?.title) {
            nextScheduledGame = null
        }
        if (sched) {
            tvState.epgSchedule[tvState.currentTVChannel] = null
        }
        playNext(nextScheduledGame)
    },
    moreOfCurrentGame: () => {
        if (!tvState.tvBox) return
        setGameVideosVisibility(false)
        const currentGame = tvState.currentActiveResult?.game
        if (!currentGame) {
            playNext()
            return
        }
        playNext(currentGame, false, { sameGameMode: true })
    },
    toggleGameVideosModal: () => {
        const tvBox = tvState.tvBox
        if (!tvBox || !tvBox.body) return
        const modal = tvBox.body.querySelector('#tvGameVideosMenu')
        if (!modal) return
        const isVisible = modal.style.visibility === 'visible' && modal.style.opacity === '1'
        setGameVideosVisibility(!isVisible)
    },
    playGameInFormat: (formatName) => {
        if (!tvState.tvBox) return
        setGameVideosVisibility(false)
        const currentGame = tvState.currentActiveResult?.game
        if (!currentGame) return
        playNext(currentGame, false, { sameGameMode: true, forcedFormat: formatName })
    },
    playSpecificCandidate: (videoId) => {
        if (!tvState.tvBox || !tvState.currentActiveResult?.game || !videoId) return
        setGameVideosVisibility(false)
        tvState.currentZapSessionId += 1
        const updatedResult = {
            ...tvState.currentActiveResult,
            type: 'youtube',
            id: videoId,
            url: `https://www.youtube.com/embed/${videoId}?autoplay=1&controls=0&fs=1&modestbranding=1&enablejsapi=1&disablekb=1&rel=0&iv_load_policy=3`,
            isSameGameZap: true,
        }
        recordHistoryEntry(updatedResult)
        renderTVResult(updatedResult)
    },
    prev: () => {
        if (!tvState.tvBox) return
        const previous = goHistoryBack()
        if (!previous) return
        tvState.currentZapSessionId += 1
        renderTVResult(previous)
    },
    togglePlayPause: () => {
        const tvBox = tvState.tvBox
        if (!tvBox) return
        let currentlyPaused = tvState.isTVPaused
        if (window.tvPlayer && typeof window.tvPlayer.getPlayerState === 'function' && window.YT?.PlayerState) {
            try {
                const ytState = window.tvPlayer.getPlayerState()
                if (ytState === window.YT.PlayerState.PLAYING) currentlyPaused = false
                else if (ytState === window.YT.PlayerState.PAUSED) currentlyPaused = true
            } catch {
                // Fallback para flag booleana
            }
        } else {
            const videoEl = tvBox.body?.querySelector('#tvVideoPlayer')
            if (videoEl) currentlyPaused = videoEl.paused
        }

        const nextPaused = !currentlyPaused
        setPausedState(nextPaused)
        flashActionFeedback(nextPaused ? 'fa-solid fa-pause' : 'fa-solid fa-play')
    },
    toggleMute: () => {
        if (!tvState.tvBox) return
        tvState.isTVMuted = !tvState.isTVMuted
        applyMuteStateToActivePlayer()
        flashActionFeedback(tvState.isTVMuted ? 'fa-solid fa-volume-xmark' : 'fa-solid fa-volume-high')
    },
    toggleTicker: () => {
        const tvBox = tvState.tvBox
        if (!tvBox || !tvBox.body) return
        tvState.isTickerVisible = !tvState.isTickerVisible
        const bar = tvBox.body.querySelector('#tvTickerBar')
        if (bar) bar.style.display = tvState.isTickerVisible ? 'flex' : 'none'
    },
    togglePlayerFullscreen: (forceState) => {
        const tvBox = tvState.tvBox
        if (!tvBox || !tvBox.body) return
        const nextState = typeof forceState === 'boolean' ? forceState : !tvState.isPlayerMaximized
        tvState.isPlayerMaximized = nextState

        if (nextState) {
            setGuideVisibility(false)
            setGameVideosVisibility(false)
            const hist = tvBox.body.querySelector('#tvHistoryOverlay')
            if (hist) hist.style.display = 'none'
        }

        syncFullscreenUI()

        if (nextState) {
            const targetEl = tvBox.isMobileFullscreen
                ? tvBox.body.querySelector('#mobileTvStage') || document.getElementById('mobileGameTVModal')
                : tvBox.body.querySelector('.tv-container') || tvBox.body

            try {
                const videoEl = tvBox.body.querySelector('#tvVideoPlayer')
                if (targetEl && typeof targetEl.requestFullscreen === 'function') {
                    Promise.resolve(targetEl.requestFullscreen()).catch(() => {})
                } else if (targetEl && typeof targetEl.webkitRequestFullscreen === 'function') {
                    targetEl.webkitRequestFullscreen()
                } else if (videoEl && typeof videoEl.webkitEnterFullscreen === 'function') {
                    videoEl.webkitEnterFullscreen()
                }
            } catch {
                // Fallback CSS .is-player-maximized permanece ativo
            }

            try {
                if (window.screen?.orientation && typeof window.screen.orientation.lock === 'function') {
                    Promise.resolve(window.screen.orientation.lock('landscape')).catch(() => {})
                }
            } catch {
                // Ignora recusa de orientation lock
            }
        } else {
            exitNativeFullscreenSafe()
        }
    },
    showHistory: () => {
        const tvBox = tvState.tvBox
        const overlay = tvBox?.body?.querySelector('#tvHistoryOverlay') || document.getElementById('tvHistoryOverlay')
        const listContainer = tvBox?.body?.querySelector('#tvHistoryList') || document.getElementById('tvHistoryList')
        if (!overlay || !listContainer) return

        if (overlay.style.display === 'flex') {
            overlay.style.display = 'none'
            return
        }

        setGuideVisibility(false)
        setGameVideosVisibility(false)

        const historyItems = getHistoryItems()
        if (historyItems.length === 0) {
            listContainer.innerHTML =
                '<div style="text-align:center; color:#aaa; margin-top:20px;">Nenhum vídeo no histórico ainda.</div>'
        } else {
            const reversedHtml = [...historyItems]
                .reverse()
                .map((item, index) => {
                    const realIndex = historyItems.length - 1 - index
                    const iconClass =
                        item.type === 'youtube'
                            ? 'fa-brands fa-youtube'
                            : item.type === 'artwork'
                                ? 'fa-solid fa-palette'
                                : 'fa-solid fa-film'
                    return `
                <div onclick="if(window.gameTV) window.gameTV.playHistory(${realIndex})" style="background:rgba(255,255,255,0.1); padding:10px 15px; border-radius:8px; cursor:pointer; display:flex; justify-content:space-between; align-items:center; transition:background 0.2s;" onmouseover="this.style.background='rgba(225, 29, 72, 0.4)'" onmouseout="this.style.background='rgba(255,255,255,0.1)'">
                    <div>
                        <div style="font-weight:bold; font-size:0.9rem;">${escapeHtml(item.game.title)}</div>
                        <div style="font-size:0.75rem; color:#aaa; text-transform:uppercase;"><i class="${iconClass}"></i> ${escapeHtml(item.format)}</div>
                    </div>
                    <i class="fa-solid fa-play" style="color:#f43f5e;"></i>
                </div>
                `
                })
                .join('')
            listContainer.innerHTML = reversedHtml
        }

        overlay.style.display = 'flex'
    },
    playHistory: (index) => {
        const chosen = jumpToHistoryIndex(index)
        if (!chosen) return
        tvState.currentZapSessionId += 1
        renderTVResult(chosen)
    },
    toggleGuide: () => {
        const tvBox = tvState.tvBox
        if (!tvBox || !tvBox.body) return
        const guide = tvBox.body.querySelector('#tvGuideMenu')
        if (!guide) return
        const isVisible = guide.style.visibility === 'visible' && guide.style.opacity === '1'
        setGuideVisibility(!isVisible)
    },
    setChannel: (channelName) => {
        if (!tvState.tvBox) return
        const sched = tvState.epgSchedule[channelName]
        let scheduledGame = sched?.nowGame || null
        if (scheduledGame && scheduledGame.title === tvState.currentActiveResult?.game?.title) {
            scheduledGame = sched?.nextGame || null
        }
        tvState.epgSchedule[channelName] = null
        tvState.currentTVChannel = channelName
        tvState.prefetchedItem = null
        setGuideVisibility(false)
        playNext(scheduledGame, true)
    },
    setScope: (scopeName) => {
        if (!tvState.tvBox) return
        tvState.currentTVScope = scopeName
        tvState.prefetchedItem = null
        tvState.epgSchedule = {}
        refreshEPGSchedule()
        setGuideVisibility(false)
        playNext(null, true)
    },
    seekProgress: (event) => {
        const tvBox = tvState.tvBox
        if (!tvBox) return
        const container = tvBox.body.querySelector('#tvProgressBarContainer')
        if (!container) return

        const rect = container.getBoundingClientRect()
        const percentage = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))

        if (window.tvPlayer && window.tvPlayer.getDuration && window.tvPlayer.seekTo) {
            const duration = window.tvPlayer.getDuration()
            if (duration > 0) {
                window.tvPlayer.seekTo(duration * percentage, true)
            }
        } else {
            const videoEl = tvBox.body.querySelector('#tvVideoPlayer')
            if (videoEl && videoEl.duration > 0) {
                videoEl.currentTime = videoEl.duration * percentage
            }
        }
    },
}
