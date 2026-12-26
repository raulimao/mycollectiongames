/**
 * Valida e converte o valor informado para Preço Alvo (persistido em `games.price_paid`).
 * Aceita números >= 0 com separador decimal ponto ou vírgula; rejeita vazio, negativo e NaN.
 *
 * @param {string|number|null|undefined} rawValue
 * @returns {{ valid: true, value: number } | { valid: false, error: string }}
 */
export const parseTargetPrice = (rawValue) => {
    if (rawValue === null || rawValue === undefined) {
        return { valid: false, error: 'Informe um valor numérico válido (>= 0).' }
    }

    if (typeof rawValue === 'number') {
        if (!Number.isFinite(rawValue) || rawValue < 0) {
            return { valid: false, error: 'O preço alvo deve ser um número maior ou igual a zero.' }
        }
        return { valid: true, value: Math.round(rawValue * 100) / 100 }
    }

    const trimmed = String(rawValue).trim()
    if (!trimmed) {
        return { valid: false, error: 'Informe um preço alvo antes de salvar.' }
    }

    if (!/^\d+([.,]\d+)?$/.test(trimmed)) {
        return { valid: false, error: 'Preço alvo inválido. Use apenas números >= 0 (ex: 189,90).' }
    }

    const parsed = Number(trimmed.replace(',', '.'))
    if (!Number.isFinite(parsed) || parsed < 0) {
        return { valid: false, error: 'O preço alvo deve ser um número maior ou igual a zero.' }
    }

    return { valid: true, value: Math.round(parsed * 100) / 100 }
}
