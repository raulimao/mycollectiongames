import { parseTargetPrice } from '../../../../js/utils/priceTarget.js'

describe('parseTargetPrice - Unit Tests', () => {
    it('should accept zero and positive integers', () => {
        expect(parseTargetPrice('0')).toEqual({ valid: true, value: 0 })
        expect(parseTargetPrice(0)).toEqual({ valid: true, value: 0 })
        expect(parseTargetPrice('250')).toEqual({ valid: true, value: 250 })
        expect(parseTargetPrice(199)).toEqual({ valid: true, value: 199 })
    })

    it('should accept decimal numbers with dot or comma and surrounding spaces', () => {
        expect(parseTargetPrice('189.90')).toEqual({ valid: true, value: 189.9 })
        expect(parseTargetPrice('189,90')).toEqual({ valid: true, value: 189.9 })
        expect(parseTargetPrice('  149,5  ')).toEqual({ valid: true, value: 149.5 })
    })

    it('should reject empty, null, undefined, negative, and NaN values', () => {
        for (const invalid of ['', '   ', null, undefined, '-1', -0.01, '-15,50', 'abc', '12,34,56', NaN, Infinity]) {
            const result = parseTargetPrice(invalid)
            expect(result.valid).toBe(false)
            expect(typeof result.error).toBe('string')
            expect(result.error.length).toBeGreaterThan(0)
        }
    })
})
