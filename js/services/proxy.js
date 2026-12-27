import { Config } from '../config.js'

/**
 * POST JSON para um proxy (/proxy/*) tentando cada endpoint candidato com timeout e fallback automático.
 * Retorna a primeira Response ok; lança o último erro se todos falharem.
 */
export const postProxy = async (path, body, timeoutMs = 6000, externalSignal = null) => {
    let lastError = new Error('Proxy indisponível')
    for (const endpoint of Config.proxyEndpoints(path)) {
        if (externalSignal?.aborted) {
            const abortErr = new Error('Requisição cancelada')
            abortErr.name = 'AbortError'
            throw abortErr
        }
        const controller = new AbortController()
        const onExternalAbort = () => controller.abort()
        if (externalSignal) {
            externalSignal.addEventListener('abort', onExternalAbort, { once: true })
        }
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
            if (externalSignal?.aborted) throw error
        } finally {
            clearTimeout(timer)
            if (externalSignal) {
                externalSignal.removeEventListener('abort', onExternalAbort)
            }
        }
    }
    throw lastError
}

/**
 * Executa postProxy e faz o parse JSON da resposta bem-sucedida.
 */
export const postProxyJson = async (path, body, timeoutMs = 6000, externalSignal = null) => {
    const response = await postProxy(path, body, timeoutMs, externalSignal)
    return await response.json()
}
