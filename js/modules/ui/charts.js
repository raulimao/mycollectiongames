import { appStore } from '../store.js'
import { DISTINCT_COLORS, getStatusChartColors } from '../../utils/chartHelpers.js'
import { computeHLTBTimeStats } from '../../utils/hltbStats.js'
import { runViewTransition } from '../../utils/uiHelpers.js'

export const calculateInvestment = (games) => {
    return games.filter((g) => g.status !== 'Desejado').reduce((acc, g) => acc + (Number(g.price_paid) || 0), 0)
}

export const formatMoney = (value) =>
    Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

export const switchChart = (mode) => {
    runViewTransition(() => {
        const tabs = document.querySelectorAll('.chart-tab')
        tabs.forEach((b) => b.classList.remove('active'))

        if (mode === 'platform' && tabs[0]) tabs[0].classList.add('active')
        if (mode === 'status' && tabs[1]) tabs[1].classList.add('active')
        if (mode === 'dna' && tabs[2]) tabs[2].classList.add('active')
        if (mode === 'cost' && tabs[3]) tabs[3].classList.add('active')

        appStore.setState({ chartMode: mode })
    })
}

export const clearChartFilter = () => {
    appStore.setState({ activePlatform: null, activeStatus: null, paginationLimit: 0 })
}

window.switchChart = switchChart
window.clearChartFilter = clearChartFilter

const generateVisitorKPI = (total, taxa, visibleTabCount = total) => {
    const scopeNote =
        visibleTabCount !== total
            ? `<div style="font-size: 0.72rem; color: var(--text-muted); margin-top: 4px;">${visibleTabCount} exibidos nesta aba</div>`
            : ''
    return `
    <div class="kpi-card"><div><span class="kpi-label">Jogos na Base</span><div class="kpi-value">${total}</div>${scopeNote}</div><i class="fa-solid fa-layer-group fa-2x" style="opacity:0.2;"></i></div>
    <div class="kpi-card"><div style="width:100%"><span class="kpi-label">Conclusão da Base</span><div style="display:flex; justify-content:space-between; align-items:center"><div class="kpi-value" style="color:var(--success)">${taxa}%</div><i class="fa-solid fa-trophy fa-2x" style="opacity:0.2;"></i></div><div class="progress-container"><div class="progress-bar" style="width: ${taxa}%; background:var(--success)"></div></div></div></div>`
}

const generateOwnerKPI = (investLiq, taxa, recuperado, lucroReal) => {
    const lucroStr = lucroReal >= 0 ? `+${formatMoney(lucroReal)}` : `${formatMoney(lucroReal)}`
    const lucroColor = lucroReal >= 0 ? '#10b981' : '#ef4444'
    const lucroTitle = lucroReal >= 0 ? 'Lucro em Vendas' : 'Prejuízo em Vendas'

    return `
    <div class="kpi-card"><div><span class="kpi-label">Investimento Líquido</span><div class="kpi-value">${investLiq}</div></div><i class="fa-solid fa-wallet fa-2x" style="opacity:0.2; color:#FFD700"></i></div>
    <div class="kpi-card"><div style="width: 100%"><span class="kpi-label">Taxa de Conclusão</span><div style="display:flex; justify-content:space-between; align-items:baseline"><span class="kpi-value" style="color:var(--primary)">${taxa}%</span></div><div class="progress-container"><div class="progress-bar" style="width: ${taxa}%"></div></div></div></div>
    <div class="kpi-card">
        <div>
            <span class="kpi-label">Retorno Vendas</span>
            <div class="kpi-value" style="color:var(--success)">${recuperado}</div>
            <div style="font-size: 0.75rem; color: ${lucroColor}; margin-top: 4px; font-weight: bold;">
                <i class="fa-solid ${lucroReal >= 0 ? 'fa-arrow-trend-up' : 'fa-arrow-trend-down'}"></i> ${lucroStr} (${lucroTitle})
            </div>
        </div>
        <i class="fa-solid fa-hand-holding-dollar fa-2x" style="opacity:0.2; color:var(--success)"></i>
    </div>`
}

