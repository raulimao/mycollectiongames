import { appStore } from '../store.js'
import { buildCommandItems, filterCommandItems } from '../../utils/commandPalette.js'
import { escapeHtml } from '../../utils/sanitize.js'
import { modalFocusManager, openFeedbackModal } from './modals.js'
import { openGameDetails } from './gameDetailModal.js'

let activeIndex = 0
let currentFlatItems = []
let paletteInitialized = false

const getPaletteModal = () => document.getElementById('commandPaletteModal')

const executeCommandItem = (item) => {
    if (!item || !item.action) return
    closeCommandPalette()

    const { type } = item.action
    const state = appStore.get()

    if (type === 'tab') {
        const tabBtn = document.querySelector(`#desktopSidebar button.tab-btn[data-tab="${item.action.tab}"]`)
        if (tabBtn) {
            tabBtn.click()
        } else {
            appStore.setState({ filter: item.action.tab, activePlatform: null, activeStatus: null })
        }
        return
    }

    if (type === 'tv') {
        if (window.gameTV && typeof window.gameTV.toggle === 'function') {
            window.gameTV.toggle()
        }
        return
    }

    if (type === 'toggle-view-mode') {
        if (typeof window.toggleViewMode === 'function') {
            window.toggleViewMode()
        }
        return
    }

    if (type === 'analytics') {
        const desktopToggle = document.getElementById('btnToggleDesktopAnalytics')
        const mobileToggle = document.getElementById('btnToggleMobileDashboard')
        if (window.innerWidth <= 767 && mobileToggle) {
            mobileToggle.click()
        } else if (desktopToggle) {
            desktopToggle.click()
        }
        return
    }

    if (type === 'compare') {
        const compareBtn = document.getElementById('btnSidebarCompare') || document.getElementById('btnCompare')
        if (compareBtn) compareBtn.click()
        return
    }

    if (type === 'filters') {
        const filterBtn = document.getElementById('btnOpenFilters')
        if (filterBtn) filterBtn.click()
        return
    }

    if (type === 'add-game') {
        const addBtn = document.getElementById('btnOpenAddModal')
        if (addBtn) addBtn.click()
        return
    }

    if (type === 'export-excel') {
        const exportBtn = document.getElementById('btnSidebarExport')
        if (exportBtn) {
            exportBtn.click()
        } else if (typeof window.exportData === 'function') {
            window.exportData()
        }
        return
    }

    if (type === 'feedback') {
        openFeedbackModal()
        return
    }

    if (type === 'game') {
        const pool = [...(state.games || []), ...(state.allGamesStats || [])]
        const target = pool.find((g) => String(g.id) === String(item.action.gameId))
        if (target) {
            openGameDetails(target, Boolean(state.isSharedMode))
        }
    }
}

const renderPaletteResults = (query = '') => {
    const listEl = document.getElementById('commandPaletteList')
    if (!listEl) return

    const state = appStore.get()
    const gamesSource =
        Array.isArray(state.allGamesStats) && state.allGamesStats.length > 0 ? state.allGamesStats : state.games || []

    const allItems = buildCommandItems({
        games: gamesSource,
        isSharedMode: Boolean(state.isSharedMode),
        isLoggedIn: Boolean(state.user),
    })

    const { actions, games, flat } = filterCommandItems(allItems, query, 12)
    currentFlatItems = flat
    activeIndex = flat.length > 0 ? Math.min(activeIndex, flat.length - 1) : 0

    if (flat.length === 0) {
        listEl.innerHTML = `
            <div class="cmd-palette-empty">
                <i class="fa-solid fa-magnifying-glass"></i>
                <span>Nenhum comando ou jogo encontrado para "${escapeHtml(query)}".</span>
            </div>
        `
        return
    }

    let globalIdx = 0
    const buildGroup = (label, items) => {
        if (!items.length) return ''
        const rows = items
            .map((item) => {
                const idx = globalIdx++
                const isActive = idx === activeIndex
                const badge =
                    item.group === 'game'
                        ? `<span class="cmd-palette-meta">${escapeHtml(item.platform || '')}</span>`
                        : `<span class="cmd-palette-meta">Ação</span>`
                return `
                    <button type="button"
                            class="cmd-palette-item${isActive ? ' is-active' : ''}"
                            role="option"
                            aria-selected="${isActive ? 'true' : 'false'}"
                            data-cmd-index="${idx}"
                            data-cmd-id="${escapeHtml(item.id)}">
                        <span class="cmd-palette-item-icon"><i class="${escapeHtml(item.icon)}"></i></span>
                        <span class="cmd-palette-item-body">
                            <span class="cmd-palette-item-title">${escapeHtml(item.title)}</span>
                            <span class="cmd-palette-item-sub">${escapeHtml(item.subtitle || '')}</span>
                        </span>
                        ${badge}
                    </button>
                `
            })
            .join('')
        return `<div class="cmd-palette-group"><div class="cmd-palette-group-title">${label}</div>${rows}</div>`
    }

    listEl.innerHTML = buildGroup('Ações Rápidas', actions) + buildGroup('Jogos', games)

    listEl.querySelectorAll('.cmd-palette-item').forEach((btn) => {
        btn.addEventListener('click', () => {
            const idx = Number(btn.dataset.cmdIndex)
            const chosen = currentFlatItems[idx]
            if (chosen) executeCommandItem(chosen)
        })
        btn.addEventListener('mouseenter', () => {
            const idx = Number(btn.dataset.cmdIndex)
            if (!Number.isNaN(idx)) {
                activeIndex = idx
                updateActiveSelection(listEl)
            }
        })
    })
}

