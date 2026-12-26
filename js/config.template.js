/**
 * Application Configuration - TEMPLATE
 * 
 * ⚠️ INSTRUCTIONS:
 * 1. Copy this file to config.js
 * 2. Replace the placeholder values with your actual API keys
 * 3. NEVER commit config.js to version control!
 * 
 * Get your API keys from:
 * - RAWG: https://rawg.io/apidocs (free tier available)
 * - Steam: https://steamcommunity.com/dev/apikey
 */

export const Config = {
    // RAWG API Key - Get yours at https://rawg.io/apidocs
    // User can override this by saving their own key to localStorage
    RAWG_API_KEY: localStorage.getItem('rawg_api_key') || 'YOUR_RAWG_API_KEY_HERE',

    // Base dos proxies (/proxy/*). '' = mesmo dominio (server.py ou funcoes na nuvem no mesmo host).
    // Em producao, defina uma URL absoluta: localStorage.setItem('proxy_base', 'https://seu-backend')
    PROXY_BASE: localStorage.getItem('proxy_base') || '',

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
        localStorage.setItem('rawg_api_key', key)
        this.RAWG_API_KEY = key
    },

    // Check if RAWG API key is configured
    isRawgConfigured() {
        return this.RAWG_API_KEY &&
            this.RAWG_API_KEY !== 'YOUR_RAWG_API_KEY_HERE' &&
            this.RAWG_API_KEY.length > 10
    }
}

// Log warning if using default/unconfigured key
if (!Config.isRawgConfigured()) {
    console.warn('⚠️ RAWG API Key not configured. Game search may not work. Set your key in Config or via localStorage.')
}