export const renderKPIs = (allGames = [], isShared = false, currentFilter = 'collection', filteredGamesForTime = null) => {
    const kpiContainer = document.getElementById('kpi-container')

    // --- TIME STATS RE-INTEGRATION (Público: Dono e Modo Visitante) ---
    const timeStatsContainer = document.getElementById('timeStatsContainer')
    if (timeStatsContainer) {
        const sourceForTime = filteredGamesForTime || allGames
        const { gamesWithData, mainHours, extraHours, compHours, playedHours } = computeHLTBTimeStats(sourceForTime)

        if (gamesWithData === 0) {
            timeStatsContainer.style.display = 'none'
            timeStatsContainer.innerHTML = ''
        } else {
            timeStatsContainer.style.display = ''
            timeStatsContainer.innerHTML = `
                <div class="time-stats-grid">
                    <div class="time-stat-item is-purple" title="Tempo estimado para finalizar apenas a campanha principal de todos os jogos na base">
                        <div class="time-stat-icon is-purple">
                            <i class="fa-solid fa-clock"></i>
                        </div>
                        <div class="time-stat-text">
                            <span class="time-stat-label is-purple">História Principal</span>
                            <strong class="time-stat-value">${mainHours}<span>h</span></strong>
                        </div>
                    </div>

                    <div class="time-stat-item is-blue" title="Tempo estimado com extras para todos os jogos">
                        <div class="time-stat-icon is-blue">
                            <i class="fa-solid fa-layer-group"></i>
                        </div>
                        <div class="time-stat-text">
                            <span class="time-stat-label is-blue">História + Extras</span>
                            <strong class="time-stat-value">${extraHours}<span>h</span></strong>
                        </div>
                    </div>

                    <div class="time-stat-item is-gold" title="Tempo estimado para completar 100% de todos os jogos">
                        <div class="time-stat-icon is-gold">
                            <i class="fa-solid fa-trophy"></i>
                        </div>
                        <div class="time-stat-text">
                            <span class="time-stat-label is-gold">Completista (100%)</span>
                            <strong class="time-stat-value">${compHours}<span>h</span></strong>
                        </div>
                    </div>

                    <div class="time-stat-item is-green" title="Estimativa de horas dos jogos já zerados ou jogando">
                        <div class="time-stat-icon is-green">
                            <i class="fa-solid fa-gamepad"></i>
                        </div>
                        <div class="time-stat-text">
                            <span class="time-stat-label is-green">Horas Jogadas</span>
                            <strong class="time-stat-value">${playedHours}<span>h</span></strong>
                        </div>
                    </div>
                </div>
            `
        }
    }

    if (!kpiContainer) return
    const jogosNaBase = allGames.filter((g) => g.status !== 'Desejado' && g.status !== 'Vendido')
    const jogosDesejados = allGames.filter((g) => g.status === 'Desejado')
    const jogosAVenda = allGames.filter((g) => g.status === 'À venda')
    const finalizados = jogosNaBase.filter((g) => ['Jogo Zerado', 'Platinado'].includes(g.status)).length
    const totalBaseCount = jogosNaBase.length
    const taxaConclusao = totalBaseCount > 0 ? Math.round((finalizados / totalBaseCount) * 100) : 0

    const totalInvestido = calculateInvestment(jogosNaBase)

    const jogosVendidos = allGames.filter((g) => g.status === 'Vendido')
    const totalRecuperado = jogosVendidos.reduce((acc, g) => acc + (Number(g.price_sold) || 0), 0)
    const custoVendidos = jogosVendidos.reduce((acc, g) => acc + (Number(g.price_paid) || 0), 0)
    const lucroReal = totalRecuperado - custoVendidos

    if (isShared) {
        const visibleTabCount = Array.isArray(filteredGamesForTime) ? filteredGamesForTime.length : totalBaseCount
        kpiContainer.innerHTML = generateVisitorKPI(totalBaseCount, taxaConclusao, visibleTabCount)
    } else if (currentFilter === 'wishlist') {
        const estimativa = jogosDesejados.reduce((acc, g) => acc + (Number(g.price_paid) || 0), 0)
        kpiContainer.innerHTML = `<div class="kpi-card"><div><span class="kpi-label">Na Lista</span><div class="kpi-value" style="color:var(--warning)">${jogosDesejados.length}</div></div><i class="fa-solid fa-star fa-2x" style="opacity:0.2; color:var(--warning)"></i></div><div class="kpi-card"><div><span class="kpi-label">Custo Estimado</span><div class="kpi-value">${formatMoney(estimativa)}</div></div><i class="fa-solid fa-tag fa-2x" style="opacity:0.2;"></i></div><div class="kpi-card" style="opacity: 0.5"><div><span class="kpi-label">Saldo Atual</span><div class="kpi-value">${formatMoney(totalInvestido - totalRecuperado)}</div></div></div>`
    } else if (currentFilter === 'store') {
        const potencial = jogosAVenda.reduce((acc, g) => acc + (Number(g.price_sold) || 0), 0)
        kpiContainer.innerHTML = `<div class="kpi-card"><div><span class="kpi-label">Itens à Venda</span><div class="kpi-value" style="color:var(--success)">${jogosAVenda.length}</div></div><i class="fa-solid fa-shop fa-2x" style="opacity:0.2; color:var(--success)"></i></div><div class="kpi-card"><div><span class="kpi-label">Receita Estimada</span><div class="kpi-value" style="color:var(--success)">${formatMoney(potencial)}</div></div><i class="fa-solid fa-sack-dollar fa-2x" style="opacity:0.2;"></i></div><div class="kpi-card" style="opacity: 0.5"><div><span class="kpi-label">Ticket Médio</span><div class="kpi-value">${jogosAVenda.length ? formatMoney(potencial / jogosAVenda.length) : 'R$ 0'}</div></div></div>`
    } else {
        kpiContainer.innerHTML = generateOwnerKPI(
            formatMoney(totalInvestido - totalRecuperado),
            taxaConclusao,
            formatMoney(totalRecuperado),
            lucroReal
        )
    }
}