const updateActiveSelection = (listEl) => {
    if (!listEl) return
    listEl.querySelectorAll('.cmd-palette-item').forEach((el) => {
        const idx = Number(el.dataset.cmdIndex)
        const isCurrent = idx === activeIndex
        el.classList.toggle('is-active', isCurrent)
        el.setAttribute('aria-selected', isCurrent ? 'true' : 'false')
        if (isCurrent && typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({ block: 'nearest' })
        }
    })
}

export const openCommandPalette = () => {
    const modal = getPaletteModal()
    if (!modal) return

    activeIndex = 0
    const input = document.getElementById('commandPaletteInput')
    if (input) input.value = ''

    renderPaletteResults('')
    modal.classList.remove('hidden')
    modalFocusManager.rememberAndFocus(modal, '#commandPaletteInput')
}

export const closeCommandPalette = () => {
    const modal = getPaletteModal()
    if (!modal || modal.classList.contains('hidden')) return
    const input = document.getElementById('commandPaletteInput')
    if (input && document.activeElement === input) input.blur()
    modal.classList.add('hidden')
    modalFocusManager.restoreFocus(modal)
}

export const initCommandPalette = () => {
    if (paletteInitialized) return
    paletteInitialized = true

    const modal = getPaletteModal()
    const input = document.getElementById('commandPaletteInput')
    const triggerBtn = document.getElementById('btnOpenCommandPalette')

    if (triggerBtn) {
        triggerBtn.addEventListener('click', () => openCommandPalette())
    }

    if (modal) {
        modal.addEventListener('click', (event) => {
            if (event.target === modal) closeCommandPalette()
        })
        const closeBtn = modal.querySelector('#btnCloseCommandPalette')
        if (closeBtn) closeBtn.addEventListener('click', () => closeCommandPalette())
    }

    if (input) {
        input.addEventListener('input', () => {
            activeIndex = 0
            renderPaletteResults(input.value)
        })

        input.addEventListener('keydown', (event) => {
            const listEl = document.getElementById('commandPaletteList')
            if (event.key === 'ArrowDown') {
                event.preventDefault()
                if (currentFlatItems.length > 0) {
                    activeIndex = (activeIndex + 1) % currentFlatItems.length
                    updateActiveSelection(listEl)
                }
            } else if (event.key === 'ArrowUp') {
                event.preventDefault()
                if (currentFlatItems.length > 0) {
                    activeIndex = (activeIndex - 1 + currentFlatItems.length) % currentFlatItems.length
                    updateActiveSelection(listEl)
                }
            } else if (event.key === 'Enter') {
                event.preventDefault()
                const chosen = currentFlatItems[activeIndex]
                if (chosen) executeCommandItem(chosen)
            } else if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                closeCommandPalette()
            }
        })
    }

    document.addEventListener('keydown', (event) => {
        const isCmdK = (event.ctrlKey || event.metaKey) && String(event.key || '').toLowerCase() === 'k'
        if (!isCmdK) return

        const appContainer = document.getElementById('appContainer')
        if (appContainer && appContainer.classList.contains('hidden')) return

        event.preventDefault()
        const currentModal = getPaletteModal()
        if (currentModal && !currentModal.classList.contains('hidden')) {
            closeCommandPalette()
        } else {
            openCommandPalette()
        }
    })
}

window.openCommandPalette = openCommandPalette
window.closeCommandPalette = closeCommandPalette
