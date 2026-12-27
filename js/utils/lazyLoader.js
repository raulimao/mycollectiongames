/**
 * Carregador sob demanda de bibliotecas externas (ex.: SheetJS e WinBox) com deduplicação.
 */

export const PINNED_CDN_URLS = {
    SHEETJS: 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js',
    WINBOX: 'https://unpkg.com/winbox@0.2.82/dist/winbox.bundle.min.js',
}

const inflightLoads = new Map()

export const resetLazyLoaderCache = () => {
    inflightLoads.clear()
}

export const loadScriptOnce = (src, globalCheck = null) => {
    if (typeof globalCheck === 'function') {
        try {
            if (globalCheck()) return Promise.resolve(true)
        } catch {
            // Continua para carregamento do script
        }
    }

    if (inflightLoads.has(src)) {
        return inflightLoads.get(src)
    }

    const promise = new Promise((resolve, reject) => {
        const script = document.createElement('script')
        script.src = src
        script.async = true

        script.addEventListener('load', () => {
            if (typeof globalCheck === 'function' && !globalCheck()) {
                inflightLoads.delete(src)
                reject(new Error(`Script carregado mas global indisponível: ${src}`))
                return
            }
            resolve(true)
        })

        script.addEventListener('error', () => {
            inflightLoads.delete(src)
            script.remove()
            reject(new Error(`Falha ao carregar script: ${src}`))
        })

        document.head.appendChild(script)
    })

    inflightLoads.set(src, promise)
    return promise
}
