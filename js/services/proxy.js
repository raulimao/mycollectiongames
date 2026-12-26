import { Config } from '../config.js'

/**
 * POST JSON para um proxy (/proxy/*) tentando cada endpoint candidato com timeout e fallback automático.
 * Retorna a primeira Response ok; lança o último erro se todos falharem.
 */
export const postProxy = async (path, body, timeoutMs = 6000) => {
    let lastError = new Error('Proxy indisponível')
    for (const endpoint of Config.proxyEndpoints(path)) {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        try {
            const response = await fetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
                signal: controller.signal,
            })
            if (response.ok) return response
            lastError = new Error(`Proxy ${response.status}`)
        } catch (error) {
            lastError = error
        } finally {
            clearTimeout(timer)
        }
    }
    throw lastError
}

/**
 * Executa postProxy e faz o parse JSON da resposta bem-sucedida.
 */
export const postProxyJson = async (path, body, timeoutMs = 6000) => {
    const response = await postProxy(path, body, timeoutMs)
    return await response.json()
}
