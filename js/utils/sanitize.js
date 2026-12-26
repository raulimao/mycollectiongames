/**
 * Utilitários de sanitização frontend contra Stored/DOM XSS.
 */

const hasControlChars = (str) => {
    for (let i = 0; i < str.length; i += 1) {
        const code = str.charCodeAt(i)
        if (code <= 0x1f || code === 0x7f) return true
    }
    return false
}

/**
 * Escapa caracteres HTML especiais (&, <, >, ", ') para interpolação segura em markup/atributos.
 *
 * @param {unknown} value
 * @returns {string}
 */
export const escapeHtml = (value) => {
    if (value === null || value === undefined) return ''
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
}

/**
 * Valida uma URL permitindo apenas http:, https: e caminhos relativos seguros (/ ou ./ ou ?).
 * Bloqueia javascript:, data:, vbscript:, protocol-relative (//) e caracteres de controle.
 *
 * @param {unknown} rawUrl
 * @param {string} [fallback='']
 * @returns {string}
 */
export const sanitizeUrl = (rawUrl, fallback = '') => {
    if (rawUrl === null || rawUrl === undefined) return fallback
    const str = String(rawUrl).trim()
    if (!str) return fallback

    // Bloqueia caracteres de controle (CR, LF, TAB, NUL, DEL)
    if (hasControlChars(str)) return fallback

    // Bloqueia protocol-relative URLs (//evil.com)
    if (str.startsWith('//')) return fallback

    // Permite caminhos relativos locais seguros (sem esquema)
    if (str.startsWith('/') || str.startsWith('./') || str.startsWith('?')) {
        return str
    }

    // Valida esquema explícito http: ou https:
    try {
        const parsed = new window.URL(str)
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            return str
        }
    } catch {
        return fallback
    }

    return fallback
}
