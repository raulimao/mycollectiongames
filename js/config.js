/**
 * Application Configuration
 *
 * A busca de jogos e metadados opera primariamente via Smart Proxy backend (server.py + .env).
 * Opcionalmente, o usuário pode informar sua própria RAWG API Key em localStorage ('rawg_api_key')
 * para fallback direto no navegador quando o proxy estiver indisponível.
 */

const safeGetStorage = (key) => {
    try {
        return typeof localStorage !== 'undefined' ? localStorage.getItem(key) || '' : ''
    } catch {
        return ''
    }
}

const safeSetStorage = (key, value) => {
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(key, value)
        }
    } catch {
        // Ignora caso localStorage esteja indisponível/cheio
    }
}

export const Config = {
    // RAWG API Key opcional do usuário (vazia por padrão — servidor usa .env/RAWG_API_KEY)
    RAWG_API_KEY: safeGetStorage('rawg_api_key'),

    // Base dos proxies (/proxy/*). '' = mesmo domínio (server.py ou funções na nuvem no mesmo host).
    // Em produção, defina uma URL absoluta: localStorage.setItem('proxy_base', 'https://seu-backend')
    PROXY_BASE: safeGetStorage('proxy_base'),

    // Lista de endpoints candidatos para um caminho de proxy (ex.: '/proxy/hltb')
    proxyEndpoints(path) {
        const base = String(this.PROXY_BASE || '').replace(/\/$/, '')
        if (base) return [`${base}${path}`]
        const endpoints = [`${window.location.origin}${path}`]
        const isLocalHost = ['localhost', '127.0.0.1'].includes(window.location.hostname)
        if (isLocalHost && window.location.port !== '5500') {
            endpoints.push(`http://localhost:5500${path}`)
        }
        return endpoints
    },

    // Cache settings
    CACHE_TTL_MINUTES: 1440, // 24 hours
    SEARCH_CACHE_TTL_MINUTES: 60, // 1 hour

    // API Rate limits
    RAWG_REQUESTS_PER_SECOND: 5,
    STEAM_REQUESTS_PER_SECOND: 5,

    // Save RAWG API Key to localStorage
    setRawgApiKey(key) {
        const clean = String(key || '').trim()
        safeSetStorage('rawg_api_key', clean)
        this.RAWG_API_KEY = clean
    },

    // Check if user configured a custom RAWG API key in browser
    isRawgConfigured() {
        const key = String(this.RAWG_API_KEY || '').trim()
        return Boolean(key && key !== 'YOUR_RAWG_API_KEY_HERE' && key.length > 10)
    },
}
