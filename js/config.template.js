/**
 * Application Configuration Template
 *
 * Copy to js/config.js if needed.
 * Note: RAWG_API_KEY is managed server-side via .env (RAWG_API_KEY) in server.py.
 * Users may optionally set localStorage.setItem('rawg_api_key', '...') for direct browser fallback.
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
        // Ignore storage restrictions
    }
}

export const Config = {
    RAWG_API_KEY: safeGetStorage('rawg_api_key'),
    PROXY_BASE: safeGetStorage('proxy_base'),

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

    CACHE_TTL_MINUTES: 1440,
    SEARCH_CACHE_TTL_MINUTES: 60,

    RAWG_REQUESTS_PER_SECOND: 5,
    STEAM_REQUESTS_PER_SECOND: 5,

    setRawgApiKey(key) {
        const clean = String(key || '').trim()
        safeSetStorage('rawg_api_key', clean)
        this.RAWG_API_KEY = clean
    },

    isRawgConfigured() {
        const key = String(this.RAWG_API_KEY || '').trim()
        return Boolean(key && key !== 'YOUR_RAWG_API_KEY_HERE' && key.length > 10)
    },
}