let chartInstance = null
let currentChartMode = null

export const renderChart = (games, mode = 'platform', context = 'collection', allGames = []) => {
    const ctx = document.getElementById('collectionChart')
    if (!ctx) return
    if (!games || games.length === 0) {
        if (chartInstance) {
            chartInstance.destroy()
            chartInstance = null
            currentChartMode = null
        }
        return
    }
    if (chartInstance && currentChartMode !== mode) {
        chartInstance.destroy()
        chartInstance = null
    }

    const distinctColors = DISTINCT_COLORS

    const centerTextPlugin = {
        id: 'centerText',
        beforeDraw: (chart) => {
            if (chart.config.type !== 'doughnut') return
            const { ctx: chartCtx, chartArea } = chart
            if (!chartArea) return

            const total = chart.data.datasets[0].data.reduce((a, b) => a + b, 0)
            const centerX = (chartArea.left + chartArea.right) / 2
            const centerY = (chartArea.top + chartArea.bottom) / 2

            chartCtx.save()
            chartCtx.shadowColor = '#8b5cf6'
            chartCtx.shadowBlur = 15

            chartCtx.font = 'bold 2rem Orbitron'
            chartCtx.fillStyle = '#ffffff'
            chartCtx.textAlign = 'center'
            chartCtx.textBaseline = 'middle'
            chartCtx.fillText(total, centerX, centerY - 8)

            chartCtx.shadowBlur = 0
            chartCtx.font = '600 0.65rem Inter'
            chartCtx.fillStyle = '#8b5cf6'
            chartCtx.fillText('JOGOS', centerX, centerY + 18)

            chartCtx.restore()
        },
    }

    const config = {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 600, easing: 'easeOutQuart' },
        plugins: {
            legend: {
                position: 'right',
                labels: {
                    color: '#ccc',
                    usePointStyle: true,
                    pointStyle: 'circle',
                    font: { family: 'Inter', size: 11 },
                    padding: 10,
                },
            },
            tooltip: {
                backgroundColor: 'rgba(10,10,15,0.95)',
                titleColor: '#fff',
                bodyColor: '#aaa',
                borderColor: 'rgba(139,92,246,0.5)',
                borderWidth: 1,
                padding: 12,
                cornerRadius: 6,
                callbacks: {
                    label: (tooltipCtx) => ` ${tooltipCtx.raw} jogos (${((tooltipCtx.raw / games.length) * 100).toFixed(1)}%)`,
                },
            },
        },
    }

    if (mode === 'platform') {
        const platforms = {}
        games.forEach((g) => {
            platforms[g.platform] = (platforms[g.platform] || 0) + 1
        })

        const sorted = Object.entries(platforms).sort((a, b) => b[1] - a[1])
        const labels = sorted.map(([n]) => n)
        const data = sorted.map(([, c]) => c)
        const colors = labels.map((_, i) => distinctColors[i % distinctColors.length])

        if (chartInstance && currentChartMode === 'platform') {
            chartInstance.data.labels = labels
            chartInstance.data.datasets[0].data = data
            chartInstance.data.datasets[0].backgroundColor = colors
            chartInstance.update('none')
            return
        }

        currentChartMode = 'platform'
        chartInstance = new Chart(ctx, {
            type: 'doughnut',
            plugins: [centerTextPlugin],
            data: {
                labels,
                datasets: [
                    {
                        data,
                        backgroundColor: colors,
                        borderColor: '#0a0a0f',
                        borderWidth: 2,
                        hoverOffset: 10,
                    },
                ],
            },
            options: {
                ...config,
                cutout: '60%',
                onClick: (evt, el) => {
                    if (el.length > 0) {
                        appStore.setState({ activePlatform: labels[el[0].index], activeStatus: null, chartMode: 'platform', paginationLimit: 0 })
                    }
                },
            },
        })
    } else if (mode === 'status') {
        const statuses = {}
        games.forEach((g) => {
            statuses[g.status] = (statuses[g.status] || 0) + 1
        })

        const sortedStatuses = Object.entries(statuses).sort((a, b) => b[1] - a[1])
        const labels = sortedStatuses.map(([name]) => name)
        const data = sortedStatuses.map(([, count]) => count)
        const chartColors = getStatusChartColors(labels)

        if (chartInstance && currentChartMode === 'status') {
            chartInstance.data.labels = labels
            chartInstance.data.datasets[0].data = data
            chartInstance.data.datasets[0].backgroundColor = chartColors.map((c) => c + 'cc')
            chartInstance.data.datasets[0].borderColor = chartColors
            chartInstance.update('none')
            return
        }

        currentChartMode = 'status'
        chartInstance = new Chart(ctx, {
            type: 'polarArea',
            data: {
                labels,
                datasets: [
                    {
                        data,
                        backgroundColor: chartColors.map((c) => c + 'cc'),
                        borderColor: chartColors,
                        borderWidth: 2,
                    },
                ],
            },
            options: {
                ...config,
                scales: { r: { grid: { color: 'rgba(255,255,255,0.1)' }, ticks: { display: false } } },
                onClick: (evt, elements) => {
                    if (elements.length > 0) {
                        const index = elements[0].index
                        appStore.setState({ activeStatus: labels[index], activePlatform: null, chartMode: 'status', paginationLimit: 0 })
                    }
                },
            },
        })
    } else if (mode === 'dna') {
        const stats = {
            Acumulador: Math.min(allGames.length * 2, 100),
            Completista: 0,
            Investidor: 0,
            Diversificado: 0,
            Focado: 0,
        }
        const total = allGames.length || 1
        stats.Completista = Math.round(
            (allGames.filter((g) => ['Platinado', 'Jogo Zerado'].includes(g.status)).length / total) * 100
        )
        stats.Focado = Math.round((1 - allGames.filter((g) => g.status === 'Backlog').length / total) * 100)
        stats.Investidor = Math.min((allGames.reduce((acc, g) => acc + (g.price_paid || 0), 0) / 2000) * 100, 100)
        stats.Diversificado = Math.min((new Set(allGames.map((g) => g.platform)).size / 5) * 100, 100)

        if (chartInstance && currentChartMode === 'dna') {
            chartInstance.data.labels = Object.keys(stats)
            chartInstance.data.datasets[0].data = Object.values(stats)
            chartInstance.update('none')
            return
        }

        currentChartMode = 'dna'
        chartInstance = new Chart(ctx, {
            type: 'radar',
            data: {
                labels: Object.keys(stats),
                datasets: [
                    {
                        label: 'Gamer DNA',
                        data: Object.values(stats),
                        backgroundColor: 'rgba(217, 70, 239, 0.2)',
                        borderColor: '#d946ef',
                        pointBackgroundColor: '#0ea5e9',
                        borderWidth: 2,
                    },
                ],
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: {
                    r: {
                        angleLines: { color: 'rgba(255,255,255,0.1)' },
                        grid: { color: 'rgba(255,255,255,0.1)' },
                        pointLabels: { color: '#fff', font: { family: 'Orbitron', size: 10 } },
                        ticks: { display: false, backdropColor: 'transparent' },
                        suggestedMin: 0,
                        suggestedMax: 100,
                    },
                },
                plugins: { legend: { display: false } },
            },
        })
    } else if (mode === 'cost') {
        if (appStore.get().isSharedMode) return
        const sorted = [...games]
            .sort((a, b) => (context === 'store' ? b.price_sold - a.price_sold : b.price_paid - a.price_paid))
            .slice(0, 5)

        if (chartInstance && currentChartMode === 'cost') {
            chartInstance.data.labels = sorted.map((g) => g.title.substring(0, 12) + '...')
            chartInstance.data.datasets[0].data = sorted.map((g) => (context === 'store' ? g.price_sold : g.price_paid))
            chartInstance.update('none')
            return
        }

        currentChartMode = 'cost'
        chartInstance = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: sorted.map((g) => g.title.substring(0, 12) + '...'),
                datasets: [
                    {
                        label: 'R$',
                        data: sorted.map((g) => (context === 'store' ? g.price_sold : g.price_paid)),
                        backgroundColor: '#0ea5e9',
                        borderRadius: 4,
                    },
                ],
            },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                scales: {
                    x: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#aaa' } },
                    y: { grid: { display: false }, ticks: { color: 'white' } },
                },
                plugins: { legend: { display: false } },
            },
        })
    }
}
